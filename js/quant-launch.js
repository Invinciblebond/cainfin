/* ============================================================================
 * LAUNCH A COIN ON ANY LAUNCHPAD (Launch tab). One form for every pad; the
 * pump.fun bulk studio stays available as its own choice.
 *   Solana (pump.fun, Bonk, Stonkfun): built here with the page's own `txb`,
 *     dry-run on a live node, signed by a Solana wallet (Wallet Standard) or by
 *     a wallet loaded in My wallets. The new coin's key is made in this tab.
 *   EVM: js/vendor/launch-kit.js (viem + Clanker SDK, loaded when first needed)
 *     builds and dry-runs the call; the visitor's browser wallet signs and sends.
 *   Images go to /api/pin, our own backend. Flap and Four.meme only show coins
 *     whose image sits on their own servers, so those two upload there.
 *   Every launch is reported to /api/launches, which checks it on-chain and lists
 *   it under "Token Launches on Cain" on the home page.
 *   Nothing is sent before the review step, and every launch that fails its dry
 *   run stops there.
 * Loaded after PumpFunQuant.html's main script.
 * ========================================================================== */
(() => {
  "use strict";
  const IDS = {robinhood:4663, base:8453, bsc:56, elysium:99901, arc:5042}, SYM = {solana:"SOL", robinhood:"ETH", base:"ETH", bsc:"BNB", elysium:"HYPE", arc:"USDC"};
  const T5 = [1, 2, 3, 5, 10], T0 = [0, 1, 2, 3, 5, 10];
  const PADS = {   // fee: choices for the trade fee in %; up: who hosts the image
    pump:   {name:"pump.fun", chains:["solana"], d:"The biggest Solana launchpad"},
    bonk:   {name:"Bonk", chains:["solana"], d:"letsbonk.fun, on Raydium LaunchLab"},
    stonk:  {name:"Stonkfun", chains:["solana"], d:"On Raydium LaunchLab"},
    clanker:{name:"Clanker", chains:["base", "robinhood", "bsc", "elysium", "arc"], fee:T5, d:"Trades on Uniswap from the first second"},
    four:   {name:"Four.meme", chains:["bsc"], up:"four", d:"The biggest BNB Chain launchpad"},
    flap:   {name:"Flap", chains:["bsc", "robinhood", "base"], fee:T5, up:"flap", d:"Bonding curve with a creator fee"},
    genius: {name:"Genius", chains:["bsc"], fee:T0, d:"Bonding curve with an optional creator fee"},
    pons:   {name:"Pons", chains:["robinhood"], fee:T0, d:"Bonding curve with an optional creator fee"},
    bags:   {name:"Bags", chains:["robinhood"], d:"Creators earn from every trade"},
    montra: {name:"Montra", chains:["elysium"], fee:T5, d:"Elysium's busiest launchpad"},
    argus:  {name:"Argus", chains:["arc"], fee:[1, 2, 3, 5, 9], d:"Paired with USDC"},
    bulk:   {name:"Bulk studio", chains:["solana"], d:"Many pump.fun coins at once"},
  };
  const el = $("p-launch"), box = document.createElement("div"); box.className = "lp"; box.id = "lpRoot"; el.prepend(box);
  const keep = lsGet("pw.lp") || {}, S = {pad:PADS[keep.pad] ? keep.pad : "pump", chain:null, f:{name:"", symbol:"", description:"", twitter:"", telegram:"", website:"", buy:"", tax:null, ...(keep.f || {})}, img:null, w:{}, stage:"form", note:"", cls:"", busy:false, plan:null, up:null, log:Array.isArray(lsGet("pw.lpLog")) ? lsGet("pw.lpLog") : []};
  S.chain = PADS[S.pad].chains.includes(keep.chain) ? keep.chain : PADS[S.pad].chains[0];
  const P = () => PADS[S.pad], sol = () => S.chain === "solana", save = () => lsSet("pw.lp", {pad:S.pad, chain:S.chain, f:S.f}), kind = () => sol() ? "sol" : "evm", W = () => S.w[kind()];
  const say = (t, cls = "") => { S.note = t; S.cls = cls; const n = $("lpNote"); if (n) { n.textContent = t; n.className = "lp-note " + cls; } };
  const n6 = v => { const x = Number(v); return x === 0 ? "0" : x < .0001 ? "under 0.0001" : x.toLocaleString("en-US", {maximumFractionDigits:x < 1 ? 5 : 4}); };

  const about = v => (n6(v).startsWith("under") ? "" : "about ") + n6(v);

  /* ======================================================================== BROWSER WALLETS */
  const evmW = new Map();   // EIP-6963: every installed wallet introduces itself
  window.addEventListener("eip6963:announceProvider", e => { const d = e.detail; if (d?.info?.uuid && d.provider?.request) evmW.set(d.info.uuid, {name:String(d.info.name).slice(0, 30), icon:/^data:image\//.test(d.info.icon) ? d.info.icon : "", p:d.provider}); });
  const evmList = () => { const L = [...evmW.values()]; return L.length || !window.ethereum ? L : [{name:"Browser wallet", icon:"", p:window.ethereum}]; };
  const solW = [];          // Wallet Standard: the same idea on Solana
  const reg = (...ws) => { for (const w of ws) if (w?.features?.["solana:signTransaction"] && w.features["standard:connect"] && !solW.includes(w)) solW.push(w); return () => {}; };
  window.addEventListener("wallet-standard:register-wallet", e => { try { e.detail({register:reg}); } catch {} });
  function discover() { window.dispatchEvent(new Event("eip6963:requestProvider")); try { window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", {detail:{register:reg}})); } catch {} }
  const loaded = () => launch.wallets().filter(w => w.trading ? !w.locked : w.bytes);

  async function connect(i) {
    if (sol()) {
      if (String(i).startsWith("my:")) { const a = i.slice(3); S.w.sol = {address:a, name:"My wallets", sign:async m => ({message:m, sig:await (await launch.signer(a))(m)})}; return; }
      const w = solW[i], r = await w.features["standard:connect"].connect(), acc = (r?.accounts || w.accounts || []).find(a => a.chains?.some(c => c.startsWith("solana:"))) || r?.accounts?.[0]; if (!acc || !isAddr(acc.address)) throw new Error("The wallet shared no Solana address.");
      S.w.sol = {address:acc.address, name:String(w.name).slice(0, 30), sign:async m => {   // the wallet signs first; some add a safety instruction, so its version of the message is the one that counts
        const wire = txb.wire(m, Array.from({length:m[0]}, () => new Uint8Array(64))), [o] = await w.features["solana:signTransaction"].signTransaction({account:acc, transaction:wire, chain:"solana:mainnet"}), b = new Uint8Array(o.signedTransaction);
        return {message:b.slice(1 + 64 * b[0]), sig:b.slice(1, 65)};
      }};
      return;
    }
    const w = evmList()[i], [a] = await w.p.request({method:"eth_requestAccounts"}); if (!/^0x[0-9a-fA-F]{40}$/.test(a || "")) throw new Error("The wallet shared no address.");
    S.w.evm = {address:a, name:w.name, p:w.p};
    if (!w.hooked) { w.hooked = true; w.p.on?.("accountsChanged", A => { if (S.w.evm?.p !== w.p || S.busy) return; if (A[0]) S.w.evm.address = A[0]; else delete S.w.evm; if (S.stage === "review") S.stage = "form"; render(); }); }
  }
  async function onChain(p) {
    const id = IDS[S.chain], hex = "0x" + id.toString(16), C = (await kit()).CHAINS[id];
    if (parseInt(await p.request({method:"eth_chainId"}), 16) === id) return;
    say(`Switch to ${C.name} in your wallet…`);
    try { await p.request({method:"wallet_switchEthereumChain", params:[{chainId:hex}]}); }
    catch (e) { if (e.code === 4001) throw e; await p.request({method:"wallet_addEthereumChain", params:[{chainId:hex, chainName:C.name, nativeCurrency:{name:C.sym, symbol:C.sym, decimals:18}, rpcUrls:[C.rpc], blockExplorerUrls:[C.exp]}]}); }
    if (parseInt(await p.request({method:"eth_chainId"}), 16) !== id) throw new Error(`Your wallet is still on another network. Switch it to ${C.name}.`);
  }
  let kitP; const kit = () => kitP ||= new Promise((ok, no) => { const s = document.createElement("script"); s.src = "/js/vendor/launch-kit.js"; s.onload = () => window.CainLaunchKit ? ok(window.CainLaunchKit) : no(new Error("The launch tools didn't load.")); s.onerror = () => { kitP = null; s.remove(); no(new Error("The launch tools didn't load. Check your connection.")); }; document.head.append(s); });

  /* ======================================================================== UPLOADS */
  const api = async (path, init) => { let r; try { r = await fetch("/api/" + path, init); } catch { throw new Error("Couldn't reach the server. Check your connection."); } const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error(j?.error || "The upload service isn't available right now."); return j; };
  const jpost = (path, body, h = {}) => api(path, {method:"POST", headers:{"Content-Type":"application/json", ...h}, body:JSON.stringify(body)});
  async function pin(d, file, pump) {   // also used by the bulk studio
    const fd = new FormData(); fd.append("image", file, "image"); for (const k of ["name", "symbol", "description", "twitter", "telegram", "website"]) fd.append(k, String(d[k] || "").trim()); if (pump) fd.append("pump", "1");
    return api("pin", {method:"POST", body:fd});
  }
  async function upload(f) {
    const k = JSON.stringify([P().up || "pin", S.pad === "pump", f.name, f.symbol, f.description, f.twitter, f.telegram, f.website, S.img.id, P().up === "four" ? f.buy + W().address : ""]); if (S.up?.k === k) return S.up.v; let v;
    if (P().up === "flap") {
      say("Uploading to Flap…"); const fd = new FormData();
      fd.append("operations", JSON.stringify({query:"mutation Create($file: Upload!, $meta: MetadataInput!) { create(file: $file, meta: $meta) }", variables:{file:null, meta:{website:f.website || null, twitter:f.twitter || null, telegram:f.telegram || null, description:f.description, creator:"0x0000000000000000000000000000000000000000"}}})); fd.append("map", '{"0":["variables.file"]}'); fd.append("0", S.img.file, S.img.file.name);
      let j; try { j = await (await fetch("https://funcs.flap.sh/api/upload", {method:"POST", body:fd})).json(); } catch { throw new Error("Flap's upload service didn't answer. Try again."); }
      const cid = j?.data?.create; if (!/^[A-Za-z0-9]{40,80}$/.test(cid || "")) throw new Error("Flap refused the upload" + (j?.errors?.[0]?.message ? ": " + String(j.errors[0].message).slice(0, 140) : "."));
      v = {cid, image:(await Promise.race([pin(f, S.img.file).catch(() => null), sleep(10000)]))?.image || ""};   // Flap gives no image link: this copy is for Cain's home page
    } else if (P().up === "four") {
      const w = W(); say("Sign in to Four.meme in your wallet. This signature costs nothing.");
      if (!S.four || S.four.a !== w.address) { const n = (await jpost("four/nonce", {address:w.address})).data, sig = await w.p.request({method:"personal_sign", params:["0x" + [...enc("You are sign in Meme " + n)].map(b => b.toString(16).padStart(2, "0")).join(""), w.address]}); S.four = {a:w.address, t:(await jpost("four/login", {address:w.address, signature:sig})).data}; }
      const h = {"X-Four-Session":S.four.t}, fd = new FormData(); fd.append("file", S.img.file, "image"); say("Uploading to Four.meme…");
      try { const imgUrl = (await api("four/upload", {method:"POST", headers:h, body:fd})).data; v = {four:(await jpost("four/create", {name:f.name, symbol:f.symbol, description:f.description, website:f.website, twitter:f.twitter, telegram:f.telegram, buy:f.buy, imgUrl}, h)).data, image:imgUrl}; }
      catch (e) { S.four = null; throw e; }
      if (!v.four?.createArg || !v.four.signature) throw new Error("Four.meme sent an incomplete answer. Try again.");
      return v;   // signed for one launch: never reused
    } else { say("Uploading the image…"); v = await pin(f, S.img.file, S.pad === "pump"); }
    S.up = {k, v}; return v;
  }

  /* ======================================================================== RAYDIUM LAUNCHLAB (Bonk, Stonkfun) */
  const LL = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", META = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s", RENT = "SysvarRent111111111111111111111111111111111", LL_CFG = "6s1xP3hpbAfFoNtUNF8mfHsjr2Bd97JxFJRWLbL6aHuX";
  const LL_PLAT = {bonk:"FfYek5vEz23cMkWsdJwG2oa6EphsvXSHrGpdALN4g6W1", stonk:"4E876qZTE9FJMrBzgVtBrSrzz2TLivB5Y5QXPjB4gZL7"};
  const LL_ERR = {6000:"The launchpad isn't approving launches right now.", 6003:"The launchpad changed its launch rules. This page needs an update.", 6004:"The price moved too far.", 6014:"The launchpad changed its settings. This page needs an update.", 6022:"The launchpad isn't open to launches from other sites.", 6023:"The launchpad isn't open to launches from other sites."};
  let stonkAt = 0;   // Stonkfun says its platform id can change: ask before building, keep the known one if it doesn't answer
  async function platform(pad) {
    if (pad === "stonk" && Date.now() - stonkAt > 600000) try { const j = await (await fetch("https://stonkfun.xyz/api/public/v1/launchlab/platforms", {signal:AbortSignal.timeout(6000)})).json(), d = j?.data; if (d?.programId === LL && isAddr(d.platform?.standard)) { LL_PLAT.stonk = d.platform.standard; stonkAt = Date.now(); } } catch {}
    return LL_PLAT[pad];
  }
  async function labIxs(pad, user, mint, f, lamports, o = {}) {
    const c22 = pad === "stonk", prog = c22 ? TOKEN_2022 : TOKEN_PROGRAM_ID, plat = await platform(pad), B = b58pk, str = s => { const b = enc(s), l = new Uint8Array(4); new DataView(l.buffer).setUint32(0, b.length, true); return txb.cat(l, b); };
    const [auth, pool, ev] = await Promise.all([pda([enc("vault_auth_seed")], LL), pda([enc("pool"), B(mint), B(WSOL)], LL), pda([enc("__event_authority")], LL)]);
    const [allow, rule, bv, qv, md, ata, wsol, pv, cv] = await Promise.all([pda([enc("platform_allow_config"), B(plat), B(LL_CFG)], LL), pda([enc("platform_curve_rule"), B(plat), B(LL_CFG)], LL), pda([enc("pool_vault"), B(pool), B(mint)], LL), pda([enc("pool_vault"), B(pool), B(WSOL)], LL), pda([enc("metadata"), B(META), B(mint)], META), txb.ata(user, mint, prog), txb.ata(user, WSOL, TOKEN_PROGRAM_ID), pda([B(plat), B(WSOL)], LL), pda([B(user), B(WSOL)], LL)]);
    const data = txb.cat(new Uint8Array(c22 ? [37, 190, 126, 222, 44, 154, 171, 17] : [67, 153, 175, 39, 218, 16, 38, 32]), new Uint8Array([6]), str(f.name), str(f.symbol), str(f.uri),
      new Uint8Array([0]), txb.u64(1000000000000000n), txb.u64(793100000000000n), txb.u64(85000000000n), new Uint8Array([1]), txb.u64(0), txb.u64(0), txb.u64(0), new Uint8Array(c22 ? [0, 0] : [0]));
    const ixs = [txb.cuLimit(o.cu || 400000)]; if (o.prio) ixs.push(txb.cuPrice(Math.max(1, Math.floor(o.prio * 1e6 / (o.cu || 400000)))));
    ixs.push({p:LL, d:data, k:[[user, 1, 1], [user, 0, 0], [LL_CFG, 0, 0], [plat, 0, 0], [auth, 0, 0], [pool, 0, 1], [mint, 1, 1], [WSOL, 0, 0], [bv, 0, 1], [qv, 0, 1], ...(c22 ? [] : [[md, 0, 1]]), [prog, 0, 0], [TOKEN_PROGRAM_ID, 0, 0], ...(c22 ? [] : [[META, 0, 0]]), [SYS, 0, 0], ...(c22 ? [] : [[RENT, 0, 0]]), [ev, 0, 0], [LL, 0, 0], ...(c22 ? [[allow, 0, 0], [rule, 0, 0]] : [])]});   // the last two: the pad's own allowlist and curve rule. Bonk uses neither, and its transaction has no room to spare
    if (lamports > 0n) ixs.push(txb.ataIdem(user, ata, user, mint, prog), txb.ataIdem(user, wsol, user, WSOL, TOKEN_PROGRAM_ID), txb.transfer(user, wsol, lamports), txb.syncNative(wsol),
      {p:LL, d:txb.cat(new Uint8Array([250, 234, 13, 123, 213, 156, 19, 236]), txb.u64(lamports), txb.u64(o.min || 1n), txb.u64(0)), k:[[user, 1, 1], [auth, 0, 0], [LL_CFG, 0, 0], [plat, 0, 0], [pool, 0, 1], [ata, 0, 1], [wsol, 0, 1], [bv, 0, 1], [qv, 0, 1], [mint, 0, 0], [WSOL, 0, 0], [prog, 0, 0], [TOKEN_PROGRAM_ID, 0, 0], [ev, 0, 0], [LL, 0, 0], [SYS, 0, 0], [pv, 0, 1], [cv, 0, 1]]},
      txb.closeAccount(wsol, user, user));
    return {ixs, ata};
  }
  async function solIxs(user, mint, f, lam, o = {}) {
    if (S.pad !== "pump") return labIxs(S.pad, user, mint, f, lam, o);
    return {ixs:await txb.buildCreate({mint, user, creator:user, name:f.name, symbol:f.symbol, uri:f.uri, mayhem:false, holderReward:false}, lam, {cuLimit:o.cu, prioLamports:o.prio, minOut:o.min}), ata:lam > 0n ? await txb.ata(user, mint, TOKEN_2022) : null};
  }
  const solWhy = s => { const m = /custom program error: 0x([0-9a-f]+)/i.exec((s.logs || []).filter(l => l.startsWith("Program " + LL)).join("\n")), t = m && LL_ERR[parseInt(m[1], 16)]; return t || s.error; };

  /* ======================================================================== TOKEN LAUNCHES ON CAIN (home page)
   * The server only lists coins made here. Proof on Solana: the new coin's key signs the report. On EVM: the
   * launch call is registered before it is sent. Reports wait in this browser until the server has seen the
   * launch on-chain, so closing the tab early doesn't lose one. None of this can stop a launch. */
  const sent = () => { const q = lsGet("pw.lpSend"); return Array.isArray(q) ? q : []; }; let flushing = false, flushT, wait = 3000;
  const later = ms => { clearTimeout(flushT); flushT = setTimeout(flush, ms); };
  async function flush() {
    if (flushing) return; flushing = true;
    for (const x of sent()) {
      let s = 0; try { s = (await fetch("/api/launches", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(x.r)})).status; } catch {}
      const over = s === 200 || s === 400 || s === 422 || x.n >= 30, q = sent(), y = q.find(z => z.r.tx === x.r.tx); if (y) y.n++;   // 400 and 422: refused for good
      lsSet("pw.lpSend", over ? q.filter(z => z !== y) : q);
    }
    flushing = false; if (sent().length) later(wait = Math.min(wait * 2, 120000));
  }
  function report(r) { lsSet("pw.lpSend", [...sent(), {r, n:0}].slice(-100)); later(wait = 3000); }
  async function reportSol(mint, tx, image = "") { try { report({chain:"solana", token:mint.address, tx, image, sig:b58encode(await mint.sign(enc(`cain.finance launch\n${mint.address}\n${tx}\n${image}`)))}); } catch {} }
  async function register(data, image) {
    const b = Uint8Array.from(data.slice(2).match(/../g), x => parseInt(x, 16)), hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map(x => x.toString(16).padStart(2, "0")).join("");
    await jpost("launches/plan", {hash, size:b.length, image:image || ""}); return hash;
  }

  /* ======================================================================== CHECK -> REVIEW -> LAUNCH */
  const PRIO = 500000;   // 0.0005 SOL
  function read() {
    const f = Object.fromEntries(Object.entries(S.f).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])); f.buy = f.buy || "0"; const len = s => enc(s).length;
    if (!f.name) throw new Error("Give the coin a name."); if (!f.symbol) throw new Error("Give the coin a symbol."); if (len(f.name) > 32) throw new Error("The name is too long (32 characters at most)."); if (len(f.symbol) > (sol() && S.pad !== "pump" ? 10 : 13)) throw new Error("The symbol is too long.");
    if (!S.img) throw new Error("Choose an image."); if (!/^\d*\.?\d*$/.test(f.buy) || f.buy === ".") throw new Error("The first buy must be a number.");
    for (const k of ["twitter", "telegram", "website"]) if (f[k]) { if (!/^https?:\/\//i.test(f[k])) f[k] = "https://" + f[k].replace(/^@/, k === "twitter" ? "x.com/" : k === "telegram" ? "t.me/" : ""); try { if (!new URL(f[k]).hostname.includes(".")) throw 0; } catch { throw new Error(`Check the ${k === "twitter" ? "X" : k} link.`); } }
    if (P().fee) f.tax = P().fee.includes(Number(f.tax)) ? Number(f.tax) : P().fee.includes(1) ? 1 : P().fee[0]; return f;
  }
  async function run(fn) {
    if (S.busy) return; S.busy = true; S.cls = ""; render();
    try { await fn(); } catch (e) { const t = String(e?.shortMessage || e?.message || e || "Something went wrong."); say(e?.code === 4001 || /reject|denied|cancel/i.test(t) ? "Cancelled in your wallet. Nothing was sent." : t.split("\n")[0].slice(0, 260), "dn"); }
    S.busy = false; render();
  }
  async function prepare(f) {
    const w = W(), up = await upload(f), full = {...f, ...up, account:w.address};
    if (sol()) {
      say("Checking the launch on Solana…"); const lam = BigInt(Math.round(Number(f.buy) * LAMPORTS)), mint = await launch.newMint(), bal = BigInt((await trpc("getBalance", [w.address, {commitment:"processed"}])).value), b = await solIxs(w.address, mint.address, full, lam), s = await txb.simulateFor(w.address, b.ixs, b.ata);
      if (!s.ok) throw new Error(bal < lam + 30000000n ? `This wallet holds ${n6(Number(bal) / LAMPORTS)} SOL. Add some first: a launch needs about 0.03 SOL plus your first buy.` : solWhy(s));
      const total = -s.dLamports + BigInt(PRIO); return {at:Date.now(), f:full, lam, mint, s, short:bal < total, rows:[["First buy", n6(f.buy) + " SOL"], ["Launch and network fees", n6(Number(total - lam) / LAMPORTS) + " SOL"], ["Total", n6(Number(total) / LAMPORTS) + " SOL", 1], ["In your wallet", n6(Number(bal) / LAMPORTS) + " SOL"]], tokens:s.dTok ? Number(s.dTok) / 1e6 : null};
    }
    const K = await kit(), id = IDS[S.chain], F = K.util.formatEther, sym = SYM[S.chain]; say("Preparing the launch…");
    const b = await K.build(S.pad, id, full, {onTry:n => say(`Finding a valid coin address… ${compact(n)} tried`)});
    say("Checking the launch on " + chainSel.name(S.chain) + "…");
    if (!b.approve) { const s = await K.simulate(b.tx, w.address, {rich:true}); if (!s.ok) throw new Error(s.error); }
    const c = await K.cost(b.tx, w.address), pay = b.tx.value + (S.pad === "argus" ? K.util.parseEther(f.buy) : 0n), total = pay + (c.gasCost || 0n);
    return {at:Date.now(), f:full, b, reg:register(b.tx.data, full.image).catch(() => null), short:c.balance < total, rows:[["First buy", n6(f.buy) + " " + sym], ["Launch fee", b.fee ? n6(F(b.fee)) + " " + sym : "Free"], ["Network fee", c.gasCost ? about(F(c.gasCost)) + " " + sym : "shown by your wallet"], ["Total", n6(F(total)) + " " + sym, 1], ["In your wallet", n6(F(c.balance)) + " " + sym]]};
  }
  const check = () => run(async () => { const f = read(); if (!W()) throw new Error("Connect a wallet first."); S.plan = await prepare(f); S.stage = "review"; say(""); });
  const send = () => run(async () => {
    if (Date.now() - S.plan.at > 120000) { say("Checking again…"); S.plan = await prepare(read()); }   // prices and signatures go stale
    const p = S.plan, w = W(), e = {t:Date.now(), pad:S.pad, chain:S.chain, name:p.f.name, symbol:p.f.symbol, wallet:w.address, status:"sent"}; if (p.short) throw new Error("This wallet doesn't hold enough for the launch.");
    if (sol()) {
      const b = await solIxs(w.address, p.mint.address, p.f, p.lam, {cu:Math.ceil(p.s.units * 1.3) + 10000, prio:PRIO, min:p.s.dTok ? p.s.dTok * 95n / 100n : 1n}), bh = (await trpc("getLatestBlockhash", [{commitment:"confirmed"}])).value.blockhash, {message, signers} = txb.compile(w.address, b.ixs, bh);
      if (signers.length !== 2 || signers[0] !== w.address || signers[1] !== p.mint.address) throw new Error("Unexpected signer list; nothing was sent.");
      say("Confirm the launch in your wallet…"); const r = await w.sign(message), raw = txb.wire(r.message, [r.sig, await p.mint.sign(r.message)]); if (raw.length > 1232) throw new Error("The transaction is too big for Solana. Shorten the name.");
      e.token = p.mint.address; e.tx = b58encode(r.sig); note(e); reportSol(p.mint, e.tx, p.f.image); say("Sent. Waiting for Solana…");
      const res = await trade.deliver(txb.b64(raw), e.tx, {venue:"curve"}, "off"); e.status = res.status === "confirmed" ? "live" : res.status; note(e);
      if (res.status !== "confirmed") { S.stage = "form"; throw new Error(res.status === "failed" ? "Solana refused the launch: " + res.err : "Solana didn't confirm the launch within 45 seconds. Check the link under Your launches before trying again."); }
    } else {
      const K = await kit(), id = IDS[S.chain]; await onChain(w.p);
      const [now] = await w.p.request({method:"eth_accounts"}); if (String(now).toLowerCase() !== w.address.toLowerCase()) { S.stage = "form"; if (now) w.address = now; throw new Error("Your wallet switched accounts. Check the launch again."); }
      const go = t => w.p.request({method:"eth_sendTransaction", params:[K.hexTx(t, w.address)]});
      if (p.b.approve) { say("Step 1 of 2: allow Argus to take your first buy in USDC…"); const r = await K.receipt(id, await go(p.b.approve)); if (r.status !== "success") throw new Error("The USDC approval failed. Nothing was launched."); delete p.b.approve; }
      const s = await K.simulate(p.b.tx, w.address); if (!s.ok) throw new Error(s.error);   // last check with the real balance
      await Promise.race([p.reg, sleep(4000)]);
      say("Confirm the launch in your wallet…"); e.tx = await go(p.b.tx); note(e); p.reg.then(hash => { if (hash) report({chain:e.chain, tx:e.tx, hash}); }); say("Sent. Waiting for " + chainSel.name(S.chain) + "…");
      let r; try { r = await K.receipt(id, e.tx); } catch { S.stage = "form"; throw new Error("No confirmation yet. Check the link under Your launches before trying again."); }
      e.status = r.status === "success" ? "live" : "failed"; e.token = r.status === "success" ? K.tokenFrom(r) || p.b.token || null : null; note(e); if (r.status !== "success") { S.stage = "form"; throw new Error("The launch failed on-chain. Only the network fee was spent."); }
    }
    S.done = e; S.stage = "done"; S.up = null; S.img = null; S.f = {...S.f, name:"", symbol:"", description:"", twitter:"", telegram:"", website:""}; save(); say("");
  });
  function note(e) { if (!S.log.includes(e)) S.log.unshift(e); S.log.length = Math.min(S.log.length, 100); lsSet("pw.lpLog", S.log); }

  /* ======================================================================== SCREEN */
  const EXP = c => c === "solana" ? "https://solscan.io" : quantMarket.NETS[c].exp, page = e => "#/token/" + (e.chain === "solana" && e.pad === "pump" ? e.token : e.chain + ":" + e.token);
  const fld = (k, l, ph, x = "") => `<label class="lp-f"><span>${l}</span><input data-f="${k}" value="${esc(S.f[k])}" placeholder="${ph}" autocomplete="off" spellcheck="false" ${x}></label>`;
  function wallets() {
    const w = W(); if (w) return `<div class="lp-w"><span><b class="mono">${esc(fmt.short(w.address))}</b> ${esc(w.name)}</span><button type="button" class="btn xs" data-a="off">Change</button></div>`;
    const L = sol() ? [...solW.map((x, i) => [i, x.name, /^data:image\//.test(x.icon) ? x.icon : ""]), ...loaded().map(x => ["my:" + x.address, (x.trading ? "Trading wallet " : "My wallet ") + fmt.short(x.address), ""])] : evmList().map((x, i) => [i, x.name, x.icon]);
    return L.length ? `<div class="lp-wl">${L.slice(0, 12).map(([i, n, ic]) => `<button type="button" class="btn" data-a="conn" data-i="${esc(i)}">${ic ? `<img src="${esc(ic)}" alt="">` : ""}${esc(n)}</button>`).join("")}</div>`
      : `<p class="note" style="margin:0">${sol() ? 'No Solana wallet found in this browser. Install one such as Phantom, or load a key in <a href="#/wallets">My wallets</a>.' : "No browser wallet found. Install one such as MetaMask or Rabby, then reload this page."}</p>`;
  }
  function form() {
    const p = P(), fee = p.fee && (p.fee.includes(Number(S.f.tax)) && S.f.tax != null ? Number(S.f.tax) : p.fee.includes(1) ? 1 : p.fee[0]), links = S.f.twitter || S.f.telegram || S.f.website;
    return `<div class="card lp-card"><form id="lpForm">
      ${p.chains.length > 1 ? `<div class="lp-row"><span class="lp-l">Chain</span><div class="seg">${p.chains.map(c => `<button type="button" data-a="chain" data-c="${c}" class="${c === S.chain ? "active" : ""}" aria-pressed="${c === S.chain}">${chainSel.logo(c, 15)} ${esc(chainSel.name(c))}</button>`).join("")}</div></div>` : ""}
      <div class="lp-main"><button type="button" class="lp-img" data-a="img" aria-label="Choose an image">${S.img ? `<img src="${S.img.url}" alt="">` : '<span>Add image</span><small>PNG, JPG, GIF or WebP, up to 4 MB</small>'}</button>
        <div class="lp-fs"><div class="lp-2">${fld("name", "Name", "Cain Coin", 'maxlength="32"')}${fld("symbol", "Symbol", "CAIN", 'maxlength="13"')}</div><label class="lp-f"><span>Description</span><textarea data-f="description" rows="3" maxlength="1000" placeholder="What is this coin about?">${esc(S.f.description)}</textarea></label></div></div>
      <details class="lp-links"${links || S.links ? " open" : ""}><summary>Links (optional)</summary><div class="lp-3">${fld("twitter", "X", "x.com/…")}${fld("telegram", "Telegram", "t.me/…")}${fld("website", "Website", "example.com")}</div></details>
      <div class="lp-2">${fld("buy", `First buy, in ${SYM[S.chain]} (optional)`, "0", 'inputmode="decimal"')}${p.fee ? `<label class="lp-f"><span>Trade fee</span><select data-f="tax">${p.fee.map(x => `<option value="${x}"${x === fee ? " selected" : ""}>${x ? x + "% on every buy and sell" : "None"}</option>`).join("")}</select></label>` : ""}</div>
      <div class="lp-row lp-wr"><span class="lp-l">Wallet</span>${wallets()}</div>
      <div class="lp-go"><button class="btn primary lg"${S.busy || !W() ? " disabled" : ""}>${S.busy ? "Working…" : "Review launch"}</button><span class="lp-note ${S.cls}" id="lpNote" role="status" aria-live="polite">${esc(S.note || (W() ? "Nothing is sent yet. You see the full cost first." : ""))}</span></div></form></div>`;
  }
  const review = () => { const p = S.plan, f = p.f; return `<div class="card lp-card"><div class="lp-rv">${S.img ? `<img src="${S.img.url}" alt="">` : ""}<div><h2>${esc(f.name)} <span>${esc(f.symbol)}</span></h2><p class="sub">${esc(P().name)} on ${esc(chainSel.name(S.chain))}${P().fee ? ` · ${f.tax}% trade fee` : ""}</p></div></div>
    <dl class="lp-dl">${p.rows.map(r => `<div class="${r[2] ? "tot" : ""}"><dt>${r[0]}</dt><dd class="mono">${esc(r[1])}</dd></div>`).join("")}${p.tokens ? `<div><dt>You get about</dt><dd class="mono">${compact(p.tokens)} ${esc(f.symbol)}</dd></div>` : ""}</dl>
    <p class="note">${p.b?.approve ? "Two confirmations: first your wallet allows the USDC for the first buy, then it launches. " : "The dry run passed. "}Launching is real and can't be undone, and the coin's details can't be edited later. It will also be listed on Cain's home page.</p>
    <div class="lp-go"><button type="button" class="btn primary lg" data-a="send"${S.busy || p.short ? " disabled" : ""}>${S.busy ? "Working…" : p.short ? "Not enough in this wallet" : "Launch now"}</button><button type="button" class="btn lg" data-a="back"${S.busy ? " disabled" : ""}>Back</button><span class="lp-note ${S.cls}" id="lpNote" role="status" aria-live="polite">${esc(S.note)}</span></div></div>`; };
  const done = () => { const e = S.done; return `<div class="card lp-card"><h2 class="lp-ok">${esc(e.name)} is live</h2>${e.token ? `<p class="mono lp-ad">${esc(e.token)}</p>` : ""}<div class="lp-go">${e.token ? `<a class="btn primary lg" href="${esc(page(e))}">Open coin page</a><button type="button" class="btn lg" data-a="copy">Copy address</button>` : ""}<a class="btn lg" href="${EXP(e.chain)}/tx/${esc(e.tx)}" target="_blank" rel="noopener">Transaction ↗</a><button type="button" class="btn lg" data-a="again">Launch another</button></div></div>`; };
  const log = () => S.log.length ? `<div class="card"><div class="card-h"><h2>Your launches</h2><span class="sub">kept in this browser</span></div><div class="tablewrap" style="min-height:0"><table class="lb qm-t"><thead><tr><th>Coin</th><th>Launchpad</th><th>Chain</th><th>When</th><th>Status</th><th></th></tr></thead><tbody>${S.log.map(e => `<tr><td><b>${esc(e.symbol)}</b> <span class="sub">${esc(e.name)}</span></td><td>${esc(PADS[e.pad]?.name || e.pad)}</td><td>${esc(chainSel.name(e.chain))}</td><td class="mono">${fmt.date(e.t)}</td><td class="${e.status === "live" ? "up" : e.status === "failed" ? "dn" : "amb"}">${esc({live:"Live", failed:"Failed", sent:"Sent", expired:"Not confirmed"}[e.status] || e.status)}</td><td>${e.status === "live" && e.token ? `<a class="btn xs" href="${esc(page(e))}">Open</a> ` : ""}<a class="btn xs" href="${EXP(e.chain)}/tx/${esc(e.tx)}" target="_blank" rel="noopener">Transaction ↗</a></td></tr>`).join("")}</tbody></table></div></div>` : "";
  function render() {
    const bulk = S.pad === "bulk"; el.classList.toggle("alt", !bulk); if (route.page === "launch") chainSel.render();
    const at = document.activeElement?.dataset?.f, pos = at && document.activeElement.selectionStart;
    box.innerHTML = `<div class="lp-pads" role="group" aria-label="Launchpad">${Object.entries(PADS).map(([k, p]) => `<button type="button" data-a="pad" data-p="${k}" class="${k === S.pad ? "on" : ""}" aria-pressed="${k === S.pad}"${S.busy ? " disabled" : ""}><b>${esc(p.name)}</b><span class="lp-ch">${p.chains.map(c => chainSel.logo(c, 15)).join("")}</span><small>${esc(p.d)}</small></button>`).join("")}</div>${bulk ? "" : (S.stage === "review" ? review() : S.stage === "done" ? done() : form()) + log()}`;
    if (at) { const i = box.querySelector(`[data-f="${at}"]`); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch {} } }
  }
  const pickPad = k => { S.pad = k; if (!P().chains.includes(S.chain)) S.chain = P().chains[0]; S.stage = "form"; S.note = ""; S.cls = ""; save(); render(); if (k === "bulk") studio(); };
  const file = document.createElement("input"); file.type = "file"; file.accept = "image/png,image/jpeg,image/gif,image/webp"; file.hidden = true; box.after(file); file.className = "lp"; let imgId = 0;
  file.onchange = () => { const x = file.files[0]; file.value = ""; if (x) take(x); };
  const take = x => { if (!/^image\/(png|jpeg|gif|webp)$/.test(x.type)) return say("Use a PNG, JPG, GIF or WebP image.", "dn"); if (x.size > 4 * 1048576) return say("The image must be under 4 MB.", "dn"); if (S.img) URL.revokeObjectURL(S.img.url); S.img = {file:x, url:URL.createObjectURL(x), id:++imgId}; S.note = ""; render(); };
  box.addEventListener("input", e => { const k = e.target.dataset.f; if (!k) return; S.f[k] = k === "symbol" ? e.target.value.replace(/^\$/, "") : e.target.value; save(); });
  box.addEventListener("submit", e => { e.preventDefault(); check(); });
  box.addEventListener("dragover", e => { if (e.target.closest(".lp-img")) e.preventDefault(); });
  box.addEventListener("drop", e => { if (e.target.closest(".lp-img") && e.dataTransfer.files[0]) { e.preventDefault(); take(e.dataTransfer.files[0]); } });
  box.addEventListener("toggle", e => { if (e.target.matches?.(".lp-links")) S.links = e.target.open; }, true);
  box.addEventListener("click", e => {
    const b = e.target.closest("[data-a]"); if (!b || b.disabled) return; const a = b.dataset.a;
    if (a === "pad") { if (b.dataset.p !== S.pad || S.stage !== "form") pickPad(b.dataset.p); } else if (S.busy) return;
    else if (a === "chain") { S.chain = b.dataset.c; S.note = ""; save(); render(); }
    else if (a === "img") file.click();
    else if (a === "conn") run(async () => { say("Approve the connection in your wallet…"); await connect(b.dataset.i.startsWith("my:") ? b.dataset.i : +b.dataset.i); say(""); });
    else if (a === "off") { delete S.w[kind()]; S.stage = "form"; render(); }
    else if (a === "send") send();
    else if (a === "back") { S.stage = "form"; S.note = ""; S.cls = ""; render(); }
    else if (a === "again") { S.stage = "form"; S.done = null; render(); }
    else if (a === "copy") navigator.clipboard.writeText(S.done.token).then(() => { b.textContent = "Copied"; }, () => {});
  });

  try { localStorage.removeItem("pw.pinata"); } catch {}   // visitors' own Pinata keys, saved by earlier versions, are no longer needed
  const studio = XRENDER.launch;
  XRENDER.launch = () => { const k = location.hash.split("/")[2]; if (PADS[k]) { if (!S.busy) pickPad(k); history.replaceState(null, "", "#/launch"); if (!S.busy) return; } discover(); if (S.pad === "bulk") studio(); render(); setTimeout(() => { if (route.page === "launch" && !S.busy && S.stage === "form" && !W() && !box.contains(document.activeElement)) render(); }, 400); };

  /* the bulk studio uploads through our backend too */
  launch.uploadOne = async d => { const f = launch.images.get(d.id)?.file; if (!f) throw new Error("no image chosen"); const up = await pin(d, f, true); d.uri = up.uri; d.pin = up; d.uploaded = true; };

  const css = document.createElement("style"); css.textContent = `
#p-launch.alt>:not(.lp){display:none!important}
.lp-pads{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:4px 0 20px}
.lp-pads button{display:grid;grid-template-columns:1fr auto;gap:4px 8px;align-items:center;text-align:left;padding:14px 16px;border:0;border-radius:14px;background:var(--dz-card,#111113);color:#fff;cursor:pointer;font:inherit;transition:background-color 120ms ease}.lp-pads button:hover{background:#17171a}.lp-pads button.on{box-shadow:inset 0 0 0 1.5px #fff}.lp-pads button:disabled{cursor:default}
.lp-pads b{font-weight:500;font-size:15px}.lp-pads small{grid-column:1/-1;font-size:12.5px;line-height:1.4;color:var(--dim)}.lp-ch{display:flex}.lp-ch>*+*{margin-left:-4px}
.lp-card{padding:24px!important}.lp-card form{display:grid;gap:20px}
.lp-row{display:flex;align-items:center;flex-wrap:wrap;gap:10px 18px}.lp-l,.lp-f>span{font-size:13px;color:var(--dim)}.lp-row .seg button{display:inline-flex;align-items:center;gap:6px}
.lp-main{display:grid;grid-template-columns:190px minmax(0,1fr);gap:20px}.lp-img{aspect-ratio:1;width:100%;padding:12px;border:1px dashed #323236;border-radius:16px;background:rgba(255,255,255,.02);color:#d0d0d3;cursor:pointer;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;font:inherit;font-size:14px}.lp-img:hover{border-color:#55555a}.lp-img small{font-size:11.5px;line-height:1.4;color:var(--dim)}.lp-img:has(img){padding:0;border-style:solid}.lp-img img{width:100%;height:100%;object-fit:cover}
.lp-fs{display:grid;gap:16px;align-content:start}.lp-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.lp-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-top:14px}
.lp-f{display:grid;gap:7px;min-width:0}.lp-f input,.lp-f textarea,.lp-f select{width:100%;min-width:0;box-sizing:border-box;padding:11px 14px;border:1px solid #232327;border-radius:10px;background:#0a0a0b;color:#fff;font:inherit;font-size:15px;outline:none;resize:vertical}.lp-f :is(input,textarea,select):focus{border-color:#55555a}.lp-f ::placeholder{color:#55555a}.lp-f select option{background:#111113}
.lp-links summary{cursor:pointer;font-size:14px;color:#b5b5b8}.lp-wr{padding-top:18px;border-top:1px solid var(--line)}.lp-w{display:flex;align-items:center;gap:12px;font-size:14px;color:var(--dim)}.lp-w b{color:#fff;font-weight:400}.lp-wl{display:flex;flex-wrap:wrap;gap:8px}.lp-wl .btn{display:inline-flex;align-items:center;gap:8px}.lp-wl img{width:18px;height:18px;border-radius:5px}
.lp-go{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.lp-note{flex:1;min-width:200px;font-size:13.5px;line-height:1.5;color:var(--dim);overflow-wrap:anywhere}.lp-note.dn{color:var(--red)}
.lp-rv{display:flex;align-items:center;gap:16px}.lp-rv img{width:64px;height:64px;border-radius:14px;object-fit:cover}.lp-rv h2,.lp-ok{margin:0 0 4px;font-size:22px;font-weight:500;letter-spacing:-.02em;overflow-wrap:anywhere}.lp-rv h2 span{color:var(--dim);font-weight:400;font-size:16px}.lp-rv p{margin:0}
.lp-dl{margin:20px 0 14px;max-width:520px}.lp-dl div{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid var(--line);font-size:14px}.lp-dl div:first-child{border-top:0}.lp-dl dt{color:var(--dim)}.lp-dl dd{margin:0;color:#fff;text-align:right}.lp-dl .tot :is(dt,dd){color:#fff;font-size:16px}.lp-ad{overflow-wrap:anywhere;color:#b5b5b8;margin:6px 0 18px}
@media(max-width:1024px){.lp-pads{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:768px){.lp-pads{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.lp-pads button{padding:12px}.lp-pads small{display:none}.lp-card{padding:18px 16px!important}.lp-main{grid-template-columns:1fr}.lp-img{aspect-ratio:auto;height:150px}.lp-img:has(img){width:150px}.lp-2 .lp-f:only-child{grid-column:1/-1}.lp-3{grid-template-columns:1fr}.lp-go .btn.lg{flex:1 1 auto}.lp-note{flex-basis:100%}}`;
  document.head.append(css);
  window.quantLaunch = {S, PADS, labIxs, solWhy, check, send, kit, reportSol, register, report};
  if (sent().length) later(4000);
  if (route.page === "launch") XRENDER.launch(); else el.classList.toggle("alt", S.pad !== "bulk");
})();
