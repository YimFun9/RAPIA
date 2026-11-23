// App folders under <root>/Dev: path safety first, then find, create and history.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findApps, createApp, appendHistory, checkSegment, NO_APPS, ROOT_INVALID, README_HEADER_SECTIONS,
} from '../src/workspace.mjs';

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A new working folder (temp) with an optional Dev folder. */
function work({ dev = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-ws-'));
  dirs.push(root);
  if (dev) fs.mkdirSync(path.join(root, 'Dev'));
  return root;
}
const put = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
const read = (file) => fs.readFileSync(file, 'utf8');
const NOW = () => new Date(2026, 10, 23, 10, 0, 0);
const base = { customer: 'ACME', name: '매출정산', programIds: ['ZSD0100'] };
const entry = { title: '청구 보류 해제 수정', what: '보류 해제 조건 수정', why: '헤더 레벨 빌링플랜 누락' };

/** Every file and folder under dir (relative, sorted), to prove nothing was written. */
function tree(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      out.push(path.relative(dir, p));
      if (e.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

// --- Path safety: refusals first ---

test('segment check: refuses traversal, separators, drive letters, forbidden characters, reserved names, trailing dot or space', () => {
  const bad = ['', ' ', '.', '..', '../x', 'a/b', 'a\\b', 'C:', 'C:x', 'a:b', 'a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b',
    'a\u0001b', 'a\nb', 'CON', 'con', 'NUL', 'nul.txt', 'PRN', 'AUX', 'COM1', 'com9.md', 'LPT1', 'LPT9', 'COM\u00b9', 'CONIN$',
    'CONOUT$', 'name.', 'name ', 'name. ', 'x'.repeat(256)];
  for (const s of bad) assert.notEqual(checkSegment(s), null, JSON.stringify(s));
  for (const s of ['ACME-매출정산', 'ACME-재고 현황 보고', 'con-x', 'COM10', 'a.b', 'CONSOLE', '.hidden-ok']) {
    assert.equal(checkSegment(s), null, s);
  }
});

test('root: refuses a relative, missing, empty or non-directory root and writes nothing', () => {
  const root = work();
  const file = path.join(root, 'f.txt'); put(file, 'x');
  for (const r of ['', 'relative\\dir', 'Dev', path.join(root, 'missing'), file, null, 3]) {
    for (const call of [
      () => findApps({ root: r, query: '' }),
      () => createApp({ root: r, ...base }),
      () => appendHistory({ root: r, folder: 'Dev/ACME-매출정산', ...entry }, { now: NOW }),
    ]) {
      const res = call();
      assert.equal(res.isError, true, String(r)); assert.equal(res.text, ROOT_INVALID);
    }
  }
  assert.deepEqual(tree(root), ['Dev', 'f.txt']);
});

test('create: refuses unsafe customer or name values and creates nothing', () => {
  const root = work();
  const cases = [
    { customer: '..', name: 'x' }, { customer: 'ACME', name: '../../outside' }, { customer: 'ACME', name: 'a\\b' },
    { customer: 'C:', name: 'x' }, { customer: 'ACME', name: 'C:\\Windows' }, { customer: 'ACME', name: '매출?정산' },
    { customer: 'ACME', name: '매출정산.' }, { customer: 'ACME', name: '매출정산 ' }, { customer: 'CON', name: '' },
    { customer: 'ACME', name: '' }, { customer: '', name: '매출정산' }, { customer: 'ACME', name: 'a\nb' },
    { customer: 'ACME', name: path.join(os.tmpdir(), 'abs') },
  ];
  for (const c of cases) {
    const r = createApp({ root, ...base, ...c });
    assert.equal(r.isError, true, JSON.stringify(c));
  }
  assert.deepEqual(tree(root), ['Dev']);
  assert.equal(fs.existsSync(path.join(os.tmpdir(), 'abs')), false);
});

test('create: a reserved device name as the whole folder name is refused', () => {
  const root = work();
  // "NUL" alone cannot be built from customer-name (there is always a dash), but a reserved customer is refused.
  assert.equal(createApp({ root, ...base, customer: 'NUL' }).isError, true);
  assert.equal(createApp({ root, ...base, customer: 'com1' }).isError, true);
  assert.deepEqual(tree(root), ['Dev']);
});

test('history: refuses a folder outside Dev, absolute, with a drive letter, nested or traversing', () => {
  const root = work();
  createApp({ root, ...base });
  const outside = path.join(root, 'outside'); fs.mkdirSync(outside);
  const before = tree(root);
  for (const folder of ['Dev', 'Dev/', 'outside', '../outside', 'Dev/../outside', 'Dev/ACME-매출정산/../../outside', path.join(root, 'Dev', 'ACME-매출정산'),
    'C:/Dev/ACME-매출정산', 'C:Dev/ACME-매출정산', 'Dev/ACME-매출정산/spec', 'Dev/NUL', 'Dev/ACME-매출정산.', '/Dev/ACME-매출정산', '\\\\server\\share\\Dev\\x', '', 3]) {
    const r = appendHistory({ root, folder, ...entry }, { now: NOW });
    assert.equal(r.isError, true, String(folder));
  }
  assert.deepEqual(tree(root), before);
});

/** Make a directory junction (works without admin rights on Windows); a symlink elsewhere. */
function link(target, at) {
  fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
}

test('links: an app folder that is a junction to a place outside Dev is skipped by find and refused by history', () => {
  const root = work();
  const outside = path.join(root, 'outside'); put(path.join(outside, 'README.md'), '# x\n\n- 고객사: ACME\n- 프로그램 ID: ZSD0999\n');
  put(path.join(outside, 'HISTORY.md'), '# 변경 이력\n');
  link(outside, path.join(root, 'Dev', 'ACME-링크'));
  const f = findApps({ root, query: '' });
  assert.equal(f.text.includes('ACME-링크'), false, f.text);
  const r = appendHistory({ root, folder: 'Dev/ACME-링크', ...entry }, { now: NOW });
  assert.equal(r.isError, true);
  assert.equal(read(path.join(outside, 'HISTORY.md')), '# 변경 이력\n');
  // create does not see ZSD0999 as linked (the folder is not inside Dev).
  assert.equal(createApp({ root, ...base, programIds: ['ZSD0999'] }).isError, undefined);
});

test('links: a Dev folder that is itself a junction is refused', () => {
  const root = work({ dev: false });
  const elsewhere = path.join(root, 'elsewhere'); fs.mkdirSync(elsewhere);
  link(elsewhere, path.join(root, 'Dev'));
  assert.equal(findApps({ root, query: '' }).isError, true);
  assert.equal(createApp({ root, ...base }).isError, true);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('links: a history file that is a link to a file outside Dev is refused and left alone', (t) => {
  const root = work();
  createApp({ root, ...base });
  const app = path.join(root, 'Dev', 'ACME-매출정산');
  fs.rmSync(path.join(app, 'HISTORY.md'));
  const target = path.join(root, 'secret.md'); put(target, 'keep\n');
  try { fs.symlinkSync(target, path.join(app, 'HISTORY.md'), 'file'); } catch (e) {
    if (e.code === 'EPERM') { t.skip('file symlinks need a privilege here'); return; }
    throw e;
  }
  const r = appendHistory({ root, folder: 'Dev/ACME-매출정산', ...entry }, { now: NOW });
  assert.equal(r.isError, true); assert.equal(read(target), 'keep\n');
});

// --- Find ---

test('find: a missing Dev folder answers the fixed sentence and creates nothing', () => {
  const root = work({ dev: false });
  const r = findApps({ root, query: '' });
  assert.equal(r.text, NO_APPS); assert.equal(r.isError, undefined);
  assert.equal(fs.existsSync(path.join(root, 'Dev')), false);
  assert.equal(NO_APPS, '앱 폴더가 아직 없습니다.');
});

test('find: header README, header-less README by ID shape, unknown folders listed separately', () => {
  const root = work();
  createApp({ root, customer: 'ACME', name: '매출정산', programIds: ['ZSD0100', 'zsd0101'], package: 'ZSD_PKG' });
  fs.mkdirSync(path.join(root, 'Dev', 'ACME-매출정산', 'mail'));
  const old = path.join(root, 'Dev', 'ACME-출하요청');
  put(path.join(old, 'README.md'), '# 출하요청\n\n프로그램: zsd0130 (출하요청)\n');
  put(path.join(old, '변경이력.md'), '# 이력\n');
  fs.mkdirSync(path.join(old, 'QA 검증데이터'));
  put(path.join(root, 'Dev', 'ACME-메모', 'notes.txt'), 'x');
  put(path.join(root, 'Dev', 'loose.txt'), 'x');
  const r = findApps({ root, query: '' });
  assert.equal(r.isError, undefined);
  const t = r.text;
  assert.ok(t.includes('Dev/ACME-매출정산'), t);
  assert.ok(t.includes('프로그램 ID: ZSD0100, ZSD0101'), t);
  assert.ok(t.includes('고객사: ACME'));
  assert.ok(t.includes('이력 파일: HISTORY.md'));
  assert.ok(t.includes('하위 폴더: mail'));
  assert.ok(t.includes('Dev/ACME-출하요청'));
  assert.ok(t.includes('프로그램 ID: ZSD0130'));
  assert.ok(t.includes('이력 파일: 변경이력.md'));
  assert.ok(t.includes('하위 폴더: QA 검증데이터'));
  const unknown = t.slice(t.indexOf('프로그램을 알 수 없는 폴더'));
  assert.ok(t.indexOf('프로그램을 알 수 없는 폴더') > t.indexOf('Dev/ACME-출하요청'));
  assert.ok(unknown.includes('Dev/ACME-메모')); assert.ok(unknown.includes('README: 없음'));
  assert.equal(t.includes('loose.txt'), false);
});

test('find: by program ID (any case), by part of the name, by exact ID in an old README, and no match', () => {
  const root = work();
  createApp({ root, ...base });
  const old = path.join(root, 'Dev', 'ACME-구매');
  put(path.join(old, 'README.md'), '# 구매\n\n관련 클래스 ZCL_MM_PO_SEND 참고\n');
  const byId = findApps({ root, query: 'zsd0100' }).text;
  assert.ok(byId.includes('Dev/ACME-매출정산')); assert.equal(byId.includes('ACME-구매'), false);
  const byName = findApps({ root, query: '매출' }).text;
  assert.ok(byName.includes('Dev/ACME-매출정산')); assert.equal(byName.includes('ACME-구매'), false);
  const exact = findApps({ root, query: 'ZCL_MM_PO_SEND' }).text;
  assert.ok(exact.includes('Dev/ACME-구매')); assert.ok(exact.includes('프로그램 ID: ZCL_MM_PO_SEND'));
  const none = findApps({ root, query: 'ZSD0999' });
  assert.equal(none.isError, undefined); assert.match(none.text, /ZSD0999/); assert.match(none.text, /없습니다/);
});

test('find: only the first 40 lines of a README are read', () => {
  const root = work();
  const dir = path.join(root, 'Dev', 'ACME-긴문서');
  put(path.join(dir, 'README.md'), `${'줄\n'.repeat(40)}ZSD0200\n`);
  const t = findApps({ root, query: '' }).text;
  assert.equal(t.includes('ZSD0200'), false);
  assert.ok(t.slice(t.indexOf('프로그램을 알 수 없는 폴더')).includes('Dev/ACME-긴문서'));
});

test('find: an existing history file is found in the order HISTORY.md, 변경이력.md, CHANGELOG.md, ignoring case', () => {
  const root = work();
  const dir = path.join(root, 'Dev', 'ACME-정산');
  put(path.join(dir, 'README.md'), 'ZSD0300\n');
  put(path.join(dir, 'changelog.md'), 'c\n');
  put(path.join(dir, '변경이력.md'), 'b\n');
  assert.ok(findApps({ root, query: 'ZSD0300' }).text.includes('이력 파일: 변경이력.md'));
  put(path.join(dir, 'history.MD'), 'a\n');
  assert.ok(findApps({ root, query: 'ZSD0300' }).text.includes('이력 파일: history.MD'));
});

// --- Create ---

test('create: the README header block, the empty sections and HISTORY.md, nothing else', () => {
  const root = work({ dev: false });
  const r = createApp({ root, customer: 'ACME', name: '매출정산', programIds: ['ZSD0100', 'zsd0101'] });
  assert.equal(r.isError, undefined, r.text);
  assert.equal(r.folder, 'Dev/ACME-매출정산');
  assert.ok(r.text.includes('Dev/ACME-매출정산'));
  const app = path.join(root, 'Dev', 'ACME-매출정산');
  assert.deepEqual(fs.readdirSync(app).sort(), ['HISTORY.md', 'README.md']);
  assert.equal(read(path.join(app, 'README.md')), [
    '# 매출정산', '', '- 고객사: ACME', '- 프로그램 ID: ZSD0100, ZSD0101', '- 패키지:', '- 이력 파일: HISTORY.md', '',
    ...README_HEADER_SECTIONS.flatMap((s) => [s, '']),
  ].join('\n'));
  assert.deepEqual(README_HEADER_SECTIONS, ['## 목적', '## 오브젝트 구조', '## 주요 필터와 필드', '## 사용 방법']);
  const h = read(path.join(app, 'HISTORY.md'));
  assert.ok(h.startsWith('# 변경 이력\n\n')); assert.equal(h.split('\n').filter(Boolean).length, 2);
  assert.deepEqual(tree(root).filter((p) => p.endsWith('.tmp')), []);
});

test('create: the package goes into the header', () => {
  const root = work();
  createApp({ root, ...base, package: 'zsd_pkg' });
  assert.ok(read(path.join(root, 'Dev', 'ACME-매출정산', 'README.md')).includes('\n- 패키지: ZSD_PKG\n'));
});

test('create: refuses an existing folder name ignoring case, and leaves it untouched', () => {
  const root = work();
  const dir = path.join(root, 'Dev', 'acme-매출정산'); put(path.join(dir, 'README.md'), 'mine\n');
  const r = createApp({ root, ...base });
  assert.equal(r.isError, true); assert.ok(r.text.includes('acme-매출정산'));
  assert.deepEqual(tree(root), ['Dev', path.join('Dev', 'acme-매출정산'), path.join('Dev', 'acme-매출정산', 'README.md')]);
  assert.equal(read(path.join(dir, 'README.md')), 'mine\n');
});

test('create: refuses when another folder is already linked to one of the program IDs and names it', () => {
  const root = work();
  put(path.join(root, 'Dev', 'ACME-옛정산', 'README.md'), '# 옛정산\n\nZSD0100 정산 프로그램\n');
  const r = createApp({ root, ...base, programIds: ['ZSD0101', 'zsd0100'] });
  assert.equal(r.isError, true); assert.ok(r.text.includes('Dev/ACME-옛정산')); assert.ok(r.text.includes('ZSD0100'));
  assert.equal(fs.existsSync(path.join(root, 'Dev', 'ACME-매출정산')), false);
});

test('create: refuses empty or malformed program IDs and a malformed package', () => {
  const root = work();
  for (const programIds of [[], [''], ['ZSD 0100'], ['ZSD0100,ZSD0101'], ['a\nb'], 'ZSD0100', undefined]) {
    assert.equal(createApp({ root, ...base, programIds }).isError, true, JSON.stringify(programIds));
  }
  assert.equal(createApp({ root, ...base, package: 'ZSD\nPKG' }).isError, true);
  assert.deepEqual(tree(root), ['Dev']);
});

// --- History ---

test('history: appends one entry in the fixed form to HISTORY.md and never changes existing lines', () => {
  const root = work();
  createApp({ root, ...base });
  const file = path.join(root, 'Dev', 'ACME-매출정산', 'HISTORY.md');
  const before = read(file);
  const r = appendHistory({ root, folder: 'Dev/ACME-매출정산', ...entry, transport: 'ACMK900123', objects: ['ZSD_I_ORDER', 'ZBP_SD_ORDER'] }, { now: NOW });
  assert.equal(r.isError, undefined, r.text);
  const after = read(file);
  assert.ok(after.startsWith(before));
  assert.equal(after.slice(before.length), [
    '', '## 2026-11-23 청구 보류 해제 수정', '', '- 무엇을: 보류 해제 조건 수정', '- 왜: 헤더 레벨 빌링플랜 누락', '- CTS: ACMK900123',
    '- 오브젝트: ZSD_I_ORDER, ZBP_SD_ORDER', '',
  ].join('\n'));
  assert.ok(r.text.includes('HISTORY.md'));
});

test('history: date given, CTS and objects default to 없음, a second entry goes after the first', () => {
  const root = work();
  createApp({ root, ...base });
  const file = path.join(root, 'Dev', 'ACME-매출정산', 'HISTORY.md');
  appendHistory({ root, folder: 'Dev/ACME-매출정산', ...entry, date: '2026-11-01' }, { now: NOW });
  const mid = read(file);
  appendHistory({ root, folder: 'Dev\\ACME-매출정산', ...entry, title: '두 번째' }, { now: NOW });
  const t = read(file);
  assert.ok(t.startsWith(mid));
  assert.ok(mid.includes('## 2026-11-01 청구 보류 해제 수정\n\n- 무엇을: 보류 해제 조건 수정\n- 왜: 헤더 레벨 빌링플랜 누락\n- CTS: 없음\n- 오브젝트: 없음\n'));
  assert.ok(t.indexOf('## 2026-11-23 두 번째') > t.indexOf('## 2026-11-01'));
});

test('history: an existing 변경이력.md with CRLF and no final newline gets the entry appended in its own line endings', () => {
  const root = work();
  const dir = path.join(root, 'Dev', 'ACME-출하요청');
  put(path.join(dir, 'README.md'), 'ZSD0130\n');
  const file = path.join(dir, '변경이력.md');
  put(file, '# 이력\r\n\r\n## 2026-10-01 첫 기록');
  const r = appendHistory({ root, folder: 'Dev/ACME-출하요청', ...entry }, { now: NOW });
  assert.equal(r.isError, undefined, r.text);
  const t = read(file);
  assert.ok(t.startsWith('# 이력\r\n\r\n## 2026-10-01 첫 기록\r\n\r\n## 2026-11-23 청구 보류 해제 수정\r\n'));
  assert.equal(t.replace(/\r\n/g, '').includes('\n'), false);
  assert.equal(fs.existsSync(path.join(dir, 'HISTORY.md')), false);
  assert.ok(r.text.includes('변경이력.md'));
});

test('history: a folder without a history file gets HISTORY.md created with the entry', () => {
  const root = work();
  const dir = path.join(root, 'Dev', 'ACME-구매'); put(path.join(dir, 'README.md'), 'mine\n');
  const r = appendHistory({ root, folder: 'Dev/ACME-구매', ...entry }, { now: NOW });
  assert.equal(r.isError, undefined, r.text);
  const t = read(path.join(dir, 'HISTORY.md'));
  assert.ok(t.startsWith('# 변경 이력\n')); assert.ok(t.includes('## 2026-11-23 청구 보류 해제 수정\n'));
  assert.equal(read(path.join(dir, 'README.md')), 'mine\n');
});

test('history: empty title, what or why, a bad date and a missing folder are refused and nothing changes', () => {
  const root = work();
  createApp({ root, ...base });
  const file = path.join(root, 'Dev', 'ACME-매출정산', 'HISTORY.md');
  const before = read(file);
  for (const bad of [{ title: '' }, { title: '   ' }, { what: '' }, { why: undefined }, { date: '2026-13-01' }, { date: '2026-02-30' },
    { date: '26-11-01' }, { date: '2026/11/01' }]) {
    assert.equal(appendHistory({ root, folder: 'Dev/ACME-매출정산', ...entry, ...bad }, { now: NOW }).isError, true, JSON.stringify(bad));
  }
  assert.equal(appendHistory({ root, folder: 'Dev/ACME-없음', ...entry }, { now: NOW }).isError, true);
  assert.equal(read(file), before);
  assert.equal(fs.existsSync(path.join(root, 'Dev', 'ACME-없음')), false);
});

test('history: line breaks inside a value are folded so one entry stays one entry', () => {
  const root = work();
  createApp({ root, ...base });
  appendHistory({ root, folder: 'Dev/ACME-매출정산', ...entry, what: '첫째\n## 가짜 제목\n둘째' }, { now: NOW });
  const t = read(path.join(root, 'Dev', 'ACME-매출정산', 'HISTORY.md'));
  assert.ok(t.includes('- 무엇을: 첫째 ## 가짜 제목 둘째\n'));
  assert.equal(t.split('\n').filter((l) => l.startsWith('## ')).length, 1);
});
