import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJsonAtomic, getSetting, setSetting } from '../src/store.mjs';

let dir;
let prev;
beforeEach(() => {
  prev = process.env.RAPIA_HOME;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-store-'));
  process.env.RAPIA_HOME = dir;
});
afterEach(() => {
  if (prev === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = prev;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('readJson returns fallback when file is missing', () => {
  assert.deepEqual(readJson(path.join(dir, 'none.json'), { a: 1 }), { a: 1 });
});

test('readJson throws a readable error on invalid JSON and on empty file', () => {
  const file = path.join(dir, 'bad.json');
  fs.writeFileSync(file, '{ broken');
  assert.throws(() => readJson(file, {}), (e) => e.message.includes(file) && e.message.includes('형식이 올바르지 않습니다'));
  fs.writeFileSync(file, '');
  assert.throws(() => readJson(file, {}), /형식이 올바르지 않습니다/);
});

test('writeJsonAtomic creates parent dirs, round-trips Korean, leaves no temp file', () => {
  const f = path.join(dir, 'a', 'b', 'c.json');
  writeJsonAtomic(f, { 이름: '가나다' });
  assert.deepEqual(readJson(f, null), { 이름: '가나다' });
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['c.json']);
});

test('getSetting returns defaults and setSetting persists', () => {
  assert.equal(getSetting('logKeepDays'), 14);
  assert.equal(getSetting('showToolsBeforeConnect'), false);
  assert.equal(getSetting('callTimeoutSec'), 600);
  assert.equal(getSetting('secondaryIdleMin'), 10);
  assert.equal(getSetting('verboseLog'), false);
  setSetting('verboseLog', true);
  assert.equal(getSetting('verboseLog'), true);
  assert.equal(getSetting('logKeepDays'), 14);
});
