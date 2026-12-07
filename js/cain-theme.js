/* CAIN MINIMAL THEME (logic), shared by every page that loads /css/cain-theme.css.
   - phones: the sidebar becomes a slide-out menu (pages with #sidebar); top-nav pages get a link sheet
   - serif accent on the last word of page titles
   - column labels on tables so they can show as cards on phones
   Restyles only: no handler, id or flow on the page is changed. */
(function () {
  var b = document.body; b.classList.add("cx");
  var fam = b.classList.contains("cx-app") ? "app" : b.classList.contains("cx-site") ? "site" : b.classList.contains("cx-doc") ? "doc" : "home";
  var burger = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';

  /* ---- sidebar drawer (landing page + sidebar pages) */
  var sideEl = document.getElementById("sidebar");
  var hdr = fam === "home" ? document.querySelector("main header.cain-content")
          : fam === "app" && sideEl ? document.querySelector(".cain-topbar, main > header, main header.sticky, main .top-nav, main header") : null;
  if (hdr && !document.getElementById("cxMenu")) {
    var m = document.createElement("button"); m.type = "button"; m.id = "cxMenu"; m.className = "cx-menu"; m.setAttribute("aria-label", "Menu"); m.setAttribute("aria-expanded", "false");
    m.innerHTML = burger;
    hdr.insertBefore(m, hdr.firstChild);
    var sc = document.createElement("div"); sc.className = "cx-scrim"; b.appendChild(sc);
    var side = function (on) { b.classList.toggle("cx-side", on); m.setAttribute("aria-expanded", on ? "true" : "false"); var s = document.getElementById("sidebar"); if (on && s) s.classList.remove("collapsed"); };
    m.onclick = function () { side(!b.classList.contains("cx-side")); };
    sc.onclick = function () { side(false); };
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") side(false); });
    window.addEventListener("resize", function () { if (innerWidth > 768) side(false); });
    /* following a link inside the drawer closes it */
    if (sideEl) sideEl.addEventListener("click", function (e) { var a = e.target.closest && e.target.closest("a[href]"); if (a && innerWidth <= 768) side(false); });
  }

  /* ---- top-nav pages: the links the phone layout hides go into a sheet */
  if (fam === "site") {
    var nav = document.querySelector("body > nav, nav#nav");
    var links = nav ? nav.querySelectorAll(".nav-center a.nav-link[href]:not([href='#']), .nav-links a.nav-link[href], .nav-dd-menu a[href]") : [];
    if (nav && links.length && !document.getElementById("cxNavBtn")) {
      var sheet = document.createElement("div"); sheet.className = "cx-sheet"; sheet.id = "cxSheet";
      var list = '<i></i><nav aria-label="Pages"><button type="button" class="cx-sheet-x" aria-label="Close">&times;</button>';
      var seen = {};
      Array.prototype.forEach.call(links, function (a) {
        var h = a.getAttribute("href"), t = a.textContent.replace(/\s+/g, " ").trim();
        if (!t || seen[h + t]) return; seen[h + t] = 1;
        var ext = /^https?:|^mailto:/.test(h) && h.indexOf(location.host) < 0;
        list += '<a href="' + h.replace(/"/g, "&quot;") + '"' + (a.classList.contains("active") ? ' class="on"' : "") + (ext && /^http/.test(h) ? ' target="_blank" rel="noopener"' : "") + ">" + t.replace(/</g, "&lt;") + "</a>";
      });
      sheet.innerHTML = list + "</nav>";
      b.appendChild(sheet);
      var nb = document.createElement("button"); nb.type = "button"; nb.id = "cxNavBtn"; nb.className = "cx-nav-btn"; nb.setAttribute("aria-label", "Menu"); nb.innerHTML = burger;
      var right = nav.querySelector(".nav-right");
      var nl = nav.querySelector(".nav-links");
      if (right) right.insertBefore(nb, right.firstChild); else if (nl) nl.insertBefore(nb, nl.firstChild); else nav.appendChild(nb);
      var open = function (on) { sheet.classList.toggle("on", on); };
      nb.onclick = function () { open(true); };
      sheet.querySelector("i").onclick = function () { open(false); };
      sheet.querySelector(".cx-sheet-x").onclick = function () { open(false); };
      document.addEventListener("keydown", function (e) { if (e.key === "Escape") open(false); });
    }
  }

  /* ---- serif accent on the last word of a title */
  var accent = function (h) {
    if (!h || h.querySelector("em") || h.children.length) return;
    var t = h.textContent.replace(/\s+/g, " ").trim(), i = t.lastIndexOf(" "); if (i < 1) return;
    h.textContent = t.slice(0, i + 1); var em = document.createElement("em"); em.className = "cx-em"; em.textContent = t.slice(i + 1); h.appendChild(em);
  };
  if (fam === "home") document.querySelectorAll("main h2.text-4xl, main h2.text-3xl").forEach(accent);
  if (fam === "app") accent(document.querySelector("main .page-title, main h1"));
  if (fam === "doc") accent(document.querySelector(".doc-title"));

  /* ---- table column labels (cards on phones) */
  var label = function (t, mark) {
    if (!t || !t.tHead || !t.tHead.rows[0]) return;
    var labs = Array.prototype.map.call(t.tHead.rows[0].cells, function (c) { return c.textContent.replace(/[\u25b2\u25bc\u2191\u2193]/g, "").replace(/\s+/g, " ").trim(); });
    if (mark) { if (labs.length < 3) return; if (!t.classList.contains("cx-cards")) t.classList.add("cx-cards"); }
    Array.prototype.forEach.call(t.tBodies, function (tb) { Array.prototype.forEach.call(tb.rows, function (tr) {
      Array.prototype.forEach.call(tr.cells, function (td, i) { if (td.colSpan > 1) return; var l = labs[i] || ""; if (td.getAttribute("data-label") !== l) td.setAttribute("data-label", l); if (!l && !td.classList.contains("cx-nolabel")) td.classList.add("cx-nolabel"); if ((td.textContent || "").trim().length > 34 && !td.classList.contains("cx-wide")) td.classList.add("cx-wide"); });
    }); });
  };
  var all = function () {
    if (fam === "home") document.querySelectorAll(".table-wrap table").forEach(function (t) { label(t, false); });
    if (fam === "app") document.querySelectorAll("main table:not([data-keep])").forEach(function (t) { label(t, true); });   // data-keep: narrow enough to stay a table on phones
  };
  all();
  if (fam === "home" || fam === "app") {
    var queued = false;
    new MutationObserver(function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; all(); }); })
      .observe(document.querySelector("main") || b, { childList: true, subtree: true });
  }
})();
