import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataPath } from '../src/paths.mjs';
import { readJson } from '../src/store.mjs';
import { setSecret, getSecret, deleteSecret, secretBackend } from '../src/secrets.mjs';
import { recordAuthFailure, isAuthBlocked } from '../src/authguard.mjs';

let prev;
let dir;
test.beforeEach(() => {
  prev = process.env.RAPIA_HOME;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-sec-'));
  process.env.RAPIA_HOME = dir;
});
test.afterEach(() => {
  if (prev === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = prev;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('backend matches platform', () => {
  assert.equal(secretBackend(), process.platform === 'win32' ? 'dpapi' : 'file');
});

test('round-trips a password with quotes, dollar, ampersand, spaces and Korean', () => {
  const v = 'p@ss "word" \'q\' $1 &한글 끝';
  setSecret('0a1b2c3d', v);
  assert.equal(getSecret('0a1b2c3d'), v);
});

test('getSecret returns null when missing; deleteSecret is idempotent', () => {
  assert.equal(getSecret('ffffffff'), null);
  deleteSecret('ffffffff');
  deleteSecret('ffffffff');
});

test('deleteSecret removes a stored value', () => {
  setSecret('0a1b2c3d', 'x');
  deleteSecret('0a1b2c3d');
  assert.equal(getSecret('0a1b2c3d'), null);
});

test('stored file does not contain the plain value on Windows', { skip: process.platform !== 'win32' }, () => {
  setSecret('0a1b2c3d', 'plain-marker-123');
  assert.equal(fs.readFileSync(dataPath('secrets', '0a1b2c3d.dpapi'), 'utf8').includes('plain-marker-123'), false);
});

test('file backend uses mode 600', { skip: process.platform === 'win32' }, () => {
  setSecret('0a1b2c3d', 'x');
  assert.equal(fs.statSync(dataPath('secrets', '0a1b2c3d.key')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dataPath('secrets')).mode & 0o777, 0o700);
});

test('rejects ids that are not 8 hex chars', () => {
  assert.throws(() => setSecret('../x', 'v'));
  assert.throws(() => getSecret('abc'));
  assert.throws(() => deleteSecret('ABCDEFGH'));
});

test('setting a new password clears the block', () => {
  recordAuthFailure('0a1b2c3d');
  recordAuthFailure('0a1b2c3d');
  assert.equal(isAuthBlocked('0a1b2c3d'), true);
  setSecret('0a1b2c3d', 'new');
  assert.equal(isAuthBlocked('0a1b2c3d'), false);
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})['0a1b2c3d'], undefined);
});
