// Cain Finance - the site's own backend. Runs inside the same Cloudflare project as
// the website (see "main" in wrangler.jsonc), so pages call /api/... on cain.finance
// and no separate Worker is needed. Everything that isn't /api/ is a normal page.
//
// Publish:     push to GitHub. Keys:  Cloudflare dashboard > cainfin > Settings > Variables and Secrets (type Secret)
// Local test:  wrangler dev -c wrangler.jsonc   (reads .env)
//
// Callers can't send their own queries or URLs: every route below is fixed.
//   GET  /api/health                                       which keys are set (true/false only)
//   GET  /api/market/trending?net=elysium&hours=24         coins by USD volume
//   GET  /api/market/trades?net=elysium&token=0x..&hours=24&count=250
//   GET  /api/market/launches                              newest Elysium launchpad coins
//   GET  /api/market/pump?mint=..                          a coin's price history on pump.fun
//   GET  /api/pools                                        Cain's Byreal pools, one summary each
//   GET  /api/pool?id=..                                   one pool: yield, fees, trades, what it holds
//   GET  /api/pool/history?id=..                           its hourly (about 6 weeks) and daily (6 months) candles;
//                                                          &backup=1: 30 days, from Bitquery
//   GET  /api/pool/trades?id=..                            its latest trades
//   GET  /api/byreal                                       every pool on Byreal, for the Pools page
//   GET  /api/byreal/yields?ids=..,..                      Byreal's own APR, TVL and volume, up to 12 pools
//   POST /api/pin            form: image, name, symbol, description, twitter, telegram, website
//   POST /api/four/nonce|login|upload|create               Four.meme's launch steps
//   POST /api/relay/quote    {user, recipient, ...}        a cross-chain price from Relay, for the Swap page
//   GET  /api/launches                                     "Token Launches on Cain": the newest coins made here
//   POST /api/launches/plan  {hash, size, image}           EVM: registers a launch just before it is sent
//   POST /api/launches       {chain, tx, ...}              adds a launch once it is on-chain
//
// Launches are kept in a D1 database (binding DB, see wrangler.jsonc). The tables are made on
// first use. To take a coin off the home page: Cloudflare dashboard > D1 > cain-launches > Console, then run
//   UPDATE launches SET hidden = 1 WHERE token = '<address>'      (EVM addresses in lower case)

const BITQUERY = 'https://streaming.bitquery.io/graphql', PINATA = 'https://api.pinata.cloud', FOUR = 'https://four.meme/meme-api/v1';
const NETS = new Set(['elysium', 'robinhood']), HOURS = new Set(['1', '6', '24', '72', '168']);
const ADDR = /^0x[0-9a-f]{40}$/, STABLES = /^(USDC|USDT|USDT0|USDE|DAI|USD|USDS|USDX|USDG)$/i;
const MAX_IMAGE = 4 * 1024 * 1024;

class ApiError extends Error { constructor(message, status, retry) { super(message); this.status = status; this.retry = retry; } }
const json = (data, status = 200, extra = {}) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });

/* Only this website's own pages may use the API (browsers set these headers; scripts can't from another site). */
function sameSite(request, url) {
  const origin = request.headers.get('Origin');
  if (origin) { try { return new URL(origin).host === url.host; } catch { return false; } }
  return request.method === 'GET' && request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

/* Per-visitor limit. The binding is shared across Cloudflare's servers; the map is a local fallback. */
const hits = new Map();
async function limit(env, kind, ip, max) {
  const b = env[kind === 'pin' ? 'PIN_LIMIT' : 'API_LIMIT'];
  if (b) { const { success } = await b.limit({ key: kind + ':' + ip }); if (!success) throw new ApiError('Too many requests. Wait a minute and try again.', 429, 60); return; }
  const now = Date.now(), k = kind + ':' + ip, r = hits.get(k);
  if (!r || now - r.at > 60000) { if (hits.size > 5000) hits.clear(); hits.set(k, { at: now, n: 1 }); return; }
  if (++r.n > max) throw new ApiError('Too many requests. Wait a minute and try again.', 429, 60);
}

/* One answer shared by every visitor: Cloudflare's cache, plus joining identical requests in flight.
   With `spare` (seconds), an older copy is also kept and used when the source fails. */
const flying = new Map();
async function cached(url, key, ttl, make, ctx, spare) {
  const req = new Request(`${url.origin}/__api-cache/${key}`), hit = await caches.default.match(req);
  if (hit) return json(await hit.text(), 200, { 'X-Cache': 'HIT' });
  let p = flying.get(key);
  if (!p) { p = make().then(d => ({ body: JSON.stringify(d), keep: typeof ttl === 'function' ? ttl(d) : ttl })).finally(() => flying.delete(key)); flying.set(key, p); }
  const old = new Request(`${url.origin}/__api-cache/spare-${key}`), save = (r, b, age) => ctx.waitUntil(caches.default.put(r, new Response(b, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${age}` } })));
  let got; try { got = await p; } catch (err) {
    const copy = spare && err.status !== 404 && await caches.default.match(old); if (!copy) throw err;
    const b = await copy.text(); save(req, b, 30); return json(b, 200, { 'X-Cache': 'SPARE' });
  }
  const { body, keep } = got; save(req, body, keep); if (spare) save(old, body, spare);
  return json(body, 200, { 'X-Cache': 'MISS' });
}

/* ---------- Bitquery: about 10 requests a minute on the free plan */
let sent = [];
async function bitquery(env, query) {
  if (!env.BITQUERY_TOKEN) throw new ApiError('Market data is not set up on the server yet.', 503);
  const now = Date.now(); sent = sent.filter(t => now - t < 60000);
  if (sent.length >= 8) throw new ApiError('Market data is busy.', 429, Math.ceil((60000 - (now - sent[0])) / 1000) + 1);
  sent.push(now);
  let r; try { r = await fetch(BITQUERY, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.BITQUERY_TOKEN}` }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(30000) }); } catch { throw new ApiError("Bitquery didn't answer.", 502); }
  if (r.status === 429) throw new ApiError('Market data is busy.', 429, Number(r.headers.get('Retry-After')) || 30);
  if (r.status === 401 || r.status === 403) throw new ApiError('Bitquery refused the API token (expired or revoked).', 502);
  if (r.status === 402) throw new ApiError("The Bitquery plan's quota is used up.", 502);
  const j = r.ok ? await r.json().catch(() => null) : null;
  if (!j || j.errors?.length) throw new ApiError('Bitquery error: ' + String(j?.errors?.[0]?.message || r.status).slice(0, 160), 502);
  return j.data;
}

async function trending(env, net, hours) {
  const d = await bitquery(env, `{ Trading { Pairs(where: {Market: {NetworkBid: {is: "bid:${net}"}}, Interval: {Time: {Duration: {eq: 3600}}}, Block: {Time: {since_relative: {hours_ago: ${hours}}}}}, orderBy: {descendingByField: "volumeUsd"}, limit: {count: 200}) { Token { Name Symbol Id } volumeUsd: sum(of: Volume_Usd) } } }`), by = new Map();
  for (const p of d?.Trading?.Pairs || []) {
    const address = String(p.Token?.Id || '').split(':').pop().toLowerCase(), symbol = String(p.Token?.Symbol || p.Token?.Name || '').trim();
    if (!ADDR.test(address) || STABLES.test(symbol)) continue;
    const t = by.get(address) || { address, symbol: symbol.slice(0, 24), name: String(p.Token?.Name || symbol).slice(0, 60), volumeUsd: 0, pairs: 0 };
    t.volumeUsd += Number(p.volumeUsd) || 0; t.pairs++; by.set(address, t);
  }
  return { tokens: [...by.values()].sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, 50) };
}

async function trades(env, net, token, hours, count) {
  const d = await bitquery(env, `{ Trading { Trades(where: {Pair: {Market: {NetworkBid: {is: "bid:${net}"}}, Token: {Id: {is: "bid:${net}:${token}"}}}, Block: {Time: {since_relative: {hours_ago: ${hours}}}}}, orderBy: {descending: Block_Time}, limit: {count: ${count}}) { Block { Time } TransactionHeader { Hash } Trader { Address } AmountsInUsd { Base } } } }`), out = [];
  for (const t of d?.Trading?.Trades || []) {
    const a = String(t.Trader?.Address || '').toLowerCase(), at = Date.parse(t.Block?.Time);
    if (ADDR.test(a) && at) out.push([a, at, Number(t.AmountsInUsd?.Base) || 0, String(t.TransactionHeader?.Hash || '')]);
  }
  return { trades: out };
}

/* Price history of one coin on pump.fun: its bonding curve and, after graduation, PumpSwap. Every step
   size comes in one request. Bitquery keeps 30 days; `full` says whether that covers the coin's whole life. */
const PUMP = ['6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'], MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
async function pumpHistory(env, mint) {
  const steps = { m1: [60, 200], m5: [300, 240], m15: [900, 300], h1: [3600, 2000] };
  const part = ([k, [sec, n]]) => `${k}: Pairs(where: {Token: {Id: {is: "bid:solana:${mint}"}}, Market: {Program: {in: ["${PUMP.join('", "')}"]}}, Price: {IsQuotedInUsd: true}, Interval: {Time: {Duration: {eq: ${sec}}}}, Block: {Time: {since_relative: {hours_ago: 720}}}}, orderBy: {descending: Interval_Time_Start}, limit: {count: ${n}}) { QuoteToken { Symbol } Interval { Time { Start } } Volume { Usd Quote } Price { Ohlc { Open High Low Close } } }`;
  const d = (await bitquery(env, `{ Trading { ${Object.entries(steps).map(part).join(' ')} } }`))?.Trading || {}, out = {}, num = v => Number(Number(v).toPrecision(7));
  for (const k in steps) {
    const by = new Map();   // a coin can have several pools: volumes add up, the price is the busiest pool's
    for (const x of d[k] || []) {
      const t = Date.parse(x.Interval?.Time?.Start), v = Number(x.Volume?.Usd) || 0, p = x.Price?.Ohlc, o = by.get(t); if (!t || !(p?.Close > 0)) continue;
      const sol = /^W?SOL$/.test(x.QuoteToken?.Symbol) && o?.sol !== null ? (Number(x.Volume?.Quote) || 0) + (o?.sol || 0) : null;   // null: not traded against SOL
      const row = { top: v, sum: v + (o?.sum || 0), sol, p }; if (o && o.top >= v) { row.top = o.top; row.p = o.p; } by.set(t, row);
    }
    out[k] = [...by].sort((a, b) => a[0] - b[0]).map(([t, r]) => [t, num(r.p.Open), num(r.p.High), num(r.p.Low), num(r.p.Close), num(r.sum), r.sol == null ? null : num(r.sol)]);
  }
  out.full = !!out.h1.length && (d.h1 || []).length < steps.h1[1] && out.h1[0][0] > Date.now() - 29 * 864e5;
  return out;
}

/* Elysium launchpads, told apart by the hook their pools use (docs.bitquery.io, Elysium Launchpads API). */
const V4 = '0xe2e105d3f7209a9da11f83ccf3e7398a753823f1', ELEOS = '0x5c54a7293d96b11a29a0256ee8dfdbc3059637da';
const PADS = { '0x8680965555dcea2a4c0ed3a29e59a8aa424e6acc': 'Eleos', '0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec': 'Montra', '0xe0def4221b9840a610d4e7d55812a79a6431a8ec': 'Ascend' };
async function launches(env) {
  const d = await bitquery(env, `{ EVM(network: elysium) { Events(where: {Log: {Signature: {Name: {is: "Initialize"}}, SmartContract: {in: ["${V4}", "${ELEOS}"]}}, Arguments: {includes: {Name: {is: "hooks"}, Value: {Address: {in: [${Object.keys(PADS).map(a => `"${a}"`).join(', ')}]}}}}}, orderBy: {descending: Block_Time}, limit: {count: 60}) { Block { Time } Transaction { Hash From } Arguments { Name Value { ... on EVM_ABI_Address_Value_Arg { address } } } } } }`);
  const out = [];
  for (const e of d?.EVM?.Events || []) {
    const a = Object.fromEntries((e.Arguments || []).map(x => [x.Name, String(x.Value?.address || '').toLowerCase()]));
    if (PADS[a.hooks]) out.push({ pad: PADS[a.hooks], t: Date.parse(e.Block?.Time), c0: a.currency0, c1: a.currency1, creator: e.Transaction?.From, tx: e.Transaction?.Hash });
  }
  return { launches: out };
}

/* ---------- Byreal pools. Figures come from three places: Byreal (TVL, volume, fee APR), the pool's own
   account on Solana (lifetime totals, what it holds) and GeckoTerminal (trades, candles). Only Byreal is
   required: when another one is down its part is null and the answer is kept for less time. */
const POOLS = ['9GTj99g9tbz9U6UYDsX6YeRTgUnkYG6GTnHv3qLa5aXq', '27x6aSxcAm6SoazoxmmTtFg6fWMQuNmdKJmHagq1DUZy', 'DmHek82VP6HtBmSz56wDrfr4nJysmtGQhpY7D5HVkGnX', 'Hv44BZaqT5URrrAtGk6jvfbWKL2PytWA4ur2r1QnvtQa', '2AsusAS7VM9L1PV8QEJJk74eM667HH7NPq4rNr1Fde8y', '5pobXosbeGSCRG3HdaRiw2TaihDDQMXkHFVbUTF24weM', 'GjLusGo2z3mnXPmebhhNt9ocMDJgfdxrDFctVF8Ev3Kg', '5bWgqeKbHpxVGxdxSEJ9FGjU8AyNhCMuGGhHFBoakQvj', 'DyzGYEhdgSn5EEUt4XXviavZ7v7SV2YGrYV8HX3Aw5XT', '81sG64oGK7Z1nhwGRnTNCgJq2zHZL2J14uH29cokUUtn'];
const BYREAL = ['https://api2.byreal.io/byreal/api/dex/v2/pools/details?poolAddress=', 'https://cainfin.onrender.com/api/pool-details?poolAddress='];
const GECKO = 'https://api.geckoterminal.com/api/v2/networks/solana/pools/';
const SOLANA = ['https://solana-rpc.publicnode.com', 'https://rpc.walletconnect.org/v1/?chainId=solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp&projectId=1b446d8bfbc011456375ba38db461186'];
const fin = v => v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null, short = v => Number(Number(v).toPrecision(8));

async function getJson(u, init, ms = 9000) { const r = await fetch(u, { ...init, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new ApiError(`Source answered ${r.status}.`, r.status === 429 ? 429 : 502); return r.json(); }
const gecko = path => getJson(GECKO + path, { headers: { Accept: 'application/json' } });

async function byreal(id) {
  let answered = false;
  for (const base of BYREAL) {
    try { const j = await getJson(base + id, {}, base === BYREAL[0] ? 8000 : 25000), d = j?.result?.data; if (d?.mintA && d.mintB) return d; answered = true; } catch {}
  }
  throw new ApiError(answered ? "Byreal doesn't know this pool." : "Byreal didn't answer.", answered ? 404 : 502);
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(bytes) { let n = 0n, s = ''; for (const b of bytes) n = n * 256n + BigInt(b); while (n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const b of bytes) { if (b) break; s = '1' + s; } return s; }

/* The pool account: same layout as Raydium's CLMM, which Byreal is built on. The mints are checked
   against Byreal's answer, so a layout change gives null instead of wrong numbers. */
function poolAccount(d, A, B) {
  try {
    const raw = Uint8Array.from(atob(d.accountBase64), c => c.charCodeAt(0)), v = new DataView(raw.buffer), key = o => base58(raw.subarray(o, o + 32));
    if (key(73) !== A.mint || key(105) !== B.mint) return null;
    const u64 = o => Number(v.getBigUint64(o, true)), u128 = o => u64(o) + u64(o + 8) * 2 ** 64, da = raw[233], db = raw[234];
    const usd = (a, b) => a / 10 ** da * A.price + b / 10 ** db * B.price, root = u128(253) / 2 ** 64 * 10 ** ((da - db) / 2), L = u128(237) / 10 ** ((da + db) / 2), opened = u64(1080);
    return {
      vaults: [key(137), key(169)], tickSpacing: v.getUint16(235, true), price: short(root * root),
      depth: L * root * (2 - Math.sqrt(0.99) - 1 / Math.sqrt(1.01)) * B.price,   // value of the liquidity within 1% of the price
      lifeVolume: usd(u128(325), u128(357)), lifeFees: usd(u64(1032), u64(1048)), opened: opened > 1.6e9 && opened * 1000 < Date.now() ? opened * 1000 : null,
    };
  } catch { return null; }
}
async function balances(vaults, mints) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [vaults, { encoding: 'jsonParsed' }] });
  for (const rpc of SOLANA) {
    try {
      const got = (await getJson(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, 6000))?.result?.value?.map(x => x?.data?.parsed?.info);
      if (got?.length === 2 && got.every((x, i) => x?.mint === mints[i])) return got.map(x => Number(x.tokenAmount.uiAmountString));
    } catch {}
  }
  return null;
}

/* Byreal's feeUsd24h repeats the APR instead of giving dollars, so a day's fees are worked out from the APR. */
function summary(d) {
  const side = m => ({ symbol: m.mintInfo?.symbol || '?', name: m.mintInfo?.name || '', mint: m.mintInfo?.address, price: fin(m.price) });
  const a = side(d.mintA), b = side(d.mintB), tvl = fin(d.tvl), apr = fin(d.feeApr24h), fees7d = fin(d.feeUsd7d), volume = fin(d.volumeUsd24h), rate = fin(d.feeRate?.fixFeeRate);
  const fees24h = tvl != null && apr != null ? tvl * apr / 365 : null;
  return { id: d.poolAddress, a, b, tvl, volume24h: volume, fees24h, fees7d, apr24h: apr == null ? null : apr * 100, apr7d: tvl && fees7d != null ? fees7d / 7 * 365 / tvl * 100 : null,
    baseFee: rate == null ? null : rate / 1e4, low24h: fin(d.dayPriceRange?.lowPrice), high24h: fin(d.dayPriceRange?.highPrice), rewardApr: fin(d.estFarmerApr) };
}
function market(p, mintA) {
  const x = p?.attributes; if (!x) return null;
  const flip = !String(p.relationships?.base_token?.data?.id || '').endsWith(mintA), t = x.transactions?.h24 || {}, c = x.price_change_percentage || {};
  return { buys: flip ? t.sells : t.buys, sells: flip ? t.buys : t.sells, traders: t.unique_traders ?? null, change: flip ? null : { h1: fin(c.h1), h6: fin(c.h6), h24: fin(c.h24) } };
}
/* Trade counts for all of Cain's pools come in one GeckoTerminal request, shared by every page that needs them. */
async function marketRows(url, ctx) {
  return (await cached(url, 'pool-markets', 180, async () => ({ rows: (await gecko('multi/' + POOLS.join(','))).data.map(p => ({ attributes: { address: p.attributes.address, transactions: { h24: p.attributes.transactions?.h24 }, price_change_percentage: p.attributes.price_change_percentage }, relationships: { base_token: p.relationships?.base_token } })) }), ctx, 7200)).json().then(j => j.rows);
}
async function pool(id, url, ctx) {
  const stats = POOLS.includes(id) ? marketRows(url, ctx).then(l => ({ data: l.find(p => p.attributes.address === id) })) : gecko(id);
  const [d, g] = await Promise.all([byreal(id), stats.catch(() => null)]), out = summary(d);
  out.chain = out.a.price && out.b.price ? poolAccount(d, out.a, out.b) : null;
  out.holds = out.chain ? await balances(out.chain.vaults, [out.a.mint, out.b.mint]) : null;
  out.market = market(g?.data, out.a.mint);
  return out;
}
async function pools(url, ctx) {
  const [list, g] = await Promise.all([Promise.all(POOLS.map(id => byreal(id).then(summary).catch(() => null))), marketRows(url, ctx).catch(() => null)]);
  const by = new Map((g || []).map(p => [p.attributes?.address, p])), ok = list.filter(Boolean); if (!ok.length) throw new ApiError("Byreal didn't answer.", 502);
  for (const p of ok) p.market = market(by.get(p.id), p.a.mint);
  return { pools: ok };
}
const candles = j => (j?.data?.attributes?.ohlcv_list || []).map(c => [c[0] * 1000, ...c.slice(1).map(short)]).reverse();
async function poolHistory(id) {
  const [h, d] = await Promise.all(['hour', 'day'].map(k => gecko(`${id}/ohlcv/${k}?aggregate=1&limit=1000&currency=usd`)));
  return { base: d?.meta?.base?.address || null, hour: candles(h), day: candles(d) };
}
/* Backup when GeckoTerminal is busy for both the server and the visitor: Bitquery, 30 days. */
async function poolHistoryBackup(env, id) {
  const mint = (await byreal(id)).mintA.mintInfo.address; if (!MINT.test(mint)) throw new ApiError('Bad token address.', 502);
  const d = await bitquery(env, `{ Trading { Pairs(where: {Token: {Id: {is: "bid:solana:${mint}"}}, Market: {Address: {is: "${id}"}}, Price: {IsQuotedInUsd: true}, Interval: {Time: {Duration: {eq: 3600}}}, Block: {Time: {since_relative: {hours_ago: 720}}}}, orderBy: {descending: Interval_Time_Start}, limit: {count: 1000}) { Interval { Time { Start } } Volume { Usd } Price { Ohlc { Open High Low Close } } } } }`);
  const hour = (d?.Trading?.Pairs || []).map(x => { const p = x.Price?.Ohlc || {}; return [Date.parse(x.Interval?.Time?.Start), ...[p.Open, p.High, p.Low, p.Close, x.Volume?.Usd || 0].map(short)]; }).filter(c => c[0] && c[4] > 0).reverse(), day = [];
  for (const c of hour) { const t = Math.floor(c[0] / 864e5) * 864e5, l = day[day.length - 1]; if (l?.[0] === t) { l[2] = Math.max(l[2], c[2]); l[3] = Math.min(l[3], c[3]); l[4] = c[4]; l[5] += c[5]; } else day.push([t, ...c.slice(1)]); }
  return { base: mint, hour, day, days: 30 };
}
async function poolTrades(id) {
  const j = await gecko(id + '/trades');
  return { trades: (j?.data || []).slice(0, 300).map(({ attributes: t }) => ({ t: Date.parse(t.block_timestamp), tx: t.tx_hash, who: t.tx_from_address, from: t.from_token_address, sold: fin(t.from_token_amount), got: fin(t.to_token_amount), usd: fin(t.volume_in_usd) })) };
}

/* ---------- The Pools page: every pool on Byreal. GeckoTerminal has the whole list (20 a page) but no yields;
   those come from Byreal pool by pool, 12 at a time, because one request here may only make 50 of its own.
   The page names the pools, so yields still work while GeckoTerminal is limiting this server. */
const PART = 12;
async function byrealList() {
  const out = new Map();
  for (let page = 1; page <= 8; page++) {
    const j = await getJson(`${GECKO.replace('/pools/', '/dexes/byreal/pools')}?include=base_token,quote_token&page=${page}`, { headers: { Accept: 'application/json' } }); if (!Array.isArray(j?.data)) throw new ApiError('The pool list is busy.', 502);
    const tokens = new Map((j.included || []).map(t => [t.id, t.attributes]));
    const side = (p, k) => { const t = tokens.get(p.relationships?.[k + '_token']?.data?.id); return t && { symbol: clean(t.symbol, 16), name: clean(t.name, 48), mint: t.address, image: /^https:\/\/[^\s"'<>]+$/.test(t.image_url || '') ? t.image_url : '' }; };
    for (const p of j.data) {
      const x = p.attributes, a = side(p, 'base'), b = side(p, 'quote'); if (!a || !b || !MINT.test(x.address)) continue;
      out.set(x.address, { id: x.address, a, b, price: fin(x.base_token_price_usd), change: fin(x.price_change_percentage?.h24), tvl: fin(x.reserve_in_usd), volume: fin(x.volume_usd?.h24), traders: x.transactions?.h24?.unique_traders ?? null, created: Date.parse(x.pool_created_at) || null });
    }
    if (j.data.length < 20) break;
  }
  if (!out.size) throw new ApiError('The pool list is busy.', 502);
  return { pools: [...out.values()] };
}
async function byrealYields(ids) {
  const got = (await Promise.all(ids.map(id => byreal(id).then(summary).catch(() => null)))).filter(Boolean); if (!got.length) throw new ApiError("Byreal didn't answer.", 502);
  return { all: got.length === ids.length, yields: got.map(p => ({ id: p.id, prices: { [p.a.mint]: p.a.price, [p.b.mint]: p.b.price }, tvl: p.tvl, volume: p.volume24h, apr: p.apr24h, apr7d: p.apr7d })) };
}

/* ---------- Pinata: one image + its metadata file */
const text = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const link = v => { const s = text(v, 200); if (!s) return ''; try { const u = new URL(s); if (u.protocol === 'https:' || u.protocol === 'http:') return u.href; } catch {} throw new ApiError('Links must start with https://', 400); };
function imageType(b) {
  const s = String.fromCharCode(...b.slice(0, 12));
  if (s.startsWith('\x89PNG')) return 'png'; if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg'; if (s.startsWith('GIF8')) return 'gif';
  return s.startsWith('RIFF') && s.slice(8) === 'WEBP' ? 'webp' : null;   // no SVG: it can carry scripts
}
async function image(file) {
  if (!file || typeof file === 'string') throw new ApiError('Choose an image.', 400);
  if (file.size > MAX_IMAGE) throw new ApiError('The image must be under 4 MB.', 413);
  const buf = await file.arrayBuffer(), type = imageType(new Uint8Array(buf)); if (!type) throw new ApiError('Use a PNG, JPG, GIF or WebP image.', 415);
  return { blob: new Blob([buf], { type: 'image/' + type }), name: 'image.' + type };
}
async function pinata(env, path, init) {
  let r; try { r = await fetch(PINATA + path, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${env.PINATA_JWT}` }, signal: AbortSignal.timeout(45000) }); } catch { throw new ApiError("The image host didn't answer.", 502); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.IpfsHash) throw new ApiError(r.status === 401 || r.status === 403 ? 'The image host refused the key.' : 'The image upload failed. Try again.', 502);
  return j.IpfsHash;
}
async function pin(request, env) {
  if (!env.PINATA_JWT) throw new ApiError('Image uploads are not set up on the server yet.', 503);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_IMAGE + 65536) throw new ApiError('The image must be under 4 MB.', 413);
  const f = await request.formData().catch(() => { throw new ApiError('Unreadable upload.', 400); });
  const name = text(f.get('name'), 64), symbol = text(f.get('symbol'), 24); if (!name || !symbol) throw new ApiError('Add a name and symbol first.', 400);
  const meta = { name, symbol, description: text(f.get('description'), 1000) };
  for (const k of ['twitter', 'telegram', 'website']) { const v = link(f.get(k)); if (v) meta[k] = v; }
  const img = await image(f.get('image')), fd = new FormData();
  fd.append('file', img.blob, img.name); fd.append('pinataMetadata', JSON.stringify({ name: 'cain-' + symbol + '-image' }));
  meta.image = 'https://ipfs.io/ipfs/' + await pinata(env, '/pinning/pinFileToIPFS', { method: 'POST', body: fd });
  if (text(f.get('pump'), 1)) Object.assign(meta, { showName: true, createdOn: 'https://pump.fun' });
  const uri = 'https://ipfs.io/ipfs/' + await pinata(env, '/pinning/pinJSONToIPFS', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinataContent: meta, pinataMetadata: { name: 'cain-' + symbol + '.json' } }) });
  return json({ image: meta.image, uri });
}

/* ---------- Four.meme: its API refuses browsers on other sites. The visitor signs in with
 * their own wallet; their session token passes through and is never stored. */
async function four(step, request) {
  const token = text(request.headers.get('X-Four-Session'), 400), head = { Accept: 'application/json' }; let path, body;
  if ((step === 'upload' || step === 'create') && !token) throw new ApiError('Sign in to Four.meme first.', 401);
  if (token) head['meme-web-access'] = token;
  if (step === 'upload') {
    const img = await image((await request.formData()).get('file')); body = new FormData(); body.append('file', img.blob, img.name); path = '/private/token/upload';
  } else {
    const b = await request.json().catch(() => null); if (!b) throw new ApiError('Unreadable request.', 400);
    head['Content-Type'] = 'application/json';
    const address = text(b.address, 42); if (step !== 'create' && !/^0x[0-9a-fA-F]{40}$/.test(address)) throw new ApiError('Bad address.', 400);
    if (step === 'nonce') { path = '/private/user/nonce/generate'; body = { accountAddress: address, verifyType: 'LOGIN', networkCode: 'BSC' }; }
    if (step === 'login') { path = '/private/user/login/dex'; body = { region: 'WEB', langType: 'EN', loginIp: '', inviteCode: '', verifyInfo: { address, networkCode: 'BSC', signature: text(b.signature, 1000), verifyType: 'LOGIN' }, walletName: 'MetaMask' }; }
    if (step === 'create') {
      const cfg = await (await fetch(FOUR + '/public/config', { signal: AbortSignal.timeout(20000) })).json().catch(() => null), raised = cfg?.data?.find(x => x.symbol === 'BNB' && x.status === 'PUBLISH');
      if (!raised) throw new ApiError('Four.meme is not accepting BNB launches right now.', 502);
      const img = text(b.imgUrl, 400); if (!/^https:\/\/static\.four\.meme\//.test(img) && !/^https:\/\/[a-z0-9.-]*four\.meme\//.test(img)) throw new ApiError('Upload the image to Four.meme first.', 400);
      if (!/^\d+(\.\d+)?$/.test(text(b.buy, 30) || '0')) throw new ApiError('Bad first buy.', 400);
      path = '/private/token/create';
      body = { name: text(b.name, 64), shortName: text(b.symbol, 24), desc: text(b.description, 1000) || text(b.name, 64), totalSupply: Number(raised.totalAmount) || 1e9, raisedAmount: Number(raised.totalBAmount) || 24, saleRate: Number(raised.saleRate) || 0.8, reserveRate: 0, imgUrl: img,
        raisedToken: raised, launchTime: Date.now(), funGroup: false, label: 'Meme', lpTradingFee: 0.0025, preSale: text(b.buy, 30) || '0', clickFun: false, symbol: 'BNB', dexType: 'PANCAKE_SWAP', rushMode: false, onlyMPC: false, feePlan: false };
      for (const [k, v] of [['webUrl', link(b.website)], ['twitterUrl', link(b.twitter)], ['telegramUrl', link(b.telegram)]]) if (v) body[k] = v;
    }
    body = JSON.stringify(body);
  }
  let r; try { r = await fetch(FOUR + path, { method: 'POST', headers: head, body, signal: AbortSignal.timeout(30000) }); } catch { throw new ApiError("Four.meme didn't answer.", 502); }
  const j = await r.json().catch(() => null);
  if (!j || String(j.code) !== '0') throw new ApiError('Four.meme refused it: ' + text(j?.msg, 160), 502);
  return json({ data: step === 'create' ? { createArg: j.data?.createArg, signature: j.data?.signature } : j.data });
}

/* ---------- Token Launches on Cain. Only coins launched from this site get in, and what is shown (name,
   symbol, creator, time) is read from the chain, never taken from the browser. Proof that Cain's page made it:
     Solana: the new coin's own key signs the report. That key only ever exists in the tab that launched it.
     EVM: the page registers a hash of the launch call before sending it. The call can't be known in advance
          by anyone else (it holds a random salt or a fresh upload), and it has to land after it was registered. */
const PUMP_CREATE = [214, 144, 76, 236, 95, 139, 49, 180], LAB = 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', LAB_CREATE = [[67, 153, 175, 39, 218, 16, 38, 32], [37, 190, 126, 222, 44, 154, 171, 17]], BONK = 'FfYek5vEz23cMkWsdJwG2oa6EphsvXSHrGpdALN4g6W1';
const CLANKER = '0xca111dcdd2ce924c3378d6514fdcbc46217bca16';
const EVM = {   // node, and the launch contracts js/src/launch-kit.src.js sends to
  bsc: { rpc: 'https://bsc-rpc.publicnode.com', to: { [CLANKER]: 'clanker', '0x5c952063c7fc8610ffdb798152d69f0b9550762b': 'four', '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0': 'flap', '0x52609d5dc0f34b4d077dc6f568b17beb0878ab67': 'genius', '0x070e71483e07b219b0509193a885e514fe4aa33e': 'genius' } },
  base: { rpc: 'https://base-rpc.publicnode.com', to: { '0x572e88d3cd7f23e4241eb6cedd96667271bf09a0': 'clanker', '0x0000bc1c4fd15dd79029af8f5d77d68ae4490000': 'flap' } },
  robinhood: { rpc: 'https://rpc.mainnet.chain.robinhood.com', to: { [CLANKER]: 'clanker', '0x26605f322f7ff986f381bb9a6e3f5dab0beaeb09': 'flap', '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e': 'pons', '0xe33e9e479df8802cb0866d5d05258bec4cf62948': 'pons', '0xe8cc4431adf8b5a847c113ef0c6af9043219cb37': 'bags' } },
  elysium: { rpc: 'https://rpc.elysium.kinetiq.xyz', to: { [CLANKER]: 'clanker', '0x38d3ef3a06d18fa3286fb5deafe611be725fcd15': 'montra' } },
  arc: { rpc: 'https://arc-rpc.publicnode.com', to: { [CLANKER]: 'clanker', '0xb021be536808f551b31789422fd28a6c9c6e97da': 'argus' } },
};
const HASH = /^[0-9a-f]{64}$/, SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/, LAUNCH_IMG = [/^https:\/\/ipfs\.io\/ipfs\/[A-Za-z0-9]{40,80}$/, /^https:\/\/([a-z0-9-]+\.)*four\.meme\/[\w./%-]{1,300}$/];
const launchImage = v => { const s = text(v, 400); return LAUNCH_IMG.some(r => r.test(s)) ? s : ''; };
const clean = (v, max) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim()].slice(0, max).join('');
const notYet = () => new ApiError("The launch isn't confirmed yet.", 425, 5), refuse = why => new ApiError(why, 422);
const hexBytes = h => Uint8Array.from(h.slice(2).match(/../g) || [], x => parseInt(x, 16));

let tables;
function db(env) {
  if (!env.DB) throw new ApiError('The launch list is not set up on the server yet.', 503);
  return tables ||= env.DB.batch([
    'CREATE TABLE IF NOT EXISTS launches (chain TEXT NOT NULL, token TEXT NOT NULL, pad TEXT NOT NULL, name TEXT NOT NULL, symbol TEXT NOT NULL, image TEXT NOT NULL, creator TEXT NOT NULL, tx TEXT NOT NULL, t INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chain, token))',
    'CREATE INDEX IF NOT EXISTS launches_new ON launches (t DESC) WHERE hidden = 0',
    'CREATE TABLE IF NOT EXISTS plans (hash TEXT PRIMARY KEY, size INTEGER NOT NULL, image TEXT NOT NULL, at INTEGER NOT NULL)',
  ].map(q => env.DB.prepare(q))).then(() => env.DB, err => { tables = null; throw err; });
}

/* First node that has an answer; null when they answer but don't know it (yet). */
async function node(urls, method, params) {
  let up = false;
  for (const u of urls) {
    try { const j = await getJson(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, 8000); if (j.error) continue; up = true; if (j.result != null) return j.result; } catch {}
  }
  if (!up) throw new ApiError("The blockchain node didn't answer.", 502, 15); return null;
}

function unbase58(s) {
  let n = 0n; for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw refuse('Bad base58.'); n = n * 58n + BigInt(i); }
  const out = []; while (n) { out.unshift(Number(n & 255n)); n >>= 8n; } for (const c of s) { if (c !== '1') break; out.unshift(0); } return Uint8Array.from(out);
}
/* The coin a Solana transaction creates: {mint, pad, name, symbol}, or null. */
function solanaCreate(tx) {
  const m = tx.transaction.message, keys = [...m.accountKeys, ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])];
  for (const ix of m.instructions) {
    const prog = keys[ix.programIdIndex], acc = ix.accounts.map(i => keys[i]); if (prog !== PUMP[0] && prog !== LAB) continue;
    const d = unbase58(ix.data), is = x => x.every((b, i) => d[i] === b), lab = prog === LAB; if (lab ? !LAB_CREATE.some(is) : !is(PUMP_CREATE)) continue;
    let o = lab ? 9 : 8; const str = () => { const n = new DataView(d.buffer).getUint32(o, true), s = new TextDecoder().decode(d.subarray(o + 4, o + 4 + n)); o += 4 + n; return s; };
    const mint = acc[lab ? 6 : 0]; if (m.accountKeys.indexOf(mint) >= m.header.numRequiredSignatures || !m.accountKeys.includes(mint)) return null;
    return { mint, pad: !lab ? 'pump' : acc[3] === BONK ? 'bonk' : 'stonk', name: str(), symbol: str() };
  }
  return null;
}
async function solanaLaunch(b) {
  const token = text(b.token, 44), id = text(b.tx, 90), image = launchImage(b.image), sig = text(b.sig, 90); if (!MINT.test(token) || !SIG.test(id) || !SIG.test(sig)) throw new ApiError('Bad launch report.', 400);
  const raw = unbase58(token), proof = unbase58(sig); if (raw.length !== 32 || proof.length !== 64) throw new ApiError('Bad launch report.', 400);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']).catch(() => { throw new ApiError('Bad launch report.', 400); });
  if (!await crypto.subtle.verify({ name: 'Ed25519' }, key, proof, new TextEncoder().encode(`cain.finance launch\n${token}\n${id}\n${image}`))) throw refuse("This launch wasn't made on Cain.");
  const tx = await node(SOLANA, 'getTransaction', [id, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]); if (!tx?.blockTime) throw notYet();
  if (tx.meta?.err) throw refuse('The launch failed on-chain.');
  const c = solanaCreate(tx); if (c?.mint !== token) throw refuse("That transaction doesn't launch this coin.");
  return { chain: 'solana', token, pad: c.pad, name: c.name, symbol: c.symbol, image, creator: tx.transaction.message.accountKeys[0], tx: id, t: tx.blockTime * 1000 };
}

const abiText = h => { try { const d = hexBytes(h), n = new DataView(d.buffer), o = n.getUint32(28), l = n.getUint32(o + 28); return new TextDecoder().decode(d.subarray(o + 32, o + 32 + l)); } catch { return ''; } };
async function evmLaunch(b, store) {
  const net = EVM[b.chain], id = text(b.tx, 66).toLowerCase(), hash = text(b.hash, 64); if (!/^0x[0-9a-f]{64}$/.test(id) || !HASH.test(hash)) throw new ApiError('Bad launch report.', 400);
  const plan = await store.prepare('SELECT size, image, at FROM plans WHERE hash = ?').bind(hash).first(); if (!plan) throw refuse("This launch wasn't made on Cain.");
  const [tx, rc] = await Promise.all([node([net.rpc], 'eth_getTransactionByHash', [id]), node([net.rpc], 'eth_getTransactionReceipt', [id])]); if (!tx || !rc?.blockNumber) throw notYet();
  const pad = net.to[String(tx.to).toLowerCase()]; if (!pad) throw refuse("That transaction isn't a launch.");
  const call = hexBytes(tx.input).slice(0, plan.size);   // some wallets add their own tag after the call
  if ([...new Uint8Array(await crypto.subtle.digest('SHA-256', call))].map(x => x.toString(16).padStart(2, '0')).join('') !== hash) throw refuse("This launch wasn't made on Cain.");
  if (rc.status !== '0x1') throw refuse('The launch failed on-chain.');
  // same rule as tokenFrom() in the launch kit: the first contract that minted supply and isn't a position NFT
  const log = rc.logs.find(l => l.topics[0] === '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef' && l.topics.length === 3 && /^0x0{64}$/.test(l.topics[1]) && l.data !== '0x' && BigInt(l.data) >= 10n ** 20n); if (!log) throw refuse("That transaction doesn't launch a coin.");
  const token = log.address.toLowerCase(), read = data => node([net.rpc], 'eth_call', [{ to: token, data }, 'latest']);
  const [block, name, symbol] = await Promise.all([node([net.rpc], 'eth_getBlockByNumber', [rc.blockNumber, false]), read('0x06fdde03'), read('0x95d89b41')]); if (!block) throw notYet();
  const t = Number(block.timestamp) * 1000; if (t + 999 < plan.at) throw refuse("This launch wasn't made on Cain.");
  return { chain: b.chain, token, pad, name: abiText(name), symbol: abiText(symbol), image: plan.image, creator: tx.from.toLowerCase(), tx: id, t };
}
async function planLaunch(request, env) {
  const b = await request.json().catch(() => null), hash = text(b?.hash, 64), size = Number(b?.size); if (!HASH.test(hash) || !Number.isInteger(size) || size < 4 || size > 200000) throw new ApiError('Bad launch report.', 400);
  const store = await db(env), now = Date.now();
  await store.batch([store.prepare('DELETE FROM plans WHERE at < ?').bind(now - 2 * 864e5), store.prepare('INSERT OR IGNORE INTO plans (hash, size, image, at) VALUES (?, ?, ?, ?)').bind(hash, size, launchImage(b.image), now)]);
  return json({ ok: true });
}
async function addLaunch(request, env, url) {
  const b = await request.json().catch(() => null); if (!b || (b.chain !== 'solana' && !Object.hasOwn(EVM, b.chain))) throw new ApiError('Bad launch report.', 400);
  const store = await db(env), x = b.chain === 'solana' ? await solanaLaunch(b) : await evmLaunch(b, store);
  const symbol = clean(x.symbol, 24), name = clean(x.name, 64) || symbol; if (!name) throw refuse('The coin has no name.');
  await store.prepare('INSERT OR IGNORE INTO launches (chain, token, pad, name, symbol, image, creator, tx, t) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(x.chain, x.token, x.pad, name, symbol, x.image, x.creator, x.tx, x.t).run();
  await caches.default.delete(new Request(`${url.origin}/__api-cache/cain-launches`));
  return json({ ok: true });
}
async function cainLaunches(env) {
  return { launches: (await (await db(env)).prepare('SELECT chain, token, pad, name, symbol, image, creator, tx, t FROM launches WHERE hidden = 0 ORDER BY t DESC LIMIT 30').all()).results };
}

/* ---------- Relay: cross-chain prices for the Swap page. Only these fields, on these chains, are passed on. */
const RELAY_EVM = new Set([1, 56, 8453]), RELAY_SOLANA = 792703809;
async function relayQuote(request, env) {
  if (!env.RELAY_API_KEY) throw new ApiError('Cross-chain quotes are not set up on the server yet.', 503);
  const text = await request.text(); let b = null; if (text.length < 2000) try { b = JSON.parse(text); } catch {}
  const chain = id => id === RELAY_SOLANA ? MINT : RELAY_EVM.has(id) ? /^0x[0-9a-fA-F]{40}$/ : null, from = chain(b?.originChainId), to = chain(b?.destinationChainId);
  const is = (re, v) => typeof v === 'string' && re.test(v);
  if (!from || !to || !is(from, b.user) || !is(from, b.refundTo) || !is(from, b.originCurrency) || !is(to, b.recipient) || !is(to, b.destinationCurrency)
    || !is(/^[1-9]\d{0,39}$/, b.amount) || !is(/^\d{1,4}$/, b.slippageTolerance)) throw new ApiError('Bad swap details.', 400);
  const body = { user: b.user, recipient: b.recipient, refundTo: b.refundTo, originChainId: b.originChainId, destinationChainId: b.destinationChainId, originCurrency: b.originCurrency, destinationCurrency: b.destinationCurrency, amount: b.amount, tradeType: 'EXACT_INPUT', slippageTolerance: b.slippageTolerance };
  let r, j; try { r = await fetch('https://api.relay.link/quote/v3', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': env.RELAY_API_KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) }); j = await r.json(); } catch { throw new ApiError("Relay didn't answer. Try again.", 502); }
  if (r.ok) return json(j);
  if (r.status === 400) return json({ message: String(j?.message || 'No route').slice(0, 200), errorCode: String(j?.errorCode || '').slice(0, 60) }, 400);
  console.error('relay', r.status, j?.errorCode); throw new ApiError('Relay is not available right now.', r.status === 429 ? 429 : 502, r.status === 429 ? 60 : undefined);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const path = url.pathname.slice(5).replace(/\/+$/, ''), q = url.searchParams, ip = request.headers.get('CF-Connecting-IP') || 'local';
    try {
      if (!sameSite(request, url)) throw new ApiError('Not allowed.', 403);
      if (request.method === 'GET') {
        await limit(env, 'api', ip, 60);
        if (path === 'health') return json({ market: !!env.BITQUERY_TOKEN, pin: !!env.PINATA_JWT, relay: !!env.RELAY_API_KEY });
        if (path === 'launches') return await cached(url, 'cain-launches', 15, () => cainLaunches(env), ctx, 86400);
        if (path === 'market/launches') return await cached(url, 'launches', 60, () => launches(env), ctx);
        if (path === 'market/pump') { const mint = q.get('mint') || ''; if (!MINT.test(mint)) throw new ApiError('Bad token address.', 400); return await cached(url, 'pump-' + mint, 60, () => pumpHistory(env, mint), ctx); }
        if (path === 'pools') return await cached(url, 'pools', d => d.pools.length === POOLS.length && d.pools.every(p => p.market) ? 300 : 45, () => pools(url, ctx), ctx, 7200);
        if (path === 'byreal') return await cached(url, 'byreal-list', 300, byrealList, ctx, 86400);
        if (path === 'byreal/yields') { const ids = [...new Set((q.get('ids') || '').split(','))].sort(); if (ids.length > PART || !ids.every(x => MINT.test(x))) throw new ApiError('Bad pool address.', 400); return await cached(url, 'byreal-yields-' + ids.join('-'), d => d.all ? 600 : 60, () => byrealYields(ids), ctx, 86400); }
        if (path === 'pool' || path === 'pool/history' || path === 'pool/trades') {
          const id = q.get('id') || ''; if (!MINT.test(id)) throw new ApiError('Bad pool address.', 400);
          if (path === 'pool') return await cached(url, 'pool-' + id, d => d.market && d.holds ? 120 : 30, () => pool(id, url, ctx), ctx, 1800);
          if (path === 'pool/history' && q.get('backup')) return await cached(url, 'poolb-' + id, 900, () => poolHistoryBackup(env, id), ctx);
          return path === 'pool/history' ? await cached(url, 'poolh-' + id, 600, () => poolHistory(id), ctx, 7200) : await cached(url, 'poolt-' + id, 60, () => poolTrades(id), ctx);
        }
        const net = q.get('net') || 'elysium', hours = q.get('hours') || '24';
        if (path === 'market/trending' || path === 'market/trades') { if (!NETS.has(net) || !HOURS.has(hours)) throw new ApiError('Bad chain or time range.', 400); }
        if (path === 'market/trending') return await cached(url, `top-${net}-${hours}`, 300, () => trending(env, net, hours), ctx);
        if (path === 'market/trades') {
          const token = String(q.get('token') || '').toLowerCase(), n = Math.min(500, Math.max(50, Math.ceil((Number(q.get('count')) || 250) / 50) * 50));
          if (!ADDR.test(token)) throw new ApiError('Bad token address.', 400);
          return await cached(url, `tr-${net}-${token}-${hours}-${n}`, 300, () => trades(env, net, token, hours, n), ctx);
        }
      }
      if (request.method === 'POST') {
        if (path === 'pin') { await limit(env, 'pin', ip, 10); return await pin(request, env); }
        if (path === 'launches' || path === 'launches/plan') { await limit(env, 'launch', ip, 60); return path === 'launches' ? await addLaunch(request, env, url) : await planLaunch(request, env); }
        if (path === 'relay/quote') { await limit(env, 'relay', ip, 30); return await relayQuote(request, env); }
        const m = /^four\/(nonce|login|upload|create)$/.exec(path); if (m) { await limit(env, 'api', ip, 60); return await four(m[1], request); }
      }
      throw new ApiError('Not found.', 404);
    } catch (err) {
      const known = err instanceof ApiError; if (!known) console.error('api', path, err?.message);
      return json({ error: known ? err.message : 'Something went wrong on the server.' }, known ? err.status : 500, known && err.retry ? { 'Retry-After': String(err.retry) } : {});
    }
  },
};
