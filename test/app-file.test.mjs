// rapia_app_file (src/app-file.mjs): a verification data file moved into <folder>/data under the name
// [customer]-ENV-content-date, and the find block that lists data files not named that way.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp, findApps, DATA_NAME_RE } from '../src/workspace.mjs';
import { moveDataFile } from '../src/app-file.mjs';

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function work() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-file-'));
  dirs.push(root);
  return root;
}
const put = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
const NOW = () => new Date(2026, 10, 23, 10, 0, 0);
const FOLDER = 'Dev/ACME-매출정산';

/** A working folder with the app folder Dev/ACME-매출정산 (README header customer ACME) and a file to move. */
function setup(fileName = '조회결과.xlsx', content = 'DATA-1') {
  const root = work();
  assert.equal(createApp({ root, customer: 'ACME', name: '매출정산', programIds: ['ZSD0100'] }).isError, undefined);
  const app = path.join(root, 'Dev', 'ACME-매출정산');
  const src = path.join(root, 'drop', fileName);
  put(src, content);
  return { root, app, src };
}
const move = (root, src, extra = {}, opts = {}) => moveDataFile({ root, folder: FOLDER, source: src, env: 'qa', content: '1000 플랜트', ...extra }, { now: NOW, ...opts });

test('app file: moved into data with the built name; content unchanged; the answer is one line', () => {
  const { root, app, src } = setup();
  const r = move(root, src, { date: '2026-11-20' });
  assert.equal(r.isError, undefined, r.text);
  const name = '[ACME]-QA-1000 플랜트-2026-11-20.xlsx';
  assert.equal(r.text, `조회결과.xlsx -> Dev/ACME-매출정산/data/${name}`);
  assert.equal(fs.readFileSync(path.join(app, 'data', name), 'utf8'), 'DATA-1');
  assert.equal(fs.existsSync(src), false);
  assert.ok(DATA_NAME_RE.test(name));
});

test('app file: date defaults to today, env any case, extension kept as is', () => {
  const { root, app, src } = setup('x.CSV');
  const r = move(root, src, { env: 'Prd' });
  assert.equal(r.isError, undefined, r.text);
  assert.ok(fs.existsSync(path.join(app, 'data', '[ACME]-PRD-1000 플랜트-2026-11-23.CSV')));
});

test('app file: a name collision gets (2) and (3); nothing is overwritten', () => {
  const { root, app, src } = setup();
  put(path.join(app, 'data', '[ACME]-QA-1000 플랜트-2026-11-23.xlsx'), 'OLD');
  assert.equal(move(root, src).isError, undefined);
  const src2 = path.join(root, 'drop', 'b.xlsx'); put(src2, 'DATA-2');
  assert.match(move(root, src2).text, / \(3\)\.xlsx$/);
  const data = path.join(app, 'data');
  assert.equal(fs.readFileSync(path.join(data, '[ACME]-QA-1000 플랜트-2026-11-23.xlsx'), 'utf8'), 'OLD');
  assert.equal(fs.readFileSync(path.join(data, '[ACME]-QA-1000 플랜트-2026-11-23 (2).xlsx'), 'utf8'), 'DATA-1');
  assert.equal(fs.readFileSync(path.join(data, '[ACME]-QA-1000 플랜트-2026-11-23 (3).xlsx'), 'utf8'), 'DATA-2');
});

test('app file: an existing data folder of another case is used', () => {
  const { root, app, src } = setup();
  fs.mkdirSync(path.join(app, 'Data'));
  const r = move(root, src);
  assert.match(r.text, /Dev\/ACME-매출정산\/Data\//);
  assert.deepEqual(fs.readdirSync(app).sort(), ['Data', 'HISTORY.md', 'README.md']);
});

test('app file: the README header customer wins over the argument; without a header the argument is required', () => {
  const { root, app, src } = setup();
  assert.match(move(root, src, { customer: 'OTHER' }).text, /\[ACME\]-QA/);
  fs.writeFileSync(path.join(app, 'README.md'), '# 매출정산\n\n- 고객사:\n');
  const src2 = path.join(root, 'drop', 'b.xlsx'); put(src2, 'x');
  const r = move(root, src2);
  assert.equal(r.isError, true); assert.match(r.text, /customer로 넘기세요/);
  assert.ok(fs.existsSync(src2));
  assert.equal(move(root, src2, { customer: 'A]B' }).isError, true);
  assert.match(move(root, src2, { customer: 'ABC' }).text, /\[ABC\]-QA/);
});

test('app file: bad arguments are refused and nothing moves', () => {
  const { root, app, src } = setup();
  const cases = [
    { env: 'test' }, { env: undefined }, { content: '  ' }, { content: 'a/b' }, { content: 'a:b' }, { content: 'a?b' }, { content: ' a' },
    { content: 'a.' }, { content: 'a\u0001b' }, { content: 'x'.repeat(81) }, { date: '2026-02-30' }, { date: '20261123' },
    { source: 'relative.xlsx' }, { source: path.join(root, 'drop', 'missing.xlsx') }, { source: path.join(root, 'drop') },
    { folder: 'Dev/없음' }, { folder: '../x' },
  ];
  for (const extra of cases) {
    const r = move(root, src, extra);
    assert.equal(r.isError, true, JSON.stringify(extra));
  }
  const exe = path.join(root, 'drop', 'run.exe'); put(exe, 'x');
  assert.match(move(root, exe).text, /확장자/);
  assert.ok(fs.existsSync(src)); assert.equal(fs.existsSync(path.join(app, 'data')), false);
});

test('app file: a UNC source and a source behind a folder link are refused', () => {
  const { root, src } = setup();
  assert.equal(move(root, '\\\\server\\share\\a.xlsx').text, '네트워크 공유 폴더의 파일은 옮기지 않습니다.');
  assert.equal(move(root, '//server/share/a.xlsx').text, '네트워크 공유 폴더의 파일은 옮기지 않습니다.');
  const linked = path.join(root, 'linked');
  fs.symlinkSync(path.join(root, 'drop'), linked, process.platform === 'win32' ? 'junction' : 'dir');
  const r = move(root, path.join(linked, path.basename(src)));
  assert.equal(r.isError, true); assert.match(r.text, /링크/);
  assert.ok(fs.existsSync(src));
});

test('app file: a rename failing across volumes falls back to copy, size check and removal of the source', () => {
  const { root, app, src } = setup();
  const exdev = () => { const e = new Error('cross-device link not permitted'); e.code = 'EXDEV'; throw e; };
  const r = move(root, src, {}, { rename: exdev });
  assert.equal(r.isError, undefined, r.text);
  assert.equal(fs.readFileSync(path.join(app, 'data', '[ACME]-QA-1000 플랜트-2026-11-23.xlsx'), 'utf8'), 'DATA-1');
  assert.equal(fs.existsSync(src), false);
});

test('app file: another rename failure keeps the source and leaves no reserved file', () => {
  const { root, app, src } = setup();
  const eperm = () => { const e = new Error('busy'); e.code = 'EBUSY'; throw e; };
  const r = move(root, src, {}, { rename: eperm });
  assert.equal(r.isError, true);
  assert.ok(fs.existsSync(src));
  assert.deepEqual(fs.readdirSync(path.join(app, 'data')), []);
});

test('find block: data files not named in the format are listed per linked folder, at most 20', () => {
  const { root, app } = setup();
  put(path.join(app, '받은파일.xlsx'), 'x');
  put(path.join(app, 'memo.md'), 'x');
  put(path.join(app, 'DATA', 'old.csv'), 'x');
  put(path.join(app, 'DATA', '[ACME]-QA-1000 플랜트-2026-11-23.xlsx'), 'x');
  put(path.join(app, 'DATA', '[ACME]-DEV-x-2026-11-23 (2).json'), 'x');
  const t = findApps({ root, query: 'ZSD0100' }).text;
  assert.ok(t.includes('   이름 형식이 아닌 검증 데이터 파일:\n   - 받은파일.xlsx\n   - DATA/old.csv'), t);
  assert.equal(t.includes('memo.md'), false); assert.equal(t.includes('[ACME]-QA'), false);
  for (let i = 0; i < 25; i++) put(path.join(app, 'DATA', `f${String(i).padStart(2, '0')}.txt`), 'x');
  const t2 = findApps({ root, query: '' }).text;
  assert.ok(t2.includes('   외 7개'), t2);
  assert.equal((t2.match(/^ {3}- /gm) || []).length, 20);
});

test('find block: no block when every data file follows the format', () => {
  const { root, app } = setup();
  put(path.join(app, 'data', '[ACME]-QA-x-2026-11-23.xlsx'), 'x');
  assert.equal(findApps({ root, query: 'ZSD0100' }).text.includes('이름 형식이 아닌'), false);
});
