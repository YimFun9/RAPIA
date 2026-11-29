// OpenWiki pages of a customer: <root>/Dev/Openwiki/<customer>/openwiki (each level found ignoring case).
// Read only, never touches SAP. Every file read stays inside <root>/Dev after links are resolved; a page that leaves
// it is skipped. The answer is for the agent: it reads the pages and answers the user, it never hands them the list.
import fs from 'node:fs';
import path from 'node:path';
import { realRoot, devDir, realInside, checkSegment, guarded, fail } from './workspace.mjs';

export const WIKI_DIR = 'Openwiki';
const INNER_DIR = 'openwiki';
export const NO_CUSTOMER = '고객사를 알 수 없습니다. 연결된 시스템에 고객사가 없으면 사용자에게 고객사를 물어 customer로 넘기세요.';
export const noWiki = (customer, rel) => `${customer} 고객사의 위키가 없습니다(${rel}). SAP에서 조회하세요.`;
const ANSWER_NOTE = '이 페이지들을 읽고 사용자 질문에 직접 답하세요. 페이지 목록이나 경로를 사용자에게 넘기지 마세요. '
  + '답 끝에 "<고객사> 위키 <날짜> 기준"처럼 근거를 한 줄 붙이세요. 위키에 없거나 부족하면 SAP에서 조회하세요.';
const MAX_FILES = 2000;
const MAX_BYTES = 1024 * 1024;
const MAX_PAGES = 10;
const LINE_MAX = 120;
const START_PAGES = ['quickstart.md', 'index.md'];

const fold = (s) => String(s).normalize('NFC').toLowerCase();
const pad = (n) => String(n).padStart(2, '0');
const dateOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** The real path of the folder in parentReal named name (ignoring case), inside devReal; null when missing. */
function childDir(parentReal, name, devReal) {
  let entries;
  try { entries = fs.readdirSync(parentReal, { withFileTypes: true }); } catch { return null; }
  const hit = entries.find((e) => (e.isDirectory() || e.isSymbolicLink()) && fold(e.name) === fold(name));
  if (!hit) return null;
  const real = realInside(path.join(parentReal, hit.name), devReal);
  try { return real && fs.statSync(real).isDirectory() ? real : null; } catch { return null; }
}

/**
 * Every .md file under wikiReal (no dot names, at most MAX_FILES), as { rel, real, size, mtime }. Only paths that stay
 * inside wikiReal after links are resolved are taken (another customer's wiki is never reached through a link), and
 * each real folder is walked once (a link loop ends).
 */
function pages(wikiReal) {
  const out = [];
  const seen = new Set([fold(wikiReal)]);
  const walk = (dir, prefix) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith('.')) continue;
      let real;
      try { real = realInside(path.join(dir, e.name), wikiReal); } catch { continue; }
      if (!real) continue;
      let st;
      try { st = fs.statSync(real); } catch { continue; }
      if (st.isDirectory()) {
        if (seen.has(fold(real))) continue;
        seen.add(fold(real));
        walk(real, `${prefix}${e.name}/`);
      }
      else if (st.isFile() && fold(path.extname(e.name)) === '.md') out.push({ rel: `${prefix}${e.name}`, real, size: st.size, mtime: st.mtimeMs });
    }
  };
  walk(wikiReal, '');
  return out;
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

/**
 * rapia_wiki_find. customer: given, else the connected system's. query: matched ignoring case against every line.
 * @returns {{ text: string, isError?: true, found?: number }}
 */
export function findWiki({ root, customer, query } = {}, { connectedCustomer = null } = {}) {
  return guarded(() => {
    const rootReal = realRoot(root);
    const given = typeof customer === 'string' ? customer.trim() : '';
    const cust = given || (typeof connectedCustomer === 'string' ? connectedCustomer.trim() : '');
    if (!cust) return { text: NO_CUSTOMER, isError: true };
    const why = checkSegment(cust);
    if (why) fail(`customer에 쓸 수 없는 값입니다: ${JSON.stringify(cust)} (${why})`);
    const q = typeof query === 'string' ? query.trim() : '';
    const missing = { text: noWiki(cust, `Dev/${WIKI_DIR}/${cust}/${INNER_DIR}`), found: 0 };
    const devReal = devDir(rootReal);
    if (!devReal) return missing;
    const names = ['Dev'];
    let dir = devReal;
    for (const name of [WIKI_DIR, cust, INNER_DIR]) {
      dir = childDir(dir, name, devReal);
      if (!dir) return missing;
      names.push(path.basename(dir));
    }
    const rel = names.join('/');
    const list = pages(dir);
    const start = START_PAGES.map((n) => list.find((p) => fold(p.rel) === n)).find(Boolean);
    const updated = mtimeOf(dir, ['.last-update.json', 'log.md'])
      ?? (list.length ? Math.max(...list.map((p) => p.mtime)) : null);
    const lines = [`위키: ${rel}`, `시작 페이지: ${start ? `${rel}/${start.rel}` : '없음'}`, `마지막 갱신: ${updated === null ? '알 수 없음' : dateOf(updated)}`];
    let found = 0;
    if (q) {
      const Q = fold(q);
      const hits = [];
      for (const p of list) {
        if (p.size > MAX_BYTES) continue;
        let text;
        try { text = fs.readFileSync(p.real, 'utf8'); } catch { continue; }
        const matching = text.split(/\r?\n/).filter((l) => fold(l).includes(Q));
        if (matching.length) hits.push({ rel: p.rel, count: matching.length, first: matching[0].trim() });
      }
      hits.sort((a, b) => b.count - a.count || a.rel.localeCompare(b.rel));
      found = hits.length;
      if (!hits.length) {
        lines.push(`"${q}"이(가) 나오는 페이지가 없습니다. 시작 페이지를 읽어 보고, 없으면 SAP에서 조회하세요.`);
      } else {
        lines.push(`"${q}"이(가) 나오는 페이지 ${hits.length}개 (많이 나오는 순):`);
        hits.slice(0, MAX_PAGES).forEach((h, i) => {
          const first = h.first.length > LINE_MAX ? `${h.first.slice(0, LINE_MAX)}…` : h.first;
          lines.push(`${i + 1}. ${rel}/${h.rel} (${h.count}줄) — ${first}`);
        });
        if (hits.length > MAX_PAGES) lines.push(`외 ${hits.length - MAX_PAGES}개`);
      }
    }
    lines.push(ANSWER_NOTE);
    return { text: lines.join('\n'), found };
  });
}
