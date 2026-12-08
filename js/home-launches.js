/* ============================================================================
 * TOKEN LAUNCHES ON CAIN (home page). Coins made on the Launch tab, newest first,
 * from /api/launches. Checks for new ones every 20 seconds while the page is open
 * and in view. The server has already verified each one on-chain, but names and
 * images are still whatever the coin's creator chose, so everything is escaped.
 * ========================================================================== */
(() => {
  'use strict';
  const body = document.getElementById('cl-body'), dot = document.getElementById('cl-dot'); if (!body) return;
  const PADS = { pump: 'pump.fun', bonk: 'Bonk', stonk: 'Stonkfun', clanker: 'Clanker', four: 'Four.meme', flap: 'Flap', genius: 'Genius', pons: 'Pons', bags: 'Bags', montra: 'Montra', argus: 'Argus' };
  const CHAINS = {
    solana: ['Solana', 'https://solscan.io/account/'], base: ['Base', 'https://basescan.org/address/'], bsc: ['BNB Chain', 'https://bscscan.com/address/'],
    robinhood: ['Robinhood Chain', 'https://robinhoodchain.blockscout.com/address/'], elysium: ['Elysium', 'https://elysium.kinetiq.xyz/address/'], arc: ['Arc', 'https://arcscan.app/address/'],
  };
  const FEW = 8, EVERY = 20000;
  let list = null, all = false, seen = null, timer, busy = false;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), id = x => x.chain + ':' + x.token;
  const ago = t => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
  const pic = (src, letter, cls) => `<span class="asset-badge ${cls}" data-l="${esc(letter)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(this.parentNode.dataset.l)">` : esc(letter)}</span>`;
  const first = s => ([...String(s || '?')][0] || '?').toUpperCase();

  function row(x, fresh) {
    const [chain, exp] = CHAINS[x.chain], href = '/PumpFunQuant.html#/token/' + (x.pad === 'pump' ? x.token : id(x));
    return `<tr class="click${fresh ? ' hl' : ''}" data-href="${esc(href)}">
      <td><div class="contract-cell"><span class="dz-pair">${pic(x.image, first(x.symbol || x.name), 'lg')}${pic(x.chain === 'arc' ? '' : `/assets/chains/${x.chain}.png`, first(chain), 'sub')}</span><div class="cl-n"><a class="primary" href="${esc(href)}">${esc(x.name)}</a><div class="cell-sub">${esc(x.symbol)}</div></div></div></td>
      <td>${esc(PADS[x.pad] || x.pad)}</td><td class="hide-sm">${esc(chain)}</td>
      <td class="hide-sm"><a class="link mono" href="${esc(exp + x.creator)}" target="_blank" rel="noopener">${esc(x.creator.slice(0, 4) + '…' + x.creator.slice(-4))}</a></td>
      <td class="num"><time data-t="${Number(x.t)}" datetime="${new Date(x.t).toISOString()}" title="${esc(new Date(x.t).toLocaleString())}">${ago(x.t)}</time></td></tr>`;
  }
  function render(fresh = new Set()) {
    if (!list.length) { body.innerHTML = '<div class="empty">No launches yet. The first coin launched on Cain will show up here.</div>'; return; }
    body.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>Coin</th><th>Launchpad</th><th class="hide-sm">Chain</th><th class="hide-sm">Creator</th><th class="num">Launched</th></tr></thead>
      <tbody>${(all ? list : list.slice(0, FEW)).map(x => row(x, fresh.has(id(x)))).join('')}</tbody></table></div>${list.length > FEW ? `<button type="button" class="btn btn-ghost cl-more">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}`;
    if (fresh.size) setTimeout(() => body.querySelectorAll('tr.hl').forEach(r => r.classList.remove('hl')), 6000);
  }
  async function load() {
    if (busy) return; busy = true; clearTimeout(timer);
    try {
      const r = await fetch('/api/launches', { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw 0;
      const got = (await r.json()).launches.filter(x => CHAINS[x.chain]), fresh = new Set(seen ? got.map(id).filter(k => !seen.has(k)) : []);
      const same = list && JSON.stringify(got) === JSON.stringify(list); list = got; seen = new Set([...(seen || []), ...got.map(id)]);
      if (same) body.querySelectorAll('time').forEach(t => { t.textContent = ago(+t.dataset.t); }); else render(fresh);
      dot.classList.remove('off');
    } catch { dot.classList.add('off'); if (!list) body.innerHTML = '<div class="empty">Couldn\'t load launches. Trying again…</div>'; }
    busy = false; if (!document.hidden) timer = setTimeout(load, EVERY);
  }
  body.addEventListener('click', e => {
    if (e.target.closest('.cl-more')) { all = !all; render(); return; }
    const r = e.target.closest('tr[data-href]'); if (r && !e.target.closest('a')) location.href = r.dataset.href;
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else load(); });

  const css = document.createElement('style');
  css.textContent = `#cain-launches .cl-n{min-width:0}#cain-launches .cl-n>*{display:block;max-width:260px;overflow:hidden;text-overflow:ellipsis}#cain-launches .cl-n a{text-decoration:none}#cain-launches tbody tr{transition:background-color 1s ease}#cain-launches .cl-more{margin-top:14px}
@media(max-width:640px){#cain-launches .cl-n>*{max-width:130px}}`;
  document.head.append(css);
  load();
})();
