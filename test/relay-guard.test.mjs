import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setSetting, readJson } from '../src/store.mjs';
import { dataPath } from '../src/paths.mjs';
import { clearAuthFailures, isAuthBlocked, recordAuthFailure } from '../src/authguard.mjs';
import { isDeleteTool } from '../src/guards.mjs';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';

let dir; let logFile; let stateFile; let cookieFile; let callsFile;
beforeEach(() => {
  dir = tempDir('rapia-guard-');
  logFile = path.join(dir, 'vsp.log'); stateFile = path.join(dir, 'state'); cookieFile = path.join(dir, 'cookies.txt');
  callsFile = path.join(dir, 'calls.log');
  fs.writeFileSync(cookieFile, 'SAP_SESSIONID_X=made-up\n');
});
afterEach(cleanupHarnesses);

const NO_CTS = 'CTS 번호가 없습니다. 임의로 고르지 말고 사용자에게 "사용할 CTS가 있습니까?"라고 물으세요. 있으면 번호를 받아 transport 인자로 넘기고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만든 뒤 그 번호를 넘기세요. 로컬($TMP) 오브젝트라면 transport에 "$TMP"를 넘기세요.';
const BLOCK_MSG = (name) => `로그인이 2번 연속 실패해 이 시스템의 연결을 막았습니다(SAP 계정 잠금 방지). 터미널에서 rapia system set-password "${name}"으로 비번을 다시 등록하거나, 비번이 맞다면 rapia system unblock "${name}"을 실행한 뒤 다시 연결하세요.`;
const toolCalls = (h) => h.events().filter((e) => e.type === 'tool_call');
const connect = (h, system) => h.call('tools/call', { name: 'rapia_connect', arguments: { system } });
const callTool = (h, name, args = {}) => h.call('tools/call', { name, arguments: args });
// Every tools/call the fake vsp received (FAKE_VSP_CALLS), probe included.
const childCalls = () => (fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const callsNamed = (name) => childCalls().filter((c) => c.name === name).length;
/** Polls cond every 20 ms, rejects after ms. */
async function until(cond, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}
const RELOGIN_FAILED = '세션이 만료됐고 다시 로그인하지 못했습니다. 비번이 바뀌었는지 확인한 뒤 다시 연결하세요.';

// --- Rule 1: expiry and retry ---

test('expired once: relay restarts the child and retries the call once', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-once', FAKE_VSP_STATE: stateFile }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.isError, undefined); assert.match(text(r), /GetSource ok/); assert.equal(h.spawnCount, 2);
  assert.ok(h.events().some((e) => e.type === 'expired' && e.retried === true && e.recovered === true));
  assert.equal(toolCalls(h).length, 1); assert.equal(toolCalls(h)[0].ok, true);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: s/);
});

test('expired again after re-login: disconnects, counts one failure, never loops', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.isError, true);
  assert.equal(text(r), '세션이 만료됐고 다시 로그인하지 못했습니다. 비번이 바뀌었는지 확인한 뒤 다시 연결하세요.'); assert.equal(h.spawnCount, 2);
  assert.match(text(await callTool(h, 'GetSource')), /연결된 시스템이 없습니다/); assert.equal(h.spawnCount, 2);
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[h.system('s').id].count, 1);
  assert.ok(h.events().some((e) => e.type === 'expired' && e.retried === true && e.recovered === false));
});

test('expired while the system is already blocked: no re-login, block message, disconnected', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe' }); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  recordAuthFailure(s.id); recordAuthFailure(s.id);
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.isError, true); assert.equal(text(r), BLOCK_MSG('s')); assert.equal(h.spawnCount, 1);
  assert.ok(h.events().some((e) => e.type === 'auth_blocked' && e.failures === 2));
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/);
});

test('cookie system: expiry returns guidance with the file path, disconnects and does not retry', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe' }); await h.init(); h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  await connect(h, 'c');
  const before = h.count('notifications/tools/list_changed');
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.isError, true);
  assert.equal(text(r), `쿠키가 만료됐습니다. 이 파일을 갱신한 뒤 다시 연결하세요: ${cookieFile}`); assert.equal(h.spawnCount, 1);
  assert.equal(h.count('notifications/tools/list_changed'), before + 1);
  assert.ok(h.events().some((e) => e.type === 'expired' && e.retried === false));
  assert.match(text(await callTool(h, 'GetSource')), /연결된 시스템이 없습니다/);
});

// --- Rules 2 and 3: login failures and the block ---

test('two consecutive login failures block the system, even in a new session, until unblocked', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const second = await connect(h, 's');
  assert.equal(second.result.isError, true); assert.equal(text(second), BLOCK_MSG('s')); assert.equal(h.spawnCount, 2);
  assert.match(text(await connect(h, 's')), /연결을 막았습니다/); assert.equal(h.spawnCount, 2);
  assert.ok(h.events().some((e) => e.type === 'auth_blocked' && e.failures === 2));
  assert.ok(h.events().some((e) => e.type === 'connect_failed' && e.authFailure === true));
  const h2 = await harness({}, { home: h.home }); await h2.init();
  assert.match(text(await connect(h2, 's')), /rapia system unblock/); assert.equal(h2.spawnCount, 0);
  clearAuthFailures(h.system('s').id);
  assert.match(text(await connect(h2, 's')), /연결됨/);
});

test('network errors and missing passwords are not counted as login failures', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'dial tcp: lookup s.example.invalid: no such host' }); await h.init();
  h.addSystem({ name: 's' }, 'pw'); h.addSystem({ name: 'nopw' }, null);
  for (let i = 0; i < 3; i++) await connect(h, 's');
  for (let i = 0; i < 3; i++) await connect(h, 'nopw');
  assert.equal(isAuthBlocked(h.system('s').id), false); assert.equal(isAuthBlocked(h.system('nopw').id), false);
});

test('an identity pin refusal and a missing vsp are not login failures; cookie systems are never counted', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'Error: identity pin refused: configured for client 100, expected ABC.999; no logon was attempted' }); await h.init();
  h.addSystem({ name: 's' }, 'pw'); h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  for (let i = 0; i < 3; i++) assert.match(text(await connect(h, 's')), /identity pin refused/);
  assert.equal(isAuthBlocked(h.system('s').id), false);
  h.childEnv.FAKE_VSP_MODE = 'probe-fail';
  for (let i = 0; i < 3; i++) await connect(h, 'c');
  assert.equal(isAuthBlocked(h.system('c').id), false); assert.equal(h.spawnCount, 6);
  const h2 = await harness({}, { home: h.home, resolveVsp: async () => ({ error: 'vsp가 설치돼 있지 않습니다.' }) }); await h2.init();
  for (let i = 0; i < 3; i++) await connect(h2, 's');
  assert.equal(isAuthBlocked(h.system('s').id), false);
});

test('a successful connect clears earlier failures', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's'); h.childEnv.FAKE_VSP_MODE = '';
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[h.system('s').id].count, 1);
  await connect(h, 's');
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[h.system('s').id]?.count ?? 0, 0);
});

// --- Rule 4 and m9: the child ends without notice ---

test('child crash mid-call: one error answer, child_exit, list_changed, then not connected; reconnect works', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'crash-on-call' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const before = h.count('notifications/tools/list_changed');
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.isError, true); assert.equal(text(r), 'vsp가 종료됐습니다. 다시 연결하세요.');
  await h.waitForNotification('notifications/tools/list_changed', before + 1);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/); assert.equal(h.events().filter((e) => e.type === 'child_exit').length, 1);
  assert.match(text(await callTool(h, 'GetSource')), /연결된 시스템이 없습니다/);
  assert.equal(h.unmatched.length, 0);
  h.childEnv.FAKE_VSP_MODE = ''; assert.match(text(await connect(h, 's')), /연결됨/);
});

// --- Rule 5: timeout ---

test('a call that never returns times out and the session keeps working', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'hang' }); setSetting('callTimeoutSec', 1); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.isError, true); assert.equal(text(r), 'GetSource가 1초 안에 끝나지 않았습니다. 대상 범위를 줄여 다시 시도하세요.');
  assert.match(text(await callTool(h, 'rapia_status')), /현재 시스템: s/); assert.ok(h.events().some((e) => e.type === 'timeout' && e.tool === 'GetSource' && e.sec === 1));
  assert.equal(toolCalls(h).pop().ok, false);
});

// --- Rules 6 and 7: target system line and hints ---

test('write tool results end with the target system; read results do not', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'acme (dev)', sid: 'abc', client: '080' }, 'pw');
  await connect(h, '1');
  const w = await callTool(h, 'EditSource', { name: 'ZCL_B' });
  assert.equal(w.result.content.at(-1).text, '[RAPIA] 대상 시스템: acme (dev) (ABC/080)');
  assert.equal((await callTool(h, 'GetSource')).result.content.length, 1);
});

test('known SAP errors get a hint line; on write tools the system line stays last', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: 'Parameter corrNr could not be found' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const c = (await callTool(h, 'EditSource')).result.content;
  assert.match(c.at(-2).text, /^\[RAPIA 안내\] CTS 번호가 필요합니다/); assert.match(c.at(-1).text, /^\[RAPIA\] 대상 시스템: s/);
  const g = (await callTool(h, 'GetSource')).result.content;
  assert.equal(g.length, 2); assert.match(g[1].text, /^\[RAPIA 안내\] CTS 번호가 필요합니다/);
});

// --- Rule 8: delete block ---

test('delete tools are never forwarded, are hidden from the list, and the refusal is logged', async () => {
  const h = await harness({ FAKE_VSP_TOOLS: 'SearchObject,GetSource,EditSource,DeleteObject,DeleteBreakpoint', FAKE_VSP_LOG: logFile }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  assert.match(text(await callTool(h, 'DeleteObject', { name: 'ZCL_X' })), /오브젝트 삭제는 RAPIA에서 막혀 있습니다/);
  await connect(h, 's');
  const names = (await h.call('tools/list', {})).result.tools.map((t) => t.name);
  assert.equal(names.includes('DeleteObject'), false); assert.ok(names.includes('DeleteBreakpoint'));
  const r = await callTool(h, 'DeleteObject', { name: 'ZCL_X' });
  assert.equal(r.result.isError, true);
  assert.equal(text(r), '오브젝트 삭제는 RAPIA에서 막혀 있습니다. 삭제가 필요하면 사용자가 ADT에서 직접 해야 합니다. 다른 방법으로 삭제를 시도하지 마세요.');
  const e = toolCalls(h).pop(); assert.equal(e.tool, 'DeleteObject'); assert.equal(e.ok, false); assert.equal(e.blocked, 'delete');
  assert.equal(toolCalls(h).length, 2);
  assert.match(text(await callTool(h, 'DeleteBreakpoint')), /DeleteBreakpoint ok/);
});

test('isDeleteTool', () => {
  assert.equal(isDeleteTool('DeleteObject'), true); assert.equal(isDeleteTool('DeleteBreakpoint'), false);
  assert.equal(isDeleteTool('EditSource'), false); assert.equal(isDeleteTool('GetSource'), false);
});

// --- C: transport (CTS) rule ---

const CTS_ENV = { FAKE_VSP_TOOLS: 'SearchObject,GetSource,EditSource,GetTransport', FAKE_VSP_TRANSPORT_TOOLS: 'EditSource,GetTransport' };

test('a write tool with a transport parameter is refused without a transport and the child is not called', async () => {
  const h = await harness({ ...CTS_ENV, FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  for (const args of [{ name: 'ZCL_A' }, { name: 'ZCL_A', transport: '  ' }, { name: 'ZCL_A', transport: 7 }, { name: 'ZCL_A', transport: [] }, { name: 'ZCL_A', transport: {} }]) {
    const r = await callTool(h, 'EditSource', args);
    assert.equal(r.result.isError, true); assert.equal(text(r), NO_CTS);
  }
  const calls = toolCalls(h);
  assert.equal(calls.length, 5); assert.ok(calls.every((e) => e.ok === false && e.blocked === 'no_transport' && e.tool === 'EditSource' && e.system === 's'));
  assert.equal(callsNamed('EditSource'), 0);
});

test('a transport is forwarded unchanged, $TMP is removed, read tools with a transport parameter are untouched', async () => {
  const h = await harness(CTS_ENV); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'EditSource', { name: 'ZCL_A', transport: 'ABCK900001' });
  assert.equal(r.result.content[0].text, 'EditSource ok {"name":"ZCL_A","transport":"ABCK900001"}');
  assert.equal((await callTool(h, 'EditSource', { name: 'ZCL_A', transport: ' $tmp ' })).result.content[0].text, 'EditSource ok {"name":"ZCL_A"}');
  assert.equal(text(await callTool(h, 'GetTransport', { user: 'X' })), 'GetTransport ok {"user":"X"}');
  assert.ok(toolCalls(h).every((e) => e.ok === true));
});

test('on a read-only system write tools are refused by the relay (I11; they used to be forwarded)', async () => {
  const h = await harness(CTS_ENV); await h.init(); h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  assert.match(text(await connect(h, 'p')), /읽기 전용/);
  assert.equal(text(await callTool(h, 'EditSource', { name: 'ZCL_A' })), '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.');
});

// --- D: default-blocked write tools ---

test('write tools without a transport parameter are blocked and hidden until unblocked in settings', async () => {
  const h = await harness({ FAKE_VSP_TOOLS: 'GetSource,SearchObject,SetTextElements,CloneObject', FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  const offline = await callTool(h, 'SetTextElements');
  assert.equal(text(offline), 'SetTextElements는 CTS를 지정할 수 없는 쓰기 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.');
  await connect(h, 's');
  const names = () => h.call('tools/list', {}).then((r) => r.result.tools.map((t) => t.name));
  assert.equal((await names()).some((n) => n === 'SetTextElements' || n === 'CloneObject'), false);
  const r = await callTool(h, 'cloneobject', { name: 'ZCL_A' });
  assert.equal(r.result.isError, true); assert.match(text(r), /^cloneobject는 CTS를 지정할 수 없는/);
  assert.equal(toolCalls(h).pop().blocked, 'no_transport_param'); assert.equal(callsNamed('cloneobject') + callsNamed('CloneObject'), 0);
  setSetting('unblockedTools', ['settextelements']);
  assert.ok((await names()).includes('SetTextElements')); assert.equal((await names()).includes('CloneObject'), false);
  assert.match(text(await callTool(h, 'SetTextElements', { name: 'ZCL_A' })), /^SetTextElements ok/);
  setSetting('unblockedTools', 'SetTextElements');
  assert.equal((await callTool(h, 'SetTextElements')).result.isError, true);
});

// --- E: rapia_cts_create ---

const SAP_ENV = { FAKE_VSP_TOOLS: 'SearchObject,GetSource,EditSource,SAP' };

test('rapia_cts_create calls the hidden SAP tool with create_transport only, and is logged as a write', async () => {
  const h = await harness(SAP_ENV); await h.init(); h.addSystem({ name: 's', sid: 'abc' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'rapia_cts_create', { description: '  New feature X  ', package: 'ZPKG' });
  assert.equal(r.result.isError, undefined);
  const echoed = r.result.content[0].text;
  assert.ok(echoed.startsWith('SAP ok '));
  assert.deepEqual(JSON.parse(echoed.slice('SAP ok '.length)), { action: 'system', params: { type: 'create_transport', description: 'New feature X', package: 'ZPKG' } });
  assert.equal(r.result.content.at(-1).text, '[RAPIA] 대상 시스템: s (ABC/100)');
  const r2 = await callTool(h, 'rapia_cts_create', { description: 'Y' });
  assert.deepEqual(JSON.parse(r2.result.content[0].text.slice('SAP ok '.length)), { action: 'system', params: { type: 'create_transport', description: 'Y' } });
  const e = toolCalls(h);
  assert.equal(e.length, 2); assert.equal(e[0].tool, 'rapia_cts_create'); assert.equal(e[0].write, true); assert.equal(e[0].object, 'New feature X'); assert.equal(e[0].ok, true);
  assert.equal((await callTool(h, 'SAP', { action: 'system' })).result.isError, true);
});

test('rapia_cts_create refuses: not connected, read-only, missing description, vsp without SAP', async () => {
  const h = await harness(SAP_ENV); await h.init(); h.addSystem({ name: 's' }, 'pw'); h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  assert.equal(text(await callTool(h, 'rapia_cts_create', { description: 'x' })), '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.');
  await connect(h, 'p');
  assert.equal(text(await callTool(h, 'rapia_cts_create', { description: 'x' })), '이 시스템은 읽기 전용이라 CTS를 만들 수 없습니다.');
  await connect(h, 's');
  for (const args of [{}, { description: '   ' }, { description: 5 }]) {
    const r = await callTool(h, 'rapia_cts_create', args);
    assert.equal(r.result.isError, true); assert.equal(text(r), '새 CTS의 설명이 필요합니다. 사용자에게 설명을 받아 description으로 넘기세요.');
  }
  h.childEnv.FAKE_VSP_TOOLS = 'SearchObject,GetSource';
  await connect(h, 's');
  assert.equal(text(await callTool(h, 'rapia_cts_create', { description: 'x' })), '이 vsp에는 CTS 생성 기능이 없습니다.');
  const e = toolCalls(h);
  assert.deepEqual(e.map((x) => x.blocked), ['not_connected', 'read_only', 'no_description', 'no_description', 'no_description', 'no_cts_tool']);
  assert.ok(e.every((x) => x.tool === 'rapia_cts_create' && x.write === true && x.ok === false));
  assert.equal(e[0].system, undefined); assert.equal(e[1].system, 'p'); assert.equal(e[5].system, 's');
});

test('rapia_cts_create shows the disabled-transports hint when vsp refuses', async () => {
  const h = await harness({ ...SAP_ENV, FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: 'transport management requires --enable-transports' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const c = (await callTool(h, 'rapia_cts_create', { description: 'x' })).result.content;
  assert.equal(c.at(-2).text, '[RAPIA 안내] CTS 생성이 vsp 설정에서 꺼져 있습니다. 사용자에게 알리세요.'); assert.match(c.at(-1).text, /^\[RAPIA\] 대상 시스템: s/);
});

// --- m1: switch and disconnect wait for calls in flight ---

test('a switch waits for a call already in flight on the old child', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'slow', FAKE_VSP_DELAY_MS: '400' }); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await connect(h, 'a');
  const inflight = callTool(h, 'GetSource', { name: 'ZCL_W' });
  const switching = connect(h, 'b');
  assert.equal(text(await inflight), 'GetSource ok {"name":"ZCL_W"}');
  assert.match(text(await switching), /b 연결됨/);
});

test('a disconnect stops waiting after the limit and the pending call gets an error', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'hang' }, { switchWaitMs: 100 }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const inflight = callTool(h, 'GetSource');
  const disc = h.call('tools/call', { name: 'rapia_disconnect', arguments: {} });
  assert.equal(text(await disc), '연결을 끊었습니다');
  const r = await inflight;
  assert.equal(r.result.isError, true); assert.match(text(r), /vsp가 종료됐습니다/);
});

// --- m4, m5: redaction of results and notifications, list_changed from the child ---

test('passwords are redacted in structuredContent, resource text and forwarded notifications', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'leak' }); await h.init(); h.addSystem({ name: 's' }, 'Sup3r-Secret!');
  await connect(h, 's');
  const r = await callTool(h, 'GetSource');
  assert.equal(r.result.content[0].text, 'text ***'); assert.equal(r.result.content[1].resource.text, 'resource ***');
  assert.deepEqual(r.result.structuredContent, { a: { b: ['deep ***', 1] } });
  const n = h.notifications.find((x) => x.method === 'notifications/message');
  assert.deepEqual(n.params, { level: 'info', data: { note: 'notice ***', list: ['***'] } });
  assert.equal(h.everything().includes('Sup3r-Secret!'), false);
});

test('a tools/list_changed from the child refreshes the list instead of being forwarded raw', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'list-change' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const before = h.count('notifications/tools/list_changed');
  await callTool(h, 'GetSource');
  assert.equal(h.count('notifications/tools/list_changed'), before);
  await h.waitForNotification('notifications/tools/list_changed', before + 1);
  assert.ok((await h.call('tools/list', {})).result.tools.some((t) => t.name === 'NewTool'));
  assert.equal(h.count('notifications/tools/list_changed'), before + 1);
});

// --- m6, m7, G: refusals before forwarding ---

test('unknown rapia_ names and the SAP tool are refused without forwarding and logged once', async () => {
  const h = await harness({ FAKE_VSP_TOOLS: 'SearchObject,GetSource,rapia_x,SAP', FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'RAPIA_x');
  assert.equal(r.result.isError, true); assert.equal(text(r), '알 수 없는 RAPIA 도구입니다: RAPIA_x');
  assert.equal(toolCalls(h).pop().blocked, 'unknown_rapia');
  const sap = await callTool(h, 'SAP', { action: 'system', params: { type: 'create_transport', description: 'x' } });
  assert.equal(sap.result.isError, true); assert.equal(text(sap), '범용 SAP 도구는 RAPIA에서 사용할 수 없습니다. 개별 도구를 사용하세요.');
  assert.equal(toolCalls(h).pop().blocked, 'universal');
  assert.equal(toolCalls(h).length, 2);
  assert.deepEqual(childCalls().map((c) => c.name), ['SearchObject']); // only the connect probe
});

test('tools/call needs a name and object arguments (-32602) and is not forwarded', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  for (const p of [{}, { name: '' }, { name: 3 }, { name: ' DeleteObject' }, { name: 'GetSource ' }]) {
    const r = await h.call('tools/call', p);
    assert.equal(r.error.code, -32602); assert.equal(r.error.message, '도구 이름이 필요합니다');
  }
  for (const a of [null, [], 'x']) {
    const r = await h.call('tools/call', { name: 'GetSource', arguments: a });
    assert.equal(r.error.code, -32602); assert.equal(r.error.message, 'arguments는 객체여야 합니다');
  }
  assert.equal(toolCalls(h).length, 0);
});

// --- m9: protocol errors ---

test('a malformed line gets -32700, a request without id gets no answer', async () => {
  const h = await harness(); await h.init();
  h.raw('{not json');
  h.notify('ping', {});
  assert.deepEqual((await h.call('ping', {})).result, {});
  assert.equal(h.unmatched.length, 1); assert.equal(h.unmatched[0].id, null); assert.equal(h.unmatched[0].error.code, -32700);
});

test('an internal error is answered with -32603 and logged as relay_error', async () => {
  const h = await harness(); await h.init();
  // M1 made a broken systems.json a readable refusal; a system reference that cannot become text still is internal.
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: { toString: 'x', valueOf: 'y' } } });
  assert.equal(r.error.code, -32603); assert.ok(h.events().some((e) => e.type === 'relay_error' && e.method === 'tools/call'));
});

// --- m11: cheap checks before the current connection is stopped ---

test('a connect that fails its pre-checks keeps the current connection', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'nopw' }, null);
  const blocked = h.addSystem({ name: 'blk' }, 'pb'); recordAuthFailure(blocked.id); recordAuthFailure(blocked.id);
  h.addSystem({ name: 'c', auth: 'cookie', cookieFile: path.join(dir, 'missing.txt') }, null);
  await connect(h, 'a');
  const keep = '기존 연결(a)은 그대로입니다.';
  for (const ref of ['zz', 'nopw', 'blk', 'c']) {
    const r = await connect(h, ref);
    assert.equal(r.result.isError, true); assert.ok(text(r).endsWith(keep), text(r));
  }
  assert.equal(h.spawnCount, 1);
  assert.equal(text(await callTool(h, 'GetSource', { name: 'Z' })), 'GetSource ok {"name":"Z"}');
});

test('a connect that fails at spawn after the pre-checks leaves no connection', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await connect(h, 'a');
  h.childEnv.FAKE_VSP_MODE = 'exit-at-start'; h.childEnv.FAKE_VSP_STDERR = 'dial tcp: no such host';
  const r = await connect(h, 'b');
  assert.equal(r.result.isError, true); assert.equal(text(r).includes('그대로입니다'), false);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/);
});

// --- Fix round 1 ---

test('F1: an unknown write-named tool is refused on a writable connection and on a read-only one (I11)', async () => {
  const h = await harness({ FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 's' }, 'pw'); h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'WriteSourceV2', { name: 'ZCL_A' });
  assert.equal(r.result.isError, true); assert.equal(text(r), '알 수 없는 쓰기 도구입니다: WriteSourceV2. 도구 목록을 다시 확인하세요.');
  const e = toolCalls(h).pop(); assert.equal(e.blocked, 'unknown_tool'); assert.equal(e.ok, false); assert.equal(e.system, 's');
  assert.equal(callsNamed('WriteSourceV2'), 0);
  assert.match(text(await callTool(h, 'GetSourceV2', { name: 'ZCL_A' })), /^GetSourceV2 ok/); // unknown read tools still go to the child
  await connect(h, 'p');
  assert.equal(text(await callTool(h, 'WriteSourceV2', { name: 'ZCL_A' })), '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.');
  assert.equal(toolCalls(h).pop().blocked, 'read_only'); assert.equal(callsNamed('WriteSourceV2'), 0);
});

test('F1: a call after a child list_changed waits for the refreshed list', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'list-change', FAKE_VSP_NEW_TOOL: 'WriteSourceV2', FAKE_VSP_TRANSPORT_TOOLS: 'EditSource,WriteSourceV2', FAKE_VSP_CALLS: callsFile });
  await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  await callTool(h, 'GetSource'); // the child adds WriteSourceV2 and announces it; the next call is sent at once
  const refused = await callTool(h, 'WriteSourceV2', { name: 'ZCL_A' });
  assert.equal(text(refused), NO_CTS); // the transport rule applied, so the refreshed schema was used
  assert.equal(toolCalls(h).pop().blocked, 'no_transport');
  assert.match(text(await callTool(h, 'WriteSourceV2', { name: 'ZCL_A', transport: 'ABCK900001' })), /^WriteSourceV2 ok/);
});

test('F2: closing the input while an expiring call is in flight ends the session without a re-login', { timeout: 20000 }, async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-once', FAKE_VSP_STATE: stateFile, FAKE_VSP_DELAY_MS: '300', FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const pending = callTool(h, 'GetSource');
  await until(() => callsNamed('GetSource') === 1);
// M12: no wall-clock bound; a hang here fails through the test timeout instead.
  await h.close();
  const r = await pending;
  assert.equal(r.result.isError, true); assert.match(text(r), /but have <html>/);
  assert.equal(h.spawnCount, 1);
  const calls = toolCalls(h); assert.equal(calls.length, 1); assert.equal(calls[0].ok, false);
  assert.ok(h.events().some((e) => e.type === 'session_end'));
});

test('F2: the same for a cookie system', { timeout: 20000 }, async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe', FAKE_VSP_DELAY_MS: '300', FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  await connect(h, 'c');
  const pending = callTool(h, 'GetSource');
  await until(() => callsNamed('GetSource') === 1);
// M12: no wall-clock bound; a hang here fails through the test timeout instead.
  await h.close();
  const r = await pending;
  assert.equal(r.result.isError, true); assert.equal(h.spawnCount, 1); assert.equal(toolCalls(h).length, 1);
});

test('not connected is a logged refusal', async () => {
  const h = await harness(); await h.init();
  assert.match(text(await callTool(h, 'SearchObject', { query: 'Z*' })), /연결된 시스템이 없습니다/);
  const e = toolCalls(h); assert.equal(e.length, 1); assert.equal(e[0].blocked, 'not_connected'); assert.equal(e[0].ok, false); assert.equal(e[0].object, 'Z*');
});

test('re-login whose spawn fails: disconnected, one failed tool_call, counted unless the reason is a network error', async () => {
  for (const [stderr, counted] of [['Error: logon failed (401)', 1], ['dial tcp: lookup s.example.invalid: no such host', 0]]) {
    const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe' }); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
    await connect(h, 's');
    h.childEnv.FAKE_VSP_MODE = 'exit-at-start'; h.childEnv.FAKE_VSP_STDERR = stderr;
    const r = await callTool(h, 'GetSource');
    assert.equal(text(r), RELOGIN_FAILED); assert.equal(h.spawnCount, 2);
    assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/);
    const calls = toolCalls(h).filter((e) => e.tool === 'GetSource');
    assert.equal(calls.length, 1); assert.equal(calls[0].ok, false); assert.equal(calls[0].blocked, undefined);
    assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[s.id]?.count ?? 0, counted);
    await h.close();
  }
});

test('re-login whose probe fails: disconnected and counted', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe' }); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  h.childEnv.FAKE_VSP_MODE = 'probe-fail';
  assert.equal(text(await callTool(h, 'GetSource')), RELOGIN_FAILED); assert.equal(h.spawnCount, 2);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/);
  assert.equal(readJson(dataPath('state', 'auth-fail.json'), {})[s.id].count, 1);
});

test('login-failure classification uses the last stderr line, not earlier debug output', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'debug: loaded certificate store\ndebug: x509 roots ok\nError: logon failed (401)\n' }); await h.init();
  h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  assert.equal(text(await connect(h, 's')), BLOCK_MSG('s'));
});

// I6 changed where an unwritable counter is found: the attempt is reserved before vsp starts, so the connect is refused
// without starting vsp. The rest-of-session block remains for a failure found later (here a 401 in a result).
test('if the failure counter cannot be written, the system is refused for the rest of the session', async () => {
  let corrupt = false;
  const resolveVsp = async () => {
    // Runs after the block check and before the reservation: break the counter file so reserveAttempt throws.
    if (corrupt) fs.writeFileSync(dataPath('state', 'auth-fail.json'), '{broken');
    return { path: process.execPath, version: '2.62.1' };
  };
  const h = await harness({ FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: '401 Unauthorized' }, { resolveVsp }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  fs.mkdirSync(path.join(h.home, 'state'), { recursive: true }); corrupt = true;
  assert.equal(text(await connect(h, 's')), '로그인 실패 기록(state/auth-fail.json)을 읽지 못했습니다. 파일을 확인하세요.');
  assert.equal(h.spawnCount, 0); assert.ok(h.events().some((e) => e.type === 'relay_error' && e.method === 'reserveAttempt'));
  fs.rmSync(dataPath('state', 'auth-fail.json')); corrupt = false;
  assert.match(text(await connect(h, 's')), /s 연결됨/);
  fs.writeFileSync(dataPath('state', 'auth-fail.json'), '{broken');
  const sessionBlock = '로그인 실패를 기록하지 못해 이번 세션에서는 이 시스템의 연결을 막았습니다. 원인을 해결한 뒤 새 세션에서 다시 연결하세요.';
  assert.equal(text(await callTool(h, 'GetSource')), `SAP가 로그인을 거부했습니다. 비번이 바뀌었는지 확인하세요.\n${sessionBlock}`);
  fs.rmSync(dataPath('state', 'auth-fail.json'));
  assert.equal(text(await connect(h, 's')), sessionBlock); assert.equal(h.spawnCount, 1);
});

// --- Final review: C1, I4, I11 ---

const ARB = (n) => `${n}는 임의의 프로그램이나 함수를 실행하는 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.`;
const READ_ONLY_TEXT = '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.';
const listNames = async (h) => (await h.call('tools/list', {})).result.tools.map((t) => t.name).filter((n) => !n.startsWith('rapia_'));

test('C1: generic executors are always refused and hidden, on writable and read-only connections, even when unblocked', async () => {
  const execs = ['CallRFC', 'RunReport', 'RunReportAsync', 'ExecuteABAP'];
  const h = await harness({ FAKE_VSP_CALLS: callsFile, FAKE_VSP_TOOLS: ['SearchObject', ...execs].join(',') }); await h.init();
  h.addSystem({ name: 's' }, 'pw'); h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  setSetting('unblockedTools', [...execs]);
  for (const sys of ['s', 'p']) {
    await connect(h, sys);
    assert.deepEqual(await listNames(h), ['SearchObject'], sys);
    for (const n of execs) {
      const r = await callTool(h, n, { name: 'X' });
      assert.equal(r.result.isError, true, n); assert.equal(text(r), ARB(n));
      const e = toolCalls(h).pop(); assert.equal(e.tool, n); assert.equal(e.ok, false); assert.equal(e.blocked, 'arbitrary_exec');
    }
  }
  assert.equal(toolCalls(h).length, 8);
  for (const n of execs) assert.equal(callsNamed(n), 0, n);
});

test('C1: rapia_read_other refuses generic executors with the same text and never starts a child', async () => {
  const h = await harness({ FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 'b' }, 'pb');
  setSetting('unblockedTools', ['CallRFC']);
  for (const n of ['CallRFC', 'executeAnything']) {
    const r = await callTool(h, 'rapia_read_other', { system: 'b', tool: n });
    assert.equal(text(r), ARB(n)); assert.equal(toolCalls(h).pop().blocked, 'arbitrary_exec');
  }
  assert.equal(h.spawnCount, 0);
});

test('I4: the CTS rule and the release/remove refusals do not depend on the name prefix list', async () => {
  const h = await harness({
    FAKE_VSP_CALLS: callsFile,
    FAKE_VSP_TOOLS: 'SearchObject,RenameObject,PublishServiceBinding,ReleaseTransport,RemoveObject,ListTransports,GetTransport',
    FAKE_VSP_TRANSPORT_TOOLS: 'RenameObject,PublishServiceBinding',
  });
  await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  assert.deepEqual(await listNames(h), ['SearchObject', 'RenameObject', 'PublishServiceBinding', 'ListTransports', 'GetTransport']);
  for (const n of ['RenameObject', 'PublishServiceBinding']) {
    assert.equal(text(await callTool(h, n, { name: 'X' })), NO_CTS, n); assert.equal(toolCalls(h).pop().blocked, 'no_transport');
  }
  assert.equal(text(await callTool(h, 'ReleaseTransport', { name: 'X' })), 'CTS를 바꾸는 도구는 RAPIA에서 막혀 있습니다. CTS 릴리즈와 정리는 사용자가 직접 합니다.');
  assert.equal(toolCalls(h).pop().blocked, 'transport_change');
  assert.match(text(await callTool(h, 'RemoveObject', { name: 'X' })), /^오브젝트 삭제는 RAPIA에서 막혀 있습니다/);
  assert.equal(toolCalls(h).pop().blocked, 'delete');
  for (const n of ['RenameObject', 'PublishServiceBinding', 'ReleaseTransport', 'RemoveObject']) assert.equal(callsNamed(n), 0, n);
  assert.match(text(await callTool(h, 'RenameObject', { name: 'X', transport: 'ABCK900001' })), /^RenameObject ok/);
});

test('I11: a read-only main connection refuses write tools without forwarding', async () => {
  const h = await harness({ ...CTS_ENV, FAKE_VSP_CALLS: callsFile }); await h.init(); h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  await connect(h, 'p');
  for (const args of [{ name: 'ZCL_A' }, { name: 'ZCL_A', transport: 'ABCK900001' }]) {
    const r = await callTool(h, 'EditSource', args);
    assert.equal(r.result.isError, true); assert.equal(text(r), READ_ONLY_TEXT);
    const e = toolCalls(h).pop(); assert.equal(e.blocked, 'read_only'); assert.equal(e.ok, false); assert.equal(e.system, 'p');
  }
  assert.equal(callsNamed('EditSource'), 0);
  assert.match(text(await callTool(h, 'GetTransport', { user: 'X' })), /^GetTransport ok/);
});

// --- Final review: I6, I7, M13 ---

const REJECTED = 'SAP가 로그인을 거부했습니다. 비번이 바뀌었는지 확인하세요.';
const failsOf = (id) => readJson(dataPath('state', 'auth-fail.json'), {})[id]?.count ?? 0;

test('I6: two relays (two processes) on one data folder never make more than two login attempts in a row', async () => {
  const h1 = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h1.init(); const s = h1.addSystem({ name: 's' }, 'pw');
  const h2 = await harness({ FAKE_VSP_MODE: 'probe-fail' }, { home: h1.home }); await h2.init();
  await connect(h1, 's'); assert.equal(failsOf(s.id), 1);
  const rs = await Promise.all([connect(h1, 's'), connect(h2, 's'), connect(h2, 's'), connect(h1, 's')]);
  assert.equal(h1.spawnCount + h2.spawnCount, 2); assert.equal(failsOf(s.id), 2);
  assert.ok(rs.every((r) => r.result.isError === true));
});

test('I6: a network failure or a refused identity pin gives the reserved attempt back', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'dial tcp: lookup s.example.invalid: no such host' }); await h.init();
  const s = h.addSystem({ name: 's' }, 'pw');
  for (let i = 0; i < 3; i++) await connect(h, 's');
  assert.equal(failsOf(s.id), 0); assert.equal(h.spawnCount, 3);
});

test('I7: a 401 in a forwarded result counts as a login failure, disconnects and is not retried', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: 'HTTP 401 Unauthorized', FAKE_VSP_CALLS: callsFile }); await h.init();
  const s = h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await callTool(h, 'GetSource', { name: 'X' });
  assert.equal(r.result.isError, true); assert.equal(text(r), REJECTED);
  assert.equal(h.spawnCount, 1); assert.equal(failsOf(s.id), 1); assert.equal(callsNamed('GetSource'), 1);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/);
  await connect(h, 's'); // a successful login resets the count to 0
  recordAuthFailure(s.id); // another window failed meanwhile
  const r2 = await callTool(h, 'GetSource', { name: 'X' });
  assert.equal(text(r2), `${REJECTED}\n${BLOCK_MSG('s')}`); assert.equal(failsOf(s.id), 2);
  assert.match(text(await connect(h, 's')), /연결을 막았습니다/); assert.equal(h.spawnCount, 2);
});

test('I7: parallel calls rejected on one connection count once (M13); cookie systems are not counted', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: 'logon failed', FAKE_VSP_DELAY_MS: '100' }); await h.init();
  const s = h.addSystem({ name: 's' }, 'pw'); const c = h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  await connect(h, 's');
  const rs = await Promise.all([callTool(h, 'GetSource'), callTool(h, 'SearchObject'), callTool(h, 'GetSource')]);
  assert.ok(rs.every((r) => text(r) === REJECTED)); assert.equal(failsOf(s.id), 1);
  await connect(h, 'c');
  const rc = await callTool(h, 'GetSource');
  assert.equal(text(rc), 'logon failed'); assert.equal(failsOf(c.id), 0);
});

test('I7: a 401 in the connect probe is answered with the rejection text and counted', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail', FAKE_VSP_PROBE_TEXT: 'search failed: 401 Unauthorized' }); await h.init();
  const s = h.addSystem({ name: 's' }, 'pw');
  assert.equal(text(await connect(h, 's')), REJECTED); assert.equal(failsOf(s.id), 1);
  assert.equal(text(await connect(h, 's')), `${REJECTED}\n${BLOCK_MSG('s')}`); assert.equal(failsOf(s.id), 2);
});

test('M13: parallel calls that expire again after one re-login count one failure, not one per call', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe', FAKE_VSP_DELAY_MS: '100' }); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const rs = await Promise.all([callTool(h, 'GetSource'), callTool(h, 'GetSource')]);
  assert.ok(rs.every((r) => r.result.isError === true));
  assert.equal(failsOf(s.id), 1); assert.equal(isAuthBlocked(s.id), false);
});

// --- Final review: I5 ---

const TMP_WARN = (no) => `[RAPIA 경고] 로컬($TMP)이라고 했지만 CTS ${no}에 등록된 것으로 보입니다. 즉시 사용자에게 알리세요.`;

test('I5: a $TMP write whose result shows a transport gets a warning line; others do not', async () => {
  const cases = [
    ['{"status":"ok","transport":"ABCK900123"}', ' $TMP ', 'ABCK900123'],
    ['saved; recorded in request DEVK912345', '$tmp', 'DEVK912345'],
    ['{"status":"ok","transport":""}', '$TMP', null],
    ['saved locally', '$TMP', null],
    ['{"transport":"ABCK900123"}', 'ABCK900123', null],
  ];
  for (const [resultText, transport, warned] of cases) {
    const h = await harness({ ...CTS_ENV, FAKE_VSP_MODE: 'text', FAKE_VSP_TEXT: resultText }); await h.init(); h.addSystem({ name: 's' }, 'pw');
    await connect(h, 's');
    const c = (await callTool(h, 'EditSource', { name: 'ZCL_A', transport })).result.content.map((x) => x.text);
    assert.equal(c[0], resultText);
    if (warned) assert.deepEqual(c.slice(1), [TMP_WARN(warned), '[RAPIA] 대상 시스템: s (100)'], resultText);
    else assert.deepEqual(c.slice(1), ['[RAPIA] 대상 시스템: s (100)'], resultText);
    await h.close();
  }
});

// --- Follow-up: B (I7 remainder for basic), D (start failures), I (clear failure logged) ---

test('B: basic connections read the shared block before forwarding, so three windows make at most two rejected attempts', async () => {
  const env = { FAKE_VSP_MODE: 'error', FAKE_VSP_ERROR_TEXT: 'HTTP 401 Unauthorized', FAKE_VSP_CALLS: callsFile };
  const h1 = await harness(env); await h1.init(); const s = h1.addSystem({ name: 'b', auth: 'basic' }, 'pw');
  const h2 = await harness(env, { home: h1.home }); await h2.init();
  const h3 = await harness(env, { home: h1.home }); await h3.init();
  for (const h of [h1, h2, h3]) assert.match(text(await connect(h, 'b')), /b 연결됨/);
  assert.equal(text(await callTool(h1, 'GetSource', { name: 'X' })), REJECTED);
  assert.equal(text(await callTool(h2, 'GetSource', { name: 'X' })), `${REJECTED}\n${BLOCK_MSG('b')}`);
  const r3 = await callTool(h3, 'GetSource', { name: 'X' });
  assert.equal(r3.result.isError, true); assert.equal(text(r3), BLOCK_MSG('b'));
  const e = toolCalls(h3).pop(); assert.equal(e.tool, 'GetSource'); assert.equal(e.ok, false); assert.equal(e.blocked, 'auth_blocked');
  assert.equal(callsNamed('GetSource'), 2); assert.equal(failsOf(s.id), 2);
  assert.match(text(await callTool(h3, 'rapia_systems')), /현재: 연결 없음/);
  assert.equal(h1.spawnCount + h2.spawnCount + h3.spawnCount, 3);
});

test('B: a basic re-login after expiry is not tried while another window blocked the system', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe', FAKE_VSP_CALLS: callsFile }); await h.init(); const s = h.addSystem({ name: 'b', auth: 'basic' }, 'pw');
  await connect(h, 'b');
  recordAuthFailure(s.id); recordAuthFailure(s.id); // two other windows failed meanwhile
  const r = await callTool(h, 'GetSource');
  assert.equal(text(r), BLOCK_MSG('b')); assert.equal(h.spawnCount, 1); assert.equal(callsNamed('GetSource'), 0);
  assert.match(text(await callTool(h, 'rapia_systems')), /현재: 연결 없음/);
});

test('D: a start failure that is not a login rejection gives the reservation back', async () => {
  const cases = [
    ['exit-at-start', { FAKE_VSP_STDERR: 'flag provided but not defined: -BLOCK_FREE_SQL' }],
    ['exit-at-start', { FAKE_VSP_STDERR: 'panic: something unexpected' }],
    ['probe-fail', { FAKE_VSP_PROBE_TEXT: 'search failed: internal server error 500' }],
  ];
  for (const [mode, extra] of cases) {
    const h = await harness({ FAKE_VSP_MODE: mode, ...extra }); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
    for (let i = 0; i < 3; i++) assert.equal((await connect(h, 's')).result.isError, true);
    assert.equal(failsOf(s.id), 0, JSON.stringify(extra)); assert.equal(h.spawnCount, 3, JSON.stringify(extra));
    assert.ok(h.events().filter((e) => e.type === 'connect_failed').every((e) => e.authFailure === false));
    await h.close();
  }
});

test('D: a start failure that looks like a login rejection, or an exit with nothing to read, stays counted', async () => {
  const cases = [
    ['exit-at-start', { FAKE_VSP_STDERR: 'Error: 401 Unauthorized\nexiting' }], // not the last line
    ['exit-at-start', { FAKE_VSP_STDERR: '' }], // cannot tell: kept
    ['probe-fail', {}], // the login page instead of data right after the login
    ['probe-fail', { FAKE_VSP_PROBE_TEXT: 'authentication failed' }],
  ];
  for (const [mode, extra] of cases) {
    const h = await harness({ FAKE_VSP_MODE: mode, ...extra }); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
    for (let i = 0; i < 3; i++) await connect(h, 's');
    assert.equal(failsOf(s.id), 2, JSON.stringify(extra)); assert.equal(h.spawnCount, 2, JSON.stringify(extra));
    await h.close();
  }
});

test('I: a failure to clear the login failures after a successful connect is logged, and the connection stays', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  fs.mkdirSync(dataPath('state', 'auth-fail.json.lock'), { recursive: true }); // a lock that cannot be taken
  assert.match(text(await connect(h, 'c')), /c 연결됨/);
  assert.ok(h.events().some((e) => e.type === 'relay_error' && e.method === 'clearAuthFailures' && e.system === 'c'));
  assert.match(text(await callTool(h, 'GetSource', { name: 'Z' })), /^GetSource ok/);
});
