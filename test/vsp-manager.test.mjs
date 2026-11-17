import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  MIN_VSP, REPO, assetName, compareVersions, parseVersion, managedVspPath,
  resolveVsp, installVsp, checkUpdate, updateVsp, rollbackVsp,
} from '../src/vsp-manager.mjs';

let dir;
let prev;
beforeEach(() => {
  prev = process.env.RAPIA_HOME;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-vspm-'));
  process.env.RAPIA_HOME = dir;
});
afterEach(() => {
  if (prev === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = prev;
  fs.rmSync(dir, { recursive: true, force: true });
});

// The fake binary content carries its own version marker, so runVersion can read it back.
const binFor = (version) => Buffer.from(`FAKEBIN:${version}`);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function runVersion(file) {
  const m = /^FAKEBIN:(.+)$/.exec(fs.readFileSync(file, 'utf8'));
  if (!m) throw new Error('not runnable');
  return `vsp version v${m[1]} (commit: abc, built: x)`;
}
function placeManaged(version = '2.62.1') {
  fs.mkdirSync(path.dirname(managedVspPath()), { recursive: true });
  fs.writeFileSync(managedVspPath(), binFor(version));
}

/** Maps URLs to responses. opts: latest tag, checksum override, status overrides per substring. */
function fakeFetch({ latest = 'v2.62.1', checksum, status = {}, noChecksumLine = false } = {}) {
  const log = [];
  const f = async (url, init) => {
    log.push({ url, init });
    const code = Object.entries(status).find(([k]) => url.includes(k))?.[1] ?? 200;
    const res = (extra) => ({ ok: code >= 200 && code < 300, status: code, ...extra });
    if (url.includes('releases/latest')) return res({ json: async () => ({ tag_name: latest }) });
    const tag = /download\/([^/]+)\//.exec(url)?.[1] ?? latest;
    const bin = binFor(tag.replace(/^v/, ''));
    if (url.endsWith('/checksums.txt')) {
      const line = noChecksumLine ? `${sha(bin)}  some-other-file` : `${checksum ?? sha(bin)}  ${assetName()}`;
      return res({ text: async () => `${sha(Buffer.from('x'))}  unrelated\n${line}\n` });
    }
    return res({ arrayBuffer: async () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) });
  };
  f.log = log;
  f.calls = (sub) => log.filter((c) => c.url.includes(sub)).length;
  return f;
}
const failingFetch = async () => { throw new Error('network down'); };

test('constants', () => {
  assert.equal(MIN_VSP, '2.40.0');
  assert.equal(REPO, 'oisee/vibing-steampunk');
});

test('assetName per platform', () => {
  assert.equal(assetName('win32', 'x64'), 'vsp-windows-amd64.exe');
  assert.equal(assetName('win32', 'arm64'), 'vsp-windows-arm64.exe');
  assert.equal(assetName('linux', 'x64'), 'vsp-linux-amd64');
  assert.equal(assetName('linux', 'arm64'), 'vsp-linux-arm64');
  assert.equal(assetName('darwin', 'x64'), 'vsp-darwin-amd64');
  assert.equal(assetName('darwin', 'arm64'), 'vsp-darwin-arm64');
  assert.throws(() => assetName('aix', 'ppc'));
});

test('version parsing and comparison', () => {
  assert.equal(parseVersion('vsp version v2.32.0-1-g4265032-dirty (commit: 4265032, built: x)'), '2.32.0');
  assert.equal(parseVersion('no version here'), null);
  assert.equal(compareVersions('2.40.0', 'v2.62.1') < 0, true);
  assert.equal(compareVersions('2.62.1', '2.62.1'), 0);
  assert.equal(compareVersions('2.100.0', '2.62.1') > 0, true);
  assert.equal(compareVersions('v2.62.1-3-gabc', '2.62.1'), 0);
});

test('managedVspPath is inside the vsp data folder with a platform file name', () => {
  const p = managedVspPath();
  assert.equal(path.dirname(p), path.join(dir, 'vsp'));
  assert.equal(path.basename(p), process.platform === 'win32' ? 'vsp.exe' : 'vsp');
});

test('resolveVsp: missing, too old, ok, user-specified path', async () => {
  assert.match((await resolveVsp({ runVersion, env: {} })).error, /설치돼 있지 않습니다/);
  placeManaged('2.32.0');
  assert.match((await resolveVsp({ runVersion, env: {} })).error, /v2\.40\.0 이상이 필요합니다\(현재 v2\.32\.0\)/);
  placeManaged('2.62.1');
  assert.deepEqual(await resolveVsp({ runVersion, env: {} }), { path: managedVspPath(), version: '2.62.1', managed: true });

  const custom = path.join(dir, 'custom-vsp');
  fs.writeFileSync(custom, binFor('2.50.0'));
  assert.deepEqual(await resolveVsp({ runVersion, env: { RAPIA_VSP_PATH: custom } }), { path: custom, version: '2.50.0', managed: false });
  fs.writeFileSync(custom, binFor('2.10.0'));
  assert.match((await resolveVsp({ runVersion, env: { RAPIA_VSP_PATH: custom } })).error, /이상이 필요합니다\(현재 v2\.10\.0\)/);
});

test('resolveVsp: missing custom path and unreadable version', async () => {
  const missing = path.join(dir, 'nope');
  assert.equal((await resolveVsp({ runVersion, env: { RAPIA_VSP_PATH: missing } })).error, `RAPIA_VSP_PATH가 가리키는 파일이 없습니다: ${missing}`);
  fs.mkdirSync(path.dirname(managedVspPath()), { recursive: true });
  fs.writeFileSync(managedVspPath(), 'garbage');
  assert.equal((await resolveVsp({ runVersion, env: {} })).error, `vsp 버전을 확인할 수 없습니다: ${managedVspPath()}`);
  assert.match((await resolveVsp({ runVersion: () => 'no version', env: {} })).error, /버전을 확인할 수 없습니다/);
});

test('installVsp verifies checksum and rejects a mismatch without leaving a file', async () => {
  await assert.rejects(installVsp({ fetch: fakeFetch({ checksum: 'deadbeef' }), runVersion }), /체크섬/);
  assert.equal(fs.existsSync(managedVspPath()), false);
  const left = fs.existsSync(path.join(dir, 'vsp')) ? fs.readdirSync(path.join(dir, 'vsp')) : [];
  assert.deepEqual(left, []);
  assert.equal((await installVsp({ fetch: fakeFetch({}), runVersion })).version, '2.62.1');
  assert.equal(fs.existsSync(managedVspPath()), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'vsp', 'state.json'), 'utf8')).version, '2.62.1');
});

test('installVsp: checksum compare is case-insensitive and tolerates a leading star', async () => {
  const bin = binFor('2.62.1');
  const f = fakeFetch({ checksum: sha(bin).toUpperCase() });
  assert.equal((await installVsp({ fetch: f, runVersion })).version, '2.62.1');
});

test('installVsp: missing checksum line and HTTP failures leave nothing behind', async () => {
  await assert.rejects(installVsp({ fetch: fakeFetch({ noChecksumLine: true }), runVersion }), /체크섬/);
  assert.equal(fs.existsSync(managedVspPath()), false);
  await assert.rejects(installVsp({ fetch: fakeFetch({ status: { [assetName()]: 404 } }), runVersion }), /내려받기/);
  assert.equal(fs.existsSync(managedVspPath()), false);
  await assert.rejects(installVsp({ fetch: fakeFetch({ status: { 'checksums.txt': 500 } }), runVersion }), /내려받기/);
  assert.equal(fs.existsSync(managedVspPath()), false);
});

test('installVsp removes the file when its version cannot be read; requests carry only User-Agent rapia', async () => {
  const f = fakeFetch({});
  await assert.rejects(installVsp({ fetch: f, runVersion: () => { throw new Error('boom'); } }));
  assert.equal(fs.existsSync(managedVspPath()), false);
  for (const c of f.log) assert.deepEqual(c.init?.headers, { 'User-Agent': 'rapia' });
  assert.equal(f.log[0].url, 'https://api.github.com/repos/oisee/vibing-steampunk/releases/latest');
  assert.ok(f.log.some((c) => c.url === `https://github.com/oisee/vibing-steampunk/releases/download/v2.62.1/${assetName()}`));
  assert.ok(f.log.some((c) => c.url === 'https://github.com/oisee/vibing-steampunk/releases/download/v2.62.1/checksums.txt'));
});

test('checkUpdate hits the network at most once per 24h and returns null on failure', async () => {
  await installVsp({ fetch: fakeFetch({}), runVersion });
  const f = fakeFetch({ latest: 'v2.63.0' });
  const t = 1_000_000;
  const a = await checkUpdate({ fetch: f, runVersion, now: () => t, env: {} });
  assert.equal(a.updateAvailable, true);
  assert.equal(a.latest, '2.63.0');
  assert.equal(a.current, '2.62.1');
  const b = await checkUpdate({ fetch: f, runVersion, now: () => t + 23 * 3600_000, env: {} });
  assert.equal(b.latest, '2.63.0');
  assert.equal(f.calls('releases/latest'), 1);
  await checkUpdate({ fetch: f, runVersion, now: () => t + 25 * 3600_000, env: {} });
  assert.equal(f.calls('releases/latest'), 2);
  assert.equal(await checkUpdate({ fetch: failingFetch, runVersion, now: () => t + 60 * 3600_000, env: {} }), null);
  assert.equal(await checkUpdate({ fetch: fakeFetch({ status: { 'releases/latest': 403 } }), runVersion, now: () => t + 90 * 3600_000, env: {} }), null);
});

test('checkUpdate is null without a managed copy or with RAPIA_VSP_PATH', async () => {
  const f = fakeFetch({ latest: 'v2.63.0' });
  assert.equal(await checkUpdate({ fetch: f, runVersion, env: {} }), null);
  await installVsp({ fetch: fakeFetch({}), runVersion });
  assert.equal(await checkUpdate({ fetch: f, runVersion, env: { RAPIA_VSP_PATH: '/x' } }), null);
  assert.equal(f.calls('releases/latest'), 0);
});

test('updateVsp keeps the previous version and rollback swaps them', async () => {
  await installVsp({ fetch: fakeFetch({ latest: 'v2.62.1' }), runVersion });
  assert.deepEqual(await updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion }), { from: '2.62.1', to: '2.63.0' });
  assert.equal(runVersion(managedVspPath()).includes('2.63.0'), true);
  assert.deepEqual(rollbackVsp(), { from: '2.63.0', to: '2.62.1' });
  assert.equal(runVersion(managedVspPath()).includes('2.62.1'), true);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'vsp', 'state.json'), 'utf8'));
  assert.equal(state.version, '2.62.1');
  assert.equal(state.prevVersion, '2.63.0');
  assert.deepEqual(rollbackVsp(), { from: '2.62.1', to: '2.63.0' });
});

test('updateVsp: no managed copy, already latest, bad checksum, unrunnable new binary', async () => {
  await assert.rejects(updateVsp({ fetch: fakeFetch({}), runVersion }), /관리 중인 vsp가 없습니다\. 먼저 install을 실행하세요\./);
  await installVsp({ fetch: fakeFetch({ latest: 'v2.62.1' }), runVersion });
  const same = fakeFetch({ latest: 'v2.62.1' });
  await assert.rejects(updateVsp({ fetch: same, runVersion }), /이미 최신 버전입니다\(v2\.62\.1\)\./);
  assert.equal(same.calls('download/'), 0);

  await assert.rejects(updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0', checksum: 'bad' }), runVersion }), /체크섬/);
  assert.equal(runVersion(managedVspPath()).includes('2.62.1'), true);

  // new binary cannot report its version: previous one is restored
  const flaky = (file) => { if (fs.readFileSync(file, 'utf8').includes('2.63.0')) throw new Error('boom'); return runVersion(file); };
  await assert.rejects(updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion: flaky }));
  assert.equal(runVersion(managedVspPath()).includes('2.62.1'), true);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'vsp', 'state.json'), 'utf8'));
  assert.equal(state.version, '2.62.1');
  assert.equal(state.prevVersion, undefined);
});

test('rollback without a kept version is a readable error', () => {
  assert.throws(() => rollbackVsp(), /보관된 이전 버전이 없습니다/);
});
