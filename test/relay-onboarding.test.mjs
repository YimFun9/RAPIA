// Onboarding: rapia_system_save may create a NEW cookie system (and nothing more), rapia_setup_status, and the
// first-time hint of rapia_systems, rapia_connect and the initialize answer.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';
import { shimDir } from '../src/shim.mjs';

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
  const r = await status(h);
  assert.equal(r.result.isError, undefined);
  const lines = text(r).split('\n');
  assert.equal(lines[0], 'vsp: 설치됨 (v2.62.1)');
  assert.match(lines[1], /^rapia 명령: PATH에 없음 \(전체 경로: & ".+rapia\.cmd"\)$/);
  assert.equal(lines[2], '등록된 시스템: 없음');
  assert.equal(lines[3], '현재 연결: 없음');
  assert.equal(lines.length, 4);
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
  assert.equal(lines[2], '등록된 시스템: 5개');
  assert.deepEqual(lines.slice(3, 8), [
    '1. ACME Dev · DEV · saml · 비밀번호 등록됨',
    '2. ACME QA · QA · saml · 비밀번호 없음',
    '3. ACME PRD · PRD · cookie · 쿠키 있음',
    '4. ACME Test · DEV · cookie · 쿠키 없음',
    '5. ACME Gone · DEV · cookie · 쿠키 없음',
  ]);
  assert.equal(lines[8], '현재 연결: ACME Dev');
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
