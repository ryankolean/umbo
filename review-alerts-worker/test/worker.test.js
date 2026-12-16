import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { runReminders, forwarderAllowed, sign } from "../src/index.js";
import { fixture, makeEnv, rawAlert, message, gmailEnvelope, OWNER, OPERATOR } from "./helpers.js";

const HOUR = 3600 * 1000;

async function deliver(env, id, opts = {}) {
  const msg = message(rawAlert(fixture(id), opts), opts.envelope || gmailEnvelope);
  await worker.email(msg, env, {});
  return msg;
}

test("2-star alert forwarded by Gmail: owner gets the take-action email right away", async () => {
  const env = makeEnv();
  const msg = await deliver(env, "sample-low-full-layout");
  assert.equal(msg.rejected, null);
  assert.equal(env.EMAIL.sent.length, 1);
  const m = env.EMAIL.sent[0];
  assert.deepEqual(m.to, [OWNER]);
  assert.deepEqual(m.cc, [OPERATOR]);
  assert.equal(m.replyTo, OPERATOR);
  assert.deepEqual(m.from, { email: "reviews@alerts.example.com", name: "Umbo alerts" });
  assert.match(m.subject, /^Umbo: a 2-star Google review needs a look today \(jordan sample, Dec 16\)$/);
  assert.match(m.text, /didn’t live up to the\.\.\./, "quoted-printable and curly quotes decode");
  assert.ok(m.html.length > 0);
  const open = env.ALERTS.keys("open:");
  assert.equal(open.length, 1);
  const rec = JSON.parse(await env.ALERTS.get(open[0]));
  assert.equal(rec.reminders, 0);
  assert.ok(rec.sentAt);
  const link = /https:\/\/alerts\.example\.workers\.dev\/handled\?id=([^&]+)&sig=(\S+)/.exec(m.text);
  assert.ok(link, "has a mark-handled link");
  assert.equal(link[2], await sign(env, link[1]));
});

test("test mode sends only to the operator, marked [TEST]", async () => {
  const env = makeEnv({ DRY_RUN: "true" });
  await deliver(env, "sample-low-full-layout");
  const m = env.EMAIL.sent[0];
  assert.equal(m.to, OPERATOR);
  assert.equal(m.cc, undefined);
  assert.match(m.subject, /^\[TEST\] /);
  assert.match(m.text, /^\(Test mode: this would go to owner@example\.com, copy to operator@example\.com\.\)/);
});

test("DRY_RUN missing means test mode", async () => {
  const env = makeEnv({ DRY_RUN: undefined });
  await deliver(env, "sample-low-full-layout");
  assert.equal(env.EMAIL.sent[0].to, OPERATOR);
});

test("4-5 star alerts send nothing", async () => {
  const env = makeEnv();
  await deliver(env, "sample-single");
  await deliver(env, "sample-bundle");
  assert.equal(env.EMAIL.sent.length, 0);
  assert.equal(env.ALERTS.keys("open:").length, 0);
});

test("mixed bundle with a 2-star review alerts the owner", async () => {
  const env = makeEnv();
  await deliver(env, "sample-mixed-bundle");
  assert.equal(env.EMAIL.sent.length, 1);
  assert.match(env.EMAIL.sent[0].subject, /a 2-star Google review/);
});

test("the same alert forwarded twice is only sent once", async () => {
  const env = makeEnv();
  await deliver(env, "sample-low-full-layout");
  await deliver(env, "sample-low-full-layout");
  assert.equal(env.EMAIL.sent.length, 1);
});

test("mail not forwarded by the allowed Gmail is refused", async () => {
  const env = makeEnv();
  const msg = await deliver(env, "sample-low-full-layout", { envelope: "someone@evil.example" });
  assert.ok(msg.rejected);
  assert.equal(env.EMAIL.sent.length, 0);
});

test("Gmail's forwarding confirmation is passed to the operator", async () => {
  const env = makeEnv();
  const raw = rawAlert(
    { id: "c", date: "2026-12-16T00:00:00Z", subject: "Gmail Forwarding Confirmation", plaintextBody: "Confirmation code: 123" },
    { from: "Gmail Team <forwarding-noreply@google.com>" },
  );
  const msg = message(raw, "forwarding-noreply@google.com");
  await worker.email(msg, env, {});
  assert.deepEqual(msg.forwarded.map((f) => f.to), [OPERATOR]);
  assert.equal(env.EMAIL.sent.length, 0);
});

test("forwarded mail that isn't a Google alert goes to the operator", async () => {
  const env = makeEnv();
  const msg = await deliver(env, "sample-low-full-layout", { from: "Someone <someone@example.com>" });
  assert.equal(msg.forwarded[0].to, OPERATOR);
  assert.equal(env.EMAIL.sent.length, 0);
});

test("an alert for another business is skipped", async () => {
  const env = makeEnv({ ALERT_MATCH: "Some Other Place" });
  await deliver(env, "sample-low-full-layout");
  assert.equal(env.EMAIL.sent.length, 0);
});

test("an alert that can't be read goes to the operator only", async () => {
  const env = makeEnv();
  await deliver(env, "sample-unreadable");
  assert.equal(env.EMAIL.sent.length, 1);
  assert.deepEqual(env.EMAIL.sent[0].to, [OPERATOR]);
  assert.match(env.EMAIL.sent[0].subject, /couldn't read/);
});

test("a failed send keeps the alert, forwards the original to the operator, and the hourly run retries", async () => {
  const env = makeEnv();
  env.EMAIL.failWith = "E_RECIPIENT_PLAN_RESTRICTED";
  const msg = await deliver(env, "sample-low-full-layout");
  assert.equal(msg.forwarded[0].to, OPERATOR);
  assert.equal(msg.forwarded[0].headers["x-review-alert-error"], "E_RECIPIENT_PLAN_RESTRICTED");
  const [key] = env.ALERTS.keys("open:");
  assert.equal(JSON.parse(await env.ALERTS.get(key)).sentAt, null);
  env.EMAIL.failWith = null;
  const s = await runReminders(env, new Date());
  assert.equal(s.retried, 1);
  assert.deepEqual(env.EMAIL.sent[0].to, [OWNER]);
});

test("reminders: after 24 hours, then daily, 3 at most, then the alert closes", async () => {
  const env = makeEnv();
  await deliver(env, "sample-low-full-layout");
  const [key] = env.ALERTS.keys("open:");
  const t0 = new Date(JSON.parse(await env.ALERTS.get(key)).sentAt).getTime();
  const at = (h) => runReminders(env, new Date(t0 + h * HOUR));
  assert.equal((await at(23)).reminded, 0);
  assert.equal((await at(25)).reminded, 1);
  assert.equal((await at(30)).reminded, 0);
  assert.equal((await at(49)).reminded, 1);
  assert.equal((await at(73)).reminded, 1);
  assert.equal((await at(90)).reminded, 0);
  assert.equal((await at(97)).closed, 1);
  assert.equal(env.ALERTS.keys("open:").length, 0);
  const reminders = env.EMAIL.sent.slice(1);
  assert.equal(reminders.length, 3);
  assert.match(reminders[0].subject, /^Re: Umbo: a 2-star Google review/);
  assert.match(reminders[0].text, /The 2-star Google review from jordan sample doesn't have a reply yet\./);
  assert.match(reminders[0].text, /Reply page for jordan sample: https:\/\/business\.google\.com/);
  assert.match(reminders[0].text, /\/handled\?id=/);
});

test("mark handled: GET asks, POST marks it, and reminders stop", async () => {
  const env = makeEnv();
  await deliver(env, "sample-low-full-layout");
  const link = /(https:\/\/alerts\.example\.workers\.dev\/handled\?id=([^&]+)&sig=(\S+))/.exec(env.EMAIL.sent[0].text);
  const [, url, id, sig] = link;

  let res = await worker.fetch(new Request(url), env);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Mark this review handled\?[\s\S]*<form method="post"/);
  assert.equal(env.ALERTS.keys("open:").length, 1, "a GET alone changes nothing");

  const bad = await worker.fetch(new Request(url.replace(sig, sig.slice(0, -2) + "AA")), env);
  assert.equal(bad.status, 403);

  const body = new URLSearchParams({ id, sig });
  res = await worker.fetch(new Request("https://alerts.example.workers.dev/handled", { method: "POST", body }), env);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Marked handled/);
  assert.equal(env.ALERTS.keys("open:").length, 0);
  assert.equal(env.ALERTS.keys("handled:").length, 1);

  const s = await runReminders(env, new Date(Date.now() + 30 * HOUR));
  assert.equal(s.reminded, 0);
  res = await worker.fetch(new Request(url), env);
  assert.match(await res.text(), /Nothing left to do/);
});

test("other paths are not found", async () => {
  const res = await worker.fetch(new Request("https://alerts.example.workers.dev/"), makeEnv());
  assert.equal(res.status, 404);
});

test("no PUBLIC_URL means no link, and the email still goes out", async () => {
  const env = makeEnv({ PUBLIC_URL: "" });
  await deliver(env, "sample-low-full-layout");
  assert.doesNotMatch(env.EMAIL.sent[0].text, /handled/);
});

test("forwarder check reads Gmail's forwarding envelope", () => {
  const allowed = ["operator.person@gmail.com"];
  assert.ok(forwarderAllowed("operatorperson+caf_=umbo=x.com@gmail.com", allowed));
  assert.ok(forwarderAllowed("Operator.Person@googlemail.com", allowed));
  assert.ok(!forwarderAllowed("operatorperson@evil.com", allowed));
  assert.ok(!forwarderAllowed("someoneelse+caf_=x@gmail.com", allowed));
  assert.ok(!forwarderAllowed("anyone@gmail.com", []));
});
