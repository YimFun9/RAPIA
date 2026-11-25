import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setSetting, readJson, callTimeoutSec, secondaryIdleMin } from '../src/store.mjs';
import { dataPath } from '../src/paths.mjs';
import { recordAuthFailure, isAuthBlocked } from '../src/authguard.mjs';
import { buildLaunch } from '../src/vsp-launch.mjs';
import { failureText } from '../src/primary.mjs';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';

let dir; let logFile; let callsFile; let stateFile; let cookieFile;
beforeEach(() => {
  dir = tempDir('rapia-secondary-');
  logFile = path.join(dir, 'vsp.log'); callsFile = path.join(dir, 'calls.log'); stateFile = path.join(dir, 'state');
  cookieFile = path.join(dir, 'cookies.txt'); fs.writeFileSync(cookieFile, 'SAP_SESSIONID_X=made-up\n');
});
afterEach(cleanupHarnesses);

const READ_ONLY_TEXT = '보조 조회로는 읽기 도구만 부를 수 있습니다.';
const SAME_TEXT = '이미 연결된 시스템입니다. 도구를 직접 부르세요.';
const BLOCK_MSG = (name) => `로그인이 2번 연속 실패해 이 시스템의 연결을 막았습니다(SAP 계정 잠금 방지). 터미널에서 rapia system set-password "${name}"으로 비번을 다시 등록하거나, 비번이 맞다면 rapia system unblock "${name}"을 실행한 뒤 다시 연결하세요.`;
const toolCalls = (h) => h.events().filter((e) => e.type === 'tool_call');
const connect = (h, system) => h.call('tools/call', { name: 'rapia_connect', arguments: { system } });
const callTool = (h, name, args = {}) => h.call('tools/call', { name, arguments: args });
const readOther = (h, system, tool, args) => callTool(h, 'rapia_read_other', args === undefined ? { system, tool } : { system, tool, arguments: args });
const childCalls = () => (fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const callsNamed = (name) => childCalls().filter((c) => c.name === name).length;
const lastLaunch = () => JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop());
async function until(cond, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}

// --- Brief tests ---

test('reads from another system while the primary stays connected', async () => {
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init();
  h.addSystem({ name: 'dev', url: 'https://d.example.invalid' }, 'pd'); h.addSystem({ name: 'qa', env: 'qa', url: 'https://q.example.invalid', sid: 'qas', client: '100' }, 'pq');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'dev' } }); const before = h.notifications.length;
  const r = await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'qa', tool: 'GetSource', arguments: { name: 'ZCL_A' } } });
  assert.equal(r.result.content[0].text, 'GetSource ok {"name":"ZCL_A"}');
  assert.equal(r.result.content.at(-1).text, '[RAPIA] 조회 시스템: qa (QAS/100) · 읽기 전용 보조 연결');
  assert.equal(h.notifications.length, before);
  assert.match(text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} })), /현재: dev/);
  const last = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop()); assert.equal(last.env.SAP_URL, 'https://q.example.invalid');
  assert.ok(h.events().some((e) => e.type === 'tool_call' && e.secondary === true && e.system === 'qa'));
});

test('the secondary is always read-only even if the system is registered writable', async () => {
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } });
  await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool: 'GetSource' } });
  const last = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop());
  assert.ok(last.argv.includes('--read-only')); assert.equal(last.argv.includes('--allow-transportable-edits'), false);
  assert.equal(last.argv.includes('--transport-choice'), false);
});

test('write tools and rapia tools are refused without starting a child', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } }); const n = h.spawnCount;
  for (const tool of ['EditSource', 'Activate', 'rapia_connect'])
    assert.match(text(await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool } })), /읽기 도구만/);
  assert.equal(h.spawnCount, n);
});

test('same system as the primary is refused; works with no primary; reuses the child', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool: 'GetSource' } });
  await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool: 'SearchObject' } }); assert.equal(h.spawnCount, 1);
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } });
  assert.match(text(await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'a', tool: 'GetSource' } })), /이미 연결된 시스템입니다/);
});

test('idle secondary is stopped after secondaryIdleMin and restarted on next use', async () => {
  let t = 0; const h = await harness({}, { now: () => t }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool: 'GetSource' } });
  t += 11 * 60_000; await h.tick();
  assert.ok(h.events().some((e) => e.type === 'disconnect' && e.secondary === true));
  await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool: 'GetSource' } }); assert.equal(h.spawnCount, 2);
});

test('a blocked system is not tried through the secondary either', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'b' }, 'pb'); recordAuthFailure(h.system('b').id); recordAuthFailure(h.system('b').id);
  assert.match(text(await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'b', tool: 'GetSource' } })), /연결을 막았습니다/); assert.equal(h.spawnCount, 0);
});

// --- B: refusals without a child ---

test('B: delete tools, the SAP tool and default-blocked tools are refused without spawning, even when unblocked', async () => {
  const h = await harness({ FAKE_VSP_TOOLS: 'SearchObject,GetSource,DeleteObject,SAP,SetTextElements' }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  setSetting('unblockedTools', ['SetTextElements']);
  for (const tool of ['DeleteObject', 'SAP', 'sap', 'SetTextElements', 'cloneobject', 'RAPIA_X', 'WriteSource']) {
    const r = await readOther(h, 'b', tool);
    assert.equal(r.result.isError, true); assert.equal(text(r), READ_ONLY_TEXT, tool);
  }
  assert.equal(h.spawnCount, 0);
  const e = toolCalls(h);
  assert.equal(e.length, 7);
  assert.ok(e.every((x) => x.secondary === true && x.ok === false && x.blocked === 'secondary_write'));
  assert.deepEqual(e.map((x) => x.tool), ['DeleteObject', 'SAP', 'sap', 'SetTextElements', 'cloneobject', 'RAPIA_X', 'WriteSource']);
});

test('B: unknown or missing system, same system and blocked system are logged refusals', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'secret-a1'); const c = h.addSystem({ name: 'c' }, 'secret-c1');
  recordAuthFailure(c.id); recordAuthFailure(c.id);
  assert.equal(text(await readOther(h, 'zz', 'GetSource')), "'zz' 시스템을 찾을 수 없습니다. rapia_systems로 목록을 확인하세요.");
  assert.equal(text(await callTool(h, 'rapia_read_other', { tool: 'GetSource' })), "'' 시스템을 찾을 수 없습니다. rapia_systems로 목록을 확인하세요.");
  await connect(h, 'a'); const n = h.spawnCount;
  const same = await readOther(h, '1', 'GetSource');
  assert.equal(same.result.isError, true); assert.equal(text(same), SAME_TEXT);
  assert.equal(text(await readOther(h, 'c', 'GetSource')), BLOCK_MSG('c'));
  assert.equal(h.spawnCount, n);
  const e = toolCalls(h);
  assert.deepEqual(e.map((x) => x.blocked), ['unknown_system', 'unknown_system', 'same_system', 'auth_blocked']);
  assert.ok(e.every((x) => x.secondary === true && x.ok === false && x.tool === 'GetSource'));
  assert.equal(e[2].system, 'a'); assert.equal(e[3].system, 'c');
});

test('B: a bad inner tool name or arguments is -32602 and nothing is started', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  for (const tool of [undefined, '', 3, ' GetSource', 'GetSource ']) {
    const r = await callTool(h, 'rapia_read_other', { system: 'b', tool });
    assert.equal(r.error.code, -32602); assert.equal(r.error.message, '도구 이름이 필요합니다');
  }
  for (const a of [null, [], 'x']) {
    const r = await callTool(h, 'rapia_read_other', { system: 'b', tool: 'GetSource', arguments: a });
    assert.equal(r.error.code, -32602); assert.equal(r.error.message, 'arguments는 객체여야 합니다');
  }
  assert.equal(h.spawnCount, 0); assert.equal(toolCalls(h).length, 0);
});

// --- C: tools the secondary child does not advertise ---

test('C: a tool the secondary child does not list is refused; the lookup ignores case', async () => {
  const h = await harness({ FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  const r = await readOther(h, 'b', 'GetSourceV2', { name: 'ZCL_A' });
  assert.equal(r.result.isError, true); assert.equal(text(r), '알 수 없는 도구입니다: GetSourceV2. 도구 목록을 확인하세요.');
  const e = toolCalls(h).pop(); assert.equal(e.blocked, 'unknown_tool'); assert.equal(e.secondary, true); assert.equal(e.system, 'b');
  assert.equal(callsNamed('GetSourceV2'), 0);
  assert.match(text(await readOther(h, 'b', 'getsource', { name: 'ZCL_A' })), /^GetSource ok \{"name":"ZCL_A"\}/);
  assert.equal(h.spawnCount, 1);
});

// --- D: launch and lifetime ---

test('D: a different system replaces the secondary; the main tool list and connection are untouched', async () => {
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init();
  h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b', url: 'https://b.example.invalid' }, 'pb'); h.addSystem({ name: 'c', url: 'https://c.example.invalid' }, 'pc');
  await connect(h, 'a');
  const list = async () => (await h.call('tools/list', {})).result.tools.map((t) => t.name);
  const before = await list(); const notes = h.notifications.length;
  await readOther(h, 'b', 'GetSource');
  const r = await readOther(h, 'c', 'GetSource');
  assert.equal(r.result.content.at(-1).text, '[RAPIA] 조회 시스템: c (100) · 읽기 전용 보조 연결');
  assert.equal(lastLaunch().env.SAP_URL, 'https://c.example.invalid'); assert.equal(h.spawnCount, 3);
  assert.ok(h.events().some((e) => e.type === 'disconnect' && e.secondary === true && e.system === 'b' && e.reason === 'switch'));
  assert.deepEqual(await list(), before); assert.equal(h.notifications.length, notes);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: a/);
  assert.equal(text(await callTool(h, 'GetSource', { name: 'Z' })), 'GetSource ok {"name":"Z"}');
});

test('D: the idle stop never interrupts a call in flight and counts from the end of the last call', async () => {
  let t = 0; const h = await harness({ FAKE_VSP_MODE: 'slow', FAKE_VSP_DELAY_MS: '300', FAKE_VSP_CALLS: callsFile }, { now: () => t }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  const pending = readOther(h, 'b', 'GetSource', { name: 'ZCL_A' });
  await until(() => callsNamed('GetSource') === 1);
  t += 11 * 60_000; await h.tick();
  assert.equal(text(await pending).split('\n')[0], 'GetSource ok {"name":"ZCL_A"}');
  await h.tick();
  assert.equal(h.events().some((e) => e.type === 'disconnect' && e.secondary === true), false);
  t += 9 * 60_000; await h.tick();
  assert.equal(h.events().some((e) => e.type === 'disconnect'), false);
  t += 2 * 60_000; await h.tick();
  assert.ok(h.events().some((e) => e.type === 'disconnect' && e.secondary === true && e.reason === 'idle'));
});

test('D: secondaryIdleMin is honoured and sanitised (not a positive number means 10)', () => {
  const home = tempDir('rapia-idle-'); const saved = process.env.RAPIA_HOME; process.env.RAPIA_HOME = home;
  try {
    assert.equal(secondaryIdleMin(), 10);
    for (const bad of ['abc', 0, -1, null, true, [5], Infinity]) { setSetting('secondaryIdleMin', bad); assert.equal(secondaryIdleMin(), 10, String(bad)); }
    setSetting('secondaryIdleMin', 2); assert.equal(secondaryIdleMin(), 2);
    fs.writeFileSync(path.join(home, 'settings.json'), '{broken'); assert.equal(secondaryIdleMin(), 10);
  } finally { if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved; }
});

test('D: a shorter secondaryIdleMin stops the secondary sooner', async () => {
  let t = 0; const h = await harness({}, { now: () => t }); await h.init(); h.addSystem({ name: 'b' }, 'pb'); setSetting('secondaryIdleMin', 1);
  await readOther(h, 'b', 'GetSource');
  t += 61_000; await h.tick();
  assert.ok(h.events().some((e) => e.type === 'disconnect' && e.secondary === true));
});

test('D: rapia_disconnect and session end stop the secondary; rapia_status shows it', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'qa', sid: 'qas', client: '200' }, 'pb');
  assert.doesNotMatch(text(await callTool(h, 'rapia_status')), /보조 연결/);
  await readOther(h, 'qa', 'GetSource');
  assert.match(text(await callTool(h, 'rapia_status')), /^보조 연결: qa \(QAS\/200\)$/m);
  assert.equal(text(await callTool(h, 'rapia_disconnect')), '연결을 끊었습니다');
  assert.ok(h.events().some((e) => e.type === 'disconnect' && e.secondary === true && e.reason === 'user'));
  assert.doesNotMatch(text(await callTool(h, 'rapia_status')), /보조 연결/);
  await connect(h, 'a'); await readOther(h, 'qa', 'GetSource');
  await h.close();
  const ends = h.events().filter((e) => e.type === 'disconnect' && e.reason === 'session_end');
  assert.equal(ends.filter((e) => e.secondary === true).length, 1); assert.equal(ends.filter((e) => !e.secondary).length, 1);
});

test('D: an unexpected exit of the secondary clears it quietly and the next call starts a fresh one', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'crash-on-call' }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  const r = await readOther(h, 'b', 'GetSource');
  assert.equal(r.result.isError, true); assert.match(text(r), /vsp가 종료됐습니다/);
  await until(() => h.events().some((e) => e.type === 'child_exit'));
  const ex = h.events().find((e) => e.type === 'child_exit'); assert.equal(ex.secondary, true); assert.equal(ex.system, 'b');
  assert.equal(h.count('notifications/tools/list_changed'), 0);
  assert.doesNotMatch(text(await callTool(h, 'rapia_status')), /보조 연결/);
  h.childEnv.FAKE_VSP_MODE = '';
  assert.match(text(await readOther(h, 'b', 'GetSource')), /^GetSource ok/); assert.equal(h.spawnCount, 2);
});

// --- E: decoration, events, shared accounting ---

test('E: error results get the hint line and then the secondary line, never the target line', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: 'Parameter corrNr could not be found' }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  const c = (await readOther(h, 'b', 'GetSource')).result.content;
  assert.match(c.at(-2).text, /^\[RAPIA 안내\] /); assert.equal(c.at(-1).text, '[RAPIA] 조회 시스템: b (100) · 읽기 전용 보조 연결');
  assert.equal(c.some((x) => x.text.includes('대상 시스템')), false);
});

test('E: expiry on the secondary re-logs in once and retries; events carry secondary', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-once', FAKE_VSP_STATE: stateFile }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  const r = await readOther(h, 'b', 'GetSource');
  assert.match(text(r), /^GetSource ok/); assert.equal(h.spawnCount, 2);
  const ev = h.events();
  assert.ok(ev.some((e) => e.type === 'expired' && e.secondary === true && e.recovered === true));
  assert.equal(ev.filter((e) => e.type === 'connect' && e.secondary === true && e.system === 'b').length, 2);
  assert.equal(ev.filter((e) => e.type === 'tool_call').length, 1);
  assert.equal(h.count('notifications/tools/list_changed'), 0);
});

test('E: a timeout on the secondary is logged with secondary', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'hang' }); setSetting('callTimeoutSec', 1); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  const r = await readOther(h, 'b', 'GetSource');
  assert.match(text(r), /GetSource가 1초 안에 끝나지 않았습니다/);
  assert.ok(h.events().some((e) => e.type === 'timeout' && e.secondary === true && e.system === 'b'));
  assert.equal(toolCalls(h).pop().ok, false);
});

test('E: secondary login failures count toward the same per-system counter as the main path', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init(); const b = h.addSystem({ name: 'b' }, 'pb');
  const first = await readOther(h, 'b', 'GetSource');
  assert.equal(first.result.isError, true); assert.match(text(first), /연결 확인 조회가 실패했습니다/);
  assert.ok(h.events().some((e) => e.type === 'connect_failed' && e.secondary === true && e.authFailure === true));
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[b.id].count, 1);
  assert.match(text(await connect(h, 'b')), /연결을 막았습니다/);
  assert.equal(isAuthBlocked(b.id), true); assert.equal(h.spawnCount, 2);
  assert.equal(text(await readOther(h, 'b', 'GetSource')), BLOCK_MSG('b')); assert.equal(h.spawnCount, 2);
  const e = toolCalls(h); assert.equal(e.length, 2); assert.equal(e[0].ok, false); assert.equal(e[1].blocked, 'auth_blocked');
});

// --- F: carried items ---

test('F: failureText falls back to the error message when there is neither probe text nor stderr', () => {
  assert.equal(failureText(new Error('spawn vsp ENOENT')), 'spawn vsp ENOENT');
  assert.equal(failureText(Object.assign(new Error('m'), { stderrTail: '\n  \n' })), 'm');
  assert.equal(failureText(Object.assign(new Error('m'), { stderrTail: 'a\nlast' })), 'last');
  assert.equal(failureText(Object.assign(new Error('m'), { probeText: '' })), '');
});

test('F: a spawn error without stderr is classified on its message (a missing vsp is not a login failure)', async () => {
  const h = await harness(); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
  h.spawnError = new Error('spawn C:\\x\\vsp.exe ENOENT');
  for (let i = 0; i < 3; i++) assert.match(text(await connect(h, 's')), /ENOENT/);
  assert.equal(isAuthBlocked(s.id), false); assert.equal(h.spawnCount, 3);
});

// I6: an unwritable counter is now found when the attempt is reserved, before vsp starts.
test('F: when the failure counter cannot be read or written the secondary is refused without starting vsp', async () => {
  let corrupt = false;
  const resolveVsp = async () => {
    if (corrupt) fs.writeFileSync(dataPath('state', 'auth-fail.json'), '{broken');
    return { path: process.execPath, version: '2.62.1' };
  };
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }, { resolveVsp }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  fs.mkdirSync(path.join(h.home, 'state'), { recursive: true }); corrupt = true;
  assert.equal(text(await readOther(h, 's', 'GetSource')), '로그인 실패 기록(state/auth-fail.json)을 읽지 못했습니다. 파일을 확인하세요.');
  assert.equal(h.spawnCount, 0); assert.equal(toolCalls(h).pop().blocked, 'state_error');
  fs.rmSync(dataPath('state', 'auth-fail.json')); corrupt = false;
  assert.match(text(await readOther(h, 's', 'GetSource')), /연결 확인 조회가 실패했습니다/); assert.equal(h.spawnCount, 1);
});

test('F: callTimeoutSec is clamped to 1..3600 and buildLaunch passes the same value', () => {
  const home = tempDir('rapia-timeout-'); const saved = process.env.RAPIA_HOME; process.env.RAPIA_HOME = home;
  const sys = { id: '0a1b2c3d', name: 's', env: 'dev', url: 'https://s.example.invalid', client: '100', auth: 'basic', user: 'u', readOnly: false, extraArgs: [] };
  const arg = () => { const a = buildLaunch(sys, { vspPath: 'v', secret: 'p', baseEnv: {} }).args; return a[a.indexOf('--call-timeout') + 1]; };
  try {
    for (const [value, want] of [[undefined, 600], ['abc', 600], [0, 600], [-5, 600], [Infinity, 600], [null, 600], [0.2, 1], [5, 5], [5000, 3600], [3600, 3600]]) {
      if (value !== undefined) setSetting('callTimeoutSec', value);
      assert.equal(callTimeoutSec(), want, String(value)); assert.equal(arg(), String(want), String(value));
    }
    fs.writeFileSync(path.join(home, 'settings.json'), '{broken'); assert.equal(callTimeoutSec(), 600); assert.equal(arg(), '600');
  } finally { if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved; }
});

// --- Fix round 1 ---

const failCount = (id) => readJson(dataPath('state', 'auth-fail.json'), {})[id]?.count ?? 0;

test('C1: parallel secondary logins to one system are serialised and the block is checked when each login starts', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init(); const b = h.addSystem({ name: 'b' }, 'secret-b1');
  const rs = await Promise.all(Array.from({ length: 6 }, () => readOther(h, 'b', 'GetSource')));
  assert.ok(h.spawnCount <= 2, `spawnCount ${h.spawnCount}`); assert.equal(failCount(b.id), 2);
  assert.ok(rs.every((r) => r.result && r.result.isError === true)); assert.equal(h.unmatched.length, 0);
  const e = toolCalls(h); assert.equal(e.length, 6);
  const refused = e.filter((x) => x.blocked === 'auth_blocked');
  assert.equal(refused.length, 6 - h.spawnCount); assert.ok(refused.every((x) => x.secondary === true && x.ok === false));
  assert.ok(rs.filter((r) => text(r) === BLOCK_MSG('b')).length >= 6 - h.spawnCount);
});

test('C1: logins are serialised across the main and the secondary connection', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init(); const b = h.addSystem({ name: 'b' }, 'secret-b1');
  await connect(h, 'b'); assert.equal(failCount(b.id), 1); assert.equal(h.spawnCount, 1);
  const [r1, r2] = await Promise.all([readOther(h, 'b', 'GetSource'), connect(h, 'b')]);
  assert.ok(h.spawnCount <= 2, `spawnCount ${h.spawnCount}`); assert.equal(failCount(b.id), 2);
  assert.equal(r1.result.isError, true); assert.equal(r2.result.isError, true);
  assert.ok([text(r1), text(r2)].some((t) => t === BLOCK_MSG('b')));
});

test('C1: parallel main connect and secondary read on a healthy system both succeed, one child each', async () => {
  const h = await harness(); await h.init(); const b = h.addSystem({ name: 'b' }, 'secret-b1');
  const [r1, r2] = await Promise.all([readOther(h, 'b', 'GetSource', { name: 'ZCL_A' }), connect(h, 'b')]);
  assert.match(text(r1), /^GetSource ok \{"name":"ZCL_A"\}/); assert.equal(text(r2), 'b 연결됨 · 100 · 쓰기 가능');
  assert.equal(h.spawnCount, 2); assert.equal(failCount(b.id), 0);
});

test('C1: session end completes while a login waits on the lock, and the waiter never spawns', { timeout: 20000 }, async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail', FAKE_VSP_PROBE_DELAY_MS: '400' }); await h.init(); h.addSystem({ name: 'b' }, 'secret-b1');
  const p1 = readOther(h, 'b', 'GetSource');
  const p2 = connect(h, 'b');
  await until(() => h.spawnCount === 1);
// M12: no wall-clock bound; a hang here fails through the test timeout instead.
  await h.close();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.result.isError, true); assert.equal(r2.result.isError, true);
  assert.equal(h.spawnCount, 1);
  assert.ok(h.events().some((e) => e.type === 'session_end'));
});

test('I1: a stored record with a forbidden extra option is refused at launch, nothing is spawned', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'secret-a1'); h.addSystem({ name: 'b' }, 'secret-b1');
  const file = path.join(h.home, 'systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.systems.find((s) => s.name === 'b').extraArgs = ['--read-only=false'];
  fs.writeFileSync(file, JSON.stringify(data));
  const r = await readOther(h, 'b', 'GetSource');
  // I3: the record is validated before anything else, so the refusal is the invalid-record text naming the option.
  assert.equal(r.result.isError, true); assert.match(text(r), /^등록 정보가 올바르지 않아 연결하지 않았습니다: .*--read-only=false/);
  assert.match(text(await connect(h, 'b')), /^등록 정보가 올바르지 않아 연결하지 않았습니다: .*--read-only=false/);
  assert.equal(h.spawnCount, 0);
});

test('Ruling: the secondary forwards only allow-listed read tools', async () => {
  const { isSecondaryReadTool, SECONDARY_READ_TOOLS } = await import('../src/guards.mjs');
  assert.ok(Object.isFrozen(SECONDARY_READ_TOOLS));
  for (const n of ['getSOURCE', 'SEARCHobject', 'grepObjects', 'LISTdumps', 'findDefinition', 'compareSource', 'ANALYZEcallGraph', 'checkThing', 'ui5getapp', 'UI5ListApps', 'syntaxcheck', 'RUNQUERY', 'gitTypes', 'PrettyPrint'])
    assert.equal(isSecondaryReadTool(n), true, n);
  const refusedNames = ['DebuggerAttach', 'DebuggerStep', 'RunUnitTests', 'RunATCCheck', 'ExportToFile', 'GitExport', 'TraceExecution', 'SetBreakpoint', 'RunReport', 'CallRFC', 'SyntaxCheckAll', 'RunQueryX', 'Activate', 'AMDPDebuggerStart'];
  for (const n of refusedNames) assert.equal(isSecondaryReadTool(n), false, n);
  const h = await harness({ FAKE_VSP_TOOLS: 'SearchObject,GetSource,GitTypes' }); await h.init(); h.addSystem({ name: 'b' }, 'secret-b1');
  // C1: the two arbitrary-execution names now get their own refusal; every other name the read-only text.
  const exec = ['RunReport', 'CallRFC'];
  for (const n of refusedNames) assert.equal(text(await readOther(h, 'b', n)), exec.includes(n) ? `${n}는 임의의 프로그램이나 함수를 실행하는 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.` : READ_ONLY_TEXT, n);
  assert.equal(h.spawnCount, 0);
  assert.ok(toolCalls(h).every((x) => x.blocked === (exec.includes(x.tool) ? 'arbitrary_exec' : 'secondary_write')));
  assert.equal((await callTool(h, 'rapia_read_other', { system: 'b', tool: 'GetSource ' })).error.code, -32602);
  assert.match(text(await readOther(h, 'b', 'gitTypes')), /^GitTypes ok/);
});

test('Small: unreadable systems.json or failure state in the secondary checks is a logged refusal, not -32603', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'b' }, 'secret-b1');
  fs.mkdirSync(path.join(h.home, 'state'), { recursive: true });
  fs.writeFileSync(path.join(h.home, 'state', 'auth-fail.json'), '{broken');
  const s = await readOther(h, 'b', 'GetSource');
  assert.equal(s.error, undefined); assert.equal(s.result.isError, true); assert.match(text(s), /로그인 실패 기록.*읽지 못했습니다/);
  fs.writeFileSync(path.join(h.home, 'systems.json'), '{broken');
  const r = await readOther(h, 'b', 'GetSource');
  assert.equal(r.error, undefined); assert.equal(r.result.isError, true); assert.match(text(r), /시스템 목록.*읽지 못했습니다/);
  const e = toolCalls(h); assert.equal(e.length, 2);
  assert.ok(e.every((x) => x.blocked === 'state_error' && x.secondary === true && x.ok === false));
  assert.equal(h.spawnCount, 0);
});

test('Small: rapia_connect to the system the secondary is on stops the secondary first', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'b' }, 'secret-b1');
  await readOther(h, 'b', 'GetSource');
  assert.equal(text(await connect(h, 'b')), 'b 연결됨 · 100 · 쓰기 가능');
  const ev = h.events();
  const stop = ev.findIndex((e) => e.type === 'disconnect' && e.secondary === true && e.system === 'b');
  const main = ev.findIndex((e) => e.type === 'connect' && !e.secondary);
  assert.ok(stop >= 0 && stop < main, `stop ${stop} main ${main}`);
  assert.equal(ev[stop].reason, 'primary_connect');
  assert.doesNotMatch(text(await callTool(h, 'rapia_status')), /보조 연결/);
});

test('rapia_read_other refuses GrepObjects on a class include without starting a child', async () => {
  const h = await harness({ FAKE_VSP_CALLS: callsFile, FAKE_VSP_TOOLS: 'GrepObjects,GetSource' }); await h.init();
  h.addSystem({ name: 'b' }, 'pb');
  const r = await readOther(h, 'b', 'GrepObjects', { object_urls: ['/sap/bc/adt/oo/classes/ZBP_A/includes/implementations'], pattern: 'X' });
  assert.equal(r.result.isError, true); assert.match(text(r), /GetSource에 include/);
  assert.equal(toolCalls(h).pop().blocked, 'class_include_grep');
  assert.equal(h.spawnCount, 0);
});
