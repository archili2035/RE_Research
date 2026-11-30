import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const docs = path.join(root, 'docs');
const outputDir = path.join(docs, 'scenes');
fs.mkdirSync(outputDir, { recursive: true });
const mdName = '生化危机核心场景与背景.md';
const outputMdName = 'scene-atlas.md';
const mdPath = path.join(dir, mdName);
const resources = JSON.parse(fs.readFileSync(path.join(dir, 'resources.json'), 'utf8'));
const marker = '\n<!-- RESOURCE-INDEX -->';
const original = fs.readFileSync(mdPath, 'utf8').split(marker)[0].trimEnd();
const types = { map: '平面 / 交互地图', art: '单幅场景美术', gallery: '图像画廊', source: '背景 / 流程资料' };
const e = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function inline(s) {
  // This renderer handles the deliberately limited Markdown used by this document.
  return e(s).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1 ↗</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
function render(md) {
  const lines = md.trim().split('\n');
  const blocks = []; let p = []; let table = []; let list = [];
  const flush = () => { if(p.length) { blocks.push('<p>'+inline(p.join(' '))+'</p>'); p=[]; } };
  const flushList = () => {if(list.length) {blocks.push('<ul>'+list.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ul>');list=[];}};
  const flushTable = () => {if(table.length) {
    const cells = l => l.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
    const rows = table.filter(l=>!/^\|[\s:|\-]+\|$/.test(l));
    blocks.push('<div class="table-scroll"><table><thead><tr>'+cells(rows[0]).map(x=>'<th>'+inline(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.slice(1).map(l=>'<tr>'+cells(l).map(x=>'<td>'+inline(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>');table=[];
  }};
  for(const line of lines) {
    if(line.startsWith('|')){flush();flushList();table.push(line);continue;}
    flushTable();
    if(!line.trim()){flush();flushList();continue;}
    if(/^#{1,3} /.test(line)){flush();flushList();const n=line.match(/^#+/)[0].length;blocks.push(`<h${n}>${inline(line.slice(n+1))}</h${n}>`);continue;}
    if(line.startsWith('- ')){flush();list.push(line.slice(2));continue;}
    flushList();p.push(line);
  }
  flush();flushList();flushTable();return blocks.join('\n');
}
const parts = original.split(/^## /m);
const lead = parts.shift();
const overview = parts.shift();
const notes = parts.pop();
if(parts.length!==resources.length) throw Error('Chapter count mismatch');
const chapters = parts.map((part,i)=>{const nl=part.indexOf('\n');return {...resources[i],title:part.slice(0,nl),body:part.slice(nl+1)};});
const total = resources.reduce((n,r)=>n+r.links.length,0);

let appendix = marker+'\n\n## 图像与地图：逐章来源索引\n\n所有外链需要联网。图像与地图均链接到来源页面，不在本地复制原站图像。\n';
for (const c of chapters) {
  appendix += `\n### ${c.short}\n\n`;
  if(c.gap) appendix += `资料范围：${c.gap}\n\n`;
  for(const [type,title,url,note] of c.links) appendix+=`- **${types[type]}**：[${title}](${url})。${note}\n`;
}
fs.writeFileSync(mdPath, original+'\n'+appendix+'\n','utf8');
fs.copyFileSync(mdPath, path.join(outputDir, outputMdName));

const cards = c => c.links.map(([type,title,url,note])=>`<a class="resource ${type}" href="${e(url)}" target="_blank" rel="noopener noreferrer"><span class="resource-type">${e(types[type])} <span aria-hidden="true">↗</span></span><strong>${e(title)}</strong><small>${e(note)}</small><span class="domain">${e(new URL(url).hostname.replace(/^www\./,''))}</span></a>`).join('');
const chapterHTML = chapters.map(c=>`<section class="chapter" id="${c.id}" data-era="${c.era}">
<header class="chapter-head"><span class="chapter-code" aria-hidden="true">${c.code}</span><div><p class="eyebrow">FIELD NOTE / ${c.code}</p><h2>${e(c.title.replace(/^\d+ · /,''))}</h2><p class="theme">${e(c.theme)}</p></div></header>
<div class="route" aria-label="场景关系示意">${c.route.map((x,i)=>`<span>${e(x)}</span>${i<c.route.length-1?'<b aria-hidden="true">→</b>':''}`).join('')}</div><p class="diagram-note">场景关系示意 · 非官方平面图${c.routeNote?' · '+e(c.routeNote):''}</p>
<div class="prose">${render(c.body)}</div>
<div class="resource-area"><h3><span class="red-square"></span>图像与地图 <span class="link-count">${c.links.length} 个来源</span></h3>${c.gap?`<p class="gap">${e(c.gap)}</p>`:''}<div class="resource-grid">${cards(c)}</div></div>
</section>`).join('\n');
const nav = chapters.map(c=>`<a href="#${c.id}" data-target="${c.id}"><span>${c.code}</span>${e(c.short.split(' · ')[1])}</a>`).join('');

const css = fs.readFileSync(path.join(dir, 'scene-atlas.css'), 'utf8');
const js = `
const search=document.querySelector('#search');const chapters=[...document.querySelectorAll('.chapter')];const filterButtons=[...document.querySelectorAll('[data-filter]')];let current='all';
function apply(){const query=search.value.trim().toLocaleLowerCase();let count=0;for(const c of chapters){const show=(current==='all'||c.dataset.era===current)&&(!query||c.textContent.toLocaleLowerCase().includes(query));c.hidden=!show;document.querySelector('[data-target="'+c.id+'"]').hidden=!show;if(show)count++;}document.querySelector('#result').textContent=count+' / '+chapters.length+' 个章节';document.querySelector('#empty').hidden=count!==0;document.querySelector('.overview').hidden=!!query||current!=='all';}
search.addEventListener('input',apply);filterButtons.forEach(b=>b.addEventListener('click',()=>{current=b.dataset.filter;filterButtons.forEach(x=>x.setAttribute('aria-pressed',String(x===b)));apply();}));
const mode=document.querySelector('#mode');mode.addEventListener('click',()=>{const on=document.body.classList.toggle('resource-mode');mode.setAttribute('aria-pressed',String(on));mode.textContent=on?'返回完整阅读':'只看图像与地图';});document.querySelector('#print').addEventListener('click',()=>window.print());
const observer=new IntersectionObserver(entries=>{for(const x of entries)if(x.isIntersecting){document.querySelectorAll('nav a').forEach(a=>{const active=a.dataset.target===x.target.id;a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current');});}},{rootMargin:'-5% 0px -70% 0px',threshold:0});chapters.forEach(c=>observer.observe(c));
`;
const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="不依赖拆包的生化危机场景档案：0—9代、维罗妮卡、启示录与爆发，附概念美术及平面地图来源。"><title>生化危机 · 核心场景档案</title><link rel="stylesheet" href="../assets/theme/tokens.css"><link rel="stylesheet" href="../assets/theme/base.css"><style>${css}</style></head>
<body id="top"><a href="#main" class="skip">跳到正文</a>
<aside class="sidebar"><a href="../scenes_index.html" class="brand">RESIDENT EVIL<small>SCENE & SPACE ARCHIVE</small></a><div class="side-rule"></div><div class="side-title">场景档案 / CONTENTS</div><nav aria-label="章节目录">${nav}</nav><div class="side-bottom">公开资料 · 无游戏文件提取<br>正文支持离线阅读<br>图像与地图外链需要联网<br><br><a href="./${e(outputMdName)}" download>下载 Markdown ↘</a><br><a href="../scenes_index.html">← 场景与空间索引</a><br><a href="../index.html">← RE 研究室</a><br>整理日期 2026.11.12</div></aside>
<main class="atlas-page" id="main"><div class="wrap"><div class="masthead"><span><a href="../index.html">RE 研究室</a> / <a href="../scenes_index.html">场景与空间</a></span><span>VOL. 01 — 2026.11.12</span></div>
<header class="atlas-hero"><p class="eyebrow">ARCHITECTURE OF SURVIVAL HORROR</p><h1>生化危机<br>核心<em>场景</em>档案</h1><p class="intro">从森林洋馆到灾难遗址。沿着空间、背景与恐惧的关系，重新阅读这个系列。</p><div class="hero-bottom"><div class="atlas-stats"><div><strong>14</strong><small>作品章节</small></div><div><strong>${total}</strong><small>图像与地图来源</small></div><div><strong>0—9</strong><small>主系列覆盖</small></div></div>
<svg class="blueprint" viewBox="0 0 260 135" role="img" aria-label="装饰性建筑线图，并非游戏地图"><g fill="none" stroke="currentColor" stroke-width="1"><path d="M12 15H240V120H12Z M25 28H100V105H25Z M117 28H225V66H117Z M117 80H225V105H117Z M100 60H117 M100 73H117 M160 66V80 M173 66V80 M61 28V53 M61 66V105 M25 60H50 M72 60H100"/><path d="M5 8H247 M5 127H247 M5 8V127 M247 8V127" stroke-dasharray="3 5"/><path d="M117 105V115H225 M120 110H222 M190 28V66 M117 46H190"/><circle cx="60" cy="60" r="8"/><path d="M52 60H68 M60 52V68"/></g><text x="13" y="134" fill="currentColor" >SPATIAL READING</text></svg></div></header>
<div class="notice"><strong>含系列剧情剧透。</strong> 世界观背景依据游戏与公开资料；空间象征和恐怖机制为分析性解读。原版与重制版地图分别链接，外链美术稿不自动视为正式剧情设定。</div>
<div class="controls" role="search"><label class="search-wrap"><span aria-hidden="true">⌕</span><input type="search" id="search" placeholder="搜索作品、场景、地图或主题…" aria-label="搜索章节"></label><div class="filters" aria-label="按系列阶段筛选"><button data-filter="all" aria-pressed="true">全部</button><button data-filter="classic" aria-pressed="false">经典时期</button><button data-filter="action" aria-pressed="false">4—6代</button><button data-filter="modern" aria-pressed="false">7—9代</button><button data-filter="side" aria-pressed="false">外传</button></div><button class="mode" id="mode" aria-pressed="false">只看图像与地图</button><button class="print" id="print">打印 / PDF</button></div>
<p class="toolbar-note"><span id="result" role="status" aria-live="polite">14 / 14 个章节</span> · 正文离线可读 · 来源均在新标签页打开 · <a href="./${e(outputMdName)}" download>Markdown 文件 ↘</a></p>
<section class="overview" id="overview">${render('## '+overview)}</section><div class="empty" id="empty" hidden>没有找到匹配章节。请清空搜索或切换到“全部”。</div>
${chapterHTML}<section class="notes" id="notes">${render('## '+notes)}<p>网页未复制外站图片。点击单幅美术或地图卡片可进入对应来源；综合画廊可能同时含角色、宣传与场景图片。检索未能确认的地图范围已在相关章节标明。</p></section>
<footer class="footer"><span>RESIDENT EVIL / 场景阅读档案 · 非官方研究整理</span><span>14 CHAPTERS / ${total} REFERENCES / 2026.11.12</span></footer></div></main><a class="top-link" href="#top">↑ 返回顶部</a><script>${js}</script></body></html>`;
fs.writeFileSync(path.join(outputDir,'scene-atlas.html'),html,'utf8');
const groups = [
  ['classic','封闭空间与失守城市','从列车、洋馆到警局和监狱岛，观察钥匙、回环与公共庇护的失效。'],
  ['action','寄生社会与全球危机','4—6代扩大场景尺度，让围攻、合作与跨国事件改变空间体验。'],
  ['modern','家、村庄与灾难遗产','7—9代将家庭关系、地方传说与幸存者记忆写进建筑。'],
  ['side','从邮轮到普通市民','以《启示录》和《爆发》补充船舶结构、恐惧实验与城市日常。']
];
const indexCss = `.scene-index .hero{max-width:var(--width-reading)}.scene-index h1{margin-top:var(--space-4)}.scene-index .lead{margin-top:var(--space-5)}.scene-index .links{margin-top:var(--space-5)}.scene-index .curated{margin-top:var(--space-7)}.scene-index .group{margin-top:var(--space-7)}.scene-index .group>p{margin:var(--space-3) 0 var(--space-5);color:var(--ink-secondary)}.scene-index .chapter-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-4)}.scene-index .chapter-link{display:block;padding:var(--space-5);background:var(--surface-alt);border-radius:var(--radius-md);border:1px solid var(--hairline);color:var(--ink)}.scene-index .chapter-link:hover{border-color:var(--accent-line)}.scene-index .chapter-link strong{display:block;font-family:var(--font-serif);font-size:var(--text-h4)}.scene-index .chapter-link small{display:block;margin-top:var(--space-2);font-size:var(--text-small);color:var(--ink-secondary)}.scene-index .method{margin-top:var(--space-7);padding:var(--space-5);background:var(--accent-wash);border-radius:var(--radius-md)}.scene-index .method p{margin-top:var(--space-3)}.scene-index footer{margin-top:var(--space-7);padding-top:var(--space-5);border-top:1px solid var(--hairline);font-size:var(--text-small);color:var(--ink-secondary)}@media(max-width:734px){.scene-index .chapter-links{grid-template-columns:1fr}}`;
const indexHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>场景与空间 · RE 研究室</title><meta name="description" content="生化危机0—9代核心场景、背景、美术与地图索引。"><link rel="stylesheet" href="assets/theme/tokens.css"><link rel="stylesheet" href="assets/theme/base.css"><style>${indexCss}</style></head><body><main class="page scene-index"><nav class="links" aria-label="研究导航"><a href="index.html">← RE 研究室</a><a href="scenes/scene-atlas.html">完整场景档案 →</a></nav><header class="hero"><span class="tag">SCENE & SPACE / PUBLIC REFERENCE</span><h1>场景与空间</h1><p class="lead">从森林洋馆到灾难遗址，研究建筑原本的用途、灾变留下的痕迹，以及玩家穿越它们的方式。</p><div class="links"><a class="button" href="scenes/scene-atlas.html">阅读完整档案</a><a class="button button-quiet" href="scenes/scene-atlas.md" download>下载 Markdown</a></div><p class="note">14 个作品章节 · ${total} 个资料链接 · 整理日期 2026-11-12</p></header><section class="curated"><h2>从一个空间问题开始</h2><div class="links"><a href="scenes/scene-atlas.html#re1">回环与钥匙：斯宾塞洋馆 →</a><a href="scenes/scene-atlas.html#re7">住宅与囚禁：贝克家宅 →</a><a href="scenes/scene-atlas.html#re8">枢纽与分区：四领主领地 →</a></div></section>${groups.map(([era,title,desc])=>`<section class="group"><h2>${e(title)}</h2><p>${e(desc)}</p><div class="chapter-links">${chapters.filter(c=>c.era===era).map(c=>`<a class="chapter-link" href="scenes/scene-atlas.html#${c.id}"><strong>${e(c.short)}</strong><small>${e(c.theme)}</small><small>${c.links.filter(x=>x[0]==='map').length} 个地图入口 · ${c.links.length} 个资料来源${c.gap?' · 地图范围有限':''}</small></a>`).join('')}</div></section>`).join('')}<section class="method"><h2>与现有研究关联</h2><p>本主题依据游戏可见内容与公开资料。以下关联主题分别提供原创空间原型和资源研究，结论范围以各页说明为准。</p><div class="links"><a href="re_pve_map_generator.html">地图生成与回访原型 →</a><a href="map_corridor_design.html">完整通道设计 →</a><a href="map_module_catalog.html">固定模块与门规范 →</a><a href="re9_level_asset_research.html">RE9 关卡资产研究 →</a></div></section><footer><p>含剧情剧透。正文可离线阅读；外部概念图与地图需要联网。图像类别、版本与地图缺口在档案内单独标注。</p><div class="links"><a href="index.html">← 返回研究主题导航</a><a href="scenes/scene-atlas.html#notes">资料使用说明 →</a></div></footer></main></body></html>`;
fs.writeFileSync(path.join(docs,'scenes_index.html'),indexHtml,'utf8');
// Validate the generated artifacts without fetching external sites or requiring a build tool.
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
if(new Set(ids).size!==ids.length)throw Error('Duplicate HTML IDs');
for(const c of chapters){if(!html.includes(`id="${c.id}"`))throw Error('Missing chapter');for(const [,title,url]of c.links){if(!/^https:\/\//.test(url))throw Error('Invalid external URL: '+title);}}
for(const m of html.matchAll(/href="#([^"]+)"/g))if(!ids.includes(m[1]))throw Error('Broken internal link: '+m[1]);
new Function(js);
const md=fs.readFileSync(mdPath,'utf8');
if(!md.includes('## 14 ·')||!md.includes('## 图像与地图'))throw Error('Incomplete Markdown');
console.log(JSON.stringify({chapters:chapters.length,resourceLinks:total,mapLinks:resources.flatMap(r=>r.links).filter(l=>l[0]==='map').length,individualArtLinks:resources.flatMap(r=>r.links).filter(l=>l[0]==='art').length,htmlBytes:Buffer.byteLength(html),markdownBytes:Buffer.byteLength(md),checks:'HTML IDs, anchors, chapter coverage, URL scheme, script syntax and Markdown appendix: passed'},null,2));
