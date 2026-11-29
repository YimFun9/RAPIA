import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setSetting } from '../src/store.mjs';
import { createApp, appendHistory, findApps } from '../src/workspace.mjs';
import { moveDataFile } from '../src/app-file.mjs';
import { findWiki } from '../src/wiki.mjs';
import { historyLangOf } from '../src/i18n/formats.mjs';

const HANGUL = /[가-힣]/;

let saved;
let tmp;
let n = 0;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-i18n-files-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

const lang = (l) => setSetting('uiLanguage', l);
const work = () => { const r = path.join(tmp, `work${++n}`); fs.mkdirSync(r); return r; };
const read = (root, folder, file) => fs.readFileSync(path.join(root, 'Dev', folder, file), 'utf8');
const put = (file, content) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };

test('en: a new app folder has English README header, sections and history', () => {
  lang('en');
  const root = work();
  const r = createApp({ root, customer: 'ACME', name: 'Sales', programIds: ['ZSD0100'], package: 'ZSD' });
  assert.equal(r.isError, undefined, r.text);
  assert.doesNotMatch(r.text, HANGUL);
  const readme = read(root, 'ACME-Sales', 'README.md');
  for (const line of ['- Customer: ACME', '- Program ID: ZSD0100', '- Package: ZSD', '- History file: HISTORY.md', '## Purpose', '## How to use']) {
    assert.ok(readme.includes(line), line);
  }
  assert.doesNotMatch(readme, HANGUL);
  const hist = read(root, 'ACME-Sales', 'HISTORY.md');
  assert.equal(hist.split('\n')[0], '# Change history');
  assert.doesNotMatch(hist, HANGUL);
  const h = appendHistory({ root, folder: 'Dev/ACME-Sales', title: 'T', what: 'w', why: 'y', date: '2026-11-29' });
  assert.doesNotMatch(h.text, HANGUL);
  assert.match(read(root, 'ACME-Sales', 'HISTORY.md'), /- What: w\n- Why: y\n- CTS: none\n- Objects: none/);
  const bad = createApp({ root, customer: 'ACME', name: 'Sales', programIds: [] });
  assert.equal(bad.isError, true);
  assert.doesNotMatch(bad.text, HANGUL);
});

test('history appended in the file\'s language', () => {
  const root = work();
  lang('ko');
  createApp({ root, customer: 'ACME', name: 'KoApp', programIds: ['ZSD0100'] });
  lang('en');
  createApp({ root, customer: 'ACME', name: 'EnApp', programIds: ['ZSD0200'] });
  assert.equal(appendHistory({ root, folder: 'Dev/ACME-KoApp', title: 'T', what: 'w', why: 'y', date: '2026-11-29' }).isError, undefined);
  const ko = read(root, 'ACME-KoApp', 'HISTORY.md');
  assert.match(ko, /- 무엇을: w\n- 왜: y\n- CTS: 없음\n- 오브젝트: 없음/);
  assert.equal(historyLangOf(ko), 'ko');
  lang('ko');
  assert.equal(appendHistory({ root, folder: 'Dev/ACME-EnApp', title: 'T', what: 'w', why: 'y', date: '2026-11-29' }).isError, undefined);
  const en = read(root, 'ACME-EnApp', 'HISTORY.md');
  assert.match(en, /- What: w\n- Why: y\n- CTS: none\n- Objects: none/);
  assert.equal(historyLangOf(en), 'en');
  // A file with neither title nor entries follows the current language.
  put(path.join(root, 'Dev', 'ACME-KoApp', 'CHANGELOG.md'), '');
  fs.rmSync(path.join(root, 'Dev', 'ACME-KoApp', 'HISTORY.md'));
  appendHistory({ root, folder: 'Dev/ACME-KoApp', title: 'T', what: 'w', why: 'y', date: '2026-11-29' });
  assert.match(read(root, 'ACME-KoApp', 'CHANGELOG.md'), /- 무엇을: w/);
  lang('en');
  put(path.join(root, 'Dev', 'ACME-KoApp', 'CHANGELOG.md'), '');
  appendHistory({ root, folder: 'Dev/ACME-KoApp', title: 'T2', what: 'w2', why: 'y', date: '2026-11-29' });
  assert.match(read(root, 'ACME-KoApp', 'CHANGELOG.md'), /- What: w2/);
  assert.equal(historyLangOf('nothing here'), null);
  // A byte order mark and CRLF line ends do not hide the title.
  assert.equal(historyLangOf('﻿# Change history\r\n'), 'en');
  assert.equal(historyLangOf('﻿# 변경 이력\r\n'), 'ko');
});

test('folders of either language are found and linked by their header', () => {
  const root = work();
  lang('ko');
  createApp({ root, customer: 'ACME', name: 'KoApp', programIds: ['ZSD0100'] });
  lang('en');
  createApp({ root, customer: 'BETA', name: 'EnApp', programIds: ['ZSD0100'] });
  for (const l of ['ko', 'en']) {
    lang(l);
    const r = findApps({ root, query: 'ZSD0100' });
    assert.equal(r.found, 2, r.text);
    assert.match(r.text, l === 'ko' ? /^앱 폴더 2개/ : /^2 app folder\(s\)/);
    assert.ok(r.text.includes('ACME-KoApp'), r.text);
    assert.ok(r.text.includes('BETA-EnApp'), r.text);
    // Linked by the header in both languages: the same customer is refused, whether the existing header is Korean (ACME) or English (BETA).
    for (const customer of ['ACME', 'BETA']) {
      const dup = createApp({ root, customer, name: `Dup${l}`, programIds: ['ZSD0100'] });
      assert.equal(dup.isError, true, `${customer}: ${dup.text}`);
    }
  }
});

test('app file reads the customer from an English header', () => {
  lang('en');
  const root = work();
  createApp({ root, customer: 'ACME', name: 'Sales', programIds: ['ZSD0100'] });
  const src = path.join(root, 'drop', 'result.xlsx');
  put(src, 'DATA');
  const r = moveDataFile({ root, folder: 'Dev/ACME-Sales', source: src, env: 'qa', content: 'plant', date: '2026-11-20' });
  assert.equal(r.isError, undefined, r.text);
  assert.ok(fs.existsSync(path.join(root, 'Dev', 'ACME-Sales', 'data', '[ACME]-QA-plant-2026-11-20.xlsx')));
  const bad = moveDataFile({ root, folder: 'Dev/ACME-Sales', source: path.join(root, 'none.xlsx'), env: 'qa', content: 'x' });
  assert.equal(bad.isError, true);
  assert.doesNotMatch(bad.text, HANGUL);
});

test('en: wiki and workspace answers have no Hangul', () => {
  lang('en');
  const root = work();
  const answers = [];
  answers.push(findApps({ root, query: '' }).text);
  fs.mkdirSync(path.join(root, 'Dev'));
  answers.push(findApps({ root, query: '' }).text, findApps({ root, query: 'nothing' }).text);
  answers.push(findWiki({ root, customer: 'ACME' }).text, findWiki({ root }).text);
  put(path.join(root, 'Dev', 'Openwiki', 'BETA', 'x.md'), 'x');
  answers.push(findWiki({ root, customer: 'ACME' }).text);
  put(path.join(root, 'Dev', 'Openwiki', 'ACME', 'x.md'), 'x');
  answers.push(findWiki({ root, customer: 'ACME' }).text);
  put(path.join(root, 'Dev', 'Openwiki', 'ACME', 'openwiki', 'a.md'), 'ZSD0100 here\n');
  answers.push(findWiki({ root, customer: 'ACME' }).text, findWiki({ root, customer: 'ACME', query: 'zsd0100' }).text, findWiki({ root, customer: 'ACME', query: 'none' }).text);
  createApp({ root, customer: 'ACME', name: 'Sales', programIds: ['ZSD0100'] });
  answers.push(findApps({ root, query: 'ZSD0100' }).text, findApps({ root, query: '' }).text);
  for (const a of answers) assert.doesNotMatch(a, HANGUL, a);
  assert.match(answers[3], /^There is no wiki for customer ACME/);
  assert.match(answers[8], /\(1 lines\)/); // the one page has one line with the word
});

test('label() picks a README header label by language', async () => {
  const { label, README_LABELS } = await import('../src/i18n/formats.mjs');
  for (const key of Object.keys(README_LABELS)) {
    assert.equal(label(key, 'ko'), README_LABELS[key][0]);
    assert.equal(label(key, 'en'), README_LABELS[key][1]);
  }
  assert.equal(label('customer', 'en'), 'Customer');
  assert.equal(label('programIds', 'ko'), '프로그램 ID');
  assert.throws(() => label('nope', 'en'));
});

test('appendHistory without arguments answers with an error, not an exception', () => {
  lang('en');
  for (const args of [undefined, null, {}]) {
    const r = appendHistory(args);
    assert.equal(r.isError, true);
    assert.doesNotMatch(r.text, HANGUL);
  }
});
