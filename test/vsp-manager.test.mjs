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
function fakeFetch({ latest = 'v2.62.1', checksum, status = {}, noChecksumLine = false, sums } = {}) {
  const log = [];
  const f = async (url, init) => {
    log.push({ url, init });
    const code = Object.entries(status).find(([k]) => url.includes(k))?.[1] ?? 200;
    const res = (extra) => ({ ok: code >= 200 && code < 300, status: code, ...extra });
    if (url.includes('releases/latest')) return res({ json: async () => ({ tag_name: latest }) });
    const tag = /download\/([^/]+)\//.exec(url)?.[1] ?? latest;
    const bin = binFor(tag.replace(/^v/, ''));
    if (url.endsWith('/checksums.txt')) {
      if (sums) return res({ text: async () => sums(sha(bin), assetName()) });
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

test('installVsp: checksum compare is case-insensitive', async () => {
  const f = fakeFetch({ checksum: sha(binFor('2.62.1')).toUpperCase() });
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

const stateOf = () => JSON.parse(fs.readFileSync(path.join(dir, 'vsp', 'state.json'), 'utf8'));
const stateRaw = () => fs.readFileSync(path.join(dir, 'vsp', 'state.json'), 'utf8');
const content = (file) => fs.readFileSync(file, 'utf8');
const prevPath = () => path.join(dir, 'vsp', process.platform === 'win32' ? 'vsp.prev.exe' : 'vsp.prev');
const leftovers = () => fs.readdirSync(path.join(dir, 'vsp')).filter((n) => n.endsWith('.tmp'));
/** Real fs with overrides, to inject failures. */
const fsWith = (over) => ({ ...fs, ...over });
const failStateWrite = fsWith({
  writeFileSync(f, ...r) {
    if (String(f).includes('state.json')) throw new Error('DISK-FULL');
    return fs.writeFileSync(f, ...r);
  },
});
const failDownloadRename = fsWith({
  renameSync(a, b) {
    if (String(a).includes('download.')) throw new Error('RENAME-FAIL');
    return fs.renameSync(a, b);
  },
});
async function installTwo() {
  await installVsp({ fetch: fakeFetch({ latest: 'v2.61.0' }), runVersion });
  await updateVsp({ fetch: fakeFetch({ latest: 'v2.62.0' }), runVersion });
}

test('two updates in a row replace vsp.prev; rollback returns to the middle version', async () => {
  await installTwo();
  assert.equal(content(prevPath()), 'FAKEBIN:2.61.0');
  assert.deepEqual(await updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion }), { from: '2.62.0', to: '2.63.0' });
  assert.equal(content(prevPath()), 'FAKEBIN:2.62.0');
  assert.equal(stateOf().prevVersion, '2.62.0');
  assert.deepEqual(rollbackVsp(), { from: '2.63.0', to: '2.62.0' });
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.62.0');
  assert.equal(content(prevPath()), 'FAKEBIN:2.63.0');
  assert.deepEqual(leftovers(), []);
});

test('rollback undoes completed steps when a later rename fails', async () => {
  await installTwo();
  const before = stateRaw();
  let n = 0;
  const bad = fsWith({ renameSync(a, b) { n += 1; if (n === 2) throw new Error('LOCKED-BY-AV'); return fs.renameSync(a, b); } });
  assert.throws(() => rollbackVsp({ fs: bad }), (e) => e.message.includes('이전 버전으로 되돌리지 못했습니다: ') && e.message.includes('LOCKED-BY-AV'));
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.62.0');
  assert.equal(content(prevPath()), 'FAKEBIN:2.61.0');
  assert.equal(stateRaw(), before);
  assert.deepEqual(leftovers(), []);
});

test('rollback with a failing state write restores the files', async () => {
  await installTwo();
  assert.throws(() => rollbackVsp({ fs: failStateWrite }), /DISK-FULL/);
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.62.0');
  assert.equal(content(prevPath()), 'FAKEBIN:2.61.0');
  assert.equal(stateOf().version, '2.62.0');
  assert.deepEqual(leftovers(), []);
});

test('update with a failing rename into place changes nothing', async () => {
  await installTwo();
  const before = stateRaw();
  await assert.rejects(
    updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion, fs: failDownloadRename }),
    (e) => e.message.includes('업데이트하지 못했습니다: ') && e.message.includes('RENAME-FAIL'),
  );
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.62.0');
  assert.equal(content(prevPath()), 'FAKEBIN:2.61.0');
  assert.equal(stateRaw(), before);
  assert.deepEqual(leftovers(), []);
});

test('update with a failing state write restores the previous arrangement', async () => {
  await installTwo();
  await assert.rejects(updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion, fs: failStateWrite }), /DISK-FULL/);
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.62.0');
  assert.equal(content(prevPath()), 'FAKEBIN:2.61.0');
  assert.equal(stateOf().version, '2.62.0');
  assert.deepEqual(leftovers(), []);
});

test('update cleanup failure does not turn success into failure', async () => {
  await installTwo();
  const bad = fsWith({ rmSync(f, ...r) { if (String(f).endsWith('aside.tmp')) throw new Error('CLEANUP'); return fs.rmSync(f, ...r); } });
  assert.deepEqual(await updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion, fs: bad }), { from: '2.62.0', to: '2.63.0' });
  assert.equal(stateOf().version, '2.63.0');
});

test('install over an existing copy keeps it when the new binary is unusable or cannot be placed', async () => {
  await installVsp({ fetch: fakeFetch({ latest: 'v2.61.0' }), runVersion });
  const before = stateRaw();
  const flaky = (file) => { if (fs.readFileSync(file, 'utf8').includes('2.62.0')) throw new Error('boom'); return runVersion(file); };
  await assert.rejects(installVsp({ fetch: fakeFetch({ latest: 'v2.62.0' }), runVersion: flaky }), /설치하지 못했습니다: /);
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.61.0');
  assert.equal(stateRaw(), before);
  assert.deepEqual(leftovers(), []);
  await assert.rejects(installVsp({ fetch: fakeFetch({ latest: 'v2.62.0' }), runVersion, fs: failDownloadRename }), /RENAME-FAIL/);
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.61.0');
  assert.deepEqual(leftovers(), []);
});

test('checksum parser rejects near-miss names', async () => {
  const makers = [(h, a) => `${h}  x${a}`, (h, a) => `${h}  ${a}.sig`, (h, a) => `${h}  dist/${a}`];
  for (const mk of makers) {
    await assert.rejects(installVsp({ fetch: fakeFetch({ sums: (h, a) => mk(h, a) + '\n' }), runVersion }), /체크섬/);
    assert.equal(fs.existsSync(managedVspPath()), false);
  }
});

test('checksum parser accepts a leading star and identical duplicates, rejects conflicting duplicates', async () => {
  const star = fakeFetch({ sums: (h, a) => `${h.toUpperCase()} *${a}\n` });
  assert.equal((await installVsp({ fetch: star, runVersion })).version, '2.62.1');
  fs.rmSync(managedVspPath());
  const dup = fakeFetch({ sums: (h, a) => `${h}  ${a}\n${h}  ${a}\n` });
  assert.equal((await installVsp({ fetch: dup, runVersion })).version, '2.62.1');
  fs.rmSync(managedVspPath());
  const conflict = fakeFetch({ sums: (h, a) => `${h}  ${a}\n${'0'.repeat(64)}  ${a}\n` });
  await assert.rejects(installVsp({ fetch: conflict, runVersion }), /체크섬/);
  assert.equal(fs.existsSync(managedVspPath()), false);
});

test('a malformed release tag is a failure everywhere', async () => {
  const bad = fakeFetch({ latest: 'v2.62.1/../evil' });
  await assert.rejects(installVsp({ fetch: bad, runVersion }), /내려받기/);
  assert.equal(bad.calls('download/'), 0);
  await installVsp({ fetch: fakeFetch({ latest: 'v2.61.0' }), runVersion });
  await assert.rejects(updateVsp({ fetch: fakeFetch({ latest: 'latest' }), runVersion }), /내려받기/);
  assert.equal(await checkUpdate({ fetch: fakeFetch({ latest: '2.62.1?x' }), runVersion, now: () => 5, env: {} }), null);
});

test('updateVsp refuses a downgrade and changes nothing', async () => {
  await installVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion });
  const f = fakeFetch({ latest: 'v2.62.1' });
  await assert.rejects(updateVsp({ fetch: f, runVersion }), /이미 최신 버전입니다\(v2\.63\.0\)\./);
  assert.equal(f.calls('download/'), 0);
  assert.equal(content(managedVspPath()), 'FAKEBIN:2.63.0');
  assert.equal(fs.existsSync(prevPath()), false);
});

test('install and update remove leftovers of an interrupted run', async () => {
  fs.mkdirSync(path.join(dir, 'vsp'), { recursive: true });
  for (const n of ['download.123.abcd.tmp', 'aside.tmp', 'swap.tmp']) fs.writeFileSync(path.join(dir, 'vsp', n), 'x');
  await installVsp({ fetch: fakeFetch({ latest: 'v2.61.0' }), runVersion });
  assert.deepEqual(leftovers(), []);
  fs.writeFileSync(path.join(dir, 'vsp', 'download.9.zz.tmp'), 'x');
  await updateVsp({ fetch: fakeFetch({ latest: 'v2.62.0' }), runVersion });
  assert.deepEqual(leftovers(), []);
});

// --- Fix round 1 (task 11b) ---

test('vspEnv removes every SAP_ and VSP_ variable in any case and keeps the rest', async () => {
  const { vspEnv } = await import('../src/vsp-manager.mjs');
  assert.deepEqual(vspEnv({ SAP_X: '1', sap_y: '2', VSP_Z: '3', Vsp_w: '4', PATH: 'p', SAPX: 'k', MY_SAP_X: 'm' }), { PATH: 'p', SAPX: 'k', MY_SAP_X: 'm' });
});

test('the default version run is asynchronous: timers fire while it runs', async () => {
  let ticked = false;
  setTimeout(() => { ticked = true; }, 0);
  const r = await resolveVsp({ env: { RAPIA_VSP_PATH: process.execPath } });
  assert.equal(ticked, true);
  assert.match(r.version, /^\d+\.\d+\.\d+$/); assert.equal(r.managed, false);
});

test('an asynchronous runVersion is awaited everywhere', async () => {
  const later = async (file) => { await new Promise((r) => setTimeout(r, 5)); return runVersion(file); };
  assert.equal((await installVsp({ fetch: fakeFetch({}), runVersion: later })).version, '2.62.1');
  assert.deepEqual(await resolveVsp({ runVersion: later, env: {} }), { path: managedVspPath(), version: '2.62.1', managed: true });
  assert.deepEqual(await updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion: later }), { from: '2.62.1', to: '2.63.0' });
});

test('versionCache: an unchanged binary is run for its version once; a changed one again', async () => {
  placeManaged('2.62.1');
  let n = 0;
  const counting = (file) => { n++; return runVersion(file); };
  const versionCache = new Map();
  for (let i = 0; i < 3; i++) assert.equal((await resolveVsp({ runVersion: counting, env: {}, versionCache })).version, '2.62.1');
  assert.equal(n, 1);
  fs.writeFileSync(managedVspPath(), binFor('2.63.0'));
  // I14: a replaced managed binary is refused unless its hash is the recorded one, so record it as an install would.
  fs.writeFileSync(path.join(dir, 'vsp', 'state.json'), JSON.stringify({ sha256: sha(binFor('2.63.0')) }));
  fs.utimesSync(managedVspPath(), new Date(), new Date(Date.now() + 5000));
  assert.equal((await resolveVsp({ runVersion: counting, env: {}, versionCache })).version, '2.63.0');
  assert.equal(n, 2);
  await resolveVsp({ runVersion: counting, env: {} }); assert.equal(n, 3); // no cache given: always runs
});

test('recordedVersion reads state.json without running anything', async () => {
  const { recordedVersion } = await import('../src/vsp-manager.mjs');
  assert.equal(recordedVersion(), null);
  await installVsp({ fetch: fakeFetch({}), runVersion });
  assert.equal(recordedVersion(), '2.62.1');
  fs.rmSync(managedVspPath());
  assert.equal(recordedVersion(), null);
});

test('an aborted signal stops a pending download: no temp file, the managed copy unchanged', { timeout: 5000 }, async () => {
  placeManaged('2.62.1');
  fs.writeFileSync(path.join(dir, 'vsp', 'state.json'), JSON.stringify({ version: '2.62.1' }));
  const base = fakeFetch({ latest: 'v2.63.0' });
  const hanging = (url, init) => (url.endsWith(assetName()) ? new Promise(() => {}) : base(url, init));
  for (const run of [(signal) => updateVsp({ fetch: hanging, runVersion, signal }), (signal) => installVsp({ fetch: hanging, runVersion, signal })]) {
    const ac = new AbortController();
    const p = run(ac.signal);
    await new Promise((r) => setTimeout(r, 20));
    ac.abort();
    await assert.rejects(p);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'vsp')).sort(), [path.basename(managedVspPath()), 'state.json'].sort());
    assert.equal(fs.readFileSync(managedVspPath(), 'utf8'), 'FAKEBIN:2.62.1');
  }
  assert.ok(base.log.every((c) => c.init.signal instanceof AbortSignal));
});

// --- Final review: I14 ---

test('I14: install records the sha256; a managed binary changed afterwards is refused', async () => {
  await installVsp({ fetch: fakeFetch({}), runVersion });
  assert.equal(stateOf().sha256, sha(binFor('2.62.1')));
  assert.equal((await resolveVsp({ runVersion, env: {} })).version, '2.62.1');
  fs.writeFileSync(managedVspPath(), binFor('2.99.10')); // a different size: the hash cache is keyed on size and mtime
  assert.deepEqual(await resolveVsp({ runVersion, env: {} }), { error: 'vsp 파일이 설치된 것과 다릅니다. rapia vsp install로 다시 설치하세요.' });
});

test('I14: update and rollback keep the recorded sha256 in step with the files', async () => {
  await installVsp({ fetch: fakeFetch({ latest: 'v2.62.1' }), runVersion });
  await updateVsp({ fetch: fakeFetch({ latest: 'v2.63.0' }), runVersion });
  assert.equal(stateOf().sha256, sha(binFor('2.63.0'))); assert.equal(stateOf().prevSha256, sha(binFor('2.62.1')));
  rollbackVsp();
  assert.equal(stateOf().sha256, sha(binFor('2.62.1'))); assert.equal(stateOf().prevSha256, sha(binFor('2.63.0')));
  assert.equal((await resolveVsp({ runVersion, env: {} })).version, '2.62.1');
});

test('I14: a managed binary without a recorded hash is accepted once and its hash recorded', async () => {
  placeManaged('2.62.1');
  assert.equal((await resolveVsp({ runVersion, env: {} })).version, '2.62.1');
  assert.equal(stateOf().sha256, sha(binFor('2.62.1')));
  fs.writeFileSync(managedVspPath(), binFor('2.62.20'));
  assert.match((await resolveVsp({ runVersion, env: {} })).error, /설치된 것과 다릅니다/);
});

test('I14: RAPIA_VSP_PATH must be an absolute path', async () => {
  assert.deepEqual(await resolveVsp({ runVersion, env: { RAPIA_VSP_PATH: 'vsp.exe' } }), { error: 'RAPIA_VSP_PATH는 절대 경로여야 합니다.' });
  assert.deepEqual(await resolveVsp({ runVersion, env: { RAPIA_VSP_PATH: './bin/vsp' } }), { error: 'RAPIA_VSP_PATH는 절대 경로여야 합니다.' });
});

// --- Final review: deferred 49 and 50 ---

test('deferred 49: the default version run gets the environment without SAP_ and VSP_ variables', async () => {
  const { defaultRunVersion } = await import('../src/vsp-manager.mjs');
  let seen;
  const exec = (file, args, opts, cb) => { seen = { file, args, opts }; cb(null, 'vsp version v2.62.1'); };
  const out = await defaultRunVersion('some-vsp', { PATH: '/bin', SAP_PASSWORD: 'x', vsp_mode: 'y', Sap_Url: 'z' }, exec);
  assert.equal(out, 'vsp version v2.62.1'); assert.deepEqual(seen.args, ['--version']);
  assert.deepEqual(seen.opts.env, { PATH: '/bin' });
});

test('deferred 50: checkUpdate re-reads the state before writing, so it never puts an older version back', async () => {
  await installVsp({ fetch: fakeFetch({}), runVersion });
  const base = fakeFetch({ latest: 'v2.64.0' });
  const racing = async (url, init) => {
    // While the check waits for GitHub, an update finishes and records a newer version.
    const st = stateOf(); st.version = '2.63.0'; fs.writeFileSync(path.join(dir, 'vsp', 'state.json'), JSON.stringify(st));
    return base(url, init);
  };
  const r = await checkUpdate({ fetch: racing, runVersion, now: () => 5_000_000, env: {} });
  assert.equal(r.latest, '2.64.0');
  assert.equal(stateOf().version, '2.63.0'); assert.equal(stateOf().latestSeen, '2.64.0'); assert.equal(stateOf().lastCheck, 5_000_000);
});

// --- Follow-up: F ---

const STATE_UNREADABLE = { error: 'vsp 설치 기록을 읽지 못했습니다. rapia vsp install로 다시 설치하세요.' };

test('F: a state.json that exists but cannot be parsed refuses the managed copy instead of skipping the hash check', async () => {
  placeManaged('2.62.1');
  for (const bad of ['{broken', 'null', '[1]', '"x"']) {
    fs.writeFileSync(path.join(dir, 'vsp', 'state.json'), bad);
    assert.deepEqual(await resolveVsp({ runVersion, env: {} }), STATE_UNREADABLE, bad);
    assert.equal(stateRaw(), bad); // left as it is
  }
});

test('F: a state.json that cannot be read refuses the managed copy', async () => {
  placeManaged('2.62.1');
  fs.writeFileSync(path.join(dir, 'vsp', 'state.json'), '{}');
  const unreadable = fsWith({
    readFileSync(f, ...r) {
      if (String(f).includes('state.json')) { const e = new Error('EACCES: denied'); e.code = 'EACCES'; throw e; }
      return fs.readFileSync(f, ...r);
    },
  });
  assert.deepEqual(await resolveVsp({ runVersion, env: {}, fs: unreadable }), STATE_UNREADABLE);
});

test('F: an absent state.json is accepted once and recorded; if recording fails the copy is refused', async () => {
  placeManaged('2.62.1');
  assert.deepEqual(await resolveVsp({ runVersion, env: {}, fs: failStateWrite }), STATE_UNREADABLE);
  assert.equal(fs.existsSync(path.join(dir, 'vsp', 'state.json')), false);
  assert.equal((await resolveVsp({ runVersion, env: {} })).version, '2.62.1');
  assert.equal(stateOf().sha256, sha(binFor('2.62.1')));
});
