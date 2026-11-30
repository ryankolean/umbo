/* Date windows: show or hide a block by the calendar date in Traverse City.
 *
 *   data-show-from="2026-12-03" data-show-until="2026-12-30"   shown only on those days
 *   data-hide-from="2026-12-03" data-hide-until="2026-12-30"   hidden only on those days
 *
 * Either end may be left off, and both dates are inclusive. The committed HTML
 * already carries the right `hidden` state for the day (scripts/date-windows.py
 * sets it, and the Date windows workflow commits it every morning), so crawlers
 * and visitors without JavaScript see the right menu. This script only covers
 * the hours between midnight and that commit. Load it without defer, after the
 * last windowed block, so it runs before the page paints. See docs/menu-windows.md.
 */
(function () {
  var today;
  try {
    today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
  } catch (e) {
    return; // No time zone support: keep the committed state.
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return;

  var inRange = function (from, until) {
    return (!from || today >= from) && (!until || today <= until);
  };
  var sel = '[data-show-from],[data-show-until],[data-hide-from],[data-hide-until]';
  Array.prototype.forEach.call(document.querySelectorAll(sel), function (el) {
    var d = el.dataset, visible = true;
    if (d.showFrom || d.showUntil) visible = inRange(d.showFrom, d.showUntil);
    if ((d.hideFrom || d.hideUntil) && inRange(d.hideFrom, d.hideUntil)) visible = false;
    el.hidden = !visible;
  });
})();
