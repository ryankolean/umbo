# Review alerts Worker

A Cloudflare Email Worker that emails Sarah the same day a Google review of 3 stars or less comes in, with a starting reply, and reminds her every 24 hours (3 times at most) until it's marked handled. 4 and 5 star reviews send nothing. It replaces the Google Apps Script in the review scorer kit.

- `src/alert.js`: reads Google's alert email and writes the take-action and reminder emails. No AI: the same alert always gives the same email.
- `src/index.js`: the Worker. `email()` takes forwarded alerts, `scheduled()` sends reminders hourly, `fetch()` serves the "Mark it handled" page.
- `src/client.js`: Umbo's starting replies and red-flag words.
- `wrangler.jsonc`: names, timings and test mode. Addresses are secrets, not in this public repo.

Setup, going live and stopping it: [SETUP.md](SETUP.md). Tests: `npm install && npm test`.
