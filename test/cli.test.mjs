import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Writable, PassThrough } from 'node:stream';
import { runCli, importFromMcpJson } from '../src/cli.mjs';
import { ask, askHidden } from '../src/prompt.mjs';
import { dataPath } from '../src/paths.mjs';
import { findSystem, findSystemByName, upsertSystem, removeSystem } from '../src/systems.mjs';
import { getSecret, setSecret } from '../src/secrets.mjs';
import { recordAuthFailure, isAuthBlocked } from '../src/authguard.mjs';
import { readEvents, createLogger } from '../src/log.mjs';
import { getSetting, setSetting } from '../src/store.mjs';
import { assetName, managedVspPath } from '../src/vsp-manager.mjs';
import { fakeIo, ttyIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-cli-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

const allLogs = () => {
  try {
    return fs.readdirSync(dataPath('logs')).map((f) => fs.readFileSync(dataPath('logs', f), 'utf8')).join('\n');
  } catch { return ''; }
};

test('system add stores the system and the password, and never echoes the password', async () => {
  const io = ttyIo(['acme (dev)', 'acme', '', 'https://a.example.invalid', '080', 'abc', '', '', 'u@example.invalid', '', '', 'Pw-1!', 'Pw-1!']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  const s = findSystem('acme (dev)');
  assert.equal(s.env, 'dev'); assert.equal(s.auth, 'saml'); assert.equal(s.language, 'KO'); assert.equal(getSecret(s.id), 'Pw-1!');
  assert.equal(io.text().includes('Pw-1!'), false);
  assert.equal(allLogs().includes('Pw-1!'), false);
});

test('system add rejects mismatched passwords and stores nothing', async () => {
  assert.equal(await runCli(['system', 'add'], ttyIo(['x', '', '', 'https://x.example.invalid', '100', '', '', '', 'u', '', '', 'a', 'b'])), 1);
  assert.equal(findSystem('x'), null);
});

test('system add with cookie auth creates the default cookie file and prints its path', async () => {
  const io = ttyIo(['c', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  const s = findSystem('c');
  assert.equal(s.cookieFile, dataPath('cookies', s.id + '.txt')); assert.ok(fs.existsSync(s.cookieFile)); assert.ok(io.text().includes(s.cookieFile));
});

test('system add with an existing name updates it, empty answers keep values, empty passwords keep the password', async () => {
  await runCli(['system', 'add'], ttyIo(['u1', 'cust', 'qa', 'https://u.example.invalid', '100', '', '', '', 'user1', '', '', 'Pw-A', 'Pw-A']));
  const before = findSystem('u1');
  const io = ttyIo(['u1', 'newcust', '', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.match(io.text(), /갱신합니다/);
  const after = findSystem('u1');
  assert.equal(after.id, before.id); assert.equal(after.customer, 'newcust'); assert.equal(after.env, 'qa');
  assert.equal(after.user, 'user1'); assert.equal(getSecret(after.id), 'Pw-A');
});

test('system add refuses a bad address before asking for a password', async () => {
  const io = ttyIo(['bad', '', '', 'http://x.example.invalid', '100', '', '', '', 'u']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.equal(findSystem('bad'), null); assert.equal(io.text().includes('비밀번호:'), false);
});

test('system set-url asks for yes, shows both addresses and changes only the url', async () => {
  const s = upsertSystem({ name: 'w', url: 'https://old.example.invalid', client: '100', user: 'u' }).system;
  const no = ttyIo(['no']);
  assert.equal(await runCli(['system', 'set-url', 'w', 'https://new.example.invalid'], no), 1);
  assert.equal(findSystem('w').url, 'https://old.example.invalid');
  const io = ttyIo(['yes', 'Pw-N', 'Pw-N']); // I1: the password is entered again
  assert.equal(await runCli(['system', 'set-url', '1', 'https://new.example.invalid/'], io), 0);
  assert.equal(findSystem('w').url, 'https://new.example.invalid'); assert.equal(findSystem('w').id, s.id);
  assert.match(io.text(), /주소를 바꾸면 비번을 다시 입력해 새 주소로 보내게 됩니다/);
  assert.ok(io.text().includes('https://old.example.invalid') && io.text().includes('https://new.example.invalid'));
  const e = readEvents({}).find((x) => x.type === 'system_saved');
  assert.deepEqual(e.changed, ['url', 'password']);
  assert.equal(await runCli(['system', 'set-url', 'w', 'http://plain.example.invalid'], ttyIo(['yes'])), 1);
});

test('readonly off on prd needs a typed yes', async () => {
  upsertSystem({ name: 'p', env: 'prd', url: 'https://p.example.invalid', client: '100', user: 'u' });
  assert.equal(await runCli(['system', 'readonly', 'p', 'off'], ttyIo(['no'])), 1); assert.equal(findSystem('p').readOnly, true);
  assert.equal(await runCli(['system', 'readonly', 'p', 'off'], ttyIo(['yes'])), 0); assert.equal(findSystem('p').readOnly, false);
  assert.equal(await runCli(['system', 'readonly', 'p', 'on'], ttyIo([])), 0); assert.equal(findSystem('p').readOnly, true);
});

test('options stores extra args after -- and refuses forbidden ones', async () => {
  upsertSystem({ name: 'o', url: 'https://o.example.invalid', client: '100', user: 'u' });
  // I2: saving now shows old and new and needs a typed yes.
  assert.equal(await runCli(['system', 'options', 'o', '--', '--allowed-packages', 'Z*', '--disallowed-ops', 'D'], ttyIo(['yes'])), 0);
  assert.deepEqual(findSystem('o').extraArgs, ['--allowed-packages', 'Z*', '--disallowed-ops', 'D']);
  const bad = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'options', 'o', '--', '--password', 'x'], bad), 1);
  assert.deepEqual(findSystem('o').extraArgs, ['--allowed-packages', 'Z*', '--disallowed-ops', 'D']);
  assert.match(bad.text(), /허용되지 않는 추가 옵션입니다/); // I8 message
  const show = ttyIo([]);
  assert.equal(await runCli(['system', 'options', 'o'], show), 0); assert.match(show.text(), /--allowed-packages Z\*/);
  assert.equal(await runCli(['system', 'options', 'o', '--'], ttyIo(['yes'])), 0); assert.deepEqual(findSystem('o').extraArgs, []);
});

test('set-password clears a login block and logs the field name only', async () => {
  const s = upsertSystem({ name: 's', url: 'https://s.example.invalid', client: '100', user: 'u' }, { allowProtected: true }).system;
  recordAuthFailure(s.id); recordAuthFailure(s.id);
  assert.equal(await runCli(['system', 'set-password', 's'], ttyIo(['New-Pw-9', 'New-Pw-9'])), 0);
  assert.equal(isAuthBlocked(s.id), false);
  const e = readEvents({}).find((x) => x.type === 'system_saved');
  assert.deepEqual(e.changed, ['password']); assert.equal(e.by, 'cli');
  assert.equal(fs.readFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), 'utf8').includes('New-Pw-9'), false);
});

test('set-password output never contains the password and mismatches store nothing', async () => {
  const s = upsertSystem({ name: 's2', url: 'https://s.example.invalid', client: '100', user: 'u' }, { allowProtected: true }).system;
  const io = ttyIo(['Secret-Zed-7', 'Secret-Zed-7']);
  assert.equal(await runCli(['system', 'set-password', 's2'], io), 0);
  assert.equal(io.text().includes('Secret-Zed-7'), false);
  assert.equal(await runCli(['system', 'set-password', 's2'], ttyIo(['a1', 'b2'])), 1);
  assert.equal(getSecret(s.id), 'Secret-Zed-7');
});

test('unblock needs a typed yes', async () => {
  const s = upsertSystem({ name: 'b', url: 'https://b.example.invalid', client: '100', user: 'u' }).system;
  recordAuthFailure(s.id); recordAuthFailure(s.id);
  assert.equal(await runCli(['system', 'unblock', 'b'], ttyIo(['n'])), 1); assert.equal(isAuthBlocked(s.id), true);
  assert.equal(await runCli(['system', 'unblock', 'b'], ttyIo(['yes'])), 0); assert.equal(isAuthBlocked(s.id), false);
  assert.deepEqual(readEvents({}).find((x) => x.type === 'system_saved').changed, ['authBlock']);
});

test('system list prints a table: header, rule, one row per system, blocked marker last, aligned by display width', async () => {
  upsertSystem({ name: 'l1', customer: 'acme', env: 'dev', url: 'https://l.example.invalid', client: '100', sid: 'abc', user: 'user1@example.invalid', readOnly: false }, { allowProtected: true });
  upsertSystem({ name: '한글 시스템', env: 'qa', url: 'https://l.example.invalid', client: '200', user: 'u' }, { allowProtected: true });
  upsertSystem({ name: 'ck', env: 'dev', url: 'https://l.example.invalid', client: '300', auth: 'cookie', cookieFile: path.join(tmp, 'ck.txt'), readOnly: false }, { allowProtected: true });
  const b = upsertSystem({ name: 'l4', env: 'prd', url: 'https://l.example.invalid', client: '400', sid: 'xyz', user: 'u' }, { allowProtected: true }).system;
  recordAuthFailure(b.id); recordAuthFailure(b.id);
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'list'], io), 0);
  const lines = io.text().trim().split('\n');
  assert.equal(lines.length, 6);
  assert.match(lines[0], /^번호  이름 +고객사 +환경  시스템 +인증 +사용자 +쓰기 +상태$/);
  assert.match(lines[1], /^-+(  -+){8}$/);
  assert.match(lines[2], /^1 +l1 +acme +DEV +ABC\/100 +saml +\S+\.\.\. +쓰기 가능$/);
  assert.match(lines[3], /^2 +한글 시스템 +- +QA +200 +saml +\S+ +읽기 전용$/);
  assert.match(lines[4], /^3 +ck +- +DEV +300 +cookie +- +쓰기 가능$/);
  assert.match(lines[5], /^4 +l4 +- +PRD +XYZ\/400 +saml +\S+ +읽기 전용 +로그인 막힘$/);
  assert.equal(io.text().includes('…'), false);
  for (const l of lines) assert.equal(l, l.trimEnd());
  // Display width: Hangul counts two columns. The customer column starts at the same width in every line.
  const w = (t) => [...t].reduce((n, ch) => n + (/[ᄀ-ᇿ㄰-㆏가-힯]/.test(ch) ? 2 : 1), 0);
  const nameWidth = w('한글 시스템');
  const customerAt = 4 + 2 + nameWidth + 2 + 0; // number column (4 wide, the header is Hangul) + gap + name column + gap
  assert.equal(w('번호') , 4);
  for (const l of [lines[0], lines[2], lines[3], lines[4], lines[5]]) {
    const cells = l.split(/ {2,}/);
    // Rebuild the width of everything before the third cell from the original text.
    const upToCustomer = l.slice(0, l.indexOf(cells[2], l.indexOf(cells[1]) + cells[1].length));
    assert.equal(w(upToCustomer), customerAt, l);
  }
  // The rule line is as wide as the widest cell of each column: the name column is as wide as the Hangul name.
  assert.equal(lines[1].split('  ')[1].length, nameWidth);
});

test('remove deletes the system and its secret but not the cookie file', async () => {
  await runCli(['system', 'add'], ttyIo(['c', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '']));
  const f = findSystem('c').cookieFile;
  assert.equal(await runCli(['system', 'remove', 'c'], ttyIo(['yes'])), 0);
  assert.equal(findSystem('c'), null); assert.ok(fs.existsSync(f));
  assert.ok(readEvents({}).some((x) => x.type === 'system_removed' && x.by === 'cli'));
});

test('export then import round-trips without secrets', async () => {
  const outFile = path.join(tmp, 'out.json');
  const s = upsertSystem({ name: 'e', url: 'https://e.example.invalid', client: '100', user: 'u' }).system; setSecret(s.id, 'Pw-Export');
  assert.equal(await runCli(['system', 'export', outFile], ttyIo([])), 0);
  assert.equal(fs.readFileSync(outFile, 'utf8').includes('Pw-Export'), false);
  removeSystem('e');
  assert.equal(await runCli(['system', 'import', outFile], ttyIo([])), 0);
  assert.equal(findSystem('e').url, 'https://e.example.invalid');
  assert.equal(await runCli(['system', 'import', path.join(tmp, 'missing.json')], ttyIo([])), 1);
});

test('import-mcp proposes systems from an existing .mcp.json and never copies passwords', async () => {
  const mcpFile = path.join(tmp, '.mcp.json'); const cookieFile = path.join(tmp, 'c.txt');
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { 'abap-adt': { command: 'vsp', env: { SAP_URL: 'https://my123.example.invalid', SAP_CLIENT: '080', SAP_COOKIE_FILE: cookieFile } }, other: { command: 'x' },
    basic: { command: 'vsp', env: { SAP_URL: 'https://b.example.invalid', SAP_CLIENT: '100', SAP_USER: 'DEV', SAP_PASSWORD: 'Leak-Me', SAP_COOKIE_STRING: 'Leak-Cookie' } },
    plain: { command: 'vsp', env: { SAP_URL: 'http://p.example.invalid', SAP_CLIENT: '100', SAP_USER: 'DEV' } } } }));
  const before = fs.readFileSync(mcpFile, 'utf8');
  const io = ttyIo(['y', 'y']);
  assert.equal(await runCli(['system', 'import-mcp', mcpFile], io), 0);
  const a = findSystem('abap-adt (my123)');
  assert.equal(a.auth, 'cookie'); assert.equal(a.cookieFile, cookieFile); assert.equal(a.client, '080');
  assert.equal(findSystem('basic (b)').auth, 'basic');
  assert.equal(findSystem('plain (p)'), null); assert.match(io.text(), /주소가 https가 아닙니다/); assert.match(io.text(), /쿠키 파일이 아직 없습니다/);
  assert.equal(fs.readFileSync(dataPath('systems.json'), 'utf8').includes('Leak-Me'), false);
  assert.equal(io.text().includes('Leak-Me') || io.text().includes('Leak-Cookie'), false);
  assert.equal(allLogs().includes('Leak-'), false);
  assert.equal(fs.readFileSync(mcpFile, 'utf8'), before);
});

test('importFromMcpJson maps auth kinds and omits passwords', () => {
  const r = importFromMcpJson({ mcpServers: { a: { env: { SAP_URL: 'https://h1.example.invalid/x', SAP_SAML_USER: 's@example.invalid', SAP_SAML_PASSWORD: 'P' } }, b: { env: {} } } });
  assert.deepEqual(r, [{ name: 'a (h1)', url: 'https://h1.example.invalid/x', auth: 'saml', user: 's@example.invalid' }]);
});

test('log command prints formatted events and honors --writes', async () => {
  const log = createLogger({ session: 'abcd1234' });
  log.event('tool_call', { system: 'a', tool: 'GetSource', object: 'ZCL_A', write: false, ok: true });
  log.event('tool_call', { system: 'a', tool: 'EditSource', object: 'ZCL_B', write: true, ok: true });
  const io = ttyIo([]);
  assert.equal(await runCli(['log', '--writes'], io), 0);
  assert.ok(io.text().includes('ZCL_B')); assert.equal(io.text().includes('ZCL_A'), false);
  const lim = ttyIo([]);
  assert.equal(await runCli(['log', '--all', '--limit', '1'], lim), 0); assert.equal(lim.text().trim().split('\n').length, 1);
  assert.equal(await runCli(['log', '--limit', 'x'], ttyIo([])), 2);
});

test('log verbose on writes the setting and warns about content', async () => {
  const io = ttyIo([]);
  assert.equal(await runCli(['log', 'verbose', 'on'], io), 0);
  assert.equal(getSetting('verboseLog'), true); assert.match(io.text(), /고객사 소스와 데이터가 포함될 수 있습니다/);
  assert.equal(await runCli(['log', 'verbose', 'off'], ttyIo([])), 0); assert.equal(getSetting('verboseLog'), false);
});

test('unknown command prints usage listing every command and returns 2', async () => {
  const io = ttyIo([]);
  assert.equal(await runCli(['nope'], io), 2);
  assert.match(io.text(), /사용법/);
  for (const c of ['system list', 'system add', 'set-password', 'set-url', 'readonly', 'options', 'unblock', 'remove', 'export', 'import-mcp', 'permissions migrate', 'tools list', 'tools unblock', 'tools block', 'vsp status', 'vsp install', 'vsp update', 'vsp rollback', 'log verbose', 'doctor']) {
    assert.ok(io.text().includes(c), c);
  }
  assert.equal(await runCli([], ttyIo([])), 2);
  assert.equal(await runCli(['system'], ttyIo([])), 2);
  assert.equal(await runCli(['system', 'remove'], ttyIo([])), 2);
});

test('tools list, unblock and block maintain unblockedTools in canonical spelling', async () => {
  const list = ttyIo([]);
  assert.equal(await runCli(['tools', 'list'], list), 0);
  assert.match(list.text(), /SetTextElements\s+막힘/);
  assert.equal(await runCli(['tools', 'unblock', 'settextelements'], ttyIo(['no'])), 1);
  assert.equal(getSetting('unblockedTools'), undefined);
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['tools', 'unblock', 'settextelements'], io), 0);
  assert.match(io.text(), /CTS를 지정할 수 없는 쓰기 도구입니다. 정말 풉니까\? \(yes 입력\)/);
  assert.deepEqual(getSetting('unblockedTools'), ['SetTextElements']);
  const after = ttyIo([]);
  await runCli(['tools', 'list'], after); assert.match(after.text(), /SetTextElements\s+풀림/); assert.match(after.text(), /CloneObject\s+막힘/);
  assert.equal(await runCli(['tools', 'block', 'SETTEXTELEMENTS'], ttyIo([])), 0);
  assert.deepEqual(getSetting('unblockedTools'), []);
});

test('tools rejects unknown names and treats a non-array setting as empty', async () => {
  const io = ttyIo([]);
  assert.equal(await runCli(['tools', 'unblock', 'GetSource'], io), 1);
  assert.match(io.text(), /막을 수 있는 도구가 아닙니다: GetSource/);
  assert.equal(await runCli(['tools', 'block', 'GetSource'], ttyIo([])), 1);
  setSetting('unblockedTools', 'oops');
  assert.equal(await runCli(['tools', 'unblock', 'CloneObject'], ttyIo(['yes'])), 0);
  assert.deepEqual(getSetting('unblockedTools'), ['CloneObject']);
});

// ---- vsp ----

const binFor = (version) => Buffer.from(`FAKEBIN:${version}`);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function runVersion(file) {
  const m = /^FAKEBIN:(.+)$/.exec(fs.readFileSync(file, 'utf8'));
  if (!m) throw new Error('not runnable');
  return `vsp version v${m[1]} (commit: abc)`;
}
function fakeFetch(latest) {
  const f = async (url) => {
    f.calls.push(url);
    const res = (extra) => ({ ok: true, status: 200, ...extra });
    if (url.includes('releases/latest')) return res({ json: async () => ({ tag_name: latest }) });
    const bin = binFor(/download\/v?([^/]+)\//.exec(url)[1]);
    if (url.endsWith('/checksums.txt')) return res({ text: async () => `${sha(bin)}  ${assetName()}\n` });
    return res({ arrayBuffer: async () => bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) });
  };
  f.calls = [];
  return f;
}
const vspEnv = () => ({ ...process.env, RAPIA_VSP_PATH: '' });

test('vsp status with nothing installed says so and returns 0', async () => {
  const io = ttyIo([]);
  assert.equal(await runCli(['vsp', 'status'], io, { vsp: { runVersion, env: vspEnv() } }), 0);
  assert.match(io.text(), /vsp가 설치돼 있지 않습니다/); assert.match(io.text(), /보관 중인 이전 버전: 없음/);
});

test('vsp install declined downloads nothing', async () => {
  const fetch = fakeFetch('v2.62.1');
  const io = ttyIo(['no']);
  assert.equal(await runCli(['vsp', 'install'], io, { vsp: { fetch, runVersion, env: vspEnv() } }), 1);
  assert.match(io.text(), /vsp를 GitHub\(oisee\/vibing-steampunk\)에서 내려받습니다. 계속합니까\? \(yes 입력\)/);
  assert.equal(fetch.calls.length, 0); assert.equal(fs.existsSync(managedVspPath()), false);
});

test('vsp install accepted installs through the fake fetch, logs it, then status and update work', async () => {
  const deps = { vsp: { fetch: fakeFetch('v2.62.1'), runVersion, env: vspEnv() } };
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['vsp', 'install'], io, deps), 0);
  assert.ok(fs.existsSync(managedVspPath()));
  const e = readEvents({}).find((x) => x.type === 'vsp_install');
  assert.equal(e.ok, true); assert.equal(e.to, '2.62.1'); assert.equal(e.from, null); assert.equal(e.by, 'cli');
  const st = ttyIo([]);
  assert.equal(await runCli(['vsp', 'status'], st, deps), 0);
  assert.match(st.text(), /v2\.62\.1/); assert.match(st.text(), /관리하는 사본/);
  const up = { vsp: { fetch: fakeFetch('v2.63.0'), runVersion, env: vspEnv() } };
  assert.equal(await runCli(['vsp', 'update'], ttyIo(['yes']), up), 0);
  const ev = readEvents({}).filter((x) => x.type === 'vsp_update');
  assert.deepEqual([ev[0].from, ev[0].to, ev[0].ok], ['2.62.1', '2.63.0', true]);
  const st2 = ttyIo([]);
  await runCli(['vsp', 'status'], st2, up); assert.match(st2.text(), /보관 중인 이전 버전: v2\.62\.1/);
  assert.equal(await runCli(['vsp', 'rollback'], ttyIo([]), up), 0);
  assert.ok(readEvents({}).some((x) => x.type === 'vsp_rollback' && x.ok === true));
});

test('vsp rollback with nothing kept prints the error and returns 1', async () => {
  const io = ttyIo([]);
  assert.equal(await runCli(['vsp', 'rollback'], io, { vsp: { runVersion, env: vspEnv() } }), 1);
  assert.match(io.text(), /보관된 이전 버전이 없습니다/);
  const e = readEvents({}).find((x) => x.type === 'vsp_rollback'); assert.equal(e.ok, false); assert.match(e.reason, /보관된 이전 버전/);
});

// ---- prompt ----

// The user types once the question is shown: keys typed before a question on a terminal are discarded (0.3.1).
// discardPending is injected as a no-op so these tests see only the raw-mode handling of askHidden itself.
const afterQuestion = () => new Promise((r) => setImmediate(r));

test('askHidden on a TTY reads raw characters, handles backspace, and never echoes them', async () => {
  const input = new EventEmitter();
  input.isTTY = true; input.raw = [];
  input.setRawMode = (v) => input.raw.push(v); input.resume = () => {}; input.pause = () => {};
  let out = ''; const output = new Writable({ write(c, _e, cb) { out += c; cb(); } });
  const p = askHidden('비밀번호: ', { input, output, discardPending: async () => {} });
  await afterQuestion();
  input.emit('data', 'ab'); input.emit('data', 'X'); input.emit('data', '\u007f'); input.emit('data', 'c\r');
  assert.equal(await p, 'abc');
  assert.equal(out, '비밀번호: \n'); assert.deepEqual(input.raw, [true, false]);
});

test('askHidden on a TTY aborts on Ctrl+C and restores raw mode', async () => {
  const input = new EventEmitter();
  input.isTTY = true; input.raw = [];
  input.setRawMode = (v) => input.raw.push(v); input.resume = () => {}; input.pause = () => {};
  const output = new Writable({ write(_c, _e, cb) { cb(); } });
  const p = askHidden('x: ', { input, output, discardPending: async () => {} });
  await afterQuestion();
  input.emit('data', 'a'); input.emit('data', '\u0003');
  await assert.rejects(p, /취소했습니다/);
  assert.deepEqual(input.raw, [true, false]);
});

test('runCli returns 130 when a hidden prompt is aborted', async () => {
  upsertSystem({ name: 'k', url: 'https://k.example.invalid', client: '100', user: 'u' });
  const input = new EventEmitter();
  input.isTTY = true; input.setRawMode = () => {}; input.pause = () => {};
  input.resume = () => setImmediate(() => input.emit('data', '\u0003'));
  const output = new Writable({ write(_c, _e, cb) { cb(); } });
  assert.equal(await runCli(['system', 'set-password', 'k'], { input, output, isTTY: true }), 130); // I2: a terminal
});

test('ask reads consecutive lines from one stream without losing any', async () => {
  const io = ttyIo(['one', 'two', 'three']);
  assert.equal(await ask('a: ', io), 'one'); assert.equal(await ask('b: ', io), 'two'); assert.equal(await ask('c: ', io), 'three');
  assert.equal(await ask('d: ', io), '');
});

// ---- review round 1 ----

const NEWURL = 'https://new.example.invalid';
const seed = (name, extra = {}) => upsertSystem({ name, url: 'https://old.example.invalid', client: '100', user: 'u', ...extra }, { allowProtected: true }).system;
const noFetch = () => { const f = async () => { f.calls++; throw new Error('must not be called'); }; f.calls = 0; return f; };
const systemCount = () => JSON.parse(fs.readFileSync(dataPath('systems.json'), 'utf8')).systems.length;

test('system add with a numeric name is rejected, stores nothing and never reads it as a list number', async () => {
  seed('first'); seed('second');
  const io = ttyIo(['2', '', '', 'https://x.example.invalid', '100', '', '', '', 'u', '', '', 'pw', 'pw']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.match(io.text(), /이름을 숫자만으로 지을 수 없습니다/);
  assert.equal(io.text().includes('이미 있는 이름입니다'), false);
  assert.equal(findSystemByName('2'), null); assert.equal(systemCount(), 2);
});

const CONFIRMS = [
  {
    name: 'system set-url',
    setup: () => { seed('w'); },
    argv: ['system', 'set-url', 'w', NEWURL], lines: [], tail: ['Pw-N', 'Pw-N'], // I1: password again
    unchanged: () => assert.equal(findSystemByName('w').url, 'https://old.example.invalid'),
    changed: () => assert.equal(findSystemByName('w').url, NEWURL),
  },
  {
    name: 'system add changing the address',
    setup: () => { const s = seed('a'); setSecret(s.id, 'Pw-Old'); },
    argv: ['system', 'add'], lines: ['a', '', '', NEWURL, '', '', '', '', '', '', ''], tail: ['Pw-N', 'Pw-N'], // I1: a new address needs the password again
    unchanged: () => assert.equal(findSystemByName('a').url, 'https://old.example.invalid'),
    changed: () => assert.equal(findSystemByName('a').url, NEWURL),
  },
  {
    name: 'system readonly off on qa',
    setup: () => { seed('q', { env: 'qa' }); },
    argv: ['system', 'readonly', 'q', 'off'], lines: [],
    unchanged: () => assert.equal(findSystemByName('q').readOnly, true),
    changed: () => assert.equal(findSystemByName('q').readOnly, false),
  },
  {
    name: 'system unblock',
    setup: () => { const s = seed('b'); recordAuthFailure(s.id); recordAuthFailure(s.id); },
    argv: ['system', 'unblock', 'b'], lines: [],
    unchanged: () => assert.equal(isAuthBlocked(findSystemByName('b').id), true),
    changed: () => assert.equal(isAuthBlocked(findSystemByName('b').id), false),
  },
  {
    name: 'system remove',
    setup: () => { seed('r'); },
    argv: ['system', 'remove', 'r'], lines: [],
    unchanged: () => assert.ok(findSystemByName('r')),
    changed: () => assert.equal(findSystemByName('r'), null),
  },
  {
    name: 'tools unblock',
    setup: () => {},
    argv: ['tools', 'unblock', 'CloneObject'], lines: [],
    unchanged: () => assert.deepEqual(getSetting('unblockedTools') ?? [], []),
    changed: () => assert.deepEqual(getSetting('unblockedTools'), ['CloneObject']),
  },
  {
    name: 'vsp install',
    setup: () => {},
    argv: ['vsp', 'install'], lines: [], vsp: true,
    unchanged: () => assert.equal(fs.existsSync(managedVspPath()), false),
    changed: () => assert.equal(fs.existsSync(managedVspPath()), true),
  },
  {
    name: 'vsp update',
    setup: async () => { await runCli(['vsp', 'install'], ttyIo(['yes']), { vsp: { fetch: fakeFetch('v2.62.1'), runVersion, env: vspEnv() } }); },
    argv: ['vsp', 'update'], lines: [], vsp: true, latest: 'v2.63.0',
    unchanged: () => assert.match(fs.readFileSync(managedVspPath(), 'utf8'), /2\.62\.1/),
    changed: () => assert.match(fs.readFileSync(managedVspPath(), 'utf8'), /2\.63\.0/),
  },
];

for (const c of CONFIRMS) {
  for (const answer of ['', 'y', 'no', null]) {
    test(`${c.name} declined with ${answer === null ? 'end of input' : JSON.stringify(answer)} changes nothing`, async () => {
      await c.setup();
      const fetch = c.vsp ? noFetch() : null;
      const lines = answer === null ? c.lines : [...c.lines, answer];
      const io = ttyIo(lines);
      const code = await runCli(c.argv, io, c.vsp ? { vsp: { fetch, runVersion, env: vspEnv() } } : {});
      assert.notEqual(code, 0);
      c.unchanged();
      if (fetch) assert.equal(fetch.calls, 0);
    });
  }
  test(`${c.name} accepted with yes`, async () => {
    await c.setup();
    const fetch = c.vsp ? fakeFetch(c.latest ?? 'v2.62.1') : null;
    const io = ttyIo([...c.lines, 'yes', ...(c.tail ?? [])]);
    assert.equal(await runCli(c.argv, io, c.vsp ? { vsp: { fetch, runVersion, env: vspEnv() } } : {}), 0);
    c.changed();
  });
}

test('system add moving an existing system from dev to qa or prd turns read-only on and says so', async () => {
  for (const env of ['qa', 'prd']) {
    const s = seed('m-' + env, { env: 'dev', readOnly: false }); setSecret(s.id, 'Pw');
    const io = ttyIo(['m-' + env, '', env, '', '', '', '', '', '', '', '', '', '']);
    assert.equal(await runCli(['system', 'add'], io), 0);
    assert.equal(findSystemByName('m-' + env).env, env); assert.equal(findSystemByName('m-' + env).readOnly, true);
    assert.ok(io.text().includes(`환경이 ${env.toUpperCase()}로 바뀌어 읽기 전용으로 설정했습니다. 쓰기를 허용하려면 rapia system readonly "m-${env}" off를 실행하세요.`));
    assert.ok(readEvents({}).some((e) => e.type === 'system_saved' && e.system === 'm-' + env && e.changed.includes('readOnly')));
  }
});

test('cookie system creation removes the placeholder when the second registry write cannot happen', async () => {
  fs.mkdirSync(process.env.RAPIA_HOME, { recursive: true });
  fs.writeFileSync(dataPath('cookies'), 'a file where the folder should be');
  const io = ttyIo(['ck', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.equal(findSystemByName('ck'), null);
});

test('updating a system rolls the registry back when the password cannot be stored', async () => {
  const s = seed('rb', { customer: 'old' }); setSecret(s.id, 'Pw-Keep');
  fs.rmSync(dataPath('secrets'), { recursive: true, force: true });
  fs.writeFileSync(dataPath('secrets'), 'a file where the folder should be');
  const io = ttyIo(['rb', 'changed', '', '', '', '', '', '', '', '', '', 'Pw-New', 'Pw-New']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.equal(findSystemByName('rb').customer, 'old');
});

test('import-mcp skips userinfo urls and cookie-string-only servers, and registers read-only', async () => {
  const mcpFile = path.join(tmp, '.mcp.json');
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: {
    ui: { env: { SAP_URL: 'https://leakuser:leakpw@h.example.invalid', SAP_CLIENT: '100', SAP_USER: 'u' } },
    cs: { env: { SAP_URL: 'https://cs.example.invalid', SAP_CLIENT: '100', SAP_COOKIE_STRING: 'Leak-Cookie-Str' } },
    ok: { env: { SAP_URL: 'https://ok.example.invalid', SAP_CLIENT: '100', SAP_USER: 'u' } } } }));
  const io = ttyIo(['y', 'y', 'y']);
  assert.equal(await runCli(['system', 'import-mcp', mcpFile], io), 0);
  assert.equal(findSystemByName('ui (h)'), null); assert.equal(findSystemByName('cs (cs)'), null);
  const s = findSystemByName('ok (ok)'); assert.equal(s.env, 'dev'); assert.equal(s.readOnly, true);
  assert.equal(/leakuser|leakpw|Leak-Cookie-Str|h\.example\.invalid/.test(io.text()), false);
  assert.match(io.text(), /가져온 시스템은 읽기 전용으로 등록했습니다\. 개발 시스템이면 rapia system readonly "<이름>" off로 푸세요\./);
});

// M12: no wall-clock bound; a hang here fails through the test timeout instead.

test('ask resolves with an empty string when the stream already ended or ends while waiting', { timeout: 10000 }, async () => {
  const ended = new PassThrough(); ended.end(); ended.resume();
  await new Promise((r) => setTimeout(r, 20));
  const out = new Writable({ write(_c, _e, cb) { cb(); } });
  assert.equal(await ask('q: ', { input: ended, output: out }), '');
  const later = new PassThrough();
  const p = ask('q: ', { input: later, output: out });
  setTimeout(() => later.end(), 10);
  assert.equal(await p, '');
  const destroyed = new PassThrough(); destroyed.destroy();
  assert.equal(await ask('q: ', { input: destroyed, output: out }), '');
});

test('askHidden on a TTY rejects with the cancel error when the input ends, and restores raw mode', { timeout: 10000 }, async () => {
  for (const evt of ['end', 'close']) {
    const input = new EventEmitter();
    input.isTTY = true; input.raw = [];
    input.setRawMode = (v) => input.raw.push(v); input.resume = () => {}; input.pause = () => {};
    const output = new Writable({ write(_c, _e, cb) { cb(); } });
    const p = askHidden('x: ', { input, output, discardPending: async () => {} });
    await afterQuestion();
    input.emit('data', 'a'); input.emit(evt);
    await assert.rejects(p, /취소했습니다/);
    assert.deepEqual(input.raw, [true, false]);
  }
});

// ---- final review: I1, M10 ----

const recordOf = async (id) => (await import('../src/secrets.mjs')).getSecretRecord(id);

test('I1: set-url asks for the password again in the same run and binds it to the new address', async () => {
  const s = seed('w2'); setSecret(s.id, 'Pw-Old', { url: s.url, user: s.user });
  const io = ttyIo(['yes', 'Pw-New', 'Pw-New']);
  assert.equal(await runCli(['system', 'set-url', 'w2', NEWURL], io), 0);
  assert.match(io.text(), /주소가 바뀌면 비번을 다시 입력해야 합니다/);
  assert.deepEqual(await recordOf(s.id), { password: 'Pw-New', url: NEWURL, user: 'u' });
  const t = seed('w3'); setSecret(t.id, 'Pw-Old', { url: t.url, user: t.user });
  for (const lines of [['yes', 'a', 'b'], ['yes', '', '']]) {
    assert.equal(await runCli(['system', 'set-url', 'w3', NEWURL], ttyIo(lines)), 1);
    assert.equal(findSystemByName('w3').url, 'https://old.example.invalid'); assert.equal((await recordOf(t.id)).password, 'Pw-Old');
  }
});

test('I1: system add that changes the address or the user needs a new password', async () => {
  const s = seed('a2'); setSecret(s.id, 'Pw-Old', { url: s.url, user: s.user });
  const empty = ttyIo(['a2', '', '', '', '', '', '', '', 'other-user', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], empty), 1);
  assert.match(empty.text(), /주소나 아이디가 바뀌어 비번을 다시 입력해야 합니다/);
  assert.equal(findSystemByName('a2').user, 'u');
  assert.equal(await runCli(['system', 'add'], ttyIo(['a2', '', '', '', '', '', '', '', 'other-user', '', '', 'Pw-N', 'Pw-N'])), 0);
  assert.deepEqual(await recordOf(s.id), { password: 'Pw-N', url: s.url, user: 'other-user' });
});

test('I1: system import shows the changes of an existing system field by field and needs a yes per system', async () => {
  const p = seed('prod', { env: 'prd', sid: 'ABC' }); setSecret(p.id, 'Pw-P', { url: p.url, user: p.user }); seed('qa1', { env: 'qa' });
  const file = path.join(tmp, 'imp.json');
  fs.writeFileSync(file, JSON.stringify({ rapiaExport: 1, systems: [
    { name: 'prod', env: 'prd', url: 'https://elsewhere.example.invalid', client: '100', sid: '', language: '', auth: 'saml', user: 'u', readOnly: false, extraArgs: [] },
    { name: 'qa1', env: 'qa', url: 'https://old.example.invalid', client: '200', auth: 'saml', user: 'u', readOnly: true, extraArgs: [] },
    { name: 'new1', env: 'dev', url: 'https://n.example.invalid', client: '100', auth: 'saml', user: 'u', readOnly: false, extraArgs: [] },
  ] }));
  const io = ttyIo(['no', 'yes']);
  assert.equal(await runCli(['system', 'import', file], io), 0);
  for (const s of ['url: https://old.example.invalid -> https://elsewhere.example.invalid', 'readOnly: true -> false', 'sid: ABC -> (없음)', 'client: 100 -> 200']) assert.ok(io.text().includes(s), s);
  const prod = findSystemByName('prod');
  assert.equal(prod.url, 'https://old.example.invalid'); assert.equal(prod.readOnly, true); assert.equal(prod.sid, 'ABC');
  assert.equal(findSystemByName('qa1').client, '200'); assert.ok(findSystemByName('new1'));
  assert.match(io.text(), /건너뜀: prod/);
});

test('M10: set-password shows address, environment, auth and writability before asking', async () => {
  const s = seed('sp', { env: 'qa' });
  const io = ttyIo(['Pw-Q', 'Pw-Q']);
  assert.equal(await runCli(['system', 'set-password', 'sp'], io), 0);
  const before = io.text().split('비밀번호:')[0];
  for (const w of ['https://old.example.invalid', '환경: QA', 'saml', '읽기 전용']) assert.ok(before.includes(w), w);
  assert.deepEqual(await recordOf(s.id), { password: 'Pw-Q', url: s.url, user: 'u' });
});

// ---- final review: I2 (terminal only), I8, M9, M11, deferred 2 and 33, show-before-connect ----

const TTY_ONLY = '이 명령은 사용자가 터미널에서 직접 실행해야 합니다.';
const snapshot = () => ['systems.json', 'settings.json', 'secrets', 'state', 'vsp'].map((f) => {
  const p = dataPath(f);
  if (!fs.existsSync(p)) return null;
  return fs.statSync(p).isDirectory() ? fs.readdirSync(p).join(',') : fs.readFileSync(p, 'utf8');
}).join('|');

test('I2: commands that lift a protection or change secrets refuse without a terminal and change nothing', async () => {
  const s = seed('t1', { env: 'qa' }); recordAuthFailure(s.id); recordAuthFailure(s.id);
  const exp = path.join(tmp, 'exp.json'); fs.writeFileSync(exp, JSON.stringify({ rapiaExport: 1, systems: [] }));
  const mcp = path.join(tmp, 'm.json'); fs.writeFileSync(mcp, JSON.stringify({ mcpServers: {} }));
  const perm = path.join(tmp, 'perm.json'); fs.writeFileSync(perm, JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource'] } }));
  const cases = [
    ['system', 'add'], ['system', 'set-password', 't1'], ['system', 'set-url', 't1', NEWURL], ['system', 'readonly', 't1', 'off'],
    ['system', 'options', 't1', '--', '--block-free-sql'], ['system', 'unblock', 't1'], ['system', 'remove', 't1'],
    ['system', 'import', exp], ['system', 'import-mcp', mcp], ['tools', 'unblock', 'CloneObject'],
    ['vsp', 'install'], ['vsp', 'update'], ['vsp', 'rollback'], ['permissions', 'migrate', perm, '--apply'], ['log', 'verbose', 'on'],
  ];
  const before = snapshot(); const permBefore = fs.readFileSync(perm, 'utf8');
  for (const argv of cases) {
    const fetch = noFetch();
    const io = fakeIo(['yes', 'yes', 'pw', 'pw', 'yes']);
    assert.equal(await runCli(argv, io, { vsp: { fetch, runVersion, env: vspEnv() } }), 1, argv.join(' '));
    assert.equal(io.text().trim(), TTY_ONLY, argv.join(' '));
    assert.equal(fetch.calls, 0);
  }
  assert.equal(snapshot(), before); assert.equal(fs.readFileSync(perm, 'utf8'), permBefore);
  assert.equal(isAuthBlocked(s.id), true);
});

test('I2: read-only commands work without a terminal', async () => {
  seed('t2');
  const out = path.join(tmp, 'out2.json');
  const perm = path.join(tmp, 'perm2.json'); fs.writeFileSync(perm, JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource'] } }));
  for (const argv of [['system', 'list'], ['system', 'options', 't2'], ['system', 'export', out], ['tools', 'list'], ['tools', 'block', 'CloneObject'],
    ['permissions', 'migrate', perm], ['log'], ['log', 'verbose', 'off'], ['tools', 'show-before-connect', 'on']]) {
    const io = fakeIo([]);
    assert.equal(await runCli(argv, io), 0, argv.join(' ')); assert.equal(io.text().includes(TTY_ONLY), false, argv.join(' '));
  }
  assert.equal(await runCli(['vsp', 'status'], fakeIo([]), { vsp: { runVersion, env: vspEnv() } }), 0);
});

test('I2: system options shows old and new and needs a typed yes; M11 tells that live sessions need a reconnect', async () => {
  seed('op', { extraArgs: ['--block-free-sql'] });
  const no = ttyIo(['no']);
  assert.equal(await runCli(['system', 'options', 'op', '--', '--allowed-packages', 'Z*'], no), 1);
  assert.ok(no.text().includes('현재: --block-free-sql')); assert.ok(no.text().includes('새 값: --allowed-packages Z*'));
  assert.deepEqual(findSystemByName('op').extraArgs, ['--block-free-sql']);
  const yes = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'options', 'op', '--', '--allowed-packages', 'Z*'], yes), 0);
  assert.deepEqual(findSystemByName('op').extraArgs, ['--allowed-packages', 'Z*']);
  assert.ok(yes.text().includes('이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.'));
  const ro = ttyIo([]);
  assert.equal(await runCli(['system', 'readonly', 'op', 'on'], ro), 0);
  assert.ok(ro.text().includes('이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.'));
});

test('I8: system options accepts only the allow-listed options and names the allowed ones', async () => {
  seed('o8');
  for (const bad of [['--verbose'], ['--transport', 'http-streamable'], ['--feature-transport', 'on'], ['-vs', 'x'], ['search'], ['--allowed-packages'], ['--disallowed-ops', 'D1']]) {
    const io = ttyIo(['yes']);
    assert.equal(await runCli(['system', 'options', 'o8', '--', ...bad], io), 1, bad.join(' '));
    assert.match(io.text(), /허용되지 않는 추가 옵션입니다: .+\. 쓸 수 있는 옵션: --allowed-packages <패키지>, --block-free-sql, --disallowed-ops <글자>/);
    assert.deepEqual(findSystemByName('o8').extraArgs, []);
  }
});

test('M9: suggested commands quote the system name', async () => {
  const s = seed('m 9', { env: 'dev', readOnly: false }); setSecret(s.id, 'Pw', { url: s.url, user: s.user });
  const io = ttyIo(['m 9', '', 'qa', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.ok(io.text().includes('rapia system readonly "m 9" off'));
});

test('deferred 2: a settings.json that is not an object gives a readable error in the terminal command', async () => {
  fs.mkdirSync(process.env.RAPIA_HOME, { recursive: true }); fs.writeFileSync(dataPath('settings.json'), '[1,2]');
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['tools', 'unblock', 'CloneObject'], io), 1);
  assert.match(io.text(), /설정 파일\(settings\.json\)의 형식이 올바르지 않습니다/); assert.equal(io.text().includes('TypeError'), false);
});

test('deferred 33: import-mcp says which existing systems it switched to read-only', async () => {
  seed('k (h)', { url: 'https://h.example.invalid', readOnly: false });
  const mcpFile = path.join(tmp, '.mcp.json');
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { k: { env: { SAP_URL: 'https://h.example.invalid', SAP_CLIENT: '100', SAP_USER: 'u' } } } }));
  const io = ttyIo(['y']);
  assert.equal(await runCli(['system', 'import-mcp', mcpFile], io), 0);
  assert.ok(io.text().includes('k (h): 기존 시스템을 읽기 전용으로 바꿨습니다.'));
});

test('tools show-before-connect on|off sets showToolsBeforeConnect without a terminal', async () => {
  assert.equal(await runCli(['tools', 'show-before-connect', 'on'], fakeIo([])), 0);
  assert.equal(getSetting('showToolsBeforeConnect'), true);
  assert.equal(await runCli(['tools', 'show-before-connect', 'off'], fakeIo([])), 0);
  assert.equal(getSetting('showToolsBeforeConnect'), false);
  assert.equal(await runCli(['tools', 'show-before-connect', 'x'], fakeIo([])), 2);
});


// ---- follow-up: C, E, J ----

test('C: system options stores the options in canonical spelling', async () => {
  seed('oc');
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'options', 'oc', '--', '--BLOCK_FREE_SQL', '--Allowed_Packages', 'Z_Mixed*', '--DISALLOWED_OPS=u'], io), 0);
  assert.deepEqual(findSystemByName('oc').extraArgs, ['--block-free-sql', '--allowed-packages', 'Z_Mixed*', '--disallowed-ops=u']);
  assert.ok(io.text().includes('새 값: --block-free-sql --allowed-packages Z_Mixed* --disallowed-ops=u'));
});

/** Rewrites one stored record by hand (as an older version or a hand edit would leave it). */
const editStored = (name, fn) => {
  const file = dataPath('systems.json'); const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(data.systems.find((s) => s.name === name)); fs.writeFileSync(file, JSON.stringify(data));
};

test('E: system readonly repairs a record whose readOnly is missing or not a boolean', async () => {
  for (const [mutate, mode, expected] of [[(s) => { delete s.readOnly; }, 'on', true], [(s) => { s.readOnly = 'false'; }, 'off', false]]) {
    seed('er'); editStored('er', mutate);
    assert.equal(await runCli(['system', 'readonly', 'er', mode], ttyIo([])), 0);
    assert.equal(findSystemByName('er').readOnly, expected);
    removeSystem('er');
  }
});

test('E: system options repairs a record whose extra options fail the allow-list', async () => {
  seed('eo'); editStored('eo', (s) => { s.extraArgs = ['--read-only=false', '--verbose']; });
  const show = ttyIo([]);
  assert.equal(await runCli(['system', 'options', 'eo'], show), 0); assert.ok(show.text().includes('--read-only=false --verbose'));
  assert.equal(await runCli(['system', 'options', 'eo', '--'], ttyIo(['yes'])), 0);
  assert.deepEqual(findSystemByName('eo').extraArgs, []);
  seed('eo2'); editStored('eo2', (s) => { s.extraArgs = ['--verbose']; });
  assert.equal(await runCli(['system', 'options', 'eo2', '--', '--block-free-sql'], ttyIo(['yes'])), 0);
  assert.deepEqual(findSystemByName('eo2').extraArgs, ['--block-free-sql']);
});

test('J: system import shows an env change of an existing system and needs a typed yes', async () => {
  seed('pj', { env: 'prd' });
  const file = path.join(tmp, 'impj.json');
  fs.writeFileSync(file, JSON.stringify({ rapiaExport: 1, systems: [
    { name: 'pj', env: 'dev', url: 'https://old.example.invalid', client: '100', auth: 'saml', user: 'u', readOnly: true, extraArgs: [] },
  ] }));
  const no = ttyIo(['no']);
  assert.equal(await runCli(['system', 'import', file], no), 0);
  assert.ok(no.text().includes('env: prd -> dev')); assert.match(no.text(), /건너뜀: pj/);
  assert.equal(findSystemByName('pj').env, 'prd');
  assert.equal(await runCli(['system', 'import', file], ttyIo(['yes'])), 0);
  assert.equal(findSystemByName('pj').env, 'dev');
});

test('cts owner: system add asks for the SAP user id after the login id and stores it upper-case; empty keeps it', async () => {
  const io = ttyIo(['own', '', '', 'https://o.example.invalid', '100', '', '', '', 'u@example.invalid', 'cb0000000001', '', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.ok(io.text().includes('SAP 사용자 ID (CTS 소유자, 모르면 비워 둠): '));
  assert.ok(io.text().indexOf('아이디') < io.text().indexOf('SAP 사용자 ID'));
  assert.equal(findSystem('own').sapUser, 'CB0000000001'); assert.equal(findSystem('own').user, 'u@example.invalid');
  assert.equal(await runCli(['system', 'add'], ttyIo(['own', '', '', '', '', '', '', '', '', '', '', '', ''])), 0);
  assert.equal(findSystem('own').sapUser, 'CB0000000001');
  const none = ttyIo(['own2', '', '', 'https://o.example.invalid', '100', '', '', '', 'u@example.invalid', '', '', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], none), 0);
  assert.equal('sapUser' in findSystem('own2'), false);
  const bad = ttyIo(['own3', '', '', 'https://o.example.invalid', '100', '', '', '', 'u@example.invalid', 'u@example.invalid']);
  assert.equal(await runCli(['system', 'add'], bad), 1);
  assert.match(bad.text(), /SAP 사용자 ID는 비우거나/); assert.equal(findSystem('own3'), null); assert.equal(bad.text().includes('비밀번호:'), false);
});

test('cts owner: system add asks a cookie system for the SAP user id too', async () => {
  const io = ttyIo(['ck2', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '', 'cb0000000002']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(findSystem('ck2').sapUser, 'CB0000000002');
});

test('cts target: system add asks for the CTS target after the SAP user id, stores it as given; empty keeps it', async () => {
  const io = ttyIo(['tg', '', '', 'https://t.example.invalid', '100', '', '', '', 'u@example.invalid', '', ' /XXX_ATO/ ', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.ok(io.text().includes('CTS 대상 (예: /XXX_ATO/, 모르면 비워 둠): '));
  assert.ok(io.text().indexOf('SAP 사용자 ID') < io.text().indexOf('CTS 대상'));
  assert.equal(findSystem('tg').transportTarget, '/XXX_ATO/');
  assert.equal(await runCli(['system', 'add'], ttyIo(['tg', '', '', '', '', '', '', '', '', '', '', '', ''])), 0);
  assert.equal(findSystem('tg').transportTarget, '/XXX_ATO/');
  const none = ttyIo(['tg2', '', '', 'https://t.example.invalid', '100', '', '', '', 'u@example.invalid', '', '', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], none), 0);
  assert.equal('transportTarget' in findSystem('tg2'), false);
  const bad = ttyIo(['tg3', '', '', 'https://t.example.invalid', '100', '', '', '', 'u@example.invalid', '', '<x>']);
  assert.equal(await runCli(['system', 'add'], bad), 1);
  assert.match(bad.text(), /CTS 대상은 비우거나/); assert.equal(findSystem('tg3'), null); assert.equal(bad.text().includes('비밀번호:'), false);
  const ck = ttyIo(['tgc', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '', '', '/YYY_ATO/']);
  assert.equal(await runCli(['system', 'add'], ck), 0);
  assert.equal(findSystem('tgc').transportTarget, '/YYY_ATO/');
});

test('software component: system add never asks for it, a new system gets none and an update keeps the existing one', async () => {
  const QUESTION = '소프트웨어 컴포넌트';
  const io = ttyIo(['sc', '', '', 'https://s.example.invalid', '100', '', '', '', 'u@example.invalid', '', '', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(io.text().includes(QUESTION), false);
  assert.equal('softwareComponent' in findSystem('sc'), false);
  // An existing system that already has one keeps it through an update, and the question is still not shown.
  upsertSystem({ name: 'sc', softwareComponent: 'zcustom_development' });
  assert.equal(findSystem('sc').softwareComponent, 'ZCUSTOM_DEVELOPMENT');
  const upd = ttyIo(['sc', 'newcust', '', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], upd), 0);
  assert.match(upd.text(), /갱신합니다/);
  assert.equal(upd.text().includes(QUESTION), false);
  assert.equal(findSystem('sc').customer, 'newcust');
  assert.equal(findSystem('sc').softwareComponent, 'ZCUSTOM_DEVELOPMENT');
  // A cookie system gets none either.
  const ck = ttyIo(['scc', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '', '', '']);
  assert.equal(await runCli(['system', 'add'], ck), 0);
  assert.equal(ck.text().includes(QUESTION), false);
  assert.equal('softwareComponent' in findSystem('scc'), false);
});

test('system add checks an answer when it is typed and asks the same field again', async () => {
  // env, address, client and system id are each answered wrongly once.
  const io = ttyIo(['q1', '', 'test', 'qa', 'http://q.example.invalid', 'https://q.example.invalid', 'ABC', '100', 'ABCD', 'abc', '', 'cookie', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  const s = findSystem('q1');
  assert.equal(s.env, 'qa'); assert.equal(s.url, 'https://q.example.invalid'); assert.equal(s.client, '100'); assert.equal(s.sid.toLowerCase(), 'abc');
  const t = io.text();
  for (const m of ['환경은 개발(DEV), 품질(QA), 운영(PRD) 중 하나여야 합니다.','주소는 https:// 로 시작해야 합니다.', '클라이언트는 숫자 3자리여야 합니다.', 'SID는 비우거나 영숫자 3자여야 합니다.']) {
    assert.equal(t.split(m).length - 1, 1, m);
  }
  assert.equal(t.split('클라이언트 (숫자 3자리, 예: 100): ').length - 1, 2);
});

test('system add gives up on a field after three wrong answers and stores nothing', async () => {
  const io = ttyIo(['q2', '', '', 'https://q.example.invalid', 'ABC', 'DEF', 'GHI', '', '', 'cookie', '']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.equal(findSystem('q2'), null);
  assert.equal(io.text().split('클라이언트 (숫자 3자리, 예: 100): ').length - 1, 3);
  assert.ok(io.text().includes('아무것도 저장하지 않았습니다.'));
});

test('the environment is shown in upper case and typed in any case, stored lower case', async () => {
  const io = ttyIo(['up', '', 'QA', 'https://up.example.invalid', '100', '', '', 'cookie', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(findSystem('up').env, 'qa'); assert.equal(findSystem('up').readOnly, true);
  assert.ok(io.text().includes('환경 (개발 DEV / 품질 QA / 운영 PRD) [DEV]: '));
  const list = ttyIo([]);
  assert.equal(await runCli(['system', 'list'], list), 0);
  assert.match(list.text().split('\n')[2], /^1 +up +- +QA +100 +cookie/);
  const edit = ttyIo(['3', 'Prd', '']);
  assert.equal(await runCli(['system', 'edit', 'up'], edit), 0);
  assert.equal(findSystem('up').env, 'prd');
  assert.ok(edit.text().includes('환경: QA -> PRD'));
});

test('onboarding: system add takes the Korean words for the environments, shown upper case', async () => {
  for (const [name, word, env] of [['k1', '개발', 'dev'], ['k2', '품질', 'qa'], ['k3', '운영', 'prd'], ['k4', 'pRd', 'prd']]) {
    const io = ttyIo([name, '', word, 'https://k.example.invalid', '100', '', '', 'cookie', '']);
    assert.equal(await runCli(['system', 'add'], io), 0, name);
    assert.equal(findSystem(name).env, env, name);
    assert.equal(findSystem(name).readOnly, env !== 'dev', name);
  }
  const list = ttyIo([]);
  await runCli(['system', 'list'], list);
  assert.match(list.text(), /k2 +- +QA/); assert.equal(list.text().includes('품질'), false);
});

test('onboarding: the usage text writes the number first for a system argument', async () => {
  const { USAGE } = await import('../src/cli.mjs');
  assert.equal(USAGE.includes('<이름|번호>'), false); assert.equal(USAGE.includes('[이름|번호]'), false);
  assert.ok(USAGE.includes('rapia system cookie <번호|이름>')); assert.ok(USAGE.includes('rapia system edit [번호|이름]'));
});
