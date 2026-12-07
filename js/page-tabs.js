/* Two pages in one: a row of tabs that swaps panels without a page load.
 *
 *   <div class="pill-group page-tabs"><a class="pill" href="#market" data-tab="market">…</a>…</div>
 *   <div class="page-panel" data-panel="market" hidden>…</div>
 *
 * The first tab is the default. The address keeps the open tab (#market), so
 * links and the back button work. PageTabs.first(name, fn) runs fn the first
 * time a tab is opened, so a tab nobody opens never requests its data. */
(function () {
  'use strict';
  var tabs = [].slice.call(document.querySelectorAll('.page-tabs [data-tab]'));
  var names = tabs.map(function (t) { return t.dataset.tab; });
  var waiting = {}, current = null, baseTitle = document.title;

  function wanted() {
    var h = location.hash.slice(1);
    return names.indexOf(h) >= 0 ? h : names[0];
  }
  function show() {
    var name = wanted();
    if (name === current) return;
    var firstRun = current === null;
    current = name;
    document.querySelectorAll('[data-panel]').forEach(function (p) { p.hidden = p.dataset.panel !== name; });
    tabs.forEach(function (t) {
      var on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      if (on) { t.setAttribute('aria-current', 'page'); document.title = t.dataset.title || baseTitle; }
      else t.removeAttribute('aria-current');
    });
    if (!firstRun) {
      var main = document.querySelector('main');
      if (main) main.scrollTop = 0;
      window.scrollTo(0, 0);
    }
    var jobs = waiting[name] || [];
    waiting[name] = null;
    jobs.forEach(function (fn) { fn(); });
    /* Charts drawn while their panel was hidden have no width yet. */
    window.dispatchEvent(new Event('resize'));
  }
  window.PageTabs = {
    first: function (name, fn) {
      if (waiting[name] === null || current === name) fn();
      else (waiting[name] = waiting[name] || []).push(fn);
    }
  };
  window.addEventListener('hashchange', show);
  show();
})();
