// rapia system cookie: store cookies copied from a logged-in browser for a cookie-auth system.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli.mjs';
import { dataPath } from '../src/paths.mjs';
import { upsertSystem, findSystem } from '../src/systems.mjs';
import {
  parseCookieText, domainMatches, isSessionCookie, sessionIdentity, selectCookies, readClipboardWindows, clearClipboardWindows,
} from '../src/cookie-paste.mjs';
import { fakeIo, ttyIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-cookie-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

// Made-up values: none of these is a real session.
const HOST = 'my000000.example.invalid';
const SESSION_VALUE = 'made-up-session-value-0123456789';
const row = (domain, name, value, sub = 'FALSE') => [domain, sub, '/', 'TRUE', '0', name, value].join('\t');
const copied = (...rows) => ['# Netscape HTTP Cookie File', '# comment', '', ...rows].join('\r\n') + '\r\n';
const GOOD = copied(
  row('.example.invalid', 'dtCookie', 'made-up-tracker-value-1234', 'TRUE'),
  row(HOST, 'sap-usercontext', 'sap-client=080'),
  row(HOST, 'SAP_SESSIONID_ABC_080', SESSION_VALUE),
  row('other.example.net', 'unrelated', 'made-up-unrelated-value'),
);

function addCookieSystem(extra = {}) {
  const cookieFile = path.join(tmp, 'cookies', 'c.txt');
  return upsertSystem({
    name: 'c', env: 'dev', url: `https://${HOST}`, client: '080', sid: 'ABC', auth: 'cookie', cookieFile, readOnly: false, ...extra,
  }, { allowProtected: true }).system;
}
function clip(text) {
  const c = { reads: 0, clears: 0, read: async () => { c.reads++; return text; }, clear: async () => { c.clears++; } };
  return c;
}
const allLogs = () => {
  try { return fs.readdirSync(dataPath('logs')).map((f) => fs.readFileSync(dataPath('logs', f), 'utf8')).join('\n'); } catch { return ''; }
};

test('parseCookieText reads seven-field lines, keeps #HttpOnly_ cookies and skips comments and broken lines', () => {
  const list = parseCookieText(['# c', '', row('.a.test', 'n1', 'v1'), `#HttpOnly_${row('b.test', 'n2', 'v2')}`, 'not a cookie', 'a\tb\tc'].join('\n'));
  assert.deepEqual(list.map(({ domain, name, value }) => ({ domain, name, value })), [
    { domain: '.a.test', name: 'n1', value: 'v1' }, { domain: 'b.test', name: 'n2', value: 'v2' },
  ]);
  assert.ok(list[1].line.startsWith('#HttpOnly_b.test'));
  assert.deepEqual(parseCookieText(undefined), []);
});

test('domainMatches, isSessionCookie and sessionIdentity', () => {
  assert.equal(domainMatches('.example.invalid', HOST), true);
  assert.equal(domainMatches(HOST, HOST), true);
  assert.equal(domainMatches('xample.invalid', HOST), false);
  assert.equal(domainMatches('other.example.net', HOST), false);
  assert.equal(domainMatches('', HOST), false);
  for (const n of ['SAP_SESSIONID_ABC_080', 'MYSAPSSO2', 'JSESSIONID']) assert.equal(isSessionCookie(n), true, n);
  assert.equal(isSessionCookie('sap-usercontext'), false);
  assert.deepEqual(sessionIdentity('SAP_SESSIONID_abc_080'), { sid: 'ABC', client: '080' });
  assert.equal(sessionIdentity('MYSAPSSO2'), null);
});

test('selectCookies keeps only the cookies of the system and refuses what cannot be a login for it', () => {
  const s = { url: `https://${HOST}`, sid: 'ABC', client: '080' };
  const ok = selectCookies(GOOD, s);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.cookies.map((c) => c.name), ['dtCookie', 'sap-usercontext', 'SAP_SESSIONID_ABC_080']);
  assert.deepEqual(ok.sessionNames, ['SAP_SESSIONID_ABC_080']);
  assert.ok(ok.text.startsWith('# Netscape HTTP Cookie File\n') && ok.text.endsWith('\n'));
  assert.equal(ok.text.includes('unrelated'), false); assert.equal(ok.text.includes('\r'), false);
  assert.deepEqual(selectCookies('hello', s), { ok: false, reason: 'none' });
  assert.deepEqual(selectCookies(copied(row('other.example.net', 'x', 'y')), s), { ok: false, reason: 'other_site', domains: ['other.example.net'] });
  assert.deepEqual(selectCookies(copied(row(HOST, 'sap-usercontext', 'x')), s), { ok: false, reason: 'no_session' });
  assert.deepEqual(selectCookies(GOOD, { ...s, sid: 'XYZ' }), { ok: false, reason: 'other_system', found: { sid: 'ABC', client: '080' } });
  assert.deepEqual(selectCookies(GOOD, { ...s, client: '100' }), { ok: false, reason: 'other_system', found: { sid: 'ABC', client: '080' } });
  assert.equal(selectCookies(GOOD, { ...s, sid: '' }).ok, true); // no registered SID: the client still has to match
});

test('system cookie stores the clipboard cookies of this system, empties the clipboard and never shows a value', async () => {
  const s = addCookieSystem();
  const c = clip(GOOD);
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'c'], io, { clipboard: c }), 0);
  const stored = fs.readFileSync(s.cookieFile, 'utf8');
  assert.ok(stored.includes(`SAP_SESSIONID_ABC_080\t${SESSION_VALUE}`));
  assert.equal(stored.includes('unrelated'), false);
  assert.deepEqual([c.reads, c.clears], [1, 1]);
  const t = io.text();
  assert.ok(t.includes('쿠키 3개를 저장했습니다(세션: SAP_SESSIONID_ABC_080).'));
  assert.ok(t.includes('클립보드를 비웠습니다.') && t.includes('이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.'));
  assert.equal(t.includes(SESSION_VALUE), false);
  assert.equal(allLogs().includes(SESSION_VALUE), false);
  assert.ok(allLogs().includes('"changed":["cookie"]'));
});

test('system cookie refuses and stores nothing: other site, no session cookie, other system, empty clipboard', async () => {
  const s = addCookieSystem();
  fs.mkdirSync(path.dirname(s.cookieFile), { recursive: true }); fs.writeFileSync(s.cookieFile, 'old\n');
  const cases = [
    [copied(row('other.example.net', 'SAP_SESSIONID_ABC_080', 'made-up-value-abcdefgh')), `이 시스템(${HOST})의 것이 아닙니다(복사된 사이트: other.example.net)`],
    [copied(row(HOST, 'sap-usercontext', 'x')), '로그인 세션 쿠키(SAP_SESSIONID_...)가 없습니다.'],
    [copied(row(HOST, 'SAP_SESSIONID_XYZ_080', 'made-up-value-abcdefgh')), '쿠키가 다른 시스템의 것입니다(쿠키: XYZ/080, 등록: ABC/080).'],
    ['', '클립보드에 쿠키가 없습니다.'],
  ];
  for (const [text, message] of cases) {
    const c = clip(text);
    const io = ttyIo([]);
    assert.equal(await runCli(['system', 'cookie', 'c'], io, { clipboard: c }), 1, message);
    assert.ok(io.text().includes(message), io.text());
    assert.ok(io.text().includes('저장하지 않았습니다.'));
    assert.equal(c.clears, 0);
    assert.equal(fs.readFileSync(s.cookieFile, 'utf8'), 'old\n');
  }
});

test('system cookie reads an exported file when one is given and leaves the clipboard alone', async () => {
  const s = addCookieSystem();
  const exported = path.join(tmp, 'exported.txt'); fs.writeFileSync(exported, GOOD);
  const c = clip('never read');
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'c', exported], io, { clipboard: c }), 0);
  assert.deepEqual([c.reads, c.clears], [0, 0]);
  assert.ok(fs.readFileSync(s.cookieFile, 'utf8').includes('SAP_SESSIONID_ABC_080'));
  assert.equal(io.text().includes('클립보드'), false);
  assert.ok(fs.existsSync(exported)); // the user's file is not removed
  const io2 = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'c', path.join(tmp, 'missing.txt')], io2, { clipboard: c }), 1);
  assert.ok(io2.text().includes('파일을 읽지 못했습니다'));
});

test('system cookie: only cookie systems, only a real terminal, clipboard failures and missing clipboard are told', async () => {
  upsertSystem({ name: 'p', env: 'dev', url: `https://${HOST}`, client: '080', auth: 'saml', user: 'u', readOnly: false }, { allowProtected: true });
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'p'], io, { clipboard: clip(GOOD) }), 1);
  assert.ok(io.text().includes('쿠키 방식이 아닙니다(인증 방식: saml)'));
  addCookieSystem();
  const agent = fakeIo([]);
  assert.equal(await runCli(['system', 'cookie', 'c'], agent, { clipboard: clip(GOOD) }), 1);
  assert.ok(agent.text().includes('이 명령은 사용자가 터미널에서 직접 실행해야 합니다.'));
  const io3 = ttyIo([]);
  assert.equal(await runCli(['system', 'cookie', 'c'], io3, { clipboard: null }), 1);
  assert.ok(io3.text().includes('이 환경에서는 클립보드를 읽을 수 없습니다.'));
  const io4 = ttyIo([]);
  const failing = { read: async () => { throw new Error('클립보드를 읽지 못했습니다.'); }, clear: async () => {} };
  assert.equal(await runCli(['system', 'cookie', 'c'], io4, { clipboard: failing }), 1);
  assert.ok(io4.text().includes('클립보드를 읽지 못했습니다.'));
  const io5 = ttyIo([]);
  const noClear = { read: async () => GOOD, clear: async () => { throw new Error('x'); } };
  assert.equal(await runCli(['system', 'cookie', 'c'], io5, { clipboard: noClear }), 0);
  assert.ok(io5.text().includes('클립보드를 비우지 못했습니다.'));
  assert.ok(fs.readFileSync(findSystem('c').cookieFile, 'utf8').includes('SAP_SESSIONID_ABC_080'));
});

test('clipboard scripts: the read decodes base64 text, anything else is a failure; the clear needs OK', async () => {
  const b64 = Buffer.from('한글 text\n', 'utf8').toString('base64');
  assert.equal(await readClipboardWindows(async () => `OK:${b64}`), '한글 text\n');
  assert.equal(await readClipboardWindows(async () => 'OK:'), '');
  await assert.rejects(readClipboardWindows(async () => 'nope'), /클립보드를 읽지 못했습니다/);
  let script = '';
  await clearClipboardWindows(async (s) => { script = s; return 'OK'; });
  assert.ok(script.includes('[System.Windows.Forms.Clipboard]::Clear()'));
  await assert.rejects(clearClipboardWindows(async () => ''), /클립보드를 비우지 못했습니다/);
});
