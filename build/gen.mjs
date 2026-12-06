// Static generator: src/projects.json -> dist/
// Produces the grid shell, one crawlable page per space (html + markdown),
// a machine-readable index, llms.txt, sitemap, robots and a 404 page.
// No dependencies.

import { readFile, writeFile, mkdir, copyFile, cp, access, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');

const data = JSON.parse(await readFile(join(SRC, 'projects.json'), 'utf8'));
const site = data.site ?? {};
const spaces = data.spaces ?? [];

const siteUrl = (process.env.SITE_URL ?? site.url ?? '').replace(/\/+$/, '');
if (!siteUrl) throw new Error('site.url is required in projects.json (or set SITE_URL)');

/* ------------------------------ validation ------------------------------ */

const errors = [];
const seenIds = new Set();
const seenCoords = new Set();

spaces.forEach((space, index) => {
  const where = `spaces[${index}]`;
  if (!space.id || !/^[a-z0-9-]+$/.test(space.id)) {
    errors.push(`${where}.id must be lowercase kebab-case, got ${JSON.stringify(space.id)}`);
  } else if (seenIds.has(space.id)) {
    errors.push(`${where}.id "${space.id}" is duplicated`);
  }
  seenIds.add(space.id);

  if (!Number.isInteger(space.x) || !Number.isInteger(space.y)) {
    errors.push(`${where} needs integer x and y`);
  } else {
    const coord = `${space.x},${space.y}`;
    if (seenCoords.has(coord)) errors.push(`${where} reuses coordinate ${coord}`);
    seenCoords.add(coord);
  }

  for (const field of ['title', 'summary']) {
    if (!space[field]) errors.push(`${where}.${field} is required`);
  }
  for (const link of space.links ?? []) {
    if (!/^https?:\/\//.test(link.href ?? '')) {
      errors.push(`${where} has a non-absolute link: ${JSON.stringify(link.href)}`);
    }
  }
  if (space.download) {
    if (!space.download.label) errors.push(`${where}.download.label is required`);
    if (!/^\/[^/]/.test(space.download.href ?? '')) {
      errors.push(`${where}.download.href must be a site-relative path, got ${JSON.stringify(space.download.href)}`);
    }
  }
  for (const embed of space.embeds ?? []) {
    if (!embed.title || !embed.artist) errors.push(`${where} embeds need a title and artist`);
    let host = '';
    let path = '';
    try {
      const parsed = new URL(embed.url ?? '');
      host = parsed.hostname;
      path = parsed.pathname;
    } catch {
      errors.push(`${where} has an invalid embed url: ${JSON.stringify(embed.url)}`);
    }
    if (host && !/^(www\.|m\.)?soundcloud\.com$/.test(host)) {
      errors.push(`${where} embed url must be on soundcloud.com, got ${host}`);
    }
    if (embed.private && path && !/\/s-[A-Za-z0-9]+$/.test(path)) {
      errors.push(
        `${where} embed "${embed.url}" is marked private but has no /s-<token> share link`,
      );
    }
  }
});

if (errors.length) {
  console.error(`projects.json is invalid:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}

/* ------------------------------ helpers ------------------------------ */

const escapeHtml = (value = '') =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const scriptJson = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');
const inline = (value = '') =>
  escapeHtml(value).replace(
    /\[([^\]]+)\]\((mailto:[^)\s]+|https?:\/\/[^)\s]+)\)/g,
    (_, label, href) => `<a href="${href}"${href.startsWith('mailto:') ? '' : ' rel="noopener"'}>${label}</a>`,
  );
const pageUrl = (space) => `${siteUrl}/p/${space.id}/`;
const pad2 = (value) => String(value).padStart(2, '0');
const ordered = [...spaces].sort((a, b) => a.y - b.y || a.x - b.x);

async function write(relativePath, contents) {
  const target = join(DIST, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents);
}

/* ------------------------------ covers ------------------------------ */

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

const coverOf = (space) => ({
  src: space.cover ?? `/img/${space.id}.svg`,
  placeholder: !space.cover,
  raster: Boolean(space.cover) && !space.cover.endsWith('.svg'),
  alt: space.coverAlt ?? `${space.title} cover image`,
});

function placeholderCover(space) {
  let seed = 2166136261;
  for (let i = 0; i < space.id.length; i += 1) {
    seed = Math.imul(seed ^ space.id.charCodeAt(i), 16777619);
  }
  seed >>>= 0;

  const kind = ['hatch', 'arcs', 'dots', 'bars'][seed % 4];
  const parts = [];
  if (kind === 'hatch') {
    for (let i = -1200; i < 1200; i += 176) {
      parts.push(`<line x1="${i}" y1="1200" x2="${i + 1200}" y2="0" stroke="rgba(192,38,255,0.34)" stroke-width="16"/>`);
    }
  } else if (kind === 'arcs') {
    for (let r = 160; r <= 640; r += 120) {
      parts.push(`<circle cx="600" cy="600" r="${r}" fill="none" stroke="rgba(192,38,255,${r > 460 ? 0.18 : 0.36})" stroke-width="16"/>`);
    }
  } else if (kind === 'dots') {
    for (let y = 130; y < 1200; y += 190) {
      for (let x = 130; x < 1200; x += 190) {
        parts.push(`<circle cx="${x}" cy="${y}" r="28" fill="rgba(192,38,255,0.32)"/>`);
      }
    }
  } else {
    for (let i = 0; i < 9; i += 1) {
      const h = 120 + ((seed >> (i % 16)) % 6) * 110;
      parts.push(`<rect x="${72 + i * 120}" y="${1140 - h}" width="56" height="${h}" fill="rgba(192,38,255,0.34)"/>`);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200" width="1200" height="1200">
<rect width="1200" height="1200" fill="#000"/>
<g>${parts.join('')}</g>
<text x="72" y="1128" font-family="${MONO}" font-size="24" letter-spacing="7" fill="rgba(192,38,255,0.36)">placeholder</text>
</svg>
`;
}

/* ------------------------------ markdown ------------------------------ */

function markdownFor(space) {
  const cover = coverOf(space);
  const lines = [`# ${space.title}`, '', space.summary, ''];
  if (cover.raster) lines.push(`![${cover.alt}](${siteUrl}${cover.src})`, '');
  if (space.download) lines.push(`[${space.download.label}](${siteUrl}${space.download.href})`, '');
  if (space.embeds?.length) {
    lines.push('## Listening', '');
    for (const embed of space.embeds) lines.push(`- [${embed.title} — ${embed.artist}](${embed.url})`);
    lines.push('');
  }
  for (const paragraph of space.body ?? []) lines.push(paragraph, '');
  if (space.tags?.length) lines.push(`Tags: ${space.tags.join(', ')}`, '');
  if (space.links?.length) {
    lines.push('## Links', '');
    for (const link of space.links) lines.push(`- [${link.label}](${link.href})`);
    lines.push('');
  }
  lines.push(`Canonical: ${pageUrl(space)}`, `Back to the grid: ${siteUrl}/#/${space.id}`);
  return `${lines.join('\n')}\n`;
}

function indexMarkdown() {
  const lines = [`# ${site.owner ?? site.title}`, '', site.description, '', '## Spaces', ''];
  for (const space of ordered) {
    lines.push(`- [${space.title}](${pageUrl(space)}) — ${space.summary}`);
  }
  lines.push('', `Canonical: ${siteUrl}/`);
  return `${lines.join('\n')}\n`;
}

/* ------------------------------ html ------------------------------ */

const pageStyles = `
:root{--bg:#000;--ink:#efe6f7;--muted:rgba(235,220,250,.5);--faint:rgba(235,220,250,.22);--line:rgba(192,38,255,.26);--accent:#c026ff;--mono:ui-monospace,"SF Mono",SFMono-Regular,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 13px/1.85 var(--mono);-webkit-font-smoothing:antialiased}
main{max-width:40rem;margin:0 auto;padding:3.2rem 1.2rem 6rem}
a{color:inherit;text-decoration:none}
a:hover{color:var(--accent)}
.top{display:flex;justify-content:space-between;gap:1rem;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--faint);border-bottom:1px solid var(--line);padding-bottom:.8rem}
.top a:hover{color:var(--accent)}
h1{margin:2.2rem 0 .9rem;font-size:21px;line-height:1.4;font-weight:400;letter-spacing:.09em;text-transform:uppercase}
p{margin:0 0 1.1rem;color:#a9a59c}
.lede{color:var(--ink)}
.download{margin:1.4rem 0 2.2rem}
.download a{display:inline-block;border:1px solid var(--accent);padding:.62rem .95rem;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--accent)}
.download a:hover{background:var(--accent);color:var(--bg)}
h2{margin:2.8rem 0 .7rem;font-size:10px;font-weight:400;letter-spacing:.2em;text-transform:uppercase;color:var(--faint)}
.meta{margin:1.5rem 0 0;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
.embed{margin:0 0 1.4rem}
.embed figcaption{margin:0 0 .5rem;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--faint)}
.embed iframe{display:block;width:100%;border:1px solid var(--line)}
.links{list-style:none;margin:0;padding:0}
.links li{border-top:1px solid var(--line);padding:.62rem 0;font-size:11px;letter-spacing:.12em;text-transform:uppercase}
.links li:last-child{border-bottom:1px solid var(--line)}
nav.pager{display:flex;justify-content:space-between;gap:1rem;margin-top:3.5rem;padding-top:1rem;border-top:1px solid var(--line);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
`;

function pageJsonLd(space) {
  const cover = coverOf(space);
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: space.title,
    description: space.summary,
    url: pageUrl(space),
    isPartOf: { '@type': 'CollectionPage', name: site.title, url: `${siteUrl}/` },
    author: { '@type': 'Person', name: site.owner, url: site.github },
    ...(space.tags?.length ? { keywords: space.tags.join(', ') } : {}),
    ...(cover.raster ? { image: `${siteUrl}${cover.src}` } : {}),
  };
}

function renderSpacePage(space, index) {
  const previous = ordered[index - 1];
  const next = ordered[index + 1];
  const number = index + 1;
  const cover = coverOf(space);
  const body = (space.body ?? []).map((paragraph) => `      <p>${inline(paragraph)}</p>`).join('\n');
  const tags = space.tags?.length
    ? `      <p class="meta">${escapeHtml(space.tags.join(' · '))}</p>\n`
    : '';
  const links = space.links?.length
    ? `      <h2>Links</h2>\n      <ul class="links">\n${space.links
        .map((link) => `        <li><a href="${escapeHtml(link.href)}" rel="noopener">${escapeHtml(link.label)}</a></li>`)
        .join('\n')}\n      </ul>\n`
    : '';
  const download = space.download
    ? `    <p class="download"><a href="${escapeHtml(space.download.href)}" download>${escapeHtml(space.download.label)}</a></p>\n`
    : '';
  const embeds = (space.embeds ?? [])
    .map((embed) => {
      const src =
        'https://w.soundcloud.com/player/?url=' +
        encodeURIComponent(embed.url) +
        '&color=%23c026ff&auto_play=false&hide_related=true&show_comments=false' +
        '&show_user=true&show_reposts=false&show_teaser=false&visual=false';
      return `    <figure class="embed">
      <figcaption>${escapeHtml(embed.title)} — ${escapeHtml(embed.artist)}</figcaption>
      <iframe src="${escapeHtml(src)}" title="${escapeHtml(`${embed.title} by ${embed.artist} on SoundCloud`)}" width="100%" height="166" scrolling="no" frameborder="no" loading="lazy" allow="encrypted-media"></iframe>
    </figure>
`;
    })
    .join('');
  const pager = [
    previous
      ? `<a rel="prev" href="/p/${previous.id}/">← ${escapeHtml(previous.title)}</a>`
      : '<span></span>',
    next ? `<a rel="next" href="/p/${next.id}/">${escapeHtml(next.title)} →</a>` : '<span></span>',
  ].join('\n      ');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(space.title)} — ${escapeHtml(site.title)}</title>
<meta name="description" content="${escapeHtml(space.summary)}">
<link rel="canonical" href="${pageUrl(space)}">
<meta name="color-scheme" content="dark">
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(space.title)}">
<meta property="og:description" content="${escapeHtml(space.summary)}">
<meta property="og:url" content="${pageUrl(space)}">
${cover.raster ? `<meta property="og:image" content="${siteUrl}${cover.src}">` : ''}
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${scriptJson(pageJsonLd(space))}</script>
<style>${pageStyles}</style>
</head>
<body>
  <main>
    <div class="top">
      <a href="/#/${space.id}">← grid</a>
      <span>space ${space.x},${space.y}</span>
      <span>${pad2(number)}/${pad2(ordered.length)}</span>
    </div>
    <h1>${escapeHtml(space.title)}</h1>
    <p class="lede">${escapeHtml(space.summary)}</p>
${download}${embeds}
${body}
${tags}${links}
    <nav class="pager">
      ${pager}
    </nav>
  </main>
</body>
</html>
`;
}

/* ------------------------------ build ------------------------------ */

await mkdir(DIST, { recursive: true });

// Anything in public/ is served as-is: real covers, favicons, fonts.
const PUBLIC = join(ROOT, 'public');
try {
  await cp(PUBLIC, DIST, { recursive: true });
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const template = await readFile(join(SRC, 'index.template.html'), 'utf8');

const noscriptItems = ordered
  .map(
    (space, i) =>
      `    <li><a href="/p/${space.id}/" data-id="${space.id}">` +
      `<span class="index__no">${pad2(i + 1)}</span>` +
      `<span class="index__title">${escapeHtml(space.title)}</span>` +
      `<span class="index__at">${space.x},${space.y}</span></a></li>`,
  )
  .join('\n');

const spaceCards = ordered
  .map((space, i) => {
    const label = `${space.title}. Space ${space.x}, ${space.y}. ${space.summary}`;
    const cover = space.hideCover
      ? ''
      : `      <img class="space__cover" src="${escapeHtml(coverOf(space).src)}" alt="" decoding="async" draggable="false">\n`;
    return `    <a class="space" href="/p/${space.id}/" data-id="${space.id}" data-x="${space.x}" data-y="${space.y}" style="--x:${space.x};--y:${space.y}" aria-label="${escapeHtml(label)}">
${cover}      <span class="space__scrim" aria-hidden="true"></span>
      <span class="space__index">${pad2(i + 1)}</span>
      <h2 class="space__title">${escapeHtml(space.title)}</h2>
      <span class="space__meta">${escapeHtml((space.tags ?? []).join(' · '))}</span>
      <span class="space__marker" aria-hidden="true"></span>
    </a>`;
  })
  .join('\n');

const homeJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'ProfilePage',
  name: site.title,
  description: site.description,
  url: `${siteUrl}/`,
  mainEntity: {
    '@type': 'Person',
    name: site.owner,
    url: site.github,
    ...(site.github ? { sameAs: [site.github] } : {}),
  },
  hasPart: ordered.map((space) => ({
    '@type': 'WebPage',
    name: space.title,
    url: pageUrl(space),
    description: space.summary,
  })),
};

const home = template
  .replaceAll('{{TITLE}}', escapeHtml(site.title ?? ''))
  .replaceAll('{{OWNER}}', escapeHtml(site.owner ?? ''))
  .replaceAll('{{DESCRIPTION}}', escapeHtml(site.description ?? ''))
  .replaceAll('{{URL}}', siteUrl)
  .replaceAll('{{JSONLD}}', scriptJson(homeJsonLd))
  .replaceAll('{{NOSCRIPT}}', noscriptItems)
  .replaceAll('{{SPACES}}', spaceCards);

await write('index.html', home);
await write('index.md', indexMarkdown());

for (const [index, space] of ordered.entries()) {
  await write(`p/${space.id}/index.html`, renderSpacePage(space, index));
  await write(`p/${space.id}/index.md`, markdownFor(space));

  const cover = coverOf(space);
  if (space.hideCover) {
    // no cover art is referenced anywhere, so nothing to generate or validate
  } else if (cover.placeholder) {
    await write(`img/${space.id}.svg`, placeholderCover(space));
  } else {
    try {
      await access(join(DIST, cover.src));
    } catch {
      errors.push(
        `spaces[${space.id}].cover "${cover.src}" is declared but the file is not in public/`,
      );
    }
  }

  if (space.download) {
    try {
      await access(join(DIST, space.download.href));
    } catch {
      errors.push(
        `spaces[${space.id}].download "${space.download.href}" is declared but the file is not in public/`,
      );
    }
  }
}

// Drop pages for spaces that no longer exist, so removed entries don't keep serving.
try {
  const removed = [];
  for (const entry of await readdir(join(DIST, 'p'), { withFileTypes: true })) {
    if (entry.isDirectory() && !seenIds.has(entry.name)) {
      await rm(join(DIST, 'p', entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
  for (const id of removed) {
    await rm(join(DIST, 'img', `${id}.svg`), { force: true });
  }

  // Generated placeholder art is always <id>.svg; drop any left behind by a deleted space.
  const declared = new Set(spaces.filter((s) => s.cover).map((s) => s.cover));
  for (const entry of await readdir(join(DIST, 'img'), { withFileTypes: true })) {
    const id = entry.name.replace(/\.svg$/, '');
    if (
      entry.isFile() &&
      entry.name.endsWith('.svg') &&
      !seenIds.has(id) &&
      !declared.has(`/img/${entry.name}`)
    ) {
      await rm(join(DIST, 'img', entry.name), { force: true });
    }
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

if (errors.length) {
  console.error(`build failed:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}

await write(
  'api/projects.json',
  `${JSON.stringify(
    {
      site: { title: site.title, owner: site.owner, url: `${siteUrl}/` },
      spaces: ordered.map((space) => ({
        ...space,
        cover: coverOf(space).src,
        url: pageUrl(space),
      })),
    },
    null,
    2,
  )}\n`,
);

const llms = [
  `# ${site.owner ?? site.title}`,
  '',
  `> ${site.description}`,
  '',
  'Every project lives on a space of a two-dimensional grid. Each space has its own',
  'static page; the grid is only a way to move between them.',
  '',
  '## Spaces',
  '',
  ...ordered.map((space) => `- [${space.title}](${pageUrl(space)}): ${space.summary}`),
  '',
  '## Machine-readable',
  '',
  `- [Project data](${siteUrl}/api/projects.json): all spaces with coordinates, tags and links`,
  `- [Full text](${siteUrl}/llms-full.txt): every page as plain text`,
  '',
].join('\n');
await write('llms.txt', llms);

const llmsFull = [
  `# ${site.owner ?? site.title}`,
  '',
  `> ${site.description}`,
  '',
  ...ordered.flatMap((space) => ['---', '', markdownFor(space)]),
].join('\n');
await write('llms-full.txt', llmsFull);

const lastmod = new Date().toISOString().slice(0, 10);
const sitemapEntries = [
  `  <url><loc>${siteUrl}/</loc><lastmod>${lastmod}</lastmod><priority>1.0</priority></url>`,
  ...ordered.map(
    (space) => `  <url><loc>${escapeHtml(pageUrl(space))}</loc><lastmod>${lastmod}</lastmod></url>`,
  ),
];
await write(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapEntries.join('\n')}
</urlset>
`,
);

// llms.txt is a proposal, not a standard; robots.txt is the reliable signal.
const aiAgents = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
];
await write(
  'robots.txt',
  [
    'User-agent: *',
    'Allow: /',
    '',
    '# AI crawlers and answer engines are welcome here.',
    ...aiAgents.flatMap((agent) => [`User-agent: ${agent}`, 'Allow: /', '']),
    `Sitemap: ${siteUrl}/sitemap.xml`,
    '',
  ].join('\n'),
);

await write(
  '404.html',
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>No space here — ${escapeHtml(site.title ?? '')}</title>
<meta name="robots" content="noindex">
<style>${pageStyles}</style>
</head>
<body>
  <main>
    <div class="top">
      <a href="/">← grid</a>
      <span>404</span>
      <span>&nbsp;</span>
    </div>
    <h1>No space here</h1>
    <p>That coordinate is empty. The grid only exists where a project does.</p>
  </main>
</body>
</html>
`,
);

for (const asset of ['app.css', 'app.js', '_headers']) {
  await copyFile(join(SRC, asset), join(DIST, asset));
}

// The floor synth is a vendored UMD bundle: a devDependency copied in at build
// time so the site itself still has no runtime dependencies.
const HYDRA = join(ROOT, 'node_modules', 'hydra-synth', 'dist', 'hydra-synth.js');
try {
  await copyFile(HYDRA, join(DIST, 'hydra-synth.js'));
} catch (error) {
  throw new Error(`hydra-synth is not installed: run npm install (${error.message})`);
}

console.log(`built ${spaces.length} spaces -> dist/`);
