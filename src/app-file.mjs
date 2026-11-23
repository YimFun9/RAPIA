// rapia_app_file: one verification data file moved into the data folder of an app folder under the name
// [customer]-ENV-content-date. The destination is always inside <root>/Dev/<folder>; nothing that exists is replaced.
// Kept apart from workspace.mjs, whose history and create functions never rename or move a file.
import fs from 'node:fs';
import path from 'node:path';
import {
  appDirOf, guarded, fail, WorkspaceError, realInside, fileNamed, firstLines, readmeInfo, dataFolderName, isDataExt,
  samePath, isWin, pad, validDate, checkSegment, OUTSIDE, DATA_EXTS,
} from './workspace.mjs';

const DATA_FOLDER = 'data';
const DATA_PART_MAX = 80;
const SOURCE_FORM = 'source는 옮길 파일의 절대 경로(드라이브 문자로 시작)여야 합니다.';
const SOURCE_UNC = '네트워크 공유 폴더의 파일은 옮기지 않습니다.';
const SOURCE_LINK = '링크(바로 가기 링크, 심볼릭 링크, 정션)를 거치는 경로의 파일은 옮기지 않습니다.';
const SOURCE_NOT_FILE = 'source가 일반 파일이 아닙니다(폴더 등).';
const sourceMissing = (p) => `옮길 파일이 없습니다: ${p}`;
const extRefused = (ext) => `검증 데이터 파일로 옮길 수 없는 확장자입니다: ${ext || '(없음)'}. ${DATA_EXTS.join(' ')} 만 옮깁니다.`;
const ENV_FORM = 'env는 dev, qa, prd 가운데 하나여야 합니다.';
const CUSTOMER_NEEDED = '앱 폴더 README 머리말에 고객사가 없습니다. 사용자에게 고객사를 물어 customer로 넘기세요.';
const copyMismatch = 'Dev 폴더로 복사한 파일의 크기가 원래 파일과 달라 옮기지 않았습니다. 원래 파일은 그대로 있습니다.';

/** A part of a data file name (content or customer): checked as given, never trimmed or changed. Throws. */
function dataPart(label, v, { brackets = false } = {}) {
  if (typeof v !== 'string' || v.trim() === '') fail(`${label}이(가) 비어 있습니다.`);
  const bad = brackets ? /[\\/:*?"<>|[\]\p{Cc}\p{Cf}]/u : /[\\/:*?"<>|\p{Cc}\p{Cf}]/u;
  if (bad.test(v)) fail(`${label}에 파일 이름에 쓸 수 없는 문자가 있습니다: ${JSON.stringify(v)}`);
  if (/^[. ]|[. ]$/.test(v)) fail(`${label}은(는) 점이나 공백으로 시작하거나 끝날 수 없습니다: ${JSON.stringify(v)}`);
  if (v.length > DATA_PART_MAX) fail(`${label}이(가) 너무 깁니다(${DATA_PART_MAX}자 이내).`);
  return v;
}

/** The customer of an app folder's README header (`- 고객사:`), or '' when there is none. */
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

/** The checked source file: its real path and size. Throws. */
function sourceFile(source) {
  if (typeof source !== 'string' || source === '') fail(SOURCE_FORM);
  if (/^[\\/]{2}/.test(source)) fail(SOURCE_UNC);
  if (!path.isAbsolute(source) || (isWin && !/^[a-z]:[\\/]/i.test(source))) fail(SOURCE_FORM);
  let st;
  try { st = fs.lstatSync(source); } catch { fail(sourceMissing(source)); }
  if (st.isSymbolicLink()) fail(SOURCE_LINK);
  if (!st.isFile()) fail(SOURCE_NOT_FILE);
  const real = fs.realpathSync.native(source);
  if (/^[\\/]{2}/.test(real)) fail(SOURCE_UNC);
  // A folder link (a junction on Windows) on the way makes the real path differ from the given one.
  if (!samePath(real, path.resolve(source))) fail(SOURCE_LINK);
  return { real, size: st.size };
}

/**
 * rapia_app_file: one verification data file moved into <folder>/data as [customer]-ENV-content-date<ext>.
 * The destination is reserved with an exclusive create, so nothing that exists is ever replaced; the move is a
 * rename, or across volumes a copy into the reserved file, a size check and the removal of the source.
 * @param {{ now?: () => Date, rename?: (from: string, to: string) => void }} [opts] rename: injectable for tests
 * @returns {{ text: string, isError?: true, folder?: string }}
 */
export function moveDataFile(args, { now = () => new Date(), rename = fs.renameSync } = {}) {
  return guarded(() => {
    const { root, folder, source, env, content, date, customer } = args || {};
    const app = appDirOf(root, folder);
    const src = sourceFile(source);
    const ext = path.extname(source);
    if (!isDataExt(source)) fail(extRefused(ext));
    const e = typeof env === 'string' ? env.trim().toUpperCase() : '';
    if (!['DEV', 'QA', 'PRD'].includes(e)) fail(ENV_FORM);
    const c = dataPart('내용(content)', content);
    let day;
    if (date === undefined || date === null || date === '') {
      const d = now();
      day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } else if (typeof date === 'string' && validDate(date.trim())) {
      day = date.trim();
    } else {
      fail('date는 YYYY-MM-DD 형식의 날짜여야 합니다.');
    }
    const header = headerCustomer(app.dir, app.devReal);
    let cust;
    if (header) cust = dataPart('README 머리말의 고객사', header, { brackets: true });
    else if (customer === undefined || customer === null || customer === '') fail(CUSTOMER_NEEDED);
    else cust = dataPart('고객사(customer)', customer, { brackets: true });
    const base = `[${cust}]-${e}-${c}-${day}`;

    let dataName = dataFolderName(app.dir);
    if (dataName) {
      const st = fs.lstatSync(path.join(app.dir, dataName));
      if (st.isSymbolicLink() || !st.isDirectory()) fail(OUTSIDE);
    } else {
      dataName = DATA_FOLDER;
      fs.mkdirSync(path.join(app.dir, dataName));
    }
    const dataDir = realInside(path.join(app.dir, dataName), app.devReal);
    if (!dataDir || !samePath(path.dirname(dataDir), app.dir)) fail(OUTSIDE);

    // Reserve the first free name with an exclusive create.
    let dest = null;
    let newName = '';
    for (let n = 1; n <= 1000 && !dest; n++) {
      newName = n === 1 ? `${base}${ext}` : `${base} (${n})${ext}`;
      const why = checkSegment(newName);
      if (why) fail(`새 파일 이름을 만들 수 없습니다: ${JSON.stringify(newName)} (${why})`);
      const candidate = path.join(dataDir, newName);
      try {
        fs.closeSync(fs.openSync(candidate, 'wx'));
        dest = candidate;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
    if (!dest) fail('같은 이름의 파일이 너무 많아 옮기지 않았습니다.');
    const dropReserved = () => { try { fs.rmSync(dest, { force: true }); } catch { /* left as it is */ } };
    try {
      rename(src.real, dest);
    } catch (err) {
      if (!err || err.code !== 'EXDEV') { dropReserved(); throw err; }
      try {
        fs.copyFileSync(src.real, dest);
        if (fs.statSync(dest).size !== src.size) fail(copyMismatch);
      } catch (copyErr) {
        dropReserved();
        throw copyErr;
      }
      fs.rmSync(src.real);
    }
    return { text: `${path.basename(source)} -> ${app.rel}/${dataName}/${newName}`, folder: app.rel };
  });
}
