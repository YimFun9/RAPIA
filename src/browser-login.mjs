// Browser login for a cookie-auth system: vsp opens a browser window, the user signs in there (second factor
// included), and the session vsp captured is turned into the system's cookie file. Nothing changes in how the
// system connects afterwards: it stays a cookie system. Cookie values are never printed or logged here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { dataPath } from './paths.mjs';
import { vspEnv } from './vsp-launch.mjs';
import { hostOf } from './cookie-paste.mjs';

/** How long the user has in the browser window, as vsp reads it and in milliseconds. */
export const LOGIN_BUDGET = '10m';
export const LOGIN_BUDGET_MS = 10 * 60 * 1000;
// vsp tries a silent capture (45 s) before the window on a refresh, and needs time to start the browser.
const RUN_LIMIT_MS = LOGIN_BUDGET_MS + 120 * 1000;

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
  return dataPath('browser', `profile-${profileKey(system)}`);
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
 * Run vsp's browser sign-in for the system and return the captured cookies as cookie file text.
 * A profile that was used before gets vsp's refresh (silent first, then the window); a new one goes straight to
 * the window. The generated config and vsp's session cache are removed afterwards in every case.
 * @param {object} system
 * @param {{ vspPath: string, spawnFn?: Function, home?: string, env?: object, limitMs?: number }} opts
 * @returns {Promise<{ ok: true, text: string, silentTried: boolean } | { ok: false, reason: string, detail: string }>}
 *   reason: 'start' (vsp could not run), 'timeout', 'failed' (vsp ended with an error), 'no_session'
 */
export async function browserLogin(system, opts) {
  const { vspPath, spawnFn = spawn, home = os.homedir(), env = process.env, limitMs = RUN_LIMIT_MS } = opts;
  const dir = workDir(system);
  const profile = profileDir(system);
  const cache = vspCacheFile(system, home);
  const usedBefore = fs.existsSync(profile);
  const cleanup = () => {
    fs.rmSync(cache, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(profile, { recursive: true });
    fs.rmSync(cache, { force: true }); // an old cache must never be taken for this login
    fs.writeFileSync(path.join(dir, '.vsp.json'), buildVspConfig(system), { encoding: 'utf8', mode: 0o600 });
  } catch (e) {
    cleanup();
    return { ok: false, reason: 'start', detail: e?.code ?? 'error' };
  }
  const args = ['-s', ssoName(system), 'sso', usedBefore ? 'refresh' : 'login'];
  const run = await new Promise((resolve) => {
    let child;
    let stderr = '';
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => {
      try { if (child) child.kill(); } catch { /* gone */ }
      finish({ reason: 'timeout', detail: '' });
    }, limitMs);
    if (typeof timer.unref === 'function') timer.unref();
    try {
      child = spawnFn(vspPath, args, { cwd: dir, env: vspEnv(env), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      finish({ reason: 'start', detail: e?.code ?? 'error' });
      return;
    }
    if (child.stderr) {
      child.stderr.setEncoding?.('utf8');
      child.stderr.on('data', (c) => { stderr = (stderr + c).slice(-4000); });
    }
    child.on('error', (e) => finish({ reason: 'start', detail: e?.code ?? 'error' }));
    child.on('close', (code) => finish(code === 0 ? { reason: '' } : { reason: 'failed', detail: lastLine(stderr) }));
  });
  let text = '';
  if (!run.reason) {
    try { text = cacheToCookieText(fs.readFileSync(cache, 'utf8'), system); } catch { text = ''; }
  }
  cleanup();
  if (run.reason) return { ok: false, reason: run.reason, detail: run.detail };
  if (!text) return { ok: false, reason: 'no_session', detail: '' };
  return { ok: true, text, silentTried: usedBefore };
}

/** The last non-empty line of vsp's error output, cut short. vsp prints no cookie values there. */
function lastLine(stderr) {
  const lines = String(stderr).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return (lines.at(-1) ?? '').slice(0, 300);
}

/** Remove the browser profile of a system unless another registered system shares it. */
export function removeProfileIfUnused(system, others) {
  const key = profileKey(system);
  if ((others || []).some((o) => o.id !== system.id && profileKey(o) === key)) return false;
  fs.rmSync(profileDir(system), { recursive: true, force: true });
  return true;
}
