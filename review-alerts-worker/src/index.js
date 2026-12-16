// Review alert Worker (Summit review scorer kit, Cloudflare version).
//
// email():     Gmail forwards Google's review alert emails here through Email Routing.
//              A review of 3 stars or less (cfg.maxStars) gets a same-day "take action"
//              email to the owner, with a starting reply. 4 and 5 stars send nothing.
// scheduled(): hourly. Sends a reminder once an open alert is past the reply target
//              (24 hours), then once a day, up to 3 reminders, until it's marked handled.
// fetch():     /handled?id=..&sig=.. is the signed "mark it handled" link in every email.
//              GET shows a confirm button (so link scanners can't mark it), POST marks it.
//
// Nothing here is client-specific: names and wording come from wrangler.jsonc vars and
// src/client.js, addresses and the signing key from Worker secrets. See SETUP.md.

import PostalMime from "postal-mime";
import client from "./client.js";
import { parseAlert, decideAlert, composeTakeAction, composeReminder, composeUnreadable, esc } from "./alert.js";

const GOOGLE_ALERT_SENDER = "businessprofile-noreply@google.com";
const GMAIL_CONFIRM_SENDER = "forwarding-noreply@google.com";
const HOUR = 3600 * 1000;
const SEEN_TTL = 90 * 24 * 3600; // seconds; how long a forwarded alert is remembered, to skip repeats

export function config(env) {
  return {
    business: env.BUSINESS || "the business",
    alertMatch: (env.ALERT_MATCH || "").trim(),
    ownerName: env.OWNER_NAME || "there",
    posterName: env.POSTER_NAME || "",
    signOff: env.SIGN_OFF || "",
    timeZone: env.TIME_ZONE || "America/Detroit",
    maxStars: num(env.MAX_STARS, 3),
    freshnessHours: num(env.FRESHNESS_HOURS, 24),
    maxReminders: num(env.MAX_REMINDERS, 3),
    dryRun: String(env.DRY_RUN ?? "true").toLowerCase() !== "false",
    publicUrl: (env.PUBLIC_URL || "").replace(/\/+$/, ""),
    from: env.ALERT_FROM,
    fromName: env.ALERT_FROM_NAME || `${env.BUSINESS || "Review"} alerts`,
    ownerEmail: env.OWNER_EMAIL,
    operatorEmail: env.OPERATOR_EMAIL,
    replyTo: env.REPLY_TO || env.OPERATOR_EMAIL,
    cc: list(env.ALERT_CC),
    forwarders: list(env.ALLOWED_FORWARDERS),
    ...client,
  };
}

export default {
  async email(message, env, ctx) {
    const cfg = config(env);
    const raw = await new Response(message.raw).arrayBuffer();
    const mail = await PostalMime.parse(raw);
    const headerFrom = (mail.from?.address || "").toLowerCase();
    const envelopeFrom = (message.from || "").toLowerCase();

    // Gmail's "confirm this forwarding address" email: pass it to the operator to click.
    if (envelopeFrom === GMAIL_CONFIRM_SENDER || headerFrom === GMAIL_CONFIRM_SENDER) {
      await message.forward(cfg.operatorEmail);
      return;
    }
    // Only mail that the operator's own Gmail forwarded is read. Anything else is refused,
    // so nobody can make the Worker email the owner by writing to this address.
    if (!forwarderAllowed(envelopeFrom, cfg.forwarders)) {
      message.setReject("This address only takes forwarded review alerts.");
      return;
    }
    if (headerFrom !== GOOGLE_ALERT_SENDER) {
      // The Gmail filter caught something that isn't a Google review alert.
      await message.forward(cfg.operatorEmail, new Headers({ "X-Review-Alert-Note": "not-a-google-alert" }));
      return;
    }
    const subject = mail.subject || "";
    const text = mail.text || htmlToText(mail.html || "");
    if (cfg.alertMatch && !`${subject}\n${text}`.toLowerCase().includes(cfg.alertMatch.toLowerCase())) {
      console.log("Alert for another business, skipped:", subject);
      return;
    }
    try {
      const result = await processAlert(
        { subject, text, messageId: mail.messageId || "", date: parseDate(mail.date) },
        env,
        new Date(),
      );
      console.log("Review alert:", result.status, subject);
    } catch (err) {
      // Keep the original so nothing is lost; the hourly run retries any stored send.
      console.error("Review alert failed:", err && (err.code || err.message));
      await message.forward(
        cfg.operatorEmail,
        new Headers({ "X-Review-Alert-Error": String((err && (err.code || err.message)) || err).slice(0, 200) }),
      );
    }
  },

  async scheduled(controller, env, ctx) {
    const summary = await runReminders(env, new Date(controller.scheduledTime || Date.now()));
    console.log("Reminder run:", JSON.stringify(summary));
  },

  async fetch(request, env) {
    return handleRequest(request, env);
  },
};

// ---------- Alerts ----------

// alert: {subject, text, messageId, date}. Returns {status, id?}.
export async function processAlert(alert, env, now) {
  const cfg = config(env);
  need(cfg, ["from", "ownerEmail", "operatorEmail"]);
  const key = await sha256(alert.messageId || `${alert.subject}\n${alert.text}`);
  if (await env.ALERTS.get("seen:" + key)) return { status: "duplicate" };

  const parsed = parseAlert(alert.text, alert.subject);
  const decision = decideAlert(parsed, cfg);
  if (!decision) {
    await env.ALERTS.put("seen:" + key, "no-alert", { expirationTtl: SEEN_TTL });
    return { status: parsed.isReviewAlert ? "no-alert" : "not-a-review" };
  }
  if (decision.kind === "unreadable") {
    const m = composeUnreadable(alert.subject, alert.date || now, cfg);
    await sendTo(env, cfg, [cfg.operatorEmail], [], m, "unreadable", { operatorOnly: true });
    await env.ALERTS.put("seen:" + key, "unreadable", { expirationTtl: SEEN_TTL });
    return { status: "unreadable" };
  }

  const id = key.slice(0, 20);
  const handledUrl = await handledLink(env, cfg, id);
  const mail = composeTakeAction(decision, alert.date || now, cfg, handledUrl);
  const record = {
    id,
    subject: mail.subject,
    who: decision.reviews.map((r) => r.author).join(", "),
    stars: decision.stars,
    reviews: decision.reviews.map((r) => ({ author: r.author, replyLink: r.replyLink })),
    mail,
    createdAt: now.toISOString(),
    sentAt: null,
    lastAt: null,
    reminders: 0,
  };
  // Store first, so a failed send is retried by the hourly run instead of lost.
  await env.ALERTS.put("open:" + id, JSON.stringify(record));
  await env.ALERTS.put("seen:" + key, id, { expirationTtl: SEEN_TTL });
  await sendTo(env, cfg, [cfg.ownerEmail], cfg.cc, mail, "take-action");
  record.sentAt = record.lastAt = now.toISOString();
  await env.ALERTS.put("open:" + id, JSON.stringify(record));
  return { status: "sent", id };
}

// ---------- Reminders ----------

export async function runReminders(env, now) {
  const cfg = config(env);
  const summary = { open: 0, sent: 0, retried: 0, reminded: 0, closed: 0, failed: 0 };
  let cursor;
  do {
    const page = await env.ALERTS.list({ prefix: "open:", cursor });
    for (const k of page.keys) {
      const rec = JSON.parse((await env.ALERTS.get(k.name)) || "null");
      if (!rec) continue;
      summary.open += 1;
      try {
        const done = await stepRecord(rec, env, cfg, now);
        if (done === "retried") summary.retried += 1;
        if (done === "reminded") summary.reminded += 1;
        if (done === "closed") {
          summary.closed += 1;
          await env.ALERTS.delete(k.name);
          continue;
        }
        if (done) await env.ALERTS.put(k.name, JSON.stringify(rec));
      } catch (err) {
        summary.failed += 1;
        console.error("Reminder failed for", rec.id, err && (err.code || err.message));
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return summary;
}

// Moves one open alert along. Returns "retried", "reminded", "closed" or null (nothing due).
async function stepRecord(rec, env, cfg, now) {
  if (!rec.sentAt) {
    await sendTo(env, cfg, [cfg.ownerEmail], cfg.cc, rec.mail, "take-action");
    rec.sentAt = rec.lastAt = now.toISOString();
    return "retried";
  }
  const age = (now - new Date(rec.sentAt)) / HOUR;
  const since = (now - new Date(rec.lastAt)) / HOUR;
  if (rec.reminders >= cfg.maxReminders) return since >= 24 ? "closed" : null;
  if (age < cfg.freshnessHours) return null;
  if (rec.reminders > 0 && since < 24) return null;
  const mail = composeReminder(rec, cfg, await handledLink(env, cfg, rec.id));
  await sendTo(env, cfg, [cfg.ownerEmail], cfg.cc, mail, "reminder");
  rec.reminders += 1;
  rec.lastAt = now.toISOString();
  return "reminded";
}

// ---------- Mark handled ----------

export async function handleRequest(request, env) {
  const cfg = config(env);
  const url = new URL(request.url);
  if (url.pathname !== "/handled") return new Response("Not found", { status: 404 });
  let id, sig;
  if (request.method === "POST") {
    const form = await request.formData();
    id = String(form.get("id") || "");
    sig = String(form.get("sig") || "");
  } else if (request.method === "GET") {
    id = url.searchParams.get("id") || "";
    sig = url.searchParams.get("sig") || "";
  } else {
    return new Response("Method not allowed", { status: 405 });
  }
  if (!id || !sig || !(await verifySig(env, id, sig))) {
    return page(cfg, "This link isn't valid", "<p>Please use the link from the review email.</p>", 403);
  }
  const rec = JSON.parse((await env.ALERTS.get("open:" + id)) || "null");
  if (!rec) {
    return page(cfg, "Nothing left to do", "<p>This review is already marked handled, or its reminders have ended.</p>");
  }
  if (request.method === "GET") {
    return page(
      cfg,
      "Mark this review handled?",
      `<p>The ${rec.stars ? esc(rec.stars) + "-star " : ""}Google review from ${esc(rec.who)}.</p>
<p>Mark it handled once a reply is posted or you've decided not to reply. The reminders stop.</p>
<form method="post" action="/handled"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="sig" value="${esc(sig)}"><button type="submit" style="font-size:1.1em;padding:.6em 1.2em">Mark it handled</button></form>`,
    );
  }
  await env.ALERTS.put("handled:" + id, JSON.stringify({ ...rec, mail: undefined, handledAt: new Date().toISOString() }), {
    expirationTtl: SEEN_TTL,
  });
  await env.ALERTS.delete("open:" + id);
  return page(cfg, "Marked handled", "<p>Thanks. No more reminders will be sent for this review.</p>");
}

function page(cfg, title, body, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:32em;margin:3em auto;padding:0 1em;line-height:1.5"><h1 style="font-size:1.4em">${esc(title)}</h1>${body}<p style="color:#666">${esc(cfg.business)} review alerts</p></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export async function handledLink(env, cfg, id) {
  if (!cfg.publicUrl || !env.HANDLED_SECRET) return null;
  return `${cfg.publicUrl}/handled?id=${encodeURIComponent(id)}&sig=${await sign(env, id)}`;
}

async function hmacKey(env) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(env.HANDLED_SECRET), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

export async function sign(env, id) {
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(env), new TextEncoder().encode("handled:" + id));
  return b64url(new Uint8Array(mac));
}

async function verifySig(env, id, sig) {
  if (!env.HANDLED_SECRET) return false;
  let bytes;
  try {
    bytes = fromB64url(sig);
  } catch {
    return false;
  }
  return crypto.subtle.verify("HMAC", await hmacKey(env), bytes, new TextEncoder().encode("handled:" + id));
}

// ---------- Sending ----------

async function sendTo(env, cfg, to, cc, mail, tag, opts = {}) {
  const msg = {
    from: { email: cfg.from, name: cfg.fromName },
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    headers: { "X-Review-Alert": tag },
  };
  if (cfg.replyTo) msg.replyTo = cfg.replyTo;
  if (cfg.dryRun && !opts.operatorOnly) {
    // Test mode: everything goes to the operator only, marked [TEST].
    const note = `(Test mode: this would go to ${to.join(", ")}${cc.length ? `, copy to ${cc.join(", ")}` : ""}.)`;
    msg.to = cfg.operatorEmail;
    msg.subject = "[TEST] " + mail.subject;
    msg.text = note + "\n\n" + mail.text;
    msg.html = `<p><em>${esc(note)}</em></p>\n` + mail.html;
  } else {
    msg.to = to;
    if (cc.length) msg.cc = cc;
  }
  return env.EMAIL.send(msg);
}

// ---------- Helpers ----------

// Gmail forwards with an envelope sender like name+caf_=alias=domain@gmail.com.
export function forwarderAllowed(envelopeFrom, allowed) {
  const norm = (a) => {
    const [local = "", domain = ""] = String(a).toLowerCase().trim().split("@");
    let l = local.split("+")[0];
    if (domain === "gmail.com" || domain === "googlemail.com") l = l.replace(/\./g, "");
    return l + "@" + (domain === "googlemail.com" ? "gmail.com" : domain);
  };
  const from = norm(envelopeFrom);
  return allowed.some((a) => norm(a) === from);
}

function need(cfg, keys) {
  const missing = keys.filter((k) => !cfg[k]);
  if (missing.length) throw Object.assign(new Error("Missing settings: " + missing.join(", ")), { code: "E_CONFIG" });
}

function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) && v !== "" && v !== undefined ? n : d;
}

function list(v) {
  return String(v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseDate(d) {
  const t = d ? new Date(d) : null;
  return t && !isNaN(t) ? t : null;
}

export function htmlToText(html) {
  return String(html)
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "$2\n<$1>")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|h\d)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+\n/g, "\n");
}

async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
