import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isAuthBlocked } from '../src/authguard.mjs';
import { harness, cleanupHarnesses, text } from '../test-support/harness.mjs';

afterEach(cleanupHarnesses);

const NOT_INSTALLED = 'vsp가 설치돼 있지 않습니다. rapia_vsp 도구의 install로 설치할 수 있습니다.';
const RECONNECT = '연결을 끊었습니다. 다시 연결하세요.';
const USER_SPECIFIED = '사용자가 지정한 vsp는 RAPIA가 바꾸지 않습니다.';
const USER_SPECIFIED_INSTALL = 'RAPIA_VSP_PATH로 vsp를 직접 지정한 상태입니다. 지정을 없앤 뒤 설치하세요.';
const BAD_ACTION = 'action은 status, install, update, rollback 중 하나여야 합니다.';
const NOTICE = 'vsp 새 버전 v2.63.0이 있습니다(현재 v2.62.1). 올리려면 "vsp 업데이트해"라고 하세요.';
const CONNECTED_A = 'a 연결됨 · 100 · 쓰기 가능';

const managedVsp = async () => ({ path: process.execPath, version: '2.62.1', managed: true });
const userVsp = async () => ({ path: process.execPath, version: '2.62.1', managed: false });
const missingVsp = async () => ({ error: NOT_INSTALLED });
const newer = { current: '2.62.1', latest: '2.63.0', updateAvailable: true };

/** An async stub that counts its calls. */
function stub(impl) {
  const f = async (...a) => { f.calls++; return impl(...a); };
  f.calls = 0;
  return f;
}
const vspTool = (h, action) => h.call('tools/call', { name: 'rapia_vsp', arguments: action === undefined ? {} : { action } });
const connect = (h, system) => h.call('tools/call', { name: 'rapia_connect', arguments: { system } });
const readOther = (h, system, tool) => h.call('tools/call', { name: 'rapia_read_other', arguments: { system, tool } });
const ofType = (h, type) => h.events().filter((e) => e.type === type);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await sleep(10);
  }
}
function keepPrevious(home, version) {
  const dir = path.join(home, 'vsp');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, process.platform === 'win32' ? 'vsp.prev.exe' : 'vsp.prev'), 'x');
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ version: '2.62.1', prevVersion: version }));
}

// --- A: resolving vsp ---

test('connect without vsp explains how to install instead of crashing', async () => {
  const h = await harness({}, { resolveVsp: missingVsp });
  await h.init(); h.addSystem({ name: 's' }, 'pw');
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  assert.equal(r.result.isError, true); assert.match(text(r), /rapia_vsp/); assert.equal(isAuthBlocked(h.system('s').id), false);
  for (let i = 0; i < 2; i++) await connect(h, 's');
  assert.equal(isAuthBlocked(h.system('s').id), false); assert.equal(h.spawnCount, 0);
  assert.ok(ofType(h, 'connect_failed').every((e) => e.authFailure !== true));
});

test('a vsp resolver given through deps.vsp is used when no top-level resolver is given', async () => {
  const h = await harness({}, { vsp: { resolveVsp: missingVsp } }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  assert.equal(text(await connect(h, 's')), NOT_INSTALLED);
});

// --- B: rapia_vsp ---

test('rapia_vsp status: path, version, managed copy, latest version with update, kept version', async () => {
  const checkUpdate = stub(() => newer);
  const h = await harness({}, { resolveVsp: managedVsp, vsp: { checkUpdate } }); await h.init();
  keepPrevious(h.home, '2.50.0');
  const r = await vspTool(h, 'status');
  assert.equal(r.result.isError, undefined);
  assert.equal(text(r), [
    `vsp 위치: ${process.execPath}`, 'vsp 버전: v2.62.1', '종류: RAPIA가 관리하는 사본',
    '최신 버전: v2.63.0 (업데이트 가능)', '보관 중인 이전 버전: v2.50.0',
  ].join('\n'));
  assert.equal(checkUpdate.calls, 1);
  assert.equal(ofType(h, 'tool_call').length, 0);
});

test('rapia_vsp status: up to date, and a user-specified vsp is not checked for updates', async () => {
  const h1 = await harness({}, { resolveVsp: managedVsp, vsp: { checkUpdate: async () => ({ ...newer, latest: '2.62.1', updateAvailable: false }) } }); await h1.init();
  assert.match(text(await vspTool(h1, 'status')), /^최신 버전: v2\.62\.1 \(최신 상태\)$/m);
  await h1.close();
  const checkUpdate = stub(() => newer);
  const h2 = await harness({}, { resolveVsp: userVsp, vsp: { checkUpdate } }); await h2.init();
  const t = text(await vspTool(h2, 'status'));
  assert.match(t, /^종류: 사용자 지정 파일\(RAPIA_VSP_PATH\)$/m); assert.doesNotMatch(t, /최신 버전/);
  assert.equal(checkUpdate.calls, 0);
});

test('rapia_vsp status without a resolvable vsp gives the resolver error', async () => {
  const h = await harness({}, { resolveVsp: missingVsp }); await h.init();
  const r = await vspTool(h, 'status');
  assert.equal(r.result.isError, undefined);
  assert.equal(text(r), `${NOT_INSTALLED}\n보관 중인 이전 버전: 없음`);
});

test('rapia_vsp status never throws: a failing resolver or update check becomes a line', async () => {
  const h1 = await harness({}, { resolveVsp: managedVsp, vsp: { checkUpdate: async () => { throw new Error('offline'); } } }); await h1.init();
  const r1 = await vspTool(h1, 'status');
  assert.equal(r1.result.isError, undefined); assert.match(text(r1), /^최신 버전: 확인하지 못했습니다$/m);
  await h1.close();
  const h2 = await harness({}, { resolveVsp: async () => { throw new Error('boom'); } }); await h2.init();
  const r2 = await vspTool(h2, 'status');
  assert.equal(r2.result.isError, undefined); assert.equal(text(r2), 'vsp: 확인하지 못했습니다\n보관 중인 이전 버전: 없음');
});

test('rapia_vsp install with nothing connected: installs, logs vsp_install, no reconnect sentence', async () => {
  const installVsp = stub(() => ({ version: '2.62.1' }));
  const h = await harness({}, { resolveVsp: missingVsp, vsp: { installVsp } }); await h.init();
  const r = await vspTool(h, 'install');
  assert.equal(r.result.isError, undefined); assert.equal(text(r), 'vsp v2.62.1을 설치했습니다.');
  assert.equal(installVsp.calls, 1);
  const [e] = ofType(h, 'vsp_install');
  assert.deepEqual([e.from, e.to, e.ok], [null, '2.62.1', true]);
  assert.equal(ofType(h, 'disconnect').length, 0); assert.equal(ofType(h, 'tool_call').length, 0);
});

test('rapia_vsp update stops the main and the secondary connection first, then updates', async () => {
  let seenAtCall = null;
  const updateVsp = stub(() => { seenAtCall = ofType(h2, 'disconnect').length; return { from: '2.62.1', to: '2.63.0' }; });
  const h2 = await harness({}, { resolveVsp: managedVsp, vsp: { updateVsp } });
  await h2.init(); h2.addSystem({ name: 'a' }, 'pa'); h2.addSystem({ name: 'b' }, 'pb');
  assert.equal(text(await connect(h2, 'a')), CONNECTED_A);
  assert.match(text(await readOther(h2, 'b', 'GetSource')), /^GetSource ok/);
  const r = await vspTool(h2, 'update');
  assert.equal(r.result.isError, undefined);
  assert.equal(text(r), `vsp를 v2.62.1에서 v2.63.0로 올렸습니다.\n${RECONNECT}`);
  assert.equal(seenAtCall, 2);
  const stops = ofType(h2, 'disconnect');
  assert.equal(stops.length, 2);
  assert.ok(stops.some((e) => e.system === 'a' && !e.secondary && e.reason === 'vsp_update'));
  assert.ok(stops.some((e) => e.system === 'b' && e.secondary === true && e.reason === 'vsp_update'));
  const [e] = ofType(h2, 'vsp_update');
  assert.deepEqual([e.from, e.to, e.ok], ['2.62.1', '2.63.0', true]);
  const after = await h2.call('tools/call', { name: 'GetSource', arguments: { name: 'Z' } });
  assert.equal(after.result.isError, true); assert.match(text(after), /연결된 시스템이 없습니다/);
  assert.doesNotMatch(text(await h2.call('tools/call', { name: 'rapia_status', arguments: {} })), /보조 연결/);
  assert.ok(h2.count('notifications/tools/list_changed') >= 2);
  assert.equal(updateVsp.calls, 1);
});

test('a failing rapia_vsp update is an error with the message, logged with ok false and the reason', async () => {
  const msg = '업데이트하지 못했습니다: 내려받기 실패: HTTP 500';
  const updateVsp = stub(() => { throw new Error(msg); });
  const h = await harness({}, { resolveVsp: managedVsp, vsp: { updateVsp } }); await h.init(); h.addSystem({ name: 'a' }, 'pa');
  const r1 = await vspTool(h, 'update');
  assert.equal(r1.result.isError, true); assert.equal(text(r1), msg);
  await connect(h, 'a');
  const r2 = await vspTool(h, 'update');
  assert.equal(r2.result.isError, true); assert.equal(text(r2), `${msg}\n${RECONNECT}`);
  const ev = ofType(h, 'vsp_update');
  assert.equal(ev.length, 2);
  assert.ok(ev.every((e) => e.ok === false && e.reason === msg && e.from === '2.62.1' && e.to === null));
  assert.equal(updateVsp.calls, 2);
});

test('rapia_vsp rollback reports the swap', async () => {
  const rollbackVsp = stub(() => ({ from: '2.63.0', to: '2.62.1' }));
  const h = await harness({}, { resolveVsp: managedVsp, vsp: { rollbackVsp } }); await h.init();
  assert.equal(text(await vspTool(h, 'rollback')), 'vsp를 v2.63.0에서 v2.62.1로 되돌렸습니다.');
  const [e] = ofType(h, 'vsp_rollback'); assert.deepEqual([e.from, e.to, e.ok], ['2.63.0', '2.62.1', true]);
});

test('a user-specified vsp is never changed: update, rollback and install refused, nothing stopped', async () => {
  const installVsp = stub(() => ({ version: '9.9.9' })); const updateVsp = stub(() => ({})); const rollbackVsp = stub(() => ({}));
  const h = await harness({}, { resolveVsp: userVsp, vsp: { installVsp, updateVsp, rollbackVsp } }); await h.init();
  h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await connect(h, 'a'); await readOther(h, 'b', 'GetSource');
  for (const [action, want] of [['update', USER_SPECIFIED], ['rollback', USER_SPECIFIED], ['install', USER_SPECIFIED_INSTALL]]) {
    const r = await vspTool(h, action);
    assert.equal(r.result.isError, true, action); assert.equal(text(r), want, action);
  }
  assert.equal(installVsp.calls + updateVsp.calls + rollbackVsp.calls, 0);
  assert.equal(ofType(h, 'disconnect').length, 0);
  assert.equal(text(await h.call('tools/call', { name: 'GetSource', arguments: { name: 'Z' } })), 'GetSource ok {"name":"Z"}');
});

test('rapia_vsp with an invalid action is an error', async () => {
  const h = await harness(); await h.init();
  for (const action of [undefined, '', 'x', 'STATUS', 3, ['status']]) {
    const r = await vspTool(h, action);
    assert.equal(r.result.isError, true, String(action)); assert.equal(text(r), BAD_ACTION, String(action));
  }
});

test('the rapia_vsp description names the download source and when each action may be called', async () => {
  const h = await harness(); await h.init();
  const t = (await h.call('tools/list', {})).result.tools.find((x) => x.name === 'rapia_vsp');
  assert.deepEqual(t.inputSchema.properties.action.enum, ['status', 'install', 'update', 'rollback']);
  assert.deepEqual(t.inputSchema.required, ['action']);
  for (const w of ['GitHub', 'oisee/vibing-steampunk', '동의', 'status', 'install', 'update', 'rollback']) assert.ok(t.description.includes(w), w);
});

// --- C: update notice on connect ---

test('a successful connect mentions a newer vsp', async () => {
  const h = await harness({}, { resolveVsp: managedVsp, vsp: { checkUpdate: async () => newer } }); await h.init(); h.addSystem({ name: 'a' }, 'pa');
  const r = await connect(h, 'a');
  assert.equal(r.result.isError, undefined); assert.equal(text(r), `${CONNECTED_A}\n${NOTICE}`);
});

test('no notice when the check finds nothing, fails, or is slower than the cap', async () => {
  const cases = [
    async () => null,
    async () => ({ ...newer, latest: '2.62.1', updateAvailable: false }),
    async () => { throw new Error('offline'); },
    () => { throw new Error('sync throw'); },
    () => sleep(1000).then(() => newer),
  ];
  for (const checkUpdate of cases) {
    const h = await harness({}, { resolveVsp: managedVsp, vsp: { checkUpdate }, vspCheckMs: 50 }); await h.init(); h.addSystem({ name: 'a' }, 'pa');
    const started = Date.now();
    const r = await connect(h, 'a');
    assert.equal(r.result.isError, undefined); assert.equal(text(r), CONNECTED_A);
    assert.ok(Date.now() - started < 900, `took ${Date.now() - started} ms`);
    await h.close();
  }
});

test('no notice on a failed connect, for a user-specified vsp, or on rapia_read_other', async () => {
  const c1 = stub(() => newer);
  const h1 = await harness({ FAKE_VSP_MODE: 'probe-fail' }, { resolveVsp: managedVsp, vsp: { checkUpdate: c1 } }); await h1.init(); h1.addSystem({ name: 'a' }, 'pa');
  const r1 = await connect(h1, 'a');
  assert.equal(r1.result.isError, true); assert.doesNotMatch(text(r1), /새 버전/); assert.equal(c1.calls, 0);
  await h1.close();
  const c2 = stub(() => newer);
  const h2 = await harness({}, { resolveVsp: userVsp, vsp: { checkUpdate: c2 } }); await h2.init(); h2.addSystem({ name: 'a' }, 'pa'); h2.addSystem({ name: 'b' }, 'pb');
  assert.equal(text(await connect(h2, 'a')), CONNECTED_A); assert.equal(c2.calls, 0);
  await h2.close();
  const h3 = await harness({}, { resolveVsp: managedVsp, vsp: { checkUpdate: async () => newer } }); await h3.init(); h3.addSystem({ name: 'b' }, 'pb');
  assert.doesNotMatch(text(await readOther(h3, 'b', 'GetSource')), /새 버전/);
});

// --- Ordering and session end ---

test('rapia_connect then rapia_vsp update in parallel: the update runs second and disconnects', async () => {
  let connectedAtCall = null;
  const h2 = await harness({}, { resolveVsp: managedVsp, vsp: { updateVsp: async () => { connectedAtCall = ofType(h2, 'connect').length; return { from: '2.62.1', to: '2.63.0' }; } } });
  await h2.init(); h2.addSystem({ name: 'a' }, 'pa');
  const [c, u] = await Promise.all([connect(h2, 'a'), vspTool(h2, 'update')]);
  assert.equal(text(c), CONNECTED_A);
  assert.equal(text(u), `vsp를 v2.62.1에서 v2.63.0로 올렸습니다.\n${RECONNECT}`);
  assert.equal(connectedAtCall, 1);
  assert.match(text(await h2.call('tools/call', { name: 'rapia_systems', arguments: {} })), /현재: 연결 없음/);
  assert.equal(h2.unmatched.length, 0);
});

test('rapia_vsp update then rapia_connect in parallel: the connect waits for the update', async () => {
  let spawnsAtCall = null;
  const h = await harness({}, { resolveVsp: managedVsp, vsp: { updateVsp: async () => { await sleep(100); spawnsAtCall = h.spawnCount; return { from: '2.62.1', to: '2.63.0' }; } } });
  await h.init(); h.addSystem({ name: 'a' }, 'pa');
  const [u, c] = await Promise.all([vspTool(h, 'update'), connect(h, 'a')]);
  assert.equal(text(u), 'vsp를 v2.62.1에서 v2.63.0로 올렸습니다.');
  assert.equal(text(c), CONNECTED_A);
  assert.equal(spawnsAtCall, 0);
  assert.match(text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} })), /현재: a/);
  assert.equal(h.unmatched.length, 0);
});

test('closing the input during an install: the install finishes and is answered, a queued change is not run', async () => {
  let release;
  const installVsp = stub(() => new Promise((r) => { release = () => r({ version: '2.62.1' }); }));
  const h = await harness({}, { resolveVsp: missingVsp, vsp: { installVsp } }); await h.init();
  const first = vspTool(h, 'install');
  await until(() => installVsp.calls === 1);
  const second = vspTool(h, 'install');
  await sleep(20);
  let closed = false;
  const closing = h.close().then(() => { closed = true; });
  await sleep(50);
  assert.equal(closed, false); // the session waits for the install so the binary is never left half replaced
  release();
  await closing;
  assert.equal(text(await first), 'vsp v2.62.1을 설치했습니다.');
  const r2 = await second;
  assert.equal(r2.result.isError, true); assert.equal(text(r2), '세션이 끝나 vsp를 바꾸지 않았습니다.');
  assert.equal(installVsp.calls, 1);
  const types = h.events().map((e) => e.type);
  assert.ok(types.indexOf('vsp_install') < types.indexOf('session_end'));
});

// --- D: vsp version at session start ---

test('session_start carries the vsp version', async () => {
  const h = await harness({}, { resolveVsp: managedVsp }); await h.init();
  await until(() => ofType(h, 'session_start').length === 1);
  assert.equal(ofType(h, 'session_start')[0].vspVersion, '2.62.1');
});

test('a failing or hanging vsp lookup never breaks or delays initialize', async () => {
  const h1 = await harness({}, { resolveVsp: async () => { throw new Error('boom'); } });
  const i1 = await h1.init();
  assert.equal(i1.result.serverInfo.name, 'rapia');
  await until(() => ofType(h1, 'session_start').length === 1);
  assert.equal(ofType(h1, 'session_start')[0].vspVersion, undefined);
  await h1.close();
  const h2 = await harness({}, { resolveVsp: () => new Promise(() => {}), vspCheckMs: 50 });
  const started = Date.now();
  const i2 = await h2.init();
  assert.ok(Date.now() - started < 40, `initialize took ${Date.now() - started} ms`); assert.equal(i2.result.serverInfo.name, 'rapia');
  await h2.close();
  const s = ofType(h2, 'session_start'); assert.equal(s.length, 1); assert.equal(s[0].vspVersion, undefined);
  const types = h2.events().map((e) => e.type); assert.ok(types.indexOf('session_start') < types.indexOf('session_end'));
});
