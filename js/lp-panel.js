// The deposit panel on the pool pages (vault, solusdcvault, sp500lp): price range with draggable handles on the
// page's price chart, the estimated APR for that range, depositing one token (auto-swap) or both, and the
// "position opened" screen. The maths and the transaction building are in /js/lp-deposit.js.
// The page provides showToast, connectedPubkey and loadPositions.
window.lpPanel = (function () {
  'use strict';
  const API = 'https://cainfin.onrender.com', GECKO = 'https://api.geckoterminal.com/api/v2/networks/solana/pools/';
  const FEE_WALLET = 'Kd3Rfno1ja3ABNhWEFDBmb2FEzXPBSiUooopm98xHwZ', FEE_LAMPORTS = 2000000;   // 0.002 SOL
  const PRESETS = [1, 2.5, 5, 10, 20], REFRESH = 20000, L = window.cainLP, $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  let pool = null, P = null;            // pool address, and its live state from readPool
  let range = { pct: 5 };               // { pct } follows the price; { lo, hi } are fixed ticks, set by dragging or typing
  let auto = true, side = 'b';          // auto-swap on or off, and the token being deposited (or last typed in)
  let held = { a: null, b: null }, busy = false, timer = 0, walletRun = 0;

  // ─── formatting
  const price = n => n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n >= 1 ? n.toFixed(n < 10 ? 4 : 2) : L.plain(n, Math.min(20, 4 - Math.floor(Math.log10(n))));
  const amount = n => !(n > 0) ? '0' : n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n >= 1 ? L.plain(n, 4) : L.plain(n, Math.min(12, 3 - Math.floor(Math.log10(n))));
  const usd = n => n > 0 && n < 0.01 ? '<$0.01' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const apr = n => n == null ? '-' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
  const away = t => { const x = (L.tickPrice(P, t) / P.price - 1) * 100; return (x < 0 ? '−' : '+') + Math.abs(x).toFixed(2) + '%'; };
  const put = (id, text) => { const e = $(id); if (e && e.textContent !== text) e.textContent = text; };

  // ─── state
  const ticks = () => range.pct ? L.spread(P, range.pct / 100) : range;
  function entered() {
    const n = parseFloat($('lp-amt-' + side).value) || 0;
    const e = P && n > 0 && L.estimate(P, ticks()), worth = !e ? 0 : auto ? n * P[side].price : n / (side === 'a' ? e.aPerUsd : e.bPerUsd);
    if (!worth || !isFinite(worth)) return { a: 0, b: 0, usd: 0, input: 0 };
    return { a: worth * e.aPerUsd, b: worth * e.bPerUsd, usd: worth, input: n };
  }

  // ─── the form
  const field = k => `
    <div class="field lp-field" id="lp-field-${k}">
      <div class="field-label"><span>Amount</span><span class="row" style="gap:4px">${[25, 50, 100].map(n => `<button type="button" class="pill sm" data-k="${k}" data-max="${n}">${n === 100 ? 'Max' : n + '%'}</button>`).join('')}</span></div>
      <div class="amount-row"><input id="lp-amt-${k}" class="amount-input" placeholder="0.00" type="number" min="0" step="any" inputmode="decimal"><span class="token-btn" style="cursor:default" id="lp-tok-${k}">…</span></div>
      <div class="row-between muted small" style="margin-top:8px"><span id="lp-usd-${k}">$0.00</span><span class="mono" id="lp-bal-${k}">Balance: -</span></div>
    </div>`;
  const bound = (k, name) => `
    <div class="lp-bound"><span class="muted small">${name}</span><div><button type="button" data-step="${k}" data-by="-1" aria-label="Lower the ${name.toLowerCase()}">−</button><input id="lp-${k}" type="text" inputmode="decimal" aria-label="${name}"><button type="button" data-step="${k}" data-by="1" aria-label="Raise the ${name.toLowerCase()}">+</button></div></div>`;

  function form() {
    $('deposit-form').innerHTML = `
      <div class="row-between lp-auto"><span><span class="white">Auto-swap</span><span class="cell-sub" id="lp-auto-sub"></span></span><label class="lp-switch"><input type="checkbox" id="lp-auto" checked aria-label="Auto-swap"><i></i></label></div>
      <div class="row-between" id="lp-pick" style="margin-bottom:10px"><span class="muted small">Deposit with</span><div class="pill-group"><button type="button" class="pill sm" data-side="a">…</button><button type="button" class="pill sm" data-side="b">…</button></div></div>
      ${field('a')}${field('b')}
      <div id="lp-chart-slot"></div>
      <div class="row-between" style="margin:18px 0 8px"><span class="muted small">Price range</span><span class="mono small white" id="lp-width">-</span></div>
      <div class="dz-spread lp-presets">${PRESETS.map(n => `<button type="button" class="pill sm" data-pct="${n}">±${n}%</button>`).join('')}<input id="lp-pct" type="number" min="0.01" max="99" step="any" inputmode="decimal" placeholder="±%" aria-label="Custom range in percent"></div>
      <div class="lp-bounds">${bound('lo', 'Min price')}${bound('hi', 'Max price')}</div>
      <div class="lp-apr"><span><span class="white">Est. APR</span><span class="cell-sub" id="lp-earn">Fees for this range</span></span><b id="lp-apr">-</b></div>
      <div class="kv"><span>Your position</span><b class="mono" id="lp-split">-</b></div>
      <div class="kv"><span>Position value</span><b class="mono" id="lp-value">$0.00</b></div>
      <div class="kv"><span>Price usually stays in range</span><b id="lp-stays">-</b></div>
      <div class="kv"><span>Already in this pool</span><b class="mono" id="lp-invested">$0.00</b></div>
      <button type="button" id="deposit-btn" class="btn btn-primary btn-lg btn-block hidden" style="margin-top:16px">Deposit</button>
      <p class="note" style="margin-top:10px" id="lp-note">Est. APR is the last 24 hours of trading fees over a year, while the price stays in your range. Price moves and impermanent loss aren't included.</p>`;

    $('lp-auto').onchange = e => { const x = entered(); auto = e.target.checked; if (x.input) $('lp-amt-' + side).value = L.plain(auto ? x.usd / P[side].price : x[side], Math.min(P[side].decimals, 8)); render(); };
    for (const k of ['a', 'b']) $('lp-amt-' + k).oninput = () => { side = k; render(); };
    for (const k of ['lo', 'hi']) {
      $('lp-' + k).onchange = e => { const n = parseFloat(e.target.value.replace(/,/g, '')); if (P && n > 0) fix(k, L.nearestTick(P, n)); commit(); };
      $('lp-' + k).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
    }
    $('lp-pct').onchange = e => { const n = parseFloat(e.target.value); if (n > 0 && n < 100) setPct(n); else e.target.value = ''; };
    $('deposit-form').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.pct) { $('lp-pct').value = ''; setPct(+d.pct); }
      else if (d.side) pick(d.side);
      else if (d.step && P) { nudge(d.step, +d.by); commit(); }
      else if (d.max) max(d.k, +d.max);
    });
    $('deposit-btn').onclick = deposit;
  }

  function setPct(n) { if (busy) return; range = { pct: n }; commit(); }
  // Moves one end of the range; the current price always stays inside it
  function fix(k, tick) { const r = { ...ticks(), [k]: tick }; range = L.aroundPrice(P, r.lo, r.hi); }
  const nudge = (k, by) => fix(k, ticks()[k] + by * Math.max(P.spacing, Math.round(10 / P.spacing) * P.spacing));   // about 0.1%
  function pick(k) {
    if (k === side) return; const x = entered(); side = k;
    $('lp-amt-' + k).value = x.usd ? L.plain(x.usd / P[k].price, Math.min(P[k].decimals, 6)) : '';   // same value in the other token
    render();
  }
  function max(k, pct) {
    const n = L.percent(held[k], pct);
    if (n == null) { showToast(connectedPubkey() ? 'Balance still loading - try again in a moment' : 'Connect your wallet first', 'red'); return; }
    side = k; $('lp-amt-' + k).value = n;
    if (!auto && P) {   // both tokens are needed, so go no further than the other balance allows
      const o = k === 'a' ? 'b' : 'a', x = entered(), room = L.percent(held[o], pct);
      if (room != null && x[o] > +room) { side = o; $('lp-amt-' + o).value = room; }
    }
    render();
  }

  // ─── drawing. render: numbers and handles, cheap enough for every move of a drag. commit: also redraws the chart.
  function commit() { render(); window.PoolInfo?.redraw(); }
  function render() {
    for (const k of ['a', 'b']) $('lp-field-' + k).hidden = auto && k !== side;
    $('lp-pick').hidden = !auto;
    document.querySelectorAll('#lp-pick button').forEach(b => b.classList.toggle('active', b.dataset.side === side));
    document.querySelectorAll('.lp-presets button').forEach(b => b.classList.toggle('active', +b.dataset.pct === range.pct));
    if (range.lo != null) $('lp-pct').value = '';
    if (!P) return;

    const r = ticks(), x = entered(), e = L.estimate(P, r, x.usd), inside = L.inRange(P, r), o = side === 'a' ? 'b' : 'a';
    put('lp-auto-sub', auto ? `Deposit one token; part is swapped to ${P[o].symbol}` : 'Off: you deposit both tokens');
    if (!auto) $('lp-amt-' + o).value = x[o] ? L.plain(x[o], Math.min(P[o].decimals, 8)) : '';
    for (const k of ['a', 'b']) put('lp-usd-' + k, usd((auto ? (k === side ? x.input : 0) : x[k]) * P[k].price));

    put('lp-width', away(r.lo) + ' / ' + away(r.hi));
    for (const k of ['lo', 'hi']) if (document.activeElement !== $('lp-' + k)) $('lp-' + k).value = price(L.tickPrice(P, r[k]));
    put('lp-apr', apr(e.apr)); $('lp-apr').classList.toggle('lp-zero', !e.apr);
    const day = (x.usd || 100) * (e.apr || 0) / 36500;
    put('lp-earn', !inside ? 'The price is outside this range' : `About ${usd(day)} a day on ${x.usd ? usd(x.usd) : '$100'}`);
    put('lp-split', x.usd ? `${amount(x.a)} ${P.a.symbol} + ${amount(x.b)} ${P.b.symbol}` : `${Math.round(e.aPerUsd * P.a.price * 100)}% ${P.a.symbol} / ${Math.round(e.bPerUsd * P.b.price * 100)}% ${P.b.symbol}`);
    put('lp-value', usd(x.usd));
    put('lp-stays', window.PoolInfo?.stays(1 - L.tickPrice(P, r.lo) / P.price, L.tickPrice(P, r.hi) / P.price - 1) || '-');
    if (!busy) put('deposit-btn', auto ? 'Deposit ' + P[side].symbol : `Deposit ${P.a.symbol} + ${P.b.symbol}`);
    place(r, e);
  }
  function names() {
    for (const k of ['a', 'b']) {
      $('lp-tok-' + k).innerHTML = DZ.badge(P[k].symbol) + `<span>${esc(P[k].symbol)}</span>`;
      $('lp-amt-' + k).setAttribute('aria-label', P[k].symbol + ' amount');
      document.querySelector(`#lp-pick [data-side="${k}"]`).textContent = P[k].symbol;
    }
  }

  // ─── the chart: drawn into the page's price chart by /js/pool-info.js
  let C = null, drag = null, own = null;   // what is on screen, the handle being dragged, candles priced in token B
  const dollar = () => P.b.price > 0.95 && P.b.price < 1.05;

  // Candles come in dollars. That is the pool's own price when B is a dollar coin; other pools need them in B.
  function ownCandles() {
    if (own || dollar()) return; own = [];
    fetch(`${GECKO}${pool}/ohlcv/hour?aggregate=1&limit=1000&currency=token&token=${P.a.mint}`, { headers: { Accept: 'application/json' } }).then(r => r.json())
      .then(j => { own = j.data.attributes.ohlcv_list.map(c => [c[0] * 1000, ...c.slice(1).map(Number)]).reverse(); commit(); }).catch(() => {});
  }

  // pts: [{t, v}] in dollars, from: oldest time wanted, label(t): text for the time axis. False while the pool isn't loaded.
  function chart(el, pts, from, label) {
    if (!P) return false;
    if (drag) return true;
    if (dollar()) pts = pts.map(p => ({ t: p.t, v: p.v / P.b.price }));
    else pts = own.filter(c => c[0] >= from).map(c => ({ t: c[0], v: c[4] }));
    if (pts.length) pts = pts.concat({ t: Math.max(Date.now(), pts[pts.length - 1].t + 1), v: P.price });

    // Show as much of the price history as fits while the range stays big enough to grab
    const r = ticks(), lo = L.tickPrice(P, r.lo), hi = L.tickPrice(P, r.hi), wide = hi - lo, vs = pts.map(p => p.v), H = 280, W = 1000;
    let min = Math.min(lo, P.price, ...vs), max = Math.max(hi, P.price, ...vs);
    const room = wide / 0.3 - wide;
    if (lo - min + max - hi > room) { const below = Math.min(lo - min, Math.max(room / 2, room - (max - hi))), above = Math.min(max - hi, room - below); min = lo - below; max = hi + above; }
    min = Math.max(lo * 0.02, Math.min(min, lo - wide * 0.3)); max = Math.max(max, hi + wide * 0.3);

    const t0 = pts.length ? pts[0].t : 0, tr = pts.length ? pts[pts.length - 1].t - t0 : 1, X = t => (t - t0) / tr * W, Y = v => (max - v) / (max - min) * H;
    const line = pts.map((p, i) => (i ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join(' ');
    const handle = (k, name) => `<div class="lp-h" data-k="${k}" role="slider" tabindex="0" aria-label="${name}" aria-orientation="vertical"><span class="lp-tag"></span><i></i><b></b></div>`;
    el.innerHTML = `<div class="lp-plot" style="height:${H}px"><div class="lp-clip"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        ${line ? `<defs><linearGradient id="lp-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3779ed" stop-opacity=".22"/><stop offset="100%" stop-color="#3779ed" stop-opacity="0"/></linearGradient></defs><path d="${line} V ${H} H 0 Z" fill="url(#lp-g)"/><path d="${line}" fill="none" stroke="#3779ed" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ''}</svg>
        <div class="lp-band"></div><div class="lp-off"></div><div class="lp-off"></div></div>
        <div class="lp-now" style="top:${Y(P.price)}px"><b>${price(P.price)}</b></div><div class="dz-cross" hidden><i></i><span></span></div>${handle('hi', 'Max price')}${handle('lo', 'Min price')}</div>
      ${pts.length ? `<div class="chart-x lp-x">${[0, .25, .5, .75, 1].map(f => `<span>${esc(label(t0 + tr * f))}</span>`).join('')}</div>` : ''}
      <div class="lp-foot"><span class="muted small">Drag the two lines to set your range${dollar() ? '' : `. Prices in ${esc(P.b.symbol)} per ${esc(P.a.symbol)}`}</span><span class="lp-live"><span class="muted small">Est. APR</span><b></b></span></div>`;
    const plot = el.firstElementChild, cross = plot.querySelector('.dz-cross');
    C = { el, plot, Y, H, at: y => Math.max(P.price * 0.01, max - y / H * (max - min)) };

    plot.querySelectorAll('.lp-h').forEach(h => {
      const k = h.dataset.k;
      h.onpointerdown = e => { if (busy) return; e.preventDefault(); h.focus({ preventScroll: true }); h.setPointerCapture(e.pointerId); cross.hidden = true; drag = { k, by: e.clientY - plot.getBoundingClientRect().top - Y(L.tickPrice(P, ticks()[k])) }; h.classList.add('on'); };
      h.onpointermove = e => { if (!drag) return; fix(k, L.nearestTick(P, C.at(e.clientY - plot.getBoundingClientRect().top - drag.by))); render(); };
      h.onpointerup = h.onpointercancel = () => { if (!drag) return; drag = null; h.classList.remove('on'); commit(); };
      h.onkeydown = e => {
        const by = { ArrowUp: 1, ArrowRight: 1, PageUp: 10, ArrowDown: -1, ArrowLeft: -1, PageDown: -10 }[e.key]; if (!by || busy) return;
        e.preventDefault(); nudge(k, by); commit(); C.plot.querySelector(`[data-k="${k}"]`).focus({ preventScroll: true });
      };
    });
    plot.onpointermove = e => {
      if (drag || pts.length < 2 || e.target.closest('.lp-h')) { cross.hidden = true; return; }
      const b = plot.getBoundingClientRect(), t = t0 + Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * tr;
      const p = pts.reduce((m, q) => Math.abs(q.t - t) < Math.abs(m.t - t) ? q : m), x = X(p.t) / W * 100, y = Y(p.v);
      cross.hidden = false; cross.style.left = x + '%'; cross.classList.toggle('tip-left', x > 70);
      cross.firstChild.style.top = y + 'px'; cross.firstChild.hidden = y < 0 || y > H;
      cross.lastChild.innerHTML = `<b>${price(p.v)}</b> ${esc(new Date(p.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric' }))}`;
    };
    plot.onpointerleave = () => { cross.hidden = true; };
    place(r, L.estimate(P, r, entered().usd));
    return true;
  }
  function place(r, e) {
    if (!C || !C.plot.isConnected) return;
    const clamp = y => Math.max(0, Math.min(C.H, y)), y = { lo: clamp(C.Y(L.tickPrice(P, r.lo))), hi: clamp(C.Y(L.tickPrice(P, r.hi))) };
    for (const k of ['lo', 'hi']) {
      const h = C.plot.querySelector(`[data-k="${k}"]`), v = L.tickPrice(P, r[k]);
      h.style.top = y[k] + 'px'; h.querySelector('.lp-tag').textContent = away(r[k]); h.querySelector('b').textContent = price(v);
      h.setAttribute('aria-valuenow', L.plain(v, 12)); h.setAttribute('aria-valuetext', price(v) + ', ' + away(r[k]));
    }
    const band = C.plot.querySelector('.lp-band'), off = C.plot.querySelectorAll('.lp-off');
    band.style.top = y.hi + 'px'; band.style.height = y.lo - y.hi + 'px'; off[0].style.cssText = `top:0;height:${y.hi}px`; off[1].style.cssText = `top:${y.lo}px;bottom:0`;
    C.el.querySelector('.lp-live b').textContent = apr(e.apr);
  }

  // On narrow screens the chart sits inside the form, next to the numbers it changes
  function dock() {
    const card = $('pi-chart')?.closest('.card'), home = $('pi-overview'), slot = $('lp-chart-slot'); if (!card || !home) return;
    const m = matchMedia('(max-width: 1024px)'), move = () => { if (m.matches) slot.append(card); else home.prepend(card); window.PoolInfo.redraw(); };
    m.addEventListener('change', move); move();
  }

  // ─── live data
  async function load() {
    const j = await fetch(`${API}/api/pool-details?poolAddress=${encodeURIComponent(pool)}`).then(r => r.json());
    if (!j?.result?.data) throw new Error('Pool price unavailable');
    const first = !P; P = L.readPool(j.result.data);
    if (first) { names(); ownCandles(); }
  }
  async function tick() {
    clearTimeout(timer);
    if (!document.hidden && !drag && !busy) { try { await load(); if (!drag) commit(); } catch (e) { console.warn('[lp] pool data:', e); } }
    timer = setTimeout(tick, P ? REFRESH : 5000);
  }
  async function wallet() {
    const pk = connectedPubkey(), run = ++walletRun; held = { a: null, b: null };
    const show = () => { for (const k of ['a', 'b']) put('lp-bal-' + k, L.label(held[k])); };
    show(); if (!pk) return;
    await Promise.all([['a', 'MintA'], ['b', 'MintB']].map(async ([k, base]) => {
      try { const h = await L.holdings(pk, pool, base); if (run === walletRun) { held[k] = h; show(); } } catch (e) { console.warn('[lp] balance:', e); }
    }));
  }

  // ─── deposit
  const toBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const toB64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  const send = (path, body) => fetch(API + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

  async function deposit() {
    if (busy) return;
    if (!P) { showToast('Pool data is still loading - try again in a moment', 'red'); return; }
    if (!entered().usd) { showToast('Enter an amount to deposit', 'red'); return; }
    const w = window.cainWallet, owner = w?.provider?.publicKey?.toString(), web3 = window.solanaWeb3;
    if (!owner) { $('connect-card-btn').click(); return; }
    if (!web3?.VersionedTransaction) { showToast('Solana web3 not loaded - refresh the page', 'red'); return; }

    const step = text => { $('deposit-btn').disabled = true; $('deposit-btn').textContent = text; };
    const form = $('deposit-form'), one = auto, k = side, base = k === 'a' ? 'MintA' : 'MintB';
    busy = true; form.inert = true;   // nothing can be changed until this deposit is finished
    try {
      // 1. Check the wallet really holds enough, with fresh balances
      step('Checking balance…');
      const want = entered(), list = one ? [[k, base, want.input]] : [['a', 'MintA', want.a], ['b', 'MintB', want.b]].filter(x => x[2] > 0);
      let h = null;
      for (const [, m, n] of list) { h = await L.holdings(owner, pool, m); const short = L.shortfall(h, n); if (short) throw new Error(short); }

      // 2. Build the unsigned position transaction and dry-run it, before any fee or signature
      let made = null;
      const unsigned = await L.build(async () => {
        await load();
        const r = ticks(), x = entered();
        if (!L.inRange(P, r)) throw new Error('The price has moved outside your range. Set the range again and retry.');
        made = { r, x, P, e: L.estimate(P, r, x.usd) };
        const body = { poolAddress: pool, walletAddress: owner, autoSwap: one, priceLower: L.tickText(P, r.lo), priceUpper: L.tickText(P, r.hi) };
        return one ? { ...body, base, amount: L.plain(x.input, P[k].decimals) } : { ...body, amountUsd: L.plain(P.builderUsd(x.a, x.b), 8) };
      }, { h, tries: one ? undefined : 3, onTry: n => step(n === 1 ? 'Building transaction…' : one ? `Finding a swap route… (try ${n})` : `Building transaction… (try ${n})`) });

      // 3. Cain's fee. signAndSendTransaction lets the wallet handle it end to end, which avoids Phantom's
      //    warning; wallets without it sign and we relay.
      step('Fetching blockhash…');
      const bh = await send('/api/blockhash'); if (!bh.blockhash) throw new Error(bh.error || 'Failed to fetch blockhash');
      const { VersionedTransaction, TransactionMessage, SystemProgram, PublicKey } = web3, payer = new PublicKey(owner);
      const feeTx = new VersionedTransaction(new TransactionMessage({
        payerKey: payer, recentBlockhash: bh.blockhash,
        instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: new PublicKey(FEE_WALLET), lamports: FEE_LAMPORTS })],
      }).compileToV0Message());
      step('Approve fee in wallet…');
      if (typeof w.provider.signAndSendTransaction === 'function') {
        const res = await w.provider.signAndSendTransaction(feeTx);
        if (!(typeof res === 'string' ? res : res.signature)) throw new Error('Failed to submit fee transaction');
      } else {
        const res = await send('/api/send-fee-tx', { transaction: toB64((await w.provider.signTransaction(feeTx)).serialize()) });
        if (!res.signature) throw new Error(res.error || 'Failed to submit fee transaction');
      }

      // 4. The position itself: signed here, sent through Byreal so that it gets indexed
      step('Approve deposit in wallet…');
      const tx = VersionedTransaction.deserialize(toBytes(unsigned[0]));
      const nft = tx.message.header.numRequiredSignatures === 2 ? tx.message.staticAccountKeys[1].toString() : null;   // the position's own id
      const signed = toB64((await w.provider.signTransaction(tx)).serialize());
      step('Simulating…');
      const sim = await send('/api/simulate-tx', { transaction: signed });
      if (sim.err) throw new Error(sim.logs?.some(l => l.includes('insufficient lamports')) ? 'Insufficient SOL for account rent - add a little SOL and retry.' : 'Simulation failed: ' + JSON.stringify(sim.err));
      step('Submitting…');
      const sent = await send('/api/send-tx', { transactions: [signed] });
      let sig = sent.signatures?.at(-1);
      if (!sig && sent.error) { try { sig = JSON.parse(sent.error)?.result?.data?.at(-1); } catch (_) {} }
      if (!sig) throw new Error(sent.error || 'Failed to submit transaction');

      opened({ ...made, sig, nft });
      for (const x of ['a', 'b']) $('lp-amt-' + x).value = '';
    } catch (e) {
      const rejected = e?.code === 4001 || /reject|denied|cancel/i.test(String(e?.message || e));
      showToast(rejected ? 'Transaction cancelled' : 'Failed: ' + (e.message || e), 'red');
    } finally {
      busy = false; form.inert = false; $('deposit-btn').disabled = false; commit();
    }
  }

  // ─── "position opened". The slider shows what the position would hold at other prices.
  function opened({ r, x, P, e, sig, nft }) {
    const lo = L.tickPrice(P, r.lo), hi = L.tickPrice(P, r.hi), from = Math.max(lo * 0.5, lo - (hi - lo) * 0.35), to = hi + (hi - lo) * 0.35, pos = v => (v - from) / (to - from) * 100;
    const box = document.createElement('div'); box.className = 'close-overlay lp-done'; box.style.display = 'flex';
    box.innerHTML = `<div class="close-modal dz" role="dialog" aria-modal="true" aria-label="Your position"><button type="button" class="close-modal-x" aria-label="Close">✕</button>
      <div class="lp-state"><span class="lp-ring"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div><div class="close-modal-title"></div><div class="cell-sub"></div></div></div>
      <div class="inset">
        <div class="row-between"><span class="row" style="gap:10px">${DZ.pair(P.a.symbol, P.b.symbol)}<span class="white">${esc(P.a.symbol)} / ${esc(P.b.symbol)}</span></span><span class="lp-live"><span class="muted small">Est. APR</span><b>${apr(e.apr)}</b></span></div>
        <div class="lp-what"><div class="lp-track"><i style="left:${pos(lo)}%;right:${100 - pos(hi)}%"></i><u style="left:${pos(P.price)}%"></u></div><input type="range" min="0" max="1000" value="${Math.round(pos(P.price) * 10)}" aria-label="Try another price"></div>
        <div class="lp-ends mono"><span style="left:${pos(lo)}%">${price(lo)}</span><span style="left:${pos(hi)}%">${price(hi)}</span></div>
        <div class="kv"><span data-w="price"></span><b data-w="state"></b></div><div class="kv"><span>You'd hold</span><b class="mono" data-w="hold"></b></div><div class="kv"><span>Worth, before fees</span><b class="mono" data-w="worth"></b></div>
      </div>
      <p class="note" style="margin:10px 0 16px">Drag the slider to see how your position changes with the price.</p>
      <a class="btn btn-primary btn-lg btn-block" target="_self" href="/Portfolio${nft ? '?position=' + encodeURIComponent(nft) : ''}">View your position →</a>
      <a class="btn btn-ghost btn-block" style="margin-top:8px" target="_blank" rel="noopener" href="https://solscan.io/tx/${encodeURIComponent(sig)}">See it on Solscan</a></div>`;
    document.body.append(box);
    const q = s => box.querySelector(s), w = k => q(`[data-w="${k}"]`), slide = q('input[type=range]');
    const what = () => {
      const v = Math.abs(slide.value - pos(P.price) * 10) <= 5 ? P.price : from + slide.value / 1000 * (to - from), t = L.holdsAt(P, r, Math.sqrt(v / P.scale)), a = t.a * e.liquidity, b = t.b * e.liquidity, inside = v >= lo && v < hi;
      w('price').textContent = `${v === P.price ? 'Now' : 'If the price is'} ${price(v)} ${P.b.symbol}`;
      w('state').textContent = inside ? 'Earning fees' : 'Out of range, no fees'; w('state').className = inside ? 'up' : 'down';
      w('hold').textContent = `${amount(a)} ${P.a.symbol} + ${amount(b)} ${P.b.symbol}`; w('worth').textContent = usd((a * v + b) * P.b.price);
    };
    slide.oninput = what; what();

    const state = (cls, title, sub) => { box.dataset.state = cls; q('.close-modal-title').textContent = title; q('.lp-state .cell-sub').textContent = sub; };
    const key = ev => { if (ev.key === 'Escape') close(); }, close = () => { box.remove(); document.removeEventListener('keydown', key); };
    document.addEventListener('keydown', key); q('.close-modal-x').onclick = close; box.onclick = ev => { if (ev.target === box) close(); };
    q('.close-modal-x').focus({ preventScroll: true });

    state('wait', 'Confirming your position…', 'Sent to Solana. This usually takes a few seconds.');
    (async () => {
      for (let n = 0; n < 40; n++) {
        await new Promise(res => setTimeout(res, 2000));
        const s = await send('/api/verify-tx?signature=' + encodeURIComponent(sig)).catch(() => null);
        if (s?.status === 'failed') { state('bad', "The deposit didn't go through", 'Solana rejected it. Apart from fees, your tokens are still in your wallet.'); wallet(); return; }
        if (s?.status === 'confirmed') { state('ok', 'Position opened', `${usd(x.usd)} is now in the ${P.a.symbol}/${P.b.symbol} pool.`); wallet(); loadPositions(); return; }
      }
      state('slow', 'Not confirmed yet', 'Solana is slow right now. Check Solscan before you deposit again.');
    })();
  }

  return {
    start(address) { pool = address; form(); render(); },   // before the page uses the form
    live() { dock(); tick(); document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); }); },   // after PoolInfo.start
    wallet, chart, setPct,
    invested: n => put('lp-invested', usd(n)),
    // For the "Choosing a range" table: the range now selected and the estimate for ±pct
    range: () => range.pct || null,
    width: () => { if (!P) return 0; const r = ticks(); return (L.tickPrice(P, r.hi) - L.tickPrice(P, r.lo)) / P.price; },
    prices: pct => { if (!P) return '-'; const r = L.spread(P, pct / 100); return price(L.tickPrice(P, r.lo)) + ' – ' + price(L.tickPrice(P, r.hi)); },
    candles: () => !P ? [] : dollar() ? null : own,   // null: the dollar candles are right for this pool
    apr: pct => P ? apr(L.estimate(P, L.spread(P, pct / 100)).apr) : '-',
  };
})();
