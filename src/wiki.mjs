// OpenWiki pages of a customer: <root>/Dev/Openwiki/<customer>/openwiki (each level found ignoring case).
// Read only, never touches SAP. The wiki folder must really be inside <root>/Dev (a link out of it is refused), and
// every page read stays inside the wiki folder after links are resolved (a page or folder that leaves it is skipped).
// The answer is for the agent: it reads the pages and answers the user, it never hands them the list.
import fs from 'node:fs';
import path from 'node:path';
import { t, tl } from './i18n/index.mjs';
import { realRoot, devDir, realInside, checkSegment, guarded, fail, fold, samePath, WorkspaceError } from './workspace.mjs';

export const WIKI_DIR = 'Openwiki';
const INNER_DIR = 'openwiki';
// NO_CUSTOMER is the Korean text (kept for tests); the code itself shows the current language.
export const NO_CUSTOMER = tl('ko', 'wiki.noCustomer');
export const noWiki = (customer, rel) => t('wiki.noWiki', customer, rel);

// entries: files and folders looked at in the walk; pageBytes: the largest page searched; totalBytes: all pages searched.
const LIMITS = { entries: 2000, pageBytes: 1024 * 1024, totalBytes: 64 * 1024 * 1024 };
const MAX_PAGES = 10;
const MAX_LISTED = 5;
const MAX_CUSTOMERS = 30;
const LINE_MAX = 120;
const START_PAGES = ['quickstart.md', 'index.md'];

const pad = (n) => String(n).padStart(2, '0');
const dateOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const optionalString = (value, label) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(t('wiki.mustBeString', label));
  return value.trim();
};

/** The visible entries of dir (no dot names) that may be folders (folders and links), or [] when it cannot be read. */
function folderEntries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isSymbolicLink()));
  } catch { return []; }
}

/** The names of the entries of dir that are folders once links are followed (a broken link or a link to a file is not). */
function folderNames(dir) {
  return folderEntries(dir).filter((e) => { try { return fs.statSync(path.join(dir, e.name)).isDirectory(); } catch { return false; } })
    .map((e) => e.name).sort((a, b) => a.localeCompare(b));
}

/**
 * The folder in parentReal named name (ignoring case): { real, name }, { broken: true, name } when the entry is a broken
 * link or not a folder, or null when there is none. The folder must really be in parentReal: a link out of devReal is
 * refused with linkedOut, a link to any other place (another customer's folder, a repository elsewhere in Dev) with
 * linkedElsewhere, so the wiki read is always the one at its own path.
 */
function childDir(parentReal, name, devReal, relParent) {
  const hit = folderEntries(parentReal).find((e) => fold(e.name) === fold(name));
  if (!hit) return null;
  const rel = `${relParent}/${hit.name}`;
  let real;
  try {
    real = realInside(path.join(parentReal, hit.name), devReal);
  } catch (e) {
    if (e instanceof WorkspaceError && e.code === 'OUTSIDE') fail(t('wiki.linkedOut', rel));
    throw e;
  }
  let isDir = false;
  try { isDir = Boolean(real) && fs.statSync(real).isDirectory(); } catch { isDir = false; }
  if (!isDir) return { broken: true, name: hit.name };
  if (!samePath(real, path.join(parentReal, hit.name))) fail(t('wiki.linkedElsewhere', rel));
  return { real, name: hit.name };
}

/** The first start page (quickstart.md, else index.md, ignoring case) directly in wikiReal, or null. */
function startPage(wikiReal) {
  let files;
  try { files = fs.readdirSync(wikiReal, { withFileTypes: true }).filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => e.name); } catch { return null; }
  for (const want of START_PAGES) {
    const hit = files.find((n) => fold(n) === want);
    if (!hit) continue;
    try {
      const real = realInside(path.join(wikiReal, hit), wikiReal);
      if (real && fs.statSync(real).isFile()) return hit;
    } catch { /* next */ }
  }
  return null;
}

/**
 * Every .md file under wikiReal (no dot names), as { rel, real, size, mtime }, and whether the entry limit cut the
 * walk. Only paths that stay inside wikiReal after links are resolved are taken (another customer's wiki is never
 * reached through a link), and each real folder is walked once (a link loop ends).
 */
function pages(wikiReal, maxEntries) {
  const out = [];
  const seen = new Set([fold(wikiReal)]);
  let looked = 0;
  let cut = false;
  const walk = (dir, prefix) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (cut) return;
      if (e.name.startsWith('.')) continue;
      if (looked >= maxEntries) { cut = true; return; }
      looked++;
      let real;
      try { real = realInside(path.join(dir, e.name), wikiReal); } catch { continue; }
      if (!real) continue;
      let st;
      try { st = fs.statSync(real); } catch { continue; }
      if (st.isDirectory()) {
        if (seen.has(fold(real))) continue;
        seen.add(fold(real));
        walk(real, `${prefix}${e.name}/`);
      } else if (st.isFile() && fold(path.extname(e.name)) === '.md') {
        out.push({ rel: `${prefix}${e.name}`, real, size: st.size, mtime: st.mtimeMs });
      }
    }
  };
  walk(wikiReal, '');
  return { list: out, cut };
}

/** The modification date of the first existing file among names directly in dir, or null. */
function mtimeOf(dir, names) {
  for (const n of names) {
    try {
      const real = realInside(path.join(dir, n), dir);
      if (real) return fs.statSync(real).mtimeMs;
    } catch { /* next */ }
  }
  return null;
}

const listed = (items) => (items.length > MAX_LISTED ? `${items.slice(0, MAX_LISTED).join(', ')} ${t('wiki.moreItems', items.length - MAX_LISTED)}` : items.join(', '));

/**
 * rapia_wiki_find. customer: given, else the connected system's. query: matched ignoring case against every line.
 * limits (tests): { entries, pageBytes, totalBytes } replacing the defaults.
 * @returns {{ text: string, isError?: true, found?: number }}
 */
export function findWiki({ root, customer, query } = {}, { connectedCustomer = null, limits = {} } = {}) {
  return guarded(() => {
    const lim = { ...LIMITS, ...limits };
    const rootReal = realRoot(root);
    const given = optionalString(customer, 'customer');
    const q = optionalString(query, 'query');
    const cust = given || (typeof connectedCustomer === 'string' ? connectedCustomer.trim() : '');
    if (!cust) return { text: t('wiki.noCustomer'), isError: true };
    const why = checkSegment(cust);
    if (why) fail(t('wiki.badCustomer', JSON.stringify(cust), why));
    const missing = (extra) => ({ text: [noWiki(cust, `Dev/${WIKI_DIR}/${cust}/${INNER_DIR}`), ...(extra ? [extra] : [])].join('\n'), found: 0 });
    const devReal = devDir(rootReal);
    if (!devReal) return missing();
    const top = childDir(devReal, WIKI_DIR, devReal, 'Dev');
    if (!top || top.broken) return missing();
    const topRel = `Dev/${top.name}`;
    const custDir = childDir(top.real, cust, devReal, topRel);
    if (custDir && custDir.broken) return missing(t('wiki.brokenCustomer', `${topRel}/${custDir.name}`));
    if (!custDir) {
      const others = folderNames(top.real);
      if (!others.length) return missing();
      const shown = others.length > MAX_CUSTOMERS ? `${others.slice(0, MAX_CUSTOMERS).join(', ')} ${t('wiki.moreItems', others.length - MAX_CUSTOMERS)}` : others.join(', ');
      return missing(t('wiki.existingCustomers', shown));
    }
    const custRel = `${topRel}/${custDir.name}`;
    const wiki = childDir(custDir.real, INNER_DIR, devReal, custRel);
    if (!wiki || wiki.broken) return missing(t('wiki.noDocs'));
    const rel = `${custRel}/${wiki.name}`;
    const dir = wiki.real;

    const { list, cut } = pages(dir, lim.entries);
    const start = startPage(dir);
    const updated = mtimeOf(dir, ['.last-update.json', 'log.md'])
      ?? (list.length ? Math.max(...list.map((p) => p.mtime)) : null);
    const lines = [t('wiki.wikiLine', rel), t('wiki.startLine', start ? `${rel}/${start}` : t('wiki.none')), t('wiki.updatedLine', updated === null ? t('wiki.unknown') : dateOf(updated))];
    const notes = [];
    if (cut) notes.push(t('wiki.noteCut', lim.entries));
    let found = 0;
    if (q) {
      const Q = fold(q);
      const hits = [];
      const big = [];
      let read = 0;
      let overBudget = 0;
      for (const p of list) {
        if (p.size > lim.pageBytes) { big.push(`${rel}/${p.rel}`); continue; }
        if (read + p.size > lim.totalBytes) { overBudget++; continue; }
        let text;
        try { text = fs.readFileSync(p.real, 'utf8'); } catch { continue; }
        read += p.size;
        const matching = text.split(/\r?\n/).filter((l) => fold(l).includes(Q));
        if (matching.length) hits.push({ rel: p.rel, count: matching.length, first: matching[0].trim() });
      }
      hits.sort((a, b) => b.count - a.count || a.rel.localeCompare(b.rel));
      found = hits.length;
      if (big.length) notes.push(t('wiki.noteBig', big.length, listed(big)));
      if (overBudget) notes.push(t('wiki.noteOverBudget', overBudget));
      if (!hits.length) {
        lines.push(t('wiki.noHit', q), ...notes);
      } else {
        lines.push(t('wiki.hitsHead', q, hits.length));
        hits.slice(0, MAX_PAGES).forEach((h, i) => {
          const first = h.first.length > LINE_MAX ? `${h.first.slice(0, LINE_MAX)}…` : h.first;
          lines.push(t('wiki.hitLine', i + 1, `${rel}/${h.rel}`, h.count, first));
        });
        if (hits.length > MAX_PAGES) lines.push(t('wiki.moreItems', hits.length - MAX_PAGES));
        lines.push(...notes, t('wiki.answerNote'));
      }
    } else {
      lines.push(...notes, t(start ? 'wiki.startNote' : 'wiki.noStartNote'));
    }
    return { text: lines.join('\n'), found };
  }, t('wiki.failedWhat'));
}
