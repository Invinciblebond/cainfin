/* Cain Finance - EVM launch kit (source). Built into js/vendor/launch-kit.js, which
 * the Launch tab loads only when an EVM launchpad is picked. Rebuild after editing:
 *
 *   npm i viem@2.58.10 clanker-sdk@5.1.0 esbuild      (in any scratch folder)
 *   npx esbuild <repo>/js/src/launch-kit.src.js --bundle --minify --format=iife \
 *     --global-name=CainLaunchKit --platform=browser --target=es2022 \
 *     --outfile=<repo>/js/vendor/launch-kit.js
 *   (set NODE_PATH to that folder's node_modules so the imports resolve)
 *
 * build() only prepares an unsigned transaction. Nothing here holds a key, signs
 * or sends: the visitor's own wallet does that. Contract addresses were read from
 * each platform's docs or verified source on 7 December 2026.
 */
import { createPublicClient, http, parseAbi, encodeFunctionData, decodeFunctionResult, decodeErrorResult, getAddress, keccak256, encodeAbiParameters,
  concat, slice, toHex, hexToBigInt, zeroAddress, zeroHash, parseEther, parseUnits, formatEther, isAddress } from 'viem';
import { Clanker } from 'clanker-sdk/v5';

export const CHAINS = {
  1:     { key: 'ethereum',  name: 'Ethereum',        sym: 'ETH',  rpc: 'https://ethereum-rpc.publicnode.com',     exp: 'https://etherscan.io' },
  56:    { key: 'bsc',       name: 'BNB Chain',       sym: 'BNB',  rpc: 'https://bsc-rpc.publicnode.com',          exp: 'https://bscscan.com' },
  8453:  { key: 'base',      name: 'Base',            sym: 'ETH',  rpc: 'https://base-rpc.publicnode.com',         exp: 'https://basescan.org' },
  4663:  { key: 'robinhood', name: 'Robinhood Chain', sym: 'ETH',  rpc: 'https://rpc.mainnet.chain.robinhood.com', exp: 'https://robinhoodchain.blockscout.com' },
  99901: { key: 'elysium',   name: 'Elysium',         sym: 'HYPE', rpc: 'https://rpc.elysium.kinetiq.xyz',         exp: 'https://elysium.kinetiq.xyz' },
  5042:  { key: 'arc',       name: 'Arc',             sym: 'USDC', rpc: 'https://arc-rpc.publicnode.com',          exp: 'https://arcscan.app' },
};

const clients = new Map();
export function client(id) {
  if (!CHAINS[id]) throw new Error('Unsupported chain.');
  if (!clients.has(id)) {
    const c = CHAINS[id];
    clients.set(id, createPublicClient({
      chain: { id, name: c.name, nativeCurrency: { name: c.sym, symbol: c.sym, decimals: 18 }, rpcUrls: { default: { http: [c.rpc] } } },
      transport: http(c.rpc, { timeout: 20000, retryCount: 2 }),
    }));
  }
  return clients.get(id);
}

/* ---------- ABIs: only the functions used */
const SOCIALS = 'struct Socials { string twitter; string telegram; string discord; string website; string farcaster; }';
const PONS = parseAbi([SOCIALS,
  'struct TokenParams { string name; string symbol; string logo; string description; Socials socials; address creatorFeeRecipient; uint16 creatorTaxBps; bool buybackEnabled; bytes32 expectedEconomics; bytes32 salt; }',
  'function launchToken(TokenParams params, uint256 launchConfigId, address pairToken) payable returns (address token, address curve)',
  'function launchAndBuy(TokenParams params, uint256 launchConfigId, address pairToken, uint256 quoteIn, uint256 minTokensOut, address recipient, address[] snipeTaxExemptions) payable returns (address token, address curve, uint256 tokensOut)',
  'function previewLaunchEconomics(uint256 launchConfigId, address pairToken) view returns (bytes32)',
  'function launchFee() view returns (uint256)', 'function maxCreatorTaxBps() view returns (uint256)', 'function canLaunch(address launcher) view returns (bool)',
  'error CreatorTaxTooHigh()', 'error LaunchFeeNotPaid()', 'error MetadataTooLong()', 'error CombinedFeeTooHigh()', 'error LaunchConfigDisabled()', 'error NotApprovedLauncher()', 'error LaunchEconomicsMismatch(bytes32 expected, bytes32 actual)']);
const BAGS = parseAbi(['function create(string name, string symbol, string metadataURI, address partner, address[] claimers, uint16[] bps) payable returns (address token, address curve)',
  'function createAndBuy(string name, string symbol, string metadataURI, address partner, address[] claimers, uint16[] bps) payable returns (address token, address curve)',
  'function creationFee() view returns (uint256)']);
const MONTRA = parseAbi(['struct Socials { string telegram; string twitter; string discord; string website; string farcaster; }', 'struct Meta { string logo; string description; Socials socials; }',
  'struct Permit { uint256 value; uint8 v; bytes32 r; bytes32 s; }',
  'struct Launch { string name; string symbol; string tokenURI; Meta meta; uint256 configId; uint256 supply; bytes32 salt; address[] feeRecipients; uint16[] feeBps; uint256 buyAmount; uint256 minOut; Permit permit; }',
  'function launch(Launch p) payable returns (address token)', 'function launchFee() view returns (uint256)', 'function launchEnabled() view returns (bool)',
  'function predictTokenAddress(address creator, bytes32 salt, uint256 configId) view returns (address)']);
const FLAP = parseAbi(['struct P { string name; string symbol; string meta; uint8 dexThresh; bytes32 salt; uint8 migratorType; address quoteToken; uint256 quoteAmt; address beneficiary; bytes permitData; bytes32 extensionID; bytes extensionData; uint8 dexId; uint8 lpFeeProfile; uint16 buyTaxRate; uint16 sellTaxRate; uint64 taxDuration; uint64 antiFarmerDuration; uint16 mktBps; uint16 deflationBps; uint16 dividendBps; uint16 lpBps; uint256 minimumShareBalance; address dividendToken; address commissionReceiver; uint8 tokenVersion; }',
  'function newTokenV6(P params) payable returns (address token)']);
const ARGUS = parseAbi(['struct P { string name; string symbol; uint256 totalSupply; uint256 startFdvUsdc6; uint256 bondFdvUsdc6; uint16 buyTaxBps; uint16 sellTaxBps; uint16 creatorBps; uint16 burnBps; uint16 dividendBps; uint16 liquidityBps; uint256 devBuyQuote; address quoteAsset; uint8 expectConvert; }',
  'struct M { string imageURI; string website; string twitter; string telegram; string description; }',
  'function launch(P p, M meta, bytes32 salt, bytes32 hookSalt) returns (address token)',
  'function predictSplitter(address creator, bytes32 salt) view returns (address)', 'function hookInitCodeHash(address splitter_, uint16 buyTaxBps, uint16 sellTaxBps, address quote) view returns (bytes32)',
  'function predictHook(address creator, bytes32 salt, bytes32 hookSalt, uint16 buyTaxBps, uint16 sellTaxBps, address quote) view returns (address hook, uint160 mask, bool valid)']);
const FOUR = parseAbi(['function createToken(bytes args, bytes signature) payable', 'function _launchFee() view returns (uint256)', 'function _tradingFeeRate() view returns (uint256)']);
const ERC20 = parseAbi(['function approve(address spender, uint256 amount) returns (bool)', 'function allowance(address owner, address spender) view returns (uint256)', 'function balanceOf(address) view returns (uint256)']);

const GENIUS = parseAbi([SOCIALS, 'struct Allocation { uint16 recipient; uint16 burn; uint16 rewards; uint16 liquidity; }', 'struct Recipient { address account; uint16 weightBps; }', 'struct Reward { uint8 mode; address asset; uint256 minimumHolding; }',
  'struct Template { address factory; bytes initData; uint16 builderBps; address builder; }',
  'struct Policy { uint16 buyBps; uint16 sellBps; Allocation allocation; Recipient[] recipients; Reward reward; uint48 feeDuration; uint24 lpFeePpm; address integrator; Template revenueTemplate; address[] snipeTaxExemptions; }',
  'struct G { string name; string symbol; string logo; string description; Socials socials; bytes32 salt; uint256 launchConfigId; address pairToken; address initialBuyRecipient; Policy policy; }',
  'function launchConfigurable(G params, bytes32 expectedCommitment) payable returns (address token, address curve)',
  'function previewConfigurableLaunch(G params, address creator) view returns (address token, address curve, bytes32 commitment)',
  'function launchConfigurableAndBuy(G params, bytes32 expectedCommitment, uint256 quoteIn, uint256 minTokenOut, uint256 deadline) payable returns (address token)',
  'function launchFee() view returns (uint256)', 'function launchEnabled() view returns (bool)']);

const PONS_FACTORY = '0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e', PONS_ROUTER = '0xe33E9E479dF8802cb0866d5d05258bEc4cF62948';
const GENIUS_FACTORY = '0x52609D5dc0f34B4D077dc6F568B17BEb0878AB67', GENIUS_ROUTER = '0x070E71483E07B219b0509193A885E514fE4AA33e';
const BAGS_FACTORY = '0xe8Cc4431adF8b5A847C113EF0c6af9043219Cb37';
const MONTRA_LAUNCHER = '0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15';
const MONTRA_FEES = { 1: 0n, 2: 1n, 3: 2n, 5: 3n, 10: 4n };   // trade fee % -> launch config id (all paired with HYPE)
const FLAP_PORTALS = {   // tax-token implementation: its clones must end in 7777
  56:   { portal: '0xe2cE6ab80874Fa9Fa2aAE65D277Dd6B8e65C9De0', impl: '0x024f18294970B5c76c0691b87f138A0317156422' },
  4663: { portal: '0x26605f322f7fF986f381bB9A6e3f5DAb0bEaEb09', impl: '0x7777C8743C88B3aff3cf262135beF2c8b2e83333' },
  8453: { portal: '0x0000BC1c4fD15Dd79029AF8F5d77D68ae4490000', impl: '0x777782e7EbB89802E2379E5fFcF7336538f43333' },
};
const ARGUS_PORTAL = getAddress('0xb021be536808f551b31789422fd28a6c9c6e97da'), ARC_USDC = '0x3600000000000000000000000000000000000000';
const FOUR_MANAGER = '0x5c952063c7fc8610FFDB798152D69F0B9550762b';

const rand32 = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
const bps = pct => Math.round(Number(pct || 0) * 100);
const wei = v => { const s = String(v || '0').trim() || '0'; if (!/^\d*\.?\d*$/.test(s)) throw new Error('The first buy must be a number.'); return parseEther(s); };
const tx = (id, to, abi, functionName, args, value = 0n) => ({ chainId: id, to: getAddress(to), data: encodeFunctionData({ abi, functionName, args }), value, abi, functionName });
const breathe = () => new Promise(r => setTimeout(r));
const create2 = (from, salt, hash) => slice(keccak256(concat(['0xff', from, salt, hash])), 12);

/* Try salts until the CREATE2 address passes `ok`, giving the page a turn every 1,000 tries. */
async function mine(next, ok, max, onTry) {
  for (let i = 0; i < max; i++) {
    const s = next(i); if (ok(s)) return s;
    if (i % 1000 === 999) { onTry?.(i + 1); await breathe(); }
  }
  throw new Error("Couldn't find a valid address. Try again.");
}

async function pons(id, f) {
  const c = client(id), factory = PONS_FACTORY, router = PONS_ROUTER, buy = wei(f.buy);
  const read = (functionName, args) => c.readContract({ address: factory, abi: PONS, functionName, args });
  const [fee, economics, can, maxTax] = await Promise.all([read('launchFee'), read('previewLaunchEconomics', [0n, zeroAddress]), read('canLaunch', [f.account]), read('maxCreatorTaxBps').catch(() => null)]);
  if (maxTax != null && BigInt(bps(f.tax)) > maxTax) throw new Error(maxTax ? `The creator fee can be at most ${Number(maxTax) / 100}% here.` : 'This launchpad only allows a 0% creator fee right now.');
  if (!can) throw new Error('This platform is not accepting launches from your wallet right now.');
  const params = { name: f.name, symbol: f.symbol, logo: f.image, description: f.description, socials: { twitter: f.twitter, telegram: f.telegram, discord: '', website: f.website, farcaster: '' },
    creatorFeeRecipient: f.account, creatorTaxBps: bps(f.tax), buybackEnabled: false, expectedEconomics: economics, salt: rand32() };
  if (!buy) return { tx: tx(id, factory, PONS, 'launchToken', [params, 0n, zeroAddress], fee), fee };
  const make = min => tx(id, router, PONS, 'launchAndBuy', [params, 0n, zeroAddress, buy, min, f.account, []], fee + buy);
  return { tx: make(1n), fee, protect: out => make(out[2] * 95n / 100n) };
}

async function genius(id, f) {
  const c = client(id), buy = wei(f.buy), t = bps(f.tax), read = (functionName, args) => c.readContract({ address: GENIUS_FACTORY, abi: GENIUS, functionName, args });
  const params = { name: f.name, symbol: f.symbol, logo: f.image, description: f.description, socials: { twitter: f.twitter, telegram: f.telegram, discord: '', website: f.website, farcaster: '' },
    salt: rand32(), launchConfigId: 0n, pairToken: zeroAddress, initialBuyRecipient: f.account,
    policy: { buyBps: t, sellBps: t, allocation: { recipient: 10000, burn: 0, rewards: 0, liquidity: 0 }, recipients: [{ account: f.account, weightBps: 10000 }], reward: { mode: 0, asset: zeroAddress, minimumHolding: 0n }, feeDuration: 0, lpFeePpm: 0,
      integrator: zeroAddress, revenueTemplate: { factory: zeroAddress, initData: '0x', builderBps: 0, builder: zeroAddress }, snipeTaxExemptions: [] } };
  const [fee, on, [token, , commitment]] = await Promise.all([read('launchFee'), read('launchEnabled'), read('previewConfigurableLaunch', [params, f.account])]);
  if (!on) throw new Error('Genius has paused launches.');
  if (!buy) return { tx: tx(id, GENIUS_FACTORY, GENIUS, 'launchConfigurable', [params, commitment], fee), fee, token };
  // Launch and first buy are one transaction, so nobody can trade in between and a token floor adds nothing.
  return { tx: tx(id, GENIUS_ROUTER, GENIUS, 'launchConfigurableAndBuy', [params, commitment, buy, 1n, BigInt(Math.floor(Date.now() / 1000) + 1200)], fee + buy), fee, token };
}

async function bags(id, f) {
  const fee = await client(id).readContract({ address: BAGS_FACTORY, abi: BAGS, functionName: 'creationFee' }), buy = wei(f.buy);
  return { tx: tx(id, BAGS_FACTORY, BAGS, buy ? 'createAndBuy' : 'create', [f.name, f.symbol, f.uri, zeroAddress, [f.account], [10000]], fee + buy), fee };
}

async function montra(id, f) {
  const c = client(id), buy = wei(f.buy), configId = MONTRA_FEES[Number(f.tax)]; if (configId == null) throw new Error('Pick one of the listed trade fees.');
  const read = functionName => c.readContract({ address: MONTRA_LAUNCHER, abi: MONTRA, functionName });
  const [fee, on] = await Promise.all([read('launchFee'), read('launchEnabled')]); if (!on) throw new Error('Montra has paused launches.');
  const p = { name: f.name, symbol: f.symbol, tokenURI: f.uri || '', meta: { logo: f.image, description: f.description, socials: { telegram: f.telegram, twitter: f.twitter, discord: '', website: f.website, farcaster: '' } },
    configId, supply: parseEther('1000000000'), salt: rand32(), feeRecipients: [f.account], feeBps: [10000], buyAmount: buy, minOut: 0n, permit: { value: 0n, v: 0, r: zeroHash, s: zeroHash } };
  return { tx: tx(id, MONTRA_LAUNCHER, MONTRA, 'launch', [p], fee + buy), fee };
}

async function flap(id, f, o) {
  const { portal, impl } = FLAP_PORTALS[id], buy = wei(f.buy), t = bps(f.tax); if (t < 100 || t > 1000) throw new Error('Flap needs a trade fee from 1% to 10%.');
  if (!f.cid) throw new Error('The coin details have not been uploaded to Flap.');
  const hash = keccak256(concat(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', impl, '0x5af43d82803e903d91602b57fd5bf3']));
  let s = rand32();
  const salt = await mine(() => (s = keccak256(s)), x => create2(portal, x, hash).endsWith('7777'), 2_000_000, o.onTry);
  const p = { name: f.name, symbol: f.symbol, meta: f.cid, dexThresh: 1, salt, migratorType: 1, quoteToken: zeroAddress, quoteAmt: buy, beneficiary: f.account, permitData: '0x', extensionID: zeroHash, extensionData: '0x', dexId: 0, lpFeeProfile: 0,
    buyTaxRate: t, sellTaxRate: t, taxDuration: BigInt(100 * 365 * 86400), antiFarmerDuration: 0n, mktBps: 10000, deflationBps: 0, dividendBps: 0, lpBps: 0, minimumShareBalance: 0n, dividendToken: zeroAddress, commissionReceiver: zeroAddress, tokenVersion: 6 };
  return { tx: tx(id, portal, FLAP, 'newTokenV6', [p], buy), fee: 0n, token: getAddress(create2(portal, salt, hash)) };
}

async function argus(id, f, o) {
  const c = client(id), t = bps(f.tax), salt = rand32(), A = ARGUS_PORTAL; if (t < 100 || t > 900) throw new Error('Argus needs a trade fee from 1% to 9%.');
  if (!/^\d*(\.\d{0,6})?$/.test(String(f.buy || '0'))) throw new Error('Use at most 6 decimals for USDC.');
  const buy = parseUnits(String(f.buy || '0') || '0', 6);
  const splitter = await c.readContract({ address: A, abi: ARGUS, functionName: 'predictSplitter', args: [f.account, salt] });
  const hash = await c.readContract({ address: A, abi: ARGUS, functionName: 'hookInitCodeHash', args: [splitter, t, t, ARC_USDC] });   // Argus needs a hook address whose low 14 bits are 0x2044
  const enc = h => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [f.account, h]));
  const start = hexToBigInt(slice(rand32(), 0, 16)) << 64n;
  const hookSalt = await mine(i => toHex(start + BigInt(i), { size: 32 }), x => (hexToBigInt(create2(A, enc(x), hash)) & 0x3fffn) === 0x2044n, 400_000, o.onTry);
  const [, , valid] = await c.readContract({ address: A, abi: ARGUS, functionName: 'predictHook', args: [f.account, salt, hookSalt, t, t, ARC_USDC] });
  if (!valid) throw new Error('Argus refused the prepared address. Try again.');
  const p = { name: f.name, symbol: f.symbol, totalSupply: parseEther('1000000000'), startFdvUsdc6: 2500_000000n, bondFdvUsdc6: 45000_000000n, buyTaxBps: t, sellTaxBps: t, creatorBps: 10000, burnBps: 0, dividendBps: 0, liquidityBps: 0, devBuyQuote: buy, quoteAsset: ARC_USDC, expectConvert: 1 };
  const out = { tx: tx(id, A, ARGUS, 'launch', [p, { imageURI: f.image, website: f.website, twitter: f.twitter, telegram: f.telegram, description: f.description }, salt, hookSalt]), fee: 0n };
  if (buy) {   // Argus takes the first buy with transferFrom: approve exactly that amount first
    const have = await c.readContract({ address: ARC_USDC, abi: ERC20, functionName: 'allowance', args: [f.account, A] });
    if (have < buy) out.approve = tx(id, ARC_USDC, ERC20, 'approve', [A, buy]);
  }
  return out;
}

async function clanker(id, f) {
  /* The SDK quotes a first buy with a simulation. Give the wallet a pretend balance there, so the
     quote also works before the wallet is funded; the real balance is checked before sending. */
  const rich = { stateOverride: [{ address: f.account, balance: parseEther('1000') + wei(f.buy) }] }, pc = client(id);
  const quoting = new Proxy(pc, { get: (t, k) => k === 'simulateContract' ? a => t.simulateContract({ ...a, ...rich }) : k === 'call' ? a => t.call({ ...a, ...rich }) : t[k] });
  const c = new Clanker({ publicClient: quoting }), links = [['x', f.twitter], ['telegram', f.telegram], ['website', f.website]].filter(x => x[1]).map(([platform, url]) => ({ platform, url }));
  const token = { name: f.name, symbol: f.symbol, chainId: id, image: f.image, tokenAdmin: f.account, buyFee: Number(f.tax), sellFee: Number(f.tax), metadata: { description: f.description, socialMediaUrls: links }, context: { interface: 'Cain Finance' } };
  if (wei(f.buy)) token.devBuy = { ethAmount: String(f.buy) };
  const t = await c.getDeployTransaction(token, { account: f.account });
  if (t.error) throw t.error;
  return { tx: { ...tx(id, t.address, t.abi, t.functionName, t.args, t.value ?? 0n) }, fee: 0n, token: t.expectedAddress };
}

/* Four.meme signs each launch on its own server. `f.four` = {createArg, signature} from its API. */
async function four(id, f) {
  const c = client(id), read = functionName => c.readContract({ address: FOUR_MANAGER, abi: FOUR, functionName }), buy = wei(f.buy);
  const [fee, rate] = await Promise.all([read('_launchFee'), read('_tradingFeeRate')]);
  if (!f.four) return { fee, value: fee + buy + buy * rate / 10000n };
  const hex = v => /^0x/.test(v) ? v : /^[0-9a-f]+$/i.test(v) ? '0x' + v : toHex(Uint8Array.from(atob(v), x => x.charCodeAt(0)));
  return { tx: tx(id, FOUR_MANAGER, FOUR, 'createToken', [hex(f.four.createArg), hex(f.four.signature)], fee + buy + buy * rate / 10000n), fee };
}

const BUILD = { pons, genius, bags, montra, flap, argus, clanker, four };

/* Prepare one launch. Returns {tx, fee, approve?, token?}. */
export async function build(platform, chainId, form, o = {}) {
  if (!BUILD[platform]) throw new Error('Unknown launchpad.');
  if (!isAddress(form.account || '')) throw new Error('Connect a wallet first.');
  const f = { name: '', symbol: '', description: '', image: '', uri: '', twitter: '', telegram: '', website: '', tax: 1, buy: '0', ...form, account: getAddress(form.account) };
  const r = await BUILD[platform](chainId, f, o);
  if (r.protect) {   // first buys that return the token amount get a 5% floor from a dry run
    const s = await simulate(r.tx, f.account, { rich: true }); if (!s.ok) throw new Error(s.error);
    r.tx = r.protect(s.result); delete r.protect;
  }
  return r;
}

const WORDS = [[/insufficient funds|exceeds (the )?balance|InsufficientBalance/i, "Your wallet doesn't hold enough for this launch."], [/MetadataTooLong/i, 'The name, links or description are too long for this launchpad.']];
export function explain(err, abi) {
  let t = err?.shortMessage || err?.details || err?.message || String(err);
  let data = null; for (let e = err; e; e = e.cause) { const d = typeof e.data === 'string' ? e.data : e.data?.data; if (/^0x[0-9a-f]{8}/i.test(d || '')) data = d; }
  if (data && abi) try { t = 'The launchpad refused it: ' + decodeErrorResult({ abi, data }).errorName; } catch { t = 'The launchpad refused it (error ' + data.slice(0, 10) + ').'; }
  for (const [re, s] of WORDS) if (re.test(t)) return s;
  return String(t).split('\n')[0].slice(0, 220);
}

/* Run the exact call on a node without sending it. rich: pretend the wallet is funded, so the
   launch itself can be checked before anyone deposits (nodes that refuse that fall back). */
export async function simulate(t, account, o = {}) {
  const c = client(t.chainId), req = { account, to: t.to, data: t.data, value: t.value };
  try {
    const r = await c.call(o.rich ? { ...req, stateOverride: [{ address: account, balance: parseEther('1000') + t.value }] } : req);
    let result = null; try { result = r.data && r.data !== '0x' ? decodeFunctionResult({ abi: t.abi, functionName: t.functionName, data: r.data }) : null; } catch {}
    return { ok: true, result: Array.isArray(result) || result == null ? result : [result], raw: r.data };
  } catch (err) { return { ok: false, error: explain(err, t.abi) }; }
}

/* Network cost and balance for the confirm step. */
export async function cost(t, account) {
  const c = client(t.chainId);
  const [bal, price, gas] = await Promise.all([c.getBalance({ address: account }), c.getGasPrice(), c.estimateGas({ account, to: t.to, data: t.data, value: t.value }).catch(() => null)]);
  return { balance: bal, gas, gasCost: gas ? gas * price : null, total: gas ? t.value + gas * price : null };
}

export async function receipt(chainId, hash, ms = 120000) { return client(chainId).waitForTransactionReceipt({ hash, timeout: ms }); }

/* The new coin = the first contract in the receipt that minted supply (Transfer from 0x0) and isn't a position NFT. */
export function tokenFrom(rc) {
  const T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const l = rc.logs.find(x => x.topics[0] === T && x.topics.length === 3 && /^0x0{64}$/.test(x.topics[1]) && x.data !== '0x' && BigInt(x.data) >= 10n ** 20n);
  return l ? getAddress(l.address) : null;
}

export const util = { formatEther, parseEther, getAddress, isAddress, toHex };
export const hexTx = (t, from) => ({ from, to: t.to, data: t.data, value: toHex(t.value) });
