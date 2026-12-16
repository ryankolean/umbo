# Umbo review alerts on Cloudflare: setup

This Worker replaces the Google Apps Script alert. Nothing is turned on until the steps below are done, and it starts in test mode.

## What it does

1. Ryan's Gmail forwards Google's review alert emails for Umbo to an address on a Cloudflare domain.
2. Email Routing hands each one to this Worker, which reads the reviewer, the star rating, the review text and the reply page.
3. **3 stars or less:** Sarah gets a "needs a look today" email right away, with the review, its reply page and a starting reply from `src/client.js`. Ryan gets a copy (`ALERT_CC`), and replies go to Ryan (`REPLY_TO`).
4. **4 or 5 stars:** nothing is sent. Those keep coming to Ryan as drafts through the daily review check.
5. **Reminders:** an hourly check sends a reminder once an alert is 24 hours old, then once a day, 3 at most, until someone marks it handled.
6. **Marking it handled:** every email has a "Mark it handled" link. It opens a page with one button; pressing it stops the reminders. The link is signed, so it only works for that alert, and the button (not the link) does the marking, so a mail scanner that opens links can't mark it by accident.
7. **If something goes wrong:** an alert the Worker can't read goes to Ryan only. If a send fails, the original alert is forwarded to Ryan and the hourly check tries the send again.

No Google sign-in, token or script is involved. The Worker only reads mail that Ryan's Gmail forwarded; anything else sent to the address is refused.

## Choosing the domain

The forwarding address and the sender need a domain whose DNS is on Cloudflare.

- **eatumbo.com is not a good fit right now.** Its DNS is at Porkbun and its mail goes to Google Workspace (Sarah's inbox). Email Routing would need the zone moved to Cloudflare, and turning it on for the bare domain would take over that mail. A subdomain would avoid that, but only after a DNS move.
- **One of Ryan's own domains already on Cloudflare** is the simple choice, for example the Summit domain or the domain the client inquiry forms send from. If that domain already receives mail somewhere else, use a subdomain (for example `alerts.<domain>`) so its existing mail isn't touched.

Example addresses: `umbo-reviews@<domain>` to receive, `reviews@<domain>` to send.

## Ryan's one-time steps

About 20 minutes. Steps 1 to 7 can be done by Claude in Chrome on the Mac with Ryan watching, except signing in.

1. **Pick the domain** (see above).
2. **Turn on Email Routing** for it: Cloudflare dashboard > Compute & AI > Email Service > Email Routing > Onboard Domain, or `npx wrangler email routing enable <domain>`. Skip if it's already on.
3. **Turn on Email Sending** for the same domain: Email Service > Email Sending > Onboard Domain, or `npx wrangler email sending enable <domain>`. This adds the SPF and DKIM records.
4. **Verify destination addresses** under Email Routing > Destination addresses:
   - Ryan's Gmail (the Worker passes Gmail's confirmation email and anything odd there).
   - Sarah's address, **if the account is on the Workers Free plan**: Cloudflare only lets Free plans send to verified addresses. Sarah gets one email from Cloudflare and clicks the link. On Workers Paid this isn't needed.
5. **Make the storage and set the settings** (in this folder):
   ```
   npm install
   npx wrangler login
   npx wrangler kv namespace create ALERTS
   ```
   Put the printed id in `wrangler.jsonc` (`REPLACE_WITH_KV_NAMESPACE_ID`), and set `ALERT_FROM` to the sending address. Then the secrets:
   ```
   npx wrangler secret put OWNER_EMAIL          # Sarah's address
   npx wrangler secret put OPERATOR_EMAIL       # Ryan's Gmail
   npx wrangler secret put ALLOWED_FORWARDERS   # Ryan's Gmail (the account that forwards)
   npx wrangler secret put ALERT_CC             # Ryan's Gmail, for a copy of each alert
   npx wrangler secret put HANDLED_SECRET       # paste the output of: openssl rand -base64 32
   ```
6. **Deploy in test mode:** `npx wrangler deploy`. Copy the `workers.dev` address it prints into `PUBLIC_URL` in `wrangler.jsonc` and deploy again, so the emails get the "Mark it handled" link.
7. **Point the address at the Worker:** Email Routing > Routing rules > Create address `umbo-reviews@<domain>` > action "Send to a Worker" > `umbo-review-alerts`.
8. **Gmail forwarding (Ryan's step):** Gmail > Settings > Forwarding and POP/IMAP > Add a forwarding address > `umbo-reviews@<domain>`. Gmail emails a confirmation to that address; the Worker passes it to Ryan's Gmail. Click the link in it.
9. **Gmail filter:** search `from:businessprofile-noreply@google.com "Umbo Traverse City"`, create filter, tick **Forward it to** `umbo-reviews@<domain>`. Leave the original in the inbox so the daily review check still sees it.
10. **Check it in test mode:** while test mode is on, every email goes only to Ryan, marked [TEST]. Run `npx wrangler tail` and wait for the next Google alert; a line like `Review alert: no-alert ...` (4-5 stars) or a [TEST] email (3 stars or less) shows the chain works.
11. **Go live (only on Ryan's yes):** set `"DRY_RUN": "false"` in `wrangler.jsonc` and `npx wrangler deploy`.

## Day to day

- Sarah (or Ryan) presses **Mark it handled** once a reply is posted or they decide not to reply.
- To change the starting replies or red-flag words, edit `src/client.js`. To change names, the star cut-off or reminder timing, edit `vars` in `wrangler.jsonc`. Then `npx wrangler deploy`.
- Logs: `npx wrangler tail`, or Workers > umbo-review-alerts > Logs in the dashboard.

## Stop it

Delete the Gmail filter, or the Email Routing rule, and nothing more comes in. `npx wrangler delete` removes the Worker and its reminders.

## Tests

`npm test` runs the parser and the Worker (email, reminders, mark handled) against Google's alert layouts in `test/fixtures/alerts.json`, with fake email and storage. Nothing is sent.

## Using it for another Summit client

Copy this folder, change `vars` in `wrangler.jsonc` (business, the listing name Google uses in its alerts, owner and poster names, sign-off), the Worker `name`, and the lines in `src/client.js`. Each client gets its own forwarding address and Gmail filter. Addresses stay in secrets, never in files.
