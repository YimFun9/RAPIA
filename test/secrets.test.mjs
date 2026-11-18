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

test('rejects empty and non-string values before touching disk', () => {
  assert.throws(() => setSecret('0a1b2c3d', ''), /비밀번호/);
  assert.throws(() => setSecret('0a1b2c3d', null), /비밀번호/);
  assert.equal(fs.existsSync(dataPath('secrets')), false);
});

test('a planted powershell.exe in the working folder is not used', { skip: process.platform !== 'win32' }, () => {
  const planted = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-plant-'));
  fs.writeFileSync(path.join(planted, 'powershell.exe'), 'junk');
  const cwd = process.cwd();
  try {
    process.chdir(planted);
    setSecret('0a1b2c3d', 'safe-value');
    assert.equal(getSecret('0a1b2c3d'), 'safe-value');
  } finally {
    process.chdir(cwd);
    fs.rmSync(planted, { recursive: true, force: true });
  }
});

test('setSecret succeeds even when the guard state file is corrupt', () => {
  fs.mkdirSync(dataPath('state'), { recursive: true });
  fs.writeFileSync(dataPath('state', 'auth-fail.json'), '{not json');
  setSecret('0a1b2c3d', 'v');
  assert.deepEqual(readJson(dataPath('state', 'auth-fail.json'), null), {});
});

test('the PowerShell path falls back to C:\\Windows when SystemRoot is unset', async () => {
  const { powershellPath } = await import('../src/secrets.mjs');
  assert.equal(powershellPath({}), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(powershellPath({ SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
});

// --- Final review: I1 (binding), M6 (hasSecret, self-test) ---

test('I1: the stored secret carries the url and user it was registered for', async () => {
  const { getSecretRecord } = await import('../src/secrets.mjs');
  setSecret('0a1b2c3d', 'pw-1', { url: 'https://a.example.invalid', user: 'u@example.invalid' });
  assert.deepEqual(getSecretRecord('0a1b2c3d'), { password: 'pw-1', url: 'https://a.example.invalid', user: 'u@example.invalid' });
  assert.equal(getSecret('0a1b2c3d'), 'pw-1');
  setSecret('0a1b2c3d', 'pw-2');
  assert.deepEqual(getSecretRecord('0a1b2c3d'), { password: 'pw-2', url: null, user: null });
  assert.equal(getSecretRecord('ffffffff'), null);
});

test('I1: an old plain-password blob decodes as binding unknown', async () => {
  const { decodeSecret, encodeSecret } = await import('../src/secrets.mjs');
  assert.deepEqual(decodeSecret('old-plain-pw'), { password: 'old-plain-pw', url: null, user: null });
  const enc = encodeSecret('p "x"\n', { url: 'https://a.example.invalid', user: 'u' });
  assert.deepEqual(decodeSecret(enc), { password: 'p "x"\n', url: 'https://a.example.invalid', user: 'u' });
  assert.equal(decodeSecret('rapia-secret-v2\n{broken').url, null);
});

test('M6: hasSecret checks existence without decrypting; the self-test leaves no file and never clears login failures', async () => {
  const { hasSecret, secretSelfTest } = await import('../src/secrets.mjs');
  assert.equal(hasSecret('0a1b2c3d'), false);
  setSecret('0a1b2c3d', 'x');
  assert.equal(hasSecret('0a1b2c3d'), true);
  fs.writeFileSync(dataPath('secrets', fs.readdirSync(dataPath('secrets'))[0]), 'not decryptable');
  assert.equal(hasSecret('0a1b2c3d'), true);
  recordAuthFailure('11111111'); recordAuthFailure('11111111');
  assert.equal(secretSelfTest(), true);
  assert.equal(isAuthBlocked('11111111'), true);
  assert.deepEqual(fs.readdirSync(dataPath('secrets')).length, 1);
});
