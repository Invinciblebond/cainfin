// Cain Finance - Swap page controller.
// Connects the swap card in Swap.html to the sources in swap-sources.js: asks for quotes as the amount
// changes, lists them best first, runs the chosen one, and follows transfers until they arrive.
//
// Load order: web3.js, /js/swap.js (unit helpers, history), the page's own script, /js/swap-sources.js, this file.

(function () {
  const X = window.cainSources, { CHAINS, chainOf, vmOf, isNative } = X;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const usd = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const short = a => a.slice(0, 6) + '…' + a.slice(-4);
  const SOL_RESERVE = 5000000n; // 0.005 SOL

  // Rounded down, with enough digits to be useful for tiny amounts
  function amountText(raw, decimals) {
    const [whole, frac = ''] = window.cainSwap.fromBaseUnits(raw, decimals).split('.');
    const keep = whole !== '0' ? 4 : Math.min(decimals, (/^0*/.exec(frac)[0].length) + 4);
    const f = frac.slice(0, keep).replace(/0+$/, '');
    return f ? whole + '.' + f : whole;
  }
  const commas = s => s.replace(/^\d+/, w => BigInt(w).toLocaleString('en-US'));

  // ─── Wallets and the receiving address ─────────────────────────────────
  const solAddress = () => window.cainWallet?.ready && window.cainWallet.chain === 'solana' ? window.cainWallet.address : null;
  const walletFor = t => vmOf(t) === 'sol' ? solAddress() : X.evm.address;
  let typedRecipient = null; // set only when the visitor types one; otherwise their connected wallet is used

  // { address, problem }. Between two chains of the same kind, coins go back to the paying wallet.
  function recipient() {
    const to = window.toToken;
    if (vmOf(to) === vmOf(window.fromToken)) return { address: walletFor(to), problem: null };
    const address = (typedRecipient ?? walletFor(to) ?? '').trim();
    return address ? { address, problem: X.addressProblem(address, to) } : { address: null, problem: null };
  }

  function renderCross() {
    const from = window.fromToken, to = window.toToken, mixed = vmOf(from) !== vmOf(to), hasEvm = vmOf(from) === 'evm' || vmOf(to) === 'evm';
    $('evm-box').style.display = hasEvm ? '' : 'none';
    $('recv-box').style.display = mixed ? '' : 'none';
    if (hasEvm) {
      const on = X.evm.address, list = X.evmWallets(), need = vmOf(from) === 'evm';
      $('evm-state').textContent = on ? X.evm.name + ' · ' + short(on) : need ? 'Connect the wallet you pay from' : 'Optional: fills in your address';
      $('evm-actions').innerHTML = on ? '<button type="button" class="pill sm" data-evm-off>Disconnect</button>'
        : !list.length ? '<span class="muted small">No Ethereum wallet found in this browser</span>'
        : list.map(w => `<button type="button" class="pill sm" data-evm="${esc(w.id)}">${w.icon ? `<img src="${esc(w.icon)}" alt="">` : ''}${list.length > 1 ? esc(w.name) : 'Connect ' + esc(w.name)}</button>`).join('');
    }
    if (mixed) {
      const r = recipient(), input = $('recv-input'), name = CHAINS[chainOf(to)].name;
      if (document.activeElement !== input) input.value = typedRecipient ?? walletFor(to) ?? '';
      input.placeholder = vmOf(to) === 'evm' ? '0x…' : 'Solana address';
      $('recv-label').textContent = 'Receive at, on ' + name;
      $('recv-own').style.display = walletFor(to) && typedRecipient != null && typedRecipient !== walletFor(to) ? '' : 'none';
      $('recv-note').textContent = r.problem || 'Use a wallet you control. Exchange deposit addresses can lose the coins.';
      $('recv-note').style.color = r.problem ? '#f87171' : '';
    }
  }

  // ─── What is short ─────────────────────────────────────────────────────
  // Null when the wallet's balance does not explain a failure.
  function shortfall(token, raw, failed) {
    const held = window.heldRaw(token);
    if (held != null && raw > held) return 'Not enough ' + token.symbol;
    if (vmOf(token) !== 'sol' || !failed) return null;
    const sol = window.heldRaw({ address: X.WSOL });
    if (sol == null) return null;
    if (isNative(token)) return raw + SOL_RESERVE > sol ? 'Leave 0.005 SOL for network fees' : null;
    return sol < SOL_RESERVE ? 'Add a little SOL for network fees' : null;
  }

  // ─── Quotes ────────────────────────────────────────────────────────────
  let run = 0, timer = null, list = [], pick = -1, busy = false, keepText = false;

  function setCta(text, active) { const c = $('swap-cta'); c.textContent = text; c.className = 'swap-btn ' + (active ? 'swap-btn-active' : 'swap-btn-disabled'); }
  function clearQuote() { list = []; pick = -1; $('to-input').value = ''; $('to-usd').textContent = ''; $('detail-block').style.display = 'none'; $('swap-warn').style.display = 'none'; }

  function typedAmount() {
    const v = $('from-input').value, n = parseFloat(v), dec = window.fromToken.decimals;
    if (!(n > 0)) return null;
    // Keep the typed digits: turning them into a number loses precision on large balances.
    const s = /^\d+(\.\d+)?$/.test(v) ? v : n.toFixed(Math.min(dec, 20));
    const raw = BigInt(window.cainSwap.toBaseUnits(s, dec));
    return raw > 0n ? { raw, text: s } : null;
  }

  function onAmountChange() {
    if (busy) return; // a swap is being signed or sent: what is on screen must stay what it was
    const mine = ++run;
    clearTimeout(timer);
    clearQuote();
    keepText = false;
    renderCross();
    const amount = typedAmount(), panel = $('route-panel');
    if (!amount) {
      $('from-usd').textContent = $('to-usd').textContent = '$0.00';
      panel.classList.remove('visible');
      return setCta('Enter an amount');
    }
    const from = window.fromToken, to = window.toToken, sender = walletFor(from), r = recipient();
    $('from-usd').textContent = '';
    const crossing = chainOf(from) !== 'solana' || chainOf(to) !== 'solana';
    $('route-scan').textContent = crossing ? 'Asking Relay and LI.FI for the best bridge…' : 'Asking Jupiter and Raydium for the best price…';
    panel.classList.add('visible');
    $('route-loading').style.display = 'block';
    $('route-results').style.display = 'none';
    setCta('Comparing prices…');
    timer = setTimeout(() => quote(mine, {
      from, to, amount: amount.raw.toString(), slippageBps: Math.max(1, Math.round((window.slippage || 0.5) * 100)),
      sender, recipient: r.problem ? null : r.address, inputAccount: window._walletBalances?.[from.address]?.account,
    }, r), crossing ? 800 : 400);
  }

  async function quote(mine, req, r) {
    let found;
    try { found = await X.compare(req); }
    catch (e) {
      if (mine !== run) return;
      $('route-panel').classList.remove('visible');
      return setCta(shortfall(req.from, BigInt(req.amount), false) || e.userText || 'No route found');
    }
    if (mine !== run) return;
    list = found; pick = 0;
    $('route-loading').style.display = 'none';
    $('route-results').style.display = 'flex';
    show();
    if (!req.sender) return setCta(vmOf(req.from) === 'evm' ? 'Connect an Ethereum wallet to swap' : 'Connect wallet to swap', true);
    if (!req.recipient) return setCta(r.problem || 'Enter the receiving address');
    const lack = shortfall(req.from, BigInt(req.amount), false);
    if (lack) return setCta(lack);
    await ready(mine, 0, true);
  }

  // Test-runs a route before offering it. From the top, a route that fails makes way for the next one.
  async function ready(mine, start, goOn) {
    setCta('Checking the route…');
    let why = null;
    for (let i = start; i < list.length; i++) {
      const q = list[i];
      try {
        if (!q.ready) await q.prepare();
        if (mine !== run) return;
        pick = i; show();
        return offer();
      } catch (e) {
        if (mine !== run) return;
        console.info('[CainSwap] ' + q.name + ' can\'t be used:', e.message);
        q.failed = true; why ||= e.userText; show();
        if (!goOn) break;
      }
    }
    // The balance on screen may be old: read it again before naming what is short.
    await window.refreshSwapBalances?.();
    if (mine !== run) return;
    const q = list[start];
    setCta(shortfall(q.req.from, BigInt(q.req.amount), true) || why || (goOn ? 'No route works right now' : 'This route can\'t be used now'));
  }

  const lost = q => q.inUsd > 0 && q.outUsd != null ? 1 - q.outUsd / q.inUsd : 0;
  function offer() {
    const q = list[pick], l = lost(q);
    const apart = chainOf(q.req.from) !== chainOf(q.req.to);
    setCta(l > 0.15 ? `Swap anyway, losing ${Math.round(l * 100)}%` : `Swap ${q.req.from.symbol} → ${q.req.to.symbol}${apart ? ' on ' + CHAINS[chainOf(q.req.to)].name : ''}`, true);
  }

  function selectRoute(i) {
    if (busy || !list[i] || i === pick && list[i].ready) return;
    pick = i; show();
    const q = list[i];
    if (q.req.sender && q.req.recipient && !shortfall(q.req.from, BigInt(q.req.amount), false)) ready(++run, i, false);
  }

  function arrival(s) { return s < 5 ? 'A few seconds' : s < 60 ? '≈ ' + Math.round(s) + ' seconds' : '≈ ' + Math.round(s / 60) + ' min'; }

  // Fills the card and the route list from the picked quote
  function show() {
    const q = list[pick], { from, to } = q.req, out = amountText(q.out, to.decimals);
    $('to-input').value = out;
    $('from-usd').textContent = q.inUsd != null ? usd(q.inUsd) : '';
    $('to-usd').textContent = q.outUsd != null ? usd(q.outUsd) : '';
    const each = Number(q.out) / 10 ** to.decimals / (Number(q.req.amount) / 10 ** from.decimals);
    $('d-rate').textContent = `1 ${from.symbol} = ${each >= 1 ? each.toLocaleString('en-US', { maximumFractionDigits: 4 }) : each.toPrecision(4)} ${to.symbol}`;
    $('d-impact').textContent = q.fee;
    $('d-min').textContent = commas(amountText(q.min, to.decimals)) + ' ' + to.symbol;
    if (q.ready?.lamports) q.network = '≈ ' + (q.ready.lamports / 1e9).toFixed(6) + ' SOL';
    $('d-network').textContent = q.network;
    const apart = chainOf(from) !== chainOf(to);
    $('d-time-row').style.display = apart ? '' : 'none';
    $('d-time').textContent = q.seconds ? arrival(q.seconds) : '-';
    $('detail-block').style.display = 'block';
    const l = lost(q), warn = $('swap-warn');
    warn.style.display = l > 0.03 ? '' : 'none';
    warn.textContent = l > 0.03 ? `You get back about ${(l * 100).toFixed(l < 0.1 ? 1 : 0)}% less than you pay in (${usd(q.inUsd)} in, ${usd(q.outUsd)} out). ${apart ? 'Fixed bridge costs hit small amounts hardest.' : 'This coin may have little liquidity.'}` : '';

    const top = list.find(x => !x.failed) || list[0];
    // Between chains the costs paid on top differ a lot, so routes are compared after them, as compare() ranked them.
    const crossing = chainOf(from) !== 'solana' || chainOf(to) !== 'solana';
    const worth = x => crossing && x.outUsd != null ? x.outUsd - (x.extraUsd || 0) : Number(x.out);
    $('route-count').textContent = list.length > 1 ? list.length + ' compared' + (crossing ? ', after network costs' : '') : '1 available';
    $('route-results').innerHTML = list.map((x, i) => {
      const gap = x === top ? null : (worth(x) / worth(top) - 1) * 100;
      const badge = x.failed ? 'Unavailable' : x === top ? 'Best' : (gap > -0.005 && gap < 0.005 ? 'Same' : (gap > 0 ? '+' : '') + gap.toFixed(2) + '%');
      return `<button type="button" class="route-option${i === pick ? ' best' : ''}" data-route="${i}" aria-pressed="${i === pick}">
        <div class="row-between" style="margin-bottom:8px"><span class="row" style="gap:8px"><span class="white">${esc(x.name)}</span><span class="route-badge ${x === top && !x.failed ? 'badge-best' : 'badge-alt'}">${badge}</span></span><span>${esc(commas(amountText(x.out, to.decimals)))} ${esc(to.symbol)}</span></div>
        <div class="row-between muted small"><i>${esc([x.detail && 'via ' + x.detail, x.fee === 'No fee' ? 'No added fee' : 'Fee ' + x.fee].filter(Boolean).join(' · '))}</i><i>${x.seconds && apart ? arrival(x.seconds) : ''}</i></div>
      </button>`;
    }).join('');
  }

  // ─── Swap ──────────────────────────────────────────────────────────────
  async function doSwap() {
    if (busy) return;
    const from = window.fromToken;
    if (!walletFor(from)) {
      if (vmOf(from) === 'sol') return window.connectWallet?.();
      const w = X.evmWallets();
      if (w.length === 1) return connect(w[0].id);
      return $('evm-box').scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    const q = list[pick];
    if (!q?.ready || q.used || q.failed || keepText) return; // nothing ready for what is on screen
    const r = recipient();
    if (q.req.sender !== walletFor(from) || q.req.recipient !== r.address || r.problem) return onAmountChange();
    if (Date.now() - q.at > X.QUOTE_TTL) { setCta('Quote expired - refreshing'); return onAmountChange(); }

    busy = true;
    const { to } = q.req, rec = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 8), ts: Date.now(), from: from.symbol, to: to.symbol, amount: $('from-input').value, via: q.name };
    if (chainOf(from) !== chainOf(to)) rec.path = CHAINS[chainOf(from)].name + ' to ' + CHAINS[chainOf(to)].name;
    let after = null;
    try {
      const sent = await q.run(text => setCta(text));
      const moving = !!sent.track;
      save({ ...rec, sig: sent.hash, url: sent.url, track: sent.track, landed: true, state: moving ? 'pending' : 'done' });
      setCta(moving ? `✓ Sent - arriving on ${CHAINS[chainOf(to)].name}` : '✓ Swap confirmed');
      after = () => { $('from-input').value = ''; onAmountChange(); };
    } catch (e) {
      console.error('[CainSwap] swap failed:', e);
      if (e.unconfirmed) {
        // It may still land, so keep following it and don't offer the same swap again.
        save({ ...rec, sig: e.sent?.hash, url: e.sent?.url, src: e.sent?.src, track: e.sent?.track, state: e.sent?.src ? 'pending' : 'unsure' });
        setCta(e.userText);
        keepText = true;
      } else {
        const cancelled = !e.userText && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || '') || e.name === 'WalletSignTransactionError');
        setCta(cancelled ? 'Cancelled' : e.userText || 'Swap failed');
        // A cancelled quote is still good while it is fresh. Anything else needs a new one.
        after = () => cancelled && !q.used && Date.now() - q.at < X.QUOTE_TTL ? offer() : onAmountChange();
      }
    }
    busy = false;
    window.refreshSwapBalances?.();
    const mine = run;
    if (after) setTimeout(() => { if (mine === run && !busy) after(); }, 2500);
    follow();
  }

  async function connect(id) {
    try { await X.connectEvm(id); }
    catch (e) { $('evm-state').textContent = e.userText || (e.code === 4001 ? 'Cancelled in the wallet' : 'The wallet did not connect'); }
  }

  // ─── Recent swaps, kept in this browser ────────────────────────────────
  const KEY = 'cain_swaps';
  const history = () => { try { const h = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(h) ? h : []; } catch (_) { return []; } };
  function store(h) { try { localStorage.setItem(KEY, JSON.stringify(h)); } catch (_) { /* private window */ } renderHistory(h); }
  function save(rec) { store([rec, ...history()].filter((h, i) => i < 25 || h.state === 'pending')); }

  const STATES = {
    done: ['View', '#4ade80'], pending: ['On the way', '#fbbf24'], unsure: ['Check', '#fbbf24'], partial: ['Arrived as another coin', '#fbbf24'],
    refunded: ['Refunded', '#fbbf24'], failed: ['Failed', '#f87171'], gone: ['Not sent', '#f87171'],
  };
  function renderHistory(h = history()) {
    const box = document.querySelector('#recent-drawer > div:last-child');
    if (!box || !h.length) return;
    box.innerHTML = h.map(x => {
      const [text, colour] = STATES[x.state || 'done'] || STATES.unsure, url = x.url || (x.sig ? CHAINS.solana.tx + x.sig : '');
      const right = `<div class="status-dot"></div><span style="font-size:12px">${x.state === 'pending' && !x.track ? 'Checking' : text}</span>`, at = `class="txn-state" style="display:flex;align-items:center;gap:6px;text-decoration:none;flex-shrink:0;color:${colour} !important"`;
      return `<div class="txn-row"><div>
          <div style="font-size:13px;font-weight:500;color:#ccc;">${esc(x.from)} → ${esc(x.to)}</div>
          <div style="font-size:11px;color:#777;margin-top:2px;">${esc([x.amount + ' ' + x.from, x.path, x.via, timeAgo(x.ts)].filter(Boolean).join(' · '))}</div>
        </div>${/^https:\/\//.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener" ${at}>${right}</a>` : `<span ${at}>${right}</span>`}</div>`;
    }).join('');
  }
  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago';
  }

  // Checks unfinished transfers, often at first and then less, also after the page was closed and reopened
  let following = false;
  async function follow() {
    if (following) return;
    following = true;
    try {
      for (;;) {
        const open = history().filter(h => h.state === 'pending' && Date.now() - h.ts < 7 * 86400000);
        if (!open.length) break;
        for (const h of open) {
          const state = await X.track(h).catch(() => 'pending');
          if (state === 'pending') continue;
          store(history().map(x => x.id === h.id ? { ...x, state } : x)); // read again: another tab may have changed it
          window.refreshSwapBalances?.();
        }
        const age = Date.now() - Math.max(...open.map(h => h.ts));
        await new Promise(r => setTimeout(r, age < 120000 ? 5000 : age < 900000 ? 20000 : 60000));
      }
    } finally { following = false; }
  }

  // ─── Wire up ───────────────────────────────────────────────────────────
  if (!X.CAIN_FEE_ON) {
    // The holder discount in this tooltip only means something while the fee is on.
    document.querySelector('.fee-tooltip-title').textContent = 'No Cain fee';
    document.querySelector('.fee-tooltip-body').textContent = 'Cain is not charging a swap fee right now. Any fee shown goes to the swap or bridge service, and is already taken off the amount you receive.';
  }
  window.onAmountChange = onAmountChange;
  window.doSwap = doSwap;
  window.swapBusy = () => busy;
  window.tokensChanged = () => { typedRecipient = null; renderCross(); };

  $('route-results').addEventListener('click', e => { const b = e.target.closest('[data-route]'); if (b) selectRoute(Number(b.dataset.route)); });
  $('evm-actions').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || busy) return;
    if ('evmOff' in b.dataset) X.disconnectEvm(); else connect(b.dataset.evm);
  });
  $('recv-input').addEventListener('input', e => { typedRecipient = e.target.value.trim(); onAmountChange(); });
  $('recv-own').addEventListener('click', () => { typedRecipient = null; onAmountChange(); });
  window.addEventListener('cain:evm', () => { window.refreshSwapBalances?.(); onAmountChange(); });
  window.addEventListener('cain:evm-wallets', renderCross);

  renderHistory();
  renderCross();
  follow();
})();
