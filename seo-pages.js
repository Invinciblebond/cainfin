/**
 * seo-pages.js - one place for every public page's title, description and structured data.
 * ----------------------------------------------------------------------------------------
 * Read by build-seo.js (writes each page's <head> tags + llms.txt), build-blog.js (post pages)
 * and build-sitemap.js. Edit the text here, then run:   node build-seo.js && node build-blog.js && node build-sitemap.js
 * Not deployed (listed in .assetsignore).
 *
 * Rules of thumb: title <= 60 characters, description <= 155, say what the page does in plain
 * words, and only claim what the page itself shows (Google checks structured data against the page).
 */

const ORIGIN = 'https://cain.finance';
const SITE_NAME = 'Cain Finance';
// TODO: self-host these two (e.g. /img/og-default.png at 1200x630 and /img/logo-512.png). Third-party
// image hosts can delete images or block crawlers, which breaks share previews.
const OG_IMAGE = 'https://i.ibb.co/q4kwtJH/ee973fab-08f0-4e27-b170-ecb250a9e08a.png';
const LOGO = 'https://i.postimg.cc/nLK3nxCS/6fff818b-2da5-4e55-8836-05ca193b7ffb-removebg-preview.png';
const CAIN_MINT = 'C78HR46S9A1dSGBdneNhnTuGE7yENibWkKzsBgVbpump';

const ORG = {
  '@type': 'Organization',
  '@id': ORIGIN + '/#org',
  name: SITE_NAME,
  alternateName: 'cain.finance',
  url: ORIGIN + '/',
  logo: LOGO,
  email: 'cain@cain.finance',
  description: 'Cain Finance is a Solana liquidity-provision app: it routes USDC and SOL into Byreal concentrated-liquidity pools for tokenized stocks (xStocks) and crypto, non-custodially.',
  sameAs: [
    'https://x.com/CainFinance',
    'https://discord.gg/k8STqQgFuM',
    'https://github.com/Invinciblebond/cainfin',
    'https://www.reddit.com/r/CainFinanceSolana/',
    'https://pump.fun/profile/CainFinance',
    'https://pump.fun/coin/' + CAIN_MINT,
  ],
};
const WEBSITE = { '@type': 'WebSite', '@id': ORIGIN + '/#site', url: ORIGIN + '/', name: SITE_NAME, publisher: { '@id': ORIGIN + '/#org' }, inLanguage: 'en' };

/* section: how llms.txt groups the page. crumb: breadcrumb label. extra(page): more JSON-LD nodes. */
const PAGES = [
  { file: 'index.html', path: '/', section: 'Main',
    title: 'Cain Finance: Solana LP Yield Aggregator for USDC',
    description: 'Earn trading fees from Solana concentrated-liquidity pools for tokenized stocks (xStocks) and crypto. Non-custodial: the position stays in your wallet.',
    home: true },
  { file: 'sp500lp.html', path: '/sp500lp', section: 'Pools', crumb: 'S&P 500 LP (SPYx/USDC)',
    title: 'S&P 500 LP: SPYx/USDC Liquidity Pool on Solana | Cain',
    description: 'Earn trading fees on the SPYx/USDC Byreal pool (an S&P 500 tracker token). Live fee APR, TVL, range options, contracts and the risks of LPing.',
    product: { name: 'S&P 500 LP (SPYx/USDC liquidity pool)', pair: 'SPYx/USDC' } },
  { file: 'solusdcvault.html', path: '/solusdcvault', section: 'Pools', crumb: 'SOL/USDC LP',
    title: 'SOL/USDC Concentrated Liquidity Pool | Cain Finance',
    description: 'Earn trading fees on the SOL/USDC Byreal pool on Solana. Live fee APR, TVL, range options, contracts and the risks of providing liquidity.',
    product: { name: 'SOL/USDC liquidity pool', pair: 'SOL/USDC' } },
  { file: 'Pools.html', path: '/Pools', section: 'Pools', crumb: 'Byreal pools',
    title: 'Byreal Pools: Live Fee APR, TVL and Volume | Cain Finance',
    description: 'Every liquidity pool on Byreal in one place: trending pairs, live fee APR, liquidity and volume. Search any pair and open it on Cain.' },
  { file: 'Swap.html', path: '/Swap', section: 'Main', crumb: 'Swap',
    title: 'Swap Tokens on Solana, Ethereum and Base | Cain Finance',
    description: 'Swap tokens on Solana, Ethereum, Base and BNB Chain. Cain Finance compares several swap services and shows the best route first.' },
  { file: 'Lending.html', path: '/Lending', section: 'Main', crumb: 'Lending',
    title: 'Lend and Borrow on Solana (Jupiter Lend) | Cain Finance',
    description: 'Earn variable interest or borrow against collateral through Jupiter Lend and Revert vaults, with live rates and your positions in one place.' },
  { file: 'Portfolio.html', path: '/Portfolio', section: 'Main', crumb: 'Portfolio',
    title: 'Your Liquidity Positions on Byreal | Cain Finance',
    description: 'Track every open liquidity position across Byreal concentrated-liquidity pools in one place: value, range and fees earned.' },
  { file: 'YieldLeaderboard.html', path: '/YieldLeaderboard', section: 'Data', crumb: 'Yield leaderboard',
    title: 'Solana Yield Leaderboard: Live APY and TVL | Cain Finance',
    description: "Every Solana yield pool ranked by TVL and live APY, with Cain's Byreal pools benchmarked against the field." },
  { file: 'WalletSearch.html', path: '/WalletSearch', section: 'Data', crumb: 'Wallet search',
    title: 'Solana and Polygon Wallet Lookup | Cain Finance',
    description: 'Look up any Solana or Polygon wallet: balances, tokens, Cain LP positions and Polymarket trade history in one search.' },
  { file: 'PumpFunQuant.html', path: '/PumpFunQuant', section: 'Data', crumb: 'Pump.fun Quant',
    title: 'Pump.fun Quant: Live Solana Memecoin Scanner | Cain Finance',
    description: 'Live pump.fun scanner on Solana: coins that double inside a minute, filtered for whales, snipers and thin volume, with creator and wallet analytics.' },
  { file: 'CainToken.html', path: '/CainToken', section: 'Main', crumb: '$CAIN token',
    title: '$CAIN Token: Price, Holders and Tokenomics | Cain Finance',
    description: 'Live $CAIN price, market cap, holders and fees earned, read from Solana, plus the allocation, utility and roadmap of the Cain Finance token.' },
  { file: 'blog.html', path: '/blog', section: 'Blog', crumb: 'Blog',
    title: 'Cain Finance Blog: Solana DeFi Yield Research',
    description: 'Protocol updates, strategy breakdowns and research on how Cain routes liquidity across Solana pools for tokenized stocks and crypto.', blog: true },
  { file: 'faucet.html', path: '/faucet', section: 'Other', crumb: 'Faucet',
    title: 'Faucet | Cain Finance',
    description: 'Claim a small amount of free tokens to try Cain Finance.' },
  { file: 'shop.html', path: '/shop', section: 'Other', crumb: 'Shop',
    title: 'Shop | Cain Finance',
    description: 'Support Cain Finance and unlock perks: free swaps, Discord roles and supporter tags.' },
  { file: 'Riskdisclosurestatement.html', path: '/Riskdisclosurestatement', section: 'Legal', crumb: 'Risk disclosure',
    title: 'Risk Disclosure Statement | Cain Finance',
    description: 'The risks of using Cain Finance liquidity pools, lending and swaps, including impermanent loss, smart-contract and market risk.' },
  { file: 'termsofservice.html', path: '/termsofservice', section: 'Legal', crumb: 'Terms of Service',
    title: 'Terms of Service | Cain Finance',
    description: 'The terms governing your use of Cain Finance.' },
  { file: 'termsandconditions.html', path: '/termsandconditions', section: 'Legal', crumb: 'Terms and Conditions',
    title: 'Terms and Conditions | Cain Finance',
    description: 'Cain Finance terms and conditions.' },
  { file: 'Earnterms.html', path: '/Earnterms', section: 'Legal', crumb: 'Earn terms',
    title: 'Earn Terms | Cain Finance',
    description: 'Terms that apply to providing liquidity and earning yield through Cain Finance.' },
  { file: 'BorrowTerms.html', path: '/BorrowTerms', section: 'Legal', crumb: 'Borrow terms',
    title: 'Borrow Terms | Cain Finance',
    description: 'Terms that apply when borrowing against collateral through Cain Finance.' },
];

const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const url = p => ORIGIN + p;

/** The meta/link tags every indexable page gets. type: 'website' | 'article'. */
function headTags({ title, description, path, type = 'website', image = OG_IMAGE, extra = '' }) {
  return [
    `<title>${escAttr(title)}</title>`,
    `<meta name="description" content="${escAttr(description)}">`,
    `<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">`,
    `<link rel="canonical" href="${url(path)}">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:url" content="${url(path)}">`,
    `<meta property="og:title" content="${escAttr(title)}">`,
    `<meta property="og:description" content="${escAttr(description)}">`,
    `<meta property="og:image" content="${escAttr(image)}">`,
    `<meta property="og:locale" content="en_US">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:site" content="@CainFinance">`,
    `<meta name="twitter:title" content="${escAttr(title)}">`,
    `<meta name="twitter:description" content="${escAttr(description)}">`,
    `<meta name="twitter:image" content="${escAttr(image)}">`,
    extra,
  ].filter(Boolean).join('\n');
}

function breadcrumb(items) { // items: [[name, path], ...] starting after Home
  return { '@type': 'BreadcrumbList', itemListElement: [['Home', '/'], ...items].map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url(p) })) };
}

function jsonLd(nodes) {
  // </script> can't appear inside the block
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(/</g, '\\u003c')}</script>`;
}

/** Structured data for one PAGES entry. posts = blog/posts.json entries (for the blog index). */
function pageGraph(page, posts = []) {
  const webPage = { '@type': page.blog ? 'CollectionPage' : 'WebPage', '@id': url(page.path) + '#page', url: url(page.path), name: page.title, description: page.description, isPartOf: { '@id': ORIGIN + '/#site' }, inLanguage: 'en' };
  if (page.home) return [ORG, WEBSITE, { ...webPage, about: { '@id': ORIGIN + '/#org' } }];
  const nodes = [webPage, breadcrumb([[page.crumb, page.path]])];
  if (page.product) nodes.push({
    '@type': 'FinancialProduct', '@id': url(page.path) + '#product', name: page.product.name, url: url(page.path),
    description: page.description, category: 'Liquidity provision', provider: { '@id': ORIGIN + '/#org' },
    isRelatedTo: { '@type': 'Thing', name: page.product.pair + ' pool on Byreal (Solana)' },
  });
  if (page.blog && posts.length) nodes.push({
    '@type': 'Blog', '@id': url('/blog') + '#blog', name: 'Cain Finance Blog', url: url('/blog'), publisher: { '@id': ORIGIN + '/#org' },
    blogPost: posts.map(p => ({ '@type': 'BlogPosting', headline: p.title, url: url('/blog/' + p.slug), datePublished: p.date || undefined })),
  });
  return nodes;
}

module.exports = { ORIGIN, SITE_NAME, OG_IMAGE, LOGO, ORG, WEBSITE, PAGES, headTags, breadcrumb, jsonLd, pageGraph, escAttr, url };
