// Cain Finance - pump.fun Callout Proxy (Cloudflare Worker)
// Read-only GET proxy for pump.fun callout feeds, so PumpFunQuant.html can read
// them when pump.fun blocks cross-origin requests from the browser.
// Never proxies arbitrary URLs: only the routes below, with whitelisted params.
//
// Deploy:
//   1. wrangler deploy calloutproxyworker.js --name cain-callout-proxy
//      (or give it its own wrangler config: main = "calloutproxyworker.js")
//   2. In PumpFunQuant, open Settings and set "Callout proxy URL" to the
//      worker URL, e.g. https://cain-callout-proxy.<account>.workers.dev
//
// Routes (GET only):
//   GET /home-feed/new?pageToken=..&chain=..   -> frontend-api-v3.pump.fun/home-feed/new
//   GET /coins?offset&limit&sort&order&includeNsfw, GET /coins/currently-live?offset&limit&includeNsfw -> same paths (Airdrop scanner)
//   GET /callout/:id                           -> frontend-api-v3.pump.fun/callout/:id
//   GET /callout/list/:id?limit=..&sortBy=..&sortOrder=..
//                                              -> frontend-api-v3.pump.fun/callout/list/:id
//
// Upstream status and body are returned as-is (429 keeps its Retry-After header).
// Successful responses are cached in memory for ~3s per upstream URL.

const UPSTREAM = 'https://frontend-api-v3.pump.fun';

const ALLOWED_ORIGINS = [
  'https://cain.finance',
  'https://www.cain.finance',
  'http://localhost:8788',
  'http://localhost:3000',
  'http://127.0.0.1:5501',
  'http://localhost:5501',
];

// Input validation (anything else gets a 400).
const PAGE_TOKEN_RE = /^[0-9]{10,20}:[0-9a-f-]{36}$/;
const CHAIN_RE      = /^[a-z]{2,20}$/;
const ID_RE         = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const LIMIT_RE      = /^[0-9]{1,3}$/;
const SORT_BY       = new Set(['TIMESTAMP', 'createdAt', 'created_at', 'timestamp', 'likes', 'score', 'marketCap', 'market_cap']);
const SORT_ORDER    = new Set(['asc', 'desc', 'ASC', 'DESC']);

const UPSTREAM_HEADERS = {
  'Accept': 'application/json',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Origin': 'https://pump.fun',
  'Referer': 'https://pump.fun/',
};

// Simple in-memory per-IP rate limit (resets on Worker recycle).
const RATE        = new Map();
const RATE_LIMIT  = 60;
const RATE_WINDOW = 10_000;

// In-memory response cache (per-isolate), keyed by full upstream URL.
const CACHE        = new Map();
const CACHE_TTL_MS = 3_000;
const CACHE_MAX    = 500;

// ─── Helpers ───────────────────────────────────────────────────────────────
function rateLimited(ip) {
  const now = Date.now();
  const rec = RATE.get(ip);
  if (!rec || now - rec.windowStart > RATE_WINDOW) {
    if (RATE.size > 10_000) RATE.clear();
    RATE.set(ip, { count: 1, windowStart: now });
    return false;
  }
  rec.count++;
  return rec.count > RATE_LIMIT;
}

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'Retry-After, X-Proxy-Cache',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(data, status, origin, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin), ...extra },
  });
}

function passthrough(rec, origin, cacheState) {
  const headers = {
    'Content-Type': rec.contentType || 'application/json',
    'Cache-Control': 'no-store',
    'X-Proxy-Cache': cacheState,
    ...corsHeaders(origin),
  };
  if (rec.retryAfter) headers['Retry-After'] = rec.retryAfter;
  return new Response(rec.body, { status: rec.status, headers });
}

function cached(key) {
  const rec = CACHE.get(key);
  if (rec && Date.now() - rec.at < CACHE_TTL_MS) return rec;
  if (rec) CACHE.delete(key);
  return null;
}

function store(key, rec) {
  if (CACHE.size >= CACHE_MAX) {
    const now = Date.now();
    for (const [k, v] of CACHE) if (now - v.at >= CACHE_TTL_MS) CACHE.delete(k);
    if (CACHE.size >= CACHE_MAX) CACHE.clear();
  }
  CACHE.set(key, rec);
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return ''; }
}

async function proxy(upstreamUrl, origin) {
  const hit = cached(upstreamUrl);
  if (hit) return passthrough(hit, origin, 'HIT');

  let r;
  try {
    r = await fetch(upstreamUrl, { method: 'GET', headers: UPSTREAM_HEADERS });
  } catch (err) {
    return json({ error: 'Upstream fetch failed', detail: String(err) }, 502, origin);
  }
  const rec = {
    at: Date.now(),
    status: r.status,
    body: await r.text(),
    contentType: r.headers.get('Content-Type'),
    retryAfter: r.headers.get('Retry-After'),
  };
  if (r.ok) store(upstreamUrl, rec);
  return passthrough(rec, origin, 'MISS');
}

// ─── Worker ────────────────────────────────────────────────────────────────
export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== 'GET') {
      return json({ error: 'Method not allowed' }, 405, origin, { 'Allow': 'GET, OPTIONS' });
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (rateLimited(ip)) {
      return json({ error: 'Rate limit exceeded. Slow down.' }, 429, origin, { 'Retry-After': '10' });
    }

    try {
      const path = url.pathname.replace(/\/+$/, '');
      const q = url.searchParams;

      // ─── GET /home-feed/new ──────────────────────────────────────
      if (path === '/home-feed/new') {
        const out = new URLSearchParams();
        const pageToken = q.get('pageToken');
        if (pageToken !== null && pageToken !== '') {
          if (!PAGE_TOKEN_RE.test(pageToken)) return json({ error: 'Invalid pageToken' }, 400, origin);
          out.set('pageToken', pageToken);
        }
        const chain = q.get('chain');
        if (chain !== null && chain !== '') {
          if (!CHAIN_RE.test(chain)) return json({ error: 'Invalid chain' }, 400, origin);
          out.set('chain', chain);
        }
        const qs = out.toString(); // URLSearchParams URL-encodes values
        return proxy(`${UPSTREAM}/home-feed/new${qs ? `?${qs}` : ''}`, origin);
      }

      // ─── GET /coins and /coins/currently-live (Airdrop scanner) ──
      if (path === '/coins' || path === '/coins/currently-live') {
        const out = new URLSearchParams();
        for (const k of ['offset', 'limit']) {
          const v = q.get(k);
          if (v !== null && v !== '') { if (!/^[0-9]{1,4}$/.test(v)) return json({ error: 'Invalid ' + k }, 400, origin); out.set(k, v); }
        }
        const sort = q.get('sort');
        if (sort !== null && sort !== '') { if (!/^[a-z_]{2,40}$/.test(sort)) return json({ error: 'Invalid sort' }, 400, origin); out.set('sort', sort); }
        const order = q.get('order');
        if (order !== null && order !== '') { if (!SORT_ORDER.has(order)) return json({ error: 'Invalid order' }, 400, origin); out.set('order', order); }
        const nsfw = q.get('includeNsfw');
        if (nsfw !== null && nsfw !== '') { if (nsfw !== 'true' && nsfw !== 'false') return json({ error: 'Invalid includeNsfw' }, 400, origin); out.set('includeNsfw', nsfw); }
        const qs = out.toString();
        return proxy(`${UPSTREAM}${path}${qs ? `?${qs}` : ''}`, origin);
      }

      // ─── GET /callout/list/:id ───────────────────────────────────
      let m = path.match(/^\/callout\/list\/([^/]+)$/);
      if (m) {
        const id = safeDecode(m[1]);
        if (!ID_RE.test(id)) return json({ error: 'Invalid id' }, 400, origin);
        const out = new URLSearchParams();
        const limit = q.get('limit');
        if (limit !== null && limit !== '') {
          if (!LIMIT_RE.test(limit) || +limit < 1 || +limit > 200) return json({ error: 'Invalid limit' }, 400, origin);
          out.set('limit', limit);
        }
        const sortBy = q.get('sortBy');
        if (sortBy !== null && sortBy !== '') {
          if (!SORT_BY.has(sortBy)) return json({ error: 'Invalid sortBy' }, 400, origin);
          out.set('sortBy', sortBy);
        }
        const sortOrder = q.get('sortOrder');
        if (sortOrder !== null && sortOrder !== '') {
          if (!SORT_ORDER.has(sortOrder)) return json({ error: 'Invalid sortOrder' }, 400, origin);
          out.set('sortOrder', sortOrder);
        }
        const qs = out.toString();
        return proxy(`${UPSTREAM}/callout/list/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`, origin);
      }

      // ─── GET /callout/:id ────────────────────────────────────────
      m = path.match(/^\/callout\/([^/]+)$/);
      if (m) {
        const id = safeDecode(m[1]);
        if (!ID_RE.test(id)) return json({ error: 'Invalid id' }, 400, origin);
        return proxy(`${UPSTREAM}/callout/${encodeURIComponent(id)}`, origin);
      }

      return json({ error: 'Not found' }, 404, origin);

    } catch (err) {
      return json({ error: 'Proxy error', detail: String(err) }, 502, origin);
    }
  },
};
