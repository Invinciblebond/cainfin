/* ============================================================================
 * js/sidebar.js - Cain Finance shared navigation (Dream top bar)
 * ----------------------------------------------------------------------------
 * SINGLE SOURCE OF TRUTH for site navigation. Edit the arrays below and every
 * page that loads this file updates. The file name is kept so no page needs to
 * change its <script> tag.
 *
 * Usage - one plain <script src> (no defer / no async / no type=module), placed
 * where the old <aside id="sidebar"> sat, or first thing in <body>:
 *
 *     <script src="/js/sidebar.js"></script>
 *
 * It draws, at its own position while the page is still parsing:
 *   #cain-topnav   brand, primary tabs, "More" menu, page finder, phone menu,
 *                  and a slot the page's wallet button is moved into
 *
 * Styling lives in /css/cain-dream.css. Nothing here changes how a page works:
 * the wallet root (#cain-wallet-root) and shop's #connect-btn are MOVED, not
 * re-created, so their React root, listeners and ids stay exactly as they were.
 * ========================================================================== */
(function () {
  'use strict';

  var thisScript = document.currentScript;
  var LOGO = 'https://i.postimg.cc/nLK3nxCS/6fff818b-2da5-4e55-8836-05ca193b7ffb-removebg-preview.png';

  /* ── Primary tabs ─────────────────────────────────────────────────────────
   * label - tab text
   * href  - link target
   * match - pathnames that light this tab up as the active page
   * ------------------------------------------------------------------------ */
  var TABS = [
    { label: 'Earn', href: '/',
      /* Vault detail pages live under Earn, so they highlight it too. */
      match: ['/', '/index.html', '/vault.html', '/sp500lp.html', '/solusdcvault.html', '/MainVaultPage.html', '/Pools.html'] },
    { label: 'Swap', href: '/Swap.html', match: ['/Swap.html'] },
    { label: 'Lending', href: '/Lending.html', match: ['/Lending.html'] },
    { label: 'Portfolio', href: '/Portfolio.html', match: ['/Portfolio.html'] },
    { label: 'Quant', href: '/PumpFunQuant.html', match: ['/PumpFunQuant.html'] },
    { label: '$CAIN', href: '/CainToken.html', match: ['/CainToken.html', '/Tokenomics.html'] }
  ];

  /* ── "More" menu: { head } is a section label, { sep } a divider ─────── */
  var MORE = [
    { head: 'Data' },
    { label: 'Yields & Market', href: '/YieldLeaderboard.html', match: ['/YieldLeaderboard.html', '/MarketInfo.html'] },
    { label: 'Byreal Pools', href: '/Pools.html', match: ['/Pools.html'] },
    { label: 'User Wallet Search', href: '/WalletSearch.html', match: ['/WalletSearch.html'] },
    { head: 'Cain' },
    { label: 'Blog', href: '/blog.html', match: ['/blog.html', '/blog/post.html'] },
    { label: 'Shop', href: '/shop.html', match: ['/shop.html'] },
    { label: 'Faucet', href: '/faucet.html', match: ['/faucet.html'] },
    { col: 1 },
    { head: 'Legal' },
    { label: 'Terms of Service', href: '/termsofservice.html', match: ['/termsofservice.html'] },
    { label: 'Terms & Conditions', href: '/termsandconditions.html', match: ['/termsandconditions.html'] },
    { label: 'Risk Disclosure', href: '/Riskdisclosurestatement.html', match: ['/Riskdisclosurestatement.html'] },
    { label: 'Borrow Terms', href: '/BorrowTerms.html', match: ['/BorrowTerms.html'] },
    { label: 'Earn Terms', href: '/Earnterms.html', match: ['/Earnterms.html'] },
    { head: 'Community' },
    { label: 'GitHub', href: 'https://github.com/Invinciblebond/cainfin', ext: 1 },
    { label: 'X', href: 'https://x.com/CainFinance', ext: 1 },
    { label: 'Discord', href: 'https://discord.gg/k8STqQgFuM', ext: 1 },
    { label: 'Reddit', href: 'https://www.reddit.com/r/CainFinanceSolana/', ext: 1 },
    { label: 'Contact', href: 'mailto:cain@cain.finance', ext: 1 }
  ];

  /* ── Pump.fun Quant routes (listed in the page finder) ────────────────────
   * The PumpWatch app lives on one page and routes by hash; it has its own
   * section tabs and dock, so the bar adds none. On the Quant page the finder
   * links are bare hashes, keeping the live stream alive.
   * ------------------------------------------------------------------------ */
  var QUANT = [
    { section: 'Discover' },
    { label: 'Live', p: 'scanner', isDefault: true },
    { label: 'Trending', p: 'trending' },
    { label: 'Graduating', p: 'grad' },
    { label: 'Callouts', p: 'callouts' },
    { label: 'Leaderboards', p: 'boards' },
    { section: 'Token' },
    { label: 'Token overview', p: 'token' },
    { label: 'Deep check', p: 'analyze' },
    { label: 'Creator', p: 'creator' },
    { section: 'Wallets' },
    { label: 'Wallet P&amp;L', p: 'pnl' },
    { label: 'Wallet intel', p: 'intel' },
    { section: 'Token Management' },
    { label: 'Trade', p: 'trade' },
    { label: 'Launch', p: 'launch' },
    { label: 'Airdrop', p: 'airdrop' },
    { label: 'My wallets', p: 'wallets' },
    { section: 'My Desk' },
    { label: 'Watchlist', p: 'watch' },
    { label: 'Alerts', p: 'alerts' },
    { label: 'Analytics', p: 'analytics' },
    { label: 'Stats', p: 'stats' },
    { label: 'Tools', p: 'tools' }
  ];
  var QUANT_PAGE = '/PumpFunQuant.html';

  /* ── Which item is the current page? ──────────────────────────────────────
   * Production serves this site from Cloudflare with .html stripped (/Swap),
   * a local static server serves the opposite (/Swap.html). Both forms have to
   * resolve to the same key.
   * ------------------------------------------------------------------------ */
  function normalisePath(p) {
    p = String(p || '').toLowerCase();
    var q = p.indexOf('?'); if (q !== -1) p = p.slice(0, q);
    var h = p.indexOf('#'); if (h !== -1) p = p.slice(0, h);
    if (p.charAt(0) !== '/') p = '/' + p;
    if (p.length > 1 && p.charAt(p.length - 1) === '/') p = p.slice(0, -1);
    if (p.slice(-5) === '.html') p = p.slice(0, -5);
    if (p === '' || p === '/index') p = '/';
    return p;
  }
  var HERE = normalisePath(location.pathname);
  function onPage(item) {
    if (!item.match) return false;
    for (var i = 0; i < item.match.length; i++) if (normalisePath(item.match[i]) === HERE) return true;
    return false;
  }
  var isQuant = HERE === normalisePath(QUANT_PAGE);

  function quantHref(c) { return (isQuant ? '' : QUANT_PAGE) + '#/' + c.p; }

  /* ── Markup ─────────────────────────────────────────────────────────────── */
  var IC = {
    caret: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    search: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    menu: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>'
  };
  function esc(s) { return String(s).replace(/&(?!amp;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
  function link(item, cls) {
    var on = onPage(item);
    return '<a class="' + cls + (on ? ' active' : '') + '" href="' + esc(item.href) + '"' +
      (item.ext && /^https?:/.test(item.href) ? ' target="_blank" rel="noopener"' : ' target="_self"') + '>' + esc(item.label) + '</a>';
  }
  var moreOn = MORE.some(onPage);

  function moreList() {
    var cols = [[], []], c = 0;
    MORE.forEach(function (m) {
      if (m.col) { c = 1; return; }
      if (m.head) cols[c].push('<div class="dz-head">' + m.head + '</div>');
      else cols[c].push(link(m, 'dz-item'));
    });
    return '<div>' + cols[0].join('') + '</div><div>' + cols[1].join('') + '</div>';
  }

  function renderTop() {
    return '' +
      '<div id="cain-topnav" role="banner">' +
        '<div class="dz-left">' +
          '<a class="dz-brand" href="/" target="_self"><img src="' + LOGO + '" alt="" onerror="this.remove()"><span>Cain</span></a>' +
          '<div class="dz-tabs" role="navigation" aria-label="Primary">' +
            TABS.map(function (t) { return link(t, 'dz-tab'); }).join('') +
            '<div class="dz-dd" id="dz-more"><button type="button" class="dz-tab' + (moreOn ? ' active' : '') + '" data-dz-dd aria-expanded="false">More ' + IC.caret + '</button>' +
              '<div class="dz-menu cols">' + moreList() + '</div></div>' +
          '</div>' +
        '</div>' +
        '<div class="dz-right">' +
          '<div id="dz-net">' + (isQuant ? '' : '<span class="dz-chip" title="Cain runs on Solana"><img src="/assets/chains/solana.png" alt="">Solana</span>') + '</div>' +
          '<button type="button" class="dz-icon" data-dz-open="dz-find" aria-label="Find a page">' + IC.search + '</button>' +
          '<div class="dz-actions" id="dz-actions"></div>' +
          '<button type="button" class="dz-icon dz-menu-btn" data-dz-open="dz-sheet" aria-label="Menu">' + IC.menu + '</button>' +
        '</div>' +
      '</div>' +
      /* Inert stand-in for the old sidebar: a few pages still run small scripts
         that look up #sidebar (auto-collapse etc.); this keeps them error-free. */
      '<aside id="sidebar" class="dz-stub" hidden aria-hidden="true"></aside>';
  }

  function allPages() {
    var out = TABS.map(function (t) { return { label: t.label, href: t.href }; });
    MORE.forEach(function (m) { if (m.href && !m.ext) out.push({ label: m.label, href: m.href }); });
    /* Tabs inside a page: findable by name, without a menu line of their own. */
    out.push({ label: 'Market Info', href: '/YieldLeaderboard.html#market' }, { label: 'Tokenomics', href: '/CainToken.html#tokenomics' });
    QUANT.forEach(function (c) { if (c.p) out.push({ label: 'Quant · ' + c.label.replace('&amp;', '&'), href: quantHref(c) }); });
    return out;
  }

  function renderLayers() {
    var pages = allPages();
    return '' +
      '<div class="dz-layer" id="dz-find" role="dialog" aria-label="Find a page"><div class="dz-scrim" data-dz-close></div>' +
        '<div class="dz-box"><input class="dz-find" id="dz-find-input" placeholder="Jump to a page…" autocomplete="off" spellcheck="false">' +
        '<div id="dz-find-list">' + pages.map(function (p) {
          return '<a class="dz-item" href="' + esc(p.href) + '" target="_self" data-label="' + esc(p.label.toLowerCase()) + '">' + esc(p.label) + '</a>';
        }).join('') + '</div></div></div>' +
      '<div class="dz-layer" id="dz-sheet" role="dialog" aria-label="Menu"><div class="dz-scrim" data-dz-close></div>' +
        '<div class="dz-sheet"><div class="dz-sheet-top"><a class="dz-brand" href="/" target="_self"><img src="' + LOGO + '" alt="" onerror="this.remove()"><span>Cain</span></a>' +
          '<button type="button" class="dz-icon" data-dz-close aria-label="Close">' + IC.close + '</button></div>' +
          TABS.map(function (t) { return link(t, 'dz-item'); }).join('') +
          '<div class="dz-sep"></div>' +
          MORE.map(function (m) { if (m.col) return ''; if (m.head) return '<div class="dz-head">' + m.head + '</div>'; return link(m, 'dz-item'); }).join('') +
        '</div></div>';
  }

  /* ── Mount ──────────────────────────────────────────────────────────────── */
  if (thisScript && thisScript.parentNode) {
    thisScript.insertAdjacentHTML('beforebegin', renderTop());
  } else {
    /* Fallback for defer/async/module loading, where currentScript is null. */
    var mount = document.getElementById('sidebar-mount');
    if (mount) mount.outerHTML = renderTop();
    else if (document.body) document.body.insertAdjacentHTML('afterbegin', renderTop());
  }

  /* Old pages call these from inline handlers; they stay defined and harmless. */
  window.toggleSidebar = window.toggleSidebar || function () {};

  /* ── Behaviour ──────────────────────────────────────────────────────────── */
  function closeDd(except) {
    var dds = document.querySelectorAll('#cain-topnav .dz-dd.open');
    for (var i = 0; i < dds.length; i++) if (dds[i] !== except) {
      dds[i].classList.remove('open');
      var b = dds[i].querySelector('[data-dz-dd]'); if (b) b.setAttribute('aria-expanded', 'false');
    }
  }
  function openLayer(id) {
    var l = document.getElementById(id); if (!l) return;
    closeDd(); l.classList.add('open');
    var i = l.querySelector('input'); if (i) { i.value = ''; filter(''); setTimeout(function () { i.focus(); }, 20); }
  }
  function closeLayers() {
    var ls = document.querySelectorAll('.dz-layer.open');
    for (var i = 0; i < ls.length; i++) ls[i].classList.remove('open');
  }
  function filter(q) {
    q = String(q || '').trim().toLowerCase();
    var as = document.querySelectorAll('#dz-find-list [data-label]');
    for (var i = 0; i < as.length; i++) as[i].style.display = as[i].getAttribute('data-label').indexOf(q) > -1 ? '' : 'none';
  }

  function wire() {
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var dd = t.closest('[data-dz-dd]');
      if (dd) {
        e.preventDefault();
        var box = dd.closest('.dz-dd'); closeDd(box);
        var open = !box.classList.contains('open');
        box.classList.toggle('open', open); dd.setAttribute('aria-expanded', open ? 'true' : 'false');
        return;
      }
      if (!t.closest('#cain-topnav .dz-menu')) closeDd();
      var op = t.closest('[data-dz-open]');
      if (op) { e.preventDefault(); openLayer(op.getAttribute('data-dz-open')); return; }
      if (t.closest('[data-dz-close]')) { closeLayers(); return; }
      if (t.closest('.dz-layer a[href]')) closeLayers();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeDd(); closeLayers(); }
    });
    var fi = document.getElementById('dz-find-input');
    if (fi) {
      fi.addEventListener('input', function () { filter(fi.value); });
      fi.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        var as = document.querySelectorAll('#dz-find-list [data-label]');
        for (var i = 0; i < as.length; i++) if (as[i].style.display !== 'none') { location.href = as[i].href; closeLayers(); break; }
      });
    }

  }

  /* Move the page's wallet button into the bar and retire the page headers the
     bar now covers. Elements are moved, never cloned, so every listener, React
     root and getElementById() lookup keeps working. */
  var IGNORABLE = /^(cxMenu|cxNavBtn|legal-menu|community-dropdown|legal-dropdown|legal-dropdown-btn|legal-dropdown-container|community-dropdown-btn|community-dropdown-container)$/;
  function adopt() {
    var slot = document.getElementById('dz-actions');
    if (!slot) return;
    var root = document.getElementById('cain-wallet-root');
    if (root && !slot.contains(root)) {
      var w = root.parentNode;
      var node = (w && w !== document.body && w.tagName === 'DIV' && w.children.length === 1) ? w : root;
      slot.appendChild(node);
    }
    /* Quant: its real chain picker takes the network slot in the bar. */
    var ch = document.getElementById('chainSel'), net = document.getElementById('dz-net');
    if (ch && net) net.appendChild(ch);
    var body = document.body;
    var site = body.classList.contains('cx-site') || body.classList.contains('cx-doc');
    var cb = document.getElementById('connect-btn');
    if (cb && site && !slot.contains(cb)) slot.appendChild(cb);

    /* Header rows that held nothing but the wallet, decorative search and the
       Legal / Community menus (all of which the bar now carries). A header with
       a live control (a search wired to a handler, a refresh button, a status
       readout) keeps its place as the page toolbar. */
    var hs = document.querySelectorAll('main > header, header.cain-topbar, main header.sticky, nav.top-nav');
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      if (h.id === 'cain-topnav' || h.closest('#cain-topnav')) continue;
      if (h.querySelector('input[id], input[oninput], input[onkeyup], select, textarea')) continue;
      var ids = h.querySelectorAll('[id]'), live = false;
      for (var j = 0; j < ids.length; j++) if (!IGNORABLE.test(ids[j].id)) { live = true; break; }
      if (!live) h.classList.add('dz-hidden');
    }
    /* Site and legal pages: their own top nav is replaced by the bar. */
    if (site) {
      var navs = document.querySelectorAll('body > nav, body > .top-bar, nav#nav');
      for (var k = 0; k < navs.length; k++) if (navs[k].id !== 'cain-topnav') navs[k].classList.add('dz-hidden');
    }
  }

  /* ── Shared Dream UI helpers (window.DZ) ───────────────────────────────── */
  var uid = 0;
  var DZ = window.DZ = window.DZ || {};
  function h(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* Token logos. Anything unknown, or that fails to load, shows its letter. */
  var JT = 'https://static.datapi.jup.ag/token-icons/';
  var LOGOS = {
    SOL: '/assets/chains/solana.png',
    USDC: JT + '6c4e5669d2a438653105399865445682e4a6cb51e19e1e61dc97578cd27bb9b2.webp',
    USD1: JT + '88442ab76430d8bdbdf23d94fa00f823b15c7e094efde0704ea990e6ab181564.webp',
    WLFI: JT + '55aa471895a2936cc2bc03ebe8c078ce805ef859eb8e703c8da7e5bafbc303bf.webp',
    SUI: JT + 'c51160ccc950274d3b536bec1ed215bb8d3475c1965b792c3dd2a5e9aad9f323.webp'
  };
  DZ.badge = function (sym, cls) {
    sym = String(sym || '?').trim();
    var src = LOGOS[sym.toUpperCase()] || (/^[A-Z]{2,5}x$/.test(sym) ? 'https://xstocks-metadata.backed.fi/logos/tokens/' + sym + '.png' : '');
    var l = h(sym.charAt(0).toUpperCase());
    return '<span class="asset-badge ' + (cls || '') + '" title="' + h(sym) + '" data-l="' + l + '">' +
      (src ? '<img src="' + src + '" alt="" loading="lazy" onerror="this.replaceWith(this.parentNode.dataset.l)">' : l) + '</span>';
  };
  DZ.pair = function (a, b, cls) { return '<span class="dz-pair">' + DZ.badge(a, cls || 'lg') + DZ.badge(b, 'sub') + '</span>'; };

  /* Two-tone figures: whole part bright, decimals and unit dimmed. Pages keep
     writing plain text; this only re-dresses it, textContent stays the same. */
  var FIG = '.dz #hero-balance, .dz .kpi-value, .dz .stat-val, .dz .live-stat-val, .dz .big-metric, .dz .summary-val, .dz-kpi .v';
  var NUM = /^([^\d]*\d[\d,]*)(\.\d+.*|[KMB]\b.*|\s[A-Z]{2,6})$/;
  function tone(el) {
    if (el.children.length && !(el.children.length === 1 && el.firstElementChild.className === 'dim')) return;
    var t = el.textContent.trim();
    el.classList.toggle('is-nil', /^[-–—]?$/.test(t));
    var m = NUM.exec(t), v = Math.abs(parseFloat(t.replace(/[^\d.]/g, '')));
    var html = m && !(v > 0 && v < 0.1) ? h(m[1]) + '<span class="dim">' + h(m[2]) + '</span>' : null;
    if (html && el.innerHTML !== html) el.innerHTML = html;
  }
  DZ.figures = function (root) {
    [].forEach.call((root || document).querySelectorAll(FIG), function (el) {
      if (el.__dzFig) return; el.__dzFig = 1;
      var o = { childList: true, characterData: true, subtree: true };
      var mo = new MutationObserver(function () { mo.disconnect(); tone(el); mo.observe(el, o); });
      tone(el); mo.observe(el, o);
    });
  };

  /* Empty chart: same frame and axis as a live one, baseline only. */
  DZ.ghost = function (el, text, days, labels) {
    if (!el) return; var xs = '', now = Date.now();
    if (labels) xs = labels.map(function (l) { return '<span>' + h(l) + '</span>'; }).join('');
    else for (var i = 4; i >= 0; i--) xs += '<span>' + new Date(now - (days || 30) * 864e5 * i / 4).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '</span>';
    el.classList.add('dz-area', 'dz-ghost');
    el.innerHTML = '<div class="dz-plot" style="height:150px"><p>' + h(text) + '</p></div><div class="chart-x">' + xs + '</div>';
  };

  /* Area chart from the design. pts: [{t: ms, v: number}], oldest first.
     o: {h, fmt(v), step, zero, color, x: n labels, xfmt(t, last), pill, axis, from, to,
         compare: [numbers] drawn dashed on its own scale inside band [top, bottom]} */
  DZ.area = function (el, pts, o) {
    if (!el) return; o = o || {};
    var H = o.h || 150, W = 1000, pad = 10, id = 'dzg' + (++uid), n = pts.length;
    if (n < 2) { el.innerHTML = ''; return; }
    var vs = pts.map(function (p) { return p.v; });
    var lo = o.zero ? 0 : Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
    var flat = hi === lo, r = (hi - lo) || 1;
    var t0 = o.from || pts[0].t, t1 = o.to || pts[n - 1].t, tr = (t1 - t0) || 1;
    var X = function (t) { return Math.max(0, Math.min(W, (t - t0) / tr * W)); };
    var Y = function (v) { return flat ? (hi === 0 ? H - pad : H / 2) : pad + (1 - (v - lo) / r) * (H - 2 * pad); };
    var d = '';
    pts.forEach(function (p, i) {
      var x = X(p.t).toFixed(1), y = Y(p.v).toFixed(1);
      d += i ? (o.step ? ' H ' + x + ' V ' + y : ' L ' + x + ' ' + y) : 'M ' + x + ' ' + y;
    });
    if (X(pts[n - 1].t) < W) d += ' H ' + W;
    var col = o.color || '#3779ed', axis = o.axis !== false, ly = Y(pts[n - 1].v), fmt = o.fmt || String;
    var cmp = '';
    if (o.compare && o.compare.length > 1) {
      var cv = o.compare, cl = Math.min.apply(null, cv), cr = (Math.max.apply(null, cv) - cl) || 1, bd = o.band || [0.1, 0.9];
      cmp = '<path d="M ' + cv.map(function (v, i) { return (i / (cv.length - 1) * W).toFixed(1) + ' ' + (H * (bd[1] - (v - cl) / cr * (bd[1] - bd[0]))).toFixed(1); }).join(' L ') +
        '" fill="none" stroke="#eda23c" stroke-width="1.5" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>';
    }
    var lab = '';
    if (axis) {
      if (!flat && ly > 26) lab += '<span class="dz-y" style="top:0">' + h(fmt(hi)) + '</span>';
      if (!flat && ly < H - 26) lab += '<span class="dz-y" style="bottom:0">' + h(fmt(lo)) + '</span>';
      lab += '<span class="price-pill" style="top:' + Math.max(9, Math.min(H - 9, ly)) + 'px">' + h(o.pill || fmt(pts[n - 1].v)) + '</span>';
    }
    var xs = '';
    if (axis && o.x !== 0) {
      var k = o.x || 5, xf = o.xfmt || function (t) { return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
      for (var i = 0; i < k; i++) xs += '<span>' + h(xf(t0 + tr * i / (k - 1), i === k - 1)) + '</span>';
      xs = '<div class="chart-x">' + xs + '</div>';
    }
    el.classList.add('dz-area'); el.classList.toggle('has-axis', axis);
    el.innerHTML = '<div class="dz-plot" style="height:' + H + 'px">' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="' + col + '" stop-opacity=".28"/><stop offset="100%" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + d + ' V ' + H + ' H ' + X(pts[0].t).toFixed(1) + ' Z" fill="url(#' + id + ')"/>' +
      '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' + cmp + '</svg>' +
      '<i class="dz-end" style="top:' + ly + 'px"></i>' + lab + (axis ? '<div class="dz-cross" hidden><i></i><span></span></div>' : '') + '</div>' + xs;
    if (!axis) return;
    /* Hover: nearest point's value and time */
    var plot = el.firstElementChild, cr0 = plot.querySelector('.dz-cross'), tipf = o.tip || o.xfmt || function (t) { return new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    plot.onpointermove = function (e) {
      var b = plot.getBoundingClientRect(), t = t0 + Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * tr, a = 0, z = n - 1;
      while (z - a > 1) { var m = (a + z) >> 1; if (pts[m].t <= t) a = m; else z = m; }
      var p = pts[o.step ? a : (t - pts[a].t < pts[z].t - t ? a : z)], x = X(p.t) / W * 100;
      cr0.hidden = false; cr0.style.left = x + '%'; cr0.classList.toggle('tip-left', x > 70);
      cr0.firstChild.style.top = Y(p.v) + 'px';
      cr0.lastChild.innerHTML = '<b>' + h(fmt(p.v)) + '</b> ' + h(tipf(p.t));
    };
    plot.onpointerleave = function () { cr0.hidden = true; };
  };

  /* Bar chart. rows: [{v, label, sub, title}], o: {h, fmt(v), line: reference value} */
  DZ.bars = function (el, rows, o) {
    if (!el || !rows.length) return; o = o || {};
    var H = o.h || 200, fmt = o.fmt || String, max = Math.max.apply(null, rows.map(function (r) { return r.v; }).concat(o.line || 0)) * 1.12 || 1;
    el.classList.add('dz-bars');
    el.innerHTML = '<div class="dz-bplot" style="height:' + H + 'px">' + rows.map(function (r) {
      return '<div class="dz-bar" title="' + h(r.title || '') + '"><span>' + h(fmt(r.v)) + '</span><i style="height:' + Math.max(0.6, r.v / max * 100).toFixed(2) + '%"></i></div>';
    }).join('') + (o.line ? '<div class="dz-bline" style="bottom:' + (o.line / max * 100).toFixed(2) + '%"></div>' : '') + '</div>' +
      '<div class="dz-blab">' + rows.map(function (r) { return '<span>' + h(r.label) + (r.sub ? '<em>' + h(r.sub) + '</em>' : '') + '</span>'; }).join('') + '</div>';
  };

  /* Prototype footer: added after any page rebuilt on the Dream UI
     (<... class="dz workspace">) that has no footer of its own. */
  function renderFooter() {
    var ws = document.querySelector('.dz.workspace');
    if (!ws || document.querySelector('.dz-foot') || ws.querySelector('footer')) return;
    var html =
      '<div class="dz dz-foot"><footer class="footer"><div class="footer-in">' +
        '<div><a href="/" class="dz-fbrand"><img src="' + LOGO + '" alt="" onerror="this.remove()"><span>Cain</span></a>' +
          '<p class="note" style="max-width:260px">LP yield aggregator on Solana. Routing capital into real-world assets and Solana\'s deepest liquidity.</p></div>' +
        '<div><h4>Product</h4><a href="/">Earn</a><a href="/Swap.html">Swap</a><a href="/Lending.html">Lending</a><a href="/Portfolio.html">Portfolio</a><a href="/PumpFunQuant.html">Pump.fun Quant</a></div>' +
        '<div><h4>Data</h4><a href="/sp500lp.html">Alpha · S&amp;P 500 LP</a><a href="/YieldLeaderboard.html">Yields &amp; Market</a><a href="/WalletSearch.html">Wallet Search</a></div>' +
        '<div><h4>Cain</h4><a href="/CainToken.html">$CAIN</a><a href="/blog.html">Blog</a><a href="/shop.html">Shop</a><a href="/faucet.html">Faucet</a><a href="https://discord.gg/k8STqQgFuM" target="_blank" rel="noopener">Discord</a><a href="https://x.com/CainFinance" target="_blank" rel="noopener">X</a></div>' +
        '<div><h4>Legal</h4><a href="/termsofservice">Terms of Service</a><a href="/termsandconditions">Terms &amp; Conditions</a><a href="/Riskdisclosurestatement">Risk Disclosure</a><a href="/BorrowTerms">Borrow Terms</a><a href="/Earnterms">Earn Terms</a></div>' +
      '</div><div class="footer-base"><span>© 2026 Cain Finance · Built on Solana</span><span><a href="https://github.com/Invinciblebond/cainfin" target="_blank" rel="noopener">GitHub</a> · <a href="https://www.reddit.com/r/CainFinanceSolana/" target="_blank" rel="noopener">Reddit</a> · <a href="mailto:cain@cain.finance">Contact</a></span></div></footer></div>';
    ws.insertAdjacentHTML('afterend', html);
  }

  function ready() {
    document.body.insertAdjacentHTML('beforeend', renderLayers());
    wire();
    adopt();
    renderFooter();
    DZ.figures();
    [].forEach.call(document.querySelectorAll('[data-dz-ghost]'), function (g) { DZ.ghost(g, g.getAttribute('data-dz-ghost')); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();
