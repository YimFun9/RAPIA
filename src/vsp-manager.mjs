import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic } from './store.mjs';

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
  if (!name) throw new Error(`지원하지 않는 플랫폼입니다: ${platform}/${arch}`);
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
const readState = () => readJson(stateFile(), {});
const writeState = (s) => writeJsonAtomic(stateFile(), s);

function defaultRunVersion(file) {
  const r = spawnSync(file, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`vsp --version 종료 코드 ${r.status}`);
  return r.stdout;
}

function withDefaults(deps = {}) {
  return {
    fetch: deps.fetch ?? globalThis.fetch,
    runVersion: deps.runVersion ?? defaultRunVersion,
    now: deps.now ?? Date.now,
    env: deps.env ?? process.env,
  };
}

function readVersionOf(file, d) {
  try {
    return parseVersion(d.runVersion(file));
  } catch {
    return null;
  }
}

export async function resolveVsp(deps) {
  const d = withDefaults(deps);
  const custom = d.env.RAPIA_VSP_PATH;
  let file;
  let managed;
  if (custom) {
    if (!fs.existsSync(custom)) return { error: `RAPIA_VSP_PATH가 가리키는 파일이 없습니다: ${custom}` };
    file = custom;
    managed = false;
  } else {
    file = managedVspPath();
    if (!fs.existsSync(file)) {
      return { error: 'vsp가 설치돼 있지 않습니다. rapia_vsp 도구의 install로 설치할 수 있습니다.' };
    }
    managed = true;
  }
  const version = readVersionOf(file, d);
  if (!version) return { error: `vsp 버전을 확인할 수 없습니다: ${file}` };
  if (compareVersions(version, MIN_VSP) < 0) {
    return { error: `vsp v${MIN_VSP} 이상이 필요합니다(현재 v${version}).` };
  }
  return { path: file, version, managed };
}

async function getLatestTag(d) {
  let res;
  try {
    res = await d.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: HEADERS });
  } catch (e) {
    throw new Error(`내려받기 실패(최신 버전 조회): ${e.message}`);
  }
  if (!res.ok) throw new Error(`내려받기 실패(최신 버전 조회): HTTP ${res.status}`);
  const body = await res.json();
  const tag = body?.tag_name;
  if (typeof tag !== 'string' || !parseVersion(tag)) throw new Error('내려받기 실패(최신 버전 조회): 응답에 버전이 없습니다.');
  return tag;
}

async function httpGet(d, url) {
  let res;
  try {
    res = await d.fetch(url, { headers: HEADERS });
  } catch (e) {
    throw new Error(`내려받기 실패: ${e.message}`);
  }
  if (!res.ok) throw new Error(`내려받기 실패: HTTP ${res.status}`);
  return res;
}

/** Download the asset of a tag to a temp file in the vsp folder, verified against checksums.txt. Returns the temp path. */
async function downloadVerified(d, tag) {
  const asset = assetName();
  const base = `https://github.com/${REPO}/releases/download/${tag}`;
  const sums = await (await httpGet(d, `${base}/checksums.txt`)).text();
  let expected = null;
  for (const line of String(sums).split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]+)\s+\*?(.+?)\s*$/.exec(line.trim());
    if (m && m[2] === asset) expected = m[1].toLowerCase();
  }
  if (!expected) throw new Error(`체크섬 목록에 ${asset} 항목이 없습니다.`);
  const buf = Buffer.from(await (await httpGet(d, `${base}/${asset}`)).arrayBuffer());
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (actual !== expected) throw new Error('체크섬이 일치하지 않아 내려받은 파일을 버렸습니다.');
  fs.mkdirSync(vspDir(), { recursive: true });
  const tmp = path.join(vspDir(), `download.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, buf);
    if (!isWin()) fs.chmodSync(tmp, 0o755);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return tmp;
}

export async function installVsp(deps) {
  const d = withDefaults(deps);
  const tag = await getLatestTag(d);
  const tmp = await downloadVerified(d, tag);
  const target = managedVspPath();
  try {
    fs.rmSync(target, { force: true });
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  const version = readVersionOf(target, d);
  if (!version) {
    fs.rmSync(target, { force: true });
    throw new Error('설치한 vsp의 버전을 확인할 수 없어 삭제했습니다.');
  }
  const state = readState();
  writeState({ ...state, version });
  return { version };
}

export async function checkUpdate(deps) {
  try {
    const d = withDefaults(deps);
    if (d.env.RAPIA_VSP_PATH) return null;
    if (!fs.existsSync(managedVspPath())) return null;
    const state = readState();
    const current = state.version || readVersionOf(managedVspPath(), d);
    if (!current) return null;
    const now = d.now();
    let latest;
    if (state.latestSeen && typeof state.lastCheck === 'number' && now - state.lastCheck >= 0 && now - state.lastCheck < DAY_MS) {
      latest = state.latestSeen;
    } else {
      latest = parseVersion(await getLatestTag(d));
      writeState({ ...state, version: current, lastCheck: now, latestSeen: latest });
    }
    return { current, latest, updateAvailable: compareVersions(latest, current) > 0 };
  } catch {
    return null;
  }
}

export async function updateVsp(deps) {
  const d = withDefaults(deps);
  const target = managedVspPath();
  if (!fs.existsSync(target)) throw new Error('관리 중인 vsp가 없습니다. 먼저 install을 실행하세요.');
  const state = readState();
  const current = state.version || readVersionOf(target, d);
  const tag = await getLatestTag(d);
  const latest = parseVersion(tag);
  if (current && compareVersions(latest, current) === 0) throw new Error(`이미 최신 버전입니다(v${current}).`);
  const tmp = await downloadVerified(d, tag);

  const prev = prevVspPath();
  const aside = `${prev}.old`;
  const hadPrev = fs.existsSync(prev);
  try {
    fs.rmSync(aside, { force: true });
    if (hadPrev) fs.renameSync(prev, aside);
    fs.renameSync(target, prev);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (!fs.existsSync(target) && fs.existsSync(prev)) fs.renameSync(prev, target);
    if (hadPrev && !fs.existsSync(prev) && fs.existsSync(aside)) fs.renameSync(aside, prev);
    throw e;
  }
  const version = readVersionOf(target, d);
  if (!version) {
    fs.rmSync(target, { force: true });
    fs.renameSync(prev, target);
    if (hadPrev) fs.renameSync(aside, prev);
    throw new Error('새 vsp의 버전을 확인할 수 없어 이전 버전으로 되돌렸습니다.');
  }
  fs.rmSync(aside, { force: true });
  writeState({ ...state, version, prevVersion: current ?? null });
  return { from: current ?? null, to: version };
}

export function rollbackVsp() {
  const target = managedVspPath();
  const prev = prevVspPath();
  if (!fs.existsSync(prev)) throw new Error('보관된 이전 버전이 없습니다');
  const swap = `${target}.swap`;
  fs.rmSync(swap, { force: true });
  const hadCurrent = fs.existsSync(target);
  if (hadCurrent) fs.renameSync(target, swap);
  fs.renameSync(prev, target);
  if (hadCurrent) fs.renameSync(swap, prev);
  const state = readState();
  const from = state.version ?? null;
  const to = state.prevVersion ?? null;
  writeState({ ...state, version: to, prevVersion: from });
  return { from, to };
}
