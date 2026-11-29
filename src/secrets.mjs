import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { dataPath } from './paths.mjs';
import os from 'node:os';
import path from 'node:path';
import { clearAuthFailures, checkId } from './authguard.mjs';
import { t } from './i18n/index.mjs';

const PS_COMMON = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
  '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());';
const PS_PROTECT = PS_COMMON +
  '$r=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);' +
  '[Console]::Out.Write([Convert]::ToBase64String($r))';
const PS_UNPROTECT = PS_COMMON +
  '$r=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);' +
  '[Console]::Out.Write([Convert]::ToBase64String($r))';

export function secretBackend() {
  return process.platform === 'win32' ? 'dpapi' : 'file';
}

function secretFile(id) {
  return dataPath('secrets', `${id}.${secretBackend() === 'dpapi' ? 'dpapi' : 'key'}`);
}

/** Absolute path of Windows PowerShell 5.1 under SystemRoot of env (C:\Windows when it is unset). */
export function powershellPath(env = process.env) {
  return path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * Run a Windows PowerShell script (DPAPI here, the user Path in shim.mjs). Data goes through stdin only; the script
 * text holds no secret. Returns the trimmed output; throws failMsg on any failure or an empty output.
 */
export function runPowerShell(script, inputB64, failMsg) {
  // Absolute path and a neutral cwd: a bare name could resolve to a planted file in the working folder.
  const exe = powershellPath();
  if (!fs.existsSync(exe)) throw new Error(failMsg);
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: os.tmpdir(),
    input: inputB64,
    encoding: 'utf8',
    windowsHide: true,
  });
  const out = (r.stdout || '').trim();
  if (r.error || r.status !== 0 || !out) throw new Error(failMsg);
  return out;
}

/**
 * Like runPowerShell, but without blocking the event loop (so the terminal can show progress meanwhile).
 * Resolves the trimmed output; rejects with failMsg on any failure or an empty output.
 */
export function runPowerShellAsync(script, input, failMsg) {
  return new Promise((resolve, reject) => {
    const exe = powershellPath();
    if (!fs.existsSync(exe)) { reject(new Error(failMsg)); return; }
    let child;
    try {
      child = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { cwd: os.tmpdir(), windowsHide: true });
    } catch {
      reject(new Error(failMsg));
      return;
    }
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.resume();
    child.on('error', () => reject(new Error(failMsg)));
    child.on('close', (code) => {
      const text = out.trim();
      if (code !== 0 || !text) reject(new Error(failMsg)); else resolve(text);
    });
    child.stdin.on('error', () => { /* reported by close */ });
    child.stdin.end(input ?? '');
  });
}

function writeFileAtomic(file, text, mode) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// The protected text holds the password and the url and user it was registered for. A text without this marker
// is an old plain password: its binding is unknown (url and user null), and a connect refuses it.
const SECRET_MARK = 'rapia-secret-v2\n';

const bound = (v) => (typeof v === 'string' ? v : null);

/** The text that is protected and stored: the marker and a JSON body. */
export function encodeSecret(password, binding) {
  return SECRET_MARK + JSON.stringify({ password, url: bound(binding?.url), user: bound(binding?.user) });
}

/** @returns {{ password: string, url: string | null, user: string | null }} */
export function decodeSecret(text) {
  if (!text.startsWith(SECRET_MARK)) return { password: text, url: null, user: null };
  try {
    const o = JSON.parse(text.slice(SECRET_MARK.length));
    if (o && typeof o.password === 'string') return { password: o.password, url: bound(o.url), user: bound(o.user) };
  } catch { /* fall through */ }
  return { password: text, url: null, user: null };
}

function protect(plain) {
  return runPowerShell(PS_PROTECT, Buffer.from(plain, 'utf8').toString('base64'), t('setup.encryptFailed'));
}

function protectAsync(plain) {
  return runPowerShellAsync(PS_PROTECT, Buffer.from(plain, 'utf8').toString('base64'), t('setup.encryptFailed'));
}

async function unprotectAsync(stored) {
  return Buffer.from(await runPowerShellAsync(PS_UNPROTECT, stored.trim(), t('setup.decryptFailed')), 'base64').toString('utf8');
}

function unprotect(stored) {
  return Buffer.from(runPowerShell(PS_UNPROTECT, stored.trim(), t('setup.decryptFailed')), 'base64').toString('utf8');
}

function ensureDir() {
  const dir = dataPath('secrets');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (secretBackend() !== 'dpapi') fs.chmodSync(dir, 0o700);
  return dir;
}

/**
 * Store the password of a system, bound to the url and user it is meant for (binding: { url, user }). Without a
 * binding the password is stored unbound and a connect refuses it. Clears the system's login failures.
 */
export function setSecret(id, value, binding = null) {
  checkId(id);
  if (typeof value !== 'string' || value === '') throw new Error(t('setup.secretBad'));
  ensureDir();
  const plain = encodeSecret(value, binding);
  writeFileAtomic(secretFile(id), secretBackend() === 'dpapi' ? protect(plain) : plain, 0o600);
  clearAuthFailures(id);
}

/** setSecret without blocking the event loop (the terminal command shows progress while PowerShell runs). */
export async function setSecretAsync(id, value, binding = null) {
  checkId(id);
  if (typeof value !== 'string' || value === '') throw new Error(t('setup.secretBad'));
  ensureDir();
  const plain = encodeSecret(value, binding);
  writeFileAtomic(secretFile(id), secretBackend() === 'dpapi' ? await protectAsync(plain) : plain, 0o600);
  clearAuthFailures(id);
}

/** The stored password with its binding, or null when none is stored. Decrypts. */
export function getSecretRecord(id) {
  checkId(id);
  let text;
  try {
    text = fs.readFileSync(secretFile(id), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  return decodeSecret(secretBackend() === 'dpapi' ? unprotect(text) : text);
}

/** The stored password, or null. */
export function getSecret(id) {
  const r = getSecretRecord(id);
  return r ? r.password : null;
}

/** True when a password file exists for the system. Decrypts nothing. */
export function hasSecret(id) {
  checkId(id);
  return fs.existsSync(secretFile(id));
}

/**
 * Round trip of the storage method without touching any system's password or login-failure state: on Windows
 * protect and unprotect in memory, elsewhere a 600 file in the secrets folder that is removed again.
 * @returns {true} throws with the reason on failure
 */
export function secretSelfTest() {
  const value = `rapia-self-test-${crypto.randomBytes(4).toString('hex')}`;
  if (secretBackend() === 'dpapi') {
    if (unprotect(protect(value)) !== value) throw new Error(t('setup.roundTripDiffers'));
    return true;
  }
  const file = path.join(ensureDir(), `self-test.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    writeFileAtomic(file, value, 0o600);
    if (fs.readFileSync(file, 'utf8') !== value) throw new Error(t('setup.roundTripDiffers'));
  } finally {
    fs.rmSync(file, { force: true });
  }
  return true;
}

/** secretSelfTest without blocking the event loop. */
export async function secretSelfTestAsync() {
  if (secretBackend() !== 'dpapi') return secretSelfTest();
  const value = `rapia-self-test-${crypto.randomBytes(4).toString('hex')}`;
  if ((await unprotectAsync(await protectAsync(value))) !== value) throw new Error(t('setup.roundTripDiffers'));
  return true;
}

export function deleteSecret(id) {
  checkId(id);
  fs.rmSync(secretFile(id), { force: true });
}
