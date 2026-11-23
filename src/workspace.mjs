// App folders under <working folder>/Dev: find, create and append history entries.
// These functions never touch SAP. Every path they read or write is checked to stay inside <root>/Dev after links
// are resolved. Existing files are only appended to; files this module creates are written through a temp file
// that is linked (or renamed) into place without replacing anything that exists.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const NO_APPS = '앱 폴더가 아직 없습니다.';
export const ROOT_INVALID = 'root는 작업 폴더의 절대 경로여야 하고, 그 폴더가 있어야 합니다.';
const DEV_LINK = 'Dev 폴더가 다른 위치를 가리키는 링크이거나 폴더가 아니라서 쓰지 않습니다.';
const OUTSIDE = 'Dev 폴더 밖을 가리키는 경로라서 거절했습니다.';
const FOLDER_FORM = 'folder는 rapia_app_find가 돌려준 경로(예: Dev/ACME-매출정산)여야 합니다.';
const UNKNOWN_SECTION = '프로그램을 알 수 없는 폴더';

export const README_HEADER_SECTIONS = ['## 목적', '## 오브젝트 구조', '## 주요 필터와 필드', '## 사용 방법'];
const HISTORY_NAMES = ['HISTORY.md', '변경이력.md', 'CHANGELOG.md'];
const NEW_HISTORY = 'HISTORY.md';
const HISTORY_HEAD = ['# 변경 이력', '', '기록 형식: `## 날짜 한 줄 제목` 아래에 무엇을, 왜, CTS, 오브젝트를 적습니다. 새 기록은 맨 아래에 추가합니다.', ''];
const README_LINES = 40;
const README_BYTES = 64 * 1024;

// A program ID shape: Z or Y, 2 to 4 letters, 3 to 5 digits, optional trailing letters, optional _ parts.
const ID_SHAPE_RE = /(?<![A-Za-z0-9_/])[ZY][A-Za-z]{2,4}\d{3,5}[A-Za-z]*(?:_[A-Za-z0-9]+)*(?![A-Za-z0-9_])/gi;
// A value taken as a program ID (create) and a query that may be matched exactly in an old README.
const PROGRAM_ID_RE = /^[A-Z0-9_/]{1,40}$/i;
const LOOKS_LIKE_ID_RE = /^[ZY/][A-Z0-9_/]{1,39}$/i;
const PACKAGE_RE = /^[A-Z0-9_/$]{1,30}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Characters Windows forbids in file names (and every control character).
const FORBIDDEN_RE = /[<>:"/\\|?*\u0000-\u001f]/;
// Device names Windows reserves, also with an extension (CON.txt) and with superscript digits (COM1 written small).
const RESERVED_RE = /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(\..*)?$/i;

class WorkspaceError extends Error {}
const fail = (text) => { throw new WorkspaceError(text); };

const isWin = process.platform === 'win32';
const fold = (s) => String(s).normalize('NFC').toLowerCase();
const samePath = (a, b) => (isWin ? fold(a) === fold(b) : a === b);

/** Why name cannot be one file or folder name, or null when it can. */
export function checkSegment(name) {
  if (typeof name !== 'string' || name.length === 0 || name.trim().length === 0) return '비어 있음';
  if (name === '.' || name === '..') return '. 이나 ..';
  if (FORBIDDEN_RE.test(name)) return '윈도우가 파일 이름에 금지한 문자';
  if (/[. ]$/.test(name)) return '끝에 점이나 공백';
  if (RESERVED_RE.test(name)) return '윈도우 예약 이름';
  if (name.length > 255) return '너무 긺';
  return null;
}

function segmentOrFail(label, value) {
  const why = checkSegment(value);
  if (why) fail(`${label}에 쓸 수 없는 값입니다: ${JSON.stringify(String(value ?? ''))} (${why})`);
  return value;
}

/** True when child is strictly inside parent (both resolved). */
function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel !== '' && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..' && !(isWin && /^[a-z]:/i.test(rel));
}

/** The real path of an existing working folder, or ROOT_INVALID. */
function realRoot(root) {
  if (typeof root !== 'string' || root === '' || !path.isAbsolute(root)) fail(ROOT_INVALID);
  if (isWin && !/^[a-z]:[\\/]/i.test(root) && !/^\\\\/.test(root)) fail(ROOT_INVALID); // rooted without a drive
  let real;
  try {
    real = fs.realpathSync.native(root);
    if (!fs.statSync(real).isDirectory()) fail(ROOT_INVALID);
  } catch (e) {
    if (e instanceof WorkspaceError) throw e;
    fail(ROOT_INVALID);
  }
  return real;
}

/**
 * The real path of <root>/Dev. Missing: null, or created when create is true. A Dev that is a link (a junction on
 * Windows) or not a folder is refused: nothing behind it would be inside <root>/Dev.
 */
function devDir(rootReal, { create = false } = {}) {
  const dev = path.join(rootReal, 'Dev');
  let st;
  try {
    st = fs.lstatSync(dev);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (!create) return null;
    fs.mkdirSync(dev);
    st = fs.lstatSync(dev);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) fail(DEV_LINK);
  const real = fs.realpathSync.native(dev);
  if (!samePath(real, dev)) fail(DEV_LINK);
  return real;
}

/** The real path of p when it exists and stays inside devReal; null when missing; OUTSIDE otherwise. */
function realInside(p, devReal) {
  let real;
  try { real = fs.realpathSync.native(p); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  if (!inside(real, devReal)) fail(OUTSIDE);
  return real;
}

/** The first match of the wanted names (in that order, ignoring case) among the regular files of dir. */
function fileNamed(dir, wanted) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const files = entries.filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => e.name);
  for (const w of wanted) {
    const hit = files.find((n) => fold(n) === fold(w));
    if (hit) return hit;
  }
  return null;
}

/** The first README_LINES lines of a file (at most README_BYTES are read). */
function firstLines(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(README_BYTES);
    const n = fs.readSync(fd, buf, 0, README_BYTES, 0);
    return buf.subarray(0, n).toString('utf8').replace(/^﻿/, '').split(/\r?\n/).slice(0, README_LINES);
  } finally {
    fs.closeSync(fd);
  }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a README says about its folder. With the header block: its customer and program IDs. Without it: the program
 * ID shapes in the lines plus the exact IDs looked for (wantedIds) that appear as a whole word.
 */
function readmeInfo(lines, wantedIds) {
  const field = (label) => {
    const re = new RegExp(`^-\\s*${escapeRe(label)}:\\s*(.*)$`);
    for (const l of lines) { const m = re.exec(l.trim()); if (m) return m[1].trim(); }
    return null;
  };
  const header = field('프로그램 ID');
  if (header !== null) {
    const ids = header.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    return { header: true, customer: field('고객사'), ids: [...new Set(ids)] };
  }
  const text = lines.join('\n');
  const ids = new Set((text.match(ID_SHAPE_RE) || []).map((x) => x.toUpperCase()));
  for (const id of wantedIds) {
    if (new RegExp(`(?<![A-Za-z0-9_/])${escapeRe(id)}(?![A-Za-z0-9_])`, 'i').test(text)) ids.add(id.toUpperCase());
  }
  return { header: false, customer: null, ids: [...ids] };
}

/**
 * Every app folder directly under devReal (folders leaving Dev, hidden ones and unusable names are skipped).
 * @returns {{ name: string, customer: string, ids: string[], history: string | null, readme: boolean, subfolders: string[] }[]}
 */
function scan(devReal, wantedIds) {
  const out = [];
  for (const e of fs.readdirSync(devReal, { withFileTypes: true })) {
    if (e.name.startsWith('.') || checkSegment(e.name)) continue;
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    let dir;
    try {
      dir = realInside(path.join(devReal, e.name), devReal);
      if (!dir || !fs.statSync(dir).isDirectory()) continue;
    } catch { continue; }
    const readmeName = fileNamed(dir, ['README.md']);
    let info = { header: false, customer: null, ids: [] };
    if (readmeName) {
      try {
        const file = realInside(path.join(dir, readmeName), devReal);
        if (file && fs.statSync(file).isFile()) info = readmeInfo(firstLines(file), wantedIds);
      } catch { /* unreadable or leaving Dev: shown without IDs */ }
    }
    let subfolders = [];
    try {
      subfolders = fs.readdirSync(dir, { withFileTypes: true }).filter((x) => x.isDirectory() && !x.name.startsWith('.')).map((x) => x.name);
    } catch { /* none shown */ }
    const dash = e.name.indexOf('-');
    out.push({
      name: e.name,
      customer: info.customer || (dash > 0 ? e.name.slice(0, dash) : ''),
      ids: info.ids,
      history: fileNamed(dir, HISTORY_NAMES),
      readme: Boolean(readmeName),
      subfolders: subfolders.sort((a, b) => a.localeCompare(b)),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const relOf = (devReal, name) => `${path.basename(devReal)}/${name}`;

function describe(devReal, list, withIds) {
  return list.map((a, i) => {
    const lines = [`${i + 1}. ${relOf(devReal, a.name)}`, `   고객사: ${a.customer || '알 수 없음'}`];
    if (withIds) lines.push(`   프로그램 ID: ${a.ids.join(', ')}`);
    lines.push(`   이력 파일: ${a.history || '없음'}`, `   README: ${a.readme ? '있음' : '없음'}`,
      `   하위 폴더: ${a.subfolders.length ? a.subfolders.join(', ') : '없음'}`);
    return lines.join('\n');
  });
}

/** Run fn and turn a WorkspaceError (or any other failure) into an error answer. */
function guarded(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof WorkspaceError) return { text: e.message, isError: true };
    return { text: `앱 폴더 작업에 실패했습니다(${(e && e.code) || '오류'}).`, isError: true };
  }
}

/**
 * rapia_app_find. query: a program ID, part of a folder name, or empty for all folders.
 * @returns {{ text: string, isError?: true, found?: number }}
 */
export function findApps({ root, query }) {
  return guarded(() => {
    const rootReal = realRoot(root);
    const q = typeof query === 'string' ? query.trim() : '';
    const devReal = devDir(rootReal);
    if (!devReal) return { text: NO_APPS, found: 0 };
    const wanted = q && LOOKS_LIKE_ID_RE.test(q) ? [q] : [];
    const all = scan(devReal, wanted);
    if (all.length === 0) return { text: NO_APPS, found: 0 };
    const match = (a) => !q || a.ids.includes(q.toUpperCase()) || fold(a.name).includes(fold(q));
    const linked = all.filter((a) => a.ids.length && match(a));
    const unknown = all.filter((a) => !a.ids.length && match(a));
    if (!linked.length && !unknown.length) return { text: `"${q}"에 맞는 앱 폴더가 없습니다.`, found: 0 };
    const parts = [];
    if (linked.length) parts.push(`앱 폴더 ${linked.length}개`, ...describe(devReal, linked, true));
    if (unknown.length) parts.push(`${UNKNOWN_SECTION} ${unknown.length}개`, ...describe(devReal, unknown, false));
    return { text: parts.join('\n'), found: linked.length + unknown.length };
  });
}

/** Write content to a new file dest without ever replacing an existing file (temp file, then link or rename). */
function createNewFile(dest, content) {
  const tmp = `${dest}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' });
  try {
    try {
      fs.linkSync(tmp, dest); // fails with EEXIST instead of replacing
    } catch (e) {
      if (e.code === 'EEXIST') throw e;
      // Hard links not supported here: rename, after one more check that nothing is there.
      if (fs.existsSync(dest)) { const x = new Error('exists'); x.code = 'EEXIST'; throw x; }
      fs.renameSync(tmp, dest);
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const oneLine = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/ {2,}/g, ' ').trim();

/**
 * rapia_app_create: Dev/<customer>-<name> with README.md (header block and empty sections) and HISTORY.md.
 * @returns {{ text: string, isError?: true, folder?: string }}
 */
export function createApp({ root, customer, name, programIds, package: pkg }) {
  return guarded(() => {
    const rootReal = realRoot(root);
    // Taken as given (not trimmed): a value with a space or dot at the end is refused, never silently changed.
    const c = typeof customer === 'string' ? customer : '';
    const n = typeof name === 'string' ? name : '';
    segmentOrFail('고객사(customer)', c);
    segmentOrFail('앱 한글명(name)', n);
    if (/^\s/.test(c) || /^\s/.test(n)) fail('고객사와 앱 한글명은 공백으로 시작할 수 없습니다.');
    const folderName = segmentOrFail('폴더 이름', `${c}-${n}`);
    if (!Array.isArray(programIds) || programIds.length === 0) fail('programIds에 프로그램 ID를 하나 이상 넣으세요.');
    const ids = [];
    for (const raw of programIds) {
      const v = typeof raw === 'string' ? raw.trim() : '';
      if (!PROGRAM_ID_RE.test(v)) fail(`프로그램 ID로 쓸 수 없는 값입니다: ${JSON.stringify(String(raw ?? ''))}`);
      if (!ids.includes(v.toUpperCase())) ids.push(v.toUpperCase());
    }
    const p = typeof pkg === 'string' ? pkg.trim() : '';
    if (pkg !== undefined && pkg !== null && typeof pkg !== 'string') fail('패키지(package)는 문자열이어야 합니다.');
    if (p && !PACKAGE_RE.test(p)) fail(`패키지로 쓸 수 없는 값입니다: ${JSON.stringify(p)}`);

    const existing = devDir(rootReal);
    if (existing) {
      const all = scan(existing, ids);
      const same = all.find((a) => fold(a.name) === fold(folderName))
        || fs.readdirSync(existing).find((x) => fold(x) === fold(folderName));
      if (same) fail(`같은 이름의 앱 폴더가 이미 있습니다: ${relOf(existing, typeof same === 'string' ? same : same.name)}`);
      for (const id of ids) {
        const owner = all.find((a) => a.ids.includes(id));
        if (owner) fail(`프로그램 ID ${id}은(는) 이미 ${relOf(existing, owner.name)} 폴더와 연결돼 있습니다. 그 폴더를 쓰세요.`);
      }
    }
    const devReal = existing || devDir(rootReal, { create: true });
    const dir = path.join(devReal, folderName);
    fs.mkdirSync(dir); // fails when something appeared meanwhile
    if (!inside(fs.realpathSync.native(dir), devReal)) fail(OUTSIDE);
    const readme = [`# ${n}`, '', `- 고객사: ${c}`, `- 프로그램 ID: ${ids.join(', ')}`, p ? `- 패키지: ${p.toUpperCase()}` : '- 패키지:',
      `- 이력 파일: ${NEW_HISTORY}`, '', ...README_HEADER_SECTIONS.flatMap((s) => [s, ''])].join('\n');
    try {
      createNewFile(path.join(dir, 'README.md'), readme);
      createNewFile(path.join(dir, NEW_HISTORY), HISTORY_HEAD.join('\n'));
    } catch (e) {
      // Only an empty folder this call made is taken away again.
      try { fs.rmdirSync(dir); } catch { /* files are there: left as they are */ }
      throw e;
    }
    const rel = relOf(devReal, folderName);
    return { text: `앱 폴더를 만들었습니다: ${rel}\n만든 파일: README.md, ${NEW_HISTORY}`, folder: rel };
  });
}

const pad = (x) => String(x).padStart(2, '0');

function validDate(s) {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** The app folder name of a folder argument of the form Dev/<name> (either slash), or FOLDER_FORM. */
function folderNameOf(folder) {
  if (typeof folder !== 'string') fail(FOLDER_FORM);
  const parts = folder.trim().split(/[\\/]/);
  if (parts.length !== 2 || fold(parts[0]) !== 'dev') fail(FOLDER_FORM);
  return segmentOrFail('folder', parts[1]);
}

/** The line ending a file uses (CRLF when its first 4 KB hold one) and whether it ends with a line break. */
function fileShape(file) {
  const size = fs.statSync(file).size;
  if (size === 0) return { eol: '\n', empty: true, endsWithBreak: true };
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(size, 4096));
    fs.readSync(fd, head, 0, head.length, 0);
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return { eol: head.includes('\r\n') ? '\r\n' : '\n', empty: false, endsWithBreak: last[0] === 0x0a };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * rapia_app_history: one entry appended to the folder's history file (HISTORY.md created only when it has none).
 * @param {{ now?: () => Date }} [opts]
 * @returns {{ text: string, isError?: true, folder?: string, file?: string }}
 */
export function appendHistory(args, { now = () => new Date() } = {}) {
  return guarded(() => {
    const { root, folder, date, title, what, why, transport, objects } = args || {};
    const rootReal = realRoot(root);
    const name = folderNameOf(folder);
    const t = oneLine(title);
    const w = oneLine(what);
    const y = oneLine(why);
    if (!t) fail('title(한 줄 제목)이 비어 있습니다.');
    if (!w) fail('what(무엇을)이 비어 있습니다.');
    if (!y) fail('why(왜)가 비어 있습니다.');
    let day;
    if (date === undefined || date === null || date === '') {
      const d = now();
      day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } else if (typeof date === 'string' && validDate(date.trim())) {
      day = date.trim();
    } else {
      fail('date는 YYYY-MM-DD 형식의 날짜여야 합니다.');
    }
    const cts = oneLine(transport) || '없음';
    const objList = (Array.isArray(objects) ? objects : objects === undefined || objects === null ? [] : [objects])
      .map(oneLine).filter(Boolean);

    const devReal = devDir(rootReal);
    const rel = devReal ? relOf(devReal, name) : `Dev/${name}`;
    const dir = devReal ? realInside(path.join(devReal, name), devReal) : null;
    if (!dir || !fs.statSync(dir).isDirectory()) fail(`앱 폴더가 없습니다: ${rel}`);
    if (!samePath(path.dirname(dir), devReal)) fail(OUTSIDE);
    const body = [`## ${day} ${t}`, '', `- 무엇을: ${w}`, `- 왜: ${y}`, `- CTS: ${cts}`, `- 오브젝트: ${objList.length ? objList.join(', ') : '없음'}`];

    const existingName = fileNamed(dir, HISTORY_NAMES);
    if (!existingName) {
      createNewFile(path.join(dir, NEW_HISTORY), [...HISTORY_HEAD, ...body, ''].join('\n'));
      return { text: `${rel}/${NEW_HISTORY}에 기록을 추가했습니다: ${day} ${t}\n(이력 파일이 없어 ${NEW_HISTORY}를 새로 만들었습니다.)`, folder: rel, file: NEW_HISTORY };
    }
    const file = realInside(path.join(dir, existingName), devReal);
    if (!file || !fs.statSync(file).isFile()) fail(OUTSIDE);
    const { eol, empty, endsWithBreak } = fileShape(file);
    const lead = empty ? '' : endsWithBreak ? eol : eol + eol;
    const fd = fs.openSync(file, 'a'); // append only: existing bytes are never touched
    try {
      fs.writeSync(fd, lead + body.join(eol) + eol, null, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    return { text: `${rel}/${existingName}에 기록을 추가했습니다: ${day} ${t}`, folder: rel, file: existingName };
  });
}
