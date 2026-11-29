import nodeFs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { dataPath } from './paths.mjs';
import { readJson } from './store.mjs';
import { vspEnv } from './vsp-launch.mjs';
import { t } from './i18n/index.mjs';

export const MIN_VSP = '2.40.0';
export const REPO = 'oisee/vibing-steampunk';

const DAY_MS = 24 * 3600_000;
const HEADERS = { 'User-Agent': 'rapia' };

const ASSETS = {
  'win32/x64': 'vsp-windows-amd64.exe',
  'win32/arm64': 'vsp-windows-arm64.exe',
  'linux/x64': 'vsp-linux-amd64',
  'linux/arm64': 'vsp-linux-arm64',
  'darwin/x64': 'vsp-darwin-amd64',
  'darwin/arm64': 'vsp-darwin-arm64',
};

export function assetName(platform = process.platform, arch = process.arch) {
  const name = ASSETS[`${platform}/${arch}`];
  if (!name) throw new Error(t('vsp.unsupportedPlatform', platform, arch));
  return name;
}

function numbers(v) {
  const core = String(v).trim().replace(/^v/i, '').split('-')[0];
  const parts = core.split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

/** Compare three numeric parts; a leading v and any dash tail are ignored. */
export function compareVersions(a, b) {
  const x = numbers(a);
  const y = numbers(b);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

/** Pull the version out of `vsp version v2.62.1 (commit: ...)`. */
export function parseVersion(text) {
  const m = /v?(\d+\.\d+\.\d+)/.exec(String(text ?? ''));
  return m ? m[1] : null;
}

function vspDir() {
  return dataPath('vsp');
}
const isWin = () => process.platform === 'win32';
export function managedVspPath() {
  return path.join(vspDir(), isWin() ? 'vsp.exe' : 'vsp');
}
function prevVspPath() {
  return path.join(vspDir(), isWin() ? 'vsp.prev.exe' : 'vsp.prev');
}
function stateFile() {
  return path.join(vspDir(), 'state.json');
}
const asidePath = () => path.join(vspDir(), 'aside.tmp');
const swapPath = () => path.join(vspDir(), 'swap.tmp');
const readState = () => readJson(stateFile(), {});

function writeState(F, value) {
  const file = stateFile();
  F.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    F.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
    F.renameSync(tmp, file);
  } catch (e) {
    try { F.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

export { vspEnv };

/** Version of the previous vsp kept for rollback ('unknown' when not recorded), or null when none is kept. */
export function keptVspVersion() {
  try {
    if (!nodeFs.existsSync(prevVspPath())) return null;
    const v = readState().prevVersion;
    return typeof v === 'string' && v ? v : 'unknown';
  } catch {
    return null;
  }
}

/** Run `<file> --version` without blocking the event loop, with the SAP_/VSP_-free environment. exec: for tests. */
export function defaultRunVersion(file, env, exec = execFile) {
  return new Promise((resolve, reject) => {
    exec(path.resolve(file), ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000, env: vspEnv(env) }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

function withDefaults(deps = {}) {
  const env = deps.env ?? process.env;
  return {
    fetch: deps.fetch ?? globalThis.fetch,
    runVersion: deps.runVersion ?? ((file) => defaultRunVersion(file, env)),
    now: deps.now ?? Date.now,
    env,
    fs: deps.fs ?? nodeFs,
    signal: deps.signal,
    versionCache: deps.versionCache,
  };
}

/**
 * The version of a vsp binary, or null. With d.versionCache (a Map), an unchanged binary (same path, size and
 * modification time) is run only once.
 */
async function readVersionOf(file, d) {
  let key = null;
  if (d.versionCache) {
    try {
      const st = d.fs.statSync(file);
      key = `${path.resolve(file)}|${st.size}|${st.mtimeMs}`;
      if (d.versionCache.has(key)) return d.versionCache.get(key);
    } catch { key = null; }
  }
  let version;
  try {
    version = parseVersion(await d.runVersion(file));
  } catch {
    return null;
  }
  if (key && version) d.versionCache.set(key, version);
  return version;
}

/** Rejects as soon as signal is aborted, even when p never settles. */
function abortable(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new Error('aborted'));
  let onAbort;
  const stop = new Promise((_, reject) => { onAbort = () => reject(new Error('aborted')); signal.addEventListener('abort', onAbort, { once: true }); });
  return Promise.race([p, stop]).finally(() => signal.removeEventListener('abort', onAbort));
}

/** The version recorded in vsp/state.json for the managed copy, or null. Runs nothing. */
export function recordedVersion() {
  try {
    if (!nodeFs.existsSync(managedVspPath())) return null;
    const v = readState().version;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/** Run undo steps newest first; errors during undo never replace the original error. */
function undoAll(undos) {
  for (const u of undos.reverse()) {
    try { u(); } catch { /* ignore */ }
  }
}
function quietRm(F, file) {
  try { F.rmSync(file, { force: true }); } catch { /* ignore */ }
}
function wrap(prefix, e) {
  return new Error(prefix + (e?.message ?? String(e)), { cause: e });
}
/** Remove leftovers of an interrupted earlier run (download, aside and swap files). */
function cleanStale(F) {
  try {
    for (const name of F.readdirSync(vspDir())) {
      if (/^(download\..+|aside|swap)\.tmp$/.test(name)) quietRm(F, path.join(vspDir(), name));
    }
  } catch { /* ignore */ }
}

const hashCache = new Map(); // `${path}|${size}|${mtimeMs}` -> sha256 hex, for the life of the process

/** sha256 of a file, computed once per path, size and modification time. */
function fileSha256(file, F) {
  const st = F.statSync(file);
  const key = `${path.resolve(file)}|${st.size}|${st.mtimeMs}`;
  if (hashCache.has(key)) return hashCache.get(key);
  const hex = crypto.createHash('sha256').update(F.readFileSync(file)).digest('hex');
  hashCache.set(key, hex);
  return hex;
}

const msgTampered = () => t('vsp.tampered');
const msgStateUnreadable = () => t('vsp.stateUnreadable');

/** vsp/state.json through F: {} when absent; throws when it cannot be read, is not JSON or is not an object. */
function readStateFrom(F) {
  let text;
  try {
    text = F.readFileSync(stateFile(), 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return {};
    throw e;
  }
  const value = JSON.parse(text);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('state.json is not an object');
  return value;
}

export async function resolveVsp(deps) {
  const d = withDefaults(deps);
  const custom = d.env.RAPIA_VSP_PATH;
  let file;
  let managed;
  let recorded = null; // sha256 recorded for the managed copy, or null when none was recorded yet
  let state = {}; // vsp/state.json of the managed copy
  if (custom) {
    if (!path.isAbsolute(custom)) return { error: t('vsp.customPathAbsolute') };
    if (!d.fs.existsSync(custom)) return { error: t('vsp.customPathMissing', custom) };
    file = custom;
    managed = false;
  } else {
    file = managedVspPath();
    if (!d.fs.existsSync(file)) {
      return { error: t('vsp.notInstalled') };
    }
    managed = true;
    // The managed copy must be the file RAPIA installed: its hash is checked before it is run at all. A state file
    // that exists but cannot be read or parsed refuses (the check is never skipped); an absent one is "no record".
    try { state = readStateFrom(d.fs); } catch { return { error: msgStateUnreadable() }; }
    recorded = typeof state.sha256 === 'string' && state.sha256 ? state.sha256 : null;
    if (recorded) {
      let actual;
      try { actual = fileSha256(file, d.fs); } catch { return { error: msgTampered() }; }
      if (actual !== recorded) return { error: msgTampered() };
    }
  }
  const version = await readVersionOf(file, d);
  if (!version) return { error: t('vsp.versionUnknown', file) };
  if (compareVersions(version, MIN_VSP) < 0) {
    return { error: t('vsp.versionTooOld', MIN_VSP, version) };
  }
  if (managed && !recorded) {
    // Installed before hashes were recorded: accepted once, and its hash recorded from now on. If the record cannot
    // be written the copy is refused, so it never runs unchecked more than this once.
    try { writeState(d.fs, { ...state, sha256: fileSha256(file, d.fs) }); } catch { return { error: msgStateUnreadable() }; }
  }
  return { path: file, version, managed };
}

async function getLatestTag(d) {
  let res;
  try {
    res = await abortable(d.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: HEADERS, signal: d.signal }), d.signal);
  } catch (e) {
    throw new Error(t('vsp.latestLookupFailed', e.message));
  }
  if (!res.ok) throw new Error(t('vsp.latestLookupFailed', `HTTP ${res.status}`));
  const body = await abortable(res.json(), d.signal);
  const tag = body?.tag_name;
  if (typeof tag !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(tag)) {
    throw new Error(t('vsp.latestBadVersion'));
  }
  return tag;
}

async function httpGet(d, url) {
  let res;
  try {
    res = await abortable(d.fetch(url, { headers: HEADERS, signal: d.signal }), d.signal);
  } catch (e) {
    throw new Error(t('vsp.downloadFailed', e.message));
  }
  if (!res.ok) throw new Error(t('vsp.downloadFailed', `HTTP ${res.status}`));
  return res;
}

function expectedChecksum(sums, asset) {
  const found = new Set();
  for (const line of String(sums).split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]+)\s+\*?(.+?)\s*$/.exec(line.trim());
    if (m && m[2] === asset) found.add(m[1].toLowerCase());
  }
  if (found.size === 0) throw new Error(t('vsp.checksumMissing', asset));
  if (found.size > 1) throw new Error(t('vsp.checksumAmbiguous', asset));
  return [...found][0];
}

/** Download the asset of a tag to a temp file in the vsp folder, verified against checksums.txt. Returns the temp path. */
async function downloadVerified(d, tag) {
  const F = d.fs;
  const asset = assetName();
  const base = `https://github.com/${REPO}/releases/download/${tag}`;
  const sums = await abortable((await httpGet(d, `${base}/checksums.txt`)).text(), d.signal);
  const expected = expectedChecksum(sums, asset);
  const buf = Buffer.from(await abortable((await httpGet(d, `${base}/${asset}`)).arrayBuffer(), d.signal));
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (actual !== expected) throw new Error(t('vsp.checksumMismatch'));
  F.mkdirSync(vspDir(), { recursive: true });
  const tmp = path.join(vspDir(), `download.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    F.writeFileSync(tmp, buf);
    if (!isWin()) F.chmodSync(tmp, 0o755);
  } catch (e) {
    quietRm(F, tmp);
    throw e;
  }
  return tmp;
}

export async function installVsp(deps) {
  const d = withDefaults(deps);
  const F = d.fs;
  const tag = await getLatestTag(d);
  F.mkdirSync(vspDir(), { recursive: true });
  cleanStale(F);
  const tmp = await downloadVerified(d, tag);
  const target = managedVspPath();
  const aside = asidePath();
  const undos = [];
  try {
    const state = readState();
    if (F.existsSync(target)) {
      F.renameSync(target, aside);
      undos.push(() => F.renameSync(aside, target));
    }
    F.renameSync(tmp, target);
    undos.push(() => F.rmSync(target, { force: true }));
    const version = await readVersionOf(target, d);
    if (!version) throw new Error(t('vsp.installedVersionUnknown'));
    writeState(F, { ...state, version, sha256: fileSha256(target, F) });
    quietRm(F, aside);
    return { version };
  } catch (e) {
    undoAll(undos);
    quietRm(F, tmp);
    throw wrap(t('vsp.installFailed'), e);
  }
}

export async function checkUpdate(deps) {
  try {
    const d = withDefaults(deps);
    if (d.env.RAPIA_VSP_PATH) return null;
    if (!d.fs.existsSync(managedVspPath())) return null;
    const state = readState();
    const current = state.version || await readVersionOf(managedVspPath(), d);
    if (!current) return null;
    const now = d.now();
    let latest;
    if (state.latestSeen && typeof state.lastCheck === 'number' && now - state.lastCheck >= 0 && now - state.lastCheck < DAY_MS) {
      latest = state.latestSeen;
    } else {
      latest = parseVersion(await getLatestTag(d));
      // Read again just before writing: an install, update or rollback may have finished while GitHub answered.
      const fresh = readState();
      writeState(d.fs, { ...fresh, version: fresh.version || current, lastCheck: now, latestSeen: latest });
    }
    return { current, latest, updateAvailable: compareVersions(latest, current) > 0 };
  } catch {
    return null;
  }
}

export async function updateVsp(deps) {
  const d = withDefaults(deps);
  const F = d.fs;
  const target = managedVspPath();
  if (!F.existsSync(target)) throw new Error(t('vsp.notManaged'));
  const state = readState();
  const current = state.version || await readVersionOf(target, d);
  const tag = await getLatestTag(d);
  const latest = parseVersion(tag);
  if (current && compareVersions(current, latest) >= 0) throw new Error(t('vsp.alreadyLatest', current));
  cleanStale(F);
  const tmp = await downloadVerified(d, tag);

  const prev = prevVspPath();
  const aside = asidePath();
  const undos = [];
  try {
    if (F.existsSync(prev)) {
      F.renameSync(prev, aside);
      undos.push(() => F.renameSync(aside, prev));
    }
    F.renameSync(target, prev);
    undos.push(() => F.renameSync(prev, target));
    F.renameSync(tmp, target);
    undos.push(() => F.rmSync(target, { force: true }));
    const version = await readVersionOf(target, d);
    if (!version) throw new Error(t('vsp.newVersionUnknown'));
    writeState(F, { ...state, version, prevVersion: current ?? null, sha256: fileSha256(target, F), prevSha256: state.sha256 ?? null });
    quietRm(F, aside);
    return { from: current ?? null, to: version };
  } catch (e) {
    undoAll(undos);
    quietRm(F, tmp);
    throw wrap(t('vsp.updateFailed'), e);
  }
}

export function rollbackVsp(deps) {
  const d = withDefaults(deps);
  const F = d.fs;
  const target = managedVspPath();
  const prev = prevVspPath();
  const swap = swapPath();
  if (!F.existsSync(prev)) throw new Error(t('vsp.noPrevious'));
  const undos = [];
  try {
    const state = readState();
    const from = state.version ?? null;
    const to = state.prevVersion ?? null;
    quietRm(F, swap);
    const hadCurrent = F.existsSync(target);
    if (hadCurrent) {
      F.renameSync(target, swap);
      undos.push(() => F.renameSync(swap, target));
    }
    F.renameSync(prev, target);
    undos.push(() => F.renameSync(target, prev));
    if (hadCurrent) {
      F.renameSync(swap, prev);
      undos.push(() => F.renameSync(prev, swap));
    }
    writeState(F, { ...state, version: to, prevVersion: from, sha256: state.prevSha256 ?? null, prevSha256: state.sha256 ?? null });
    return { from, to };
  } catch (e) {
    undoAll(undos);
    throw wrap(t('vsp.rollbackFailed'), e);
  }
}
