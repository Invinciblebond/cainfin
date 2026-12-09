#!/usr/bin/env node
/**
 * build-blog.js - Cain Finance blog manifest generator
 * ----------------------------------------------------
 * Scans blog/posts/*.md, reads the YAML-ish frontmatter at the top of each
 * file, and writes blog/posts.json (sorted newest-first). The blog index and
 * post pages read posts.json so the static site knows which posts exist.
 *
 * It also writes each post as a static, indexable page at blog/<slug>.html (served as
 * /blog/<slug>), and puts the post links into blog.html's HTML so crawlers see them
 * without running JavaScript. Titles/descriptions come from the frontmatter; site-wide
 * tags from seo-pages.js.
 *
 * Usage:   node build-blog.js        (then node build-sitemap.js)
 * Run this once after you add/edit/remove a post, then commit & push.
 *
 * Frontmatter format (between the --- fences at the very top of the .md file):
 *
 *   ---
 *   title: My Post Title
 *   subtitle: A short one-line summary shown under the title
 *   author: Your Name
 *   date: 2026-06-28
 *   categories: [Updates, Protocol]
 *   thumbnail: https://i.postimg.cc/xxxx/cover.png
 *   ---
 *
 *   Body goes here in Markdown...
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const md = require('./js/src/blog-md');
const seo = require('./seo-pages');

const POSTS_DIR = path.join(__dirname, 'blog', 'posts');
const OUT_FILE = path.join(__dirname, 'blog', 'posts.json');

// --- tiny frontmatter parser (no dependencies) ---
function parseFrontmatter(raw) {
  const m = raw.match(/^﻿?---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  const metaBlock = m[1];
  const body = m[2] || '';
  const meta = {};
  for (const line of metaBlock.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    // strip surrounding quotes
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    // array syntax:  [a, b, c]
    if (val.startsWith('[') && val.endsWith(']')) {
      val = val.slice(1, -1).split(',')
        .map(s => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    }
    meta[key] = val;
  }
  return { meta, body };
}

function slugify(name) {
  return name.replace(/\.md$/i, '');
}

function excerpt(body, n = 180) {
  const text = body
    .replace(/```[\s\S]*?```/g, ' ')       // code blocks
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')  // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')// links -> text
    .replace(/[#>*_`~-]/g, ' ')             // md punctuation
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > n ? text.slice(0, n).trim() + '…' : text;
}

function main() {
  if (!fs.existsSync(POSTS_DIR)) {
    console.error('No blog/posts directory found at', POSTS_DIR);
    process.exit(1);
  }
  const files = fs.readdirSync(POSTS_DIR).filter(f => /\.md$/i.test(f));
  const posts = [];
  const bodies = {};

  for (const file of files) {
    const raw = fs.readFileSync(path.join(POSTS_DIR, file), 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    if (!meta.title) {
      console.warn('Skipping (no title in frontmatter):', file);
      continue;
    }
    const categories = Array.isArray(meta.categories)
      ? meta.categories
      : (meta.categories ? [meta.categories] : []);
    bodies[slugify(file)] = body;
    posts.push({
      slug: slugify(file),
      file: file,
      title: meta.title,
      subtitle: meta.subtitle || '',
      author: meta.author || '',
      date: meta.date || '',
      categories,
      thumbnail: meta.thumbnail || '',
      excerpt: meta.subtitle || excerpt(body),
    });
  }

  // newest first
  posts.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const out = {
    generated: new Date().toISOString(),
    count: posts.length,
    posts,
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
  console.log(`✓ Wrote ${OUT_FILE} (${posts.length} post${posts.length === 1 ? '' : 's'})`);
  posts.forEach(p => console.log(`   • ${p.date}  ${p.title}  [${p.categories.join(', ')}]`));

  writePostPages(posts, bodies);
  writeIndexLinks(posts);
}

/* ── Static post pages ─────────────────────────────────────────────────────── */
const RESERVED = new Set(['post', 'posts', 'blog', 'README', 'blog.css']);
const esc = md.esc;

function gitDate(file) {
  try { return execSync(`git log -1 --format=%cs -- "${file}"`, { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null; }
  catch (_) { return null; }
}

function postPage(p, body) {
  const pagePath = '/blog/' + p.slug;
  const pageUrl = seo.url(pagePath);
  const description = (p.subtitle || p.excerpt || '').slice(0, 155);
  const fullTitle = p.title.length <= 44 ? `${p.title} | Cain Finance` : p.title;
  const image = p.thumbnail || seo.OG_IMAGE;
  const modified = gitDate(path.join('blog', 'posts', p.file)) || p.date;
  const authorName = p.author || 'Cain Finance';
  const graph = [
    seo.ORG,
    { '@type': 'BlogPosting', '@id': pageUrl + '#post', headline: p.title, description, url: pageUrl, mainEntityOfPage: pageUrl,
      datePublished: p.date || undefined, dateModified: modified || undefined, image,
      author: /cain/i.test(authorName) ? { '@id': seo.ORIGIN + '/#org' } : { '@type': 'Person', name: authorName },
      publisher: { '@id': seo.ORIGIN + '/#org' }, articleSection: p.categories, inLanguage: 'en' },
    seo.breadcrumb([['Blog', '/blog'], [p.title, pagePath]]),
  ];
  const tags = seo.headTags({ title: fullTitle, description, path: pagePath, type: 'article', image,
    extra: [p.date && `<meta property="article:published_time" content="${esc(p.date)}">`,
            modified && `<meta property="article:modified_time" content="${esc(modified)}">`,
            ...p.categories.map(c => `<meta property="article:tag" content="${esc(c)}">`)].filter(Boolean).join('\n') });
  const mins = Math.max(1, Math.round(body.split(/\s+/).length / 220));
  const byline = [esc(p.author), md.fmtDate(p.date), mins + ' min read'].filter(Boolean).join(' · ');
  const cats = p.categories.map((c, k) => `<span class="tag ${k ? 'tag-neutral' : 'tag-blue'}">${esc(c)}</span>`).join('');
  const cover = p.thumbnail ? `<div class="dz-cover big${/removebg|logo/i.test(p.thumbnail) ? ' mark' : ''}"><img src="${esc(p.thumbnail)}" alt="${esc(p.title)}" onerror="this.remove()"></div>` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<!-- seo:start (generated by build-blog.js - edit the post's frontmatter) -->
${tags}
<!-- seo:end -->
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<link rel="icon" type="image/png" href="${seo.LOGO}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600;700&family=Geist+Mono:wght@400;500&family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600;700&family=Geist+Mono:wght@400;500&family=Instrument+Serif:ital@0;1&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/cain-theme.css">
<link rel="stylesheet" href="/css/cain-dream.css">
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@1&family=Inter:wght@400;500;600;700&family=Roboto+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/dream-ui.css">
<!-- seo:jsonld -->
${seo.jsonLd(graph)}
</head>
<body class="cx cx-site">
<!-- Generated by build-blog.js from blog/posts/${esc(p.file)}. Edit the .md file, not this page. -->
<script src="/js/sidebar.js"></script>

<main class="dz workspace dz-article" id="article">
  <a href="/blog" class="pill" style="align-self:flex-start"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg> All posts</a>
  <div id="articleBody">
    <div class="row wrap" style="margin-bottom:16px">${cats}</div>
    <h1 class="hero-title">${esc(p.title)}</h1>
    ${p.subtitle ? `<p class="page-sub">${esc(p.subtitle)}</p>` : ''}
    <div class="row dz-byline"><span class="asset-badge" style="background:#e6e6e6;color:#000">C</span><span class="muted small">${byline}</span></div>
    ${cover}
    <article class="card prose md-body">${md.mdToHtml(body)}</article>
    <div class="row-between" style="margin-top:20px"><a href="/blog" class="btn btn-ghost">All posts</a><a href="/Swap" class="btn btn-primary">Launch App</a></div>
  </div>
</main>
<script src="/js/visit-beacon.js" defer></script>
<script src="/js/cain-theme.js"></script>
</body>
</html>
`;
}

function writePostPages(posts, bodies) {
  for (const p of posts) {
    if (RESERVED.has(p.slug)) { console.warn(`Skipping page for "${p.slug}": that name is taken by another blog file.`); continue; }
    fs.writeFileSync(path.join(__dirname, 'blog', p.slug + '.html'), postPage(p, bodies[p.slug]));
  }
  console.log(`✓ Wrote ${posts.length} static post page${posts.length === 1 ? '' : 's'} (blog/<slug>.html → /blog/<slug>)`);
}

/* ── blog.html: the same cards its script draws, but already in the HTML ──── */
function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + (iso.length === 10 ? 'T00:00:00' : ''));
  return isNaN(d) ? iso : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
function cardsHtml(posts) {
  if (!posts.length) return '';
  const href = p => `/blog/${encodeURIComponent(p.slug)}`;
  const cover = (p, big) => `<div class="dz-cover${big ? ' big' : ''}${/removebg|logo/i.test(p.thumbnail || '') ? ' mark' : ''}">${p.thumbnail ? `<img src="${esc(p.thumbnail)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</div>`;
  const tags = p => (p.categories || []).map((c, k) => `<span class="tag ${k ? 'tag-neutral' : 'tag-blue'}">${esc(c)}</span>`).join('');
  const meta = p => [esc(p.author || ''), shortDate(p.date)].filter(Boolean).join(' · ');
  const wide = (p, first) => `<a class="card hover dz-feat${first ? '' : ' alt'}" href="${href(p)}">${cover(p, true)}<div class="feature" style="justify-content:center"><div class="row wrap">${tags(p)}${first ? '<span class="muted small">Latest</span>' : ''}</div><h2 class="dz-ptitle">${esc(p.title)}</h2><p class="card-desc">${esc(p.subtitle || p.excerpt || '')}</p><div class="row"><span class="asset-badge" style="background:#e6e6e6;color:#000">C</span><span class="muted small">${meta(p)}</span></div></div></a>`;
  const small = p => `<a class="card hover feature" href="${href(p)}">${cover(p)}<div class="row wrap">${tags(p)}</div><div class="white" style="font-size:17px">${esc(p.title)}</div><p class="card-desc">${esc(p.subtitle || p.excerpt || '')}</p><span class="muted small">${meta(p)}</span></a>`;
  const rest = posts.slice(1);
  return wide(posts[0], true) + (rest.length < 3 ? rest.map(p => wide(p, false)).join('') : `<div class="grid-3">${rest.map(small).join('')}</div>`);
}
function writeIndexLinks(posts) {
  const file = path.join(__dirname, 'blog.html');
  let html = fs.readFileSync(file, 'utf8');
  const grid = `<!--posts:start (generated by build-blog.js)-->${cardsHtml(posts)}<!--posts:end-->`;
  if (/<!--posts:start[\s\S]*?<!--posts:end-->/.test(html)) html = html.replace(/<!--posts:start[\s\S]*?<!--posts:end-->/, grid);
  else html = html.replace(/(<div id="postGrid" class="dz-posts">).*<\/div>$/m, `$1${grid}</div>`);
  // Post links point at the static pages, not the old ?slug= viewer
  html = html.replace("const href = p => `/blog/post?slug=${encodeURIComponent(p.slug)}`;", "const href = p => `/blog/${encodeURIComponent(p.slug)}`;");
  fs.writeFileSync(file, html);
  console.log('✓ Updated blog.html post links');
}

main();
