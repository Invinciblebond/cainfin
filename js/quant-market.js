/* ============================================================================
 * MARKET DATA FOR EVERY CHAIN: the Trending tab, search by name, the overview of
 * any coin outside pump.fun (#/token/<chain>:<address>), safety checks on every
 * token page, and saved coins on the Watchlist.
 *   Data, all free and keyless, called straight from the browser:
 *     GeckoTerminal  trending, new coins, charts, latest trades
 *     DexScreener    search and prices
 *     GoPlus, honeypot.is, RugCheck, trnch.fun badge   safety
 *     /api/market/launches (our own backend)           newest Elysium launches
 *   Requests: nothing is asked until its tab is open. Answers are shared and kept
 *   (see `get`), and only the tab on screen refreshes, once a minute.
 * Loaded after PumpFunQuant.html's main script; uses its $, esc, fmt, compact,
 * chainSel, EVM_CHAINS, tok, qx, route, lsGet/lsSet and DZ.
 * ========================================================================== */
(() => {
  "use strict";
  const GT = "https://api.geckoterminal.com/api/v2", DS = "https://api.dexscreener.com";
  const NETS = {   // gt: GeckoTerminal, gp: GoPlus, hp: honeypot.is
    solana:   {gt:"solana", gp:"solana", exp:"https://solscan.io", tok:"token", acc:"account"},
    robinhood:{gt:"robinhood", gp:4663, exp:"https://robinhoodchain.blockscout.com"},
    base:     {gt:"base", gp:8453, hp:8453, exp:"https://basescan.org"},
    bsc:      {gt:"bsc", gp:56, hp:56, exp:"https://bscscan.com"},
    ethereum: {gt:"eth", gp:1, hp:1, exp:"https://etherscan.io"},
    elysium:  {gt:"elysium", exp:"https://elysium.kinetiq.xyz"},
    arc:      {gt:"arc", gp:5042, exp:"https://arcscan.app"},
  };
  const EVM = /^0x[0-9a-fA-F]{40}$/, MIN = 60000, phone = matchMedia("(max-width: 768px)");
  const num = v => v == null || v === "" || !isFinite(+v) ? null : +v;
  const https = u => typeof u === "string" && u.length < 600 && /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : "";
  const text = (v, n) => String(v ?? "").replace(/[\u0000-\u001f‪-‮⁦-⁩]/g, "").trim().slice(0, n);
  const price = p => p == null ? "-" : "$" + (p >= 1000 ? Math.round(p).toLocaleString("en-US") : p >= 1 ? p.toFixed(2) : p >= .01 ? p.toFixed(4) : p > 0 ? tiny(p) : "0");
  const tiny = p => { const z = Math.ceil(-Math.log10(p)) - 1, d = (p * 10 ** (z + 4)).toFixed(0).replace(/0+$/, ""); return z < 4 ? p.toFixed(z + 4).replace(/0+$/, "") : "0.0" + [...String(z)].map(c => "₀₁₂₃₄₅₆₇₈₉"[c]).join("") + d; };
  const usd = v => v == null ? "-" : "$" + compact(v);
  const pct = v => v == null ? '<span class="sub">-</span>' : `<span class="${v > 0 ? "up" : v < 0 ? "dn" : ""}">${v > 0 ? "+" : ""}${Math.abs(v) >= 1000 ? compact(v) : v.toFixed(Math.abs(v) >= 100 ? 0 : 1)}%</span>`;
  const age = ms => ms ? fmt.age((Date.now() - ms) / 1000) : "-";

  /* ---------- one request per address and time window, shared by everything on the page */
  const kept = new Map();
  function get(url, ttl = MIN) {
    const hit = kept.get(url); if (hit && Date.now() - hit.at < ttl) return hit.p;
    const p = (async () => {
      const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
      try {
        const r = await fetch(url, {headers:{Accept:"application/json"}, signal:c.signal});
        if (r.status === 429) throw new Error("The free data source is busy. Try again in a minute.");
        if (r.status === 404) return null;
        if (!r.ok) throw new Error("The data source answered with an error (" + r.status + ").");
        return await r.json();
      } catch (e) { throw e instanceof TypeError && url.startsWith(GT) ? new Error("GeckoTerminal allows a few free requests a minute. It will load again shortly.") : e.name === "AbortError" || e instanceof TypeError ? new Error("Couldn't reach the data source.") : e; }   // its "slow down" answer reaches the browser as a failed request
      finally { clearTimeout(t); }
    })();
    kept.set(url, {at:Date.now(), p});
    p.catch(() => { if (kept.get(url)?.p === p) kept.delete(url); });
    if (kept.size > 120) kept.delete(kept.keys().next().value);
    return p;
  }

  /* ---------- both sources in one shape */
  const W = ["m5", "h1", "h6", "h24"];
  const each = f => Object.fromEntries(W.map(k => [k, f(k)]));
  function fromPool(p, inc, chain, want) {
    const a = p.attributes || {}, id = k => p.relationships?.[k]?.data?.id, addr = k => String(id(k) || "").replace(/^[^_]*_/, "");
    const quote = want && addr("quote_token").toLowerCase() === want.toLowerCase(), side = quote ? "quote_token" : "base_token", t = inc.get(id(side)) || {}, inverse = quote;
    return {chain, address:addr(side), symbol:text(t.symbol || String(a.name || "").split(" / ")[quote ? 1 : 0], 20), name:text(t.name, 50), img:https(t.image_url), price:num(a[side + "_price_usd"]), mcap:inverse ? null : num(a.market_cap_usd) ?? num(a.fdv_usd),
      liq:num(a.reserve_in_usd), vol:each(k => num(a.volume_usd?.[k])), chg:each(k => inverse ? null : num(a.price_change_percentage?.[k])), tx:each(k => a.transactions?.[k] || null), created:Date.parse(a.pool_created_at) || null, pool:a.address, dex:String(p.relationships?.dex?.data?.id || "").replace(/[-_]/g, " "), links:[]};
  }
  const pools = (j, chain, want) => { const inc = new Map((j?.included || []).map(x => [x.id, x.attributes || {}])); return (j?.data || []).map(p => fromPool(p, inc, chain, want)); };
  function fromPair(p) {
    if (!NETS[p.chainId]) return null; const i = p.info || {}, b = p.baseToken || {};
    return {chain:p.chainId, address:String(b.address || ""), symbol:text(b.symbol, 20), name:text(b.name, 50), img:https(i.imageUrl).replace(/width=\d+&height=\d+/, "width=64&height=64"), price:num(p.priceUsd), mcap:num(p.marketCap) ?? num(p.fdv), liq:num(p.liquidity?.usd),
      vol:each(k => num(p.volume?.[k])), chg:each(k => num(p.priceChange?.[k])), tx:each(k => p.txns?.[k] || null), created:num(p.pairCreatedAt), pool:p.pairAddress, dex:text(p.dexId, 30),
      links:[...(i.websites || []).slice(0, 2).map(x => [text(x.label, 16) || "Website", https(x.url)]), ...(i.socials || []).slice(0, 4).map(x => [{twitter:"X", telegram:"Telegram", discord:"Discord"}[x.type] || text(x.type, 16), https(x.url)])].filter(x => x[1])};
  }
  const valid = c => c && (c.chain === "solana" ? isAddr(c.address) : EVM.test(c.address));
  const once = L => { const by = new Map(); for (const c of L) { if (!valid(c)) continue; const k = key(c), o = by.get(k); if (!o || (c.liq || 0) > (o.liq || 0)) by.set(k, o ? {...c, img:c.img || o.img} : c); } return [...by.values()]; };
  const key = c => c.chain + ":" + (c.chain === "solana" ? c.address : c.address.toLowerCase());
  const link = c => "#/token/" + (c.chain === "solana" && c.address.endsWith("pump") ? c.address : c.chain + ":" + c.address);
  const icon = (c, big) => `<span class="qm-ic${big ? " big" : ""}" data-l="${esc((c.symbol || "?").charAt(0).toUpperCase())}">${c.img && !/missing/.test(c.img) ? `<img src="${esc(c.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>`;
  const coinCell = (c, sub) => `<div class="qm-coin">${icon(c)}<div><b>${esc(c.symbol || fmt.short(c.address))}</b><span>${sub ?? esc(c.name)}</span></div></div>`;
  const SRC = '<p class="note qm-src">Data: <a href="https://www.geckoterminal.com" target="_blank" rel="noopener">GeckoTerminal</a> and <a href="https://dexscreener.com" target="_blank" rel="noopener">DexScreener</a>. Being listed here is not a recommendation.</p>';

  /* ======================================================================== TRENDING */
  const trend = {
    view:"hot", win:"h1", sort:null, dir:-1, pages:1, rows:[], err:"", busy:false, at:0, seq:0,
    chain() { return chainSel.get("trending"); },
    COLS: [["coin", "Coin"], ["price", "Price"], ["chg", "Change"], ["vol", "Volume"], ["mcap", "Market cap"], ["liq", "Liquidity"], ["tx", "Buys / sells"], ["created", "Age"]],
    val(c, k) { return k === "chg" || k === "vol" ? c[k][this.win] : k === "tx" ? (c.tx[this.win] ? c.tx[this.win].buys + c.tx[this.win].sells : null) : c[k]; },
    async load() {
      const me = ++this.seq, chain = this.chain(), N = NETS[chain]; if (this.view === "pads" && chain !== "elysium") this.view = "hot";
      this.busy = true; this.err = ""; this.render();
      try {
        let L;
        if (this.view === "pads") L = await this.pads();
        else {
          const u = p => this.view === "hot" ? `${GT}/networks/${N.gt}/trending_pools?duration=${{m5:"5m", h1:"1h", h6:"6h", h24:"24h"}[this.win]}&include=base_token&page=${p}` : `${GT}/networks/${N.gt}/new_pools?include=base_token&page=${p}`;
          L = once((await Promise.all(Array.from({length:this.pages}, (_, i) => get(u(i + 1), 50000)))).flatMap(j => pools(j, chain)));
        }
        if (me !== this.seq) return; this.rows = L; this.at = Date.now();
      } catch (e) { if (me !== this.seq) return; this.err = e.message; }
      this.busy = false; this.render();
    },
    /* Elysium launchpads: addresses from our backend, names from the chain itself */
    names:new Map(),
    async pads() {
      const j = await get("/api/market/launches", MIN), L = (j?.launches || []).map(x => ({...x, address:/^0x0{40}$/.test(x.c0) || /^0x5{40}$/.test(x.c0) ? x.c1 : x.c0})).filter(x => EVM.test(x.address)).slice(0, 40);
      const need = L.filter(x => !this.names.has(x.address));
      if (need.length) try {   // symbol() and name() of every coin in one call, through Multicall3
        const w = n => BigInt(n).toString(16).padStart(64, "0"), calls = need.flatMap(x => ["95d89b41", "06fdde03"].map(f => w(x.address) + w(1) + w(96) + w(4) + f.padEnd(64, "0"))), n = calls.length;
        const r = await (await fetch(EVM_CHAINS.elysium.rpc, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({jsonrpc:"2.0", id:1, method:"eth_call", params:[{to:"0xcA11bde05977b3631167028862bE2a173976CA11", data:"0x82ad56cb" + w(32) + w(n) + calls.map((_, k) => w(n * 32 + k * 160)).join("") + calls.join("")}, "latest"]})})).json();
        const b = r.result.slice(2 + 128), at = o => parseInt(b.slice(o, o + 64), 16), read = k => { const o = at(k * 64) * 2, len = at(o + 128); return at(o) && len ? this.str("0x" + b.slice(o + 192, o + 192 + len * 2)) : ""; };
        need.forEach((x, k) => { const s = text(read(k * 2), 20), nm = text(read(k * 2 + 1), 50); if (s || nm) this.names.set(x.address, [s, nm]); });
      } catch {}
      return L.map(x => ({chain:"elysium", address:x.address, symbol:this.names.get(x.address)?.[0] || "", name:this.names.get(x.address)?.[1] || "", pad:text(x.pad, 20), created:x.t, creator:x.creator, vol:{}, chg:{}, tx:{}, links:[]}));
    },
    str(h) { try { const b = h.slice(2), n = parseInt(b.slice(64, 128), 16); if (!(n > 0 && n < 400)) return ""; return new TextDecoder().decode(Uint8Array.from(b.slice(128, 128 + n * 2).match(/../g), x => parseInt(x, 16))); } catch { return ""; } },
    seg(id, L, cur) { return `<div class="seg" id="${id}">${L.map(([v, t]) => `<button type="button" data-v="${v}" class="${v === cur ? "active" : ""}" aria-pressed="${v === cur}">${t}</button>`).join("")}</div>`; },
    render() {
      const el = $("p-trending"), chain = this.chain(), pads = this.view === "pads";
      let L = [...this.rows]; if (this.sort) L.sort((a, b) => { const x = this.val(a, this.sort), y = this.val(b, this.sort); return x == null ? 1 : y == null ? -1 : (x - y) * this.dir; });
      const cols = pads ? [["coin", "Coin"], ["pad", "Launchpad"], ["creator", "Creator"], ["created", "Age"]] : this.COLS;
      const row = c => pads ? `<tr data-to="${esc(link(c))}"><td>${coinCell(c)}</td><td>${esc(c.pad)}</td><td class="mono">${esc(fmt.short(c.creator))}</td><td class="mono">${age(c.created)}</td></tr>`
        : `<tr data-to="${esc(link(c))}"><td>${coinCell(c)}</td><td class="mono">${price(c.price)}</td><td class="mono">${pct(c.chg[this.win])}</td><td class="mono">${usd(c.vol[this.win])}</td><td class="mono">${usd(c.mcap)}</td><td class="mono">${usd(c.liq)}</td><td class="mono">${c.tx[this.win] ? `<span class="up">${compact0(c.tx[this.win].buys)}</span> / <span class="dn">${compact0(c.tx[this.win].sells)}</span>` : "-"}</td><td class="mono">${age(c.created)}</td></tr>`;
      /* phones: one line per coin instead of a table */
      const line = c => `<a class="qm-hit" href="${esc(link(c))}">${coinCell(c, pads ? esc(c.name) : `${usd(c.mcap)} cap · ${this.view === "new" ? age(c.created) + " old" : usd(c.vol[this.win]) + " vol"}`)}<span class="mono">${pads ? `${age(c.created)}<small>${esc(c.pad)}</small>` : `${price(c.price)}<small>${pct(c.chg[this.win])}</small>`}</span></a>`;
      el.innerHTML = `<div class="qm-bar">${this.seg("qmView", [["hot", "Trending"], ["new", "New"], ...(chain === "elysium" ? [["pads", "Launchpads"]] : [])], this.view)}${pads ? "" : this.seg("qmWin", [["m5", "5m"], ["h1", "1h"], ["h6", "6h"], ["h24", "24h"]], this.win)}
        <div class="qm-chains" role="group" aria-label="Chain">${PAGE_CHAINS.trending.map(c => `<button type="button" data-ch="${c}" class="${c === chain ? "on" : ""}" aria-pressed="${c === chain}" aria-label="${esc(chainSel.name(c))}" title="${esc(chainSel.name(c))}">${chainSel.logo(c, 20)}</button>`).join("")}</div></div>
        ${phone.matches && L.length ? `<div class="card qm-list${this.busy ? " busy" : ""}">${L.map(line).join("")}</div>` : `<div class="card"><div class="tablewrap qm-wrap"><table class="lb qm-t${this.busy && L.length ? " busy" : ""}"><thead><tr>${cols.map(([k, t]) => `<th${pads || k === "coin" ? "" : ` data-k="${k}" class="srt${this.sort === k ? " sorted" : ""}" tabindex="0"`}>${t}${this.sort === k && !pads ? (this.dir < 0 ? " ▾" : " ▴") : ""}</th>`).join("")}</tr></thead><tbody class="click">
        ${L.length ? L.map(row).join("") : `<tr><td colspan="${cols.length}" class="empty">${this.busy ? "Loading…" : esc(this.err || "Nothing to show right now.")}</td></tr>`}</tbody></table></div></div>`}
        ${this.err && L.length ? `<p class="note amb">${esc(this.err)} Showing the last answer.</p>` : ""}${!pads && L.length && this.pages < 5 ? `<div class="qm-more"><button type="button" class="btn" id="qmMore"${this.busy ? " disabled" : ""}>Show more</button></div>` : ""}${pads ? '<p class="note qm-src">Newest coins from Montra, Eleos and Ascend, read from the chain through Bitquery. Anyone can launch a coin: check before buying.</p>' : SRC}`;
      requestAnimationFrame(() => { try { qxFit.run(); } catch {} });
    },
    reset() { this.rows = []; this.pages = 1; this.sort = null; this.load(); },
  };
  phone.addEventListener("change", () => { if (trend.rows.length) trend.render(); });
  const compact0 = n => n >= 1000 ? compact(n) : String(n ?? 0);
  $("p-trending").addEventListener("click", e => {
    const b = e.target.closest("button"), th = e.target.closest("th[data-k]"), tr = e.target.closest("tr[data-to]");
    if (b?.parentNode.id === "qmView") { if (trend.view !== b.dataset.v) { trend.view = b.dataset.v; trend.reset(); } }
    else if (b?.parentNode.id === "qmWin") { if (trend.win !== b.dataset.v) { trend.win = b.dataset.v; trend.view === "hot" ? trend.reset() : trend.render(); } }
    else if (b?.dataset.ch) chainSel.set("trending", b.dataset.ch);
    else if (b?.id === "qmMore") { trend.pages++; trend.load(); }
    else if (th) { trend.dir = trend.sort === th.dataset.k ? -trend.dir : -1; trend.sort = th.dataset.k; trend.render(); }
    else if (tr) location.hash = tr.dataset.to;
  });
  $("p-trending").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("th[data-k]")) e.target.click(); });
  document.addEventListener("chainchange", e => { if (e.detail.page !== "trending") return; lsSet("pw.trend.chain", e.detail.chain); chainSel.render(); trend.reset(); });
  if (NETS[lsGet("pw.trend.chain")]) { chainSel.cur.trending = lsGet("pw.trend.chain"); chainSel.render(); }
  XRENDER.trending = () => { if (!trend.rows.length || Date.now() - trend.at > MIN) trend.load(); else trend.render(); };

  /* ======================================================================== SEARCH */
  const search = {
    async find(q) {
      const j = await get(`${DS}/latest/dex/search?q=${encodeURIComponent(q)}`, 5 * MIN); let L = once((j?.pairs || []).map(fromPair));
      if (EVM.test(q) || isAddr(q)) L = L.filter(c => c.address.toLowerCase() === q.toLowerCase());
      if (!L.length) {   // coins DexScreener doesn't list yet, such as Elysium's
        const g = await get(`${GT}/search/pools?query=${encodeURIComponent(q)}&include=base_token`, 5 * MIN), back = Object.fromEntries(Object.entries(NETS).map(([k, v]) => [v.gt, k]));
        L = once((g?.data || []).map(p => { const c = back[String(p.id).split("_")[0]]; return c ? pools({data:[p], included:g.included}, c, EVM.test(q) ? q : null)[0] : null; }));
      }
      const s = q.toLowerCase().replace(/^\$/, ""), rank = c => (c.symbol.toLowerCase() === s ? 2 : c.name.toLowerCase() === s ? 1 : 0);
      const odd = c => c.mcap > 1e6 && c.liq > c.mcap * .8 ? 1 : 0;   // nearly the whole supply in its own pool: usually a copy
      return L.sort((a, b) => odd(a) - odd(b) || rank(b) - rank(a) || (b.vol.h24 || 0) - (a.vol.h24 || 0)).slice(0, 12);
    },
    item(c) { return `<a class="qm-hit" href="${esc(link(c))}">${coinCell(c, `${chainSel.logo(c.chain, 13)} ${esc(chainSel.name(c.chain))} · ${esc(c.name)}`)}<span class="mono">${price(c.price)}<small>${usd(c.liq)} liquidity</small></span></a>`; },
  };
  /* the search box in the bar: suggestions while typing */
  const inp = $("globalInput"), drop = document.createElement("div"); drop.className = "qm-drop"; drop.hidden = true; $("globalSearch").append(drop);
  let typeT, typed = "", hits = [];
  const shut = () => { drop.hidden = true; clearTimeout(typeT); typed = ""; hits = []; };
  const leave = to => { location.hash = to; inp.value = ""; shut(); inp.blur(); };
  async function suggest(q) {
    typed = q; hits = []; drop.hidden = false; drop.innerHTML = '<div class="empty">Searching…</div>';
    try { const L = await search.find(q); if (typed !== q) return; hits = L; drop.innerHTML = L.length ? L.slice(0, 7).map(search.item).join("") : '<div class="empty">No coin found.</div>'; }
    catch (e) { if (typed === q) drop.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  inp.addEventListener("input", () => { clearTimeout(typeT); const q = inp.value.trim(); if (q.length < 2 || isAddr(q)) return shut(); typeT = setTimeout(() => suggest(q), 450); });
  inp.addEventListener("keydown", e => { if (e.key === "Escape") { shut(); inp.blur(); } });
  inp.addEventListener("blur", () => setTimeout(shut, 120));
  drop.addEventListener("pointerdown", e => e.preventDefault());   // keeps the box open until the click lands
  drop.addEventListener("click", e => { const a = e.target.closest("a"); if (a) { e.preventDefault(); leave(a.getAttribute("href")); } });

  /* ======================================================================== SAFETY */
  const safety = {
    /* -> {list:[[level 2 bad | 1 caution | 0 fine, text, source]], err:[names]} */
    async run(chain, address) {
      const N = NETS[chain], out = [], err = [], add = (l, t) => out.push([l, t]), ask = (name, p) => p.catch(() => (err.push(name), null));
      const sure = (v, bad, good, lvl = 2) => { if (v === "1") add(lvl, bad); else if (v === "0" && good) add(0, good); };
      const share = L => (Array.isArray(L) ? L : []).slice(0, 10).filter(h => h.is_contract !== 1 && h.is_locked !== 1 && !/pool|pump|raydium|orca|meteora|burn|null/i.test(h.tag || "")).reduce((a, h) => a + (num(h.percent) || 0), 0) * 100;
      if (chain === "solana") {
        const [g, r] = await Promise.all([ask("GoPlus", get(`https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${address}`, 10 * MIN)), ask("RugCheck", get(`https://api.rugcheck.xyz/v1/tokens/${address}/report/summary`, 10 * MIN))]);
        const s = g?.result?.[address];
        if (s) {
          sure(s.mintable?.status, "More supply can be created", "Supply is fixed"); sure(s.freezable?.status, "Wallets can be frozen", "Wallets can't be frozen"); sure(s.balance_mutable_authority?.status, "Balances can be changed by an authority"); sure(s.non_transferable, "Can't be transferred");
          const fee = num(s.transfer_fee?.current_fee_rate?.fee_rate); if (fee) add(fee > 500 ? 2 : 1, `Every transfer is charged ${(fee / 100).toFixed(1)}%`);
          if (Array.isArray(s.holders) && s.holders.length) { const t = share(s.holders); add(t > 50 ? 2 : t > 30 ? 1 : 0, `Top holders own ${t.toFixed(0)}%`); }
        }
        if (r && Array.isArray(r.risks)) { for (const x of r.risks.slice(0, 8)) { const t = text(x.name, 80) + (x.value ? ` (${text(x.value, 30)})` : ""); if (t && !/mint authority|freeze authority/i.test(t)) add(x.level === "danger" ? 2 : 1, t); } if (!r.risks.length) add(0, "RugCheck found no risks"); const lp = num(r.lpLockedPct); if (lp > 80) add(0, `${lp.toFixed(0)}% of liquidity is locked`); }
        return {list:out, err, none:!s && !r};
      }
      const [g, h] = await Promise.all([N.gp ? ask("GoPlus", get(`https://api.gopluslabs.io/api/v1/token_security/${N.gp}?contract_addresses=${address}`, 10 * MIN)) : null, N.hp ? ask("honeypot.is", get(`https://api.honeypot.is/v2/IsHoneypot?address=${address}&chainID=${N.hp}`, 10 * MIN)) : null]);
      const s = g?.result?.[address.toLowerCase()], sim = h?.simulationSuccess ? h : null;
      if (sim?.honeypotResult?.isHoneypot || s?.is_honeypot === "1") add(2, "Can't be sold (honeypot)"); else if (sim || s?.is_honeypot === "0") add(0, "Can be sold");
      const pick = (a, b) => num(a) ?? (num(b) == null ? null : num(b) * 100), buy = pick(sim?.simulationResult?.buyTax, s?.buy_tax), sell = pick(sim?.simulationResult?.sellTax, s?.sell_tax);
      if (buy != null && sell != null) { const m = Math.max(buy, sell); add(m > 10 ? 2 : m > 3 ? 1 : 0, m < .05 ? "No buy or sell tax" : `Tax: ${+buy.toFixed(1)}% to buy, ${+sell.toFixed(1)}% to sell`); }
      if (s) {
        if (s.is_open_source === "0") add(2, "Contract code is hidden"); else if (s.is_open_source === "1") add(0, "Contract code is public");
        sure(s.is_mintable, "More supply can be created", "Supply is fixed"); sure(s.transfer_pausable, "Transfers can be paused"); sure(s.cannot_sell_all, "You can't sell everything at once"); sure(s.is_blacklisted, "Wallets can be blocked", null, 1);
        sure(s.slippage_modifiable, "The tax can be changed", null, 1); sure(s.owner_change_balance, "The owner can change balances"); sure(s.hidden_owner, "Has a hidden owner"); sure(s.can_take_back_ownership, "Ownership can be taken back"); sure(s.selfdestruct, "The contract can be destroyed");
        if (s.owner_address === "" || /^0x0{36}(0{4}|dead)$/i.test(s.owner_address || "")) add(0, "No owner"); else if (EVM.test(s.owner_address || "")) add(1, "Has an owner with some control");
        if (Array.isArray(s.holders) && s.holders.length) { const t = share(s.holders); add(t > 50 ? 2 : t > 30 ? 1 : 0, `Top holders own ${t.toFixed(0)}%`); }
        const c = num(s.creator_percent); if (c > .05) add(c > .2 ? 2 : 1, `The creator holds ${(c * 100).toFixed(0)}%`);
      }
      return {list:out, err, holders:num(s?.holder_count), none:!s && !sim};
    },
    card(chain, address, r) {
      const trn = chain === "robinhood" ? `<a class="qm-trn" href="https://trnch.fun/token/${esc(address)}" target="_blank" rel="noopener"><img src="https://trnch.fun/api/badge/token/${esc(address)}.svg" alt="trnch scan verdict" height="28" loading="lazy" onerror="this.parentNode.remove()"></a>` : "";
      if (!NETS[chain].gp) return `<div class="card"><div class="card-h"><h2>Safety</h2></div><div class="card-b"><p class="note" style="margin:0">No free safety checker covers ${esc(chainSel.name(chain))} yet. Check the contract and its holders on the <a href="${NETS[chain].exp}/token/${esc(address)}" target="_blank" rel="noopener">explorer</a> before buying.</p></div></div>`;
      if (!r) return `<div class="card"><div class="card-h"><h2>Safety</h2><span class="sub">checking…</span></div></div>`;
      const L = [...r.list].sort((a, b) => b[0] - a[0]), bad = L.filter(x => x[0] === 2).length, warn = L.filter(x => x[0] === 1).length, few = r.none || !L.length;
      const v = few ? ["", "Not checked yet"] : bad ? ["dn", bad === 1 ? "1 red flag" : bad + " red flags"] : warn ? ["amb", warn === 1 ? "1 thing to check" : warn + " things to check"] : ["up", "No red flags found"];
      return `<div class="card"><div class="card-h"><h2>Safety</h2><span class="qm-v ${v[0]}">${v[1]}</span><div class="spacer"></div>${trn}</div><div class="card-b">${few ? '<p class="note" style="margin:0">The checkers have no report for this coin yet. That is common for brand-new coins and says nothing good or bad.</p>' : `<ul class="qm-chk">${L.map(x => `<li class="l${x[0]}">${esc(x[1])}</li>`).join("")}</ul>`}
        <p class="note">Automatic checks by ${chain === "solana" ? "GoPlus and RugCheck" : NETS[chain].hp ? "GoPlus and honeypot.is" : "GoPlus"}${r.err.length ? ` (${r.err.join(" and ")} didn't answer)` : ""}. They can miss things, and a clean result doesn't make a coin a good buy.</p></div></div>`;
    },
  };

  /* ======================================================================== ANY COIN */
  const any = {
    id:null, c:null, safe:null, err:"", range:"1d", cv:null, tr:null, tv:"last", at:0, timer:null,
    RANGES:{"1d":["minute", 15, 96], "7d":["hour", 1, 168], "30d":["hour", 4, 180]},
    parse() { const m = /^([a-z]+):(.+)$/.exec(route.any || ""); return m && NETS[m[1]] && valid({chain:m[1], address:m[2]}) ? {chain:m[1], address:m[2]} : null; },
    async open() {
      const t = this.parse(), el = $("tokAny");
      if (!t) return this.pump();
      const id = key(t); $("tokenInput").value = t.address; if (this.id === id && this.c) return this.refresh();
      Object.assign(this, {id, c:null, t, safe:null, err:"", cv:null, tr:null, at:0}); this.render();
      safety.run(t.chain, t.address).then(r => { if (this.id === id) { this.safe = r; this.render(); } });
      await this.refresh(); if (this.id === id && this.c) this.chart();
    },
    async price(t, ttl) {
      const j = await get(`${DS}/token-pairs/v1/${t.chain}/${t.address}`, ttl); let L = (Array.isArray(j) ? j : []).map(fromPair).filter(c => c && c.address.toLowerCase() === t.address.toLowerCase());
      if (!L.length) L = pools(await get(`${GT}/networks/${NETS[t.chain].gt}/tokens/${t.address}/pools?include=base_token,quote_token`, ttl), t.chain, t.address);
      if (!L.length) return null; L.sort((a, b) => (b.liq || 0) - (a.liq || 0)); const c = {...L[0], markets:L.length}; c.liqAll = L.reduce((a, x) => a + (x.liq || 0), 0); c.volAll = L.reduce((a, x) => a + (x.vol.h24 || 0), 0);
      if (L.some(x => x.tx.h24)) c.tx = {...c.tx, h24:{buys:L.reduce((a, x) => a + (x.tx.h24?.buys || 0), 0), sells:L.reduce((a, x) => a + (x.tx.h24?.sells || 0), 0)}};
      return c;
    },
    async refresh() {
      const id = this.id, t = this.t;
      try { const c = await this.price(t, 30000); if (this.id !== id) return; if (c) { c.img ||= this.c?.img; this.c = c; this.err = ""; } else if (!this.c) this.err = "No trading pool found for this address. If it is a wallet, look it up on an explorer instead."; }
      catch (e) { if (this.id !== id) return; this.err = e.message; }
      this.at = Date.now(); this.render();
    },
    async chart() {
      const id = this.id, rg = this.range, [f, agg, n] = this.RANGES[rg]; this.cv = null; this.draw();
      try { const j = await get(`${GT}/networks/${NETS[this.t.chain].gt}/pools/${this.c.pool}/ohlcv/${f}?aggregate=${agg}&limit=${n}&currency=usd&token=${this.t.address}`, MIN); if (this.id !== id || this.range !== rg) return; this.cv = (j?.data?.attributes?.ohlcv_list || []).map(x => ({t:x[0] * 1000, v:x[4]})).reverse(); }
      catch (e) { if (this.id !== id || this.range !== rg) return; this.cv = e.message; }
      this.draw();
    },
    draw() {
      const el = $("qmChart"); if (!el) return; const v = this.cv;
      if (!Array.isArray(v) || v.length < 2) return DZ.ghost(el, v == null ? "Loading the chart…" : typeof v === "string" ? v : "Not enough trades for a chart yet.", this.range === "1d" ? 1 : parseInt(this.range));
      el.classList.remove("dz-ghost"); const up = v.at(-1).v >= v[0].v, d = this.range !== "1d";
      DZ.area(el, v, {h:220, fmt:price, color:up ? "#3fd68c" : "#ff6b63", x:5, xfmt:t => new Date(t).toLocaleString("en-GB", d ? {day:"numeric", month:"short"} : {hour:"2-digit", minute:"2-digit"}), tip:t => new Date(t).toLocaleString("en-GB", {day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"})});
    },
    async trades() {
      const id = this.id; this.tr = "load"; this.renderTrades();
      try { const j = await get(`${GT}/networks/${NETS[this.t.chain].gt}/pools/${this.c.pool}/trades`, 30000); if (this.id !== id) return;
        const me = this.t.address.toLowerCase();
        this.tr = (j?.data || []).map(x => x.attributes).filter(Boolean).map(a => ({buy:String(a.to_token_address || "").toLowerCase() === me, usd:num(a.volume_in_usd) || 0, w:String(a.tx_from_address || ""), t:Date.parse(a.block_timestamp), h:String(a.tx_hash || "")})).filter(x => x.t && /^[\w]{20,100}$/.test(x.w)); }
      catch (e) { if (this.id !== id) return; this.tr = e.message; }
      this.renderTrades();
    },
    who(w) { const N = NETS[this.t.chain]; return this.t.chain === "solana" ? `<a href="#/pnl/${w}">${fmt.short(w)}</a>` : `<a href="${N.exp}/address/${w}" target="_blank" rel="noopener">${fmt.short(w)} ↗</a>`; },
    renderTrades() {
      const el = $("qmTrades"); if (!el) return; const T = this.tr;
      if (T == null) { el.innerHTML = '<div class="card-b"><button type="button" class="btn" data-a="trades">Load the latest trades</button></div>'; return; }
      if (!Array.isArray(T)) { el.innerHTML = `<div class="empty">${T === "load" ? "Loading…" : esc(T)}</div>`; return; }
      if (this.tv === "last") el.innerHTML = `<div class="tablewrap" style="max-height:420px;min-height:0"><table class="lb qm-t"><thead><tr><th>Time</th><th>Side</th><th>Value</th><th>Wallet</th></tr></thead><tbody>${T.slice(0, 100).map(x => `<tr><td class="mono">${age(x.t)} ago</td><td class="${x.buy ? "up" : "dn"}">${x.buy ? "Buy" : "Sell"}</td><td class="mono">${usd(x.usd)}</td><td class="mono">${this.who(x.w)}</td></tr>`).join("") || '<tr><td colspan="4" class="empty">No trades in the last 24 hours.</td></tr>'}</tbody></table></div>`;
      else {
        const by = new Map(); for (const x of T) { let o = by.get(x.w); if (!o) by.set(x.w, o = {w:x.w, b:0, s:0, n:0}); o.n++; x.buy ? o.b += x.usd : o.s += x.usd; }
        el.innerHTML = `<div class="tablewrap" style="max-height:420px;min-height:0"><table class="lb qm-t"><thead><tr><th>Wallet</th><th>Trades</th><th>Bought</th><th>Sold</th><th>Net</th></tr></thead><tbody>${[...by.values()].sort((a, b) => b.b + b.s - a.b - a.s).slice(0, 50).map(o => `<tr><td class="mono">${this.who(o.w)}</td><td class="mono">${o.n}</td><td class="mono up">${usd(o.b)}</td><td class="mono dn">${usd(o.s)}</td><td class="mono ${o.b >= o.s ? "up" : "dn"}">${o.b >= o.s ? "+" : "−"}${usd(Math.abs(o.b - o.s))}</td></tr>`).join("")}</tbody></table></div>`;
      }
      el.querySelector(".tablewrap")?.insertAdjacentHTML("afterend", `<p class="note" style="padding:10px 20px 16px;margin:0">From the last ${T.length} trades in this coin's biggest pool.</p>`);
    },
    render() {
      const el = $("tokAny"), c = this.c, t = this.t, N = NETS[t.chain]; if (route.page !== "token" || !route.any) return;
      if (!c) { el.innerHTML = `<div class="card"><div class="empty">${esc(this.err || "Loading…")}</div></div>` + (this.err ? "" : safety.card(t.chain, t.address, this.safe)); return; }
      const on = saved.has(t), tile = (k, v, s = "") => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`, h = c.tx.h24;
      const head = `<div class="qm-head">${icon(c, 1)}<div class="qm-nm"><h2>${esc(c.symbol)} <span>${esc(c.name)}</span></h2><div class="sub">${chainSel.logo(t.chain, 14)} ${esc(chainSel.name(t.chain))} <button type="button" class="qm-copy mono" data-a="copy" title="Copy the address">${esc(fmt.short(t.address))} ⧉</button></div></div><div class="qm-px"><b>${price(c.price)}</b><span class="mono">${pct(c.chg.h24)} 24h</span></div></div>
        <div class="qm-acts"><button type="button" class="btn${on ? " on" : ""}" data-a="save" aria-pressed="${on}">${on ? "★ Saved" : "☆ Save"}</button><a class="btn" href="https://dexscreener.com/${t.chain}/${esc(c.pool || t.address)}" target="_blank" rel="noopener">DexScreener ↗</a><a class="btn" href="${N.exp}/${N.tok || "token"}/${esc(t.address)}" target="_blank" rel="noopener">Explorer ↗</a>${c.links.map(([n, u]) => `<a class="btn" href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(n)} ↗</a>`).join("")}</div>`;
      const tiles = tile("Market cap", usd(c.mcap)) + tile("Liquidity", usd(c.liqAll), c.markets > 1 ? `${c.markets}${c.markets === 30 ? "+" : ""} pools` : esc(c.dex)) + tile("Volume 24h", usd(c.volAll)) + tile("Buys / sells 24h", h ? `<span class="up">${compact0(h.buys)}</span> / <span class="dn">${compact0(h.sells)}</span>` : "-") + tile("Holders", this.safe?.holders ? compact0(this.safe.holders) : "-") + tile("Age", age(c.created));
      if (!$("qmChart") || el.dataset.id !== this.id) {   // the frame is built once per coin, so the chart and trades keep their place
        el.dataset.id = this.id;
        el.innerHTML = `<div class="card qm-top"><div id="qmHead"></div><div class="qm-chh"><div class="qm-moves" id="qmMoves"></div>${trend.seg("qmRange", Object.keys(this.RANGES).map(k => [k, k.toUpperCase()]), this.range)}</div><div id="qmChart"></div></div><div class="tiles" id="qmTiles"></div><div id="qmSafe"></div>
          <div class="card"><div class="card-h"><h2>Trades</h2><div class="spacer"></div>${trend.seg("qmTv", [["last", "Latest"], ["who", "Biggest wallets"]], this.tv)}</div><div id="qmTrades"></div></div>${SRC}`;
        this.draw(); this.renderTrades();
      }
      $("qmHead").innerHTML = head; $("qmTiles").innerHTML = tiles; $("qmSafe").innerHTML = safety.card(t.chain, t.address, this.safe); $("qmMoves").innerHTML = W.map(k => `<span>${k.slice(1) + (k[0] === "m" ? "m" : "h")} ${pct(c.chg[k])}</span>`).join("");
    },
    /* an address that isn't a pump.fun coin but does trade elsewhere on Solana opens as a normal coin */
    async elsewhere(m) {
      const here = () => route.page === "token" && !route.any && tok.mint === m && !search.open;
      for (let i = 0; i < 30 && here() && !tok.S?.curve && !tok.S?.err?.curve; i++) await sleep(400);
      if (!here() || !/^(No pump\.fun|unexpected curve)/.test(tok.S?.err?.curve || "")) return;
      const c = await this.price({chain:"solana", address:m}, MIN).catch(() => null); if (c && here()) location.replace("#/token/solana:" + m);
    },
    /* pump.fun coins keep their own page; the safety card sits under it */
    async pump() {
      const el = $("tokAny"), m = tok.mint; this.id = null; el.dataset.id = ""; if (!m) { el.innerHTML = ""; return; }
      el.innerHTML = safety.card("solana", m, null); this.elsewhere(m); const r = await safety.run("solana", m);
      if (route.page === "token" && !route.any && tok.mint === m && !search.open) el.innerHTML = safety.card("solana", m, r);
    },
  };
  $("tokAny").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return; const a = b.dataset.a;
    if (a === "save") { saved.flip(any.t, any.c); any.render(); }
    else if (a === "copy") navigator.clipboard.writeText(any.t.address).then(() => { b.textContent = "Copied"; }, () => {});
    else if (a === "trades") any.trades();
    else if (b.parentNode.id === "qmRange" && any.range !== b.dataset.v) { any.range = b.dataset.v; mark(b); any.chart(); }
    else if (b.parentNode.id === "qmTv" && any.tv !== b.dataset.v) { any.tv = b.dataset.v; mark(b); any.tr == null ? any.trades() : any.renderTrades(); }
  });
  const mark = b => [...b.parentNode.children].forEach(x => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); });
  XRENDER.token = () => { search.open = false; any.open(); };
  /* Token page search box: a name lists matches, an address opens */
  async function lookup(q) {
    q = q.trim(); const el = $("tokAny"); search.open = true; $("tokenBody").hidden = true; any.id = null; el.dataset.id = ""; el.innerHTML = '<div class="card"><div class="empty">Searching…</div></div>';
    try { const L = await search.find(q); if (EVM.test(q) && L.length === 1) { const to = link(L[0]); if (location.hash === to) go(); else location.hash = to; return; }
      el.innerHTML = `<div class="card"><div class="card-h"><h2>${L.length ? "Pick a coin" : "No coin found"}</h2><span class="sub">${L.length ? "many coins share a name: check the chain and liquidity" : "check the spelling, or paste its address"}</span></div>${L.map(search.item).join("")}</div>`; }
    catch (e) { el.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; }
  }

  /* ======================================================================== SAVED COINS (Watchlist tab) */
  const saved = {
    L:(Array.isArray(lsGet("pw.coins")) ? lsGet("pw.coins") : []).filter(c => c && NETS[c.chain] && valid(c)).slice(0, 60), D:new Map(), err:"", at:0,
    has(t) { return this.L.some(x => key(x) === key(t)); },
    flip(t, c) { if (this.has(t)) this.L = this.L.filter(x => key(x) !== key(t)); else this.L.unshift({chain:t.chain, address:t.address, symbol:c?.symbol || "", name:c?.name || "", img:c?.img || ""}); lsSet("pw.coins", this.L); },
    async load() {
      this.at = Date.now(); this.err = ""; const by = new Map(); for (const x of this.L) by.set(x.chain, [...(by.get(x.chain) || []), x.address]);
      await Promise.all([...by].flatMap(([ch, A]) => Array.from({length:Math.ceil(A.length / 30)}, async (_, i) => { try {
        const part = A.slice(i * 30, i * 30 + 30), j = await get(`${DS}/tokens/v1/${ch}/${part.join(",")}`, 50000); for (const c of once((Array.isArray(j) ? j : []).map(fromPair))) this.D.set(key(c), c);
        for (const a of part) if (!this.D.has(key({chain:ch, address:a})) && ch === "elysium") { const c = await any.price({chain:ch, address:a}, 5 * MIN); if (c) this.D.set(key(c), c); }
      } catch (e) { this.err = e.message; } })));
      this.render();
    },
    render() {
      const el = $("qmSaved"); if (!el) return;
      el.innerHTML = `<div class="card-h"><h2>Saved coins</h2><span class="sub">any chain · press ☆ Save on a coin's page</span></div>${this.L.length ? `<div class="tablewrap" style="min-height:0"><table class="lb qm-t"><thead><tr><th>Coin</th><th>Chain</th><th>Price</th><th>1h</th><th>24h</th><th>Market cap</th><th>Liquidity</th><th></th></tr></thead><tbody class="click">${this.L.map(x => { const c = this.D.get(key(x)); return `<tr data-to="${esc("#/token/" + x.chain + ":" + x.address)}"><td>${coinCell({...x, ...(c || {}), img:c?.img || x.img})}</td><td>${esc(chainSel.name(x.chain))}</td><td class="mono">${price(c?.price)}</td><td class="mono">${pct(c?.chg.h1)}</td><td class="mono">${pct(c?.chg.h24)}</td><td class="mono">${usd(c?.mcap)}</td><td class="mono">${usd(c?.liq)}</td><td><button type="button" class="btn xs" data-rm="${esc(key(x))}">Remove</button></td></tr>`; }).join("")}</tbody></table></div>${this.err ? `<p class="note amb" style="padding:0 20px 14px">${esc(this.err)}</p>` : ""}` : '<div class="empty">Nothing saved yet. Find a coin on Trending or with search.</div>'}`;
    },
  };
  { const c = document.createElement("div"); c.className = "card"; c.id = "qmSaved"; $("p-watch").append(c);
    c.addEventListener("click", e => { const b = e.target.closest("[data-rm]"), r = e.target.closest("tr[data-to]"); if (b) { saved.L = saved.L.filter(x => key(x) !== b.dataset.rm); lsSet("pw.coins", saved.L); saved.render(); } else if (r) location.hash = r.dataset.to; });
    const _w = XRENDER.watch; XRENDER.watch = () => { _w(); saved.render(); if (saved.L.length && Date.now() - saved.at > 50000) saved.load(); }; }

  /* ---------- only the tab on screen refreshes */
  setInterval(() => {
    if (document.hidden) return; const now = Date.now();
    if (route.page === "trending" && !trend.busy && now - trend.at > MIN) trend.load();
    else if (route.page === "token" && route.any && any.c && now - any.at > MIN) { any.refresh(); if (!Array.isArray(any.cv)) any.chart(); }
    else if (route.page === "watch" && saved.L.length && now - saved.at > MIN) saved.load();
  }, 5000);

  const css = document.createElement("style"); css.textContent = `
.qm-bar{display:flex;align-items:center;flex-wrap:wrap;gap:12px 20px;margin:4px 0 16px}
.qm-chains{display:flex;gap:4px;margin-left:auto}.qm-chains button{width:36px;height:36px;display:grid;place-items:center;padding:0;border:0;border-radius:10px;background:none;opacity:.5;cursor:pointer}.qm-chains button:hover{opacity:1}.qm-chains button.on{opacity:1;background:var(--dz-card,#111113);box-shadow:inset 0 0 0 1px #242426}
.qm-list{padding:6px 0}.qm-list.busy{opacity:.55}.qm-list .qm-hit small span{font-size:12px}.qm-wrap{max-height:none!important}.qm-t.busy tbody{opacity:.55}.qm-t th.srt{cursor:pointer}.qm-t th.sorted{color:#fff}.qm-t th:not(:first-child),.qm-t td:not(:first-child){text-align:right}
.qm-coin{display:flex;align-items:center;gap:12px;min-width:0}.qm-coin>div{min-width:0}.qm-coin b{display:block;font-weight:500;color:#fff;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.qm-coin div>span{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--dim);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qm-ic{position:relative;flex:none;width:32px;height:32px;border-radius:50%;background:#1f1f23;display:grid;place-items:center;overflow:hidden;color:#b5b5b8;font-size:13px}.qm-ic::before{content:attr(data-l)}.qm-ic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#1f1f23}.qm-ic.big{width:48px;height:48px;font-size:19px}
.qm-more{display:flex;justify-content:center;margin:0 0 16px}.qm-src{margin:4px 2px 0}.qm-src a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.qm-drop{position:absolute;left:0;right:0;top:calc(100% + 8px);z-index:60;max-height:min(460px,70vh);overflow:auto;padding:6px;border-radius:14px;background:#111113;box-shadow:0 18px 50px rgba(0,0,0,.6),inset 0 0 0 1px #242426}.qm-drop[hidden]{display:none}
.qm-hit{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 14px;border-radius:10px;color:#fff;text-decoration:none}.qm-hit:hover,.qm-hit:focus-visible{background:rgba(255,255,255,.05)}.qm-hit>.mono{text-align:right;flex:none;font-size:13px}.qm-hit small{display:block;font-size:11px;color:var(--dim)}.card>.qm-hit{padding:12px 20px;border-radius:0}
.qm-top{padding:22px 24px!important}.qm-head{display:flex;align-items:center;gap:16px}.qm-nm{flex:1;min-width:0}.qm-nm h2{margin:0 0 4px;font-size:22px;font-weight:500;letter-spacing:-.02em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.qm-nm h2 span{color:var(--dim);font-weight:400;font-size:15px}.qm-nm .sub{display:flex;align-items:center;gap:6px}
.qm-copy{border:0;background:none;color:var(--dim);font-size:12px;cursor:pointer;padding:4px 6px}.qm-copy:hover{color:#fff}.qm-px{text-align:right}.qm-px b{display:block;font-size:26px;font-weight:400;letter-spacing:-.03em}.qm-px span{font-size:13px}
.qm-acts{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 20px}.qm-chh{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px}.qm-moves{display:flex;flex-wrap:wrap;gap:16px;font-size:12.5px;color:var(--dim)}
.qm-v{font-size:13px;color:var(--dim)}.qm-v.up{color:var(--green)}.qm-v.dn{color:var(--red)}.qm-v.amb{color:var(--amber)}.qm-trn img{display:block}
.qm-chk{list-style:none;margin:0 0 12px;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px 24px;font-size:14px}.qm-chk li{display:flex;gap:10px;align-items:baseline;color:#d0d0d3}.qm-chk li::before{flex:none;width:14px;text-align:center;content:"✓";color:var(--green)}.qm-chk .l1::before{content:"!";color:var(--amber)}.qm-chk .l2{color:#fff}.qm-chk .l2::before{content:"✕";color:var(--red)}
@media(max-width:768px){#tokAny .tiles{display:grid!important;grid-template-columns:1fr 1fr!important}.qm-bar{gap:10px 14px}.qm-chains{margin-left:0;width:100%;justify-content:space-between}.qm-chains button{width:42px;height:42px}.qm-top{padding:18px 16px!important}.qm-nm h2{font-size:19px}.qm-nm h2 span{display:none}.qm-px b{font-size:20px}.qm-head{gap:12px}.qm-coin b,.qm-coin div>span{max-width:60vw}.qm-hit .qm-coin div>span,.qm-hit .qm-coin b{max-width:44vw}}`;
  document.head.append(css);

  window.quantMarket = {lookup, enter(q) { if (hits.length && typed === q) return leave(link(hits[0])); if (EVM.test(q)) { clearTimeout(typeT); search.find(q).then(L => L.length ? leave(link(L[0])) : suggest(q), () => suggest(q)); } else { clearTimeout(typeT); suggest(q); } }, get, safety, NETS};
  if (route.page === "trending" || route.page === "token") XRENDER[route.page]();   // opened straight on one of these tabs
  else if (route.page === "watch") XRENDER.watch();
})();
