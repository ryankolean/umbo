# Dated menus

Umbo's rule: a menu change goes live on the day it starts and not before, and a
limited menu comes down on its own after its last day. The site does this with
date windows, so a menu change is one pull request merged any time ahead, with
nothing to do on the day.

## Marking a block

Any element on any page can carry a window. Dates are calendar days in
Traverse City (America/Detroit), and both ends are inclusive. Leave off either
end for an open window.

| Attributes | Shown |
| --- | --- |
| `data-show-from="2026-12-03" data-show-until="2026-12-30"` | only Dec 3 through Dec 30 |
| `data-show-from="2027-01-14"` | from Jan 14 on (a new permanent menu) |
| `data-show-until="2027-01-13"` | through Jan 13 (the menu it replaces) |
| `data-hide-from="2026-12-03" data-hide-until="2026-12-30"` | every day except Dec 3 through Dec 30 |

Use the `hide` pair on the regular menu when a limited menu stands in for it
and the regular one comes back afterwards. Use a `show-until` / `show-from`
pair with consecutive dates when one menu replaces another for good.

The December prix fixe on `menu.html` is the reference: the regular tasting
menu and the prix fixe are two `.tasting__edition` blocks inside one
`#tasting` section, so links to `menu.html#tasting` land on whichever is
showing.

## Shipping a change

1. Add the new block next to the one it replaces, with its window, and give
   the old one the matching window.
2. Run `./scripts/date-windows.py`, which sets the `hidden` attribute for
   today, then `./scripts/menu-jsonld.py`, which leaves hidden blocks out of the
   structured data. Commit both results with the change.
3. Preview another day with `./scripts/date-windows.py --date 2026-12-03`
   (then `./scripts/menu-jsonld.py` to see its JSON-LD). Put today back before
   committing: `./scripts/date-windows.py`.
4. Pages that use windows load `assets/js/date-windows.js` without `defer`,
   after the last windowed block and before `main.js`.

## How the switch happens

- **In the browser:** `assets/js/date-windows.js` sets each block for the
  visitor's current day in Traverse City, so the change shows at midnight.
- **In the committed HTML:** the Date windows workflow
  (`.github/workflows/date-windows.yml`) runs hourly from just after midnight
  to 7am ET, and again after every scheduled Site health run, because GitHub
  often starts the hourly runs late. It never switches early, because the
  scripts go by the date in Traverse City. It runs both scripts, and when
  anything changed it commits to `master` and asks Pages to rebuild. Crawlers,
  visitors without JavaScript and the JSON-LD follow within hours.
- **In CI:** the Content checks workflow runs `./scripts/date-windows.py
  --check` on every pull request and push. It fails when a block is set wrong
  for today, a date is malformed, or a window ends before it starts. It warns,
  without failing, about windows that ended more than 30 days ago.

A failed Date windows run emails Ryan. If the push is ever refused (for
example after branch protection is added to `master`), the browser switch
still works, but crawlers and the JSON-LD lag until someone runs the scripts
and merges the result.

## Cleaning up

Once a limited menu is over, delete its block and drop the `data-hide-*`
attributes from the menu it stood in for, then rerun both scripts. The check's
warning after 30 days is the reminder.
