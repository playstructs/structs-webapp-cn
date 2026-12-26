// Renders structs-webapp's pages to static HTML, with the Chinese overlay
// applied: the game (templates/game/index.html.twig on templates/base.html.twig)
// and the public Sector Blitz leaderboard (templates/sector_blitz/index.html.twig).
//
// Only what those templates use is understood: blocks, comments, path() to
// the two pages, the leaderboard's sector, asset() and the link preview tags
// (templates/_page_meta.html.twig). robots.txt and sitemap.xml are rendered
// from templates/crawler/.
// Anything else Twig-shaped stops the build, so a template change upstream is
// noticed rather than shipped half-rendered.
const fs = require('node:fs');
const path = require('node:path');
const {UPSTREAM_SRC, translate} = require('./translate.cjs');

const BASE = 'templates/base.html.twig';
const GAME = 'templates/game/index.html.twig';
const LEADERBOARD = 'templates/sector_blitz/index.html.twig';
const LEADERBOARD_CONTROLLER = 'src/Controller/SectorBlitzController.php';
const META = 'templates/_page_meta.html.twig';
const ROBOTS = 'templates/crawler/robots.txt.twig';
const SITEMAP = 'templates/crawler/sitemap.xml.twig';
const BLOCK = /{%\s*block\s+(\w+)\s*%}([\s\S]*?){%\s*endblock\s*%}/g;

// Symfony's routes, as this site serves them.
const PATHS = {app_game: '/', app_sector_blitz: '/sector-blitz', app_sitemap: '/sitemap.xml'};

// webapp takes the host of its absolute URLs (link previews, robots.txt, the
// sitemap) from each request. A static site has one: the site's own.
// The site's host, as its guild publishes it on chain.
const HOST = 'huabing.structs.zone';
const ORIGIN = new URL(`https://${HOST}`).origin;

// A Google Tag Manager snippet goes here once this site has its own container
// (structs-kor and structs-webapp-bra each have theirs).
const TRACKING = '';

function read(rel, stale) {
  const result = translate(rel, fs.readFileSync(path.join(UPSTREAM_SRC, rel), 'utf8'));
  result.stale.forEach(text => stale.push(`${rel} no longer contains ${JSON.stringify(text)}`));
  return result.code.replace(/{#[\s\S]*?#}/g, '');
}

/**
 * @param {string} indexBundle the built entry, relative to the site root
 * @return {{html: string, stale: string[], dependencies: string[]}}
 */
function renderPage(indexBundle) {
  const stale = [];
  const child = read(GAME, stale);
  const blocks = {};
  for (const [, name, body] of child.matchAll(BLOCK)) {
    blocks[name] = body;
  }

  const html = finish(read(BASE, stale)
    .replace(BLOCK, (match, name, fallback) => blocks[name] ?? fallback)
    .replace(/{{\s*asset\('js\/index\.js',\s*'webpack'\)\s*}}/g, '/' + indexBundle), PATHS.app_game, stale);

  const dependencies = [BASE, GAME, META].map(rel => path.join(UPSTREAM_SRC, rel));
  return {html, stale, dependencies};
}

/**
 * @return {boolean} whether this structs-webapp has the public leaderboard
 */
function hasLeaderboard() {
  return fs.existsSync(path.join(UPSTREAM_SRC, LEADERBOARD));
}

/**
 * @param {string} name SECTOR or CONTEST_ID
 * @return {string} what the leaderboard's routes accept there, a regular expression
 */
function routeRequirement(name) {
  const controller = fs.readFileSync(path.join(UPSTREAM_SRC, LEADERBOARD_CONTROLLER), 'utf8');
  const requirement = controller.match(new RegExp(`\\b${name}\\s*=\\s*'([^']+)'`));
  if (!requirement) {
    throw new Error(`zh: page: no ${name} requirement in ${LEADERBOARD_CONTROLLER}`);
  }
  return requirement[1];
}

/**
 * @return {string[]} the sectors with a page of their own, from the route's requirement
 */
function leaderboardSectors() {
  const sectors = routeRequirement('SECTOR');
  if (!/^\d+(\|\d+)*$/.test(sectors)) {
    throw new Error(`zh: page: the sector requirement is not a list: ${sectors}`);
  }
  return sectors.split('|');
}

/**
 * The public Sector Blitz leaderboard, for every sector or one.
 *
 * @param {string} bundle the built entry, relative to the site root
 * @param {string|null} sector
 * @param {string|null} address the page's path on the site; null when it is served at many
 * @return {{html: string, stale: string[], dependencies: string[]}}
 */
function renderLeaderboardPage(bundle, sector = null, address = `${PATHS.app_sector_blitz}/${sector ? `${sector}/` : ''}`) {
  const stale = [];
  const html = finish(read(LEADERBOARD, stale)
    .replace(/{{\s*path\('(\w+)'\)\s*}}/g, (match, name) => {
      if (!(name in PATHS)) throw new Error(`zh: page: no path for route ${name}`);
      return PATHS[name];
    })
    .replace(/{{\s*sector\s*\?\?\s*''\s*}}/g, sector ?? '')
    // These pages are the latest contest's; one contest's is renderContestPage.
    .replace(/{{\s*contest\s*\?\?\s*''\s*}}/g, '')
    .replace(/{{\s*contest\s*\?\s*path\('app_sector_blitz_contest',\s*{contest:\s*contest}\)\s*:\s*path\('app_sector_blitz'\)\s*}}/g, PATHS.app_sector_blitz)
    .replace(/{{\s*asset\('js\/sectorBlitz\.js',\s*'webpack'\)\s*}}/g, '/' + bundle), address, stale);

  const dependencies = [LEADERBOARD, LEADERBOARD_CONTROLLER, META].map(rel => path.join(UPSTREAM_SRC, rel));
  return {html, stale, dependencies};
}

/**
 * One contest's leaderboard: /sector-blitz/contest/{contest} and
 * /sector-blitz/contest/{contest}/{sector}. That is a page per contest,
 * which a static site can't build ahead of time, so this page is the site's
 * 404.html: what a static host (GitHub Pages) answers with at any address it
 * has no file for. It reads the contest and the sector from its address, as
 * webapp's routes do, and only then starts the leaderboard. At any other
 * address it goes to the game.
 *
 * @param {string} bundle the built entry, relative to the site root
 * @return {{html: string, stale: string[], dependencies: string[]}}
 */
function renderContestPage(bundle) {
  // Served at any contest's address, so it names none as its own.
  const page = renderLeaderboardPage(bundle, null, null);
  const script = `<script src="/${bundle}"></script>`;
  if (!page.html.includes(script)) {
    throw new Error(`zh: page: the leaderboard no longer loads ${script}`);
  }
  const start = `<script>
            (function () {
              var match = window.location.pathname.match(/^\\/sector-blitz\\/contest\\/(${routeRequirement('CONTEST_ID')})(?:\\/(${routeRequirement('SECTOR')}))?\\/?$/);
              if (!match) {
                window.location.replace('${PATHS.app_game}');
                return;
              }
              var root = document.getElementById('public-leaderboard');
              root.dataset.contest = match[1];
              root.dataset.sector = match[2] || '';
              root.dataset.homeUrl = '${PATHS.app_sector_blitz}/contest/' + match[1];
              var script = document.createElement('script');
              script.src = '/${bundle}';
              document.body.appendChild(script);
            })();
        </script>`;
  return {...page, html: page.html.replace(script, () => start)};
}

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The search and link preview tags (templates/_page_meta.html.twig), as the
 * page includes them with its title and description. Without a host, or for
 * a page served at many addresses, the tags that name the page's own address
 * are left out.
 *
 * @param {string} title
 * @param {string} description
 * @param {string|null} address the page's path on the site
 * @param {string[]} stale
 * @return {string}
 */
function pageMeta(title, description, address, stale) {
  const here = ORIGIN && address !== null ? ORIGIN + address : null;
  return read(META, stale)
    .replace(/{%\s*set origin = 'https:\/\/' ~ app\.request\.httpHost\s*%}\n?/, '')
    .split('\n')
    .filter(line => !/{{\s*origin\b/.test(line) || (/app\.request/.test(line) ? here !== null : ORIGIN !== ''))
    .join('\n')
    .replace(/{{\s*origin ~ app\.request\.(pathInfo|requestUri)\s*}}/g, () => escapeHtml(here))
    .replace(/{{\s*origin\s*}}/g, ORIGIN)
    .replace(/{{\s*title\s*}}/g, () => escapeHtml(title))
    .replace(/{{\s*description\s*}}/g, () => escapeHtml(description))
    .trim();
}

/**
 * Renders what both pages share, adds tracking and the Chinese stylesheet, and
 * checks that no Twig is left.
 *
 * @param {string} html
 * @param {string|null} address the page's path on the site
 * @param {string[]} stale
 * @return {string}
 */
function finish(html, address, stale) {
  html = html
    .replace(/{{\s*include\('_page_meta\.html\.twig',\s*{\s*title:\s*'([^']*)',\s*description:\s*'([^']*)',?\s*},\s*with_context\s*=\s*false\)\s*}}/g,
      (match, title, description) => pageMeta(title, description, address, stale))
    // Symfony's asset() adds a version to the address; a static site serves the file as it is.
    .replace(/{{\s*asset\('(css\/[\w\/.-]+)'\)\s*}}/g, '/$1')
    .replace('<title>', TRACKING + '<title>')
    .replace('</head>', '    <link rel="stylesheet" href="/zh/zh.css">\n    </head>');

  const leftover = html.match(/{[{%][\s\S]*?[}%]}/);
  if (leftover) {
    throw new Error(`zh: page: unrendered Twig ${JSON.stringify(leftover[0])}`);
  }
  return html;
}

/**
 * robots.txt and sitemap.xml (templates/crawler/), which name the site by its
 * full address: none without a host.
 *
 * @return {{files: Object<string, string>, stale: string[], dependencies: string[]}} text by output path
 */
function renderCrawlerFiles() {
  const stale = [];
  const files = {};
  if (ORIGIN) {
    const rendered = (rel, text) => {
      const leftover = text.match(/{[{%][\s\S]*?[}%]}/);
      if (leftover) {
        throw new Error(`zh: page: unrendered Twig ${JSON.stringify(leftover[0])} in ${rel}`);
      }
      return text.trim() + '\n';
    };
    const path_ = name => {
      if (!(name in PATHS)) throw new Error(`zh: page: no path for route ${name}`);
      return PATHS[name];
    };
    files['robots.txt'] = rendered(ROBOTS, read(ROBOTS, stale)
      .replace(/https:\/\/{{\s*app\.request\.httpHost\s*}}{{\s*path\('(\w+)'\)\s*}}/g, (match, name) => ORIGIN + path_(name)));
    files['sitemap.xml'] = rendered(SITEMAP, read(SITEMAP, stale)
      .replace(/{%\s*set origin = 'https:\/\/' ~ app\.request\.httpHost\s*%}\n?/, '')
      // webapp lists the leaderboard while its feature flag is on; this site, while it has the page.
      .replace(/{%\s*if constant\('App\\\\Constant\\\\FeatureFlags::SECTOR_BLITZ'\)\s*%}\n?([\s\S]*?){%\s*endif\s*%}\n?/g,
        (match, body) => hasLeaderboard() ? body : '')
      // The leaderboard is a folder here, so its address ends in a slash.
      .replace(/{{\s*origin ~ path\('(\w+)'\)\s*}}/g, (match, name) => ORIGIN + path_(name) + (name === 'app_sector_blitz' ? '/' : '')));
  }
  const dependencies = [ROBOTS, SITEMAP].map(rel => path.join(UPSTREAM_SRC, rel));
  return {files, stale, dependencies};
}

module.exports = {renderPage, hasLeaderboard, leaderboardSectors, renderLeaderboardPage, renderContestPage, renderCrawlerFiles};
