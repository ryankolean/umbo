#!/usr/bin/env python3
"""
date-windows.py - set the `hidden` attribute on date-windowed blocks for today.

Any element on any page can carry a date window, as calendar dates in Traverse
City (America/Detroit), both ends inclusive and either end optional:

    data-show-from="2026-12-03" data-show-until="2026-12-30"   shown only on those days
    data-hide-from="2026-12-03" data-hide-until="2026-12-30"   hidden only on those days

This script adds `hidden` to every block outside its window and removes it from
every block inside one, so the committed HTML (what crawlers, no-JS visitors and
the generated JSON-LD see) matches the day. assets/js/date-windows.js does the
same in the browser, which covers the hours before the morning commit.

    ./scripts/date-windows.py                    # rewrite every page for today
    ./scripts/date-windows.py --date 2026-12-03  # rewrite for another day (to preview)
    ./scripts/date-windows.py --check            # exit 1 if a page is wrong for today

After a rewrite, run ./scripts/menu-jsonld.py: it leaves hidden blocks out of the
structured data. The Date windows workflow runs both every morning and commits
the result. --check also fails on a malformed date or a window that ends before
it starts, and lists windows that ended more than 30 days ago so they get
retired. See docs/menu-windows.md.
"""

import argparse
import datetime as dt
import re
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
ATTRS = ("data-show-from", "data-show-until", "data-hide-from", "data-hide-until")
TAG = re.compile(r"<[a-zA-Z][^<>]*\sdata-(?:show|hide)-(?:from|until)=\"[^\"]*\"[^<>]*>")
ATTR = re.compile(r'\s(data-(?:show|hide)-(?:from|until))="([^"]*)"')
HIDDEN = re.compile(r'\shidden(?:="(?:hidden)?")?(?=[\s/>])')
STALE_DAYS = 30


def today_in_tc():
    return dt.datetime.now(ZoneInfo("America/Detroit")).date()


def parse(value, where, errors):
    try:
        return dt.date.fromisoformat(value) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else None
    except ValueError:
        return None


def visible_on(win, day):
    def inside(lo, hi):
        return (lo is None or day >= lo) and (hi is None or day <= hi)
    shown = True
    if win.get("data-show-from") or win.get("data-show-until"):
        shown = inside(win.get("data-show-from"), win.get("data-show-until"))
    if (win.get("data-hide-from") or win.get("data-hide-until")) and inside(
            win.get("data-hide-from"), win.get("data-hide-until")):
        shown = False
    return shown


def process(path, day, errors, stale):
    html = path.read_text()

    def fix(match):
        tag = match.group(0)
        line = html.count("\n", 0, match.start()) + 1
        where = f"{path.name}:{line}"
        win = {}
        for name, value in ATTR.findall(tag):
            date = parse(value, where, errors)
            if date is None:
                errors.append(f"{where}: {name}=\"{value}\" is not a YYYY-MM-DD date")
                return tag
            win[name] = date
        for kind in ("show", "hide"):
            lo, hi = win.get(f"data-{kind}-from"), win.get(f"data-{kind}-until")
            if lo and hi and hi < lo:
                errors.append(f"{where}: data-{kind}-until {hi} is before data-{kind}-from {lo}")
                return tag
        if win.get("data-show-until") and day - win["data-show-until"] > dt.timedelta(days=STALE_DAYS):
            stale.append(f"{where}: shown only through {win['data-show-until']}; remove the block")
        elif win.get("data-hide-until") and day - win["data-hide-until"] > dt.timedelta(days=STALE_DAYS):
            stale.append(f"{where}: hide window ended {win['data-hide-until']}; drop its data-hide-* attributes")
        bare = HIDDEN.sub("", tag)
        if visible_on(win, day):
            return bare
        return bare[:-2] + " hidden />" if bare.endswith("/>") else bare[:-1] + " hidden>"

    new = TAG.sub(fix, html)
    return html, new


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="exit 1 if a page is wrong for the day")
    ap.add_argument("--date", type=dt.date.fromisoformat, help="YYYY-MM-DD, default today in Traverse City")
    args = ap.parse_args()
    day = args.date or today_in_tc()

    errors, stale, changed = [], [], []
    pages = sorted(p for p in ROOT.rglob("*.html") if ".git" not in p.parts)
    for path in pages:
        old, new = process(path, day, errors, stale)
        if old != new:
            changed.append(path)
            if not args.check:
                path.write_text(new)
    for line in stale:
        print(f"::warning::{line}" if args.check else f"retire: {line}")
    for line in errors:
        print(f"error: {line}", file=sys.stderr)
    names = ", ".join(str(p.relative_to(ROOT)) for p in changed) or "nothing"
    if args.check:
        if changed:
            print(f"wrong for {day}: {names}. Run ./scripts/date-windows.py and "
                  f"./scripts/menu-jsonld.py, then commit.", file=sys.stderr)
        else:
            print(f"date windows up to date for {day}")
        sys.exit(1 if changed or errors else 0)
    print(f"{day}: rewrote {names}")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
