/* CAIN MINIMAL THEME (logic): phone menu drawer for the sidebar, column labels for the vault
   table (shown as cards on phones), serif accent on section titles. */
(function () {
  var b = document.body; b.classList.add("cx");
  var hdr = document.querySelector("main header.cain-content");
  if (hdr && !document.getElementById("cxMenu")) {
    var m = document.createElement("button"); m.type = "button"; m.id = "cxMenu"; m.className = "cx-menu"; m.setAttribute("aria-label", "Menu"); m.setAttribute("aria-expanded", "false");
    m.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    hdr.insertBefore(m, hdr.firstChild);
    var sc = document.createElement("div"); sc.className = "cx-scrim"; document.body.appendChild(sc);
    var side = function (on) { b.classList.toggle("cx-side", on); m.setAttribute("aria-expanded", on ? "true" : "false"); var s = document.getElementById("sidebar"); if (on && s) s.classList.remove("collapsed"); };
    m.onclick = function () { side(!b.classList.contains("cx-side")); };
    sc.onclick = function () { side(false); };
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") side(false); });
    window.addEventListener("resize", function () { if (innerWidth > 768) side(false); });
  }
  document.querySelectorAll("main h2.text-4xl, main h2.text-3xl").forEach(function (h) {
    if (h.querySelector("em") || h.children.length) return;
    var t = h.textContent.trim(), i = t.lastIndexOf(" "); if (i < 1) return;
    h.textContent = t.slice(0, i + 1); var em = document.createElement("em"); em.className = "cx-em"; em.textContent = t.slice(i + 1); h.appendChild(em);
  });
  var label = function (t) {
    if (!t || !t.tHead || !t.tHead.rows[0]) return;
    var labs = Array.prototype.map.call(t.tHead.rows[0].cells, function (c) { return c.textContent.replace(/\s+/g, " ").trim(); });
    Array.prototype.forEach.call(t.tBodies, function (tb) { Array.prototype.forEach.call(tb.rows, function (tr) {
      Array.prototype.forEach.call(tr.cells, function (td, i) { if (td.colSpan > 1) return; var l = labs[i] || ""; if (td.getAttribute("data-label") !== l) td.setAttribute("data-label", l); if (!l) td.classList.add("cx-nolabel"); if ((td.textContent || "").trim().length > 34) td.classList.add("cx-wide"); });
    }); });
  };
  var all = function () { document.querySelectorAll(".table-wrap table").forEach(label); };
  all();
  new MutationObserver(function () { all(); }).observe(document.querySelector("main") || document.body, {childList: true, subtree: true});
})();
