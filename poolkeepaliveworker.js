// Cain Finance · Wallet pool keep-alive (Cloudflare Worker, Cron Trigger)
// Pings the Render-hosted wallet pool every 15 minutes so the free instance never goes to sleep
// (Render free services sleep after ~15 minutes with no incoming requests).
//
// Deploy in the dashboard:
//   1. Workers & Pages -> Create -> Worker -> paste this file -> Deploy.
//   2. The worker's Settings -> Triggers -> Cron Triggers -> Add -> */15 * * * *
// Or with wrangler:
//   wrangler deploy poolkeepaliveworker.js --name cain-pool-keepalive --compatibility-date 2026-05-19 --triggers "*/15 * * * *"
//
// Opening the worker's own URL runs one ping right away and shows the result.

const POOL_HEALTH = "https://cain-wallet-pool.onrender.com/health";

async function ping() {
  const t0 = Date.now();
  try {
    const r = await fetch(POOL_HEALTH, { headers: { Accept: "application/json", "User-Agent": "cain-pool-keepalive" } });
    const body = await r.text();
    return { ok: r.ok, status: r.status, ms: Date.now() - t0, body: body.slice(0, 300) };
  } catch (err) {
    return { ok: false, error: String(err), ms: Date.now() - t0 };
  }
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(ping().then(r => console.log("pool ping", JSON.stringify(r))));
  },
  async fetch() {
    return new Response(JSON.stringify(await ping(), null, 2), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  },
};
