import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dataPath } from './paths.mjs';
import os from 'node:os';
import path from 'node:path';
import { clearAuthFailures, checkId } from './authguard.mjs';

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

/** Run a DPAPI script. Data goes through stdin only; the script text holds no secret. */
function runPs(script, inputB64, failMsg) {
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

export function setSecret(id, value) {
  checkId(id);
  if (typeof value !== 'string' || value === '') throw new Error('비밀번호 값이 올바르지 않습니다.');
  const dir = dataPath('secrets');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (secretBackend() === 'dpapi') {
    const enc = runPs(PS_PROTECT, Buffer.from(value, 'utf8').toString('base64'), '비밀번호를 암호화하지 못했습니다.');
    writeFileAtomic(secretFile(id), enc, 0o600);
  } else {
    fs.chmodSync(dir, 0o700);
    writeFileAtomic(secretFile(id), value, 0o600);
  }
  clearAuthFailures(id);
}

export function getSecret(id) {
  checkId(id);
  let text;
  try {
    text = fs.readFileSync(secretFile(id), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  if (secretBackend() === 'dpapi') {
    const plain = runPs(PS_UNPROTECT, text.trim(), '저장된 비밀번호를 복호화하지 못했습니다.');
    return Buffer.from(plain, 'base64').toString('utf8');
  }
  return text;
}

export function deleteSecret(id) {
  checkId(id);
  fs.rmSync(secretFile(id), { force: true });
}
