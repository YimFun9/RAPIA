import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataPath } from '../src/paths.mjs';
import { readJson } from '../src/store.mjs';
import { MAX_AUTH_FAILURES, recordAuthFailure, clearAuthFailures, isAuthBlocked, isNetworkError } from '../src/authguard.mjs';

let prev;
let dir;
test.beforeEach(() => {
  prev = process.env.RAPIA_HOME;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-ag-'));
  process.env.RAPIA_HOME = dir;
});
test.afterEach(() => {
  if (prev === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = prev;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('blocked after two consecutive failures, cleared by clearAuthFailures', () => {
  assert.equal(MAX_AUTH_FAILURES, 2);
  assert.equal(isAuthBlocked('0a1b2c3d'), false);
  assert.equal(recordAuthFailure('0a1b2c3d'), 1);
  assert.equal(isAuthBlocked('0a1b2c3d'), false);
  assert.equal(recordAuthFailure('0a1b2c3d'), 2);
  assert.equal(isAuthBlocked('0a1b2c3d'), true);
  clearAuthFailures('0a1b2c3d');
  assert.equal(isAuthBlocked('0a1b2c3d'), false);
});

test('the block is on disk and per system', () => {
  recordAuthFailure('0a1b2c3d');
  recordAuthFailure('0a1b2c3d');
  const saved = readJson(dataPath('state', 'auth-fail.json'), {});
  assert.equal(saved['0a1b2c3d'].count, 2);
  assert.equal(typeof saved['0a1b2c3d'].lastAt, 'string');
  assert.equal(isAuthBlocked('11111111'), false);
});

test('clearing one system keeps the others', () => {
  recordAuthFailure('0a1b2c3d');
  recordAuthFailure('11111111');
  clearAuthFailures('0a1b2c3d');
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})['11111111'].count, 1);
  clearAuthFailures('22222222');
});

test('rejects ids that are not 8 hex chars', () => {
  assert.throws(() => recordAuthFailure('../x'));
  assert.throws(() => isAuthBlocked('abc'));
});

test('isNetworkError', () => {
  assert.equal(isNetworkError('dial tcp: lookup x: no such host'), true);
  assert.equal(isNetworkError('x509: certificate signed by unknown authority'), true);
  assert.equal(isNetworkError('SAML login failed: invalid credentials'), false);
});

test('corrupt state: clear recovers, record and isBlocked fail closed', () => {
  fs.mkdirSync(dataPath('state'), { recursive: true });
  const f = dataPath('state', 'auth-fail.json');
  fs.writeFileSync(f, '{not json');
  assert.throws(() => isAuthBlocked('0a1b2c3d'));
  assert.throws(() => recordAuthFailure('0a1b2c3d'));
  clearAuthFailures('0a1b2c3d');
  assert.deepEqual(readJson(f, null), {});
});
