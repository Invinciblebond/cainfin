/* ============================================================================
 * TRENDING TRADERS (Airdrop page, Elysium and Robinhood Chain). Ranks the chain's
 * coins by USD volume, reads their recent trades and scores the wallets behind
 * them. Each chain keeps its own last scan; the filters are shared.
 *   Data:    Bitquery, through our own backend (/api/market/*, server/api.js),
 *            which holds the key and shares answers between visitors.
 *   Score:   0 to 100 from swaps, number of coins, active time and bursts. It is
 *            an estimate of "trades like a person", not proof.
 *   Sniper:  its latest swaps (3 or 4) all came within a minute.
 *   Bundle:  4+ wallets traded the same coin in the same second (not judged on
 *            coins with over one trade every 2 seconds).
 * Loaded after PumpFunQuant.html's main script and uses its evd, xui,
 * fmt, wlab and esc. Results go to the same Recipients list as the other scanner.
 * ========================================================================== */
(() => {
  "use strict";
  const API = "/api/market/", KEY = "pw.ely.scan", RES = "pw.ely.res", KEEP = 1500, CLUSTER = 4;
  const NETS = ["elysium", "robinhood"];   // Bitquery calls them bid:elysium and bid:robinhood
  const DEF = {target:500, hours:24, top:10, rows:2500, minTrade:1, minVol:1, minSwaps:1, minCoins:1, minSpan:15, minScore:0, noSniper:true, noBundle:true, noSingle:false};
  const ADDR = /^0x[0-9a-f]{40}$/;
  const TTL = 300000;   // answers are reused for 5 minutes
  const num = v => Number(v) || 0;
  const usd = v => "$" + num(v).toLocaleString("en-US", {maximumFractionDigits:v < 100 ? 2 : 0});
  const span = ms => { const m = ms / 60000; return m < 60 ? Math.round(m) + "m" : m < 2880 ? (m / 60).toFixed(1) + "h" : (m / 1440).toFixed(1) + "d"; };

  /* Pure: score and labels of one wallet {n, first, last, coins:Set, times:[ms], bundle, contract} */
  function judge(w) {
    const mins = (w.last - w.first) / 60000, t = w.times, why = []; let s = 50;
    w.sniper = t.length >= 3 && t[t.length - 1] - t[Math.max(0, t.length - 4)] <= 60000;
    if (w.n >= 5) s += 7; if (w.n >= 12) s += 5;
    if (w.coins.size >= 3) s += 12; else if (w.coins.size === 2) s += 6; else { s -= 18; why.push("one coin only"); }
    if (mins >= 60) s += 12; else if (mins >= 15) s += 7; else if (mins < 2 && w.n >= 3) { s -= 15; why.push("all swaps within 2 minutes"); }
    if (w.n >= 5 && mins < 1) { s -= 18; why.push("5+ swaps in a minute"); }
    if (w.sniper) { s -= 30; why.push("rapid burst"); }
    if (w.bundle) { s -= 35; why.push("traded in step with other wallets"); }
    if (w.contract) { s = 0; why.push("contract"); }
    w.score = Math.max(0, Math.min(100, s)); w.why = why; return w;
  }

  const ely = {
    o: Object.assign({}, DEF, lsGet(KEY) || {}), on:false, ctl:null, W:new Map(), tokens:[], st:null, msg:"", cls:"", q:"",
    net:"elysium", key() { return this.net === "elysium" ? RES : RES + "." + this.net; },
    use(net) { this.net = net; this.W = new Map(); this.tokens = []; this.st = null; this.msg = ""; this.cls = ""; this.restore(); },
    save() { lsSet(KEY, this.o); },
    cache:new Map(),
    say(m, cls = "") { this.msg = m; this.cls = cls; this.progress(); },
    wait(ms, S) { return new Promise((ok, no) => { const t = setTimeout(() => { S.removeEventListener("abort", off); ok(); }, ms), off = () => { clearTimeout(t); no(new Error("stopped")); }; if (S.aborted) return off(); S.addEventListener("abort", off, {once:true}); }); },
    /* ---------- backend: a rate limit is a pause and not an error */
    async pause(secs, S) {
      const until = Date.now() + secs * 1000, m = this.msg;
      while (Date.now() < until) { this.say(`The data source allows a few requests a minute. Continuing in ${Math.ceil((until - Date.now()) / 1000)} s…`); await this.wait(1000, S); }
      this.say(m);
    },
    async ask(path, S) {
      const hit = this.cache.get(path); if (hit && Date.now() - hit.at < TTL) return hit.data;
      for (let k = 0; ; k++) {
        const c = new AbortController(), off = () => c.abort(), tm = setTimeout(off, 45000); let r, j; S.addEventListener("abort", off);
        try { r = await fetch(API + path, {signal:c.signal}); j = await r.json().catch(() => null); }
        catch { if (S.aborted) throw new Error("stopped"); throw new Error("Couldn't reach the server. Try again."); }
        finally { clearTimeout(tm); S.removeEventListener("abort", off); }
        if (r.ok && j) { for (const [q, v] of this.cache) if (Date.now() - v.at >= TTL) this.cache.delete(q); this.cache.set(path, {at:Date.now(), data:j}); return j; }
        if (r.status !== 429 || k >= 4) throw new Error(j?.error || "The server didn't answer correctly. Try again later.");
        await this.pause(Math.min(90, Math.max(2, num(r.headers.get("Retry-After")) || 30)), S);
      }
    },
    /* coins by USD volume -> [{address, symbol, name, volumeUsd, pairs}] */
    async trending(hours, S) { return ((await this.ask(`trending?net=${this.net}&hours=${num(hours)}`, S)).tokens || []).filter(t => ADDR.test(t.address)); },
    /* latest trades of one coin -> [[trader, unixMs, usd, txHash]] */
    async trades(t, hours, count, S) { return (await this.ask(`trades?net=${this.net}&token=${t.address}&hours=${num(hours)}&count=${Math.min(500, Math.ceil(count / 50) * 50)}`, S)).trades || []; },
    /* ---------- trades -> wallets */
    take(tok, trades) {
      const seen = new Set(), sec = new Map(), min = num(this.o.minTrade);
      for (const [a, at, v, h] of trades) {
        if (!/^0x[0-9a-f]{40}$/.test(a)) continue;
        this.st.rows++; let g = sec.get(at); if (!g) sec.set(at, g = new Set()); g.add(a);   // block times are whole seconds
        if (v < min || (h && seen.has(h + a))) continue; if (h) seen.add(h + a);
        let w = this.W.get(a); if (!w) this.W.set(a, w = {a, n:0, usd:0, max:0, first:at, last:at, coins:new Set(), times:[], bundle:false, contract:false});
        w.n++; w.usd += v; w.max = Math.max(w.max, v); w.first = Math.min(w.first, at); w.last = Math.max(w.last, at); w.coins.add(tok.symbol || fmt.short(tok.address)); w.times.push(at); this.st.swaps++;
      }
      const T = [...sec.keys()], busy = trades.length / Math.max(1, (Math.max(...T) - Math.min(...T)) / 1000) > 0.5;   // on very busy coins wallets share a second by chance
      if (!busy) for (const g of sec.values()) if (g.size >= CLUSTER) for (const a of g) { const w = this.W.get(a); if (w) w.bundle = true; }
      tok.traders = new Set(trades.map(t => t[0])).size;
      for (const w of this.W.values()) { w.times.sort((x, y) => x - y); judge(w); }
    },
    passes(w, own) {
      const o = this.o;
      return !w.contract && !own.has(w.a) && w.usd >= num(o.minVol) && w.n >= num(o.minSwaps) && w.coins.size >= num(o.minCoins) && (w.last - w.first) / 60000 >= num(o.minSpan) && w.score >= num(o.minScore)
        && !(o.noSniper && w.sniper) && !(o.noBundle && w.bundle) && !(o.noSingle && w.coins.size < 2);
    },
    good() { const own = this.own(); return [...this.W.values()].filter(w => this.passes(w, own)).sort((a, b) => b.score - a.score || b.n - a.n || b.last - a.last); },
    own() { const s = new Set(evd.wallets.map(w => w.address.toLowerCase())); try { const a = localStorage.getItem("cain_address"); if (a) s.add(a.toLowerCase()); } catch {} return s; },
    target() { return Math.max(1, Math.min(5000, Math.floor(num(this.o.target)) || 500)); },
    picked() { return this.good().slice(0, this.target()); },
    /* traders are transaction signers, so contracts are rare; the live chain settles it */
    async contracts(S) {
      const L = this.picked(); if (!L.length) return;
      this.say(`Checking ${L.length.toLocaleString()} wallets on ${EVM_CHAINS[this.net].name}…`);
      const own = String(evd.o.rpc[this.net] || "").trim(), url = /^https:\/\/\S+$/.test(own) ? own : EVM_CHAINS[this.net].rpc;
      for (let todo = L, k = 0; todo.length; k++) {   // 20 at a time; the public RPC refuses part of a batch when busy, so those are asked again
        if (k >= 5) { this.st.unk = todo.length; break; }
        const left = [];
        for (let i = 0; i < todo.length; i += 20) {
          const part = todo.slice(i, i + 20); let j = null;
          try { j = await (await fetch(url, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(part.map((w, id) => ({jsonrpc:"2.0", id, method:"eth_getCode", params:[w.a, "latest"]}))), signal:S})).json(); } catch { if (S.aborted) throw new Error("stopped"); }
          const got = new Map((Array.isArray(j) ? j : []).map(x => [x.id, x.result]));
          part.forEach((w, id) => { const c = got.get(id); if (typeof c !== "string") return left.push(w); w.contract = !(c === "0x" || /^0xef0100/i.test(c)); judge(w); });   // 0xef0100 = an EIP-7702 wallet, still a wallet
          await this.wait(400 + 600 * k, S);
        }
        todo = left;
      }
    },
    async start() {
      if (this.on) return this.ctl.abort();
      this.read(); this.on = true; const S = (this.ctl = new AbortController()).signal, o = this.o;
      this.W.clear(); this.tokens = []; this.st = {i:0, n:0, rows:0, swaps:0, unk:0, at:Date.now()}; this.say(`Ranking ${EVM_CHAINS[this.net].name} coins by volume…`); this.render();
      try {
        this.tokens = (await this.trending(o.hours, S)).slice(0, o.top); this.st.n = this.tokens.length;
        if (!this.tokens.length) throw new Error("No coins came back for this time window. Try a longer one.");
        const per = Math.max(50, Math.min(500, Math.ceil(o.rows / this.tokens.length)));
        for (const t of this.tokens) {
          this.say(`Reading trades of ${t.symbol || fmt.short(t.address)}…`);
          this.take(t, await this.trades(t, o.hours, per, S)); this.st.i++; this.render();
          if (this.good().length >= this.target()) break;
        }
        await this.contracts(S);
        const n = this.good().length;
        this.say(`Done: ${n.toLocaleString()} wallets pass the filters.` + (n < this.target() ? " More coins, more trades or looser filters find more." : ""), "up");
      } catch (e) { this.say(S.aborted ? "Stopped. The wallets found so far are kept." : e.message, S.aborted ? "" : "dn"); }
      this.on = false; this.store(); this.render();
    },
    /* ---------- the last scan survives a reload; kept small because the sender's job shares this storage */
    store() {
      const L = [...this.W.values()].sort((a, b) => b.score - a.score || b.n - a.n).slice(0, KEEP);
      lsSet(this.key(), {v:1, st:this.st, tokens:this.tokens, w:L.map(w => [w.a, w.n, +w.usd.toFixed(2), +w.max.toFixed(2), w.first, w.last, [...w.coins], w.times.slice(-4), +w.bundle, +w.contract])});
    },
    restore() {
      const s = lsGet(this.key()); if (!s || s.v !== 1 || !Array.isArray(s.w)) return;
      this.st = s.st; this.tokens = s.tokens || []; for (const r of s.w) this.W.set(r[0], judge({a:r[0], n:r[1], usd:r[2], max:r[3], first:r[4], last:r[5], coins:new Set(r[6]), times:r[7], bundle:!!r[8], contract:!!r[9]}));
      this.msg = `From your last scan, ${new Date(s.st.at).toLocaleString()}.`;
    },
    /* ---------- output */
    async add() {
      try { await evd.load(); } catch (e) { return this.say(e.message, "dn"); }
      const have = new Set(evd.parseList(evd.listText()).rows.map(r => r.a.toLowerCase())), P = this.picked(), N = P.filter(w => !have.has(w.a)), cur = evd.listText().trim();
      if (N.length) { $("evList").value = (cur ? cur + "\n" : "") + N.map(w => evd.E.checksum(w.a)).join("\n"); evd.listChanged(); }
      this.say(`${N.length.toLocaleString()} added to Recipients${P.length > N.length ? `, ${(P.length - N.length).toLocaleString()} were already there` : ""}.`, "up");
    },
    csv() {
      const q = s => `"${String(s).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;   // coin names are untrusted: no spreadsheet formulas
      wlab.download(`${this.net}-traders-${wlab.stamp()}.csv`, "address,score,swaps,coins,usd_volume,max_trade_usd,first_seen,last_seen,active_minutes,flags,coin_names\n" + this.good().map(w => [w.a, w.score, w.n, w.coins.size, w.usd.toFixed(2), w.max.toFixed(2), new Date(w.first).toISOString(), new Date(w.last).toISOString(), Math.round((w.last - w.first) / 60000), q(w.why.join("; ")), q([...w.coins].join(" "))].join(",")).join("\n"), "text/csv");
    },
    /* ---------- card */
    NUM: [["target", "Stop at", "wallets", 1], ["minTrade", "Smallest swap counted", "USD", 0], ["minVol", "Wallet volume, at least", "USD", 0]],
    SEL: [["hours", "Traded in the last", [[1, "1 hour"], [6, "6 hours"], [24, "24 hours"], [72, "3 days"], [168, "7 days"]]], ["top", "Trending coins", [[10, "Top 10"], [20, "Top 20"], [30, "Top 30"], [50, "Top 50"]]], ["rows", "Trades to read", [[1000, "1,000"], [2500, "2,500"], [5000, "5,000"]]],
      ["minSwaps", "Swaps, at least", [1, 2, 3, 5, 10].map(n => [n, n + "+"])], ["minCoins", "Different coins, at least", [1, 2, 3, 5].map(n => [n, n + "+"])], ["minSpan", "Active for, at least", [[0, "Any"], [5, "5 minutes"], [15, "15 minutes"], [60, "1 hour"], [360, "6 hours"]]], ["minScore", "Score, at least", [[0, "Any"], [35, "35"], [45, "45"], [55, "55"], [65, "65"], [75, "75"]]]],
    CHK: [["noSniper", "Leave out snipers", "Wallets whose latest swaps all came within a minute."], ["noBundle", "Leave out bundles", "Wallets that traded a coin in the same second as 3 or more others."], ["noSingle", "Leave out one-coin wallets", "Keeps only wallets seen in 2 or more trending coins."]],
    RESCAN: ["hours", "top", "rows", "minTrade"],
    build() {
      const c = document.createElement("div"); c.className = "card"; c.id = "elyCard";
      const n = ([k, l, u, m]) => `<div class="fld"><label for="ely_${k}">${l}</label><div class="in"><input id="ely_${k}" type="number" min="${m}" step="any"><span class="u">${u}</span></div></div>`;
      const s = ([k, l, L]) => `<div class="fld"><label for="ely_${k}">${l}</label><div class="in"><select id="ely_${k}">${L.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div></div>`;
      c.innerHTML = `<style>
#p-airdrop.evm #elyCard{display:none}#p-airdrop.evm.ely #elyCard{display:block}
#elyCard .fld select{flex:1;min-width:0;width:100%;background:transparent;border:0;outline:none;padding:7px 0;font-family:var(--mono);font-size:13px;color:#fff}#elyCard .fld select option{background:#16161a;color:#fff}
</style><div class="card-h"><h2>Trending traders</h2><span class="sub">wallets trading <span class="evName">Elysium</span>'s highest-volume coins, scored</span><div class="spacer"></div><button class="btn primary" id="elyGo">Scan</button></div>
<div class="card-b"><div class="fgrid">${n(this.NUM[0])}${this.SEL.slice(0, 3).map(s).join("")}${this.NUM.slice(1).map(n).join("")}${this.SEL.slice(3).map(s).join("")}</div>
<div class="ad-srcs">${this.CHK.map(([k, t, d]) => `<label class="ad-src"><input type="checkbox" id="ely_${k}"><div><b>${t}</b><span>${d}</span></div></label>`).join("")}</div>
<div id="elyProg" aria-live="polite"></div>
<p class="note">The score estimates how much a wallet trades like a person. It can't prove it: a careful bot, or one person with many wallets, can still score well.</p>
<div class="wl-row" style="margin-top:12px"><button class="btn primary" id="elyAdd">Add to recipients</button><button class="btn" id="elyCopy">Copy addresses</button><button class="btn" id="elyCsv">Download CSV</button><button class="btn" id="elyClear">Clear results</button><input type="search" class="xin" id="elyQ" aria-label="Search wallet" placeholder="Search wallet 0x…" spellcheck="false" autocomplete="off" style="flex:1;min-width:160px"></div>
<details style="margin-top:12px"><summary class="sub">Coins scanned</summary><div class="tablewrap" id="elyCoins" style="max-height:300px;min-height:0;margin-top:8px"></div></details>

</div><div class="tablewrap" id="elyList" style="max-height:420px;min-height:0"></div>`;
      $("esCard").after(c);
      for (const k of Object.keys(DEF)) { const el = $("ely_" + k); if (el.type === "checkbox") el.checked = !!this.o[k]; else el.value = this.o[k]; el.onchange = () => { this.read(); if (this.st && !this.on && this.RESCAN.includes(k)) this.say("Press Scan to apply that."); this.render(); }; }
      $("elyGo").onclick = () => this.start(); $("elyAdd").onclick = () => this.add(); $("elyCsv").onclick = () => this.csv();
      $("elyCopy").onclick = () => { const P = this.picked(); navigator.clipboard.writeText(P.map(w => w.a).join("\n")).then(() => this.say(`${P.length.toLocaleString()} addresses copied.`, "up"), () => this.say("The browser blocked the clipboard. Use Download CSV.", "dn")); };
      $("elyClear").onclick = () => { this.W.clear(); this.tokens = []; this.st = null; this.msg = ""; try { localStorage.removeItem(this.key()); } catch {} this.render(); };
      $("elyQ").oninput = e => { this.q = e.target.value.trim().toLowerCase(); this.render(); };
    },
    read() { for (const k of Object.keys(DEF)) { const el = $("ely_" + k); this.o[k] = el.type === "checkbox" ? el.checked : Math.max(0, num(el.value)); } this.o.target = this.target(); this.save(); },
    progress() {
      const st = this.st, el = $("elyProg"); if (!el) return; if (!st) { el.innerHTML = this.msg ? `<div class="ad-line ${this.cls}">${esc(this.msg)}</div>` : ""; return; }
      const n = this.good().length, all = [...this.W.values()];
      el.innerHTML = `<div class="ad-bar"><i style="width:${(this.on ? Math.max(st.n ? st.i / st.n : 0, Math.min(1, n / this.target())) * 100 : 100).toFixed(1)}%"></i></div><div class="ad-kpis"><span><b>${n.toLocaleString()}</b>pass the filters</span><span><b>${all.length.toLocaleString()}</b>wallets found</span><span><b>${st.swaps.toLocaleString()}</b>swaps counted</span><span><b>${st.i}/${st.n}</b>coins read</span><span><b>${all.filter(w => w.sniper).length}</b>snipers</span><span><b>${all.filter(w => w.bundle).length}</b>in bundles</span></div>`
        + `<div class="ad-line ${this.cls}">${esc(this.msg)}</div>` + (st.unk ? `<div class="ad-line amb">${st.unk} wallets couldn't be checked for being a contract.</div>` : "");
    },
    render() {
      if (!$("elyCard")) return; const here = NETS.includes(evd.chain); $("p-airdrop").classList.toggle("ely", here);
      if (this.on && evd.chain !== this.net) return this.ctl.abort();   // start() renders again once it has stopped and saved
      if (!here) return; if (evd.chain !== this.net) this.use(evd.chain);
      this.progress(); const G = this.good(), L = this.q ? G.filter(w => w.a.includes(this.q)) : G, X = EVM_CHAINS[this.net];
      $("elyGo").textContent = this.on ? "Stop" : "Scan"; $("elyGo").classList.toggle("primary", !this.on); this.RESCAN.forEach(k => $("ely_" + k).disabled = this.on);
      ["elyAdd", "elyCsv", "elyCopy"].forEach(i => $(i).disabled = !G.length || this.on); $("elyClear").disabled = !this.st || this.on;
      $("elyCoins").innerHTML = xui.table(["Coin", "Contract", "Volume", "Traders read"], this.tokens.map(t => `<tr><td>${esc(t.symbol || t.name)}</td><td class="mono"><a href="${X.exp}/token/${esc(t.address)}" target="_blank" rel="noopener">${esc(fmt.short(t.address))} ↗</a></td><td class="mono">${usd(t.volumeUsd)}</td><td class="mono">${t.traders ?? "-"}</td></tr>`), "Press Scan to list them.");
      $("elyList").innerHTML = !this.st ? "" : xui.table(["Wallet", "Score", "Swaps", "Coins", "Volume", "Active", "Last swap", ""], L.slice(0, 200).map(w => `<tr title="${esc(w.why.join(", "))}"><td class="mono"><a href="${X.exp}/address/${w.a}" target="_blank" rel="noopener">${fmt.short(w.a)} ↗</a></td><td class="mono">${w.score}</td><td class="mono">${w.n}</td><td>${esc([...w.coins].slice(0, 3).join(", "))}${w.coins.size > 3 ? ` +${w.coins.size - 3}` : ""}</td><td class="mono">${usd(w.usd)}</td><td class="mono">${span(w.last - w.first)}</td><td class="mono">${fmt.age(Math.max(0, Date.now() - w.last) / 1000)} ago</td><td>${w.bundle ? '<span class="tag y">bundle</span>' : w.sniper ? '<span class="tag y">sniper</span>' : w.score >= 65 ? '<span class="tag ok">human-like</span>' : '<span class="tag no">unsure</span>'}</td></tr>`), this.on ? "Reading trades…" : "No wallet passes these filters.") + (L.length > 200 ? `<div class="empty">Best 200 of ${L.length.toLocaleString()} shown. Add and Copy take the best ${this.target().toLocaleString()}; CSV has all of them.</div>` : "");
    },
  };

  delete ely.o.url; try { localStorage.removeItem("pw.ely.token"); } catch {}   // settings of earlier versions
  ely.build(); ely.restore(); ely.render(); window.elyScan = ely;
  { const _r = XRENDER.airdrop; XRENDER.airdrop = () => { _r(); ely.render(); }; }
  document.addEventListener("chainchange", e => { if (e.detail.page !== "airdrop") return; ely.render(); });
})();
