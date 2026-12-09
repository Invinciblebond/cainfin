// Shared by the LP pages (vault, solusdcvault, sp500lp, byreal, Portfolio): the maths of a price range, what the
// wallet holds of the token being deposited, and building a deposit that has passed a dry run before anything is
// signed or charged.
window.cainLP = (function () {
  const API = 'https://cainfin.onrender.com';
  const WC_RPC = 'https://rpc.walletconnect.org/v1/?chainId=solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp&projectId=1b446d8bfbc011456375ba38db461186';
  const SOL_MINT = 'So11111111111111111111111111111111111111112';

  // Opening a position was measured at 0.004 to 0.0053 SOL, on top of Cain's 0.002 SOL fee.
  const SOL_MIN  = 6000000n;    // below this a deposit can't go through
  const SOL_KEEP = 20000000n;   // what the percent buttons leave behind, with room for new token accounts

  const MAX_TRIES = 10, MAX_MS = 60000;

  async function rpc(method, params) {
    const r = await fetch(WC_RPC, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await r.json();
    if (!r.ok || j.error || !j.result) throw new Error(j.error?.message || method + ' failed');
    return j.result.value;
  }

  const pools = {};
  function poolTokens(pool) {
    if (!pools[pool]) {
      pools[pool] = fetch(`${API}/api/pool-details?poolAddress=${encodeURIComponent(pool)}`).then(r => r.json()).then(j => {
        const d = j?.result?.data, side = m => ({ mint: m.mintInfo.address, symbol: m.mintInfo.symbol, decimals: Number(m.mintInfo.decimals) });
        return { MintA: side(d.mintA), MintB: side(d.mintB) };
      });
      pools[pool].catch(() => { delete pools[pool]; });
    }
    return pools[pool];
  }

  async function plainSol(owner) {
    try { return BigInt(await rpc('getBalance', [owner, { commitment: 'confirmed' }])); }
    catch (_) {
      const j = await fetch(`${API}/api/balance?address=${owner}`).then(r => r.json());
      if (j.lamports == null) throw new Error(j.error || 'SOL balance unavailable');
      return BigInt(j.lamports);
    }
  }

  // Wrapped SOL has the same mint as SOL but is a separate balance, so the two are never mixed up here.
  async function tokenAmount(owner, mint) {
    const accounts = await rpc('getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    return accounts.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  }

  // { symbol, decimals, isSol, sol, token } in base units. A balance that couldn't be read is null, never 0.
  async function holdings(owner, pool, base) {
    const t = (await poolTokens(pool))[base];
    const [sol, token] = await Promise.all([plainSol(owner), tokenAmount(owner, t.mint)].map(p => p.catch(() => null)));
    return { symbol: t.symbol, decimals: t.decimals, isSol: t.mint === SOL_MINT, sol, token };
  }

  // Base units to text, always rounded down
  function units(raw, decimals, places) {
    const s = raw.toString().padStart(decimals + 1, '0');
    const frac = s.slice(s.length - decimals).slice(0, places);
    return s.slice(0, s.length - decimals) + (decimals && places ? '.' + frac : '');
  }
  function toRaw(amount, decimals) {
    const [i, f = ''] = Number(amount).toFixed(decimals).split('.');
    return BigInt(i + f);
  }

  function label(h) {
    if (!h) return 'Balance: -';
    if (!h.isSol) return 'Balance: ' + (h.token == null ? '-' : units(h.token, h.decimals, h.decimals > 6 ? 4 : 2)) + ' ' + h.symbol;
    if (h.sol == null) return 'Balance: - SOL';
    return 'Balance: ' + units(h.sol, 9, 4) + ' SOL' + (h.token > 0n ? ' + ' + units(h.token, 9, 4) + ' wrapped' : '');
  }

  // Amount for the percent buttons, or null while the balance is unknown
  function percent(h, pct) {
    if (!h || (h.isSol ? h.sol : h.token) == null) return null;
    let max = h.token ?? 0n;
    // Byreal spends wrapped SOL if there is enough of it, otherwise plain SOL
    if (h.isSol) { const free = h.sol > SOL_KEEP ? h.sol - SOL_KEEP : 0n; if (free > max) max = free; }
    return units(max * BigInt(pct) / 100n, h.decimals, Math.min(h.decimals, 6));
  }

  // Why this wallet can't make the deposit, or null. Only says so when the numbers prove it.
  function shortfall(h, amount) {
    const want = toRaw(amount, h.decimals);
    if (!h.isSol && h.token != null && want > h.token) {
      return `Not enough ${h.symbol}: this wallet has ${units(h.token, h.decimals, Math.min(h.decimals, 6))} ${h.symbol}.`;
    }
    if (h.sol != null && h.sol < SOL_MIN) {
      return `Not enough SOL for network costs: this wallet has ${units(h.sol, 9, 5)} SOL and needs about 0.01 SOL${h.isSol ? ' on top of the deposit' : ''}.`;
    }
    if (h.isSol && h.sol != null && h.token != null && want + SOL_MIN > h.sol + h.token) {
      return `Not enough SOL: this wallet has ${units(h.sol + h.token, 9, 5)} SOL and needs about 0.01 SOL on top of the deposit.`;
    }
    return null;
  }

  // ─── Price ranges. Byreal works in "ticks", price steps of 0.01%, and a range can only start and end on every
  // `spacing`-th one. Prices here are raw (smallest units of B per smallest unit of A); × scale gives the shown price.
  const STEP = Math.log(1.0001), atTick = t => Math.pow(1.0001, t);

  // Byreal's pool details plus the pool's own account (same layout as Raydium's CLMM), as plain numbers
  function readPool(d) {
    const bytes = Uint8Array.from(atob(d.accountBase64), c => c.charCodeAt(0)), v = new DataView(bytes.buffer);
    const u128 = o => Number(v.getBigUint64(o, true)) + Number(v.getBigUint64(o + 8, true)) * 2 ** 64;
    const side = m => ({ symbol: m.mintInfo.symbol, mint: m.mintInfo.address, decimals: Number(m.mintInfo.decimals), price: Number(m.price) });
    const a = side(d.mintA), b = side(d.mintB), root = u128(253) / 2 ** 64, scale = 10 ** (a.decimals - b.decimals);
    if (bytes[233] !== a.decimals || bytes[234] !== b.decimals || !(root > 0) || !(a.price > 0) || !(b.price > 0)) throw new Error('Pool price unavailable');
    return {
      a, b, root, scale, spacing: v.getUint16(235, true), liquidity: u128(237), price: root * root * scale, tick: Math.log(root) * 2 / STEP,
      fees24h: Number(d.volumeUsd24h) * Number(d.feeRate.fixFeeRate) / 1e6,
      // Byreal's builder prices A with baseMint and B with quoteMint, which are swapped in pools it shows reversed
      builderUsd: (amountA, amountB) => amountA * Number(d.baseMint.price) + amountB * Number(d.quoteMint.price),
    };
  }

  const tickPrice = (P, t) => atTick(t) * P.scale;
  // Always leaves the current price inside the range
  function aroundPrice(P, lo, hi) {
    const s = P.spacing, below = Math.ceil(P.tick / s - 1) * s, above = Math.floor(P.tick / s + 1) * s, end = Math.floor(443636 / s) * s;
    return { lo: Math.max(-end, Math.min(lo, below)), hi: Math.min(end, Math.max(hi, above)) };
  }
  // ±fraction around the current price, rounded to ticks the way Byreal rounds them
  function spread(P, fraction) {
    const snap = x => { const n = Math.floor(Math.log(x) / STEP) / P.spacing; return (n < 0 ? Math.floor(n) : Math.ceil(n)) * P.spacing; };
    return aroundPrice(P, snap(P.root ** 2 * (1 - Math.min(fraction, 0.99))), snap(P.root ** 2 * (1 + fraction)));
  }
  const nearestTick = (P, price) => Math.round(Math.log(price / P.scale) / STEP / P.spacing) * P.spacing;
  const inRange = (P, r) => P.tick >= r.lo && P.tick < r.hi;

  // Tokens held per unit of liquidity at the raw price root²
  function holdsAt(P, r, root) {
    const lo = atTick(r.lo / 2), hi = atTick(r.hi / 2), s = Math.max(lo, Math.min(hi, root));
    return { a: (1 / s - 1 / hi) / 10 ** P.a.decimals, b: (s - lo) / 10 ** P.b.decimals };
  }

  // Byreal's own estimate (calculateApr in its SDK): the last 24 hours of fees, shared out by liquidity at the
  // current price, times 365. Fees only: no price growth, no impermanent loss. Like Byreal's site it assumes $1
  // until an amount is entered. `open`: the position already exists, so its liquidity is already in the pool's.
  function estimate(P, r, usd, open) {
    const h = holdsAt(P, r, P.root), worth = h.a * P.a.price + h.b * P.b.price;
    const mine = (usd > 0 ? usd : 1) / worth;
    const apr = !inRange(P, r) ? 0 : P.liquidity > 0 ? P.fees24h * 36500 / (worth * (P.liquidity + (open ? 0 : mine))) : null;
    return { apr, aPerUsd: h.a / worth, bPerUsd: h.b / worth, liquidity: mine };
  }

  // The builder rounds prices to ticks itself; the middle of a tick always lands on that tick. Never 1e-7 style.
  const plain = (n, places) => { const s = n.toFixed(places); return s.includes('.') ? s.replace(/\.?0+$/, '') : s; };
  function tickText(P, t) { const n = tickPrice(P, t + 0.5); return plain(n, Math.min(30, Math.max(6, 11 - Math.floor(Math.log10(n))))); }

  const post = (path, body) => fetch(API + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json());

  // Byreal swaps part of a one-token deposit through whichever exchange is cheapest at that moment, and its own
  // check fails on some of them (every HumidiFi route when tested) whatever the wallet holds. A new try gets a new
  // route. makeBody is called for each try so the price range stays current.
  // `path`: /api/build-tx opens a new position, /api/build-increase-tx adds to one.
  async function build(makeBody, { onTry, h, tries = MAX_TRIES, path = '/api/build-tx' } = {}) {
    const start = Date.now();
    for (let n = 1; n <= tries && (n === 1 || Date.now() - start < MAX_MS); n++) {
      if (n > 1) await new Promise(r => setTimeout(r, 1000));
      if (onTry) onTry(n);
      const built = await post(path, await makeBody());
      if (!built.unsignedTransactions?.length) {
        const em = String(built.error || 'Failed to build transaction');
        if (/41318/.test(em)) throw new Error('This deposit is too big for auto-swap here: the swap would move the price too much. Try a smaller amount, or turn auto-swap off and deposit both tokens.');
        if (/41323/.test(em)) throw new Error("This pool's price is too far from the wider market for auto-swap right now. Try again later, or turn auto-swap off and deposit both tokens.");
        if (/40501|40303|41319|simulation failed/i.test(em)) continue;
        throw new Error(em);
      }
      let failed = false;
      for (const transaction of built.unsignedTransactions) {
        const sim = await post('/api/simulate-tx', { transaction });
        if (!sim.err) continue;
        const lamports = (sim.logs || []).join('\n').match(/insufficient lamports (\d+), need (\d+)/);
        if (lamports) {
          throw new Error(`Not enough SOL for network costs: add about ${units(BigInt(lamports[2]) - BigInt(lamports[1]) + 3000000n, 9, 4)} SOL and try again.`);
        }
        failed = true; break;
      }
      if (!failed) return built.unsignedTransactions;
    }
    const low = h && h.sol != null && h.sol < SOL_KEEP ? ` This wallet is also low on SOL (${units(h.sol, 9, 4)}); having 0.02 SOL spare may help.` : '';
    throw new Error('Byreal could not prepare this deposit right now. Nothing was charged or moved. Please try again in a minute.' + low);
  }

  return { holdings, label, percent, shortfall, build, readPool, tickPrice, aroundPrice, spread, nearestTick, inRange, holdsAt, estimate, tickText, plain };
})();
