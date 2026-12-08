/* Refreshes js/byreal-pools.json, the Pools page's built-in list, used while GeckoTerminal (the live list)
 * is limiting requests. It holds names and addresses only; figures always come live. Run now and then:
 *   node build-pools.js
 */
const fs = require('fs'), path = require('path'), URL_ = 'https://api.geckoterminal.com/api/v2/networks/solana/dexes/byreal/pools?include=base_token,quote_token&page=';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function page(n) { for (let i = 0; i < 6; i++) { const r = await fetch(URL_ + n); if (r.ok) return r.json(); console.log(`page ${n}: ${r.status}, waiting`); await sleep(30000); } throw new Error('GeckoTerminal is busy. Nothing was changed.'); }
(async () => {
  const out = new Map();
  for (let n = 1; n <= 8; n++) {
    const j = await page(n), tok = new Map((j.included || []).map(t => [t.id, t.attributes]));
    const side = (p, k) => { const t = tok.get(p.relationships[k + '_token'].data.id); return t && { symbol: t.symbol.slice(0, 16), name: t.name.slice(0, 48), mint: t.address, image: /^https:/.test(t.image_url || '') ? t.image_url : '' }; };
    for (const p of j.data) { const a = side(p, 'base'), b = side(p, 'quote'); if (a && b) out.set(p.attributes.address, { id: p.attributes.address, a, b, created: Date.parse(p.attributes.pool_created_at) || null }); }
    if (j.data.length < 20) break; await sleep(3000);
  }
  if (out.size < 40) throw new Error(`Only ${out.size} pools came back. Nothing was changed.`);
  fs.writeFileSync(path.join(__dirname, 'js/byreal-pools.json'), JSON.stringify({ pools: [...out.values()].sort((x, y) => x.id < y.id ? -1 : 1) }));
  console.log(out.size + ' pools saved');
})().catch(e => { console.error(e.message); process.exit(1); });
