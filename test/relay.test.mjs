import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setSetting } from '../src/store.mjs';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';

let logFile;
beforeEach(() => { logFile = path.join(tempDir('rapia-fakelog-'), 'vsp.log'); });
afterEach(cleanupHarnesses);

const OWN = ['rapia_systems', 'rapia_connect', 'rapia_disconnect', 'rapia_status', 'rapia_system_save', 'rapia_log', 'rapia_cts_create', 'rapia_read_other', 'rapia_vsp', 'rapia_ui_language', 'rapia_setup_status', 'rapia_app_find', 'rapia_wiki_find', 'rapia_app_create', 'rapia_app_history', 'rapia_app_file', 'rapia_work_app', 'rapia_work_cts', 'rapia_work_names'];
const SAP_REFUSAL = '범용 SAP 도구는 RAPIA에서 사용할 수 없습니다. 개별 도구를 사용하세요.';
const PROTECTED_NOTE = '주소, SID, 클라이언트, 환경, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 기존 시스템에서는 터미널에서만 바꿀 수 있습니다.'; // M10: SID and client added; review 2: env added

test('before connect: only own tools are listed, vsp tool call explains how to connect', async () => {
  const h = await harness(); await h.init();
  const names = (await h.call('tools/list', {})).result.tools.map((t) => t.name);
  assert.deepEqual(names, OWN);
  const r = await h.call('tools/call', { name: 'SearchObject', arguments: { query: 'Z*' } });
  assert.equal(r.result.isError, true); assert.match(text(r), /연결된 시스템이 없습니다/);
});

test('own tools carry a Korean description and an object input schema', async () => {
  const h = await harness(); await h.init();
  for (const t of (await h.call('tools/list', {})).result.tools) {
    assert.match(t.description, /[가-힣]/); assert.equal(t.inputSchema.type, 'object');
  }
});

test('connect by number runs the probe, proxies tools and calls, and sends list_changed', async () => {
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init(); h.addSystem({ name: 'acme (dev)', sid: 'abc', client: '080' }, 'pw');
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: '1' } })), /acme \(dev\) 연결됨 · ABC\/080 · 쓰기 가능/);
  assert.ok(h.notifications.some((n) => n.method === 'notifications/tools/list_changed'));
  const names = (await h.call('tools/list', {})).result.tools.map((t) => t.name); assert.ok(names.includes('SearchObject') && names.includes('rapia_connect'));
  assert.equal(text(await h.call('tools/call', { name: 'GetSource', arguments: { name: 'ZCL_A' } })), 'GetSource ok {"name":"ZCL_A"}');
});

test('probe failure means not connected, with a readable reason', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  assert.equal(r.result.isError, true); assert.match(text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} })), /현재: 연결 없음/);
  assert.ok(h.events().some((e) => e.type === 'connect_failed' && e.system === 's'));
});

test('showToolsBeforeConnect serves the cached list in the next session', async () => {
  const h1 = await harness(); await h1.init(); h1.addSystem({ name: 's' }, 'pw');
  await h1.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } }); await h1.close();
  setSetting('showToolsBeforeConnect', true);
  const h2 = await harness({}, { home: h1.home }); await h2.init();
  assert.ok((await h2.call('tools/list', {})).result.tools.some((t) => t.name === 'GetSource'));
});

test('switching systems restarts the child with the new system env and disconnect hides vsp tools again', async () => {
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init();
  h.addSystem({ name: 'a', url: 'https://a.example.invalid' }, 'pa'); h.addSystem({ name: 'b', url: 'https://b.example.invalid', env: 'prd' }, 'pb');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } }); await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'b' } });
  const last = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop());
  assert.equal(last.env.SAP_URL, 'https://b.example.invalid'); assert.ok(last.argv.includes('--read-only'));
  assert.match(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })), /b/);
  await h.call('tools/call', { name: 'rapia_disconnect', arguments: {} });
  assert.equal((await h.call('tools/list', {})).result.tools.some((t) => t.name === 'GetSource'), false);
});

test('a vsp call sent while a switch is in progress waits for the switch', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'a' }, 'pa'); h.addSystem({ name: 'b' }, 'pb');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } });
  const switching = h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'b' } });
  const during = h.call('tools/call', { name: 'GetSource', arguments: { name: 'ZCL_W' } });
  assert.match(text(await switching), /b 연결됨/);
  assert.equal(text(await during), 'GetSource ok {"name":"ZCL_W"}');
  assert.equal(h.events().filter((e) => e.type === 'tool_call').pop().system, 'b');
});

test('3 MB tool result passes through intact', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'big' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  assert.ok(text(await h.call('tools/call', { name: 'GetSource', arguments: {} })).length >= 3 * 1024 * 1024);
});

test('connect failures are readable: unknown system, missing password, vsp exits at start', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'nopw' }, null); h.addSystem({ name: 's' }, 'pw');
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: '9' } })), /찾을 수 없습니다/);
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'nopw' } })), /rapia system set-password/);
  h.childEnv.FAKE_VSP_MODE = 'exit-at-start'; h.childEnv.FAKE_VSP_STDERR = 'boom at start';
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } })), /boom at start/);
});

test('a missing vsp is reported as the resolveVsp error', async () => {
  const h = await harness({}, { resolveVsp: async () => ({ error: 'vsp가 설치돼 있지 않습니다.' }) }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  assert.equal(r.result.isError, true); assert.match(text(r), /vsp가 설치돼 있지 않습니다/); assert.equal(h.spawnCount, 0);
});

test('rapia_system_save ignores password, cannot change protected fields, and is logged', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'p', env: 'prd' }, 'pw');
  const r = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'p', user: 'new@example.invalid', url: 'https://other.example.invalid', password: 'x', readOnly: false, extraArgs: ['--x'] } });
  assert.match(text(r), /비번은 대화로 받지 않습니다/); assert.equal(h.system('p').readOnly, true); assert.deepEqual(h.system('p').extraArgs, []);
  assert.equal(h.system('p').url, 'https://s.example.invalid'); assert.ok(text(r).includes(PROTECTED_NOTE));
  assert.match(text(r), /rapia system set-password "p"/); // M9: quoted
  assert.equal(h.system('p').user, 'new@example.invalid'); assert.deepEqual(h.events().find((e) => e.type === 'system_saved').changed, ['user']);
  assert.equal(fs.existsSync(path.join(h.home, 'secrets', `${h.system('p').id}.dpapi`)) || fs.existsSync(path.join(h.home, 'secrets', `${h.system('p').id}.key`)), true);
  assert.equal(fs.readFileSync(path.join(h.home, 'systems.json'), 'utf8').includes('password'), false);
});

test('rapia_system_save creates a system, reports validation errors, and logs only real changes', async () => {
  const h = await harness(); await h.init();
  const created = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'n', url: 'https://n.example.invalid', client: '200', user: 'n@example.invalid' } });
  assert.equal(created.result.isError, undefined); assert.equal(h.system('n').url, 'https://n.example.invalid');
  assert.equal(text(created).includes(PROTECTED_NOTE), false);
  const same = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'n', client: '200' } });
  assert.equal(same.result.isError, undefined);
  assert.equal(h.events().filter((e) => e.type === 'system_saved').length, 1);
  // M10: client is protected on an existing system, so the validation error is shown with another field.
  const bad = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'n', language: 'KOR' } });
  assert.equal(bad.result.isError, true); assert.match(text(bad), /언어는 비우거나 영문 2자/);
  // Onboarding: basic is not taken; without a user the saml system it would become is invalid, and the note says why.
  const basic = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'b', url: 'https://b.example.invalid', client: '100', auth: 'basic' } });
  assert.equal(basic.result.isError, true); assert.match(text(basic), /이 인증 방식에는 사용자가 필요합니다/); assert.match(text(basic), /saml이나 cookie 방식으로만/);
});

test('events are logged with object and write flag, and without argument content', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 's' }, 'Sup3r-Secret!');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } }); await h.declareWork();
  await h.call('tools/call', { name: 'EditSource', arguments: { object_url: '/sap/bc/adt/oo/classes/zcl_x', source: 'SECRET-SOURCE-BODY' } });
  const c = h.events().filter((e) => e.type === 'tool_call').pop();
  assert.equal(c.tool, 'EditSource'); assert.equal(c.object, '/sap/bc/adt/oo/classes/zcl_x'); assert.equal(c.write, true); assert.equal(c.ok, true);
  assert.ok(h.events().some((e) => e.type === 'session_start')); assert.ok(h.events().some((e) => e.type === 'connect' && e.system === 's'));
  // The fake vsp echoes the arguments in its result, which the relay must pass through; so the log is checked here.
  assert.equal(h.rawLog().includes('SECRET-SOURCE-BODY'), false); assert.equal(h.everything().includes('Sup3r-Secret!'), false);
  assert.equal(h.events().filter((e) => e.type === 'tool_call').length, 1);
});

test('a password in the vsp stderr tail never reaches the response or the log', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'login failed with Sup3r-Secret! here' }); await h.init();
  h.addSystem({ name: 's' }, 'Sup3r-Secret!');
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  assert.equal(r.result.isError, true); assert.match(text(r), /login failed with \*\*\* here/);
  assert.equal(h.everything().includes('Sup3r-Secret!'), false);
  assert.ok(h.events().some((e) => e.type === 'connect_failed'));
});

test('the universal SAP tool and delete tools are hidden; a SAP call is refused without the child', async () => {
  const h = await harness({ FAKE_VSP_TOOLS: 'SearchObject,GetSource,SAP,DeleteObject,DeleteBreakpoint,rapia_x' }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  const names = (await h.call('tools/list', {})).result.tools.map((t) => t.name);
  assert.deepEqual(names, [...OWN, 'SearchObject', 'GetSource', 'DeleteBreakpoint']);
  for (const name of ['SAP', 'sap']) {
    const r = await h.call('tools/call', { name, arguments: { action: 'x' } });
    assert.equal(r.result.isError, true); assert.equal(text(r), SAP_REFUSAL);
  }
  // Each refusal is logged once as a blocked tool_call; nothing reaches the child.
  const calls = h.events().filter((e) => e.type === 'tool_call');
  assert.equal(calls.length, 2); assert.ok(calls.every((e) => e.ok === false && e.blocked === 'universal'));
});

test('the SAP tool is refused even before connect', async () => {
  const h = await harness(); await h.init();
  const r = await h.call('tools/call', { name: 'SAP', arguments: {} });
  assert.equal(r.result.isError, true); assert.equal(text(r), SAP_REFUSAL);
});

test('verbose log includes truncated args and announces itself on connect', async () => {
  const h = await harness({}, { env: { RAPIA_LOG: 'debug' } }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } })), /자세한 로그가 켜져 있습니다/);
  await h.call('tools/call', { name: 'SearchObject', arguments: { query: 'Z*' } });
  assert.ok(h.events().filter((e) => e.type === 'tool_call').pop().args.includes('Z*'));
});

test('rapia_log returns this session by default and filters writes', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 's' }, 'pw'); await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  await h.call('tools/call', { name: 'GetSource', arguments: { name: 'ZCL_A' } }); await h.call('tools/call', { name: 'EditSource', arguments: { name: 'ZCL_B' } });
  const w = text(await h.call('tools/call', { name: 'rapia_log', arguments: { writesOnly: true } }));
  assert.ok(w.includes('ZCL_B')); assert.equal(w.includes('ZCL_A'), false);
  assert.equal(text(await h.call('tools/call', { name: 'rapia_log', arguments: { system: 'none' } })), '해당하는 로그가 없습니다.');
});

test('rapia_systems lists numbered systems or explains how to register', async () => {
  const h = await harness(); await h.init();
  assert.match(text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} })), /\/rapia:onboarding/);
  h.addSystem({ name: 'a' }, 'pa');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } });
  const t = text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} }));
  assert.match(t, /^1\. a/m); assert.match(t, /현재: a/);
});

test('rapia_status without a connection says so and names the terminal command', async () => {
  const h = await harness(); await h.init();
  const t = text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.match(t, /연결 없음/); assert.match(t, /bin[\\/]rapia/); assert.match(t, /2\.62\.1/);
});

test('ping answers, unknown method is -32601, initialize echoes protocolVersion', async () => {
  const h = await harness(); const i = await h.call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(i.result.protocolVersion, '2024-11-05'); assert.equal(i.result.capabilities.tools.listChanged, true);
  assert.equal(i.result.serverInfo.name, 'rapia'); assert.equal(i.result.serverInfo.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  assert.deepEqual((await h.call('ping', {})).result, {}); assert.equal((await h.call('nope/x', {})).error.code, -32601);
});

test('closing the input stops the child and logs session_end', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  await h.close();
  assert.ok(h.events().some((e) => e.type === 'session_end'));
});

// --- Final review: I3, I1, M10 ---

const connectTo = (h, system) => h.call('tools/call', { name: 'rapia_connect', arguments: { system } });
const editRecord = (h, name, fn) => {
  const file = path.join(h.home, 'systems.json'); const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(data.systems.find((s) => s.name === name)); fs.writeFileSync(file, JSON.stringify(data));
};
const failCount = (h, id) => { try { return JSON.parse(fs.readFileSync(path.join(h.home, 'state', 'auth-fail.json'), 'utf8'))[id]?.count ?? 0; } catch { return 0; } };

test('I3: a record that does not validate is not connectable, on either connection; nothing spawned or counted', async () => {
  const mutations = [(s) => { delete s.readOnly; }, (s) => { s.url = 'http://plain.example.invalid'; }, (s) => { s.readOnly = 'false'; }, (s) => { s.extraArgs = ['--read-only=false']; }];
  for (const mutate of mutations) {
    const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init(); const p = h.addSystem({ name: 'p', env: 'prd' }, 'pw');
    editRecord(h, 'p', mutate);
    for (const r of [await connectTo(h, 'p'), await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'p', tool: 'GetSource' } })]) {
      assert.equal(r.result.isError, true);
      // Follow-up E: the text names the commands that repair the record (readonly, options) besides add.
      assert.match(text(r), /^등록 정보가 올바르지 않아 연결하지 않았습니다: .+\. 터미널에서 rapia system readonly "p" on\|off, rapia system options "p" -- 또는 rapia system add로 고치세요\.$/);
    }
    assert.equal(h.spawnCount, 0); assert.equal(failCount(h, p.id), 0);
    await h.close();
  }
});

test('I1: a url or user changed after the password was registered is refused without spawning', async () => {
  for (const mutate of [(s) => { s.url = 'https://elsewhere.example.invalid'; }, (s) => { s.user = 'other@example.invalid'; }]) {
    const h = await harness(); await h.init(); const s = h.addSystem({ name: 's 1' }, 'pw');
    editRecord(h, 's 1', mutate);
    const r = await connectTo(h, 's 1');
    assert.equal(r.result.isError, true);
    assert.equal(text(r), '등록 뒤에 주소나 아이디가 바뀌었습니다. 터미널에서 rapia system set-password "s 1"으로 비번을 다시 등록하세요.');
    assert.equal(h.spawnCount, 0); assert.equal(failCount(h, s.id), 0);
    assert.ok(h.events().some((e) => e.type === 'connect_failed' && e.system === 's 1'));
    await h.close();
  }
});

test('I1: a password stored without a binding (or in the old format) is refused until registered again', async () => {
  const { setSecret } = await import('../src/secrets.mjs');
  const h = await harness(); await h.init(); const s = h.addSystem({ name: 's' }, 'pw');
  setSecret(s.id, 'pw');
  assert.match(text(await connectTo(h, 's')), /^등록 뒤에 주소나 아이디가 바뀌었습니다/); assert.equal(h.spawnCount, 0);
  setSecret(s.id, 'pw', { url: s.url, user: s.user });
  assert.match(text(await connectTo(h, 's')), /s 연결됨/);
});

const PROTECTED_NOTE_2 = '주소, SID, 클라이언트, 환경, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 기존 시스템에서는 터미널에서만 바꿀 수 있습니다.';
const AUTH_NOTE = '대화로는 새 시스템을 saml이나 cookie 방식으로만 등록할 수 있습니다. 그 밖의 인증 방식은 받지 않아 saml로 처리했습니다. basic 시스템은 터미널에서 rapia system add로 등록하세요.';

test('M10: rapia_system_save never takes basic, and cannot change sid or client of an existing system', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'p', env: 'prd', sid: 'ABC' }, 'pw');
  const created = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'x', env: 'dev', url: 'https://other.example.invalid', client: '100', sid: 'XYZ', user: 'u@example.invalid', auth: 'basic' } });
  assert.equal(created.result.isError, undefined); assert.equal(h.system('x').auth, 'saml'); assert.equal(h.system('x').sid, 'XYZ');
  assert.ok(text(created).includes(AUTH_NOTE));
  const r = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'p', sid: '', client: '200' } });
  assert.equal(h.system('p').sid, 'ABC'); assert.equal(h.system('p').client, '100'); assert.ok(text(r).includes(PROTECTED_NOTE_2));
  assert.match(text(r), /rapia system set-password "p"/);
  const desc = (await h.call('tools/list', {})).result.tools.find((t) => t.name === 'rapia_system_save');
  // Onboarding: auth is offered for new systems, saml or cookie only (never basic).
  assert.deepEqual(desc.inputSchema.properties.auth.enum, ['saml', 'cookie']); assert.match(desc.description, /saml/);
});

test('review 2 (P-1): rapia_system_save cannot change env of an existing system, may set it on a new one; names are checked', async () => {
  const h = await harness(); await h.init(); h.addSystem({ name: 'q', env: 'qa' }, 'pw');
  const r = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'q', env: 'dev', customer: 'acme' } });
  assert.equal(r.result.isError, undefined); assert.equal(h.system('q').env, 'qa'); assert.equal(h.system('q').customer, 'acme');
  assert.ok(text(r).includes(PROTECTED_NOTE_2)); assert.match(text(r), /고쳤습니다: customer$/m);
  const c = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'n', env: 'prd', url: 'https://n.example.invalid', client: '100', user: 'u@example.invalid' } });
  assert.equal(h.system('n').env, 'prd'); assert.equal(text(c).includes(PROTECTED_NOTE_2), false);
  const desc = (await h.call('tools/list', {})).result.tools.find((t) => t.name === 'rapia_system_save');
  assert.match(desc.description, /환경/); assert.match(desc.inputSchema.properties.env.description, /새 시스템에만/);
  const bad = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'QA$(Start-Process calc)', url: 'https://b.example.invalid', client: '100', user: 'u@example.invalid' } });
  assert.equal(bad.result.isError, true); assert.equal(text(bad), '이름에 쓸 수 없는 문자가 있습니다: $');
  assert.equal(h.system('QA$(Start-Process calc)'), null);
});

test('M4: the values of a cookie connection\'s cookie file are redacted like passwords', async () => {
  const dir = tempDir('rapia-cookie-');
  const cookieFile = path.join(dir, 'c.txt');
  fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n#HttpOnly_s.example.invalid\tFALSE\t/\tTRUE\t0\tSAP_SESSIONID_ABC\tCookieValue-Leaky-9\n.s.example.invalid\tTRUE\t/\tTRUE\t0\tshort\tab\n');
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'cookie CookieValue-Leaky-9 rejected' }); await h.init();
  h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'c' } });
  assert.equal(r.result.isError, true); assert.match(text(r), /cookie \*\*\* rejected/);
  assert.equal(h.everything().includes('CookieValue-Leaky-9'), false);
});

// --- Final review: M7 ---

test('M7: child_exit carries the redacted stderr tail; tool_call carries the result size', async () => {
  const h = await harness({ FAKE_VSP_MODE: 'crash-on-call', FAKE_VSP_STDERR: 'panic near Pw-Exit-77 here' }); await h.init(); h.addSystem({ name: 's' }, 'Pw-Exit-77');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  const before = h.count('notifications/tools/list_changed');
  await h.call('tools/call', { name: 'GetSource', arguments: {} });
  await h.waitForNotification('notifications/tools/list_changed', before + 1); // sent right after child_exit is logged
  const exit = h.events().find((e) => e.type === 'child_exit');
  assert.equal(exit.stderrTail, 'panic near *** here'); assert.equal(h.rawLog().includes('Pw-Exit-77'), false);
  const h2 = await harness(); await h2.init(); h2.addSystem({ name: 's' }, 'pw');
  await h2.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  const r = await h2.call('tools/call', { name: 'GetSource', arguments: { name: 'ZCL_A' } });
  const call = h2.events().filter((e) => e.type === 'tool_call').pop();
  assert.equal(call.bytes, Buffer.byteLength(JSON.stringify(r.result))); // a read result without error lines is passed as it came
});

test('M7: the verbose log keeps args and result, each cut to 2000 characters', async () => {
  const h = await harness({}, { env: { RAPIA_LOG: 'debug' } }); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 's' } });
  await h.call('tools/call', { name: 'SearchObject', arguments: { query: 'Q'.repeat(5000) } });
  const call = h.events().filter((e) => e.type === 'tool_call').pop();
  assert.equal(call.args.length, 2000); assert.ok(call.args.startsWith('{"query":"QQQ'));
  assert.equal(call.result.length, 2000); assert.ok(call.result.includes('SearchObject ok'));
});

// --- Follow-up: M1 ---

const UNREADABLE = '시스템 목록 파일을 읽지 못했습니다. 터미널에서 rapia doctor로 확인하세요.';

test('M1: an unreadable or malformed systems.json is a readable refusal from every own tool that reads it; nothing spawned', async () => {
  for (const content of ['{broken', 'null', '[1]', '{"systems":"x"}', '{"systems":[null]}']) {
    const h = await harness(); await h.init();
    fs.writeFileSync(path.join(h.home, 'systems.json'), content);
    const calls = [
      ['rapia_systems', {}], ['rapia_connect', { system: 's' }], ['rapia_read_other', { system: 's', tool: 'GetSource' }],
      ['rapia_system_save', { name: 's', user: 'x@example.invalid' }], ['rapia_setup_status', {}],
    ];
    for (const [name, args] of calls) {
      const r = await h.call('tools/call', { name, arguments: args });
      assert.equal(r.error, undefined, `${content} ${name}`); assert.equal(r.result.isError, true); assert.equal(text(r), UNREADABLE, `${content} ${name}`);
    }
    // rapia_status does not read the registry and keeps working.
    assert.equal((await h.call('tools/call', { name: 'rapia_status', arguments: {} })).result.isError, undefined);
    assert.equal(h.spawnCount, 0); assert.equal(fs.readFileSync(path.join(h.home, 'systems.json'), 'utf8'), content);
    await h.close();
  }
});

// --- Follow-up: G ---

test('G: cookie values are redacted only when long, or session-like and 8 characters or more', async () => {
  const dir = tempDir('rapia-cookie-');
  const cookieFile = path.join(dir, 'c.txt');
  const line = (name, value, http = false) => `${http ? '#HttpOnly_' : ''}s.example.invalid\tFALSE\t/\tTRUE\t0\t${name}\t${value}`;
  fs.writeFileSync(cookieFile, ['# Netscape HTTP Cookie File',
    line('sap-usercontext', 'sap-client=100'), line('SAP_SESSIONID_ABC', 'Sess-Val-9', true), line('MYSAPSSO2', 'Sso-Val-8'),
    line('other', 'LongPlainValue-16x'), line('other2', 'shortval'), line('authx', 'abc1234'), line('jwt_a', 'Jwt-Val-8')].join('\n') + '\n');
  const stderr = 'values sap-client=100 Sess-Val-9 Sso-Val-8 LongPlainValue-16x shortval abc1234 Jwt-Val-8 end';
  const h = await harness({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: stderr }); await h.init();
  h.addSystem({ name: 'c', auth: 'cookie', cookieFile }, null);
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'c' } });
  assert.match(text(r), /values sap-client=100 \*\*\* \*\*\* \*\*\* shortval abc1234 \*\*\* end/);
});

test('a tool call during a switch adds no early list_changed when the language is unchanged', async () => {
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init();
  h.addSystem({ name: 'a' }, 'pw'); h.addSystem({ name: 'b' }, 'pw');
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'a' } });
  const before = h.count('notifications/tools/list_changed');
  const switching = h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'b' } });
  let done = false;
  switching.then(() => { done = true; });
  while (!done) { // calls spread over the whole switch, so some land while the old connection is gone
    await h.call('tools/call', { name: 'rapia_status', arguments: {} });
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(h.count('notifications/tools/list_changed'), before);
});
