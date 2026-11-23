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

// --- Final review: I6 (reserve before the attempt), M5 (wrong shapes are blocked) ---

test('I6: reserveAttempt gives at most two attempts; release and clear give them back', async () => {
  const { reserveAttempt, releaseAttempt } = await import('../src/authguard.mjs');
  const id = '0a1b2c3d';
  assert.deepEqual(reserveAttempt(id), { ok: true }); assert.deepEqual(reserveAttempt(id), { ok: true });
  assert.deepEqual(reserveAttempt(id), { ok: false }); assert.equal(isAuthBlocked(id), true);
  releaseAttempt(id); assert.equal(isAuthBlocked(id), false);
  assert.deepEqual(reserveAttempt(id), { ok: true }); assert.deepEqual(reserveAttempt(id), { ok: false });
  clearAuthFailures(id); assert.deepEqual(reserveAttempt(id), { ok: true });
  releaseAttempt(id); releaseAttempt(id); releaseAttempt(id);
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[id], undefined);
  assert.equal(fs.existsSync(dataPath('state', 'auth-fail.json.lock')), false);
});

test('I6: separate processes reserving at the same moment never get more than two attempts', async () => {
  const { spawn } = await import('node:child_process');
  const url = new URL('../src/authguard.mjs', import.meta.url).href;
  const code = `import { reserveAttempt } from ${JSON.stringify(url)}; process.stdout.write(JSON.stringify(reserveAttempt('0a1b2c3d')));`;
  const run = () => new Promise((resolve) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, RAPIA_HOME: dir } });
    let out = ''; p.stdout.on('data', (c) => { out += c; }); p.on('close', () => resolve(out));
  });
  const outs = await Promise.all(Array.from({ length: 8 }, run));
  assert.equal(outs.filter((o) => o === '{"ok":true}').length, 2, outs.join(' '));
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})['0a1b2c3d'].count, 2);
});

test('I6: a stale lock left by a dead process is removed', async () => {
  const { reserveAttempt } = await import('../src/authguard.mjs');
  fs.mkdirSync(dataPath('state'), { recursive: true });
  const lock = dataPath('state', 'auth-fail.json.lock'); fs.writeFileSync(lock, '999999');
  const old = new Date(Date.now() - 60_000); fs.utimesSync(lock, old, old);
  assert.deepEqual(reserveAttempt('0a1b2c3d'), { ok: true });
});

test('M5: a state file of the wrong shape counts as blocked, not as zero', async () => {
  const { reserveAttempt } = await import('../src/authguard.mjs');
  const f = dataPath('state', 'auth-fail.json'); fs.mkdirSync(dataPath('state'), { recursive: true });
  for (const bad of ['[]', '[{"count":0}]', '{"0a1b2c3d":{"count":"x"}}', '{"0a1b2c3d":5}', '{"0a1b2c3d":{"count":-1}}', 'null', '7']) {
    fs.writeFileSync(f, bad);
    assert.equal(isAuthBlocked('0a1b2c3d'), true, bad); assert.deepEqual(reserveAttempt('0a1b2c3d'), { ok: false }, bad);
  }
});

// --- Follow-up: I (lock robustness) ---

/** Replaces fs.writeFileSync so that creating the lock file fails with code for the first `times` tries. */
function failLockCreate(code, times) {
  const orig = fs.writeFileSync;
  let left = times;
  fs.writeFileSync = function patched(f, ...rest) {
    if (String(f).endsWith('.lock') && left > 0) {
      left--;
      const e = new Error(`${code}: lock busy`); e.code = code; throw e;
    }
    return orig.call(this, f, ...rest);
  };
  return () => { fs.writeFileSync = orig; };
}

test('I: creating the lock file retries on EPERM, EBUSY and EACCES as on EEXIST', async () => {
  const { reserveAttempt, releaseAttempt } = await import('../src/authguard.mjs');
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const restore = failLockCreate(code, 2);
    try { assert.deepEqual(reserveAttempt('0a1b2c3d'), { ok: true }, code); } finally { restore(); }
    releaseAttempt('0a1b2c3d');
  }
});

test('I: a lock that keeps failing with EPERM gives up within the bounded wait', async () => {
  const { reserveAttempt } = await import('../src/authguard.mjs');
  const restore = failLockCreate('EPERM', Infinity);
  try { assert.throws(() => reserveAttempt('0a1b2c3d'), /잠그지 못했습니다/); } finally { restore(); }
});
