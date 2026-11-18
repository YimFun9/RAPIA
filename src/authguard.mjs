// Login-failure accounting per system, shared by every relay process and the terminal command through
// state/auth-fail.json. An attempt is reserved before it is made (under a short exclusive lock file), so the
// attempts that are reserved or have failed never exceed MAX_AUTH_FAILURES, however many processes try at once.
import fs from 'node:fs';
import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic } from './store.mjs';

export const MAX_AUTH_FAILURES = 2;

const ID_RE = /^[0-9a-f]{8}$/;
const NETWORK_RE = /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|no such host|connection refused|i\/o timeout|certificate|x509|dial tcp/i;

const LOCK_WAIT_MS = 500; // how long to wait for another process's lock
const LOCK_STALE_MS = 5000; // a lock older than this was left by a process that died
const LOCK_RETRY_MS = 20;
const LOCK_BUSY_CODES = ['EPERM', 'EBUSY', 'EACCES'];

export function checkId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('시스템 ID 형식이 올바르지 않습니다.');
}

function stateFile() {
  return dataPath('state', 'auth-fail.json');
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Run fn holding the state lock (a file created with wx). Throws when the lock cannot be had in time. */
function withStateLock(fn) {
  const lock = `${stateFile()}.lock`;
  fs.mkdirSync(dataPath('state'), { recursive: true });
  const end = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch (e) {
      // On Windows a lock file being deleted by another process can give EPERM, EBUSY or EACCES: wait as for EEXIST.
      if (LOCK_BUSY_CODES.includes(e.code)) {
        if (Date.now() > end) throw new Error('로그인 실패 기록(state/auth-fail.json)을 잠그지 못했습니다.');
        sleepSync(LOCK_RETRY_MS);
        continue;
      }
      if (e.code !== 'EEXIST') throw e;
    }
    let stale = false;
    try { stale = Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS; } catch { continue; } // released meanwhile
    if (stale) {
      try { fs.rmSync(lock, { force: true }); } catch { /* another process removed it */ }
      continue;
    }
    if (Date.now() > end) throw new Error('로그인 실패 기록(state/auth-fail.json)을 잠그지 못했습니다.');
    sleepSync(LOCK_RETRY_MS);
  }
  try {
    return fn();
  } finally {
    try { fs.rmSync(lock, { force: true }); } catch { /* ignore */ }
  }
}

/** The state file's value; throws when it is not valid JSON. */
function loadRaw() {
  return readJson(stateFile(), {});
}

/**
 * The failure count of one system in the state. A state or an entry of the wrong shape (an array, a count that is
 * not a non-negative number) is Infinity: it counts as blocked, never as zero.
 */
function countIn(data, id) {
  if (!isPlainObject(data)) return Infinity;
  if (!Object.hasOwn(data, id)) return 0;
  const entry = data[id];
  if (!isPlainObject(entry)) return Infinity;
  const c = entry.count;
  return typeof c === 'number' && Number.isFinite(c) && c >= 0 ? c : Infinity;
}

/** The current count (Infinity for a wrong shape). Throws when the file is not valid JSON. */
export function authFailureCount(id) {
  checkId(id);
  return countIn(loadRaw(), id);
}

/**
 * Reserve one login attempt before it is made: below MAX_AUTH_FAILURES the count goes up by one and ok is true.
 * After the attempt: success -> clearAuthFailures, a failure that is not a rejected login -> releaseAttempt,
 * a rejected login -> nothing (the reservation stays as the failure). Throws when the state cannot be read or locked.
 * @returns {{ ok: boolean }}
 */
export function reserveAttempt(id) {
  checkId(id);
  return withStateLock(() => {
    const data = loadRaw();
    const count = countIn(data, id);
    if (count >= MAX_AUTH_FAILURES) return { ok: false };
    data[id] = { count: count + 1, lastAt: new Date().toISOString() };
    writeJsonAtomic(stateFile(), data);
    return { ok: true };
  });
}

/** Give a reserved attempt back (never below zero). A state of the wrong shape is left as it is. */
export function releaseAttempt(id) {
  checkId(id);
  withStateLock(() => {
    const data = loadRaw();
    const count = countIn(data, id);
    if (!Number.isFinite(count) || count === 0) return;
    if (count <= 1) delete data[id];
    else data[id] = { ...data[id], count: count - 1 };
    writeJsonAtomic(stateFile(), data);
  });
}

/** Add one consecutive failure for the system and return the new count. Throws for a state of the wrong shape. */
export function recordAuthFailure(id) {
  checkId(id);
  return withStateLock(() => {
    const data = loadRaw();
    const count = countIn(data, id);
    if (!Number.isFinite(count)) throw new Error('로그인 실패 기록(state/auth-fail.json)의 형식이 올바르지 않습니다.');
    data[id] = { count: count + 1, lastAt: new Date().toISOString() };
    writeJsonAtomic(stateFile(), data);
    return count + 1;
  });
}

/** Clear the system's failures. A corrupt or wrong-shaped state file is replaced by an empty one. */
export function clearAuthFailures(id) {
  checkId(id);
  withStateLock(() => {
    let data;
    try {
      data = loadRaw();
    } catch {
      data = null;
    }
    if (!isPlainObject(data)) {
      writeJsonAtomic(stateFile(), {});
      return;
    }
    if (!Object.hasOwn(data, id)) return;
    delete data[id];
    writeJsonAtomic(stateFile(), data);
  });
}

/** True at MAX_AUTH_FAILURES or more, and for a state of the wrong shape. Throws when the file is not valid JSON. */
export function isAuthBlocked(id) {
  return authFailureCount(id) >= MAX_AUTH_FAILURES;
}

/** True when the error text looks like a network or certificate problem, not a login rejection. */
export function isNetworkError(text) {
  return NETWORK_RE.test(String(text));
}
