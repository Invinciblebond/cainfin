/* ============================================================================
 * Cain Finance — prototype shell
 * One file draws the top bar, chain picker, ⌘K palette, wallet modal, mobile
 * sheet and footer for every prototype page, plus the small UI behaviours
 * (pills, tabs, dropdowns, modals) and SVG/HTML chart helpers.
 *
 * Load it as the FIRST element of <body>, as a plain <script src> (no defer):
 *   <body data-page="swap"> <script src="assets/shell.js"></script> ...
 *
 * PROTOTYPE: nothing here connects to a wallet, RPC or API. "Connect" only
 * flips a demo state so the connected layouts can be reviewed.
 * ========================================================================== */
(function () {
  'use strict';
  var me = document.currentScript;
  var page = document.body.getAttribute('data-page') || '';
  var LOGO = 'https://i.postimg.cc/nLK3nxCS/6fff818b-2da5-4e55-8836-05ca193b7ffb-removebg-preview.png';

  var NAV = [
    { k: 'earn', label: 'Earn', href: 'index.html', also: ['vault'] },
    { k: 'swap', label: 'Swap', href: 'swap.html' },
    { k: 'lending', label: 'Lending', href: 'lending.html' },
    { k: 'portfolio', label: 'Portfolio', href: 'portfolio.html' },
    { k: 'quant', label: 'Quant', href: 'quant.html' },
    { k: 'token', label: '$CAIN', href: 'token.html' }
  ];
  var MORE = [
    { head: 'Data' },
    { k: 'leaderboard', label: 'Yield Leaderboard', href: 'leaderboard.html' },
    { k: 'markets', label: 'Market Info', href: 'markets.html' },
    { k: 'wallet-search', label: 'Wallet Search', href: 'wallet-search.html' },
    { sep: 1 },
    { head: 'Cain' },
    { k: 'blog', label: 'Blog', href: 'blog.html' },
    { k: 'shop', label: 'Shop', href: 'shop.html' },
    { k: 'faucet', label: 'Faucet', href: 'faucet.html' },
    { k: 'legal', label: 'Legal', href: 'legal.html' }
  ];
  var CHAINS = [
    { k: 'solana', label: 'Solana', img: '../assets/chains/solana.png' },
    { k: 'base', label: 'Base', img: '../assets/chains/base.png' },
    { k: 'bsc', label: 'BNB Chain', img: '../assets/chains/bsc.png' },
    { k: 'ethereum', label: 'Ethereum', img: '../assets/chains/ethereum.png' },
    { k: 'robinhood', label: 'Robinhood', img: '../assets/chains/robinhood.png' },
    { k: 'elysium', label: 'Elysium', img: '../assets/chains/elysium.png' }
  ];

  var I = {
    search: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    caret: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    menu: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
    wallet: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7H5a2 2 0 010-4h14v4"/><path d="M3 5v14a2 2 0 002 2h15V7"/><circle cx="16" cy="14" r="1"/></svg>'
  };

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function isOn(n) { return n.k === page || (n.also && n.also.indexOf(page) > -1); }
  var moreOn = MORE.some(function (m) { return m.k === page; });

  var chainKey = 'solana';
  try { chainKey = localStorage.getItem('cain-proto-chain') || 'solana'; } catch (e) {}
  var chain = CHAINS.filter(function (c) { return c.k === chainKey; })[0] || CHAINS[0];

  function moreItems() {
    return MORE.map(function (m) {
      if (m.sep) return '<div class="dd-sep"></div>';
      if (m.head) return '<div class="dd-head">' + m.head + '</div>';
      return '<a class="dd-item' + (m.k === page ? ' active' : '') + '" href="' + m.href + '">' + m.label + '</a>';
    }).join('');
  }

  var header =
    '<header class="topbar">' +
      '<div class="topbar-left">' +
        '<a href="index.html" class="brand"><img src="' + LOGO + '" alt="" onerror="this.remove()"><span>Cain</span></a>' +
        '<nav class="nav-tabs" aria-label="Primary sections">' +
          NAV.map(function (n) { return '<a class="nav-tab' + (isOn(n) ? ' active' : '') + '" href="' + n.href + '">' + n.label + '</a>'; }).join('') +
          '<div class="dd" id="moreDd"><button class="nav-tab' + (moreOn ? ' active' : '') + '" data-dd>More ' + I.caret + '</button>' +
            '<div class="dd-menu left">' + moreItems() + '</div></div>' +
        '</nav>' +
      '</div>' +
      '<div class="topbar-right">' +
        '<div class="dd" id="chainDd"><button class="pill" data-dd aria-label="Network"><img src="' + chain.img + '" alt=""><span class="chain-label">' + chain.label + '</span>' + I.caret + '</button>' +
          '<div class="dd-menu"><div class="dd-head">Network</div>' +
            CHAINS.map(function (c) { return '<button class="dd-item' + (c.k === chain.k ? ' active' : '') + '" data-chain="' + c.k + '"><img src="' + c.img + '" alt="">' + c.label + '<span class="chk">' + I.check + '</span></button>'; }).join('') +
          '</div></div>' +
        '<button class="icon-btn" data-open="#cmdk" aria-label="Search pages (⌘K)">' + I.search + '</button>' +
        '<button class="btn btn-primary" id="walletBtn" data-open="#walletModal">' + I.wallet + '<span>Connect</span></button>' +
        '<button class="icon-btn menu-btn" data-open="#sheet" aria-label="Menu">' + I.menu + '</button>' +
      '</div>' +
    '</header>';

  var allPages = NAV.concat(MORE.filter(function (m) { return m.k; })).concat([{ k: 'vault', label: 'Vault · Alpha (S&P 500 LP)', href: 'vault.html' }]);

  var overlays =
    '<div class="modal" id="cmdk"><div class="modal-box">' +
      '<input class="cmdk-input" placeholder="Jump to a page…" id="cmdkInput" autocomplete="off">' +
      '<div id="cmdkList">' + allPages.map(function (p) { return '<a class="dd-item" href="' + p.href + '" data-label="' + esc(p.label.toLowerCase()) + '">' + p.label + '</a>'; }).join('') + '</div>' +
    '</div></div>' +
    '<div class="modal" id="walletModal"><div class="modal-box">' +
      '<div class="row-between" style="margin-bottom:16px"><div class="card-title">Connect a wallet</div><button class="icon-btn" data-close aria-label="Close">✕</button></div>' +
      '<div class="stack-sm">' +
        [['Phantom', '#ab9ff2', 'P'], ['Solflare', '#fc7227', 'S'], ['Backpack', '#e33e3f', 'B'], ['MetaMask', '#f6851b', 'M']].map(function (w) {
          return '<button class="dd-item" data-demo-connect style="padding:12px"><span class="asset-badge" style="background:' + w[1] + ';color:#fff">' + w[2] + '</span>' + w[0] + '<span class="muted small" style="margin-left:auto">' + (w[0] === 'MetaMask' ? 'EVM' : 'Solana') + '</span></button>';
        }).join('') +
      '</div><p class="note" style="margin-top:14px">Prototype: choosing a wallet only switches the page into its connected demo state.</p>' +
    '</div></div>' +
    '<div class="sheet" id="sheet"><div class="sheet-scrim" data-close></div><div class="sheet-panel">' +
      '<div class="row-between" style="margin-bottom:12px"><a href="index.html" class="brand"><img src="' + LOGO + '" alt="" onerror="this.remove()"><span>Cain</span></a><button class="icon-btn" data-close aria-label="Close">✕</button></div>' +
      NAV.map(function (n) { return '<a class="dd-item' + (isOn(n) ? ' active' : '') + '" href="' + n.href + '">' + n.label + '</a>'; }).join('') +
      '<div class="dd-sep"></div>' + moreItems() +
    '</div></div>';

  me.insertAdjacentHTML('afterend', header);

  var footer =
    '<footer class="footer"><div class="footer-in">' +
      '<div><a href="index.html" class="brand" style="margin-bottom:12px"><img src="' + LOGO + '" alt="" onerror="this.remove()"><span>Cain</span></a>' +
        '<p class="note" style="max-width:260px">LP yield aggregator on Solana. Routing capital into real-world assets and Solana\'s deepest liquidity.</p></div>' +
      '<div><h4>Product</h4><a href="index.html">Earn</a><a href="swap.html">Swap</a><a href="lending.html">Lending</a><a href="portfolio.html">Portfolio</a><a href="quant.html">Pump.fun Quant</a></div>' +
      '<div><h4>Data</h4><a href="vault.html">Alpha · S&amp;P 500 LP</a><a href="leaderboard.html">Yield Leaderboard</a><a href="markets.html">Market Info</a><a href="wallet-search.html">Wallet Search</a></div>' +
      '<div><h4>Cain</h4><a href="token.html">$CAIN</a><a href="blog.html">Blog</a><a href="shop.html">Shop</a><a href="faucet.html">Faucet</a><a href="#">Discord</a><a href="#">X</a></div>' +
      '<div><h4>Legal</h4><a href="legal.html#tos">Terms of Service</a><a href="legal.html#tc">Terms &amp; Conditions</a><a href="legal.html#risk">Risk Disclosure</a><a href="legal.html#borrow">Borrow Terms</a><a href="legal.html#earn">Earn Terms</a></div>' +
    '</div><div class="footer-base"><span>© 2026 Cain Finance · Built on Solana</span><span>Design prototype · no live data</span></div></footer>';

  document.addEventListener('DOMContentLoaded', function () {
    if (!document.body.hasAttribute('data-no-footer')) document.body.insertAdjacentHTML('beforeend', footer);
    document.body.insertAdjacentHTML('beforeend', overlays);
    wire();
    Dream.autoCharts();
  });

  /* ── Behaviours ─────────────────────────────────────────────────────────── */
  function openModal(sel) { var m = document.querySelector(sel); if (!m) return; m.classList.add('open'); var i = m.querySelector('input'); if (i) setTimeout(function () { i.focus(); }, 30); }
  function closeAll() { document.querySelectorAll('.modal.open, .sheet.open').forEach(function (m) { m.classList.remove('open'); }); }
  function closeDd(except) { document.querySelectorAll('.dd.open').forEach(function (d) { if (d !== except) d.classList.remove('open'); }); }

  function wire() {
    document.addEventListener('click', function (e) {
      var t = e.target;
      var dd = t.closest('[data-dd]');
      if (dd) { var box = dd.closest('.dd'); closeDd(box); box.classList.toggle('open'); e.preventDefault(); return; }
      if (!t.closest('.dd-menu')) closeDd();

      var ch = t.closest('[data-chain]');
      if (ch) { try { localStorage.setItem('cain-proto-chain', ch.getAttribute('data-chain')); } catch (x) {} location.reload(); return; }

      var op = t.closest('[data-open]');
      if (op) { e.preventDefault(); closeDd(); openModal(op.getAttribute('data-open')); return; }
      if (t.closest('[data-close]') || t.classList.contains('modal')) { closeAll(); return; }

      if (t.closest('[data-demo-connect]')) { setConnected(true); closeAll(); return; }

      /* single-select pill groups */
      var p = t.closest('[data-select] > .pill, [data-select] > button');
      if (p) { p.parentNode.querySelectorAll(':scope > .active').forEach(function (a) { a.classList.remove('active'); }); p.classList.add('active'); }

      /* tabs */
      var tb = t.closest('[data-tab]');
      if (tb) {
        var grp = tb.closest('[data-tabs]'), name = grp.getAttribute('data-tabs'), v = tb.getAttribute('data-tab');
        grp.querySelectorAll('[data-tab]').forEach(function (b) { b.classList.toggle('active', b === tb); });
        document.querySelectorAll('[data-panel-of="' + name + '"]').forEach(function (pn) { pn.classList.toggle('hide', pn.getAttribute('data-panel') !== v); });
        if (grp.hasAttribute('data-hash')) history.replaceState(null, '', '#/' + v);
        document.dispatchEvent(new CustomEvent('tabchange', { detail: { group: name, tab: v } }));
      }

      var cp = t.closest('[data-copy]');
      if (cp) { var old = cp.innerHTML; cp.textContent = 'Copied'; setTimeout(function () { cp.innerHTML = old; }, 1100); }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeAll(); closeDd(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openModal('#cmdk'); }
    });

    var ci = document.getElementById('cmdkInput');
    ci.addEventListener('input', function () {
      var q = ci.value.trim().toLowerCase();
      document.querySelectorAll('#cmdkList [data-label]').forEach(function (a) { a.style.display = a.getAttribute('data-label').indexOf(q) > -1 ? '' : 'none'; });
    });
    ci.addEventListener('keydown', function (e) { if (e.key === 'Enter') { var f = [].filter.call(document.querySelectorAll('#cmdkList [data-label]'), function (a) { return a.style.display !== 'none'; })[0]; if (f) location.href = f.href; } });

    /* deep-link tabs via #/name */
    var h = (location.hash.split('/')[1] || '');
    if (h) { var b = document.querySelector('[data-tabs][data-hash] [data-tab="' + h + '"]'); if (b) b.click(); }

    var c = false; try { c = sessionStorage.getItem('cain-proto-connected') === '1'; } catch (x) {}
    setConnected(c);
  }

  function setConnected(on) {
    try { sessionStorage.setItem('cain-proto-connected', on ? '1' : '0'); } catch (x) {}
    document.body.classList.toggle('connected', on);
    var b = document.getElementById('walletBtn');
    if (b) {
      b.className = on ? 'pill active' : 'btn btn-primary';
      b.innerHTML = on ? '<span class="live-dot"></span><span class="mono">7xKX…9fPq</span>' : I.wallet + '<span>Connect</span>';
      if (on) b.removeAttribute('data-open'); else b.setAttribute('data-open', '#walletModal');
      if (on) b.onclick = function () { setConnected(false); }; else b.onclick = null;
    }
    document.querySelectorAll('[data-when="connected"]').forEach(function (el) { el.classList.toggle('hide', !on); });
    document.querySelectorAll('[data-when="disconnected"]').forEach(function (el) { el.classList.toggle('hide', on); });
  }

  /* ── Chart helpers ──────────────────────────────────────────────────────── */
  var uid = 0;
  var Dream = window.Dream = {
    /* deterministic random walk so every reload draws the same prototype */
    series: function (seed, n, start, vol, drift) {
      var s = seed || 1, v = start == null ? 100 : start, out = [];
      function rnd() { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }
      for (var i = 0; i < n; i++) { v = Math.max(0, v * (1 + (rnd() - 0.5) * (vol || 0.04) + (drift || 0))); out.push(v); }
      return out;
    },
    rand: function (seed, n, min, max) {
      var s = seed || 7, out = [];
      for (var i = 0; i < n; i++) { s = (s * 16807) % 2147483647; out.push(min + ((s - 1) / 2147483646) * (max - min)); }
      return out;
    },

    /* area/line chart; o: {h, color, fill, x:[labels], y:[top,bottom], pill, dot, zero, nofill} */
    area: function (el, data, o) {
      o = o || {}; if (typeof el === 'string') el = document.querySelector(el); if (!el) return;
      var H = o.h || 140, W = 1000, pad = 6, id = 'ag' + (++uid);
      var min = Math.min.apply(null, data), max = Math.max.apply(null, data);
      if (o.zero) min = 0; var r = (max - min) || 1;
      var pts = data.map(function (v, i) { return [i / (data.length - 1) * W, pad + (1 - (v - min) / r) * (H - 2 * pad)]; });
      var d = 'M ' + pts.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' L ');
      var col = o.color || '#3779ed', fill = o.fill || '#1d3557';
      var last = pts[pts.length - 1];
      var right = o.y ? 54 : 0;
      var html = '<div style="position:relative;padding-right:' + right + 'px">' +
        '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="display:block;width:100%;height:' + H + 'px">' +
        '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="' + fill + '" stop-opacity="0.7"/><stop offset="100%" stop-color="' + fill + '" stop-opacity="0"/></linearGradient></defs>' +
        (o.grid ? [0.25, 0.5, 0.75].map(function (g) { return '<line x1="0" x2="' + W + '" y1="' + (H * g) + '" y2="' + (H * g) + '" stroke="#1c1c1c" stroke-width="1" vector-effect="non-scaling-stroke"/>'; }).join('') : '') +
        (o.nofill ? '' : '<path d="' + d + ' L ' + W + ' ' + H + ' L 0 ' + H + ' Z" fill="url(#' + id + ')"/>') +
        (o.compare ? '<path d="M ' + o.compare.map(function (v, i) { return (i / (o.compare.length - 1) * W).toFixed(1) + ' ' + (pad + (1 - (v - min) / r) * (H - 2 * pad)).toFixed(1); }).join(' L ') + '" fill="none" stroke="#eda23c" stroke-width="1.5" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>' : '') +
        '<path class="draw" d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2" vector-effect="non-scaling-stroke"/>' +
        '</svg>' +
        (o.dot !== false ? '<span style="position:absolute;right:' + (right - 3.5) + 'px;top:' + (last[1] - 3.5) + 'px;width:7px;height:7px;border-radius:50%;background:' + (o.dotColor || '#3fd68c') + '"></span>' : '') +
        (o.y ? '<span class="mono" style="position:absolute;right:0;top:0;font-size:11px;color:#888">' + o.y[0] + '</span><span class="mono" style="position:absolute;right:0;bottom:0;font-size:11px;color:#888">' + o.y[1] + '</span>' : '') +
        (o.pill ? '<span class="price-pill" style="top:' + last[1] + 'px">' + o.pill + '</span>' : '') +
        '</div>' +
        (o.x ? '<div class="chart-x" style="padding-right:' + right + 'px">' + o.x.map(function (x) { return '<span>' + x + '</span>'; }).join('') + '</div>' : '');
      el.innerHTML = html;
    },

    /* bar chart; o: {h, color, neg, line:true (cumulative), x, y, gap} */
    bars: function (el, data, o) {
      o = o || {}; if (typeof el === 'string') el = document.querySelector(el); if (!el) return;
      var H = o.h || 240;
      var hasNeg = data.some(function (v) { return v < 0; });
      var max = Math.max.apply(null, data.map(Math.abs)) || 1;
      var right = o.y ? 54 : 0;
      var bars = data.map(function (v, i) {
        var hpct = Math.abs(v) / max * (hasNeg ? 50 : 100);
        var col = v < 0 ? (o.neg || '#6c282b') : (Array.isArray(o.color) ? o.color[i] : (o.color || '#3779ed'));
        var pos = hasNeg ? (v < 0 ? 'top:50%;' : 'bottom:50%;') : 'bottom:0;';
        return '<div style="flex:1;position:relative;height:100%"><div title="' + (o.titles ? o.titles[i] : '') + '" style="position:absolute;left:0;right:0;' + pos + 'height:' + Math.max(hpct, 0.6) + '%;background:' + col + ';border-radius:2px"></div></div>';
      }).join('');
      var line = '';
      if (o.line) {
        var cum = [], acc = 0; data.forEach(function (v) { acc += v; cum.push(acc); });
        var cmax = cum[cum.length - 1] || 1, n = cum.length;
        var pts = cum.map(function (v, i) { return [((i + 0.5) / n * 1000).toFixed(1), (H - v / cmax * (H - 12)).toFixed(1)]; });
        line = '<svg viewBox="0 0 1000 ' + H + '" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:' + H + 'px"><path class="draw" d="M ' + pts.map(function (p) { return p.join(' '); }).join(' L ') + '" fill="none" stroke="#eda23c" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
      }
      el.innerHTML = '<div style="position:relative;padding-right:' + right + 'px">' +
        '<div style="position:relative;height:' + H + 'px;display:flex;gap:' + (o.gap == null ? 6 : o.gap) + 'px;border-bottom:1px solid #333">' + bars + line + '</div>' +
        (o.y ? '<span class="mono" style="position:absolute;right:0;top:0;font-size:11px;color:#888">' + o.y[0] + '</span><span class="mono" style="position:absolute;right:0;bottom:0;font-size:11px;color:#888">' + o.y[1] + '</span>' : '') +
        '</div>' +
        (o.x ? '<div class="chart-x" style="padding-right:' + right + 'px">' + o.x.map(function (x) { return '<span>' + x + '</span>'; }).join('') + '</div>' : '');
    },

    spark: function (el, data, color) {
      Dream.area(el, data, { h: el.getAttribute('data-h') ? +el.getAttribute('data-h') : 36, color: color || '#3779ed', dot: false, nofill: false });
    },

    /* <div data-spark="seed" data-color="#..."> */
    autoCharts: function () {
      document.querySelectorAll('[data-spark]').forEach(function (el) {
        var seed = +el.getAttribute('data-spark') || 3, dir = +(el.getAttribute('data-drift') || 0.004);
        var col = el.getAttribute('data-color') || (dir < 0 ? '#e87c82' : '#3779ed');
        Dream.area(el, Dream.series(seed, 40, 100, 0.06, dir), { h: +(el.getAttribute('data-h') || 36), color: col, fill: dir < 0 ? '#331719' : '#1d3557', dot: false });
      });
    }
  };
})();
