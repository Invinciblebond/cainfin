# Indexing changes (2026-12-09)

Everything here is uncommitted: review with `git diff`, undo a file with `git checkout -- <file>`.

## What changed
- **Titles, descriptions and share tags** for all 19 public pages now come from one file, `seo-pages.js`.
  `node build-seo.js` writes them into each page's `<head>` between `<!-- seo:start -->` and `<!-- seo:end -->`.
  Every public page gets: title, meta description, robots (index), canonical, Open Graph and Twitter tags.
- **Structured data (JSON-LD)** on every public page: Organization + WebSite on the homepage,
  WebPage + BreadcrumbList on the rest, FinancialProduct on the two pool pages (sp500lp, solusdcvault),
  Blog on /blog, BlogPosting on each post. Nothing in it claims audits, fees or APRs.
- **Blog is now indexable.** `node build-blog.js` writes each post to `blog/<slug>.html` (served at `/blog/<slug>`)
  with its own tags, and puts the post links into `blog.html`'s HTML. The old `/blog/post?slug=` viewer now forwards there.
- **Sitemap** (`node build-sitemap.js`): includes the blog posts; lastmod is the real last-change date (git / today).
- **llms.txt** (new, at `/llms.txt`): a plain-language map of every page for search and AI crawlers.
- **Drafts stay viewable but out of search:** `noindex` added to `prototype/*.html` and `index copy.html`.
- **Not published any more** (still in this folder): worker sources, `byrealLP/`, build scripts, blog .md sources,
  scratch files. See the end of `.assetsignore`.

## After adding a post or changing a page title
    node build-seo.js && node build-blog.js && node build-sitemap.js

## To do outside the code (needs your accounts)
1. Rotate the Discord webhook that was in `visitor-analytics-worker.js` (Discord → channel → Integrations → Webhooks).
2. Google Search Console: add the **Domain** property for cain.finance, verify with the DNS TXT record in Cloudflare,
   submit `https://cain.finance/sitemap.xml`, then use URL Inspection → Request indexing on `/`, `/sp500lp`, `/solusdcvault`, `/blog`.
3. Bing Webmaster Tools: "Import from Google Search Console".
4. Cloudflare dashboard → Caching → Configuration → turn on **Crawler Hints** (tells Bing and others when pages change).
5. Self-host the share image and logo (see the TODO at the top of `seo-pages.js`).

## Deliberately not done yet (in the audit doc for later)
Speed fixes, copy/UX fixes, lowercase URLs, pool pages, trust pages (About/Security/Methodology).
