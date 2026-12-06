// Cain Finance - Bitquery Proxy (Cloudflare Worker)
// Read-only proxy for the Elysium "Trending traders" scanner on the Airdrop page.
// The Bitquery token lives here as a secret, never in the website's files.
// Callers can't send their own GraphQL: only the two fixed queries below.
//
// Deploy (its own config, so the website's assets are not uploaded with it):
//   1. wrangler deploy -c wrangler.bitquery.jsonc
//   2. wrangler secret put BITQUERY_TOKEN -c wrangler.bitquery.jsonc
// When Bitquery starts refusing the token (they can expire), make a new one and
// repeat step 2.
//
// Routes (GET only):
//   GET /elysium/trending?hours=24                     -> {tokens:[{address,symbol,name,volumeUsd,pairs}]}
//   GET /elysium/trades?token=0x..&hours=24&count=250  -> {trades:[[trader, unixMs, usd, txHash]]}
//
// Answers are cached in memory for 5 minutes and shared by every visitor, because
// the Bitquery plan allows about 10 requests a minute in total.

const UPSTREAM = 'https://streaming.bitquery.io/graphql';

const ALLOWED_ORIGINS = [
  'https://cain.finance',
  'https://www.cain.finance',
  'http://localhost:8788',
  'http://localhost:3000',
  'http://127.0.0.1:5501',
  'http://localhost:5501',
];

const HOURS = new Set(['1', '6', '24', '72', '168']);
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const STABLES = /^(USDC|USDT|USDT0|USDE|DAI|USD|USDS|USDX)$/i;

// Per-IP limit, and a limit on what this Worker sends to Bitquery (both reset on recycle).
const RATE = new Map();
const RATE_LIMIT = 60;
const RATE_WINDOW = 60_000;
const UP_LIMIT = 8;
const UP_WINDOW = 60_000;
let upTimes = [];

const CACHE = new Map();      // key -> {at, body}
const CACHE_TTL_MS = 300_000;
const CACHE_MAX = 200;
const INFLIGHT = new Map();   // key -> promise, so two visitors asking at once cost one request

class ProxyError extends Error {
  constructor(message, status, retryAfter) { super(message); this.status = status; this.retryAfter = retryAfter; }
}

function rateLimited(ip) {
  const now = Date.now();
  const rec = RATE.get(ip);
  if (!rec || now - rec.start > RATE_WINDOW) {
    if (RATE.size > 10_000) RATE.clear();
    RATE.set(ip, { count: 1, start: now });
    return false;
  }
  rec.count++;
  return rec.count > RATE_LIMIT;
}

function json(data, status, origin, extra = {}) {
  return new Response(typeof data === 'string' ? data : JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Expose-Headers': 'Retry-After, X-Proxy-Cache',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
      ...extra,
    },
  });
}

async function bitquery(query, env) {
  if (!env.BITQUERY_TOKEN) throw new ProxyError('BITQUERY_TOKEN is not set on the scanner server.', 503);
  const now = Date.now();
  upTimes = upTimes.filter(t => now - t < UP_WINDOW);
  if (upTimes.length >= UP_LIMIT) throw new ProxyError('Waiting for the Bitquery rate limit.', 429, Math.ceil((UP_WINDOW - (now - upTimes[0])) / 1000) + 1);
  upTimes.push(now);

  let r;
  try {
    r = await fetch(UPSTREAM, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${env.BITQUERY_TOKEN}` },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ProxyError("Bitquery didn't answer.", 502);
  }
  if (r.status === 429) throw new ProxyError('Waiting for the Bitquery rate limit.', 429, Math.max(1, Number(r.headers.get('Retry-After')) || 60));
  if (r.status === 401 || r.status === 403) throw new ProxyError('Bitquery refused the API token (expired or revoked).', 502);
  if (r.status === 402) throw new ProxyError("The Bitquery plan's quota is used up.", 502);
  if (!r.ok) throw new ProxyError(`Bitquery answered HTTP ${r.status}.`, 502);
  const j = await r.json().catch(() => null);
  if (!j || (j.errors && j.errors.length)) throw new ProxyError('Bitquery error: ' + String(j?.errors?.[0]?.message || 'unreadable answer').slice(0, 200), 502);
  return j.data;
}

async function trending(hours, env) {
  const d = await bitquery(`{ Trading { Pairs(where: {Market: {NetworkBid: {is: "bid:elysium"}}, Interval: {Time: {Duration: {eq: 3600}}}, Block: {Time: {since_relative: {hours_ago: ${hours}}}}}, orderBy: {descendingByField: "volumeUsd"}, limit: {count: 200}) { Token { Name Symbol Id } volumeUsd: sum(of: Volume_Usd) } } }`, env);
  const by = new Map();
  for (const p of d?.Trading?.Pairs || []) {
    const address = String(p.Token?.Id || '').split(':').pop().toLowerCase();
    const symbol = String(p.Token?.Symbol || p.Token?.Name || '').trim();
    if (!ADDR_RE.test(address) || STABLES.test(symbol)) continue;
    const t = by.get(address) || { address, symbol: symbol.slice(0, 24), name: String(p.Token?.Name || symbol).slice(0, 60), volumeUsd: 0, pairs: 0 };
    t.volumeUsd += Number(p.volumeUsd) || 0;
    t.pairs++;
    by.set(address, t);
  }
  return { tokens: [...by.values()].sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, 50) };
}

async function trades(token, hours, count, env) {
  const d = await bitquery(`{ Trading { Trades(where: {Pair: {Market: {NetworkBid: {is: "bid:elysium"}}, Token: {Id: {is: "bid:elysium:${token}"}}}, Block: {Time: {since_relative: {hours_ago: ${hours}}}}}, orderBy: {descending: Block_Time}, limit: {count: ${count}}) { Block { Time } TransactionHeader { Hash } Trader { Address } AmountsInUsd { Base } } } }`, env);
  const out = [];
  for (const t of d?.Trading?.Trades || []) {
    const a = String(t.Trader?.Address || '').toLowerCase(), at = Date.parse(t.Block?.Time);
    if (ADDR_RE.test(a) && at) out.push([a, at, Number(t.AmountsInUsd?.Base) || 0, String(t.TransactionHeader?.Hash || '')]);
  }
  return { trades: out };
}

async function cached(key, make, origin) {
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return json(hit.body, 200, origin, { 'X-Proxy-Cache': 'HIT' });
  let p = INFLIGHT.get(key);
  if (!p) {
    p = make().then(d => {
      const body = JSON.stringify(d);
      if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value);
      CACHE.delete(key);
      CACHE.set(key, { at: Date.now(), body });
      return body;
    }).finally(() => INFLIGHT.delete(key));
    INFLIGHT.set(key, p);
  }
  return json(await p, 200, origin, { 'X-Proxy-Cache': 'MISS' });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return json('', 200, origin);
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, origin, { 'Allow': 'GET, OPTIONS' });
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: 'Origin not allowed' }, 403, origin);
    if (rateLimited(request.headers.get('CF-Connecting-IP') || 'unknown')) return json({ error: 'Too many requests.' }, 429, origin, { 'Retry-After': '30' });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const hours = url.searchParams.get('hours') || '24';
    try {
      if (path !== '/elysium/trending' && path !== '/elysium/trades') return json({ error: 'Not found' }, 404, origin);
      if (!HOURS.has(hours)) return json({ error: 'Invalid hours' }, 400, origin);
      if (path === '/elysium/trending') return await cached(`top:${hours}`, () => trending(hours, env), origin);

      const token = String(url.searchParams.get('token') || '').toLowerCase();
      const count = Number(url.searchParams.get('count') || 250);
      if (!ADDR_RE.test(token)) return json({ error: 'Invalid token' }, 400, origin);
      if (!Number.isInteger(count) || count < 1 || count > 500) return json({ error: 'Invalid count' }, 400, origin);
      const n = Math.ceil(count / 50) * 50;   // fewer distinct sizes, more cache hits
      return await cached(`tr:${token}:${hours}:${n}`, () => trades(token, hours, n, env), origin);
    } catch (err) {
      const known = err instanceof ProxyError;
      return json({ error: known ? err.message : 'Proxy error' }, known ? err.status : 502, origin, known && err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {});
    }
  },
};
