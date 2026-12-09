/* Markdown -> HTML for the blog, used at build time by build-blog.js (Node).
 * Same renderer the old client-side blog/post.html used, moved here so posts are
 * written out as static, indexable HTML. Not deployed (js/src is in .assetsignore). */
function esc(s){ return (s||'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function fmtDate(iso){
  if(!iso) return '';
  const d = new Date(iso + (iso.length === 10 ? 'T00:00:00' : ''));
  if(isNaN(d)) return iso;
  return d.toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'});
}

// ── Minimal, dependency-free Markdown → HTML (with escaping) ──
function parseFrontmatter(raw){
  const m = raw.match(/^﻿?---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if(!m) return { meta:{}, body:raw };
  const meta = {};
  for(const line of m[1].split(/\r?\n/)){
    if(!line.trim() || /^\s*#/.test(line)) continue;
    const i = line.indexOf(':'); if(i===-1) continue;
    const k = line.slice(0,i).trim(); let v = line.slice(i+1).trim();
    if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'"))) v=v.slice(1,-1);
    if(v.startsWith('[')&&v.endsWith(']')) v=v.slice(1,-1).split(',').map(s=>s.trim().replace(/^["']|["']$/g,'')).filter(Boolean);
    meta[k]=v;
  }
  return { meta, body:m[2]||'' };
}

function inline(text){
  // escape first, then apply inline tokens
  let t = esc(text);
  // inline code
  t = t.replace(/`([^`]+)`/g, (_,c)=>`<code>${c}</code>`);
  // images ![alt](url)
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
        (_,alt,url,title)=>`<img src="${esc(url)}" alt="${esc(alt)}"${title?` title="${esc(title)}"`:''}>`);
  // links [text](url)
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
        (_,txt,url,title)=>{
          const ext = /^https?:/i.test(url);
          return `<a href="${esc(url)}"${title?` title="${esc(title)}"`:''}${ext?' target="_blank" rel="noopener"':''}>${txt}</a>`;
        });
  // bold + italic
  t = t.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*]+)\*/g,'$1<em>$2</em>');
  t = t.replace(/(^|[^_])_([^_]+)_/g,'$1<em>$2</em>');
  return t;
}

function mdToHtml(md){
  const lines = md.replace(/\r\n/g,'\n').split('\n');
  let html='', i=0;
  function flushParaBuf(buf){ if(buf.length){ html += `<p>${inline(buf.join(' '))}</p>`; } return []; }
  let para=[];
  while(i < lines.length){
    let line = lines[i];

    // fenced code block
    const fence = line.match(/^```(\w*)\s*$/);
    if(fence){
      para = flushParaBuf(para);
      const code=[]; i++;
      while(i<lines.length && !/^```\s*$/.test(lines[i])){ code.push(lines[i]); i++; }
      i++; // closing fence
      html += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
      continue;
    }
    // horizontal rule
    if(/^\s*(---|\*\*\*|___)\s*$/.test(line)){ para=flushParaBuf(para); html+='<hr>'; i++; continue; }
    // headings
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if(h){ para=flushParaBuf(para); const lvl=h[1].length; html+=`<h${lvl}>${inline(h[2])}</h${lvl}>`; i++; continue; }
    // blockquote (consecutive >)
    if(/^\s*>\s?/.test(line)){
      para=flushParaBuf(para); const q=[];
      while(i<lines.length && /^\s*>\s?/.test(lines[i])){ q.push(lines[i].replace(/^\s*>\s?/,'')); i++; }
      html += `<blockquote>${inline(q.join(' '))}</blockquote>`; continue;
    }
    // unordered list
    if(/^\s*[-*+]\s+/.test(line)){
      para=flushParaBuf(para); const items=[];
      while(i<lines.length && /^\s*[-*+]\s+/.test(lines[i])){ items.push(lines[i].replace(/^\s*[-*+]\s+/,'')); i++; }
      html += `<ul>${items.map(it=>`<li>${inline(it)}</li>`).join('')}</ul>`; continue;
    }
    // ordered list
    if(/^\s*\d+\.\s+/.test(line)){
      para=flushParaBuf(para); const items=[];
      while(i<lines.length && /^\s*\d+\.\s+/.test(lines[i])){ items.push(lines[i].replace(/^\s*\d+\.\s+/,'')); i++; }
      html += `<ol>${items.map(it=>`<li>${inline(it)}</li>`).join('')}</ol>`; continue;
    }
    // blank line ends paragraph
    if(/^\s*$/.test(line)){ para=flushParaBuf(para); i++; continue; }
    // table (header | --- | rows)
    if(line.includes('|') && i+1<lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i+1]) && lines[i+1].includes('-')){
      para=flushParaBuf(para);
      const splitRow = r => r.replace(/^\s*\|/,'').replace(/\|\s*$/,'').split('|').map(c=>c.trim());
      const headers = splitRow(line); i+=2; const rows=[];
      while(i<lines.length && lines[i].includes('|') && lines[i].trim()!==''){ rows.push(splitRow(lines[i])); i++; }
      html += `<table><thead><tr>${headers.map(htd=>`<th>${inline(htd)}</th>`).join('')}</tr></thead>`+
              `<tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      continue;
    }
    // default: accumulate paragraph text
    para.push(line.trim()); i++;
  }
  flushParaBuf(para);
  return html;
}

module.exports = { esc, fmtDate, parseFrontmatter, inline, mdToHtml };
