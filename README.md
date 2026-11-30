# Umbo — Traverse City

Website for Umbo, a restaurant in Traverse City, Michigan.

Elevated rebuild. Design specs and assets captured from the previous site
(eatumbo.com) and their Instagram (@umbotraversecity).

Hosted on GitHub Pages at **https://eatumbo.com** (apex; `www` redirects to it).
The canonical base URL lives in one place — change it with
`./scripts/set-base-url.sh https://new-domain.com`, never by hand.

## Events

Each event gets its own page with `FoodEvent` JSON-LD and a teaser on
`events.html`. Follow `docs/events.md` to add or retire one, and run
`./scripts/event-check.py`, which also runs daily in CI and fails on a past
event that was never retired.

## Menu content

Every menu change is locked to the dates it is served. The current menu stays
up until the day the new one starts, and a seasonal or holiday menu comes down
on its own after its last day. Nobody edits the site on the morning of a
change: both versions go in ahead of time, each marked with a date window, and
the site switches by itself. How to mark them is in `docs/menu-windows.md`.

Dates are printed only inside a dated block (the December prix fixe says
"december 3 – 30"), because that text disappears with the block. Everywhere
else menu content carries no date ranges: not the permanent menu, not the
catering menu in `events.html`, not `llms.txt` or the FAQ, which have no
windows and would go stale.

The structured data repeats every dish and catering package, so after any edit
to `menu.html` or `events.html` run `./scripts/menu-jsonld.py` and commit the
result with the change. It leaves out blocks that are hidden today.
`./scripts/menu-jsonld.py --check` exits 1 if either page has drifted from its
visible rows, and `./scripts/date-windows.py --check` exits 1 if a dated block
is shown or hidden on the wrong day.

## FAQ

The visit page FAQ is written once, in the visible `<dt>`/`<dd>` pairs. The
`FAQPage` JSON-LD in the head is generated from them: after any FAQ edit run
`./scripts/faq-jsonld.py` and commit the result. Never edit the JSON-LD copy by
hand.

The Content checks workflow runs the `--check`s on every pull request and on
every push to `master`, so a page edited without its generator fails CI.
`llms.txt` restates the same facts and is not generated; update it in the same
commit as any hours, reservation, menu or catering change.
