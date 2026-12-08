/* ============================================================================
 * POOLS PAGE. Every pool on Byreal, searchable and sortable in the browser.
 *   Figures: /api/byreal/yields, Byreal's own price, APR, TVL and volume, filled in
 *            12 pools at a time.
 *   List:    GeckoTerminal, which adds the 24h change, traders and new pools. It limits
 *            how often it can be asked, so the page tries in turn: our server, the
 *            visitor's own connection, the list this browser saved in the last 2 hours,
 *            and the built-in /js/byreal-pools.json (made by build-pools.js).
 * A row opens /vault?pool=<address>, the same pool page Cain's own vaults use.
 * ========================================================================== */
(() => {
  'use strict';
  const $ = id => document.getElementById(id), body = $('bp-body'), input = $('bp-q');
  const GT = 'https://api.geckoterminal.com/api/v2/networks/solana/dexes/byreal/pools?include=base_token,quote_token&page=', SMALL = 1000, STEP = 25, AGAIN = 300000;
  let pools = null, yields = new Map(), sort = 'traders', shown = STEP, small = false, yieldRun = 0, loadingYields = false;
  input.value = new URLSearchParams(location.search).get('q') || '';

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), num = v => v == null || v === '' || !isFinite(v) ? null : Number(v), sleep = ms => new Promise(r => setTimeout(r, ms));
  const usd = v => v == null ? '-' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + v.toFixed(v < 10 && v > 0 ? 2 : 0);
  const price = v => v == null ? '-' : '$' + (v >= 1 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v >= 0.0001 ? Number(v.toPrecision(4)) : v > 0 ? v.toFixed(Math.min(14, 3 - Math.floor(Math.log10(v)))) : 0);
  const pct = v => v == null ? '-' : v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 2, minimumFractionDigits: v >= 100 ? 0 : 2 }) + '%';
  const pic = (t, cls) => { const l = esc(([...t.symbol][0] || '?').toUpperCase()); return `<span class="asset-badge ${cls}" data-l="${l}">${t.image ? `<img src="${esc(t.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(this.parentNode.dataset.l)">` : l}</span>`; };

  async function get(u) { const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(r.status); return r.json(); }
  async function direct() {
    const out = new Map();
    for (let page = 1; page <= 8; page++) {
      const j = await get(GT + page), tok = new Map((j.included || []).map(t => [t.id, t.attributes])); if (!Array.isArray(j.data)) throw new Error('busy');
      const side = (p, k) => { const t = tok.get(p.relationships?.[k + '_token']?.data?.id); return t && { symbol: String(t.symbol).slice(0, 16), name: String(t.name).slice(0, 48), mint: t.address, image: /^https:/.test(t.image_url || '') ? t.image_url : '' }; };
      for (const p of j.data) { const x = p.attributes, a = side(p, 'base'), b = side(p, 'quote'); if (a && b) out.set(x.address, { id: x.address, a, b, price: num(x.base_token_price_usd), change: num(x.price_change_percentage?.h24), tvl: num(x.reserve_in_usd), volume: num(x.volume_usd?.h24), traders: x.transactions?.h24?.unique_traders ?? null, created: Date.parse(x.pool_created_at) || null }); }
      if (j.data.length < 20) break;
    }
    return { pools: [...out.values()] };
  }

  const KEEP = 'cain.byrealPools', saved = age => { try { const s = JSON.parse(localStorage.getItem(KEEP)); return s.pools.length && Date.now() - s.at < age ? s : null; } catch { return null; } };
  async function list() {
    const s = saved(AGAIN); if (s) return s.pools;
    try {
      const { pools } = await get('/api/byreal').catch(direct); try { localStorage.setItem(KEEP, JSON.stringify({ at: Date.now(), pools })); } catch {} return pools;
    } catch { return saved(7200000)?.pools || pools || (await get('/js/byreal-pools.json')).pools; }
  }

  const val = (p, k) => { const y = yields.get(p.id); return (k === 'apr' ? y?.apr : k === 'price' ? y?.prices?.[p.a.mint] ?? p.price : k === 'tvl' || k === 'volume' ? y?.[k] ?? p[k] : p[k]) ?? null; };
  function matches(p, words) {
    const a = p.a.symbol.toLowerCase(), b = p.b.symbol.toLowerCase(), hay = `${a} ${b} ${p.a.name} ${p.b.name}`.toLowerCase();
    return words.every(w => hay.includes(w) || [p.id, p.a.mint, p.b.mint].some(x => x.toLowerCase() === w));
  }
  function row(p) {
    const ch = p.change, tr = p.traders, wait = k => val(p, k) == null && loadingYields;
    return `<tr class="click" data-id="${esc(p.id)}"><td><div class="contract-cell"><span class="dz-pair">${pic(p.a, 'lg')}${pic(p.b, 'sub')}</span><div class="bp-n"><a class="primary" href="/vault?pool=${esc(p.id)}">${esc(p.a.symbol)} / ${esc(p.b.symbol)}</a><div class="cell-sub">${esc(p.a.name)}</div></div></div></td>
      <td class="num mono">${wait('price') ? '…' : price(val(p, 'price'))}<div class="cell-sub ${ch > 0 ? 'up' : ch < 0 ? 'down' : ''}">${ch == null ? '' : (ch > 0 ? '+' : '') + ch.toFixed(2) + '%'}</div></td>
      <td class="num primary">${wait('apr') ? '<span class="muted">…</span>' : pct(val(p, 'apr'))}</td><td class="num mono">${wait('tvl') ? '…' : usd(val(p, 'tvl'))}</td><td class="num mono">${wait('volume') ? '…' : usd(val(p, 'volume'))}</td><td class="num mono">${tr == null ? '-' : tr.toLocaleString('en-US')}</td></tr>`;
  }
  function render() {
    if (!pools) return;
    const words = input.value.toLowerCase().split(/[\s/,-]+/).filter(Boolean), found = words.length ? pools.filter(p => matches(p, words)) : pools;
    const big = words.length || small ? found : found.filter(p => val(p, 'tvl') >= SMALL || (val(p, 'tvl') == null && loadingYields)), hid = found.length - big.length;   // a search always looks at every pool
    const list = big.map(p => [val(p, sort), p]).sort((x, y) => (y[0] ?? -1) - (x[0] ?? -1) || (val(y[1], 'volume') || 0) - (val(x[1], 'volume') || 0)).map(x => x[1]);
    if (!list.length) { body.innerHTML = `<div class="empty">No Byreal pool matches “${esc(input.value.trim())}”.</div>`; return; }
    const btn = (a, t) => `<button type="button" class="btn btn-ghost" data-a="${a}">${t}</button>`;
    body.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>Pool</th><th class="num">Price</th><th class="num">Fee APR</th><th class="num">Liquidity</th><th class="num">24h volume</th><th class="num">24h traders</th></tr></thead><tbody>${list.slice(0, shown).map(row).join('')}</tbody></table></div>
      <div class="row wrap" style="margin-top:16px;gap:10px">${list.length > shown ? btn('more', 'Show more pools') : ''}${hid ? btn('small', `Include ${hid} pools under $1,000`) : small && !words.length ? btn('small', 'Hide pools under $1,000') : ''}<span class="muted small">Showing ${Math.min(shown, list.length)} of ${found.length}</span></div>`;
  }

  async function loadYields() {   // 12 pools a request, always cut the same way, so visitors share the server's saved answers
    const run = ++yieldRun, ids = pools.map(p => p.id).sort(), todo = []; for (let i = 0; i < ids.length; i += 12) todo.push(ids.slice(i, i + 12).join(',')); loadingYields = true; render();
    for (let round = 0; round < 3 && todo.length; round++) {
      if (round) await sleep(20000);
      const now = todo.splice(0), one = async () => { while (now.length) { const i = now.shift(); try { const j = await get('/api/byreal/yields?ids=' + i); if (run !== yieldRun) return; for (const y of j.yields) yields.set(y.id, y); if (!j.all) todo.push(i); render(); } catch { todo.push(i); } } };
      await Promise.all([one(), one()]); if (run !== yieldRun) return;
    }
    loadingYields = false; render();
  }
  async function load() {
    try {
      pools = await list(); loadYields(); setTimeout(load, AGAIN);
    } catch { if (!pools) body.innerHTML = '<div class="empty">The pool list didn\'t load. Trying again…</div>'; setTimeout(load, 30000); }
  }

  input.addEventListener('input', () => { shown = STEP; render(); const u = new URL(location); input.value.trim() ? u.searchParams.set('q', input.value.trim()) : u.searchParams.delete('q'); history.replaceState(null, '', u); });
  $('bp-sort').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; sort = b.dataset.s; shown = STEP; for (const x of $('bp-sort').children) { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', x === b); } render(); });
  body.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'more') { shown += STEP; return render(); } if (a === 'small') { small = !small; return render(); }
    const r = e.target.closest('tr[data-id]'); if (r && !e.target.closest('a')) location.href = '/vault?pool=' + r.dataset.id;
  });

  const css = document.createElement('style');
  css.textContent = `#pools-page #bp-q{flex:1 1 280px;max-width:420px;min-width:0}#pools-page .bp-n{min-width:0}#pools-page .bp-n>*{display:block;max-width:240px;overflow:hidden;text-overflow:ellipsis}#pools-page .bp-n a{text-decoration:none}
@media(max-width:768px){#pools-page #bp-q{max-width:none;flex-basis:100%}}`;
  document.head.append(css);
  load();
})();
