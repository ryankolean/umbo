import { readFileSync } from "node:fs";

export const fixtures = JSON.parse(readFileSync(new URL("./fixtures/alerts.json", import.meta.url), "utf8")).messages;
export const fixture = (id) => fixtures.find((m) => m.id === id);

export const OWNER = "owner@example.com";
export const OPERATOR = "operator@example.com";
export const FORWARDER = "operator.person@gmail.com";

export function makeEnv(over = {}) {
  return {
    BUSINESS: "Umbo",
    ALERT_MATCH: "Umbo Traverse City",
    OWNER_NAME: "Sarah",
    POSTER_NAME: "Ryan",
    SIGN_OFF: "The team at Umbo",
    TIME_ZONE: "America/Detroit",
    MAX_STARS: "3",
    FRESHNESS_HOURS: "24",
    MAX_REMINDERS: "3",
    DRY_RUN: "false",
    ALERT_FROM: "reviews@alerts.example.com",
    PUBLIC_URL: "https://alerts.example.workers.dev",
    OWNER_EMAIL: OWNER,
    OPERATOR_EMAIL: OPERATOR,
    ALERT_CC: OPERATOR,
    ALLOWED_FORWARDERS: FORWARDER,
    HANDLED_SECRET: "test-secret-not-real",
    ALERTS: new FakeKV(),
    EMAIL: new FakeEmail(),
    ...over,
  };
}

export class FakeKV {
  constructor() {
    this.m = new Map();
  }
  async get(k) {
    return this.m.has(k) ? this.m.get(k) : null;
  }
  async put(k, v) {
    this.m.set(k, String(v));
  }
  async delete(k) {
    this.m.delete(k);
  }
  async list({ prefix = "" } = {}) {
    return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
  }
  keys(prefix) {
    return [...this.m.keys()].filter((k) => k.startsWith(prefix));
  }
}

export class FakeEmail {
  constructor() {
    this.sent = [];
    this.failWith = null;
  }
  async send(msg) {
    if (this.failWith) throw Object.assign(new Error(this.failWith), { code: this.failWith });
    this.sent.push(msg);
    return { messageId: "m" + this.sent.length };
  }
}

// A Gmail-forwarded copy of a Google alert, as raw MIME (multipart, quoted-printable),
// the way Email Routing hands it to the Worker.
export function rawAlert(m, { from = "Google Business Profile <businessprofile-noreply@google.com>", messageId } = {}) {
  const html = "<p>" + m.plaintextBody.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>") + "</p>";
  return [
    `From: ${from}`,
    "To: someone@gmail.com",
    `Subject: ${m.subject}`,
    `Message-ID: <${messageId || m.id}@google.com>`,
    `Date: ${new Date(m.date).toUTCString()}`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="b1"',
    "",
    "--b1",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    qp(m.plaintextBody),
    "--b1",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    qp(html),
    "--b1--",
    "",
  ].join("\r\n");
}

function qp(s) {
  const bytes = new TextEncoder().encode(s.replace(/\r?\n/g, "\r\n"));
  let out = "";
  let line = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 13 && bytes[i + 1] === 10) {
      out += line + "\r\n";
      line = "";
      i++;
      continue;
    }
    const ch = (b >= 33 && b <= 126 && b !== 61) || b === 32 ? String.fromCharCode(b) : "=" + b.toString(16).toUpperCase().padStart(2, "0");
    if (line.length + ch.length > 75) {
      out += line + "=\r\n";
      line = "";
    }
    line += ch;
  }
  return out + line;
}

export function message(raw, envelopeFrom) {
  const bytes = new TextEncoder().encode(raw);
  return {
    from: envelopeFrom,
    to: "umbo-reviews@alerts.example.com",
    raw: new Response(bytes).body,
    rawSize: bytes.length,
    rejected: null,
    forwarded: [],
    setReject(r) {
      this.rejected = r;
    },
    async forward(to, headers) {
      this.forwarded.push({ to, headers: headers ? Object.fromEntries(headers) : {} });
    },
  };
}

export const gmailEnvelope = "operatorperson+caf_=umbo-reviews=alerts.example.com@gmail.com";
