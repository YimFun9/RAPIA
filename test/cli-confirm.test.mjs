// Review 5, O1: a system registered from the conversation is unconfirmed until the user says yes in a real
// terminal. set-password, cookie and login show the environment and the writable state, and on an unconfirmed
// system confirm it only on a typed yes (nothing is stored otherwise).
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli.mjs';
import { upsertSystem, findSystem } from '../src/systems.mjs';
import { cacheToCookieText } from '../src/browser-login.mjs';
import { ttyIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-confirm-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

// Made-up values only.
const HOST = 'acme.example.invalid';
const SESSION_VALUE = 'made-up-session-value-0123456789';
const QUESTION = '이 시스템은 대화에서 등록됐습니다. 주소와 환경이 맞습니까? (yes 입력)';
const row = (name, value) => [HOST, 'FALSE', '/', 'TRUE', '0', name, value].join('\t');
const COPIED = ['# Netscape HTTP Cookie File', row('SAP_SESSIONID_ABC_100', SESSION_VALUE)].join('\n') + '\n';
const CACHE = JSON.stringify({ host: HOST, captured_at: '2020-01-01T00:00:00Z', cookies: { SAP_SESSIONID_ABC_100: SESSION_VALUE } });
const vspDeps = () => ({ vsp: { env: { RAPIA_VSP_PATH: process.execPath }, runVersion: async () => '2.62.1' } });
const clip = (text) => ({ read: async () => text, clear: async () => {} });
const fakeSecrets = () => {
  const stored = new Map();
  return { stored, setSecret: async (id, value) => { stored.set(id, value); } };
};

/** A system made the way rapia_system_save makes it (no allowProtected). */
const fromTool = (fields) => upsertSystem({ url: `https://${HOST}`, client: '100', ...fields }, { allowNewCookie: true }).system;

test('O1: rapia system add creates confirmed systems; a system made like the tool makes it is unconfirmed', async () => {
  const io = ttyIo(['ACME Dev', '', '', `https://${HOST}`, '100', '', '', 'cookie', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(findSystem('ACME Dev').confirmed, true);
  assert.equal(fromTool({ name: 'ACME New', user: 'u@example.invalid' }).confirmed, false);
});

test('O1: set-password on an unconfirmed system shows env and writable state, stores nothing without yes', async () => {
  const s = fromTool({ name: 'ACME Dev', user: 'u@example.invalid' });
  const f = fakeSecrets();
  const no = ttyIo(['no', 'Pw-Made-Up-1', 'Pw-Made-Up-1']);
  assert.equal(await runCli(['system', 'set-password', 'ACME Dev'], no, { setSecret: f.setSecret }), 1);
  const t = no.text();
  for (const line of ['시스템: ACME Dev', `주소: https://${HOST}`, '환경: DEV', '쓰기 가능', QUESTION, '취소했습니다.']) assert.ok(t.includes(line), line);
  assert.equal(f.stored.size, 0); assert.equal(findSystem('ACME Dev').confirmed, false);
  const yes = ttyIo(['yes', 'Pw-Made-Up-1', 'Pw-Made-Up-1']);
  assert.equal(await runCli(['system', 'set-password', 'ACME Dev'], yes, { setSecret: f.setSecret }), 0);
  assert.equal(f.stored.get(s.id), 'Pw-Made-Up-1'); assert.equal(findSystem('ACME Dev').confirmed, true);
});

test('O1: set-password that fails to store leaves the system unconfirmed', async () => {
  fromTool({ name: 'ACME Dev', user: 'u@example.invalid' });
  const io = ttyIo(['yes', 'Pw-Made-Up-1', 'Pw-Made-Up-1']);
  const failing = async () => { throw new Error('made-up failure'); };
  assert.equal(await runCli(['system', 'set-password', 'ACME Dev'], io, { setSecret: failing }), 1);
  assert.equal(findSystem('ACME Dev').confirmed, false);
});

test('O1: cookie on an unconfirmed system stores nothing without yes, confirms with yes', async () => {
  const s = fromTool({ name: 'ACME QA', env: 'qa', auth: 'cookie' });
  const no = ttyIo(['nope']);
  assert.equal(await runCli(['system', 'cookie', 'ACME QA'], no, { clipboard: clip(COPIED) }), 1);
  for (const line of ['환경: QA', '읽기 전용', QUESTION, '취소했습니다.']) assert.ok(no.text().includes(line), line);
  assert.equal(fs.existsSync(s.cookieFile), false); assert.equal(findSystem('ACME QA').confirmed, false);
  const yes = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'cookie', 'ACME QA'], yes, { clipboard: clip(COPIED) }), 0);
  assert.ok(fs.readFileSync(s.cookieFile, 'utf8').includes('SAP_SESSIONID_ABC_100'));
  assert.equal(findSystem('ACME QA').confirmed, true);
});

test('O1: login on an unconfirmed system with a registered SID runs nothing without yes, confirms with yes', async () => {
  // With a registered SID the question comes first (without one it comes after the login, see N5 below).
  const s = fromTool({ name: 'ACME Dev', auth: 'cookie', sid: 'ABC' });
  const never = { ...vspDeps(), browserLogin: async () => { throw new Error('must not run'); } };
  const no = ttyIo(['']);
  assert.equal(await runCli(['system', 'login', 'ACME Dev'], no, never), 1);
  for (const line of ['환경: DEV', '쓰기 가능', QUESTION, '취소했습니다.']) assert.ok(no.text().includes(line), line);
  assert.equal(findSystem('ACME Dev').confirmed, false);
  const deps = { ...vspDeps(), browserLogin: async (system) => ({ ok: true, text: cacheToCookieText(CACHE, system), leftovers: [] }) };
  const yes = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'login', 'ACME Dev'], yes, deps), 0);
  assert.ok(fs.readFileSync(s.cookieFile, 'utf8').includes('SAP_SESSIONID_ABC_100'));
  assert.equal(findSystem('ACME Dev').confirmed, true);
});

test('O1: a confirmed system (or one without the field) is not asked; cookie and login now show env and writable state', async () => {
  const file = path.join(tmp, 'c.txt');
  upsertSystem({ name: 'Old', url: `https://${HOST}`, client: '100', auth: 'cookie', cookieFile: file, readOnly: false }, { allowProtected: true });
  // An installation from before the field: the record has no confirmed key.
  const sys = path.join(process.env.RAPIA_HOME, 'systems.json');
  const data = JSON.parse(fs.readFileSync(sys, 'utf8'));
  delete data.systems[0].confirmed;
  fs.writeFileSync(sys, JSON.stringify(data));
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'Old'], io, { clipboard: clip(COPIED) }), 0);
  assert.equal(io.text().includes(QUESTION), false);
  for (const line of ['환경: DEV', '쓰기 가능']) assert.ok(io.text().includes(line), line);
});

test('O1: system list shows 확인 전 in the status column for an unconfirmed system', async () => {
  fromTool({ name: 'ACME Dev', user: 'u@example.invalid' });
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'list'], io), 0);
  assert.match(io.text(), /ACME Dev.*확인 전/);
});

test('O1: system edit on an unconfirmed system asks the question and confirms on yes', async () => {
  fromTool({ name: 'ACME Dev', user: 'u@example.invalid' });
  const no = ttyIo(['no', '']);
  await runCli(['system', 'edit', 'ACME Dev'], no);
  assert.ok(no.text().includes(QUESTION)); assert.equal(findSystem('ACME Dev').confirmed, false);
  const yes = ttyIo(['yes', '']);
  await runCli(['system', 'edit', 'ACME Dev'], yes);
  assert.equal(findSystem('ACME Dev').confirmed, true);
});

test('O2: cookie stores the SID from the session cookie when none is registered, never changes a registered one', async () => {
  const s = fromTool({ name: 'ACME Dev', auth: 'cookie' });
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'cookie', 'ACME Dev'], io, { clipboard: clip(COPIED) }), 0);
  assert.equal(findSystem('ACME Dev').sid, 'ABC');
  assert.ok(io.text().includes('시스템 ID를 쿠키에서 확인해 저장했습니다: ABC'));
  assert.equal(findSystem('ACME Dev').id, s.id);
  upsertSystem({ name: 'Pinned', url: `https://${HOST}`, client: '100', sid: 'XYZ', auth: 'cookie', cookieFile: path.join(tmp, 'p.txt') }, { allowProtected: true });
  const pinned = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'Pinned'], pinned, { clipboard: clip(COPIED) }), 1);
  assert.equal(findSystem('Pinned').sid, 'XYZ');
});

test('O2: login stores the SID from the session cookie when none is registered', async () => {
  fromTool({ name: 'ACME Dev', auth: 'cookie' });
  const deps = { ...vspDeps(), browserLogin: async (system) => ({ ok: true, text: cacheToCookieText(CACHE, system), leftovers: [] }) };
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'login', 'ACME Dev'], io, deps), 0);
  assert.equal(findSystem('ACME Dev').sid, 'ABC');
});

test('O1: Ctrl+C or end of input at the confirmation question cancels and stores nothing', async () => {
  const { EventEmitter } = await import('node:events');
  const { Writable } = await import('node:stream');
  fromTool({ name: 'ACME Dev', user: 'u@example.invalid' });
  const f = fakeSecrets();
  const input = new EventEmitter();
  input.isTTY = true; input.setRawMode = () => {}; input.pause = () => {};
  input.resume = () => setImmediate(() => input.emit('data', '\u0003'));
  let out = '';
  const output = new Writable({ write(c, _e, cb) { out += c; cb(); } });
  assert.equal(await runCli(['system', 'set-password', 'ACME Dev'], { input, output, isTTY: true }, { setSecret: f.setSecret }), 130);
  assert.ok(out.includes('취소했습니다.')); assert.equal(f.stored.size, 0); assert.equal(findSystem('ACME Dev').confirmed, false);
  const ended = ttyIo([]);
  assert.equal(await runCli(['system', 'set-password', 'ACME Dev'], ended, { setSecret: f.setSecret }), 1);
  assert.ok(ended.text().includes('취소했습니다.')); assert.equal(f.stored.size, 0); assert.equal(findSystem('ACME Dev').confirmed, false);
});

// --- Final round (fix round check N4, N5, N6, N8) ---

const IMPORT_NOTE = '가져온 새 시스템은 터미널에서 비밀번호나 쿠키를 등록할 때 주소와 환경을 확인한 뒤 쓰기 가능이 됩니다.';

test('N8: a NEW system from rapia system import is unconfirmed whatever the file says; existing systems keep their state', async () => {
  upsertSystem({ name: 'Kept', url: `https://${HOST}`, client: '100', user: 'u@example.invalid' }, { allowProtected: true });
  fromTool({ name: 'Kept Unconfirmed', user: 'u@example.invalid' });
  const file = path.join(tmp, 'export.json');
  fs.writeFileSync(file, JSON.stringify({ rapiaExport: 1, systems: [
    { name: 'ACME New', env: 'dev', url: `https://${HOST}`, client: '100', auth: 'saml', user: 'u@example.invalid', readOnly: false, confirmed: true },
    { name: 'Kept', customer: 'ACME' },
    { name: 'Kept Unconfirmed', customer: 'ACME' },
  ] }));
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'import', file], io), 0);
  assert.equal(findSystem('ACME New').confirmed, false);
  assert.equal(findSystem('Kept').confirmed, true); assert.equal(findSystem('Kept Unconfirmed').confirmed, false);
  assert.equal(io.text().split(IMPORT_NOTE).length - 1, 1);
  const none = ttyIo([]);
  fs.writeFileSync(file, JSON.stringify({ rapiaExport: 1, systems: [{ name: 'Kept', customer: 'ACME2' }] }));
  assert.equal(await runCli(['system', 'import', file], none), 0);
  assert.equal(none.text().includes(IMPORT_NOTE), false);
});

test('N8: a NEW system from rapia system import-mcp is unconfirmed, and the command says so once', async () => {
  const mcpFile = path.join(tmp, '.mcp.json');
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: {
    a: { command: 'vsp', env: { SAP_URL: 'https://a.example.invalid', SAP_CLIENT: '100', SAP_USER: 'DEV' } },
    b: { command: 'vsp', env: { SAP_URL: 'https://b.example.invalid', SAP_CLIENT: '100', SAP_USER: 'DEV' } },
  } }));
  const io = ttyIo(['y', 'y']);
  assert.equal(await runCli(['system', 'import-mcp', mcpFile], io), 0);
  assert.equal(findSystem('a (a)').confirmed, false); assert.equal(findSystem('b (b)').confirmed, false);
  assert.equal(io.text().split(IMPORT_NOTE).length - 1, 1);
});

test('N6: system add over an existing unconfirmed system says it stays unconfirmed', async () => {
  fromTool({ name: 'ACME Dev', auth: 'cookie' });
  const io = ttyIo(['ACME Dev', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.ok(io.text().includes('이 시스템은 아직 확인 전입니다. 비밀번호나 쿠키를 등록할 때 확인합니다.'));
  assert.equal(findSystem('ACME Dev').confirmed, false);
});

test('N5: the confirmation screen shows the client and the system ID', async () => {
  fromTool({ name: 'ACME Dev', user: 'u@example.invalid', sid: 'XYZ' });
  const io = ttyIo(['no']);
  await runCli(['system', 'set-password', 'ACME Dev'], io);
  const t = io.text();
  assert.ok(t.indexOf(`주소: https://${HOST}`) < t.indexOf('클라이언트: 100'));
  assert.ok(t.indexOf('클라이언트: 100') < t.indexOf('시스템 ID: XYZ') && t.indexOf('시스템 ID: XYZ') < t.indexOf('환경: DEV'));
  fromTool({ name: 'ACME QA', user: 'u@example.invalid' });
  const qa = ttyIo(['no']);
  await runCli(['system', 'edit', 'ACME QA'], qa);
  assert.ok(qa.text().includes('클라이언트: 100')); assert.ok(qa.text().includes('시스템 ID: 없음'));
});

test('N5: cookie on an unconfirmed system without SID asks after reading the cookies and shows the SID they carry', async () => {
  const s = fromTool({ name: 'ACME Dev', auth: 'cookie' });
  const no = ttyIo(['no']);
  assert.equal(await runCli(['system', 'cookie', 'ACME Dev'], no, { clipboard: clip(COPIED) }), 1);
  const t = no.text();
  assert.ok(t.includes('시스템 ID: ABC (쿠키에서 확인)'));
  assert.ok(t.indexOf('시스템 ID: ABC (쿠키에서 확인)') < t.indexOf(QUESTION));
  assert.ok(t.includes('취소했습니다.'));
  assert.equal(fs.existsSync(s.cookieFile), false); assert.equal(findSystem('ACME Dev').sid, ''); assert.equal(findSystem('ACME Dev').confirmed, false);
});

test('N5: login on an unconfirmed system without SID asks after the login and shows the SID from the cookies', async () => {
  const s = fromTool({ name: 'ACME Dev', auth: 'cookie' });
  const deps = { ...vspDeps(), browserLogin: async (system) => ({ ok: true, text: cacheToCookieText(CACHE, system), leftovers: [] }) };
  const no = ttyIo(['no']);
  assert.equal(await runCli(['system', 'login', 'ACME Dev'], no, deps), 1);
  const t = no.text();
  assert.ok(t.indexOf('시스템 ID: ABC (쿠키에서 확인)') >= 0 && t.indexOf('시스템 ID: ABC (쿠키에서 확인)') < t.indexOf(QUESTION));
  assert.equal(fs.existsSync(s.cookieFile), false); assert.equal(findSystem('ACME Dev').sid, '');
  const yes = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'login', 'ACME Dev'], yes, deps), 0);
  assert.equal(findSystem('ACME Dev').sid, 'ABC'); assert.equal(findSystem('ACME Dev').confirmed, true);
});

test('N4: a confirmed value that is not a boolean is refused naming system edit, and edit repairs it with the question', async () => {
  upsertSystem({ name: 'Broken', url: `https://${HOST}`, client: '100', user: 'u@example.invalid' }, { allowProtected: true });
  const sys = path.join(process.env.RAPIA_HOME, 'systems.json');
  const setRaw = (v) => { const d = JSON.parse(fs.readFileSync(sys, 'utf8')); d.systems[0].confirmed = v; fs.writeFileSync(sys, JSON.stringify(d)); };
  setRaw('false');
  const { prepareConnection } = await import('../src/connection.mjs');
  await assert.rejects(prepareConnection({ system: findSystem('Broken'), resolveVsp: async () => ({ path: 'x', version: '2.62.1' }) }), /rapia system edit "Broken"/);
  const yes = ttyIo(['yes', '']);
  await runCli(['system', 'edit', 'Broken'], yes);
  assert.ok(yes.text().includes(QUESTION)); assert.equal(findSystem('Broken').confirmed, true);
  setRaw(0);
  const no = ttyIo(['no', '']);
  await runCli(['system', 'edit', 'Broken'], no);
  assert.equal(findSystem('Broken').confirmed, false);
});
