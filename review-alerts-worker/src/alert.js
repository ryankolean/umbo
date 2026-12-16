// Pure logic: read a Google Business Profile review alert, decide whether the
// owner needs a take-action email, and write that email. No AI, no network:
// the same alert always gives the same result. Ported from the Apps Script
// (ReviewAlerts.gs) in the review scorer kit, which tests/test_alert_script.js
// checked against Google's real layouts (Dec 2026).

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const BOILERPLATE = /^(we'll let|we’ll let|reviews can provide|replying to reviews|see all reviews|visit the help center|this email was sent|\(c\) \d{4} google|to learn more)/;

// What Google's alert says. Returns {reviews, stars, levels, isReviewAlert}.
// stars is set when every review in the email has the same, known rating.
// subject helps tell a review alert from Google's other emails (new photos, tips).
export function parseAlert(text, subject = "") {
  const body = String(text || "").replace(/\r\n/g, "\n");
  const paras = body.split(/\n\s*\n/).map((p) => p.trim());
  const single = /\bnew (\d)-star review\b/i.exec(body);
  const levels = [];
  const rx = /\b(\d+) (one|two|three|four|five)-star reviews?\b/gi;
  let m;
  while ((m = rx.exec(body))) {
    const n = WORDS[m[2].toLowerCase()];
    if (!levels.includes(n)) levels.push(n);
  }
  const reviews = [];
  let block = [];
  for (const p of paras) {
    const low = p.toLowerCase();
    if (low.startsWith("reply to review")) {
      const link = /<(https:\/\/business\.google\.com\/[^>\s]+)>/.exec(p);
      if (block.length) {
        const author = block[0].replace(/\n/g, " ").trim();
        const words = block.slice(1).join(" ").replace(/\n/g, " ").trim();
        const ratingOnly = !words || words.toLowerCase().startsWith("this user only left a rating");
        reviews.push({
          author,
          text: ratingOnly ? "" : words,
          ratingOnly,
          replyLink: link ? cleanLink(link[1]) : null,
        });
      }
      block = [];
    } else if (!p || p.includes("<http") || BOILERPLATE.test(low)) {
      block = [];
    } else {
      block.push(p);
    }
  }
  let stars = null;
  if (single && reviews.length === 1) stars = parseInt(single[1], 10);
  else if (levels.length === 1) stars = levels[0];
  else if (single && !levels.length) levels.push(parseInt(single[1], 10));
  for (const r of reviews) r.stars = stars;
  const isReviewAlert =
    reviews.length > 0 ||
    !!single ||
    levels.length > 0 ||
    /\breply to review\b/i.test(body) ||
    /\b(left a review|reviewed)\b/i.test(subject);
  return { reviews, stars, levels, isReviewAlert };
}

// Keep the page address, drop Google's click-tracking parameter.
export function cleanLink(url) {
  return url.replace(/[&?]trk=[^&>\s]*/g, "").replace(/\?$/, "");
}

export function redFlags(text, flags) {
  const low = String(text || "").toLowerCase().replace(/[’‘]/g, "'");
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return flags
    .filter((t) => {
      const re = t.endsWith("*")
        ? new RegExp("\\b" + esc(t.slice(0, -1)))
        : new RegExp("(?<![a-z0-9'])" + t.split(/\s+/).map(esc).join("\\s+") + "(?![a-z0-9])");
      return re.test(low);
    })
    .map((t) => t.replace(/\*$/, ""));
}

// null when the owner needs nothing; otherwise {kind, stars, mixed, reviews, flags}.
// kind "take-action": email the owner. kind "unreadable": a review alert whose
// stars or reviews couldn't be read, which goes to the operator to check by hand.
export function decideAlert(parsed, cfg) {
  if (!parsed.isReviewAlert) return null;
  if (!parsed.reviews.length || (parsed.stars === null && !parsed.levels.length)) {
    return { kind: "unreadable", stars: null, mixed: false, reviews: parsed.reviews, flags: [] };
  }
  const flagged = parsed.reviews.map((r) => ({
    r,
    flags: cfg.alertOnRedFlags ? redFlags(r.text, cfg.redFlags || []) : [],
  }));
  if (parsed.stars !== null) {
    const hits = flagged.filter((f) => parsed.stars <= cfg.maxStars || f.flags.length);
    if (!hits.length) return null;
    return {
      kind: "take-action",
      stars: parsed.stars,
      mixed: false,
      reviews: hits.map((f) => f.r),
      flags: hits.flatMap((f) => f.flags),
    };
  }
  // A bundle that mixes star levels doesn't say who gave which.
  const low = parsed.levels.filter((n) => n <= cfg.maxStars);
  const red = flagged.filter((f) => f.flags.length);
  if (!low.length && !red.length) return null;
  return {
    kind: "take-action",
    stars: low.length ? Math.min(...low) : null,
    mixed: true,
    reviews: low.length ? parsed.reviews : red.map((f) => f.r),
    flags: red.flatMap((f) => f.flags),
  };
}

export function formatDay(when, timeZone) {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(when);
}

export function firstName(author) {
  const first = String(author || "").trim().split(/\s+/)[0] || "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
}

// A starting reply from the client's lines, the same one every time for the same reviewer.
export function suggestedReply(r, cfg) {
  const set = cfg.replies || {};
  const lines = r.ratingOnly ? set.ratingOnly || [] : set.text || [];
  if (!lines.length) return null;
  const first = firstName(r.author);
  let n = 0;
  for (const ch of String(r.author || "")) n = (n * 31 + ch.codePointAt(0)) % 100003;
  let line = lines[n % lines.length].replace(/\{first\}/g, first);
  if (!first) line = line.replace(/^,\s*/, "").replace(/,\s*\./g, ".").replace(/^./, (c) => c.toUpperCase());
  return cfg.signOff ? line + "\n\n" + cfg.signOff : line;
}

const ASK_REPLY =
  "How would you like to handle it? You can say yes to that reply, change it, or tell me not to reply. Once you tell me, I'll post it.";
const ASK = "How would you like to handle it? Once you tell me, I'll post the reply.";

// The take-action email to the owner. Returns {subject, text, html}.
// handledUrl is the signed "mark handled" link, or null when none is set up.
export function composeTakeAction(alert, when, cfg, handledUrl) {
  const day = formatDay(when, cfg.timeZone);
  const starWord = alert.stars !== null ? alert.stars + "-star" : "new";
  const who = alert.reviews.map((r) => r.author).join(", ");
  const subject = `${cfg.business}: a ${starWord} Google review needs a look today (${who}, ${day})`;
  const blocks = [];
  if (alert.mixed && alert.stars !== null) {
    blocks.push(
      `Google sent ${alert.reviews.length} new reviews for ${cfg.business} on ${day}, and one of them is ${alert.stars} stars. Google's email doesn't say which one, so here are all of them.`,
    );
  } else if (alert.stars !== null && alert.stars <= cfg.maxStars) {
    blocks.push(`A new ${alert.stars}-star Google review came in for ${cfg.business} on ${day}.`);
  } else {
    blocks.push(
      `A new Google review for ${cfg.business} on ${day} mentions something worth a look (${alert.flags.join(", ")}).`,
    );
  }
  const suggest = !alert.mixed && alert.stars !== null && alert.stars <= cfg.maxStars;
  for (const r of alert.reviews) {
    blocks.push({
      review: r,
      reply: suggest ? suggestedReply(r, cfg) : null,
    });
  }
  if (alert.reviews.some((r) => /(\.\.\.|…)$/.test(r.text))) {
    blocks.push("Google's email only shows the start of the review. The full review is on the reply page.");
  }
  if (alert.mixed) blocks.push("Once we know which review has the low stars, I'll send you a reply to look at.");
  blocks.push(suggest ? ASK_REPLY : ASK);
  return render(subject, cfg, blocks, handledUrl);
}

// A reminder for an alert that is still open. record is what the Worker stored.
export function composeReminder(record, cfg, handledUrl) {
  const stars = record.stars !== null && record.stars !== undefined ? record.stars + "-star " : "";
  const blocks = [`The ${stars}Google review from ${record.who} doesn't have a reply yet.`];
  for (const r of record.reviews || []) {
    if (r.replyLink) blocks.push({ review: { ...r, text: null }, reply: null, linkOnly: true });
  }
  blocks.push(ASK);
  return render("Re: " + record.subject, cfg, blocks, handledUrl);
}

// For the operator when Google's email couldn't be read.
export function composeUnreadable(subject, when, cfg) {
  const day = formatDay(when, cfg.timeZone);
  return render(
    `${cfg.business}: a Google review alert I couldn't read (${day})`,
    { ...cfg, ownerName: cfg.posterName, posterName: "The review alert Worker" },
    [
      `A Google review alert for ${cfg.business} came in on ${day} ("${subject}"), but I couldn't tell the star rating or the reviewer from it. Nothing was sent to ${cfg.ownerName}.`,
      "Please open the review in Google Business Profile and check it by hand. If Google changed its email layout, the parser in src/alert.js needs an update.",
    ],
    null,
  );
}

function render(subject, cfg, blocks, handledUrl) {
  const text = [`Hi ${cfg.ownerName},`, ""];
  const html = [`<p>Hi ${esc(cfg.ownerName)},</p>`];
  for (const b of blocks) {
    if (typeof b === "string") {
      text.push(b, "");
      html.push(`<p>${esc(b)}</p>`);
      continue;
    }
    const r = b.review;
    if (!b.linkOnly) {
      const said = r.ratingOnly ? `${r.author} left a rating with no words.` : `${r.author} wrote: "${r.text}"`;
      text.push(said);
      html.push(`<p>${esc(said)}</p>`);
    }
    if (r.replyLink) {
      text.push(`Reply page${b.linkOnly ? ` for ${r.author}` : ""}: ${r.replyLink}`);
      html.push(`<p><a href="${esc(r.replyLink)}">Open the reply page${b.linkOnly ? ` for ${esc(r.author)}` : ""}</a></p>`);
    }
    text.push("");
    if (b.reply) {
      text.push("A reply we could post:", b.reply, "");
      html.push(
        `<p>A reply we could post:</p><blockquote style="border-left:3px solid #ccc;margin:0 0 1em;padding-left:12px">${esc(b.reply).replace(/\n/g, "<br>")}</blockquote>`,
      );
    }
  }
  if (handledUrl) {
    const line = "Once it's handled (reply posted, or you've decided not to reply), mark it here and the reminders stop:";
    text.push(line, handledUrl, "");
    html.push(`<p>${esc(line)}<br><a href="${esc(handledUrl)}">Mark it handled</a></p>`);
  }
  text.push(cfg.posterName);
  html.push(`<p>${esc(cfg.posterName)}</p>`);
  return { subject, text: text.join("\n"), html: html.join("\n") };
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
