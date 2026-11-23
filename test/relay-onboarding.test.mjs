// Onboarding: rapia_system_save may create a NEW cookie system (and nothing more), rapia_setup_status, and the
// first-time hint of rapia_systems, rapia_connect and the initialize answer.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';
import { shimDir } from '../src/shim.mjs';
import { managedVspPath } from '../src/vsp-manager.mjs';

afterEach(cleanupHarnesses);

const save = (h, args) => h.call('tools/call', { name: 'rapia_system_save', arguments: args });
const status = (h) => h.call('tools/call', { name: 'rapia_setup_status', arguments: {} });
const NEW = { url: 'https://acme.example.invalid', client: '100' };
const HINT = '등록된 시스템이 없습니다. 처음이면 /rapia:onboarding 을 실행하세요.';
const PROTECTED_NOTE = '주소, SID, 클라이언트, 환경, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 기존 시스템에서는 터미널에서만 바꿀 수 있습니다.';

// --- Section 3: the refusals first ---

test('save: a cookieFile given by the tool is never used; the new cookie system gets the default file', async () => {
  const h = await harness(); await h.init();
  const elsewhere = path.join(tempDir('rapia-elsewhere-'), 'picked.txt');
  const r = await save(h, { name: 'ACME Dev', ...NEW, auth: 'cookie', cookieFile: elsewhere });
  assert.equal(r.result.isError, undefined, text(r));
  const s = h.system('ACME Dev');
  assert.equal(s.cookieFile, path.join(h.home, 'cookies', `${s.id}.txt`));
  assert.equal(fs.existsSync(elsewhere), false);
  assert.ok(text(r).includes(PROTECTED_NOTE));
});

test('save: an existing saml system cannot be switched to cookie, and no cookie file is made for it', async () => {
  const h = await harness(); await h.init(); const p = h.addSystem({ name: 'ACME Dev' }, 'pw');
  const r = await save(h, { name: 'ACME Dev', auth: 'cookie', cookieFile: path.join(h.home, 'x.txt') });
  assert.equal(h.system('ACME Dev').auth, 'saml'); assert.equal(h.system('ACME Dev').cookieFile, '');
  assert.ok(text(r).includes(PROTECTED_NOTE));
  assert.equal(fs.existsSync(path.join(h.home, 'cookies', `${p.id}.txt`)), false);
  assert.equal(fs.existsSync(path.join(h.home, 'x.txt')), false);
});

test('save: an existing cookie system cannot be switched to saml; its cookie file stays', async () => {
  const h = await harness(); await h.init();
  const file = path.join(tempDir('rapia-ck-'), 'c.txt');
  h.addSystem({ name: 'ACME Dev', auth: 'cookie', cookieFile: file }, null);
  const r = await save(h, { name: 'ACME Dev', auth: 'saml', user: 'u@example.invalid', cookieFile: '' });
  const s = h.system('ACME Dev');
  assert.equal(s.auth, 'cookie'); assert.equal(s.cookieFile, file);
  assert.ok(text(r).includes(PROTECTED_NOTE));
});

test('save: basic is never taken, also not for a new system', async () => {
  const h = await harness(); await h.init();
  await save(h, { name: 'ACME Dev', ...NEW, user: 'u@example.invalid', auth: 'basic' });
  assert.notEqual(h.system('ACME Dev').auth, 'basic');
  const noUser = await save(h, { name: 'ACME QA', ...NEW, auth: 'basic' });
  assert.equal(noUser.result.isError, true); assert.equal(h.system('ACME QA'), null);
});

test('save: protected values of a new cookie system (readOnly, extraArgs) are not taken; qa and prd are read-only', async () => {
  const h = await harness(); await h.init();
  await save(h, { name: 'ACME Dev', ...NEW, auth: 'cookie', readOnly: true, extraArgs: ['--block-free-sql'] });
  assert.equal(h.system('ACME Dev').readOnly, false); assert.deepEqual(h.system('ACME Dev').extraArgs, []);
  for (const env of ['qa', 'prd']) {
    await save(h, { name: `ACME ${env}`, ...NEW, env, auth: 'cookie', readOnly: false });
    assert.equal(h.system(`ACME ${env}`).readOnly, true, env);
    await save(h, { name: `ACME ${env} saml`, ...NEW, env, user: 'u@example.invalid', readOnly: false });
    assert.equal(h.system(`ACME ${env} saml`).readOnly, true, `${env} saml`);
  }
});

// --- Section 3: what is now allowed ---

test('save: a new cookie system is created with the default empty file inside the data folder and needs no user', async () => {
  const h = await harness(); await h.init();
  const r = await save(h, { name: 'ACME Dev', customer: 'ACME', ...NEW, auth: 'cookie' });
  assert.equal(r.result.isError, undefined, text(r));
  const s = h.system('ACME Dev');
  assert.equal(s.auth, 'cookie'); assert.equal(s.env, 'dev'); assert.equal(s.readOnly, false);
  const file = path.join(h.home, 'cookies', `${s.id}.txt`);
  assert.equal(s.cookieFile, file); assert.equal(fs.readFileSync(file, 'utf8'), '');
  assert.ok(path.resolve(s.cookieFile).startsWith(path.resolve(h.home) + path.sep));
  assert.match(text(r), /ACME Dev 시스템을 등록했습니다/);
  assert.match(text(r), /rapia system cookie "ACME Dev"/); assert.match(text(r), /rapia system login "ACME Dev"/);
  assert.equal(text(r).includes('set-password'), false);
  assert.equal(text(r).includes(PROTECTED_NOTE), false);
  const ev = h.events().find((e) => e.type === 'system_saved');
  assert.equal(ev.created, true);
});

test('save: the tool schema offers auth for new systems only, saml or cookie', async () => {
  const h = await harness(); await h.init();
  const t = (await h.call('tools/list', {})).result.tools.find((x) => x.name === 'rapia_system_save');
  assert.deepEqual(t.inputSchema.properties.auth.enum, ['saml', 'cookie']);
  assert.match(t.inputSchema.properties.auth.description, /새 시스템에만/);
  assert.equal('cookieFile' in t.inputSchema.properties, false);
  assert.match(t.description, /cookie/);
});

// --- Section 2: rapia_setup_status ---

test('setup status: nothing registered, vsp installed, rapia not on PATH, no connection', async () => {
  const h = await harness({}, { platform: 'win32' }); await h.init();
  // O5: the managed vsp file has to be there for 설치됨.
  fs.mkdirSync(path.dirname(managedVspPath()), { recursive: true }); fs.writeFileSync(managedVspPath(), 'made-up vsp');
  const r = await status(h);
  assert.equal(r.result.isError, undefined);
  const lines = text(r).split('\n');
  assert.equal(lines[0], 'vsp: 설치됨 (v2.62.1)');
  assert.match(lines[1], /^rapia 명령: PATH에 없음 \(전체 경로: & ".+rapia\.cmd"\)$/);
  // The registration command is ready to paste: it must not start with the bare word rapia.
  assert.match(lines[2], /^PATH 등록 명령: & ".+rapia\.cmd" setup path$/);
  assert.equal(lines[3], '등록된 시스템: 없음');
  assert.equal(lines[4], '현재 연결: 없음');
  assert.equal(lines.length, 5);
});

test('setup status: vsp not installed', async () => {
  const h = await harness({}, { vsp: { resolveVsp: async () => ({ error: 'vsp가 설치돼 있지 않습니다.' }) } }); await h.init();
  assert.equal(text(await status(h)).split('\n')[0], 'vsp: 설치 안 됨');
});

test('setup status: rapia on PATH', async () => {
  const home = tempDir();
  process.env.RAPIA_HOME = home;
  const env = {};
  for (const k of Object.keys(process.env)) if (k.toLowerCase() === 'path') env[k] = shimDir();
  if (Object.keys(env).length === 0) env.PATH = shimDir();
  const h = await harness({}, { home, env }); await h.init();
  assert.equal(text(await status(h)).split('\n')[1], 'rapia 명령: 터미널에서 바로 쓸 수 있음');
});

test('setup status: one line per system with readiness, never a secret, cookie value or login id', async () => {
  const h = await harness(); await h.init();
  h.addSystem({ name: 'ACME Dev', user: 'someone.secret@example.invalid' }, 'Pw-Setup-1!');
  h.addSystem({ name: 'ACME QA', env: 'qa', user: 'someone.secret@example.invalid' }, null);
  const dir = tempDir('rapia-ck-');
  const withSession = path.join(dir, 'a.txt');
  fs.writeFileSync(withSession, '# Netscape HTTP Cookie File\n#HttpOnly_acme.example.invalid\tFALSE\t/\tTRUE\t0\tSAP_SESSIONID_ABC_100\tCookieValue-Setup-77\n');
  const noSession = path.join(dir, 'b.txt');
  fs.writeFileSync(noSession, '# Netscape HTTP Cookie File\nacme.example.invalid\tFALSE\t/\tTRUE\t0\tsap-usercontext\tOther-Value-88\n');
  h.addSystem({ name: 'ACME PRD', env: 'prd', auth: 'cookie', cookieFile: withSession }, null);
  h.addSystem({ name: 'ACME Test', auth: 'cookie', cookieFile: noSession }, null);
  h.addSystem({ name: 'ACME Gone', auth: 'cookie', cookieFile: path.join(dir, 'missing.txt') }, null);
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'ACME Dev' } });
  const t = text(await status(h));
  const lines = t.split('\n');
  // The test PATH has no command folder, so the registration command line comes first.
  assert.match(lines[2], /^PATH 등록 명령: /);
  assert.equal(lines[3], '등록된 시스템: 5개');
  assert.deepEqual(lines.slice(4, 9), [
    '1. ACME Dev · DEV · saml · 비밀번호 등록됨',
    '2. ACME QA · QA · saml · 비밀번호 없음',
    '3. ACME PRD · PRD · cookie · 쿠키 있음',
    '4. ACME Test · DEV · cookie · 쿠키 없음',
    '5. ACME Gone · DEV · cookie · 쿠키 없음',
  ]);
  assert.equal(lines[9], '현재 연결: ACME Dev');
  for (const s of ['Pw-Setup-1!', 'CookieValue-Setup-77', 'Other-Value-88', 'someone', 'SAP_SESSIONID', 'sap-usercontext', 'a.txt']) {
    assert.equal(t.includes(s), false, s);
  }
  assert.equal(h.rawLog().includes('CookieValue-Setup-77'), false);
});

test('setup status: is listed with a Korean description and no arguments', async () => {
  const h = await harness(); await h.init();
  const t = (await h.call('tools/list', {})).result.tools.find((x) => x.name === 'rapia_setup_status');
  assert.ok(t); assert.match(t.description, /[가-힣]/); assert.deepEqual(t.inputSchema.properties, {});
});

test('setup status: an unreadable systems file is the readable refusal', async () => {
  const h = await harness(); await h.init();
  fs.writeFileSync(path.join(h.home, 'systems.json'), '{broken');
  const r = await status(h);
  assert.equal(r.result.isError, true); assert.equal(text(r), '시스템 목록 파일을 읽지 못했습니다. 터미널에서 rapia doctor로 확인하세요.');
});

// --- Section 4: first-time hint ---

test('hint: rapia_systems and rapia_connect with nothing registered suggest /rapia:onboarding', async () => {
  const h = await harness(); await h.init();
  assert.equal(text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} })), HINT);
  const c = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: '1' } });
  assert.equal(c.result.isError, true); assert.equal(text(c), HINT);
  assert.equal(h.spawnCount, 0);
  h.addSystem({ name: 'ACME Dev' }, 'pw');
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: '9' } })), /찾을 수 없습니다/);
});

test('hint: the initialize answer carries instructions that name /rapia:onboarding', async () => {
  const h = await harness(); const i = await h.init();
  assert.equal(typeof i.result.instructions, 'string');
  assert.ok(i.result.instructions.includes('/rapia:onboarding'));
  assert.match(i.result.instructions, /RAPIA는/);
});

// --- Review 5, O1: a system made through the tool is unconfirmed and connects read-only ---

const READ_ONLY_MSG = '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.';
const UNCONFIRMED_TAIL = ' · 터미널에서 확인하기 전이라 읽기 전용';

test('O1: a dev system made by the tool connects read-only and refuses a write with the read-only message', async () => {
  const { setSecret } = await import('../src/secrets.mjs');
  const logFile = path.join(tempDir('rapia-fakelog-'), 'vsp.log');
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init();
  await save(h, { name: 'ACME Dev', ...NEW, user: 'u@example.invalid' });
  const s = h.system('ACME Dev');
  assert.equal(s.confirmed, false); assert.equal(s.readOnly, false);
  setSecret(s.id, 'pw', { url: s.url, user: s.user });
  const c = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'ACME Dev' } });
  assert.ok(text(c).endsWith(UNCONFIRMED_TAIL), text(c));
  const last = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop());
  assert.ok(last.argv.includes('--read-only'));
  const w = await h.call('tools/call', { name: 'EditSource', arguments: { object_url: '/sap/bc/adt/oo/classes/zcl_x', source: 'x', transport: 'ABCK900001' } });
  assert.equal(w.result.isError, true); assert.equal(text(w), READ_ONLY_MSG);
  const cts = await h.call('tools/call', { name: 'rapia_cts_create', arguments: { description: 'made up', package: 'ZPKG' } });
  assert.equal(cts.result.isError, true);
  assert.match(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })), /확인 전/);
  assert.match(text(await status(h)), /1\. ACME Dev · DEV · saml · 비밀번호 등록됨 · 확인 전/);
});

test('O1: a cookie file written straight into the default location does not make an unconfirmed system writable', async () => {
  const logFile = path.join(tempDir('rapia-fakelog-'), 'vsp.log');
  const h = await harness({ FAKE_VSP_LOG: logFile }); await h.init();
  await save(h, { name: 'ACME Dev', ...NEW, auth: 'cookie' });
  const s = h.system('ACME Dev');
  fs.writeFileSync(s.cookieFile, '# Netscape HTTP Cookie File\nacme.example.invalid\tFALSE\t/\tTRUE\t0\tSAP_SESSIONID_ABC_100\tMade-Up-Value-12345\n');
  const c = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'ACME Dev' } });
  assert.match(text(c), /읽기 전용/); assert.equal(text(c).includes('쓰기 가능'), false);
  const last = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop());
  assert.ok(last.argv.includes('--read-only'));
  const w = await h.call('tools/call', { name: 'WriteSource', arguments: { object_url: '/x', source: 'x', transport: 'ABCK900001' } });
  assert.equal(text(w), READ_ONLY_MSG);
});

test('O1: no MCP tool can set confirmed, on create or on an existing system', async () => {
  const h = await harness(); await h.init();
  await save(h, { name: 'ACME Dev', ...NEW, user: 'u@example.invalid', confirmed: true });
  assert.equal(h.system('ACME Dev').confirmed, false);
  await save(h, { name: 'ACME Dev', confirmed: true, customer: 'ACME' });
  assert.equal(h.system('ACME Dev').confirmed, false); assert.equal(h.system('ACME Dev').customer, 'ACME');
  h.addSystem({ name: 'Old', confirmed: true }, 'pw');
  await save(h, { name: 'Old', confirmed: false });
  assert.equal(h.system('Old').confirmed, true);
  const t = (await h.call('tools/list', {})).result.tools;
  for (const tool of t) assert.equal('confirmed' in (tool.inputSchema.properties || {}), false, tool.name);
});

test('O1: a record without the field behaves as before (confirmed, writable when dev)', async () => {
  const h = await harness(); await h.init();
  h.addSystem({ name: 'Old' }, 'pw');
  const file = path.join(h.home, 'systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete data.systems[0].confirmed;
  fs.writeFileSync(file, JSON.stringify(data));
  const c = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'Old' } });
  assert.match(text(c), /Old 연결됨 · 100 · 쓰기 가능$/);
  assert.equal(text(await status(h)).includes('확인 전'), false);
});

test('O1: the secondary connection of an unconfirmed system is read-only (only read tools)', async () => {
  const { setSecret } = await import('../src/secrets.mjs');
  const h = await harness(); await h.init();
  h.addSystem({ name: 'Main' }, 'pw');
  await save(h, { name: 'ACME Dev', ...NEW, user: 'u@example.invalid' });
  const s = h.system('ACME Dev'); setSecret(s.id, 'pw', { url: s.url, user: s.user });
  await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'Main' } });
  const r = await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'ACME Dev', tool: 'EditSource' } });
  assert.equal(r.result.isError, true);
});

// --- Review 5, O3: lookalike names ---

test('O3: the tool refuses to create a lookalike of an existing name (NFC, case, whitespace); the exact name still updates', async () => {
  const h = await harness(); await h.init();
  h.addSystem({ name: '에이크미 운영', env: 'prd' }, 'pw');
  const nfd = '에이크미 운영'.normalize('NFD');
  for (const name of [nfd, '에이크미  운영', '에이크미\u00a0운영']) {
    const r = await save(h, { name, ...NEW, user: 'u@example.invalid' });
    assert.equal(r.result.isError, true, JSON.stringify(name));
    assert.equal(text(r), '비슷한 이름의 시스템이 이미 있습니다: 에이크미 운영. 다른 이름을 쓰세요.');
  }
  const same = await save(h, { name: '에이크미 운영', customer: 'ACME' });
  assert.equal(same.result.isError, undefined); assert.equal(h.system('에이크미 운영').customer, 'ACME');
});

// --- Review 5, O5: vsp line only when the file exists ---

test('O5: setup status says vsp is installed only when the vsp file exists', async () => {
  const h = await harness({}, { env: { RAPIA_VSP_PATH: path.join(tempDir('rapia-novsp-'), 'vsp.exe') } }); await h.init();
  assert.equal(text(await status(h)).split('\n')[0], 'vsp: 설치 안 됨');
});
