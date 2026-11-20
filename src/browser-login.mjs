// Browser login for a cookie-auth system: vsp opens a browser window, the user signs in there (second factor
// included), and the session vsp captured is turned into the system's cookie file. Nothing changes in how the
// system connects afterwards: it stays a cookie system. Cookie values are never printed or logged here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { dataPath } from './paths.mjs';
import { vspEnv } from './vsp-launch.mjs';
import { hostOf } from './cookie-paste.mjs';

/** How long the user has in the browser window, as vsp reads it and in milliseconds. */
export const LOGIN_BUDGET = '10m';
export const LOGIN_BUDGET_MS = 10 * 60 * 1000;
// vsp tries a silent capture (45 s) before the window on a refresh, and needs time to start the browser.
const RUN_LIMIT_MS = LOGIN_BUDGET_MS + 120 * 1000;
/** A lock file older than this belongs to a run that did not end normally and is taken over. */
export const LOCK_STALE_MS = 15 * 60 * 1000;
// Written into the profile folder after a successful capture: only then is a silent refresh worth trying.
const MARKER = '.rapia-login-ok';
const PROFILE_PREFIX = 'profile-';

/** The name vsp knows the system by: only characters vsp keeps unchanged in its cache file name. */
export function ssoName(system) {
  return `rapia-${String(system.id).replace(/[^A-Za-z0-9]/g, '')}`;
}

/**
 * Folder of the browser profile. Systems of one customer share it, so a sign-in for one of them can carry over to
 * the next (they usually share the identity provider); a system without a customer has its own.
 */
export function profileKey(system) {
  const customer = String(system.customer || '').trim().toLowerCase();
  const basis = customer ? `customer:${customer}` : `system:${system.id}`;
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 12);
}

export function profileDir(system) {
  return dataPath('browser', `${PROFILE_PREFIX}${profileKey(system)}`);
}

/** The lock file next to a profile folder: one login at a time per profile. */
export function lockFile(system) {
  return `${profileDir(system)}.lock`;
}

/** True when an earlier login with this system's profile captured a session. */
export function hasLoggedIn(system) {
  return fs.existsSync(path.join(profileDir(system), MARKER));
}

/** Folder vsp runs in for one login: it holds only the generated .vsp.json. */
export function workDir(system) {
  return dataPath('browser', `run-${String(system.id).replace(/[^A-Za-z0-9]/g, '')}`);
}

/** Where vsp caches the captured session (its own fixed place under the home folder). */
export function vspCacheFile(system, home = os.homedir()) {
  return path.join(home, '.vsp', 'sso', `${ssoName(system)}.json`);
}

/** The .vsp.json text for one system: address, client and the browser settings. No secret is in it. */
export function buildVspConfig(system) {
  return JSON.stringify({
    systems: {
      [ssoName(system)]: {
        url: system.url,
        client: system.client,
        auth: 'sso',
        // Forward slashes: vsp reads the path as given and they need no escaping.
        sso: { profile: profileDir(system).replace(/\\/g, '/'), interactive_timeout: LOGIN_BUDGET },
      },
    },
  }, null, 2) + '\n';
}

/**
 * The cookies of a vsp session cache as Netscape cookie file text for the system's host.
 * @returns {string} '' when the cache has no cookies
 */
export function cacheToCookieText(cacheText, system) {
  let data;
  try { data = JSON.parse(cacheText); } catch { return ''; }
  const cookies = data && typeof data === 'object' && data.cookies && typeof data.cookies === 'object' ? data.cookies : null;
  if (!cookies) return '';
  const host = hostOf(system.url);
  const lines = [];
  for (const [name, value] of Object.entries(cookies)) {
    if (typeof name !== 'string' || typeof value !== 'string' || !name) continue;
    // A tab or line break would break the file format: such a cookie cannot be stored.
    if (/[\t\r\n]/.test(name) || /[\t\r\n]/.test(value)) continue;
    lines.push([host, 'FALSE', '/', 'TRUE', '0', name, value].join('\t'));
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}

/**
 * True when the cache names a host (its "host" field) other than the system's host (case-insensitive). A cache
 * without a host field is taken as the system's.
 */
export function cacheHostDiffers(cacheText, system) {
  let data;
  try { data = JSON.parse(cacheText); } catch { return false; }
  const host = data && typeof data === 'object' && typeof data.host === 'string' ? data.host.trim().toLowerCase() : '';
  return Boolean(host) && host !== hostOf(system.url);
}

/**
 * End a child and everything it started. On Windows the whole tree (the browser vsp opened keeps the run folder
 * busy otherwise) with taskkill from the system folder, run to its end before the child itself is ended: taskkill
 * finds the tree through the child, so ending the child first would leave the rest running. A failure is ignored.
 * Never throws.
 */
export function killProcessTree(child, { platform = process.platform, env = process.env, spawnSyncFn = spawnSync } = {}) {
  try {
    // Only while the child still runs: after it ended, Windows may give its process id to an unrelated program.
    const running = child && child.exitCode == null && child.signalCode == null;
    if (platform === 'win32' && running && Number.isInteger(child.pid)) {
      const exe = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      spawnSyncFn(exe, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', cwd: os.tmpdir(), timeout: 10000 });
    }
  } catch { /* ignored */ }
  try { if (child) child.kill(); } catch { /* gone */ }
}

// Every pause the code awaits keeps the process alive (never unref'd): an unref'd timer that is the only pending
// work lets Node end the process before the login result is returned (review 3, I-1).
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** A pause that can be cancelled, so a race won by something else does not keep the process waiting. */
function cancellableSleep(ms) {
  let timer;
  const promise = new Promise((r) => { timer = setTimeout(r, ms); });
  return { promise, cancel: () => clearTimeout(timer) };
}

/** Remove a file or folder, a few times with short pauses (Windows keeps a folder busy for a moment). Never throws. */
async function removeWithRetry(p, tries, pauseMs) {
  for (let i = 0; i < tries; i++) {
    try {
      fs.rmSync(p, { recursive: true, force: true });
      return true;
    } catch { /* busy */ }
    if (i + 1 < tries) await sleep(pauseMs);
  }
  return !fs.existsSync(p);
}

/** Remove synchronously, once, ignoring every failure (process exit and interruption). */
function removeNow(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* best effort */ }
}

/**
 * Take the profile's lock file (created exclusively). A lock older than LOCK_STALE_MS is taken over.
 * @returns {boolean} false when another login holds it
 */
function takeLock(file, now) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const create = () => {
    try {
      fs.writeFileSync(file, `${process.pid} ${crypto.randomBytes(8).toString('hex')}\n`, { flag: 'wx', mode: 0o600 });
      return true;
    } catch (e) {
      if (e && e.code === 'EEXIST') return false;
      throw e;
    }
  };
  if (create()) return true;
  let seen;
  try {
    if (now() - fs.statSync(file).mtimeMs <= LOCK_STALE_MS) return false;
    seen = fs.readFileSync(file, 'utf8');
  } catch {
    return create(); // removed meanwhile: one more exclusive attempt, EEXIST means busy
  }
  // Take the stale lock out of the way atomically, then check it was the stale one: another run may have taken
  // it over in between, and its fresh lock must not be removed. Two runs never both go on.
  const aside = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.old`;
  try { fs.renameSync(file, aside); } catch { return create(); }
  let moved = '';
  try { moved = fs.readFileSync(aside, 'utf8'); } catch { /* unreadable: treated as not the stale one */ }
  if (moved !== seen) {
    try { fs.renameSync(aside, file); } catch { /* the other run's lock is gone; it ends normally */ }
    return false;
  }
  removeNow(aside);
  return create();
}

/**
 * Run vsp's browser sign-in for the system and return the captured cookies as cookie file text.
 * One login per profile at a time (a lock file next to it). A profile whose earlier login succeeded gets vsp's
 * refresh (silent first, then the window); otherwise the window opens at once. The generated config and vsp's
 * session cache are removed afterwards in every case, also when the process is interrupted or exits; what cannot be
 * removed is returned in leftovers. Never throws.
 * @param {object} system
 * @param {{ vspPath: string, spawnFn?: Function, home?: string, env?: object, limitMs?: number, killTree?: Function,
 *   proc?: object, waitCloseMs?: number, removeTries?: number, removePauseMs?: number, now?: () => number }} opts
 *   killTree, proc (the process whose exit and signals are watched), the waits and now are replaced in tests
 * @returns {Promise<{ ok: true, text: string, leftovers: string[] } | { ok: false, reason: string, detail: string, leftovers: string[] }>}
 *   reason: 'busy' (another login of this profile runs), 'start' (vsp could not run), 'timeout', 'failed' (vsp
 *   ended with an error), 'no_session', 'host' (the session is of another host)
 */
export async function browserLogin(system, opts) {
  const {
    vspPath, spawnFn = spawn, home = os.homedir(), env = process.env, limitMs = RUN_LIMIT_MS, killTree = killProcessTree,
    proc = process, waitCloseMs = 5000, removeTries = 5, removePauseMs = 200, now = Date.now,
  } = opts;
  const lock = lockFile(system);
  try {
    if (!takeLock(lock, now)) return { ok: false, reason: 'busy', detail: '', leftovers: [] };
  } catch (e) {
    return { ok: false, reason: 'start', detail: e?.code ?? 'error', leftovers: [] };
  }
  const dir = workDir(system);
  const profile = profileDir(system);
  const cache = vspCacheFile(system, home);
  let child = null;
  // Interrupted or ending while vsp runs: the session cache and the run folder go at once (synchronously).
  const onExit = () => { removeNow(cache); removeNow(dir); removeNow(lock); };
  const onSignal = () => {
    if (child) killTree(child);
    onExit();
    try { proc.exit(130); } catch { /* ending anyway */ }
  };
  const watch = (on) => {
    for (const [ev, fn] of [['exit', onExit], ['SIGINT', onSignal], ['SIGHUP', onSignal]]) {
      try { if (on) proc.on(ev, fn); else proc.removeListener(ev, fn); } catch { /* not watchable */ }
    }
  };
  watch(true);
  try {
    return await runLogin();
  } finally {
    watch(false);
    removeNow(lock);
  }

  async function cleanup() {
    const leftovers = [];
    if (!(await removeWithRetry(cache, removeTries, removePauseMs))) leftovers.push(cache);
    if (!(await removeWithRetry(dir, removeTries, removePauseMs))) leftovers.push(dir);
    return leftovers;
  }

  async function runLogin() {
    const usedBefore = hasLoggedIn(system);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.mkdirSync(profile, { recursive: true });
      fs.rmSync(cache, { force: true }); // an old cache must never be taken for this login
      fs.writeFileSync(path.join(dir, '.vsp.json'), buildVspConfig(system), { encoding: 'utf8', mode: 0o600 });
    } catch (e) {
      return { ok: false, reason: 'start', detail: e?.code ?? 'error', leftovers: await cleanup() };
    }
    const args = ['-s', ssoName(system), 'sso', usedBefore ? 'refresh' : 'login'];
    let closed = Promise.resolve();
    const run = await new Promise((resolve) => {
      let stderr = '';
      let done = false;
      const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
      const timer = setTimeout(() => {
        if (child) killTree(child);
        finish({ reason: 'timeout', detail: '' });
      }, limitMs);
      try {
        child = spawnFn(vspPath, args, { cwd: dir, env: vspEnv(env), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      } catch (e) {
        finish({ reason: 'start', detail: e?.code ?? 'error' });
        return;
      }
      closed = new Promise((r) => { child.on('close', r); child.on('error', r); });
      if (child.stderr) {
        child.stderr.setEncoding?.('utf8');
        child.stderr.on('data', (c) => { stderr = (stderr + c).slice(-4000); });
      }
      child.on('error', (e) => finish({ reason: 'start', detail: e?.code ?? 'error' }));
      child.on('close', (code) => finish(code === 0 ? { reason: '' } : { reason: 'failed', detail: lastLine(stderr) }));
    });
    // A killed vsp (and the browser it started) may still hold the run folder: wait a bounded time for it to end.
    if (run.reason === 'timeout') {
      const pause = cancellableSleep(waitCloseMs);
      await Promise.race([closed, pause.promise]);
      pause.cancel();
    }
    let cacheText = '';
    if (!run.reason) {
      try { cacheText = fs.readFileSync(cache, 'utf8'); } catch { cacheText = ''; }
    }
    const leftovers = await cleanup();
    if (run.reason) return { ok: false, reason: run.reason, detail: run.detail, leftovers };
    if (cacheText && cacheHostDiffers(cacheText, system)) return { ok: false, reason: 'host', detail: '', leftovers };
    const text = cacheText ? cacheToCookieText(cacheText, system) : '';
    if (!text) return { ok: false, reason: 'no_session', detail: '', leftovers };
    try { fs.writeFileSync(path.join(profile, MARKER), `${new Date(now()).toISOString()}\n`); } catch { /* next run logs in again */ }
    return { ok: true, text, leftovers };
  }
}

/** The last non-empty line of vsp's error output, cut short. vsp prints no cookie values there. */
function lastLine(stderr) {
  const lines = String(stderr).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return (lines.at(-1) ?? '').slice(0, 300);
}

/**
 * Remove every browser profile (and its stale lock) that no registered system maps to, for example after the last
 * system of a customer was removed or a customer name changed. A profile whose login is running (fresh lock) stays.
 * Never throws.
 * @returns {string[]} the removed profile folders
 */
export function pruneProfiles(systems, { now = Date.now } = {}) {
  const removed = [];
  let names = [];
  try { names = fs.readdirSync(dataPath('browser')); } catch { return removed; }
  const keep = new Set((systems || []).map((s) => `${PROFILE_PREFIX}${profileKey(s)}`));
  for (const name of names) {
    if (!name.startsWith(PROFILE_PREFIX) || name.endsWith('.lock') || keep.has(name)) continue;
    const dir = dataPath('browser', name);
    const lock = `${dir}.lock`;
    try {
      if (fs.existsSync(lock) && now() - fs.statSync(lock).mtimeMs <= LOCK_STALE_MS) continue;
    } catch { continue; }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      removeNow(lock);
      removed.push(dir);
    } catch { /* stays; README says where it is */ }
  }
  return removed;
}
