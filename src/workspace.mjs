// App folders under <working folder>/Dev: find, create and append history entries.
// These functions never touch SAP. Every path they read or write is checked to stay inside <root>/Dev after links
// are resolved. Existing files are only appended to (and only when they are UTF-8 and not hard-linked elsewhere);
// files this module creates are made with an exclusive create, so nothing that exists is ever replaced.
import fs from 'node:fs';
import path from 'node:path';
import { t, tl, lang } from './i18n/index.mjs';
import { README_LABELS, README_SECTIONS, HISTORY, historyLangOf } from './i18n/formats.mjs';

// The exported messages below are the Korean texts (kept for tests); the code itself shows t() of the current language.
export const NO_APPS = tl('ko', 'workspace.noApps');
export const ROOT_INVALID = tl('ko', 'workspace.rootInvalid');
export const UNC_ROOT = tl('ko', 'workspace.uncRoot');
export const OUTSIDE = tl('ko', 'workspace.outside');
export const OPENWIKI_NOT_APP = tl('ko', 'workspace.openwikiNotApp');
const UNKNOWN_NAMES_MAX = 30;

export const README_HEADER_SECTIONS = README_SECTIONS.ko;
const HISTORY_NAMES = ['HISTORY.md', '변경이력.md', 'CHANGELOG.md'];
const NEW_HISTORY = 'HISTORY.md';
const historyHead = (l) => [HISTORY[l].title, '', HISTORY[l].guide, ''];
const README_LINES = 40;
const README_BYTES = 64 * 1024;

// A program ID shape: Z or Y, 2 to 4 letters, 3 to 5 digits, optional trailing letters, optional _ parts.
const ID_SHAPE_RE = /(?<![A-Za-z0-9_/])[ZY][A-Za-z]{2,4}\d{3,5}[A-Za-z]*(?:_[A-Za-z0-9]+)*(?![A-Za-z0-9_])/gi;
// A value taken as a program ID (create) and a query that may be matched exactly in an old README.
const PROGRAM_ID_RE = /^[A-Z0-9_/]{1,40}$/i;
const LOOKS_LIKE_ID_RE = /^[ZY/][A-Z0-9_/]{1,39}$/i;
const PACKAGE_RE = /^[A-Z0-9_/$]{1,30}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Characters Windows forbids in file names, every control character (Cc) and every format character (Cf: zero-width
// characters, bidi marks), which would make a name look like another one.
const FORBIDDEN_RE = /[<>:"/\\|?*\p{Cc}\p{Cf}]/u;
// Device names Windows reserves, also with an extension (CON.txt) and with superscript digits (COM1 written small).
const RESERVED_RE = /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(\..*)?$/i;

// code: a stable name of the refusal (OUTSIDE), for callers that must tell it apart whatever the language.
export class WorkspaceError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
export const fail = (text, code) => { throw new WorkspaceError(text, code); };

export const isWin = process.platform === 'win32';
export const fold = (s) => String(s).normalize('NFC').toLowerCase();
export const samePath = (a, b) => (isWin ? fold(a) === fold(b) : a === b);

/** Why name cannot be one file or folder name, or null when it can. */
export function checkSegment(name) {
  if (typeof name !== 'string' || name.length === 0 || name.trim().length === 0) return t('workspace.segEmpty');
  if (name === '.' || name === '..') return t('workspace.segDots');
  if (FORBIDDEN_RE.test(name)) return t('workspace.segForbidden');
  if (/[. ]$/.test(name)) return t('workspace.segTrailing');
  if (RESERVED_RE.test(name)) return t('workspace.segReserved');
  if (name.length > 255) return t('workspace.segTooLong');
  return null;
}

function segmentOrFail(label, value) {
  const why = checkSegment(value);
  if (why) fail(t('workspace.badValue', label, JSON.stringify(String(value ?? '')), why));
  return value;
}

/** True when child is strictly inside parent (both resolved). */
function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel !== '' && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..' && !(isWin && /^[a-z]:/i.test(rel));
}

/** The real path of an existing working folder, or ROOT_INVALID. */
export function realRoot(root) {
  // A network share is refused before any file call, so no connection to another host is ever opened.
  if (typeof root === 'string' && /^[\\/]{2}/.test(root)) fail(t('workspace.uncRoot'));
  if (typeof root !== 'string' || root === '' || !path.isAbsolute(root)) fail(t('workspace.rootInvalid'));
  if (isWin && !/^[a-z]:[\\/]/i.test(root)) fail(t('workspace.rootInvalid')); // rooted without a drive
  let real;
  try {
    real = fs.realpathSync.native(root);
    if (/^[\\/]{2}/.test(real)) fail(t('workspace.uncRoot')); // a drive letter mapped to a share
    if (!fs.statSync(real).isDirectory()) fail(t('workspace.rootInvalid'));
  } catch (e) {
    if (e instanceof WorkspaceError) throw e;
    fail(t('workspace.rootInvalid'));
  }
  return real;
}

/**
 * The real path of <root>/Dev. Missing: null, or created when create is true. A Dev that is a link (a junction on
 * Windows) or not a folder is refused: nothing behind it would be inside <root>/Dev.
 */
export function devDir(rootReal, { create = false } = {}) {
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
  if (st.isSymbolicLink() || !st.isDirectory()) fail(t('workspace.devLink'));
  const real = fs.realpathSync.native(dev);
  if (!samePath(real, dev)) fail(t('workspace.devLink'));
  return real;
}

/** The real path of p when it exists and stays inside devReal; null when missing; OUTSIDE otherwise. */
export function realInside(p, devReal) {
  let real;
  try { real = fs.realpathSync.native(p); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  if (!inside(real, devReal)) fail(t('workspace.outside'), 'OUTSIDE');
  return real;
}

/** The first match of the wanted names (in that order, ignoring case) among the regular files of dir. */
export function fileNamed(dir, wanted) {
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
export function firstLines(file) {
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
 * What a README says about its folder.
 * linked: the IDs of the header line `- 프로그램 ID: ...` or `- Program ID: ...` (the only thing that links a folder to a
 * program). customer: the header line `- 고객사: ...` or `- Customer: ...`, or null.
 * shapes: the ID-shaped words of every other line; mentions: shapes plus the exact IDs looked for (wantedIds) that
 * appear there as a whole word, without the linked IDs. A mention makes the folder a candidate, never a link.
 */
export function readmeInfo(lines, wantedIds) {
  const fieldAt = (labels) => {
    const re = new RegExp(`^-\\s*(?:${labels.map(escapeRe).join('|')}):\\s*(.*)$`);
    for (let i = 0; i < lines.length; i++) { const m = re.exec(lines[i].trim()); if (m) return { i, value: m[1].trim() }; }
    return null;
  };
  const idLine = fieldAt(README_LABELS.programIds);
  const cust = fieldAt(README_LABELS.customer);
  const linked = idLine ? [...new Set(idLine.value.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean))] : [];
  const text = lines.filter((_, i) => !idLine || i !== idLine.i).join('\n');
  const shapes = new Set((text.match(ID_SHAPE_RE) || []).map((x) => x.toUpperCase()));
  const mentions = new Set(shapes);
  for (const id of wantedIds) {
    if (new RegExp(`(?<![A-Za-z0-9_/])${escapeRe(id)}(?![A-Za-z0-9_])`, 'i').test(text)) mentions.add(id.toUpperCase());
  }
  for (const id of linked) { shapes.delete(id); mentions.delete(id); }
  return { customer: cust ? cust.value : null, linked, shapes: [...shapes], mentions: [...mentions] };
}

/**
 * Every app folder directly under devReal (folders leaving Dev, hidden ones and unusable names are skipped).
 * customer: the header's, else the folder name before the first dash; headerCustomer: the header's or null.
 * unknown: no linked ID and no ID-shaped word, so the program cannot be told.
 * @returns {{ name: string, customer: string, headerCustomer: string | null, linked: string[], mentions: string[],
 *   unknown: boolean, history: string | null, readme: boolean, subfolders: string[] }[]}
 */
function scan(devReal, wantedIds) {
  const out = [];
  for (const e of fs.readdirSync(devReal, { withFileTypes: true })) {
    // Dev/Openwiki holds the customers' OpenWiki repositories (src/wiki.mjs), never an app folder.
    if (e.name.startsWith('.') || checkSegment(e.name) || fold(e.name) === 'openwiki') continue;
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    let dir;
    try {
      dir = realInside(path.join(devReal, e.name), devReal);
      if (!dir || !fs.statSync(dir).isDirectory()) continue;
    } catch { continue; }
    const readmeName = fileNamed(dir, ['README.md']);
    let info = { customer: null, linked: [], shapes: [], mentions: [] };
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
      headerCustomer: info.customer,
      linked: info.linked,
      mentions: info.mentions,
      unknown: info.linked.length === 0 && info.shapes.length === 0,
      history: fileNamed(dir, HISTORY_NAMES),
      readme: Boolean(readmeName),
      subfolders: subfolders.sort((a, b) => a.localeCompare(b)),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const relOf = (devReal, name) => `${path.basename(devReal)}/${name}`;

/** One numbered block per folder; the linked IDs and the mentioned IDs each only when there are some. */
function describe(devReal, list, { mentions = false, dataFiles = false } = {}) {
  return list.map((a, i) => {
    const none = t('workspace.none');
    const lines = [`${i + 1}. ${relOf(devReal, a.name)}`, t('workspace.descCustomer', a.customer || t('workspace.unknown'))];
    if (a.linked.length) lines.push(t('workspace.descIds', a.linked.join(', ')));
    if (mentions && a.mentions.length) lines.push(t('workspace.descMentions', a.mentions.join(', ')));
    lines.push(t('workspace.descHistory', a.history || none), t('workspace.descReadme', a.readme ? t('workspace.yes') : none),
      t('workspace.descSubfolders', a.subfolders.length ? a.subfolders.join(', ') : none));
    if (dataFiles) {
      const odd = unnamedDataFiles(devReal, a.name);
      if (odd.length) {
        lines.push(`   ${t('workspace.dataOddHead')}`, ...odd.slice(0, DATA_ODD_MAX).map((n) => `   - ${n}`));
        if (odd.length > DATA_ODD_MAX) lines.push(`   ${t('workspace.moreItems', odd.length - DATA_ODD_MAX)}`);
      }
    }
    return lines.join('\n');
  });
}

// Verification data files: the extensions rapia_app_file takes and the name they get.
export const DATA_EXTS = ['.xlsx', '.xls', '.xlsm', '.csv', '.tsv'];
export const DATA_NAME_RE = /^\[[^\]]+\]-(DEV|QA|PRD)-.+-\d{4}-\d{2}-\d{2}( \(\d+\))?\.[A-Za-z0-9]+$/;
const DATA_ODD_MAX = 20;
export const isDataExt = (name) => DATA_EXTS.includes(path.extname(name).toLowerCase());

/** The data subfolder name of an app folder (any case), or null. */
export function dataFolderName(dir) {
  try {
    const hit = fs.readdirSync(dir, { withFileTypes: true }).find((e) => e.isDirectory() && fold(e.name) === 'data');
    return hit ? hit.name : null;
  } catch { return null; }
}

/**
 * Files with a data extension directly in the app folder or in its data folder whose name does not follow the
 * [customer]-ENV-content-date format (data folder files shown as data/<name>). Regular files only.
 */
function unnamedDataFiles(devReal, name) {
  const out = [];
  const dir = path.join(devReal, name);
  const take = (d, prefix) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries.filter((x) => x.isFile()).sort((a, b) => a.name.localeCompare(b.name))) {
      if (isDataExt(e.name) && !DATA_NAME_RE.test(e.name)) out.push(prefix + e.name);
    }
  };
  take(dir, '');
  const data = dataFolderName(dir);
  if (data) take(path.join(dir, data), `${data}/`);
  return out;
}

/** Run fn and turn a WorkspaceError (or any other failure) into an error answer; what names the work that failed. */
export function guarded(fn, what = t('workspace.failedDefault')) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof WorkspaceError) return { text: e.message, isError: true };
    return { text: t('workspace.failedWith', what, (e && e.code) || t('workspace.errorWord')), isError: true };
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
    if (!devReal) return { text: t('workspace.noApps'), found: 0 };
    const idSearch = Boolean(q) && LOOKS_LIKE_ID_RE.test(q);
    const all = scan(devReal, idSearch ? [q] : []);
    if (all.length === 0) return { text: t('workspace.noApps'), found: 0 };
    const Q = q.toUpperCase();
    const byName = (a) => Boolean(q) && fold(a.name).includes(fold(q));
    let linked;
    let candidates;
    let unknown;
    if (!q) {
      linked = all.filter((a) => a.linked.length);
      candidates = all.filter((a) => !a.linked.length && a.mentions.length);
      unknown = all.filter((a) => a.unknown);
    } else if (idSearch) {
      linked = all.filter((a) => a.linked.includes(Q) || (a.linked.length && byName(a)));
      candidates = all.filter((a) => !linked.includes(a) && (a.mentions.includes(Q) || (!a.unknown && byName(a))));
      // Every other folder that no README header links to a program, so the user can pick one that looks right
      // (names only). A README that mentions some other ID-shaped word (a table name, say) does not hide it.
      unknown = all.filter((a) => a.linked.length === 0 && !candidates.includes(a));
    } else {
      linked = all.filter((a) => a.linked.length && byName(a));
      candidates = all.filter((a) => !a.linked.length && a.mentions.length && byName(a));
      unknown = all.filter((a) => a.unknown && byName(a));
    }
    if (!linked.length && !candidates.length && !unknown.length) return { text: t('workspace.noMatch', q), found: 0 };
    const parts = [];
    if (linked.length) parts.push(t('workspace.appFoldersCount', linked.length), ...describe(devReal, linked, { dataFiles: true }));
    if (candidates.length) {
      parts.push(t(idSearch ? 'workspace.candidateForId' : 'workspace.candidateAny', candidates.length), ...describe(devReal, candidates, { mentions: !idSearch }));
    }
    if (unknown.length && idSearch) {
      parts.push(t('workspace.unknownSection', unknown.length), ...unknown.slice(0, UNKNOWN_NAMES_MAX).map((a) => `- ${relOf(devReal, a.name)}`));
      if (unknown.length > UNKNOWN_NAMES_MAX) parts.push(t('workspace.moreItems', unknown.length - UNKNOWN_NAMES_MAX));
    } else if (unknown.length) {
      parts.push(t('workspace.unknownSection', unknown.length), ...describe(devReal, unknown));
    }
    return { text: parts.join('\n'), found: linked.length + candidates.length + unknown.length };
  });
}

/**
 * Write content to a new file dest with an exclusive create: an existing file makes it fail (EEXIST) and is never
 * replaced. When the write fails after the create, only the file this call created is removed.
 */
export function createNewFile(dest, content) {
  const fd = fs.openSync(dest, 'wx');
  let written = false;
  try {
    fs.writeSync(fd, content, null, 'utf8');
    written = true;
  } finally {
    fs.closeSync(fd);
    if (!written) { try { fs.rmSync(dest, { force: true }); } catch { /* left as it is */ } }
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
    segmentOrFail(t('workspace.labelCustomer'), c);
    segmentOrFail(t('workspace.labelName'), n);
    if (/^\s/.test(c) || /^\s/.test(n)) fail(t('workspace.noLeadingSpace'));
    const folderName = segmentOrFail(t('workspace.labelFolderName'), `${c}-${n}`);
    // An empty list is a new development without a program ID yet: the header line stays empty.
    const list = programIds === undefined || programIds === null ? [] : programIds;
    if (!Array.isArray(list)) fail(t('workspace.idsNotList'));
    const ids = [];
    for (const raw of list) {
      const v = typeof raw === 'string' ? raw.trim() : '';
      if (!PROGRAM_ID_RE.test(v)) fail(t('workspace.badProgramId', JSON.stringify(String(raw ?? ''))));
      if (!ids.includes(v.toUpperCase())) ids.push(v.toUpperCase());
    }
    const p = typeof pkg === 'string' ? pkg.trim() : '';
    if (pkg !== undefined && pkg !== null && typeof pkg !== 'string') fail(t('workspace.packageNotString'));
    if (p && !PACKAGE_RE.test(p)) fail(t('workspace.badPackage', JSON.stringify(p)));

    const existing = devDir(rootReal);
    const others = []; // folders of another customer linked to an ID, and folders whose README mentions one
    if (existing) {
      const all = scan(existing, ids);
      const same = all.find((a) => fold(a.name) === fold(folderName))
        || fs.readdirSync(existing).find((x) => fold(x) === fold(folderName));
      if (same) fail(t('workspace.sameNameExists', relOf(existing, typeof same === 'string' ? same : same.name)));
      const sameCustomer = (a) => a.headerCustomer !== null && fold(a.headerCustomer.trim()) === fold(c.trim());
      for (const a of all) {
        const linkedHere = ids.some((id) => a.linked.includes(id));
        if (linkedHere && sameCustomer(a)) fail(t('workspace.sameCustomerLinked', relOf(existing, a.name)));
        if (linkedHere) others.push(t('workspace.otherLinked', relOf(existing, a.name), a.customer || t('workspace.unknown')));
        else if (ids.some((id) => a.mentions.includes(id))) others.push(t('workspace.otherMentioned', relOf(existing, a.name), a.customer || t('workspace.unknown')));
      }
    }
    const devReal = existing || devDir(rootReal, { create: true });
    const dir = path.join(devReal, folderName);
    fs.mkdirSync(dir); // fails when something appeared meanwhile
    if (!inside(fs.realpathSync.native(dir), devReal)) fail(t('workspace.outside'), 'OUTSIDE');
    const l = lang();
    const lab = (key) => README_LABELS[key][l === 'en' ? 1 : 0];
    const readme = [`# ${n}`, '', `- ${lab('customer')}: ${c}`, ids.length ? `- ${lab('programIds')}: ${ids.join(', ')}` : `- ${lab('programIds')}:`,
      p ? `- ${lab('package')}: ${p.toUpperCase()}` : `- ${lab('package')}:`, `- ${lab('history')}: ${NEW_HISTORY}`, '', ...README_SECTIONS[l].flatMap((s) => [s, ''])].join('\n');
    const made = [];
    try {
      for (const [file, content] of [['README.md', readme], [NEW_HISTORY, historyHead(l).join('\n')]]) {
        createNewFile(path.join(dir, file), content);
        made.push(path.join(dir, file));
      }
    } catch (e) {
      // Only what this call created is taken away again: its own files, then the folder if it is empty.
      for (const f of made) { try { fs.rmSync(f, { force: true }); } catch { /* left as it is */ } }
      try { fs.rmdirSync(dir); } catch { /* not empty: left as it is */ }
      throw e;
    }
    const rel = relOf(devReal, folderName);
    const lines = [t('workspace.created', rel), t('workspace.createdFiles', NEW_HISTORY)];
    if (others.length) lines.push(t('workspace.othersNote'), ...others);
    return { text: lines.join('\n'), folder: rel };
  });
}

export const pad = (x) => String(x).padStart(2, '0');

export function validDate(s) {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** The app folder name of a folder argument of the form Dev/<name> (either slash), or FOLDER_FORM. */
function folderNameOf(folder) {
  if (typeof folder !== 'string') fail(t('workspace.folderForm'));
  const parts = folder.trim().split(/[\\/]/);
  if (parts.length !== 2 || fold(parts[0]) !== 'dev') fail(t('workspace.folderForm'));
  if (fold(parts[1]) === 'openwiki') fail(t('workspace.openwikiNotApp'));
  return segmentOrFail('folder', parts[1]);
}

/**
 * The shape of an existing history file: null when it is not UTF-8 (a UTF-16 BOM or invalid bytes; a UTF-8 BOM is
 * fine); otherwise its line ending (CRLF when it uses one), whether it has no content, and whether it ends with a
 * line break.
 */
function historyShape(file) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return null;
  let textValue;
  try { textValue = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return null; }
  const content = textValue.replace(/^﻿/, '');
  return {
    eol: content.includes('\r\n') ? '\r\n' : '\n',
    empty: content.length === 0,
    endsWithBreak: content.endsWith('\n'),
    content,
  };
}

/**
 * rapia_app_history: one entry appended to the folder's history file (HISTORY.md created only when it has none).
 * @param {{ now?: () => Date }} [opts]
 * @returns {{ text: string, isError?: true, folder?: string, file?: string }}
 */
export function appendHistory(args, { now = () => new Date() } = {}) {
  return guarded(() => {
    const { root, folder, date, what, why, transport, objects } = args || {};
    const rootReal = realRoot(root);
    const name = folderNameOf(folder);
    const title = oneLine(args.title);
    const w = oneLine(what);
    const y = oneLine(why);
    if (!title) fail(t('workspace.titleEmpty'));
    if (!w) fail(t('workspace.whatEmpty'));
    if (!y) fail(t('workspace.whyEmpty'));
    let day;
    if (date === undefined || date === null || date === '') {
      const d = now();
      day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } else if (typeof date === 'string' && validDate(date.trim())) {
      day = date.trim();
    } else {
      fail(t('workspace.dateForm'));
    }
    const ctsText = oneLine(transport);
    const objList = (Array.isArray(objects) ? objects : objects === undefined || objects === null ? [] : [objects])
      .map(oneLine).filter(Boolean);

    const devReal = devDir(rootReal);
    const rel = devReal ? relOf(devReal, name) : `Dev/${name}`;
    const dir = devReal ? realInside(path.join(devReal, name), devReal) : null;
    if (!dir || !fs.statSync(dir).isDirectory()) fail(t('workspace.noAppFolder', rel));
    if (!samePath(path.dirname(dir), devReal)) fail(t('workspace.outside'), 'OUTSIDE');
    if (fold(path.basename(dir)) === 'openwiki') fail(t('workspace.openwikiNotApp')); // also when reached through a link
    // An entry is written in the language of the file it joins; a new file in the current language.
    const entry = (hl) => {
      const h = HISTORY[hl];
      return [`## ${day} ${title}`, '', `- ${h.what}: ${w}`, `- ${h.why}: ${y}`, `- ${h.cts}: ${ctsText || h.none}`, `- ${h.objects}: ${objList.length ? objList.join(', ') : h.none}`];
    };

    const existingName = fileNamed(dir, HISTORY_NAMES);
    if (!existingName) {
      const hl = lang();
      createNewFile(path.join(dir, NEW_HISTORY), [...historyHead(hl), ...entry(hl), ''].join('\n'));
      return { text: `${t('workspace.historyAdded', rel, NEW_HISTORY, day, title)}\n${t('workspace.historyCreatedNote', NEW_HISTORY)}`, folder: rel, file: NEW_HISTORY };
    }
    const file = realInside(path.join(dir, existingName), devReal);
    if (!file || !fs.statSync(file).isFile()) fail(t('workspace.outside'), 'OUTSIDE');
    const shown = `${rel}/${existingName}`;
    // A hard link passes the path check but may be the same file as one outside Dev.
    if (fs.statSync(file).nlink > 1) fail(t('workspace.hardLinked', shown));
    const shape = historyShape(file);
    if (!shape) fail(t('workspace.notUtf8', shown));
    const { eol, empty, endsWithBreak, content } = shape;
    const body = entry(historyLangOf(content) ?? lang());
    const lead = empty ? '' : endsWithBreak ? eol : eol + eol;
    const fd = fs.openSync(file, 'a'); // append only: existing bytes are never touched
    try {
      fs.writeSync(fd, lead + body.join(eol) + eol, null, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    return { text: t('workspace.historyAdded', rel, existingName, day, title), folder: rel, file: existingName };
  });
}

/** The checked app folder of a { root, folder } pair: an existing folder directly inside <root>/Dev. Throws. */
export function appDirOf(root, folder) {
  const rootReal = realRoot(root);
  const name = folderNameOf(folder);
  const devReal = devDir(rootReal);
  const rel = devReal ? relOf(devReal, name) : `Dev/${name}`;
  const dir = devReal ? realInside(path.join(devReal, name), devReal) : null;
  if (!dir || !fs.statSync(dir).isDirectory()) fail(t('workspace.noAppFolder', rel));
  if (!samePath(path.dirname(dir), devReal)) fail(t('workspace.outside'), 'OUTSIDE');
  if (fold(path.basename(dir)) === 'openwiki') fail(t('workspace.openwikiNotApp')); // also when reached through a link
  return { rootReal, devReal, dir, rel, name };
}

/**
 * rapia_work_app's folder check: the same checks as rapia_app_history.
 * @returns {{ text: string, isError?: true, folder?: string, rootReal?: string, dir?: string }}
 */
export function checkAppFolder({ root, folder } = {}) {
  return guarded(() => {
    const a = appDirOf(root, folder);
    return { text: a.rel, folder: a.rel, rootReal: a.rootReal, dir: a.dir };
  });
}

/** Whether two checked app folders ({ rootReal, dir }) are the same folder. */
export function sameAppFolder(a, b) {
  return Boolean(a && b) && samePath(a.rootReal, b.rootReal) && samePath(a.dir, b.dir);
}
