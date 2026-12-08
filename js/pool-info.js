/* Pool facts shared by the three pool pages (vault, sp500lp, solusdcvault).
   Each page has empty mounts: #pi-kpis, #pi-overview, #pi-returns, #pi-trades, #pi-assets, #pi-details.
   Data comes from the site's backend (/api/pool...), see server/api.js. Candles load with the page;
   trades load when their tab is first opened. Nothing here touches deposits or withdrawals:
   those, and the draggable range on the price chart, are /js/lp-panel.js. */
(function () {
  'use strict';
  var GT = 'https://api.geckoterminal.com/api/v2/networks/solana/pools/', WORKER = 'https://infofetchworker.doffecul.workers.dev/pool?id=';
  var DAY = 864e5, RANGES = [1, 2.5, 5, 10, 20], id, P, H, T, view = 'price', span = '30D', minUsd = 0, tradesAt = 0, tries = 0, again = 0, gone = false, noHistory = false, picked = false, onData = function () {};
  var $ = function (x) { return document.getElementById(x); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var has = function (v) { return v != null && isFinite(v); };
  var put = function (x, t) { var e = $(x); if (e) e.textContent = t; };
  var trim = function (n, d) { return Number(n.toFixed(d)).toString(); };

  function usd(n) {
    if (!has(n)) return '-'; var a = Math.abs(n);
    return a >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : a >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : a >= 1e4 ? '$' + (n / 1e3).toFixed(1) + 'K' : a >= 100 ? '$' + Math.round(n).toLocaleString('en-US') : a > 0 && a < 0.01 ? '<$0.01' : '$' + n.toFixed(2);
  }
  function price(n) { if (!has(n)) return '-'; return '$' + (n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n > 0 ? n.toFixed(Math.min(12, 3 - Math.floor(Math.log10(n)))) : '0'); }
  function amount(n) { return !has(n) ? '-' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : n >= 1 ? 2 : 5 }); }
  function pct(n, sign) { return !has(n) ? '-' : (sign && n > 0 ? '+' : '') + n.toFixed(Math.abs(n) >= 100 ? 0 : 2) + '%'; }
  function tone(n) { return !has(n) || Math.abs(n) < 0.005 ? '' : n > 0 ? 'up' : 'down'; }
  function time(ms) { var h = ms / 36e5; return h < 48 ? Math.max(1, Math.round(h)) + (h < 1.5 ? ' hour' : ' hours') : Math.round(h / 24) + ' days'; }
  function ago(t) { var s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? Math.round(s) + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; }
  function shortAddr(a) { return a.slice(0, 4) + '…' + a.slice(-4); }
  function scan(kind, a, text) { return '<a class="link mono" href="https://solscan.io/' + kind + '/' + encodeURIComponent(a) + '" target="_blank" rel="noopener">' + esc(text || shortAddr(a)) + '</a>'; }
  function cell(label, vid, sub, sid) { return '<div class="kpi-cell"><span class="kpi-label">' + label + '</span><span class="kpi-value" id="' + vid + '">-</span><span class="kpi-sub"' + (sid ? ' id="' + sid + '"' : '') + '>' + sub + '</span></div>'; }
  function kv(k, v) { return '<div class="kv"><span>' + k + '</span><b>' + v + '</b></div>'; }
  function pills(attr, list, on) { return list.map(function (x) { return '<button type="button" class="pill sm' + (x[0] === on ? ' active' : '') + '" data-' + attr + '="' + x[0] + '">' + x[1] + '</button>'; }).join(''); }
  function msg(el, text, retry) { if (!el) return; el.innerHTML = '<div class="pi-msg">' + esc(text) + (retry ? ' <button type="button" class="pill sm">Try again</button>' : '') + '</div>'; if (retry) el.querySelector('button').onclick = retry; }
  function api(path) { return fetch('/api/' + path).then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.error || 'HTTP ' + r.status); e.status = r.status; throw e; } return j; }); }); }
  function direct(path) { return fetch(GT + id + path, { headers: { Accept: 'application/json' } }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); }

  /* ---------- frames: drawn at once, filled as data arrives */
  function frames() {
    $('pi-kpis').innerHTML =
      cell('Fee APR', 'pi-apr', 'Last 24 hours', 'pi-apr-sub') + cell('TVL', 'pi-tvl', 'Total value locked', 'pi-tvl-sub') +
      cell('24h volume', 'pi-vol', 'Traded in this pool', 'pi-vol-sub') + cell('24h fees', 'pi-f24', 'Estimate, from the APR') +
      cell('7d fees', 'pi-f7', 'Paid to LPs', 'pi-f7-sub') + cell('Price', 'pi-price', '24h change', 'pi-price-sub');
    $('pi-overview').innerHTML =
      '<section class="card"><div class="card-header"><div class="pill-group" id="pi-view">' + pills('v', [['price', 'Price'], ['volume', 'Volume']], view) + '</div><div class="pill-group" id="pi-span">' + pills('s', [['24H', '24H'], ['7D', '7D'], ['30D', '30D'], ['6M', '6M']], span) + '</div></div>' +
        '<div class="row pi-head"><span class="big-metric" id="pi-big">-</span><span class="small" id="pi-big-sub"></span></div><div id="pi-chart" class="pi-chart"><div class="pi-msg">Loading chart…</div></div>' +
        '<div id="pi-day" hidden><div class="pi-range"><i></i></div><div class="row-between muted small"><span id="pi-lo"></span><span>24h range</span><span id="pi-hi"></span></div></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Activity</h2></div><div class="kpi-grid c4 dz-flush">' +
        cell('Trades', 'pi-tx', 'Last 24 hours') + cell('Traders', 'pi-who', 'Last 24 hours') + cell('Lifetime volume', 'pi-lv', 'At today\'s prices') + cell('Lifetime LP fees', 'pi-lf', 'At today\'s prices') +
        '</div><div id="pi-sides" hidden><div class="dz-splitbar pi-bs"><i></i><i></i></div><div class="row-between small" style="margin-top:8px"><span class="up" id="pi-buys"></span><span class="down" id="pi-sells"></span></div></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Choosing a range</h2></div><p class="card-desc">You earn fees only while the price is inside your range. A narrow range earns more per dollar but stops sooner.</p>' +
        '<div class="table-wrap"><table data-keep class="tbl compact pi-tbl"><thead><tr><th>Range</th><th class="pi-wide">Prices</th><th class="num">Usually lasts</th><th class="num">Est. APR</th></tr></thead><tbody id="pi-ranges"></tbody></table></div><p class="note" id="pi-ranges-note" style="margin-top:12px"></p></section>';
    $('pi-returns').innerHTML =
      '<section class="card kpi-grid c4" aria-label="Fees earned by the pool">' + cell('Last 24h', 'pi-y1', 'Fees as a share of TVL') + cell('Last 7 days', 'pi-y7', 'Fees as a share of TVL') + cell('24h APR', 'pi-a1', 'Today, annualised') + cell('7d APR', 'pi-a7', 'This week, annualised') + '</section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Price moves</h2></div><div class="table-wrap"><table data-keep class="tbl compact pi-tbl"><thead><tr><th>Period</th><th class="num"><span data-a>Token</span> price</th><th class="num">Impermanent loss</th><th class="num">Volume</th></tr></thead><tbody id="pi-moves"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div>' +
        '<p class="note" style="margin-top:12px">Impermanent loss is how much less a full-range deposit is worth than simply holding both tokens, before fees. Narrower ranges lose more.</p></section>';
    $('pi-trades').innerHTML = '<section class="card"><div class="card-header"><h2 class="card-title">Latest trades</h2><div class="pill-group" id="pi-min">' + pills('m', [['0', 'All'], ['100', '$100+'], ['1000', '$1,000+']], '0') + '</div></div><div id="pi-tlist"><div class="pi-msg">Loading trades…</div></div></section>';
    $('pi-assets').innerHTML = '<section class="card"><h2 class="card-title" style="margin-bottom:16px">What the pool holds</h2><div id="pi-comp"><div class="pi-msg">Loading…</div></div></section>';
    $('pi-details').innerHTML = '<section class="card"><h2 class="card-title" style="margin-bottom:12px">Pool facts</h2><div id="pi-facts"><div class="pi-msg">Loading…</div></div></section>';

    group('pi-view', 'v', function (v) { view = v; chart(); });
    group('pi-span', 's', function (v) { span = v; picked = true; chart(); });
    group('pi-min', 'm', function (v) { minUsd = +v; trades(); });
    $('pi-ranges').addEventListener('click', function (e) { var tr = e.target.closest('tr[data-r]'), r = tr && +tr.dataset.r; if (r) lpPanel.setPct(r); });
  }
  function group(gid, attr, fn) { $(gid).addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; [].forEach.call(this.children, function (x) { x.classList.toggle('active', x === b); }); fn(b.dataset[attr]); }); }

  /* ---------- figures */
  function facts() {
    var c = P.chain, m = P.market, a = P.a.symbol, b = P.b.symbol, worth = P.holds && [P.holds[0] * P.a.price, P.holds[1] * P.b.price], sum = worth && worth[0] + worth[1], ch = m && m.change && m.change.h24;
    put('pi-apr', pct(P.apr24h)); $('pi-apr').classList.toggle('up', P.apr24h > 0); put('pi-apr-sub', has(P.apr7d) ? '7d average ' + pct(P.apr7d) : 'Last 24 hours');
    put('pi-tvl', usd(P.tvl)); if (sum) put('pi-tvl-sub', Math.round(worth[0] / sum * 100) + '% ' + a + ' · ' + Math.round(worth[1] / sum * 100) + '% ' + b);
    put('pi-vol', usd(P.volume24h)); if (P.tvl > 0 && has(P.volume24h)) put('pi-vol-sub', (P.volume24h / P.tvl < 0.01 ? 'Under 1%' : Math.round(P.volume24h / P.tvl * 100) + '%') + ' of TVL');
    put('pi-f24', usd(P.fees24h)); put('pi-f7', usd(P.fees7d)); if (has(P.fees7d)) put('pi-f7-sub', usd(P.fees7d / 7) + ' a day');
    put('pi-price', price(P.a.price)); if (has(ch)) { put('pi-price-sub', pct(ch, true) + ' in 24h'); $('pi-price-sub').className = 'kpi-sub ' + tone(ch); } else put('pi-price-sub', '1 ' + a);
    if (P.low24h > 0 && P.high24h > P.low24h && c) {
      var q = P.b.price || 1; $('pi-day').hidden = false; put('pi-lo', price(P.low24h * q)); put('pi-hi', price(P.high24h * q));
      document.querySelector('.pi-range i').style.left = Math.max(0, Math.min(100, (c.price - P.low24h) / (P.high24h - P.low24h) * 100)) + '%';
    }
    if (m && has(m.buys)) {
      var n = m.buys + m.sells; put('pi-tx', n.toLocaleString('en-US')); put('pi-who', has(m.traders) ? m.traders.toLocaleString('en-US') : '-');
      if (n) { $('pi-sides').hidden = false; document.querySelector('.pi-bs i').style.width = m.buys / n * 100 + '%'; document.querySelector('.pi-bs i:last-child').style.width = m.sells / n * 100 + '%'; put('pi-buys', m.buys.toLocaleString('en-US') + ' buys'); put('pi-sells', m.sells.toLocaleString('en-US') + ' sells'); }
    }
    if (c) { put('pi-lv', usd(c.lifeVolume)); put('pi-lf', usd(c.lifeFees)); }
    put('pi-y1', has(P.apr24h) ? pct(P.apr24h / 365, true) : '-'); put('pi-y7', P.tvl > 0 && has(P.fees7d) ? pct(P.fees7d / P.tvl * 100, true) : '-'); put('pi-a1', pct(P.apr24h)); put('pi-a7', pct(P.apr7d));

    if (P.a.mint) $('pi-comp').innerHTML = (sum ? '<div class="dz-splitbar pi-hold"><i style="width:' + worth[0] / sum * 100 + '%"></i><i style="width:' + worth[1] / sum * 100 + '%"></i></div>' : '') +
      '<div class="table-wrap"><table data-keep class="tbl pi-tbl"><thead><tr><th>Token</th><th class="num pi-wide">Price</th><th class="num">Amount</th><th class="num">Value</th><th class="num">Share</th></tr></thead><tbody>' + [P.a, P.b].map(function (t, i) {
        return '<tr><td><div class="contract-cell">' + DZ.badge(t.symbol, 'lg') + '<div><div class="primary">' + esc(t.symbol) + '</div><div class="cell-sub">' + esc(t.name) + '</div></div></div></td><td class="num mono pi-wide">' + price(t.price) + '</td><td class="num mono">' + (sum ? amount(P.holds[i]) : '-') + '</td><td class="num mono">' + (sum ? usd(worth[i]) : '-') + '</td><td class="num mono primary">' + (sum ? (worth[i] / sum * 100).toFixed(1) + '%' : '-') + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="note" style="margin-top:12px">' + (sum ? 'Read from the pool\'s own accounts on Solana, across all LPs. ' : 'Balances couldn\'t be read from Solana right now. ') + 'Your position has its own split: it shifts toward ' + esc(a) + ' when ' + esc(a) + ' falls and toward ' + esc(b) + ' when it rises.</p>';
    else msg($('pi-comp'), 'Pool holdings are unavailable right now.', load);

    $('pi-facts').innerHTML = kv('Pair', esc(a) + ' / ' + esc(b)) +
      (has(P.baseFee) ? kv('Base trading fee', trim(P.baseFee, 4) + '%') : '') +
      (c && c.lifeVolume > 0 ? kv('LP fees per $1,000 traded, lifetime', '$' + (c.lifeFees / c.lifeVolume * 1000).toFixed(2)) + kv('Liquidity within 1% of the price', '~' + usd(c.depth)) : '') +
      (P.rewardApr > 0 ? kv('Reward APR', pct(P.rewardApr * 100)) : '') +
      (c && c.opened ? kv('Opened', new Date(c.opened).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })) : '') +
      (c ? kv('Tick spacing', c.tickSpacing) : '') + kv('Pool', scan('account', id)) +
      (P.a.mint ? kv(esc(a) + ' token', scan('token', P.a.mint)) + kv(esc(b) + ' token', scan('token', P.b.mint)) : '') +
      (c ? kv('Pool accounts', scan('account', c.vaults[0]) + ' · ' + scan('account', c.vaults[1])) : '') +
      kv('More', '<a class="link" href="https://www.geckoterminal.com/solana/pools/' + encodeURIComponent(id) + '" target="_blank" rel="noopener">GeckoTerminal ↗</a>') +
      '<p class="note" style="margin-top:12px">TVL, volume and APR: Byreal. Lifetime totals and holdings: Solana. Trades and charts: GeckoTerminal, which counts volume its own way, so its figures can differ from Byreal\'s.</p>';
    [].forEach.call(document.querySelectorAll('#pi-returns [data-a]'), function (e) { e.textContent = a; });
    ranges();
  }

  /* ---------- chart */
  function series() { var d = H[span === '6M' ? 'day' : 'hour'], back = { '24H': 1, '7D': 7, '30D': 30, '6M': 183 }[span] * DAY, from = Date.now() - back; return d.filter(function (c) { return c[0] >= from; }); }
  function chart() {
    var el = $('pi-chart'); if (!H) { if (noHistory && view === 'price') lpPanel.chart(el, [], 0, String); return; }
    var c = series(), step = span === '24H' ? 36e5 : DAY, last = c[c.length - 1], lab = function (t) { return new Date(t).toLocaleString('en-US', span === '24H' ? { hour: 'numeric' } : { month: 'short', day: 'numeric' }); };
    if (view === 'price') {
      var pts = c.map(function (x) { return { t: x[0], v: x[4] }; });
      if (c.length < 2) { put('pi-big', P ? price(P.a.price) : '-'); put('pi-big-sub', ''); if (!lpPanel.chart(el, pts, 0, lab)) msg(el, 'No trades in this period.'); return; }
      var ch = (last[4] / c[0][1] - 1) * 100; put('pi-big', price(last[4])); put('pi-big-sub', pct(ch, true) + ' over ' + span); $('pi-big-sub').className = 'small ' + tone(ch);
      if (lpPanel.chart(el, pts, c[0][0], lab)) return;
      el.innerHTML = '<div></div>'; DZ.area(el.firstChild, pts, { h: 190, x: 5, xfmt: lab, fmt: price }); return;
    }
    var by = new Map(), total = 0; c.forEach(function (x) { var k = Math.floor(x[0] / step) * step; by.set(k, (by.get(k) || 0) + x[5]); total += x[5]; });
    put('pi-big', usd(total)); put('pi-big-sub', 'traded over ' + span); $('pi-big-sub').className = 'small muted';
    if (!total) return msg(el, 'No trades in this period.');
    var keys = [], end = Math.floor(Date.now() / step) * step, k = Math.min.apply(null, Array.from(by.keys())); for (; k <= end; k += step) keys.push(k);
    var top = Math.max.apply(null, Array.from(by.values())), when = function (t) { return new Date(t).toLocaleString('en-US', span === '24H' ? { hour: 'numeric' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }); }, ax = [0, .25, .5, .75, 1].map(function (f) { return keys[Math.round(f * (keys.length - 1))]; }).filter(function (x, i, s) { return s.indexOf(x) === i; });
    el.innerHTML = '<div class="pi-bars">' + keys.map(function (t) { var v = by.get(t) || 0; return '<span data-t="' + t + '"><i style="height:' + (v ? Math.max(1, v / top * 100) : 0).toFixed(2) + '%"></i></span>'; }).join('') + '</div><div class="chart-x">' + ax.map(function (t) { return '<span>' + when(t) + '</span>'; }).join('') + '</div>';
    var box = el.firstChild;
    box.onpointermove = function (e) { var s = e.target.closest('[data-t]'); if (!s) return; put('pi-big', usd(by.get(+s.dataset.t) || 0)); put('pi-big-sub', 'traded ' + when(+s.dataset.t)); };
    box.onpointerleave = function () { put('pi-big', usd(total)); put('pi-big-sub', 'traded over ' + span); };
  }

  /* ---------- how long each range lasts: start a position at every past hour and see when the price leaves.
     Starts that never left count as "at least this long" (Kaplan-Meier), so calm pools aren't understated. */
  function hours() { return lpPanel.candles() || (H ? H.hour : []); }
  function lasts(down, up) {
    var c = hours(), n = c.length, runs = [];
    for (var i = 0; i < n - 1; i++) { var lo = c[i][4] * (1 - down), hi = c[i][4] * (1 + up), j = i + 1; while (j < n && c[j][4] >= lo && c[j][4] <= hi) j++; runs.push(j < n ? [c[j][0] - c[i][0], 1] : [c[n - 1][0] - c[i][0], 0]); }
    runs.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
    var alive = 1; for (var k = 0; k < runs.length; k++) { if (runs[k][1]) alive *= 1 - 1 / (runs.length - k); if (alive <= 0.5) return { ms: runs[k][0] }; }
    return { ms: c[n - 1][0] - c[0][0], more: true };
  }
  function stays(down, up) { if (hours().length <= 48) return null; var t = lasts(down, up); return (t.more ? 'Over ' : '') + time(t.ms); }
  function ranges() {
    var tb = $('pi-ranges'); if (!tb) return;
    var now = lpPanel.range(), list = RANGES.slice(), h = hours(), ok = h.length > 48;
    if (now && list.indexOf(now) < 0) list = list.concat(now).sort(function (a, b) { return a - b; });
    tb.innerHTML = list.map(function (r) {
      var f = r / 100;
      return '<tr data-r="' + r + '" class="click' + (r === now ? ' hl' : '') + '"><td class="primary">±' + r + '%</td><td class="mono pi-wide">' + esc(lpPanel.prices(r)) + '</td><td class="num">' + (stays(f, f) || '-') + '</td><td class="num mono up">' + lpPanel.apr(r) + '</td></tr>';
    }).join('');
    put('pi-ranges-note', (ok ? 'Usually lasts: the median over the past ' + Math.round((h[h.length - 1][0] - h[0][0]) / DAY) + ' days of hourly prices. ' : '') + 'Est. APR: the last 24 hours of fees over a year, if the price stayed in range. Past prices and fees don\'t predict future ones.');
  }
  function moves() {
    var d = H.day, last = d[d.length - 1], rows = [7, 30, 90, 180].map(function (n) {
      var t = Date.now() - n * DAY, i = d.findIndex(function (c) { return c[0] >= t - DAY; }); if (i < 0 || !last || d[0][0] > t + DAY) return '';
      var r = last[4] / d[i][4], vol = d.slice(i + 1).reduce(function (s, c) { return s + c[5]; }, 0), il = (2 * Math.sqrt(r) / (1 + r) - 1) * 100;
      return '<tr><td class="primary">' + n + ' days</td><td class="num mono ' + tone((r - 1) * 100) + '">' + pct((r - 1) * 100, true) + '</td><td class="num mono">' + (il > -0.005 ? '0.00%' : pct(il)) + '</td><td class="num mono">' + usd(vol) + '</td></tr>';
    }).join('');
    $('pi-moves').innerHTML = rows || '<tr><td colspan="4" class="muted">Not enough price history yet.</td></tr>';
  }

  /* ---------- trades */
  function trades() {
    var el = $('pi-tlist'); if (!T || !P) return;
    var l = T.filter(function (t) { return t.usd >= minUsd; }).slice(0, 50);
    if (!l.length) return msg(el, T.length ? 'None of the latest ' + T.length + ' trades are this large.' : 'No trades in the last 24 hours.');
    el.innerHTML = '<div class="table-wrap"><table data-keep class="tbl compact pi-tbl"><thead><tr><th>Time</th><th>Type</th><th class="num">' + esc(P.a.symbol) + '</th><th class="num">Value</th><th class="num pi-wide">Price</th><th class="num pi-wide">Trader</th></tr></thead><tbody>' + l.map(function (t) {
      var sell = t.from === P.a.mint, n = sell ? t.sold : t.got;
      return '<tr><td><a class="link" href="https://solscan.io/tx/' + encodeURIComponent(t.tx) + '" target="_blank" rel="noopener">' + ago(t.t) + '</a></td><td class="' + (sell ? 'down">Sell' : 'up">Buy') + '</td><td class="num mono">' + amount(n) + '</td><td class="num mono primary">' + usd(t.usd) + '</td><td class="num mono pi-wide">' + (n > 0 ? price(t.usd / n) : '-') + '</td><td class="num pi-wide">' + scan('account', t.who) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function loadTrades() {
    if (Date.now() - tradesAt < 6e4) return; tradesAt = Date.now();
    api('pool/trades?id=' + id).then(function (j) { return j.trades; }).catch(function () {
      return direct('/trades').then(function (j) { return j.data.map(function (x) { var t = x.attributes; return { t: Date.parse(t.block_timestamp), tx: t.tx_hash, who: t.tx_from_address, from: t.from_token_address, sold: +t.from_token_amount, got: +t.to_token_amount, usd: +t.volume_in_usd }; }); });
    }).then(function (l) { T = l; trades(); }).catch(function () {
      if (T) return; if (tries++ < 2) { msg($('pi-tlist'), 'The trade feed is busy. Trying again shortly…'); setTimeout(function () { tradesAt = 0; loadTrades(); }, 25e3); }
      else { tradesAt = 0; msg($('pi-tlist'), 'Trades didn\'t load.', function () { tries = 0; loadTrades(); }); }
    });
  }

  /* ---------- loading */
  function loadHistory() {
    if (!H) msg($('pi-chart'), 'Loading chart…');
    var rows = function (j) { return j.data.attributes.ohlcv_list.map(function (c) { return [c[0] * 1000].concat(c.slice(1).map(Number)); }).reverse(); };
    return api('pool/history?id=' + id).catch(function () {   // the server's shared address can be rate-limited; the visitor's usually isn't
      return Promise.all(['hour', 'day'].map(function (k) { return direct('/ohlcv/' + k + '?aggregate=1&limit=1000&currency=usd'); })).then(function (r) { return { hour: rows(r[0]), day: rows(r[1]) }; });
    }).catch(function () { return api('pool/history?backup=1&id=' + id); }).then(function (h) {
      H = h; $('pi-span').lastChild.hidden = !!h.days; if (h.days && span === '6M') { span = '30D'; $('pi-span').children[2].classList.add('active'); }   // the backup has 30 days
      chart(); ranges(); moves(); }).catch(function () { if (H || gone) return; noHistory = true; msg($('pi-chart'), 'The chart didn\'t load.', loadHistory); chart(); $('pi-moves').innerHTML = '<tr><td colspan="4" class="muted">Price history didn\'t load.</td></tr>'; });
  }
  function load() {
    return api('pool?id=' + id).catch(function (e) {
      if (e.status === 404 || e.status === 400) throw e;
      return fetch(WORKER + id).then(function (r) { return r.json(); }).then(function (j) {   // older data source: fewer figures
        var p = j.pool, n = function (v) { return v == null ? null : +v; }; if (!p || !p.ok) throw e; var tvl = n(p.tvl), apr = n(p.apr), f7 = n(p.fee7d);
        return { id: id, a: { symbol: p.tokenASymbol, name: '' }, b: { symbol: p.tokenBSymbol, name: '' }, tvl: tvl, volume24h: n(p.volume24h), apr24h: apr, fees24h: has(tvl) && has(apr) ? tvl * apr / 36500 : null, fees7d: f7, apr7d: tvl && has(f7) ? f7 / 7 * 36500 / tvl : null };
      });
    }).then(function (p) { P = p; onData(p); facts(); chart(); trades(); if (!p.market && again++ < 2) setTimeout(load, 45e3); return p; }).catch(function (e) {
      if (P) return; gone = e.status === 404 || e.status === 400; var text = gone ? 'Byreal has no pool at this address.' : 'Pool data didn\'t load.';
      if (gone) { put('pool-title', 'Pool not found'); put('pool-pair-badge', 'check the address'); tries = 9; }
      ['pi-comp', 'pi-facts'].concat(gone ? ['pi-chart', 'pi-tlist'] : []).forEach(function (x) { msg($(x), text, gone ? null : load); });
    });
  }

  window.PoolInfo = {
    usd: usd, pct: pct,
    start: function (pool, cb) {
      id = encodeURIComponent(pool); onData = cb; frames(); ranges(); load(); loadHistory();
      setInterval(function () { if (!document.hidden) load(); }, 3e5);   // every 5 minutes while the tab is visible
    },
    trades: loadTrades, stays: stays,
    redraw: function () {
      if (!id) return;
      var w = lpPanel.width(), fit = w < 0.035 ? '24H' : w < 0.15 ? '7D' : '30D';   // a narrow range needs a closer look, until the visitor picks a span
      if (!picked && w && fit !== span) { span = fit; [].forEach.call($('pi-span').children, function (b) { b.classList.toggle('active', b.dataset.s === span); }); }
      chart(); ranges();
    }
  };
})();
