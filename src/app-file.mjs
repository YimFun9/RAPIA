// rapia_app_file: one verification data file moved into the data folder of an app folder under the name
// [customer]-ENV-content-date. The destination is always inside <root>/Dev/<folder>; nothing that exists is replaced.
// Kept apart from workspace.mjs, whose history and create functions never rename or move a file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rapiaHome } from './paths.mjs';
import { t } from './i18n/index.mjs';
import {
  appDirOf, guarded, fail, WorkspaceError, realInside, fileNamed, firstLines, readmeInfo, dataFolderName, isDataExt,
  samePath, isWin, pad, validDate, checkSegment, DATA_EXTS,
} from './workspace.mjs';

const DATA_FOLDER = 'data';
const DATA_PART_MAX = 80;
/** A part of a data file name (content or customer): checked as given, never trimmed or changed. Throws. */
function dataPart(label, v, { brackets = false } = {}) {
  if (typeof v !== 'string' || v.trim() === '') fail(t('workspace.partEmpty', label));
  const bad = brackets ? /[\\/:*?"<>|[\]\p{Cc}\p{Cf}]/u : /[\\/:*?"<>|\p{Cc}\p{Cf}]/u;
  if (bad.test(v)) fail(t('workspace.partBadChar', label, JSON.stringify(v)));
  if (/^[. ]|[. ]$/.test(v)) fail(t('workspace.partEdge', label, JSON.stringify(v)));
  if (v.length > DATA_PART_MAX) fail(t('workspace.partTooLong', label, DATA_PART_MAX));
  return v;
}

/** The customer of an app folder's README header (`- 고객사:` or `- Customer:`), or '' when there is none. */
function headerCustomer(dir, devReal) {
  const readme = fileNamed(dir, ['README.md']);
  if (!readme) return '';
  try {
    const file = realInside(path.join(dir, readme), devReal);
    if (!file || !fs.statSync(file).isFile()) return '';
    return readmeInfo(firstLines(file), []).customer || '';
  } catch (e) {
    if (e instanceof WorkspaceError) throw e;
    return '';
  }
}

/** The real path of p when it exists, else p resolved. */
function realOrResolved(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

/** True when child is dir itself or inside it (real paths, any case on Windows). */
function within(child, dir) {
  const rel = path.relative(dir, child);
  if (rel === '') return true;
  const same = isWin ? rel.toLowerCase() : rel;
  return !path.isAbsolute(rel) && same.split(path.sep)[0] !== '..' && !(isWin && /^[a-z]:/i.test(rel));
}

/** The checked source file: its real path and size. protectedDirs: folders a source may not be in. Throws. */
function sourceFile(source, protectedDirs) {
  if (typeof source !== 'string' || source === '') fail(t('workspace.sourceForm'));
  if (/^[\\/]{2}/.test(source)) fail(t('workspace.sourceUnc'));
  if (!path.isAbsolute(source) || (isWin && !/^[a-z]:[\\/]/i.test(source))) fail(t('workspace.sourceForm'));
  let st;
  try { st = fs.lstatSync(source); } catch { fail(t('workspace.sourceMissing', source)); }
  if (st.isSymbolicLink()) fail(t('workspace.sourceLink'));
  if (!st.isFile()) fail(t('workspace.sourceNotFile'));
  const real = fs.realpathSync.native(source);
  if (/^[\\/]{2}/.test(real)) fail(t('workspace.sourceUnc'));
  // A folder link (a junction on Windows) on the way makes the real path differ from the given one.
  if (!samePath(real, path.resolve(source))) fail(t('workspace.sourceIndirect', real));
  // RAPIA's own data (systems, cookies, settings) and vsp's folder are never moved into a working folder.
  for (const dir of protectedDirs) if (within(isWin ? real.toLowerCase() : real, isWin ? realOrResolved(dir).toLowerCase() : realOrResolved(dir))) fail(t('workspace.sourceProtected'));
  return { real, size: st.size };
}

/**
 * rapia_app_file: one verification data file moved into <folder>/data as [customer]-ENV-content-date<ext>.
 * The destination is reserved with an exclusive create, so nothing that exists is ever replaced; the move is a
 * rename, or across volumes a copy into the reserved file, a size check and the removal of the source.
 * @param {{ now?: () => Date, rename?: (from: string, to: string) => void, remove?: (p: string) => void,
 *   homeDir?: string, rapiaHomeDir?: string }} [opts] rename, remove: injectable for tests; homeDir (its .vsp) and
 *   rapiaHomeDir: the folders a source may not be in (default the user's home and RAPIA's data folder)
 * @returns {{ text: string, isError?: true, folder?: string }}
 */
export function moveDataFile(args, {
  now = () => new Date(), rename = fs.renameSync, remove = fs.rmSync, homeDir = os.homedir(), rapiaHomeDir = rapiaHome(),
} = {}) {
  return guarded(() => {
    const { root, folder, source, env, content, date, customer } = args || {};
    const app = appDirOf(root, folder);
    const src = sourceFile(source, [rapiaHomeDir, path.join(homeDir, '.vsp')]);
    const ext = path.extname(source);
    if (!isDataExt(source)) fail(t('workspace.extRefused', ext || t('workspace.extNone'), DATA_EXTS.join(' ')));
    const e = typeof env === 'string' ? env.trim().toUpperCase() : '';
    if (!['DEV', 'QA', 'PRD'].includes(e)) fail(t('workspace.envForm'));
    const c = dataPart(t('workspace.labelContent'), content);
    let day;
    if (date === undefined || date === null || date === '') {
      const d = now();
      day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } else if (typeof date === 'string' && validDate(date.trim())) {
      day = date.trim();
    } else {
      fail(t('workspace.dateForm'));
    }
    const header = headerCustomer(app.dir, app.devReal);
    let cust;
    if (header) cust = dataPart(t('workspace.labelHeaderCustomer'), header, { brackets: true });
    else if (customer === undefined || customer === null || customer === '') fail(t('workspace.customerNeeded'));
    else cust = dataPart(t('workspace.labelCustomer'), customer, { brackets: true });
    const base = `[${cust}]-${e}-${c}-${day}`;

    let dataName = dataFolderName(app.dir);
    if (dataName) {
      const st = fs.lstatSync(path.join(app.dir, dataName));
      if (st.isSymbolicLink() || !st.isDirectory()) fail(t('workspace.outside'), 'OUTSIDE');
    } else {
      dataName = DATA_FOLDER;
      fs.mkdirSync(path.join(app.dir, dataName));
    }
    const dataDir = realInside(path.join(app.dir, dataName), app.devReal);
    if (!dataDir || !samePath(path.dirname(dataDir), app.dir)) fail(t('workspace.outside'), 'OUTSIDE');

    // Reserve the first free name with an exclusive create.
    let dest = null;
    let newName = '';
    for (let n = 1; n <= 1000 && !dest; n++) {
      newName = n === 1 ? `${base}${ext}` : `${base} (${n})${ext}`;
      const why = checkSegment(newName);
      if (why) fail(t('workspace.newNameFail', JSON.stringify(newName), why));
      const candidate = path.join(dataDir, newName);
      try {
        fs.closeSync(fs.openSync(candidate, 'wx'));
        dest = candidate;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
    if (!dest) fail(t('workspace.tooManySame'));
    const dropReserved = () => { try { fs.rmSync(dest, { force: true }); } catch { /* left as it is */ } };
    try {
      rename(src.real, dest);
    } catch (err) {
      if (!err || err.code !== 'EXDEV') { dropReserved(); throw err; }
      try {
        fs.copyFileSync(src.real, dest);
        if (fs.statSync(dest).size !== src.size) fail(t('workspace.copyMismatch'));
      } catch (copyErr) {
        dropReserved();
        throw copyErr;
      }
      try {
        remove(src.real);
      } catch (rmErr) {
        // The copy is complete and checked: it stays, and the answer says the original could not be removed.
        const moved = `${path.basename(source)} -> ${app.rel}/${dataName}/${newName}`;
        return { text: `${moved}\n${t('workspace.removeFailed', (rmErr && rmErr.code) || t('workspace.errorWord'))}`, folder: app.rel };
      }
    }
    return { text: `${path.basename(source)} -> ${app.rel}/${dataName}/${newName}`, folder: app.rel };
  });
}
