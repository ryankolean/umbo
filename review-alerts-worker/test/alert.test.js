import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAlert, decideAlert, composeTakeAction, suggestedReply, redFlags } from "../src/alert.js";
import { config } from "../src/index.js";
import { fixture, makeEnv } from "./helpers.js";

const cfg = config(makeEnv());

test("single 5-star alert: stars and reviewer read, no email", () => {
  const p = parseAlert(fixture("sample-single").plaintextBody);
  assert.equal(p.stars, 5);
  assert.equal(p.reviews.length, 1);
  assert.equal(p.reviews[0].author, "Casey Sample");
  assert.match(p.reviews[0].text, /^What a great spot!!/);
  assert.equal(p.reviews[0].replyLink, "https://business.google.com/n/1/reviews/A?fid=5");
  assert.equal(decideAlert(p, cfg), null);
});

test("bundle of 5-star reviews: both read, rating-only marked, no email", () => {
  const p = parseAlert(fixture("sample-bundle").plaintextBody);
  assert.equal(p.stars, 5);
  assert.deepEqual(p.reviews.map((r) => [r.author, r.ratingOnly]), [
    ["Morgan Sample", true],
    ["Riley Sample", false],
  ]);
  assert.equal(decideAlert(p, cfg), null);
});

test("bundle mixing 5 and 2 stars: alert with every review, no suggested reply", () => {
  const p = parseAlert(fixture("sample-mixed-bundle").plaintextBody);
  assert.equal(p.stars, null);
  assert.deepEqual(p.levels.sort(), [2, 5]);
  const d = decideAlert(p, cfg);
  assert.equal(d.kind, "take-action");
  assert.equal(d.mixed, true);
  assert.equal(d.stars, 2);
  assert.equal(d.reviews.length, 2);
  const mail = composeTakeAction(d, new Date("2026-12-01T15:00:00Z"), cfg, null);
  assert.match(mail.text, /one of them is 2 stars/);
  assert.doesNotMatch(mail.text, /A reply we could post/);
});

test("2-star alert in Google's full layout: footer ignored, tracking dropped, reply suggested", () => {
  const p = parseAlert(fixture("sample-low-full-layout").plaintextBody);
  assert.equal(p.stars, 2);
  assert.equal(p.reviews.length, 1);
  const r = p.reviews[0];
  assert.equal(r.author, "jordan sample");
  assert.match(r.text, /^We waited 40 minutes/);
  assert.doesNotMatch(r.text, /Google|unsubscribe|Help Center/);
  assert.equal(r.replyLink, "https://business.google.com/n/1/reviews/F?fid=5");
  const d = decideAlert(p, cfg);
  const mail = composeTakeAction(d, new Date("2026-12-16T09:26:49Z"), cfg, "https://x/handled?id=1&sig=2");
  assert.equal(mail.subject, "Umbo: a 2-star Google review needs a look today (jordan sample, Dec 16)");
  assert.match(mail.text, /^Hi Sarah,/);
  assert.match(mail.text, /A reply we could post:\n.*Jordan/);
  assert.match(mail.text, /The team at Umbo/);
  assert.match(mail.text, /only shows the start of the review/);
  assert.match(mail.text, /https:\/\/x\/handled\?id=1&sig=2/);
  assert.match(mail.text, /\nRyan$/);
  assert.match(mail.html, /<a href="https:\/\/business.google.com\/n\/1\/reviews\/F\?fid=5">/);
});

test("1-star rating with no words: uses the rating-only lines", () => {
  const p = parseAlert(fixture("sample-low-rating-only").plaintextBody);
  const d = decideAlert(p, cfg);
  assert.equal(d.stars, 1);
  const mail = composeTakeAction(d, new Date(), cfg, null);
  assert.match(mail.text, /sam example left a rating with no words/);
  const reply = suggestedReply(d.reviews[0], cfg);
  assert.ok(cfg.replies.ratingOnly.some((l) => reply.startsWith(l.replace("{first}", "Sam").slice(0, 20))));
});

test("an alert with no readable reviewer or stars goes to the operator, not the owner", () => {
  const f = fixture("sample-unreadable");
  const p = parseAlert(f.plaintextBody, f.subject);
  assert.equal(decideAlert(p, cfg).kind, "unreadable");
});

test("non-review Google email is ignored", () => {
  const p = parseAlert(
    "These photos were just added to your Business Profile\n\nPhoto added by Someone\n\nThis email was sent to you because you indicated that you'd like to receive updates about reviews of your Business Profile.",
    "New photos were added to Umbo Traverse City",
  );
  assert.equal(decideAlert(p, cfg), null);
});

test("same reviewer always gets the same starting reply", () => {
  const r = { author: "Pat Example", ratingOnly: false };
  assert.equal(suggestedReply(r, cfg), suggestedReply(r, cfg));
});

test("red flags only alert at 4-5 stars when the client turns them on", () => {
  const body = "You got a new 5-star review\n\nAl Example\n\nGreat oysters but I got food poisoning\n\nReply to review\n<https://business.google.com/n/1/reviews/Z?fid=5>";
  assert.equal(decideAlert(parseAlert(body), cfg), null);
  const on = { ...cfg, alertOnRedFlags: true };
  const d = decideAlert(parseAlert(body), on);
  assert.deepEqual(d.flags, ["food poisoning", "poisoning"]);
  assert.deepEqual(redFlags("they discriminated", ["discriminat*"]), ["discriminat"]);
});
