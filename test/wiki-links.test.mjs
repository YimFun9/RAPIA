// rapia_wiki_find second review: every wiki level must be a real folder in its parent, the start page is found
// directly, broken customer links are named, and the app folder tools refuse Dev/Openwiki behind a link too.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findWiki } from '../src/wiki.mjs';
import { checkAppFolder, appendHistory, createApp, OPENWIKI_NOT_APP } from '../src/workspace.mjs';
import { moveDataFile } from '../src/app-file.mjs';

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function work() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-wikilink-'));
  dirs.push(root);
  fs.mkdirSync(path.join(root, 'Dev'));
  return root;
}
const put = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
const ow = (root, ...parts) => path.join(root, 'Dev', 'Openwiki', ...parts);
const junction = (target, link) => { fs.mkdirSync(path.dirname(link), { recursive: true }); fs.symlinkSync(target, link, 'junction'); };
const elsewhere = (rel) => `위키 폴더(${rel})가 다른 위치를 가리키는 링크라서 읽지 않았습니다. abapGit 저장소를 Dev/Openwiki/<고객사>에 직접 두세요.`;
const outside = (rel) => `위키 폴더(${rel})가 Dev 밖을 가리키는 링크라서 읽지 않았습니다. abapGit 저장소를 Dev/Openwiki/<고객사>에 직접 두세요.`;

test('a customer folder linked to another customer folder inside Dev is refused', () => {
  const root = work();
  put(ow(root, 'BETA', 'openwiki', 'index.md'), 'BETASECRET\n');
  junction(ow(root, 'BETA'), ow(root, 'ACME'));
  const r = findWiki({ root, customer: 'ACME', query: 'BETASECRET' });
  assert.equal(r.isError, true, r.text);
  assert.equal(r.text, elsewhere('Dev/Openwiki/ACME'));
});

test('a customer folder linked to a repository elsewhere inside Dev is refused', () => {
  const root = work();
  put(path.join(root, 'Dev', 'ACME-repo', 'openwiki', 'index.md'), 'ZSD0100\n');
  junction(path.join(root, 'Dev', 'ACME-repo'), ow(root, 'ACME'));
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.isError, true); assert.equal(r.text, elsewhere('Dev/Openwiki/ACME'));
});

test('the Openwiki and openwiki levels are refused when they are links', () => {
  const root = work();
  put(path.join(root, 'clone', 'ACME', 'openwiki', 'index.md'), 'x\n');
  junction(path.join(root, 'clone'), ow(root));
  assert.equal(findWiki({ root, customer: 'ACME' }).text, outside('Dev/Openwiki'));
  const root2 = work();
  put(path.join(root2, 'Dev', 'docs', 'index.md'), 'x\n');
  fs.mkdirSync(ow(root2, 'ACME'), { recursive: true });
  junction(path.join(root2, 'Dev', 'docs'), ow(root2, 'ACME', 'openwiki'));
  const r = findWiki({ root: root2, customer: 'ACME' });
  assert.equal(r.isError, true); assert.equal(r.text, elsewhere('Dev/Openwiki/ACME/openwiki'));
});

test('a customer folder that is a broken link is named as broken, not as a name mismatch', () => {
  const root = work();
  fs.mkdirSync(ow(root, 'BETA'), { recursive: true });
  const gone = path.join(root, 'Dev', 'gone');
  fs.mkdirSync(gone);
  junction(gone, ow(root, 'DELTA'));
  fs.rmSync(gone, { recursive: true });
  const r = findWiki({ root, customer: 'DELTA' });
  assert.equal(r.isError, undefined, r.text); assert.equal(r.found, 0);
  assert.ok(r.text.includes('고객사 폴더(Dev/Openwiki/DELTA)가 폴더가 아니거나 끊어진 링크입니다. 사용자에게 알리세요.'), r.text);
  assert.equal(r.text.includes('있는 고객사 폴더'), false, r.text);
});

test('the customer list shows only folders and is cut at 30', () => {
  const root = work();
  for (let i = 0; i < 32; i++) fs.mkdirSync(ow(root, `C${String(i).padStart(2, '0')}`), { recursive: true });
  put(ow(root, 'notes.txt'), 'x\n');
  const r = findWiki({ root, customer: 'ACME' });
  assert.ok(r.text.includes('있는 고객사 폴더: C00, C01'), r.text);
  assert.ok(r.text.includes('C29 외 2개.'), r.text);
  assert.equal(r.text.includes('notes.txt'), false, r.text);
});

test('the start page is found even when the entry cap is used up before it', () => {
  const root = work();
  for (let i = 0; i < 5; i++) put(ow(root, 'ACME', 'openwiki', 'a', `p${i}.md`), 'x\n');
  put(ow(root, 'ACME', 'openwiki', 'quickstart.md'), '# Start\n');
  const r = findWiki({ root, customer: 'ACME' }, { limits: { entries: 4 } });
  assert.ok(r.text.includes('시작 페이지: Dev/Openwiki/ACME/openwiki/quickstart.md'), r.text);
});

test('without a start page the location-only answer does not point to one', () => {
  const root = work();
  put(ow(root, 'ACME', 'openwiki', 'a.md'), 'x\n');
  const r = findWiki({ root, customer: 'ACME' });
  assert.ok(r.text.includes('시작 페이지: 없음'), r.text);
  assert.equal(r.text.includes('시작 페이지부터 읽고'), false, r.text);
  assert.ok(r.text.endsWith('시작 페이지가 없습니다. 위키 폴더의 페이지를 둘러보고 사용자 질문에 직접 답하세요. 답 끝에 "<고객사> 위키 <날짜> 기준"처럼 근거를 한 줄 붙이세요. 위키에 없거나 부족하면 SAP에서 조회하세요.'), r.text);
});

test('dot entries do not count toward the entry cap', () => {
  const root = work();
  const w = ow(root, 'ACME', 'openwiki');
  for (let i = 0; i < 5; i++) put(path.join(w, `.claims`, `c${i}.md`), 'x\n');
  put(path.join(w, '.run.json'), '{}');
  put(path.join(w, 'z.md'), 'ZSD0100\n');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' }, { limits: { entries: 1 } });
  assert.equal(r.found, 1, r.text); assert.equal(r.text.includes('항목만 봤습니다'), false, r.text);
});

test('more than five big pages are listed as five and 외 N개', () => {
  const root = work();
  const w = ow(root, 'ACME', 'openwiki');
  for (let i = 0; i < 7; i++) put(path.join(w, `b${i}.md`), 'ZSD0100 long\n');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' }, { limits: { pageBytes: 5 } });
  assert.ok(r.text.includes('페이지 7개: Dev/Openwiki/ACME/openwiki/b0.md'), r.text);
  assert.ok(r.text.includes('b4.md 외 2개'), r.text);
});

test('the app folder tools refuse Dev/Openwiki behind a link and rapia_app_file refuses it too', () => {
  const root = work();
  fs.mkdirSync(ow(root), { recursive: true });
  junction(ow(root), path.join(root, 'Dev', 'Foo'));
  assert.equal(checkAppFolder({ root, folder: 'Dev/Foo' }).text, OPENWIKI_NOT_APP);
  const h = appendHistory({ root, folder: 'Dev/Foo', title: 't', what: 'w', why: 'y' });
  assert.equal(h.isError, true); assert.equal(h.text, OPENWIKI_NOT_APP);
  assert.equal(fs.existsSync(path.join(ow(root), 'HISTORY.md')), false);
  put(path.join(root, 'Dev', 'Openwiki', 'x.xlsx'), 'DATA');
  const f = moveDataFile({ root, folder: 'Dev/Openwiki', source: 'Dev/Openwiki/x.xlsx', env: 'QA', content: 'c', customer: 'ACME' });
  assert.equal(f.isError, true); assert.equal(f.text, OPENWIKI_NOT_APP);
  assert.equal(createApp({ root, customer: 'ACME', name: '매출정산', programIds: [] }).isError, undefined);
});
