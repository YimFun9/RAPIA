// rapia_cts_create: the creation goes through a short-lived, separate vsp child started with --enable-transports.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setSetting, readJson } from '../src/store.mjs';
import { dataPath } from '../src/paths.mjs';
import { recordAuthFailure } from '../src/authguard.mjs';
import { OWN_TOOLS } from '../src/own-tools.mjs';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';

let dir; let logFile; let callsFile; let lifeFile; let cookieFile;
beforeEach(() => {
  dir = tempDir('rapia-cts-');
  logFile = path.join(dir, 'vsp.log'); callsFile = path.join(dir, 'calls.log'); lifeFile = path.join(dir, 'life.log');
  cookieFile = path.join(dir, 'cookies.txt');
  fs.writeFileSync(cookieFile, 'SAP_SESSIONID_X=made-up\n');
});
afterEach(cleanupHarnesses);

const NO = 'TSTK900042'; // the fake's made-up request number
const REFUSED = "transport write operation 'CreateTransport' requires --enable-transports flag (--allow-transportable-edits only enables read operations)";
const UNSUPPORTED = '[RAPIA 안내] CTS 생성이 이 vsp 버전에서 지원되지 않습니다. ADT에서 직접 만든 뒤 번호를 알려 달라고 사용자에게 요청하세요.';
const BLOCK_MSG = (name) => `로그인이 2번 연속 실패해 이 시스템의 연결을 막았습니다(SAP 계정 잠금 방지). 터미널에서 rapia system set-password "${name}"으로 비번을 다시 등록하거나, 비번이 맞다면 rapia system unblock "${name}"을 실행한 뒤 다시 연결하세요.`;
const AUTH_REJECTED = 'SAP가 로그인을 거부했습니다. 비번이 바뀌었는지 확인하세요.';
const SAP_TOOLS = 'SearchObject,GetSource,EditSource,SAP';

const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const launches = () => lines(logFile);
const enabled = (l) => l.argv.includes('--enable-transports');
const toolCalls = (h) => h.events().filter((e) => e.type === 'tool_call');
const connect = (h, system) => h.call('tools/call', { name: 'rapia_connect', arguments: { system } });
// Every creation in these tests names a package (it is required) unless a test passes the arguments raw.
const create = (h, args) => h.call('tools/call', { name: 'rapia_cts_create', arguments: { package: 'ZPKG', ...args } });
const createRaw = (h, args) => h.call('tools/call', { name: 'rapia_cts_create', arguments: args });
const OWNER = 'CB0000000001'; // a made-up SAP user id
const TARGET = '/XXX_ATO/'; // a made-up transport target
// A system with its SAP user id and transport target registered (the usual case once known).
const add = (h, fields, pw) => h.addSystem({ sapUser: OWNER, transportTarget: TARGET, ...fields }, pw);
const userArg = (l) => (l.argv.includes('--user') ? l.argv[l.argv.indexOf('--user') + 1] : null);
const failCount = (h, name) => (readJson(dataPath('state', 'auth-fail.json'), {})[h.system(name).id] || { count: 0 }).count;
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
async function until(cond, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}
const env = (extra = {}) => ({ FAKE_VSP_TOOLS: SAP_TOOLS, FAKE_VSP_LOG: logFile, FAKE_VSP_CALLS: callsFile, FAKE_VSP_LIFE: lifeFile, ...extra });

test('success: a separate child with --enable-transports gets exactly one creation call, returns the number and is stopped', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 's', sid: 'abc' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: '  New feature X  ', package: 'ZPKG' });
  assert.equal(r.result.isError, undefined);
  assert.match(r.result.content[0].text, new RegExp(`^Transport request ${NO} created `));
  assert.deepEqual(JSON.parse(r.result.content[0].text.replace(/^Transport request \S+ created /, '')), { type: 'create_transport', description: 'New feature X', package: 'ZPKG', target: TARGET });
  assert.equal(r.result.content.at(-2).text, '\n대상: /XXX_ATO/ (SAP에서 확인하지 못함)');
  assert.equal(r.result.content.at(-1).text, '\n[RAPIA] 대상 시스템: s (ABC/100)');

  const [main, short] = launches();
  assert.equal(launches().length, 2); assert.equal(h.spawnCount, 2);
  // The main child never had the flag and has the env set to false; the short-lived one has the flag and no env.
  assert.equal(enabled(main), false); assert.equal(main.env.SAP_ENABLE_TRANSPORTS, 'false');
  assert.equal(enabled(short), true); assert.equal('SAP_ENABLE_TRANSPORTS' in short.env, false);
  // Same launch preparation otherwise: focused mode, identity pin, forced D, password only in env.
  assert.deepEqual(short.argv.filter((x) => x !== '--enable-transports' && x !== '--user' && x !== OWNER), main.argv);
  assert.equal(userArg(short), OWNER); assert.equal(userArg(main), null);
  assert.equal(short.env.SAP_SAML_PASSWORD, 'pw'); assert.equal(short.argv.join(' ').includes('pw'), false);
  // Exactly one tools/call reached the short-lived child: the creation; nothing else was forwarded to it.
  const shortCalls = lines(callsFile).filter((c) => c.pid === short.pid);
  assert.deepEqual(shortCalls.map((c) => c.name), ['SAP']);
  assert.deepEqual(shortCalls[0].args, { action: 'system', params: { type: 'create_transport', description: 'New feature X', package: 'ZPKG', target: TARGET } });
  await until(() => !alive(short.pid));
  assert.ok(lines(lifeFile).some((l) => l.pid === short.pid && l.ev === 'exit'));

  // The main connection is the same child and is still up; ordinary calls never reach a child with the flag.
  assert.match(text(await h.call('tools/call', { name: 'GetSource', arguments: { name: 'ZCL_A' } })), /^GetSource ok/);
  assert.equal(h.spawnCount, 2); assert.ok(alive(main.pid));
  assert.equal(lines(callsFile).filter((c) => c.pid === short.pid).length, 1);
  const r2 = await create(h, { description: 'Y' });
  assert.match(text(r2), new RegExp(NO)); assert.equal(launches().filter(enabled).length, 2); assert.equal(enabled(launches().at(-1)), true);
  assert.deepEqual(lines(callsFile).filter((c) => c.pid === launches().at(-1).pid)[0].args, { action: 'system', params: { type: 'create_transport', description: 'Y', package: 'ZPKG', target: TARGET } });

  const e = toolCalls(h).filter((x) => x.tool === 'rapia_cts_create');
  assert.equal(e.length, 2); assert.equal(e[0].write, true); assert.equal(e[0].object, 'New feature X'); assert.equal(e[0].ok, true);
  assert.equal(typeof e[0].ms, 'number');
  assert.equal(failCount(h, 's'), 0);
  // The universal tool itself stays refused.
  assert.equal((await h.call('tools/call', { name: 'SAP', arguments: { action: 'system' } })).result.isError, true);
});

test('cookie systems go through the same short-lived launch, without login accounting', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 'c', auth: 'cookie', cookieFile, readOnly: false }, null);
  await connect(h, 'c');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, undefined, text(r)); assert.match(text(r), new RegExp(NO));
  const short = launches().at(-1);
  assert.equal(enabled(short), true); assert.equal(short.env.SAP_COOKIE_FILE, cookieFile);
  assert.equal(fs.existsSync(dataPath('state', 'auth-fail.json')) && Object.keys(readJson(dataPath('state', 'auth-fail.json'), {})).length > 0, false);
});

test('refusals: no connection, read-only connection, missing description, vsp without SAP; nothing is spawned for them', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 's' }, 'pw'); add(h, { name: 'p', env: 'prd' }, 'pw');
  assert.equal(text(await create(h, { description: 'x' })), '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.');
  assert.equal(h.spawnCount, 0);
  await connect(h, 'p');
  assert.equal(text(await create(h, { description: 'x' })), '이 시스템은 읽기 전용이라 CTS를 만들 수 없습니다.');
  assert.equal(h.spawnCount, 1);
  await connect(h, 's');
  for (const args of [{}, { description: '   ' }, { description: 5 }]) {
    const r = await create(h, args);
    assert.equal(r.result.isError, true); assert.equal(text(r), '새 CTS의 설명이 필요합니다. 사용자에게 설명을 받아 description으로 넘기세요.');
  }
  h.childEnv.FAKE_VSP_TOOLS = 'SearchObject,GetSource';
  await connect(h, 's');
  assert.equal(text(await create(h, { description: 'x' })), '이 vsp에는 CTS 생성 기능이 없습니다.');
  assert.equal(h.spawnCount, 3); assert.equal(launches().some(enabled), false);
  const e = toolCalls(h);
  assert.deepEqual(e.map((x) => x.blocked), ['not_connected', 'read_only', 'no_description', 'no_description', 'no_description', 'no_cts_tool']);
  assert.ok(e.every((x) => x.tool === 'rapia_cts_create' && x.write === true && x.ok === false));
});

test('a blocked system is refused with the block message and nothing is started', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  recordAuthFailure(h.system('s').id); recordAuthFailure(h.system('s').id);
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, true); assert.equal(text(r).split('\n')[0], BLOCK_MSG('s'));
  assert.equal(h.spawnCount, 1); assert.equal(launches().some(enabled), false);
  assert.equal(toolCalls(h).pop().blocked, 'auth_blocked');
  assert.equal(failCount(h, 's'), 2);
});

test('a login rejection in the short-lived child stays counted; a second one blocks the system', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_MODE: 'login-rejected' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /401 Unauthorized/); assert.ok(text(r).includes(AUTH_REJECTED));
  assert.equal(failCount(h, 's'), 1);
  const r2 = await create(h, { description: 'x' });
  assert.ok(text(r2).includes(BLOCK_MSG('s')), text(r2)); assert.equal(failCount(h, 's'), 2);
  const spawned = h.spawnCount;
  const r3 = await create(h, { description: 'x' });
  assert.ok(text(r3).startsWith(BLOCK_MSG('s'))); assert.equal(h.spawnCount, spawned);
});

test('a short-lived child that ends at start with a rejected login is counted; any other start failure is given back', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_START: 'exit', FAKE_VSP_CREATE_STDERR: 'Error: logon failed: 401 Unauthorized\n' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, true); assert.equal(failCount(h, 's'), 1);
  assert.ok(h.events().some((e) => e.type === 'connect_failed' && e.cts === true && e.authFailure === true));
  h.childEnv.FAKE_VSP_CREATE_STDERR = 'Error: unknown flag: --frobnicate\n';
  const r2 = await create(h, { description: 'x' });
  assert.equal(r2.result.isError, true); assert.match(text(r2), /unknown flag/); assert.equal(failCount(h, 's'), 1);
});

test('a creation error that is not a login rejection gives the attempt back and keeps the child text', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_MODE: 'error', FAKE_VSP_CREATE_TEXT: 'create transport failed: package ZNOPE does not exist' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x', package: 'ZNOPE' });
  assert.equal(r.result.isError, true); assert.equal(r.result.content[0].text, 'create transport failed: package ZNOPE does not exist');
  assert.equal(failCount(h, 's'), 0);
  assert.equal(toolCalls(h).pop().ok, false);
});

test('a vsp that still says the flag is required gets the Korean guidance line', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_MODE: 'error', FAKE_VSP_CREATE_TEXT: REFUSED })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const c = (await create(h, { description: 'x' })).result.content;
  assert.equal(c[0].text, REFUSED); assert.equal(c.at(-2).text, '\n' + UNSUPPORTED); assert.match(c.at(-1).text, /^\n\[RAPIA\] 대상 시스템: s/);
  assert.equal(failCount(h, 's'), 0);
  assert.equal(h.rawLog().includes('꺼져 있습니다'), false);
});

test('the short-lived child is stopped on timeout and the attempt is given back', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_MODE: 'hang' })); setSetting('callTimeoutSec', 1); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /^rapia_cts_create가 1초 안에 끝나지 않았습니다/); assert.match(text(r), /다시 만들지 말고/);
  const short = launches().find(enabled);
  await until(() => !alive(short.pid));
  assert.equal(failCount(h, 's'), 0);
  assert.ok(h.events().some((e) => e.type === 'timeout' && e.tool === 'rapia_cts_create'));
  assert.match(text(await h.call('tools/call', { name: 'GetSource', arguments: {} })), /^GetSource ok/);
});

test('a session that ends during a creation stops the short-lived child at once', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_MODE: 'hang' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const pending = create(h, { description: 'x' });
  await until(() => lines(callsFile).some((c) => c.name === 'SAP'));
  const short = launches().find(enabled);
  const started = Date.now();
  await h.close();
  assert.equal((await pending).result.isError, true);
  assert.ok(Date.now() - started < 8000);
  await until(() => !alive(short.pid));
  assert.equal(failCount(h, 's'), 0);
});

test('two parallel creates for the same system run one after the other', async () => {
  const h = await harness(env({ FAKE_VSP_CREATE_DELAY_MS: '300' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const [a, b] = await Promise.all([create(h, { description: 'a' }), create(h, { description: 'b' })]);
  assert.match(text(a), new RegExp(NO)); assert.match(text(b), new RegExp(NO));
  const life = lines(lifeFile).filter((l) => l.transportsEnabled);
  const pids = [...new Set(life.map((l) => l.pid))];
  assert.equal(pids.length, 2);
  const span = (pid) => ({ start: life.find((l) => l.pid === pid && l.ev === 'start').t, exit: life.find((l) => l.pid === pid && l.ev === 'exit').t });
  const [x, y] = pids.map(span).sort((p, q) => p.start - q.start);
  assert.ok(y.start >= x.exit, `second started ${y.start} before first exited ${x.exit}`);
});

test('a record whose extra options name --enable-transports is never launched, for the main child or the creation', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  // Hand-edited systems.json: the record gains the flag after the connect.
  const file = dataPath('systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(data) ? data : data.systems;
  list[0].extraArgs = ['--enable-transports'];
  fs.writeFileSync(file, JSON.stringify(data));
  const r = await connect(h, 's');
  assert.equal(r.result.isError, true); assert.match(text(r), /허용되지 않는 추가 옵션입니다: --enable-transports/);
  assert.equal(launches().some(enabled), false); assert.equal(h.spawnCount, 1);
  // A new session (fresh connect) with that record cannot create either: the record never validates.
  await h.close();
  const h2 = await harness(env()); await h2.init();
  fs.writeFileSync(dataPath('systems.json'), JSON.stringify(data));
  assert.match(text(await connect(h2, 's')), /허용되지 않는 추가 옵션입니다/);
  assert.equal(text(await create(h2, { description: 'x' })), '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.');
  assert.equal(launches().some(enabled), false);
});

test('the tool description still says: only after the user has no CTS and gave the description; never invent it', () => {
  const d = OWN_TOOLS.find((t) => t.name === 'rapia_cts_create').description;
  assert.ok(d.includes('사용할 CTS가 없다')); assert.ok(d.includes('설명을 알려준 뒤에만')); assert.ok(d.includes('설명을 지어내지 마세요'));
  assert.ok(d.includes('릴리즈는 사용자가 직접'));
});

// --- CTS task owner (sapUser) and the required package ---
const PACKAGE_REQUIRED = '패키지가 필요합니다. 고치려는 오브젝트의 패키지를 SearchObject로 조회해 package로 넘기세요.';
const OWNER_UNKNOWN = 'CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다. 사용자에게 SAP 사용자 ID(예: ADT의 Transport Organizer에 보이는 소유자)를 물어 rapia_system_save의 sapUser로 저장한 뒤 다시 시도하세요.';
const OWNER_HINT = (v) => `SAP가 CTS 작업(task) 소유자를 받아들이지 않았습니다. 등록된 SAP 사용자 ID(${v})가 맞는지 사용자에게 확인하세요.`;
const listCalls = () => lines(callsFile).filter((c) => c.name === 'ListTransports');
const OWNER_TOOLS = 'SearchObject,GetSource,EditSource,ListTransports,SAP';

test('cts owner: a missing or empty package is refused before anything is started', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: 'CB0000000007' })); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  for (const args of [{ description: 'x' }, { description: 'x', package: '   ' }, { description: 'x', package: 5 }]) {
    const r = await createRaw(h, args);
    assert.equal(r.result.isError, true); assert.equal(text(r), PACKAGE_REQUIRED);
  }
  assert.equal(h.spawnCount, 1); assert.equal(launches().some(enabled), false); assert.deepEqual(listCalls(), []);
  assert.deepEqual(toolCalls(h).map((e) => e.blocked), ['no_package', 'no_package', 'no_package']);
  assert.equal('sapUser' in h.system('s'), false);
});

test('cts owner: the tool schema requires package and says to look it up with SearchObject', () => {
  const t = OWN_TOOLS.find((x) => x.name === 'rapia_cts_create');
  assert.deepEqual([...t.inputSchema.required].sort(), ['description', 'package']);
  const d = t.inputSchema.properties.package.description;
  assert.ok(d.includes('SearchObject')); assert.ok(d.includes('지어내지')); assert.equal(d.includes('선택'), false);
});

test('cts owner: the record sapUser is used as --user of the short-lived child, without any lookup', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: 'OTHER1' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, undefined, text(r)); assert.match(text(r), new RegExp(NO));
  assert.equal(userArg(launches().find(enabled)), OWNER); assert.deepEqual(listCalls(), []);
  // A sapUser saved by conversation after the connect is used for the next creation.
  h.addSystem({ name: 't', transportTarget: TARGET }, 'pw');
  await connect(h, 't');
  const saved = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 't', sapUser: 'cb0000000003' } });
  assert.match(text(saved), /t 시스템을 고쳤습니다: sapUser/);
  assert.equal(h.system('t').sapUser, 'CB0000000003');
  assert.match(text(await create(h, { description: 'y' })), new RegExp(NO));
  assert.equal(userArg(launches().filter(enabled).at(-1)), 'CB0000000003'); assert.deepEqual(listCalls(), []);
});

test('cts owner: a basic system uses its user and the short-lived child gets no extra flag', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS })); await h.init(); h.addSystem({ name: 'b', auth: 'basic', user: 'devuser', transportTarget: TARGET }, 'pw');
  await connect(h, 'b');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, undefined, text(r)); assert.match(text(r), new RegExp(NO));
  const [main, short] = launches();
  assert.equal(userArg(short), null); assert.deepEqual(short.argv.filter((x) => x !== '--enable-transports'), main.argv);
  assert.equal(short.env.SAP_USER, 'devuser'); assert.deepEqual(listCalls(), []);
  assert.equal('sapUser' in h.system('b'), false);
});

test('cts owner: without sapUser a saml system finds the one owner of its transports, saves it and uses it', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: 'cb0000000007,CB0000000007' })); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, undefined, text(r)); assert.match(text(r), new RegExp(NO));
  // The lookup went to the main child, once, and its content is not part of the answer.
  const main = launches()[0];
  // One ListTransports call serves both lookups (owner and transport target) and asks for target grouping.
  assert.deepEqual(listCalls().map((c) => [c.pid, c.args]), [[main.pid, { request_status: 'DR', targets: true }]]);
  assert.equal(h.system('s').transportTarget, '/TST_ATO/');
  assert.equal(lines(callsFile).find((c) => c.name === 'SAP').args.params.target, '/TST_ATO/');
  assert.equal(text(r).includes('TSTK9001'), false);
  const short = launches().find(enabled);
  assert.equal(userArg(short), 'CB0000000007'); assert.equal(lines(callsFile).filter((c) => c.pid === short.pid).length, 1);
  assert.equal(h.system('s').sapUser, 'CB0000000007');
  const ev = h.events().filter((e) => e.type === 'cts_owner_detect');
  assert.equal(ev.length, 1); assert.equal(ev[0].saved, true); assert.equal(ev[0].found, 1); assert.equal(ev[0].system, 's');
  // The lookup went through the guarded path: it has its own tool_call event.
  assert.deepEqual(toolCalls(h).map((e) => e.tool), ['ListTransports', 'rapia_cts_create']);
  assert.ok(text(r).includes('CTS 소유자 CB0000000007(을)를 기존 CTS에서 찾아 저장했습니다. 본인 ID가 아니면 사용자에게 알리세요.'), text(r));
  assert.ok(text(r).includes('CTS 대상 /TST_ATO/(을)를 기존 CTS에서 찾아 저장했습니다.'), text(r));
  // Known from now on: no second lookup.
  assert.match(text(await create(h, { description: 'y' })), new RegExp(NO));
  assert.equal(listCalls().length, 1);
});

test('cts owner: cookie systems find the owner the same way', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: 'CB0000000008' })); await h.init();
  h.addSystem({ name: 'c', auth: 'cookie', cookieFile, readOnly: false }, null);
  await connect(h, 'c');
  assert.match(text(await create(h, { description: 'x' })), new RegExp(NO));
  assert.equal(userArg(launches().find(enabled)), 'CB0000000008'); assert.equal(h.system('c').sapUser, 'CB0000000008');
});

const LOOKUP_FAILED = (reason) => `기존 CTS 목록(ListTransports)을 조회하지 못해 CTS 소유자나 대상을 정하지 못했습니다: ${reason}`;

test('cts owner: no owner, two owners or a failed lookup refuse without starting the short-lived child', async () => {
  const cases = [
    [{ FAKE_VSP_OWNERS: '' }, OWNER_UNKNOWN, 'owner_unknown'],
    [{ FAKE_VSP_OWNERS: 'CB0000000007,CB0000000009' }, OWNER_UNKNOWN, 'owner_unknown'],
    [{ FAKE_VSP_LIST_MODE: 'error', FAKE_VSP_OWNERS: 'CB0000000007' }, LOOKUP_FAILED('list failed'), 'lookup_failed'],
    [{ FAKE_VSP_TOOLS: SAP_TOOLS }, OWNER_UNKNOWN, 'owner_unknown'],
  ];
  for (const [extra, first, blocked] of cases) {
    const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, ...extra })); await h.init(); h.addSystem({ name: 's' }, 'pw');
    await connect(h, 's');
    const r = await create(h, { description: 'x' });
    assert.equal(r.result.isError, true); assert.equal(text(r).split('\n')[0], first, JSON.stringify(extra));
    // Several owners: nothing is guessed, the candidates are listed.
    if (extra.FAKE_VSP_OWNERS === 'CB0000000007,CB0000000009') assert.ok(text(r).includes('사용자의 기존 CTS에 여러 소유자가 보입니다: CB0000000007, CB0000000009'), text(r));
    if (blocked === 'lookup_failed') assert.equal(text(r).includes('알 수 없습니다'), false);
    assert.equal(h.spawnCount, 1); assert.equal(launches().some(enabled), false);
    assert.equal('sapUser' in h.system('s'), false);
    assert.equal(toolCalls(h).pop().blocked, blocked);
    assert.equal(h.events().filter((e) => e.type === 'cts_owner_detect').length, 1);
    await h.close();
    fs.rmSync(logFile, { force: true }); fs.rmSync(callsFile, { force: true });
  }
});

test('cts owner: main and secondary launches of a saml system never carry --user', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS })); await h.init();
  add(h, { name: 's' }, 'pw'); add(h, { name: 'q', env: 'qa', url: 'https://q.example.invalid' }, 'pw');
  await connect(h, 's');
  assert.match(text(await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'q', tool: 'GetSource', arguments: {} } })), /GetSource ok/);
  await connect(h, 'q');
  assert.equal(launches().length, 3);
  for (const l of launches()) assert.equal(l.argv.includes('--user'), false, l.argv.join(' '));
});

test('cts owner: a task owner refusal gets the hint with the registered SAP user id', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_CREATE_MODE: 'owner-rejected' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const c = (await create(h, { description: 'x' })).result.content;
  assert.match(c[0].text, /조건 점검 실패/);
  assert.ok(c.some((x) => x.text === '\n' + OWNER_HINT(OWNER)), JSON.stringify(c));
  assert.match(c.at(-1).text, /^\n\[RAPIA\] 대상 시스템: s/);
  assert.equal(failCount(h, 's'), 0);
});

test('cts owner: rapia_status shows the SAP user id when it is set', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 's' }, 'pw'); h.addSystem({ name: 't' }, 'pw');
  await connect(h, 's');
  const st = text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.ok(st.split('\n').includes(`SAP 사용자 ID: ${OWNER}`), st);
  await connect(h, 't');
  assert.equal(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })).includes('SAP 사용자 ID'), false);
});

test('cts owner: rapia_system_save takes sapUser, also on create, and refuses a bad one', async () => {
  const h = await harness(env()); await h.init();
  const r = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'n', url: 'https://n.example.invalid', client: '100', user: 'u@example.invalid', sapUser: 'dev_9' } });
  assert.match(text(r), /n 시스템을 등록했습니다/); assert.equal(h.system('n').sapUser, 'DEV_9');
  const bad = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 'n', sapUser: 'u@example.invalid' } });
  assert.equal(bad.result.isError, true); assert.match(text(bad), /SAP 사용자 ID는 비우거나/);
  assert.equal(h.system('n').sapUser, 'DEV_9');
  const schema = OWN_TOOLS.find((t) => t.name === 'rapia_system_save').inputSchema.properties;
  assert.equal(typeof schema.sapUser.description, 'string');
});

// --- CTS transport target (transportTarget, target, local) ---
const TARGET_UNKNOWN = 'CTS 대상을 알 수 없습니다. 사용자에게 CTS 대상(ADT의 Transport Organizer에서 요청이 놓이는 폴더 이름, 예: /XXX_ATO/)을 물어 rapia_system_save의 transportTarget으로 저장한 뒤 다시 시도하세요. 로컬 요청으로 만들려면 사용자가 그렇게 말한 경우에만 local: true를 넘기세요.';
const createParams = () => lines(callsFile).filter((c) => c.name === 'SAP').map((c) => c.args.params);
const targetEvents = (h) => h.events().filter((e) => e.type === 'cts_target_detect');

test('cts target: an explicit target argument wins over the record and needs no lookup; a bad one is refused before anything starts', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: OWNER })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x', target: ' /ARG_ATO/ ' });
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(createParams(), [{ type: 'create_transport', description: 'x', package: 'ZPKG', target: '/ARG_ATO/' }]);
  assert.ok(text(r).includes('대상: /ARG_ATO/'));
  assert.deepEqual(listCalls(), []); assert.equal(h.system('s').transportTarget, TARGET);
  const spawned = h.spawnCount;
  const bad = await create(h, { description: 'x', target: '<x>' });
  assert.equal(bad.result.isError, true); assert.match(text(bad), /CTS 대상은 비우거나/);
  assert.equal(h.spawnCount, spawned); assert.equal(toolCalls(h).pop().blocked, 'bad_target');
});

test('cts target: the record transportTarget is used without any lookup', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: OWNER, FAKE_VSP_TARGETS: '/OTHER_ATO/' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  assert.match(text(await create(h, { description: 'x' })), new RegExp(NO));
  assert.equal(createParams()[0].target, TARGET); assert.deepEqual(listCalls(), []); assert.deepEqual(targetEvents(h), []);
});

test('cts target: without transportTarget the one target of the user\'s requests is found, saved and used; empty and Local Change Requests are ignored', async () => {
  const h = await harness(env({
    FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: `${OWNER},${OWNER},${OWNER},${OWNER}`,
    FAKE_VSP_TARGETS: ' /XXX_ATO/,Local Change Requests,,LOCAL CHANGE REQUESTS',
  })); await h.init(); h.addSystem({ name: 's', sapUser: OWNER }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, undefined, text(r));
  // Only the target lookup was needed (the owner is registered): one call on the main child, with target grouping.
  assert.deepEqual(listCalls().map((c) => [c.pid, c.args]), [[launches()[0].pid, { request_status: 'DR', targets: true }]]);
  assert.equal(createParams()[0].target, '/XXX_ATO/'); assert.equal(h.system('s').transportTarget, '/XXX_ATO/');
  assert.equal(text(r).includes('TSTK9001'), false);
  const ev = targetEvents(h);
  assert.equal(ev.length, 1); assert.equal(ev[0].saved, true); assert.equal(ev[0].found, 1); assert.equal(ev[0].system, 's');
  assert.deepEqual(h.events().filter((e) => e.type === 'cts_owner_detect'), []);
  // Known from now on: no second lookup.
  assert.match(text(await create(h, { description: 'y' })), new RegExp(NO));
  assert.equal(listCalls().length, 1); assert.equal(createParams()[1].target, '/XXX_ATO/');
});

test('cts target: no target, several targets or a failed lookup refuse without starting the short-lived child; several are listed', async () => {
  const cases = [
    [{ FAKE_VSP_TARGETS: ',Local Change Requests' }, [], TARGET_UNKNOWN],
    [{ FAKE_VSP_TARGETS: '/AAA_ATO/,/BBB_ATO/' }, ['/AAA_ATO/', '/BBB_ATO/'], TARGET_UNKNOWN],
    [{ FAKE_VSP_LIST_MODE: 'error' }, [], LOOKUP_FAILED('list failed')],
    [{ FAKE_VSP_TOOLS: SAP_TOOLS }, [], TARGET_UNKNOWN],
  ];
  for (const [extra, listed, first] of cases) {
    const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: `${OWNER},${OWNER}`, ...extra })); await h.init();
    h.addSystem({ name: 's', sapUser: OWNER }, 'pw');
    await connect(h, 's');
    const r = await create(h, { description: 'x' });
    const t = text(r);
    assert.equal(r.result.isError, true); assert.equal(t.split('\n')[0], first, JSON.stringify(extra));
    for (const v of listed) assert.ok(t.includes(v), `${v} in ${t}`);
    if (!listed.length) assert.equal(t, first);
    assert.equal(h.spawnCount, 1); assert.equal(launches().some(enabled), false);
    assert.equal('transportTarget' in h.system('s'), false);
    assert.equal(toolCalls(h).pop().blocked, first === TARGET_UNKNOWN ? 'target_unknown' : 'lookup_failed');
    assert.equal(targetEvents(h).length, 1); assert.equal(targetEvents(h)[0].saved, false);
    await h.close();
    fs.rmSync(logFile, { force: true }); fs.rmSync(callsFile, { force: true });
  }
});

test('cts target: local true creates without a target and says so; an explicit target still wins over local', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: OWNER_TOOLS, FAKE_VSP_OWNERS: OWNER, FAKE_VSP_TARGETS: '/AAA_ATO/,/BBB_ATO/' })); await h.init();
  h.addSystem({ name: 's', sapUser: OWNER }, 'pw'); add(h, { name: 't' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x', local: true });
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(createParams()[0], { type: 'create_transport', description: 'x', package: 'ZPKG' });
  assert.equal(r.result.content.at(-2).text, '\n대상: 없음(로컬 요청) (SAP에서 확인하지 못함)');
  assert.deepEqual(listCalls(), []); assert.equal('transportTarget' in h.system('s'), false);
  // local: true also ignores a registered target; anything but true is not local.
  await connect(h, 't');
  await create(h, { description: 'y', local: true });
  assert.equal('target' in createParams()[1], false);
  await create(h, { description: 'z', local: 'true' });
  assert.equal(createParams()[2].target, TARGET);
  await create(h, { description: 'w', local: true, target: '/ARG_ATO/' });
  assert.equal(createParams()[3].target, '/ARG_ATO/');
});

test('cts target: the success answer puts the child text, the target line and the target system line on separate lines', async () => {
  const h = await harness(env()); await h.init(); add(h, { name: 's', sid: 'abc' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  // A client that concatenates the text items without a separator still shows four lines (the created number is
  // declared as the work's CTS on a line of its own).
  const shown = r.result.content.map((c) => c.text).join('').split('\n');
  assert.equal(shown.length, 4, JSON.stringify(shown));
  assert.match(shown[0], new RegExp(`^Transport request ${NO} created `));
  assert.equal(shown[1], `[RAPIA] 이 작업의 CTS를 ${NO}(으)로 정했습니다.`);
  assert.equal(shown[2], '대상: /XXX_ATO/ (SAP에서 확인하지 못함)'); assert.equal(shown[3], '[RAPIA] 대상 시스템: s (ABC/100)');
  // Other write tools keep their lines as they were.
  await h.declareWork();
  const w = await h.call('tools/call', { name: 'EditSource', arguments: { name: 'ZCL_B' } });
  assert.equal(w.result.content.at(-1).text, '[RAPIA] 대상 시스템: s (ABC/100)');
});

test('cts target: the tool schema has optional target and local with guarded descriptions', () => {
  const t = OWN_TOOLS.find((x) => x.name === 'rapia_cts_create').inputSchema;
  assert.deepEqual([...t.required].sort(), ['description', 'package']);
  assert.equal(t.properties.target.type, 'string'); assert.ok(t.properties.target.description.includes('지어내지'));
  assert.equal(t.properties.local.type, 'boolean'); assert.ok(t.properties.local.description.includes('로컬 요청'));
  assert.ok(t.properties.local.description.includes('명시적으로'));
  assert.equal(typeof OWN_TOOLS.find((x) => x.name === 'rapia_system_save').inputSchema.properties.transportTarget.description, 'string');
});

test('cts target: rapia_system_save sets and clears transportTarget and refuses a bad one; rapia_status shows it when set', async () => {
  const h = await harness(env()); await h.init(); h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const status = async () => text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.equal((await status()).includes('CTS 대상'), false);
  const set = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', transportTarget: ' /XXX_ATO/ ' } });
  assert.match(text(set), /s 시스템을 고쳤습니다: transportTarget/); assert.equal(h.system('s').transportTarget, '/XXX_ATO/');
  assert.ok((await status()).split('\n').includes('CTS 대상: /XXX_ATO/'));
  const bad = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', transportTarget: 'a"b' } });
  assert.equal(bad.result.isError, true); assert.match(text(bad), /CTS 대상은 비우거나/); assert.equal(h.system('s').transportTarget, '/XXX_ATO/');
  const clear = await h.call('tools/call', { name: 'rapia_system_save', arguments: { name: 's', transportTarget: '' } });
  assert.match(text(clear), /transportTarget/); assert.equal(h.system('s').transportTarget, '');
  assert.equal((await status()).includes('CTS 대상'), false);
});

// --- review 2: the created request is read back (R4) and the lookup is guarded (M-10) ---
const VERIFY_TOOLS = 'SearchObject,GetSource,EditSource,ListTransports,GetTransport,SAP';
const getCalls = () => lines(callsFile).filter((c) => c.name === 'GetTransport');

test('R4: the target SAP reports is read back on the main connection with GetTransport and shown as confirmed', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_GET_TARGET: '/xxx_ato/' })); await h.init(); add(h, { name: 's', sid: 'abc' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, undefined, text(r));
  assert.equal(r.result.content.at(-2).text, '\n대상: /xxx_ato/ (SAP에서 확인)');
  assert.equal(text(r).includes('[RAPIA 경고]'), false);
  const main = launches()[0];
  assert.deepEqual(getCalls().map((c) => [c.pid, c.args]), [[main.pid, { transport: NO }]]);
  assert.deepEqual(toolCalls(h).map((e) => e.tool), ['rapia_cts_create', 'GetTransport']);
});

test('R4: a target SAP did not set, or another one, gets the warning; local requested and local found is confirmed', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_GET_TARGET: '' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.content.at(-3).text, '\n대상: 없음(로컬 요청) (SAP에서 확인)');
  assert.equal(r.result.content.at(-2).text, '\n[RAPIA 경고] 요청한 대상(/XXX_ATO/)과 실제 대상(없음(로컬 요청))이 다릅니다. 이 CTS를 쓰지 말고 즉시 사용자에게 알리세요.');
  const local = await create(h, { description: 'y', local: true });
  assert.equal(local.result.content.at(-2).text, '\n대상: 없음(로컬 요청) (SAP에서 확인)');
  h.childEnv.FAKE_VSP_GET_TARGET = '/OTHER_ATO/';
  await connect(h, 's');
  const other = text(await create(h, { description: 'z' }));
  assert.ok(other.includes('대상: /OTHER_ATO/ (SAP에서 확인)'));
  assert.ok(other.includes('[RAPIA 경고] 요청한 대상(/XXX_ATO/)과 실제 대상(/OTHER_ATO/)이 다릅니다.'));
});

test('R4: a failed read-back or one without a target shows the requested target as not confirmed', async () => {
  for (const extra of [{ FAKE_VSP_GET_MODE: 'error' }, { FAKE_VSP_GET_MODE: 'notarget' }, { FAKE_VSP_TOOLS: OWNER_TOOLS }]) {
    const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, ...extra })); await h.init(); add(h, { name: 's' }, 'pw');
    await connect(h, 's');
    const r = await create(h, { description: 'x' });
    assert.equal(r.result.isError, undefined, text(r));
    assert.equal(r.result.content.at(-2).text, '\n대상: /XXX_ATO/ (SAP에서 확인하지 못함)', JSON.stringify(extra));
    assert.equal(text(r).includes('(SAP에서 확인)'), false);
    await h.close();
    fs.rmSync(callsFile, { force: true });
  }
});

test('M-10: the transport lookup is guarded: a blocked basic system sends nothing and says the lookup failed', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_OWNERS: OWNER })); await h.init();
  h.addSystem({ name: 'b', auth: 'basic', user: 'devuser' }, 'pw');
  await connect(h, 'b');
  recordAuthFailure(h.system('b').id); recordAuthFailure(h.system('b').id);
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, true);
  assert.equal(text(r).split('\n')[0], LOOKUP_FAILED(BLOCK_MSG('b')));
  assert.deepEqual(listCalls(), []); assert.equal(launches().some(enabled), false);
  assert.equal(toolCalls(h).pop().blocked, 'lookup_failed');
});

// --- review 3 (ruling C): the read-back is bound to the created request ---

test('C: a description naming another request never supplies the number; a JSON answer gives it from its field', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_GET_TARGET: '/XXX_ATO/', FAKE_VSP_CREATE_ANSWER: 'echo-first' })); await h.init(); add(h, { name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'follow-up of ABCK900001' });
  assert.ok(text(r).includes('대상: /XXX_ATO/ (SAP에서 확인)'), text(r));
  assert.deepEqual(getCalls().map((c) => c.args), [{ transport: NO }]);
  h.childEnv.FAKE_VSP_CREATE_ANSWER = 'json';
  const j = await create(h, { description: 'see ABCK900001' });
  assert.ok(text(j).includes('대상: /XXX_ATO/ (SAP에서 확인)'), text(j));
  assert.deepEqual(getCalls().map((c) => c.args.transport), [NO, NO]);
});

test('C: an answer about another request, a nested target with an empty top-level one, or a text answer is not confirmed', async () => {
  for (const mode of ['other', 'nested', 'text']) {
    const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_GET_TARGET: '/XXX_ATO/', FAKE_VSP_GET_MODE: mode })); await h.init(); add(h, { name: 's' }, 'pw');
    await connect(h, 's');
    const r = await create(h, { description: 'x' });
    const t = text(r);
    if (mode === 'nested') {
      // The request itself is local: the nested task target must not be reported as its target.
      assert.ok(t.includes('대상: 없음(로컬 요청) (SAP에서 확인)'), t);
      assert.ok(t.includes('[RAPIA 경고] 요청한 대상(/XXX_ATO/)과 실제 대상(없음(로컬 요청))이 다릅니다.'), t);
    } else {
      assert.ok(t.includes('대상: /XXX_ATO/ (SAP에서 확인하지 못함)'), `${mode}: ${t}`);
      assert.equal(t.includes('(SAP에서 확인)'), false, mode);
    }
    await h.close();
    fs.rmSync(callsFile, { force: true });
  }
});

test('C: a read-back that ends the main connection says why on one line', async () => {
  const cookie = path.join(dir, 'c2.txt'); fs.writeFileSync(cookie, '# Netscape HTTP Cookie File\n');
  const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_GET_MODE: 'expired' })); await h.init();
  add(h, { name: 'c', auth: 'cookie', cookieFile: cookie, readOnly: false }, null);
  await connect(h, 'c');
  const r = await create(h, { description: 'x' });
  const items = r.result.content.map((c) => c.text.replace(/^\n/, ''));
  assert.ok(items.includes('대상: /XXX_ATO/ (SAP에서 확인하지 못함)'), JSON.stringify(items));
  assert.ok(items.some((x) => x.startsWith('쿠키가 만료됐습니다.') && !x.includes('\n')), JSON.stringify(items));
  assert.ok(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })).includes('현재 시스템: 연결 없음'));
  // saml: a refused login during the read-back is counted once and said.
  const h2 = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_GET_MODE: 'rejected' })); await h2.init(); add(h2, { name: 's' }, 'pw');
  await connect(h2, 's');
  const r2 = text(await create(h2, { description: 'x' }));
  assert.ok(r2.includes(AUTH_REJECTED), r2); assert.equal(failCount(h2, 's'), 1);
});

test('M-10 (T-6): a refused login during the lookup is counted once, stops the main connection and is said', async () => {
  const h = await harness(env({ FAKE_VSP_TOOLS: VERIFY_TOOLS, FAKE_VSP_LIST_MODE: 'rejected', FAKE_VSP_OWNERS: OWNER })); await h.init();
  h.addSystem({ name: 's' }, 'pw');
  await connect(h, 's');
  const r = await create(h, { description: 'x' });
  assert.equal(r.result.isError, true);
  assert.equal(text(r).split('\n')[0], LOOKUP_FAILED(AUTH_REJECTED));
  assert.equal(failCount(h, 's'), 1); assert.equal(launches().some(enabled), false);
  assert.ok(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })).includes('현재 시스템: 연결 없음'));
});

test('C: helper level: number field, description removal, top-level number and target only', async () => {
  const { createdTransportOf, transportTargetOf } = await import('../src/cts-create.mjs');
  const t = (s) => ({ content: [{ type: 'text', text: s }] });
  assert.equal(createdTransportOf(t('Created for {"description":"see ABCK900001"}: ABCK900123'), 'see ABCK900001'), 'ABCK900123');
  assert.equal(createdTransportOf(t('Created for {"description":"see ABCK900001"}'), 'see ABCK900001'), null);
  // An echo with JSON escaping (a description with quotes) is removed as well.
  const quotedDescription = 'see "ABCK900001"';
  assert.equal(createdTransportOf(t(`Created for ${JSON.stringify({ description: quotedDescription })}`), quotedDescription), null);
  assert.equal(createdTransportOf(t(JSON.stringify({ description: 'ABCK900001', transport: 'abck900123' }))), 'ABCK900123');
  assert.equal(createdTransportOf(t(JSON.stringify({ description: 'ABCK900001' }))), null); // JSON without the field: no pattern
  assert.equal(transportTargetOf(t(JSON.stringify({ number: 'ABCK900001', target: '/A/' })), 'ABCK900123'), null);
  assert.equal(transportTargetOf(t(JSON.stringify({ transport: { number: 'ABCK900123', target: '/A/' } })), 'ABCK900123'), null);
  assert.equal(transportTargetOf(t(JSON.stringify({ number: 'abck900123', objects: [{ target: '/A/' }], target: '' })), 'ABCK900123'), '');
  assert.equal(transportTargetOf(t(JSON.stringify({ number: 'ABCK900123', target: '/A/' })), 'ABCK900123'), '/A/');
  assert.equal(transportTargetOf(t('number ABCK900123 target /A/'), 'ABCK900123'), null);
});
