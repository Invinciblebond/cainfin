// Cain Finance - Revert Lend USDC vaults on the Lending page (deposit and withdraw only).
// The vaults are Revert's own contracts (ERC-4626). Cain holds nothing and adds no fee: the visitor's Ethereum
// wallet signs every step. Uses window.cainSources (swap-sources.js) for that wallet, and Lending.html's modal.
(function () {
  const X = window.cainSources, { chainRpc, onChain, mined, allowance, sendEvm } = X.evmTools;
  const $ = id => document.getElementById(id);

  // Addresses as listed by Revert. Its Aerodrome vault is left out on purpose.
  const VAULTS = [
    { chain: 'base', vault: '0x36AEAe0E411a1E28372e0d66f02E57744EbE7599', usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },
    { chain: 'ethereum', vault: '0xa2754543f69dC036764bBfad16d2A74F5cD15667', usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
  ];
  const F = {
    vaultInfo: '0x501ec738', rateModel: '0xf3fdb15a', reserveFactor: '0x879f4130', rates: '0x3af106e5',
    maxDeposit: '0x402d267d', maxWithdraw: '0xce96cb77', maxRedeem: '0xd905777e', toAssets: '0x07a2d13a', balanceOf: '0x70a08231',
    deposit: '0x6e553f65', withdraw: '0xb460af94', redeem: '0xba087652', approve: '0x095ea7b3',
  };
  const ZERO = X.ZERO, DEC = 6;

  const word = v => BigInt(v).toString(16).padStart(64, '0');
  const least = (...n) => n.reduce((a, b) => b < a ? b : a);
  const ui = raw => window.cainLend.fromBaseUnits(String(raw), DEC);
  const problem = text => Object.assign(new Error(text), { userText: text });
  const short = a => a.slice(0, 6) + '…' + a.slice(-4);
  const wait = ms => new Promise(r => setTimeout(r, ms));

  // A contract's answer as a list of numbers
  async function read(chain, to, fn, ...args) {
    const r = await chainRpc(chain, 'eth_call', [{ to, data: fn + args.map(word).join('') }, 'latest']);
    if (!/^0x([0-9a-f]{64})+$/i.test(r)) throw new Error('No answer from the vault');
    return r.slice(2).match(/.{64}/g).map(h => BigInt('0x' + h));
  }

  // ─── Markets and deposits ──────────────────────────────────────────────
  async function loadMarket(v) {
    const [[debt, lent, cash], [model], [reserve]] = await Promise.all([
      read(v.chain, v.vault, F.vaultInfo), read(v.chain, v.vault, F.rateModel), read(v.chain, v.vault, F.reserveFactor),
    ]);
    const [, supply] = await read(v.chain, '0x' + model.toString(16).padStart(40, '0'), F.rates, cash, debt);
    // Rates are per second, scaled by 2^64. Revert keeps the reserve share.
    const apr = Number(supply) * 31536000 / 2 ** 64 * (1 - Number(reserve) / 2 ** 32) * 100;
    v.market = { apr, total: Number(lent) / 1e6, free: Number(least(cash, lent)) / 1e6 };
  }
  async function loadDeposit(v, who) {
    const [shares] = await read(v.chain, v.vault, F.balanceOf, who);
    const [assets] = shares ? await read(v.chain, v.vault, F.toAssets, shares) : [0n];
    if (who === X.evm.address) v.mine = { who, shares, assets };
  }

  let loading = 0;
  async function load() {
    const mine = ++loading, who = X.evm.address;
    await Promise.all(VAULTS.map(async v => {
      if (v.mine?.who !== who) v.mine = null;
      await Promise.all([
        loadMarket(v).then(() => { v.failed = false; }, () => { v.failed = true; }),
        who && loadDeposit(v, who).catch(() => {}),
      ]);
      if (mine === loading) render();
    }));
  }

  function render() {
    const on = X.evm.address, list = X.evmWallets();
    $('revert-wallet').innerHTML = on
      ? `<span class="muted small">${esc(X.evm.name)} · ${short(on)}</span><button type="button" class="pill sm" data-evm-off>Disconnect</button>`
      : list.length ? list.map(w => `<button type="button" class="pill sm" data-evm="${esc(w.id)}">Connect ${esc(w.name)}</button>`).join('')
      : '<span class="muted small">No Ethereum wallet found. On a phone, open this page inside your wallet app.</span>';

    $('revert-body').innerHTML = VAULTS.map((v, i) => {
      const C = X.CHAINS[v.chain], m = v.market, gap = v.failed ? 'Unavailable' : '…';
      return `<tr>
        <td><div class="row-flex">${logoHtml(C.icon, C.name, 'row-logo')}
          <div><div class="rv-name">USDC</div><div class="rv-cat">Revert on ${C.name}</div></div></div></td>
        <td><span class="apy-green">${m ? m.apr.toFixed(2) + '%' : gap}</span></td>
        <td><span class="mono-val">${m ? fmtCompactUsd(m.total) : '-'}</span></td>
        <td><span class="mono-val">${m ? fmtCompactUsd(m.free) : '-'}</span></td>
        <td><span class="mono-val">${v.mine ? fmtUsd(Number(v.mine.assets) / 1e6) : '-'}</span></td>
        <td style="text-align:right; white-space:nowrap;"><button class="act-btn primary" data-revert="${i}" data-mode="deposit">Deposit</button>${
          v.mine?.shares ? `<button class="act-btn small" data-revert="${i}" data-mode="withdraw" style="margin-left:6px;">Withdraw</button>` : ''}</td>
      </tr>`;
    }).join('');
  }

  // ─── Wallet ────────────────────────────────────────────────────────────
  async function connect(id) {
    try { await X.connectEvm(id); }
    catch (e) { toast(esc(e.userText || (e.code === 4001 ? 'Cancelled in the wallet' : 'The wallet did not connect'))); }
  }

  // ─── Modal ─────────────────────────────────────────────────────────────
  let opening = 0, busy = false;
  async function open(v, mode) {
    if (busy) return toast('Finish the step in your wallet first');
    const who = X.evm.address, C = X.CHAINS[v.chain], mine = ++opening;
    if (!who) {
      const list = X.evmWallets();
      if (list.length === 1) return connect(list[0].id);
      return toast(list.length ? 'Pick your Ethereum wallet at the top of the Revert card' : 'This needs an Ethereum wallet such as MetaMask');
    }
    let max, limit = '', assets = 0n;
    try {
      if (mode === 'deposit') {
        const [held, [room]] = await Promise.all([X.evmBalance({ chain: v.chain, address: v.usdc }, who), read(v.chain, v.vault, F.maxDeposit, who)]);
        max = least(held, room);
        if (room < held) limit = `Revert limits new deposits. This vault takes up to ${ui(room)} USDC right now.`;
      } else {
        await loadDeposit(v, who);
        if (!v.mine) return;
        assets = v.mine.assets;
        max = least(assets, (await read(v.chain, v.vault, F.maxWithdraw, who))[0]);
        // A tiny gap is rounding, not missing money
        if (max + 10n >= assets) max = assets;
        else limit = `Only ${ui(max)} USDC can leave this vault right now. The rest is lent out until borrowers repay.`;
      }
    } catch (_) { return toast(`Could not read your balance on ${C.name}. Try again in a moment.`); }
    if (mine !== opening || who !== X.evm.address) return;

    const verb = mode === 'deposit' ? 'Deposit' : 'Withdraw';
    modalCtx = { kind: 'revert', mode, v, who, assets, price: 1, availUi: ui(max), maxUi: ui(max), ctaLabel: verb + ' USDC' };
    lmSetup({
      title: verb + ' USDC', sub: 'Revert Lend · ' + C.name, symbol: 'USDC', availUi: ui(max),
      details: `
        <div class="lm-detail"><span>Deposit APR now</span><span class="val" style="color:#4ade80;">${v.market ? v.market.apr.toFixed(2) + '%' : '-'}</span></div>
        <div class="lm-detail"><span>Vault</span><span class="val"><a href="${C.tx.replace('/tx/', '/address/') + v.vault}" target="_blank" rel="noopener">${short(v.vault)}</a></span></div>
        <div class="lm-detail"><span>Network fee</span><span class="val">Paid in ${C.coin} on ${C.name}</span></div>`,
      note: [limit, mode === 'deposit' ? 'The rate changes all the time. Your USDC is lent to borrowers by Revert, not Cain, and you can lose some or all of it.' : ''].filter(Boolean).map(esc).join('<br>'),
    });
  }

  // Dry run. Right after an approval some nodes are a block behind, so a failure gets a few more looks.
  async function testRun(chain, tx, tries) {
    for (let n = 1; ; n++) {
      try { return BigInt(await chainRpc(chain, 'eth_estimateGas', [tx])); }
      catch (_) {
        if (n >= tries) throw problem('A test run of this failed, so it was not sent. Refresh the page and try again.');
        await wait(2500);
      }
    }
  }

  async function run(c, amount, say) {
    const { v, who } = c, { chain, vault, usdc } = v, C = X.CHAINS[chain];
    const req = { from: { chain, address: usdc }, sender: who }, raw = BigInt(window.cainLend.toBaseUnits(amount, DEC));
    if (raw <= 0n) throw problem('Enter an amount');
    const coinLeft = async gas => {
      const [coin, price] = await Promise.all([X.evmBalance({ chain, address: ZERO }, who), chainRpc(chain, 'eth_gasPrice', []).then(BigInt)]);
      if (coin < gas * price) throw problem(`Add a little ${C.coin} on ${C.name} for network fees`);
    };
    let data, approved = false;

    say('Checking…');
    await onChain(chain, who);
    if (c.mode === 'deposit') {
      const [held, [room], allowed] = await Promise.all([
        X.evmBalance(req.from, who), read(chain, vault, F.maxDeposit, who), allowance(req.from, who, vault),
      ]);
      if (raw > held) throw problem('Not enough USDC on ' + C.name);
      if (raw > room) throw problem(`This vault takes up to ${ui(room)} USDC right now`);
      if (allowed < raw) {
        await coinLeft(350000n); // the approval and the deposit after it
        say('Approve USDC in wallet…');
        const hash = await sendEvm(req, { to: usdc, data: F.approve + word(vault) + word(raw) }); // this deposit's amount and no more
        say('Waiting for the approval…');
        const state = await mined(chain, hash, 180000);
        if (state !== 'done') throw problem(state === 'failed' ? 'The approval failed. Nothing was deposited.' : 'The approval is slow. Try again in a few minutes.');
        if (await allowance(req.from, who, vault).catch(() => raw) < raw) await wait(3000);
        approved = true;
      }
      data = F.deposit + word(raw) + word(who);
    } else {
      const [[shares], [redeemable]] = await Promise.all([read(chain, vault, F.balanceOf, who), read(chain, vault, F.maxRedeem, who)]);
      // Everything: hand back all shares, so no interest is left behind
      data = raw >= c.assets && redeemable >= shares ? F.redeem + word(shares) + word(who) + word(who) : F.withdraw + word(raw) + word(who) + word(who);
    }

    say('Testing…');
    await coinLeft(await testRun(chain, { from: who, to: vault, data }, approved ? 5 : 1));
    say('Confirm in wallet…');
    const hash = await sendEvm(req, { to: vault, data });
    say('Sending…');
    const state = await mined(chain, hash, 240000);
    if (state === 'failed') throw problem('It failed on ' + C.name + '. Only the network fee was spent.');
    return { state, url: C.tx + hash, name: C.name };
  }

  async function submit(c, amount) {
    if (busy) return;
    busy = true;
    const say = text => { if (modalCtx === c) { $('lm-cta').className = 'lm-cta off'; $('lm-cta').innerHTML = '<span class="spinner"></span>' + esc(text); } };
    try {
      const r = await run(c, amount, say);
      const what = `${esc(amount)} USDC ${c.mode === 'deposit' ? 'deposit' : 'withdrawal'}`;
      toast(`${r.state === 'done' ? '✅ ' + what + ' confirmed' : what + ' sent but not confirmed yet. Check it before trying again.'}<br><a href="${r.url}" target="_blank" rel="noopener">View on ${r.name}</a>`, r.state === 'done' ? 7000 : 20000);
      if (modalCtx === c) closeLendModal();
    } catch (e) {
      console.error('[Revert]', e);
      const text = e.code === 4001 ? 'Cancelled in the wallet' : e.again ? 'Your wallet changed. Close this and start again.' : e.userText || 'That did not work. Check your wallet before trying again.';
      if (modalCtx === c) { $('lm-err').textContent = text; $('lm-err').style.display = 'block'; }
      else toast(esc(text));
    }
    busy = false;
    if (modalCtx === c) lmValidate();
    load();
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('#revert-card button');
    if (!b) return;
    if ('evmOff' in b.dataset) X.disconnectEvm();
    else if (b.dataset.evm) connect(b.dataset.evm);
    else if (b.dataset.revert) open(VAULTS[b.dataset.revert], b.dataset.mode);
  });
  window.addEventListener('cain:evm', () => { if (modalCtx?.kind === 'revert' && !busy) closeLendModal(); render(); load(); });
  window.addEventListener('cain:evm-wallets', render);
  window.cainRevert = { submit };
  render();
  load();
})();
