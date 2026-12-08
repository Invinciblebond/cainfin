// Cain Finance - Swap Page Integration Layer
// Connects the existing swap UI to the Jupiter Meta-Aggregator engine (swap.js).
//
// Load order in the page:
//   <script src="https://cdn.jsdelivr.net/npm/@solana/web3.js@1.95.3/lib/index.iife.min.js"></script>
//   <script>window.solanaWeb3 = solanaWeb3;</script>
//   <script src="/js/wallet.js" defer></script>
//   <script src="/js/swap.js" defer></script>
//   ... keep your TOKENS array + UI helpers (updateTokenUI, flip, openModal, etc) ...
//   <script src="/js/swap-page-integration.js" defer></script>
//
// DELETE from the page's inline script (this file replaces them):
//   RATES, getRate, the demo onAmountChange, the demo doSwap, the routeTimer block.
// KEEP: updateTokenUI, flip, setPct, selectPair, selectRoute, slippage fns,
//       openModal/closeModal, filterTokens, selectToken, drawer, sidebar, dropdown.

(function () {
  // Cain's 0.5% swap fee. Temporarily off: set to true to charge it again.
  // While off, Jupiter still takes its own fee: 0 to 0.1%, or 0.5% on coins under a day old.
  const CAIN_FEE_ON = false;

  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }

  // ─── Patch fetchOrder ─────────────────────────────────────────────────
  // swap.js's fetchOrder has two problems this fixes:
  // 1. It uses SOLANA_TOKENS (only USDC+SOL) - live registry tokens fail silently.
  // 2. It treats data.error as fatal, discarding valid outAmount data.
  //    Jupiter returns error:"Insufficient funds" on valid 200 quotes when
  //    taker balance is low - the price is real, only the tx build failed.
  function patchFetchOrder() {
    const PROXY = 'https://cain-jupiter-proxy.doffecul.workers.dev';
    let _seq = 0;

    window.cainSwap.fetchOrder = async function(fromSym, toSym, uiAmount, slippagePct) {
      const fromT = window.fromToken;
      const toT   = window.toToken;

      if (!fromT?.address || !toT?.address) {
        return { error: 'unconfigured', message: 'Token missing mint address' };
      }
      if (!uiAmount || Number(uiAmount) <= 0) return { error: 'empty' };

      let amount;
      try {
        amount = window.cainSwap.toBaseUnits(String(uiAmount), fromT.decimals);
      } catch(e) {
        return { error: 'amount', message: String(e.message) };
      }

      const wallet = window.cainWallet;
      const taker = (wallet?.ready && wallet.chain === 'solana') ? wallet.address : null;

      const params = new URLSearchParams({
        inputMint: fromT.address,
        outputMint: toT.address,
        amount,
      });
      if (CAIN_FEE_ON) {
        params.set('referralAccount', 'Ck32dSfvG7JGam2QrrWLeF1qu8vw71Szh1knM8rnrPRx');
        params.set('referralFee', '50');
      }
      if (taker) params.set('taker', taker);
      if (slippagePct != null) params.set('slippageBps', String(Math.round(slippagePct * 100)));

      const seq = ++_seq;
      try {
        const res = await fetch(PROXY + '/order?' + params);
        const data = await res.json();

        if (seq !== _seq) return { error: 'stale' };

        if (!data.outAmount) {
          return { error: 'api', message: data.error || 'No route found' };
        }

        const outAmount = window.cainSwap.fromBaseUnits(data.outAmount, toT.decimals);

        // Store executable order so execute() can be patched later to use it
        window.cainSwap._pendingOrder = (data.transaction && data.requestId) ? {
          transaction: data.transaction,
          requestId:   data.requestId,
          taker,
          fetchedAt:   Date.now(),
        } : null;

        return {
          ok:             true,
          hasTransaction: !!(data.transaction && data.transaction.length > 0),
          outAmount,
          router:         data.router,
          mode:           data.mode,
          feeBps:         data.feeBps,
          softError:      data.error || null,
          raw:            data,
        };
      } catch(e) {
        if (seq !== _seq) return { error: 'stale' };
        return { error: 'network', message: String(e) };
      }
    };
  }

  // ─── Patch execute ────────────────────────────────────────────────────
  // swap.js's executeJupiterSwap reads module-scoped `currentOrder` which
  // never gets set by our patched fetchOrder. We patch execute to use
  // window.cainSwap._pendingOrder instead.
  function patchExecute() {
    const PROXY = 'https://cain-jupiter-proxy.doffecul.workers.dev';
    const QUOTE_TTL_MS = 30_000;

    window.cainSwap.execute = async function() {
      const wallet = window.cainWallet;
      if (!wallet?.ready || wallet.chain !== 'solana') {
        throw new Error('Connect a Solana wallet first');
      }
      const order = window.cainSwap._pendingOrder;
      if (!order?.transaction || !order?.requestId) {
        throw new Error('No executable order - get a fresh quote');
      }
      if (Date.now() - order.fetchedAt > QUOTE_TTL_MS) {
        window.cainSwap._pendingOrder = null;
        throw new Error('Quote expired - please refresh and try again');
      }

      if (order.taker !== wallet.address) {
        window.cainSwap._pendingOrder = null;
        throw new Error('Quote expired - wallet changed');
      }

      const { VersionedTransaction } = window.solanaWeb3;
      const txBytes = Uint8Array.from(atob(order.transaction), c => c.charCodeAt(0));
      const tx = VersionedTransaction.deserialize(txBytes);

      const signed = await wallet.provider.signTransaction(tx);

      function toWireBytes(s) {
        if (!s) throw new Error('Signing returned nothing');
        if (typeof s.serialize === 'function') return s.serialize();
        const c = s.signedTransaction ?? s;
        if (c instanceof Uint8Array) return c;
        if (Array.isArray(c)) return Uint8Array.from(c);
        if (c instanceof ArrayBuffer) return new Uint8Array(c);
        if (typeof c === 'string') return Uint8Array.from(atob(c), x => x.charCodeAt(0));
        if (typeof c.serialize === 'function') return c.serialize();
        throw new Error('Unrecognized signed-transaction shape');
      }
      const wireBytes = toWireBytes(signed);
      let bin = '';
      for (let i = 0; i < wireBytes.length; i++) bin += String.fromCharCode(wireBytes[i]);
      const signedB64 = btoa(bin);

      const res = await fetch(`${PROXY}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signedTransaction: signedB64, requestId: order.requestId }),
      });
      const result = await res.json();
      window.cainSwap._pendingOrder = null;

      if (!res.ok) throw new Error(result.error || `Execute failed (${res.status})`);
      if (result.status !== 'Success') {
        const codes = {'-1':'Order expired','-2':'Invalid transaction','-3':'Invalid message','-1000':'Failed to land - try again','-2003':'Quote expired','-2004':'Swap rejected'};
        throw new Error(codes[String(result.code)] || result.error || 'Swap failed to land');
      }
      return { signature: result.signature, inputAmountResult: result.inputAmountResult, outputAmountResult: result.outputAmountResult };
    };
  }

  // ─── Say what is short instead of a bare "Insufficient funds" ───────────
  // Returns null when the wallet's balance does not explain the failure.
  const SOL = 'So11111111111111111111111111111111111111112';
  const FEE_RESERVE = 5000000n; // 0.005 SOL
  function shortfall(token, amount, quoted) {
    if (!window.cainWallet?.ready || !window.heldRaw) return null;
    const held = window.heldRaw(token.address), sol = window.heldRaw(SOL);
    const want = BigInt(window.cainSwap.toBaseUnits(amount, token.decimals));
    if (held != null && want > held) return 'Not enough ' + token.symbol;
    if (sol == null) return null;
    if (token.address === SOL) return want + FEE_RESERVE > sol ? 'Leave 0.005 SOL for network fees' : null;
    return quoted && sol < FEE_RESERVE ? 'Add a little SOL for network fees' : null;
  }

  // ─── Real order-driven amount handler ──────────────────────────────────
  let _run = 0;
  async function onAmountChange() {
    const run = ++_run;
    window.cainSwap._pendingOrder = null; // never sign a quote for an earlier amount, token or wallet
    const fromInput = document.getElementById('from-input');
    const toInput = document.getElementById('to-input');
    const cta = document.getElementById('swap-cta');
    const det = document.getElementById('detail-block');
    const rp = document.getElementById('route-panel');
    const val = parseFloat(fromInput.value);

    const fromSym = window.fromToken.symbol;
    const toSym = window.toToken.symbol;
    const payToken = window.fromToken;
    // Keep the typed digits: turning them into a number loses precision on large balances.
    const amount = /^\d+(\.\d+)?$/.test(fromInput.value) ? fromInput.value
      : val > 0 ? val.toFixed(Math.min(payToken.decimals, 20)) : '';

    if (!val || val <= 0) {
      toInput.value = '';
      document.getElementById('from-usd').textContent = '$0.00';
      document.getElementById('to-usd').textContent = '$0.00';
      cta.textContent = 'Enter an amount';
      cta.className = 'swap-btn swap-btn-disabled';
      det.style.display = 'none';
      rp.classList.remove('visible');
      clearTimeout(window.__quoteTimer);
      return;
    }

    document.getElementById('from-usd').textContent =
      '$' + val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    rp.classList.add('visible');
    document.getElementById('route-loading').style.display = 'block';
    document.getElementById('route-results').style.display = 'none';
    cta.textContent = 'Fetching best price…';
    cta.className = 'swap-btn swap-btn-disabled';

    clearTimeout(window.__quoteTimer);
    window.__quoteTimer = setTimeout(async () => {
      const slip = (window.slippage != null && window.slippage !== 0.5) ? window.slippage : null;
      const q = await window.cainSwap.fetchOrder(fromSym, toSym, amount, slip);

      if (run !== _run) { if (q.ok) window.cainSwap._pendingOrder = null; return; }
      if (q.error === 'stale') return;

      if (q.error === 'config') {
        ctaFail(cta, rp, 'Proxy not configured');
        return;
      }
      if (q.error === 'unconfigured') {
        ctaFail(cta, rp, 'Token not yet supported');
        return;
      }
      if (q.error === 'amount') {
        ctaFail(cta, rp, 'Invalid amount');
        return;
      }
      if (!q.ok) {
        ctaFail(cta, rp, shortfall(payToken, amount, false) || 'No route found');
        return;
      }

      // Fill output + details
      const out = parseFloat(q.outAmount);
      toInput.value = out.toFixed(4);
      const outUsd = q.raw?.outUsdValue;
      document.getElementById('to-usd').textContent = outUsd != null
        ? '$' + outUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : '';
      const inUsd = q.raw?.inUsdValue;
      if (inUsd != null) {
        document.getElementById('from-usd').textContent =
          '$' + inUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
      document.getElementById('d-rate').textContent =
        '1 ' + fromSym + ' = ' + (out / val).toFixed(4) + ' ' + toSym;
      const impactEl = document.getElementById('d-impact');
      if (impactEl) {
        impactEl.textContent = q.feeBps == null ? ' - ' : q.feeBps === 0 ? 'No fee' : (q.feeBps / 100).toFixed(2) + '% fee';
        impactEl.style.color = '#4ade80';
      }
      const minEl = document.getElementById('d-min');
      if (minEl) minEl.textContent = out.toFixed(4) + ' ' + toSym;
      det.style.display = 'block';

      renderRoute(q.router, out);

      // CTA: wallet state takes priority, then soft errors, then ready-to-swap
      if (!window.cainWallet?.ready || window.cainWallet.chain !== 'solana') {
        cta.textContent = 'Connect wallet to swap';
        cta.className = 'swap-btn swap-btn-disabled';
      } else if (q.softError) {
        // The balance on screen may be old: read it again before naming what is short.
        if (window.refreshSwapBalances) await window.refreshSwapBalances();
        if (run !== _run) return;
        cta.textContent = shortfall(payToken, amount, true) || q.softError;
        cta.className = 'swap-btn swap-btn-disabled';
      } else if (!q.hasTransaction) {
        cta.textContent = 'Preparing transaction…';
        cta.className = 'swap-btn swap-btn-disabled';
      } else {
        cta.textContent = 'Swap ' + fromSym + ' → ' + toSym;
        cta.className = 'swap-btn swap-btn-active';
      }

      document.getElementById('route-loading').style.display = 'none';
      document.getElementById('route-results').style.display = 'flex';
    }, 400);
  }

  function ctaFail(cta, rp, msg) {
    cta.textContent = msg;
    cta.className = 'swap-btn swap-btn-disabled';
    document.getElementById('route-loading').style.display = 'none';
    rp.classList.remove('visible');
  }

  // ─── Render the winning router into the existing route panel ───────────
  function renderRoute(router, outAmount) {
    const out0 = document.getElementById('route-0-out');
    if (out0) out0.textContent = outAmount.toLocaleString('en-US', { maximumFractionDigits: 4 });

    const labelMap = { iris: 'Metis', jupiterz: 'JupiterZ RFQ', dflow: 'DFlow', okx: 'OKX' };
    const routerLabel = labelMap[router] || router || 'Best route';
    const hopNote = document.querySelector('#route-results .route-option.best span[style*="margin-left:auto"]');
    if (hopNote) hopNote.textContent = `${routerLabel} · best price`;

    // Jupiter already returns the single best route - hide the demo alt row
    const alt = document.querySelectorAll('#route-results .route-option')[1];
    if (alt) alt.style.display = 'none';
  }

  // ─── Real swap execution ──────────────────────────────────────────────
  async function doSwap() {
    const cta = document.getElementById('swap-cta');

    if (!window.cainWallet?.ready || window.cainWallet.chain !== 'solana') {
      window.connectWallet?.();
      return;
    }

    if (!window.cainSwap._pendingOrder) return; // no quote ready for what is on screen

    const fromSym = window.fromToken.symbol;
    const toSym = window.toToken.symbol;
    const amount = document.getElementById('from-input').value;

    cta.textContent = 'Confirm in wallet…';
    cta.className = 'swap-btn swap-btn-disabled';

    try {
      const result = await window.cainSwap.execute();
      window.cainSwap.record(fromSym, toSym, amount, result.signature);

      cta.textContent = '✓ Swap confirmed';
      renderHistory();
      window.refreshSwapBalances?.();

      setTimeout(() => {
        document.getElementById('from-input').value = '';
        onAmountChange();
      }, 2000);
    } catch (e) {
      console.error('[CainSwap] swap failed:', e);
      const msg = String(e.message || '');
      if (msg.includes('User rejected') || msg.includes('rejected')) {
        cta.textContent = 'Cancelled';
      } else if (msg.includes('expired')) {
        cta.textContent = 'Quote expired - refreshing';
        setTimeout(() => onAmountChange(), 600);
        return;
      } else {
        cta.textContent = 'Swap failed';
      }
      cta.className = 'swap-btn swap-btn-active';
      // A failed order can't be reused, so get a new quote; a cancelled one is still good.
      const run = _run;
      setTimeout(() => {
        if (run !== _run) return;
        if (window.cainSwap._pendingOrder) cta.textContent = `Swap ${fromSym} → ${toSym}`;
        else onAmountChange();
      }, 2500);
    }
  }

  // ─── Recent drawer from real history ───────────────────────────────────
  function renderHistory() {
    const drawer = document.querySelector('#recent-drawer > div:last-child');
    if (!drawer) return;
    const hist = window.cainSwap.history();
    if (!hist.length) return; // keep demo rows until first real swap

    drawer.innerHTML = hist.map(h => {
      const ago = timeAgo(h.ts);
      return `<div class="txn-row">
        <div>
          <div style="font-size:13px;font-weight:500;color:#ccc;">${h.from} → ${h.to}</div>
          <div style="font-size:11px;color:#555;margin-top:2px;">${h.amount} ${h.from} · ${ago}</div>
        </div>
        <a href="https://solscan.io/tx/${h.sig}" target="_blank" style="display:flex;align-items:center;gap:6px;text-decoration:none;">
          <div class="status-dot" style="background:#4ade80;"></div>
          <span style="font-size:11px;color:#4ade80;">View</span>
        </a>
      </div>`;
    }).join('');
  }

  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  }

  // ─── Wallet UI bridge (this page's #wallet-connected / #wallet-disconnected) ──
  // wallet.js syncUI() targets #wallet-btn which doesn't exist on the swap page,
  // so we mirror the real connection state into this page's own markup here.
  function syncSwapWalletUI() {
    const disc = document.getElementById('wallet-disconnected');
    const conn = document.getElementById('wallet-connected');
    if (!disc || !conn) return;

    const w = window.cainWallet;
    if (w?.ready && w.address) {
      disc.style.display = 'none';
      conn.style.display = 'inline-block';

      const short = `${w.address.slice(0, 6)}...${w.address.slice(-4)}`;
      const isSol = w.chain === 'solana';

      // Top button: chain badge + short address
      const badge = conn.querySelector('.eth-badge');
      if (badge) {
        badge.textContent = isSol ? 'SOL' : 'ETH';
        badge.style.background = isSol ? 'rgba(168,159,242,0.2)' : 'rgba(99,102,241,0.2)';
        badge.style.color = isSol ? '#a78bfa' : '#818cf8';
      }
      const btnAddr = conn.querySelector('.connected-btn span[style*="monospace"]');
      if (btnAddr) btnAddr.textContent = short;

      // Dropdown body: full short address + balance
      const ddAddr = conn.querySelector('.wallet-addr');
      if (ddAddr) ddAddr.textContent = short;
      const ddBal = conn.querySelector('.wallet-bal');
      if (ddBal) ddBal.textContent = w.balance != null
        ? `${w.balance} ${isSol ? 'SOL' : 'ETH'}`
        : ' - ';
    } else {
      disc.style.display = 'inline-block';
      conn.style.display = 'none';
    }
  }

  // ─── Wire overrides ────────────────────────────────────────────────────
  ready(() => {
    if (!CAIN_FEE_ON) {
      // The holder discount in this tooltip only means something while the fee is on.
      const title = document.querySelector('.fee-tooltip-title'), body = document.querySelector('.fee-tooltip-body');
      if (title) title.textContent = 'No Cain fee';
      if (body) body.textContent = 'Cain is not charging a swap fee right now. Any fee shown is charged by Jupiter.';
    }
    patchFetchOrder();
    patchExecute();

    window.onAmountChange = onAmountChange;
    window.doSwap = doSwap;

    // Replace this page's demo connect/disconnect with the real wallet.
    window.simulateConnect = () => window.connectWallet?.();
    window.simulateDisconnect = () => window.disconnectWallet?.();

    renderHistory();
    syncSwapWalletUI();

    // Keep wallet UI in sync - does NOT re-fetch prices (only fetches on input change).
    window.__cainSwapObs = setInterval(() => {
      syncSwapWalletUI();
    }, 3000);
  });
})();