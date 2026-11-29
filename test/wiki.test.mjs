// OpenWiki pages under <root>/Dev/Openwiki/<customer>/openwiki: find the folder, rank pages by matching lines.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findWiki, NO_CUSTOMER, noWiki } from '../src/wiki.mjs';

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function work() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-wiki-'));
  dirs.push(root);
  fs.mkdirSync(path.join(root, 'Dev'));
  return root;
}
const put = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
const wikiOf = (root, customer = 'ACME') => path.join(root, 'Dev', 'Openwiki', customer, 'openwiki');
const at = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0);
const touch = (file, date) => fs.utimesSync(file, date, date);

test('finds the customer wiki case-insensitively and lists matching pages by count', () => {
  const root = work();
  const w = path.join(root, 'Dev', 'openwiki', 'acme', 'OpenWiki');
  put(path.join(w, 'quickstart.md'), '# Start\n');
  put(path.join(w, 'sales', 'settlement.md'), 'ZSD0100 계산\n- ZSD0100 호출\nzsd0100 끝\n');
  put(path.join(w, 'index.md'), '- zsd0100: 매출정산\n');
  put(path.join(w, '.claims', 'x.md'), 'ZSD0100\n');
  put(path.join(w, 'notes.txt'), 'ZSD0100\n');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.isError, undefined, r.text);
  assert.equal(r.found, 2);
  const t = r.text;
  assert.ok(t.startsWith('위키: Dev/openwiki/acme/OpenWiki\n'), t);
  assert.ok(t.includes('시작 페이지: Dev/openwiki/acme/OpenWiki/quickstart.md'), t);
  assert.ok(t.includes('"ZSD0100"이(가) 나오는 페이지 2개 (많이 나오는 순):'), t);
  assert.ok(t.includes('1. Dev/openwiki/acme/OpenWiki/sales/settlement.md (3줄) — ZSD0100 계산'), t);
  assert.ok(t.includes('2. Dev/openwiki/acme/OpenWiki/index.md (1줄) — - zsd0100: 매출정산'), t);
  assert.equal(t.includes('.claims'), false); assert.equal(t.includes('notes.txt'), false);
  assert.ok(t.trimEnd().endsWith('위키에 없거나 부족하면 SAP에서 조회하세요.'), t);
  assert.ok(t.includes('사용자 질문에 직접 답하세요'), t);
});

test('uses the connected customer when none is given', () => {
  const root = work();
  put(path.join(wikiOf(root), 'index.md'), 'ZSD0100\n');
  const r = findWiki({ root, query: 'ZSD0100' }, { connectedCustomer: 'ACME' });
  assert.equal(r.isError, undefined, r.text); assert.equal(r.found, 1);
});

test('no customer anywhere is an error asking for it', () => {
  const root = work();
  const r = findWiki({ root, query: 'ZSD0100' });
  assert.equal(r.isError, true); assert.equal(r.text, NO_CUSTOMER);
  const blank = findWiki({ root, customer: '  ', query: 'x' }, { connectedCustomer: '' });
  assert.equal(blank.isError, true); assert.equal(blank.text, NO_CUSTOMER);
});

test('a missing wiki says so and points to SAP', () => {
  const root = work();
  put(path.join(wikiOf(root, 'ACME'), 'index.md'), 'x\n');
  const r = findWiki({ root, customer: 'BETA', query: 'ZSD0100' });
  assert.equal(r.isError, undefined); assert.equal(r.found, 0);
  assert.equal(r.text, noWiki('BETA', 'Dev/Openwiki/BETA/openwiki'));
  assert.equal(noWiki('BETA', 'Dev/Openwiki/BETA/openwiki'), 'BETA 고객사의 위키가 없습니다(Dev/Openwiki/BETA/openwiki). SAP에서 조회하세요.');
  const noDev = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-wiki-'));
  dirs.push(noDev);
  assert.equal(findWiki({ root: noDev, customer: 'ACME' }).text, noWiki('ACME', 'Dev/Openwiki/ACME/openwiki'));
});

test('no match says so; empty query only gives the location', () => {
  const root = work();
  put(path.join(wikiOf(root), 'quickstart.md'), '# Start\n');
  const none = findWiki({ root, customer: 'ACME', query: 'ZMM9999' });
  assert.equal(none.found, 0);
  assert.ok(none.text.includes('"ZMM9999"이(가) 나오는 페이지가 없습니다. 시작 페이지를 읽어 보고, 없으면 SAP에서 조회하세요.'), none.text);
  const loc = findWiki({ root, customer: 'ACME', query: '' });
  assert.equal(loc.found, 0);
  const lines = loc.text.split('\n');
  assert.equal(lines.length, 4, loc.text);
  assert.equal(lines[0], '위키: Dev/Openwiki/ACME/openwiki');
  assert.ok(lines[2].startsWith('마지막 갱신: '));
  assert.ok(lines[3].startsWith('이 페이지들을 읽고'));
});

test('start page falls back to index.md, last update from .last-update.json then log.md', () => {
  const root = work();
  const w = wikiOf(root);
  put(path.join(w, 'index.md'), 'x\n'); touch(path.join(w, 'index.md'), at(2026, 11, 25));
  put(path.join(w, 'log.md'), 'x\n'); touch(path.join(w, 'log.md'), at(2026, 11, 18));
  let r = findWiki({ root, customer: 'ACME' });
  assert.ok(r.text.includes('시작 페이지: Dev/Openwiki/ACME/openwiki/index.md'), r.text);
  assert.ok(r.text.includes('마지막 갱신: 2026-11-18'), r.text);
  put(path.join(w, '.last-update.json'), '{}'); touch(path.join(w, '.last-update.json'), at(2026, 11, 20));
  r = findWiki({ root, customer: 'ACME' });
  assert.ok(r.text.includes('마지막 갱신: 2026-11-20'), r.text);
  const root2 = work();
  put(path.join(wikiOf(root2), 'a.md'), 'x\n'); touch(path.join(wikiOf(root2), 'a.md'), at(2026, 10, 1));
  r = findWiki({ root: root2, customer: 'ACME' });
  assert.ok(r.text.includes('시작 페이지: 없음'), r.text);
  assert.ok(r.text.includes('마지막 갱신: 2026-10-01'), r.text);
});

test('long first lines are cut at 120 characters; more than 10 pages ends with 외 N개', () => {
  const root = work();
  const w = wikiOf(root);
  put(path.join(w, 'long.md'), `ZSD0100 ${'가'.repeat(200)}\nZSD0100\nZSD0100\n`);
  for (let i = 0; i < 11; i++) put(path.join(w, `p${String(i).padStart(2, '0')}.md`), 'ZSD0100\n');
  const r = findWiki({ root, customer: 'ACME', query: 'zsd0100' });
  assert.equal(r.found, 12);
  assert.ok(r.text.includes(`1. Dev/Openwiki/ACME/openwiki/long.md (3줄) — ${`ZSD0100 ${'가'.repeat(200)}`.slice(0, 120)}…`), r.text);
  assert.ok(r.text.includes('10. Dev/Openwiki/ACME/openwiki/p08.md (1줄)'), r.text);
  assert.equal(r.text.includes('p09.md'), false);
  assert.ok(r.text.includes('외 2개'), r.text);
});

test('big files are skipped', () => {
  const root = work();
  const w = wikiOf(root);
  put(path.join(w, 'big.md'), Buffer.alloc(1024 * 1024 + 1, 'ZSD0100\n'));
  put(path.join(w, 'small.md'), 'ZSD0100\n');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.found, 1); assert.equal(r.text.includes('big.md'), false);
});

test('a customer that is not one folder name is refused', () => {
  const root = work();
  for (const c of ['../x', 'a/b', '..']) {
    const r = findWiki({ root, customer: c, query: 'x' });
    assert.equal(r.isError, true, c); assert.match(r.text, /customer에 쓸 수 없는 값입니다/);
  }
});

test('a page linking outside Dev is skipped', (t) => {
  const root = work();
  const w = wikiOf(root);
  put(path.join(w, 'ok.md'), 'ZSD0100\n');
  const outside = path.join(root, 'secret.md');
  put(outside, 'ZSD0100 secret\n');
  try { fs.symlinkSync(outside, path.join(w, 'link.md'), 'file'); } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') { t.skip('symlinks not allowed here'); return; }
    throw e;
  }
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.isError, undefined, r.text); assert.equal(r.found, 1);
  assert.equal(r.text.includes('secret'), false); assert.equal(r.text.includes('link.md'), false);
});

test('a wiki folder that is a junction to a place outside Dev is skipped', () => {
  const root = work();
  const w = wikiOf(root);
  put(path.join(w, 'ok.md'), 'ZSD0100\n');
  const outside = path.join(root, 'elsewhere');
  put(path.join(outside, 'secret.md'), 'ZSD0100 secret\n');
  fs.symlinkSync(outside, path.join(w, 'linked'), 'junction');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.isError, undefined, r.text); assert.equal(r.found, 1);
  assert.equal(r.text.includes('secret'), false);
});

test('a junction loop inside the wiki is walked once', () => {
  const root = work();
  const w = wikiOf(root);
  put(path.join(w, 'index.md'), 'ZSD0100\n');
  fs.symlinkSync(w, path.join(w, 'loop'), 'junction');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.isError, undefined, r.text); assert.equal(r.found, 1, r.text);
  const empty = work();
  const e = wikiOf(empty);
  fs.mkdirSync(e, { recursive: true });
  fs.symlinkSync(e, path.join(e, 'loop'), 'junction');
  const r2 = findWiki({ root: empty, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r2.isError, undefined, r2.text); assert.equal(r2.found, 0);
});

test('a junction from one customer\'s wiki to another customer\'s wiki is not followed', () => {
  const root = work();
  put(path.join(wikiOf(root, 'ACME'), 'ok.md'), 'ZSD0100\n');
  put(path.join(wikiOf(root, 'BETA'), 'secret.md'), 'ZSD0100 BETA secret\n');
  fs.symlinkSync(wikiOf(root, 'BETA'), path.join(wikiOf(root, 'ACME'), 'beta'), 'junction');
  const r = findWiki({ root, customer: 'ACME', query: 'ZSD0100' });
  assert.equal(r.isError, undefined, r.text); assert.equal(r.found, 1, r.text);
  assert.equal(r.text.includes('secret'), false, r.text);
});
