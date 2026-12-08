// Cain Finance - swap sources.
// Asks several services for the same swap, ranks the answers by what the visitor ends up with, then
// test-runs, signs, sends and tracks the chosen one. The page itself is driven by swap-page-integration.js.
//
//   Solana to Solana:  Jupiter (its paid route), Jupiter without its fee (/build), Raydium
//   Anything else:     Relay, LI.FI (which compares many bridges itself)
//
// Wallets sign everything. Nothing here can move funds without an approval in the visitor's wallet.
(function () {
  // Cain's 0.5% swap fee on Solana swaps. Temporarily off: set to true to charge it again.
  // It is collected through Jupiter's paid route, so that is the only Solana source used while it is on.
  const CAIN_FEE_ON = false;
  const CAIN_REFERRAL = 'Ck32dSfvG7JGam2QrrWLeF1qu8vw71Szh1knM8rnrPRx';

  const JUP_PROXY = 'https://cain-jupiter-proxy.doffecul.workers.dev';
  const JUP_BUILD = 'https://api.jup.ag/swap/v2/build'; // no key needed, limited per visitor
  const RAYDIUM = 'https://transaction-v1.raydium.io';
  const RELAY = 'https://api.relay.link';
  const LIFI = 'https://li.quest/v1';
  const MAIN_RPC = 'https://rpc.walletconnect.org/v1/?chainId=solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp&projectId=1b446d8bfbc011456375ba38db461186';
  const SOL_RPCS = [MAIN_RPC, 'https://solana-rpc.publicnode.com'];

  const WSOL = 'So11111111111111111111111111111111111111112';
  const NATIVE_SOL = '11111111111111111111111111111111';
  const ZERO = '0x0000000000000000000000000000000000000000';
  const COMPUTE = 'ComputeBudget111111111111111111111111111111';
  // Stand-ins when only a price is needed
  const ANY_SOL = '11111111111111111111111111111112', ANY_EVM = '0x000000000000000000000000000000000000dEaD';
  const QUOTE_TTL = 30000;

  const CHAINS = {
    solana:   { name: 'Solana', vm: 'sol', icon: '/assets/chains/solana.png', coin: 'SOL', relay: 792703809, lifi: 1151111081099710, tx: 'https://solscan.io/tx/' },
    ethereum: { name: 'Ethereum', vm: 'evm', id: 1, icon: '/assets/chains/ethereum.png', coin: 'ETH', tx: 'https://etherscan.io/tx/', keep: 10n ** 15n, rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'] },
    base:     { name: 'Base', vm: 'evm', id: 8453, icon: '/assets/chains/base.png', coin: 'ETH', tx: 'https://basescan.org/tx/', keep: 10n ** 14n, rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'] },
    bsc:      { name: 'BNB Chain', vm: 'evm', id: 56, icon: '/assets/chains/bsc.png', coin: 'BNB', tx: 'https://bscscan.com/tx/', keep: 5n * 10n ** 14n, rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org'] },
  };
  for (const c of Object.values(CHAINS)) if (c.id) c.relay = c.lifi = c.id;

  const chainOf = t => t.chain || 'solana';
  const vmOf = t => CHAINS[chainOf(t)].vm;
  // The same address can exist on several chains, so a token is its chain and its address.
  const keyOf = t => vmOf(t) === 'sol' ? t.address : chainOf(t) + ':' + t.address.toLowerCase();
  const isNative = t => vmOf(t) === 'sol' ? t.address === WSOL : t.address === ZERO;
  const bridgeId = t => t.address === WSOL ? NATIVE_SOL : t.address;

  // ─── Small tools ───────────────────────────────────────────────────────
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const toB64 = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
  const fromHex = s => Uint8Array.from((s.replace(/^0x/, '').match(/../g) || []), h => parseInt(h, 16));
  const hex = n => '0x' + BigInt(n).toString(16);
  const word = v => BigInt(v).toString(16).padStart(64, '0');
  const sum = list => list.reduce((a, b) => a + (Number(b) || 0), 0);
  const money = n => n < 0.01 ? (n > 0 ? 'under $0.01' : '$0') : '$' + n.toFixed(2);

  // An error whose text is written for the visitor
  const problem = (text, extra) => Object.assign(new Error(text), { userText: text }, extra);

  async function getJson(url, body, ms = 7000) {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(ms),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const j = await res.json().catch(() => null);
    return { ok: res.ok && !!j, status: res.status, j: j || {}, res };
  }
  async function rpc(url, method, params) {
    const { j, status } = await getJson(url, { jsonrpc: '2.0', id: 1, method, params }, 8000);
    if (j.error || !('result' in j)) throw new Error(j.error?.message || method + ' failed (' + status + ')');
    return j.result;
  }

  function toB58(bytes) {
    const abc = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n = 0n, out = '';
    for (const b of bytes) n = n * 256n + BigInt(b);
    for (; n > 0n; n /= 58n) out = abc[Number(n % 58n)] + out;
    for (const b of bytes) { if (b) break; out = '1' + out; }
    return out;
  }

  // Keccak-256 of a short ASCII text (under 136 characters), for the typo check built into EVM addresses
  function keccak(text) {
    const M = (1n << 64n) - 1n, rot = (x, n) => n ? ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M : x;
    const block = new Uint8Array(136); block.set(new TextEncoder().encode(text)); block[text.length] ^= 1; block[135] ^= 0x80;
    let a = Array(25).fill(0n);
    for (let i = 0; i < 17; i++) a[i] = new DataView(block.buffer).getBigUint64(i * 8, true);
    let lfsr = 1;
    for (let round = 0; round < 24; round++) {
      const c = [0, 1, 2, 3, 4].map(x => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20]);
      a = a.map((v, i) => v ^ c[(i + 4) % 5] ^ rot(c[(i + 1) % 5], 1));
      let x = 1, y = 0, cur = a[1];
      for (let t = 0; t < 24; t++) { const ny = (2 * x + 3 * y) % 5; x = y; y = ny; const i = x + 5 * y, old = a[i]; a[i] = rot(cur, ((t + 1) * (t + 2) / 2) % 64); cur = old; }
      a = a.map((v, i) => { const r = i - i % 5; return v ^ ((~a[r + (i + 1) % 5] & M) & a[r + (i + 2) % 5]); });
      for (let j = 0; j < 7; j++) { if (lfsr & 1) a[0] ^= 1n << BigInt((1 << j) - 1); lfsr = (lfsr << 1) ^ ((lfsr >> 7) * 0x171); }
    }
    let out = '';
    for (let i = 0; i < 4; i++) for (let b = 0; b < 8; b++) out += Number((a[i] >> BigInt(8 * b)) & 255n).toString(16).padStart(2, '0');
    return out;
  }

  // Why an address can't receive this token, or null when it can
  function addressProblem(address, token) {
    if (vmOf(token) === 'evm') {
      if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return 'Enter a full 0x address';
      const body = address.slice(2), low = body.toLowerCase();
      if (/^0+$/.test(low) || low === ANY_EVM.slice(2).toLowerCase()) return 'Coins sent there are lost';
      if (address.toLowerCase() === token.address.toLowerCase()) return 'That is the coin\'s own address, not a wallet';
      if (body !== low && body !== body.toUpperCase()) {
        const h = keccak(low);
        if ([...low].some((c, i) => (parseInt(h[i], 16) > 7 ? c.toUpperCase() : c) !== body[i])) return 'This address has a typo';
      }
      return null;
    }
    try {
      const key = new window.solanaWeb3.PublicKey(address);
      if (key.toBase58() !== address) return 'Enter a full Solana address';
      if (address === token.address) return 'That is the coin\'s own address, not a wallet';
      if (address === NATIVE_SOL || address === ANY_SOL || !window.solanaWeb3.PublicKey.isOnCurve(key.toBytes())) return 'That is not a wallet address';
      return null;
    } catch (_) { return 'Enter a full Solana address'; }
  }

  // Dollar prices of Solana coins, for the "$" lines and only when a quote has none
  const prices = new Map();
  async function usdPrices(mints) {
    const old = mints.filter(m => !(prices.get(m)?.at > Date.now() - 60000));
    if (old.length) try {
      const { ok, j } = await getJson(JUP_PROXY + '/search?query=' + old.join(','), null, 4000);
      if (ok) for (const t of j) if (old.includes(t.id) && t.usdPrice > 0) prices.set(t.id, { usd: t.usdPrice, at: Date.now() });
    } catch (_) { /* the swap does not depend on these */ }
    return mints.map(m => prices.get(m)?.usd ?? null);
  }

  // ════ Solana transactions ════════════════════════════════════════════════
  const MAX_UNITS = 1400000, MAX_BYTES = 1232;
  // Paid to Solana validators, in lamports: enough to land, never more than 0.0001 SOL.
  const MIN_TIP = 20000, MAX_TIP = 100000;

  function unitLimit(units) {
    const d = new Uint8Array(5); d[0] = 2; new DataView(d.buffer).setUint32(1, units, true);
    return { programId: COMPUTE, keys: [], data: d };
  }
  function unitPrice(micro) {
    const d = new Uint8Array(9); d[0] = 3; new DataView(d.buffer).setBigUint64(1, BigInt(micro), true);
    return { programId: COMPUTE, keys: [], data: d };
  }

  function lookupTable(address, list) {
    const { PublicKey, AddressLookupTableAccount } = window.solanaWeb3;
    return new AddressLookupTableAccount({
      key: new PublicKey(address), state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: list.map(a => new PublicKey(a)) },
    });
  }

  function compile(payer, list, tables, blockhash) {
    const { PublicKey, TransactionMessage, VersionedTransaction } = window.solanaWeb3;
    const message = new TransactionMessage({
      payerKey: new PublicKey(payer), recentBlockhash: blockhash,
      instructions: list.map(ix => ({ programId: new PublicKey(ix.programId), data: ix.data, keys: ix.keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) })),
    }).compileToV0Message(tables);
    if (message.header.numRequiredSignatures !== 1) throw new Error('Route needs another signer');
    const tx = new VersionedTransaction(message);
    let size; try { size = tx.serialize().length; } catch (_) { size = Infinity; }
    if (size > MAX_BYTES) throw new RangeError('Transaction too large');
    return tx;
  }

  async function testRun(tx) {
    const sim = (await rpc(MAIN_RPC, 'simulateTransaction', [toB64(tx.serialize()), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }])).value;
    if (sim.err) throw new Error('Test run failed: ' + JSON.stringify(sim.err));
    if (!sim.unitsConsumed) throw new Error('Test run gave no result');
    return sim.unitsConsumed;
  }
  const latest = async () => (await rpc(MAIN_RPC, 'getLatestBlockhash', [{ commitment: 'confirmed' }])).value;

  // Test-runs a list of instructions and returns the transaction to sign, sized and priced
  async function finish(payer, list, tables, block, suggested = 0) {
    const units = Math.min(MAX_UNITS, Math.ceil(await testRun(compile(payer, [unitLimit(MAX_UNITS), unitPrice(0), ...list], tables, block.blockhash)) * 1.25) + 1000);
    const tip = Math.min(MAX_TIP, Math.max(MIN_TIP, suggested * units / 1e6));
    return {
      tx: compile(payer, [unitLimit(units), unitPrice(Math.floor(tip * 1e6 / units)), ...list], tables, block.blockhash),
      last: block.lastValidBlockHeight, lamports: 5000 + Math.ceil(tip),
    };
  }

  // A ready-made transaction from a service: must be paid by the visitor, and must pass a test run
  async function adopt(b64, payer) {
    const tx = window.solanaWeb3.VersionedTransaction.deserialize(fromB64(b64)), m = tx.message;
    if (m.staticAccountKeys[0].toBase58() !== payer) throw new Error('Transaction is for another wallet');
    const block = await latest();
    // With a second signer the blockhash is already signed over and can't be replaced.
    if (m.header.numRequiredSignatures === 1) m.recentBlockhash = block.blockhash;
    await testRun(tx);
    return { tx, last: block.lastValidBlockHeight };
  }

  function wireBytes(s) {
    const c = s?.signedTransaction ?? s;
    if (typeof c?.serialize === 'function') return c.serialize();
    if (c instanceof Uint8Array) return c;
    if (Array.isArray(c) || c instanceof ArrayBuffer) return new Uint8Array(c);
    if (typeof c === 'string') return fromB64(c);
    throw problem('Wallet did not sign the swap');
  }

  async function signSolana(q, tx) {
    const w = window.cainWallet;
    if (!w?.ready || w.address !== q.req.sender) throw problem('Wallet changed - getting a new quote', { again: true });
    const bytes = wireBytes(await w.provider.signTransaction(tx));
    q.used = true; // from here on it may run, so it is never offered again
    return bytes;
  }

  async function solStatus(sig, history) {
    const found = await Promise.allSettled(SOL_RPCS.map(u => rpc(u, 'getSignatureStatuses', [[sig], { searchTransactionHistory: !!history }])));
    return { answered: found[0].status === 'fulfilled', status: found.filter(f => f.status === 'fulfilled').map(f => f.value.value[0]).find(Boolean) || null };
  }
  // 'done' | 'failed' | 'gone' (can no longer run) | 'pending'
  async function solState(sig, last, checkHeight) {
    let { status } = await solStatus(sig);
    if (!status && checkHeight) {
      const height = await rpc(MAIN_RPC, 'getBlockHeight', [{ commitment: 'confirmed' }]).catch(() => 0);
      if (height > last + 10) {
        await wait(2000);
        const end = await solStatus(sig, true);
        if (!end.status) return { state: end.answered ? 'gone' : 'pending' };
        status = end.status;
      }
    }
    if (!status || !/^(confirmed|finalized)$/.test(status.confirmationStatus || '')) return { state: 'pending' };
    return status.err ? { state: 'failed', code: status.err.InstructionError?.[1]?.Custom } : { state: 'done' };
  }

  // Repeats one signed transaction until it lands or can no longer land. It can only ever run once.
  async function sendSolana(bytes, last) {
    const n = bytes[0], sigs = Array.from({ length: n }, (_, i) => bytes.slice(1 + 64 * i, 65 + 64 * i));
    if (!n || n > 8 || sigs.some(s => !s.some(Boolean))) throw problem('Wallet did not sign the swap');
    const sig = toB58(sigs[0]), wire = toB64(bytes), stop = Date.now() + 120000;
    for (let i = 0; Date.now() < stop; i++) {
      for (const u of SOL_RPCS) rpc(u, 'sendTransaction', [wire, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]).catch(() => {});
      await wait(2000);
      const { state, code } = await solState(sig, last, i % 4 === 3);
      if (state === 'done') return sig;
      if (state === 'failed') throw problem(code === 6001 ? 'Price moved - nothing swapped' : 'Swap failed - nothing swapped');
      if (state === 'gone') throw problem('Network busy - nothing swapped');
    }
    throw problem('Not confirmed yet - check your wallet', { unconfirmed: sig });
  }

  async function runSolana(q, say, after) {
    say('Confirm in wallet…');
    const bytes = await signSolana(q, q.ready.tx);
    say('Sending…');
    const follow = sig => ({ hash: sig, url: CHAINS.solana.tx + sig, src: { by: 'sol', sig, last: q.ready.last }, ...(after ? { track: after(sig) } : {}) });
    try { return follow(await sendSolana(bytes, q.ready.last)); }
    catch (e) { if (e.unconfirmed) e.sent = follow(e.unconfirmed); throw e; }
  }

  // ════ Solana sources ═════════════════════════════════════════════════════
  async function jupiterOrder(req) {
    const p = { inputMint: req.from.address, outputMint: req.to.address, amount: req.amount };
    if (req.sender) p.taker = req.sender;
    if (req.slippageBps !== 50) p.slippageBps = String(req.slippageBps); // at the default Jupiter picks its own, usually tighter
    if (CAIN_FEE_ON) { p.referralAccount = CAIN_REFERRAL; p.referralFee = '50'; }
    const { j: d, status } = await getJson(JUP_PROXY + '/order?' + new URLSearchParams(p));
    if (!d.outAmount) throw new Error(d.error || 'No route (' + status + ')');
    const via = { iris: 'Metis', metis: 'Metis', jupiterz: 'JupiterZ', dflow: 'DFlow', okx: 'OKX' }[d.router] || '';
    return {
      source: 'jupiter', name: 'Jupiter', detail: via, out: d.outAmount, min: d.otherAmountThreshold || d.outAmount,
      fee: !d.feeBps ? 'No fee' : (d.feeBps / 100).toFixed(2) + '%', inUsd: d.inUsdValue, outUsd: d.outUsdValue,
      network: d.gasless ? 'Paid for you' : d.signatureFeeLamports ? lamports(d.signatureFeeLamports + (d.prioritizationFeeLamports || 0)) : '-',
      softError: d.error || null,
      async prepare() {
        if (!d.transaction || !d.requestId) throw problem(d.error || 'No transaction');
        const tx = window.solanaWeb3.VersionedTransaction.deserialize(fromB64(d.transaction));
        await testRun(tx);
        this.ready = { tx };
      },
      async run(say) {
        say('Confirm in wallet…');
        const bytes = await signSolana(this, this.ready.tx);
        say('Sending…');
        // Jupiter sends this one. If its answer gets lost the swap may still have happened.
        const unsure = () => problem('Not confirmed yet - check your wallet', { unconfirmed: true, sent: { url: 'https://solscan.io/account/' + req.sender } });
        let r; try { r = await getJson(JUP_PROXY + '/execute', { signedTransaction: toB64(bytes), requestId: d.requestId }, 90000); } catch (_) { throw unsure(); }
        if (r.j.status === 'Success' && r.j.signature) return { hash: r.j.signature, url: CHAINS.solana.tx + r.j.signature };
        if (r.j.status !== 'Failed' && (r.status >= 500 || r.ok)) throw unsure();
        throw problem({ '-1': 'Quote too old - nothing swapped', '-2003': 'Quote too old - nothing swapped', '-2004': 'Price moved - nothing swapped', '6001': 'Price moved - nothing swapped' }[String(r.j.code)] || 'Swap failed to land');
      },
    };
  }
  const lamports = n => '≈ ' + (n / 1e9).toFixed(6) + ' SOL';

  async function jupiterBuild(req) {
    const params = { inputMint: req.from.address, outputMint: req.to.address, amount: req.amount, taker: req.sender || ANY_SOL, slippageBps: String(req.slippageBps), computeUnitPricePercentile: 'veryHigh' };
    const ask = async extra => {
      const { ok, j, status } = await getJson(JUP_BUILD + '?' + new URLSearchParams({ ...params, ...extra }));
      if (!ok || !j.swapInstruction) throw new Error(j.error || 'No route (' + status + ')');
      return j;
    };
    const ix = i => ({ programId: i.programId, keys: i.accounts, data: fromB64(i.data) });
    const make = d => {
      const price = (d.computeBudgetInstructions || []).map(ix).find(i => i.programId === COMPUTE && i.data[0] === 3 && i.data.length === 9);
      return finish(req.sender,
        [...(d.setupInstructions || []), d.swapInstruction, d.cleanupInstruction, ...(d.otherInstructions || [])].filter(Boolean).map(ix),
        Object.entries(d.addressesByLookupTableAddress || {}).map(([key, list]) => lookupTable(key, list)),
        { blockhash: toB58(d.blockhashWithMetadata.blockhash), lastValidBlockHeight: d.blockhashWithMetadata.lastValidBlockHeight },
        price ? Number(new DataView(price.data.buffer).getBigUint64(1, true)) : 0);
    };
    const first = await ask();
    return {
      source: 'jupiter-direct', name: 'Jupiter direct', detail: 'Metis', out: first.outAmount, min: first.otherAmountThreshold, fee: 'No fee', network: '-',
      async prepare() {
        try { this.ready = await make(first); }
        catch (e) {
          if (!(e instanceof RangeError)) throw e;
          const small = await ask({ maxAccounts: '36' }); // a simpler route that fits in one transaction
          this.ready = await make(small); this.out = small.outAmount; this.min = small.otherAmountThreshold;
        }
        this.network = lamports(this.ready.lamports);
      },
      run(say) { return runSolana(this, say); },
    };
  }

  async function raydium(req) {
    const { ok, j } = await getJson(RAYDIUM + '/compute/swap-base-in?' + new URLSearchParams({ inputMint: req.from.address, outputMint: req.to.address, amount: req.amount, slippageBps: String(req.slippageBps), txVersion: 'V0' }));
    if (!ok || !j.success || !j.data?.outputAmount) throw new Error(j.msg || 'No route');
    const solIn = req.from.address === WSOL, solOut = req.to.address === WSOL, TIP = 100000;
    return {
      source: 'raydium', name: 'Raydium', detail: '', out: String(j.data.outputAmount), min: String(j.data.otherAmountThreshold), fee: 'No fee', network: '-',
      async prepare() {
        if (!solIn && !req.inputAccount) throw new Error('No token account to pay from');
        const r = await getJson(RAYDIUM + '/transaction/swap-base-in', {
          computeUnitPriceMicroLamports: String(TIP), swapResponse: j, txVersion: 'V0', wallet: req.sender, wrapSol: solIn, unwrapSol: solOut,
          ...(solIn ? {} : { inputAccount: req.inputAccount }),
        });
        if (!r.ok || !r.j.success || r.j.data?.length !== 1) throw new Error(r.j.msg || 'Needs more than one transaction');
        this.ready = await adopt(r.j.data[0].transaction, req.sender);
        this.network = lamports(5000 + 600000 * TIP / 1e6);
      },
      run(say) { return runSolana(this, say); },
    };
  }

  // ════ EVM wallets ════════════════════════════════════════════════════════
  const found = new Map(); // EIP-6963: every installed wallet introduces itself
  const evm = { address: null, name: '', provider: null };
  window.addEventListener('eip6963:announceProvider', e => {
    const d = e.detail;
    if (!d?.info?.uuid || !d.provider?.request || found.has(d.info.uuid)) return;
    found.set(d.info.uuid, { id: String(d.info.rdns || d.info.uuid), name: String(d.info.name).slice(0, 30), icon: /^data:image\/[a-z+]+[;,][^"'<>\s]+$/i.test(d.info.icon) ? d.info.icon : '', provider: d.provider });
    if (!evm.address && localStorage.getItem('cain_evm') === String(d.info.rdns)) connectEvm(String(d.info.rdns), true).catch(() => {});
    window.dispatchEvent(new Event('cain:evm-wallets'));
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  function evmWallets() {
    const list = [...found.values()];
    return list.length || !window.ethereum?.request ? list : [{ id: 'injected', name: 'Browser wallet', icon: '', provider: window.ethereum }];
  }
  function setEvm(w, address) {
    const ok = /^0x[0-9a-fA-F]{40}$/.test(address || '');
    Object.assign(evm, ok ? { address, name: w.name, provider: w.provider } : { address: null, name: '', provider: null });
    window.dispatchEvent(new Event('cain:evm'));
    return ok;
  }
  async function connectEvm(id, quiet) {
    const w = evmWallets().find(x => x.id === id);
    if (!w) throw problem('Wallet not found');
    const [address] = await w.provider.request({ method: quiet ? 'eth_accounts' : 'eth_requestAccounts' });
    if (!setEvm(w, address)) { if (quiet) return; throw problem('The wallet shared no address'); }
    localStorage.setItem('cain_evm', w.id);
    if (!w.hooked) { w.hooked = true; w.provider.on?.('accountsChanged', a => { if (evm.provider === w.provider) setEvm(w, a[0]); }); }
  }
  function disconnectEvm() { localStorage.removeItem('cain_evm'); setEvm(null, null); }

  async function chainRpc(chain, method, params) {
    let err;
    for (const u of CHAINS[chain].rpcs) try { return await rpc(u, method, params); } catch (e) { err = e; }
    throw err;
  }
  const readUint = async (chain, to, data) => { const r = await chainRpc(chain, 'eth_call', [{ to, data }, 'latest']); if (!/^0x[0-9a-f]+$/i.test(r)) throw new Error('No answer'); return BigInt(r.slice(0, 66)); };
  const evmBalance = async (t, who) => isNative(t) ? BigInt(await chainRpc(t.chain, 'eth_getBalance', [who, 'latest'])) : readUint(t.chain, t.address, '0x70a08231' + word(who));
  const allowance = (t, who, spender) => readUint(t.chain, t.address, '0xdd62ed3e' + word(who) + word(spender));

  async function onChain(chain, sender) {
    const C = CHAINS[chain], p = evm.provider, now = async () => Number(await p.request({ method: 'eth_chainId' }));
    const same = async () => (await p.request({ method: 'eth_accounts' }))[0]?.toLowerCase() === sender.toLowerCase();
    if (!p || !(await same())) throw problem('Wallet changed - getting a new quote', { again: true });
    if (await now() === C.id) return;
    try { await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex(C.id) }] }); }
    catch (e) {
      if (e.code === 4001) throw e;
      await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex(C.id), chainName: C.name, nativeCurrency: { name: C.coin, symbol: C.coin, decimals: 18 }, rpcUrls: [C.rpcs[0]], blockExplorerUrls: [C.tx.replace('/tx/', '')] }] });
    }
    if (await now() !== C.id) throw problem('Switch your wallet to ' + C.name);
    if (!(await same())) throw problem('Wallet changed - getting a new quote', { again: true });
  }

  // 'done' | 'failed' | 'pending'
  async function evmState(chain, hash) {
    const r = await chainRpc(chain, 'eth_getTransactionReceipt', [hash]).catch(() => null);
    return { state: !r ? 'pending' : BigInt(r.status) === 1n ? 'done' : 'failed' };
  }
  async function mined(chain, hash, ms) {
    for (const stop = Date.now() + ms; Date.now() < stop;) { const { state } = await evmState(chain, hash); if (state !== 'pending') return state; await wait(2500); }
    return 'pending';
  }
  async function sendEvm(req, tx) {
    await onChain(req.from.chain, req.sender);
    const hash = await evm.provider.request({ method: 'eth_sendTransaction', params: [{ from: req.sender, to: tx.to, data: tx.data, value: hex(tx.value || 0) }] });
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw problem('The wallet returned no transaction');
    return hash;
  }

  // Before offering an EVM swap: enough gas, and a dry run when no approval is missing
  async function prepareEvm(q) {
    const { req, evmTx, spender } = q, C = CHAINS[req.from.chain], native = isNative(req.from);
    const [coin, gasPrice, allowed] = await Promise.all([
      evmBalance({ chain: req.from.chain, address: ZERO }, req.sender), chainRpc(req.from.chain, 'eth_gasPrice', []).then(BigInt),
      native || !spender ? null : allowance(req.from, req.sender, spender),
    ]);
    q.needsApproval = allowed != null && allowed < BigInt(req.amount);
    let gas = 350000n;
    if (!q.needsApproval) {
      if (coin < BigInt(evmTx.value || 0)) throw problem(native ? 'Not enough ' + C.coin : 'Add ' + C.coin + ' for the bridge and network fees');
      gas = BigInt(await chainRpc(req.from.chain, 'eth_estimateGas', [{ from: req.sender, to: evmTx.to, data: evmTx.data, value: hex(evmTx.value || 0) }]));
    }
    if (coin < BigInt(evmTx.value || 0) + gas * gasPrice) throw problem(native ? 'Leave some ' + C.coin + ' for network fees' : 'Add a little ' + C.coin + ' for network fees');
    q.ready = {};
  }

  async function runEvm(q, say) {
    const { req } = q, chain = req.from.chain;
    await onChain(chain, req.sender);
    if (!isNative(req.from) && q.spender && await allowance(req.from, req.sender, q.spender) < BigInt(req.amount)) {
      const approve = async value => {
        const hash = await sendEvm(req, { to: req.from.address, data: '0x095ea7b3' + word(q.spender) + word(value) });
        say('Waiting for the approval…');
        const state = await mined(chain, hash, 180000);
        if (state !== 'done') throw problem(state === 'failed' ? 'Approval failed - nothing swapped' : 'Approval is slow - try again shortly');
      };
      // Ethereum's USDT refuses to change an allowance that isn't zero.
      if (req.from.address.toLowerCase() === '0xdac17f958d2ee523a2206206994597c13d831ec7' && await allowance(req.from, req.sender, q.spender) > 0n) { say('Reset the old approval in wallet…'); await approve(0n); }
      say('Approve ' + req.from.symbol + ' in wallet…');
      await approve(req.amount); // this swap's amount and no more
      // The price is now a while old: ask again, and only go on if it still beats what was promised.
      say('Checking the price again…');
      const fresh = await SOURCES[q.source]({ ...req, fresh: true });
      if (BigInt(fresh.out) < BigInt(q.min)) throw problem('Price moved - try again', { again: true });
      if (fresh.spender && fresh.spender.toLowerCase() !== q.spender.toLowerCase()) throw problem('Route changed - try again', { again: true });
      Object.assign(q, { evmTx: fresh.evmTx, min: fresh.min, out: fresh.out, follow: fresh.follow });
    }
    say('Confirm in wallet…');
    const hash = await sendEvm(req, q.evmTx);
    q.used = true;
    say('Sending…');
    const sent = { hash, url: CHAINS[chain].tx + hash, src: { by: 'evm', chain, hash }, ...(chain !== chainOf(req.to) ? { track: q.follow(hash) } : {}) };
    const state = await mined(chain, hash, 240000);
    if (state === 'failed') throw problem('Swap failed - only the network fee was spent');
    if (state === 'pending') throw problem('Not confirmed yet - check your wallet', { unconfirmed: hash, sent });
    return sent;
  }

  // ════ Cross-chain sources ════════════════════════════════════════════════
  // Relay wants an API key, which only the site's server may hold. Without one its older keyless address is used.
  let serverHasKey;
  async function relayQuote(body) {
    serverHasKey ||= getJson('/api/health', null, 4000).then(r => !!r.j.relay, () => false);
    if (await serverHasKey) {
      const r = await getJson('/api/relay/quote', body, 9000).catch(() => null);
      if (r && (r.ok || r.status === 400)) return r;
    }
    return getJson(RELAY + '/quote/v2', body);
  }

  async function relay(req) {
    const C = CHAINS[chainOf(req.from)], D = CHAINS[chainOf(req.to)], any = t => vmOf(t) === 'sol' ? ANY_SOL : ANY_EVM;
    const sender = req.sender || any(req.from);
    const { ok, j } = await relayQuote({
      user: sender, recipient: req.recipient || any(req.to), refundTo: sender,
      originChainId: C.relay, destinationChainId: D.relay, originCurrency: bridgeId(req.from), destinationCurrency: bridgeId(req.to),
      amount: req.amount, tradeType: 'EXACT_INPUT', slippageTolerance: String(req.slippageBps),
    });
    if (!ok || !j.details?.currencyOut?.amount) throw Object.assign(new Error(j.message || 'No route'), j.errorCode === 'AMOUNT_TOO_LOW' ? { userText: 'Amount too small for this route' } : {});
    // The keyless answer nests each step's items; the newer one is flat.
    const steps = (j.steps || []).flatMap(s => s.items ? s.items.map(i => ({ ...i, id: s.id, kind: s.kind, requestId: s.requestId })) : [s]).filter(s => s.status !== 'complete');
    const work = steps.filter(s => !/^approv/.test(s.id)), appr = steps.find(s => /^approv/.test(s.id)), step = work[0];
    const id = j.requestId || step?.requestId || /requestId=(0x[0-9a-fA-F]+)/.exec(step?.check?.endpoint || '')?.[1];
    if (work.length !== 1 || step.kind !== 'transaction' || !step.data || !id) throw new Error('Unsupported route');
    const f = j.fees || {}, out = j.details.currencyOut, gasUsd = Number(f.gas?.amountUsd ?? j.originGas?.amountUsd) || 0;
    const feeUsd = f.relayer ? sum([f.relayer.amountUsd, f.app?.amountUsd]) : sum([f.execution, f.swap, f.platform, f.app].map(x => Math.abs(Number(x?.usd) || 0)));
    const q = {
      source: 'relay', name: 'Relay', detail: '', out: out.amount, min: out.minimumAmount || out.amount, fee: money(feeUsd), network: money(gasUsd), extraUsd: gasUsd,
      seconds: j.details.timeEstimate || null, inUsd: Number(j.details.currencyIn?.amountUsd) || null, outUsd: Number(out.amountUsd) || null,
      follow: () => ({ by: 'relay', id }),
    };
    if (C.vm === 'evm') {
      const t = step.data;
      if (Number(t.chainId) !== C.id || t.from?.toLowerCase() !== sender.toLowerCase() || BigInt(t.value || 0) !== (isNative(req.from) ? BigInt(req.amount) : 0n)) throw new Error('Unexpected transaction');
      if (appr && (appr.data?.to?.toLowerCase() !== req.from.address.toLowerCase() || !appr.data.data?.startsWith('0x095ea7b3'))) throw new Error('Unexpected approval');
      return { ...q, evmTx: { to: t.to, data: t.data, value: t.value || '0' }, spender: appr && !isNative(req.from) ? '0x' + appr.data.data.slice(34, 74) : null, // no approval step: none is missing
        prepare() { return prepareEvm(this); }, run(say) { return runEvm(this, say); } };
    }
    return {
      ...q,
      async prepare() {
        const names = step.data.addressLookupTableAddresses || [];
        const [block, acc] = await Promise.all([latest(), names.length ? rpc(MAIN_RPC, 'getMultipleAccounts', [names, { encoding: 'base64' }]) : { value: [] }]);
        const tables = names.map((n, i) => { // 56 bytes of header, then one address every 32 bytes
          const d = fromB64(acc.value[i].data[0]);
          return lookupTable(n, Array.from({ length: (d.length - 56) / 32 }, (_, k) => d.slice(56 + 32 * k, 88 + 32 * k)));
        });
        const list = step.data.instructions.filter(i => i.programId !== COMPUTE).map(i => ({ programId: i.programId, keys: i.keys, data: fromHex(i.data) }));
        this.ready = await finish(req.sender, list, tables, block);
      },
      run(say) { return runSolana(this, say, this.follow); },
    };
  }

  let lifiOffUntil = 0; const lifiRecent = new Map(); // 75 quotes per visitor every 2 hours
  async function lifi(req) {
    if (!req.sender || !req.recipient) throw new Error('Only asked when the swap can go ahead');
    if (Date.now() < lifiOffUntil) throw new Error('Limit reached');
    const url = LIFI + '/quote?' + new URLSearchParams({
      fromChain: CHAINS[chainOf(req.from)].lifi, toChain: CHAINS[chainOf(req.to)].lifi, fromToken: bridgeId(req.from), toToken: bridgeId(req.to),
      fromAmount: req.amount, fromAddress: req.sender, toAddress: req.recipient, slippage: String(req.slippageBps / 10000),
    });
    const known = lifiRecent.get(url);
    let j = known && Date.now() - known.at < 15000 && !req.fresh ? known.j : null;
    if (!j) {
      const r = await getJson(url, null, 9000);
      if (r.status === 429) { lifiOffUntil = Date.now() + Math.min(7200, Number(r.res.headers.get('ratelimit-reset')) || 600) * 1000; throw new Error('Limit reached'); }
      if (!r.ok || !r.j.transactionRequest || !r.j.estimate) throw new Error(r.j.message || 'No route');
      j = r.j; lifiRecent.clear(); lifiRecent.set(url, { j, at: Date.now() });
    }
    const e = j.estimate, C = CHAINS[chainOf(req.from)], t = j.transactionRequest, fees = e.feeCosts || [], apart = fees.filter(x => x.included === false);
    const gasUsd = sum((e.gasCosts || []).map(x => x.amountUSD));
    const q = {
      source: 'lifi', name: 'LI.FI', detail: String(j.toolDetails?.name || j.tool || '').replace(/[^\w .+-]/g, '').slice(0, 24), out: e.toAmount, min: e.toAmountMin,
      fee: money(sum(fees.map(x => x.amountUSD))), network: money(gasUsd), extraUsd: gasUsd + sum(apart.map(x => x.amountUSD)),
      seconds: e.executionDuration || null, inUsd: Number(e.fromAmountUSD) || null, outUsd: Number(e.toAmountUSD) || null,
      follow: hash => ({ by: 'lifi', hash, tool: j.tool, from: C.lifi, to: CHAINS[chainOf(req.to)].lifi }),
    };
    if (C.vm === 'evm') {
      const coinFees = apart.filter(x => x.token?.chainId === C.id && x.token.address === ZERO).reduce((a, x) => a + BigInt(x.amount), 0n);
      const most = (isNative(req.from) ? BigInt(req.amount) : 0n) + coinFees * 102n / 100n;
      if (Number(t.chainId) !== C.id || (t.from && t.from.toLowerCase() !== req.sender.toLowerCase()) || BigInt(t.value || 0) > most) throw new Error('Unexpected transaction');
      return { ...q, evmTx: { to: t.to, data: t.data, value: String(BigInt(t.value || 0)) }, spender: isNative(req.from) || e.skipApproval ? null : e.approvalAddress, prepare() { return prepareEvm(this); }, run(say) { return runEvm(this, say); } };
    }
    return { ...q, async prepare() { this.ready = await adopt(t.data, req.sender); }, run(say) { return runSolana(this, say, this.follow); } };
  }

  const SOURCES = { jupiter: jupiterOrder, 'jupiter-direct': jupiterBuild, raydium, relay, lifi };

  // ════ Compare ════════════════════════════════════════════════════════════
  // req: { from, to, amount (base units), slippageBps, sender, recipient, inputAccount }. Best first.
  async function compare(req) {
    const local = chainOf(req.from) === 'solana' && chainOf(req.to) === 'solana';
    const names = !local ? ['relay', 'lifi'] : CAIN_FEE_ON ? ['jupiter'] : ['jupiter', 'jupiter-direct', 'raydium'];
    const got = await Promise.allSettled(names.map(n => SOURCES[n](req)));
    const list = got.filter(g => g.status === 'fulfilled' && BigInt(g.value.out) > 0n).map(g => Object.assign(g.value, { req, at: Date.now() }));
    got.forEach((g, i) => { if (g.status === 'rejected') console.info('[CainSwap] ' + names[i] + ':', g.reason?.message); });
    if (!list.length) throw got.map(g => g.reason).find(r => r?.userText) || problem('No route found');

    // One price for the coin received, so every route is judged by the same measure
    const units = 10 ** req.to.decimals, priced = list.find(q => q.outUsd > 0);
    let each = priced ? priced.outUsd / (Number(priced.out) / units) : null, inUsd = list.find(q => q.inUsd > 0)?.inUsd ?? null;
    if (local && (each == null || inUsd == null)) {
      const [a, b] = await usdPrices([req.from.address, req.to.address]);
      each ??= b; inUsd ??= a && a * Number(req.amount) / 10 ** req.from.decimals;
    }
    for (const q of list) { q.inUsd = inUsd; q.outUsd = each == null ? null : each * Number(q.out) / units; }
    return list.sort((a, b) => {
      if (!local && each != null) { const d = (b.outUsd - (b.extraUsd || 0)) - (a.outUsd - (a.extraUsd || 0)); if (d) return d; }
      return BigInt(b.out) > BigInt(a.out) ? 1 : BigInt(b.out) < BigInt(a.out) ? -1 : 0;
    });
  }

  // ════ Follow a transfer ══════════════════════════════════════════════════
  // 'done' | 'partial' | 'refunded' | 'failed' | 'gone' | 'pending'
  async function track(rec) {
    const source = async () => !rec.src ? { state: 'pending' } : rec.src.by === 'sol' ? solState(rec.src.sig, rec.src.last, true) : evmState(rec.src.chain, rec.src.hash);
    const t = rec.track;
    if (!t) return (await source()).state;
    if (t.by === 'relay') {
      const { ok, j } = await getJson(RELAY + '/intents/status/v3?requestId=' + encodeURIComponent(t.id));
      if (ok && j.status === 'success') return 'done';
      if (ok && j.status === 'refund') return 'refunded';
      if (ok && j.status === 'failure') return j.refundFailReason ? 'failed' : 'pending'; // it retries or refunds first
      if (ok && !/^(waiting|unknown)$/.test(j.status)) return 'pending';
    } else {
      const { ok, j } = await getJson(LIFI + '/status?' + new URLSearchParams({ txHash: t.hash, bridge: t.tool, fromChain: t.from, toChain: t.to }));
      if (ok && j.status === 'DONE') return { PARTIAL: 'partial', REFUNDED: 'refunded' }[j.substatus] || 'done';
      if (ok && j.status === 'FAILED') return j.substatus === 'REFUNDED' ? 'refunded' : 'failed';
      if (ok && j.status === 'PENDING') return 'pending';
    }
    if (rec.landed) return 'pending';
    // The bridge has not seen it: did the first transaction ever run?
    const { state } = await source();
    return state === 'failed' || state === 'gone' ? state : 'pending';
  }

  // Coins on an EVM chain, by name or address
  async function searchEvm(chain, text) {
    const byAddress = /^0x[0-9a-fA-F]{40}$/.test(text);
    const { ok, j } = await getJson(RELAY + '/currencies/v2', { chainIds: [CHAINS[chain].id], limit: 20, ...(byAddress ? { address: text } : { term: text, verified: true }) });
    if (!ok || !Array.isArray(j)) throw new Error('Search failed');
    return j.filter(t => t.chainId === CHAINS[chain].id && /^0x[0-9a-fA-F]{40}$/.test(t.address) && t.decimals >= 0 && t.decimals <= 36);
  }

  window.cainSources = {
    CAIN_FEE_ON, CHAINS, QUOTE_TTL, WSOL, ZERO, chainOf, vmOf, keyOf, isNative, addressProblem, compare, track, searchEvm, evmBalance,
    evm, evmWallets, connectEvm, disconnectEvm,
    evmTools: { chainRpc, onChain, mined, allowance, sendEvm }, // used by revert-earn.js
  };
})();
