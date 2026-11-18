import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import { runCli, importFromMcpJson } from '../src/cli.mjs';
import { ask, askHidden } from '../src/prompt.mjs';
import { dataPath } from '../src/paths.mjs';
import { findSystem, upsertSystem, removeSystem } from '../src/systems.mjs';
import { getSecret, setSecret } from '../src/secrets.mjs';
import { recordAuthFailure, isAuthBlocked } from '../src/authguard.mjs';
import { readEvents, createLogger } from '../src/log.mjs';
import { getSetting, setSetting } from '../src/store.mjs';
import { assetName, managedVspPath } from '../src/vsp-manager.mjs';
import { fakeIo } from '../test-support/cli-io.mjs';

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
  const io = fakeIo(['acme (dev)', 'acme', '', 'https://a.example.invalid', '080', 'abc', '', '', 'u@example.invalid', 'Pw-1!', 'Pw-1!']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  const s = findSystem('acme (dev)');
  assert.equal(s.env, 'dev'); assert.equal(s.auth, 'saml'); assert.equal(s.language, 'KO'); assert.equal(getSecret(s.id), 'Pw-1!');
  assert.equal(io.text().includes('Pw-1!'), false);
  assert.equal(allLogs().includes('Pw-1!'), false);
});

test('system add rejects mismatched passwords and stores nothing', async () => {
  assert.equal(await runCli(['system', 'add'], fakeIo(['x', '', '', 'https://x.example.invalid', '100', '', '', '', 'u', 'a', 'b'])), 1);
  assert.equal(findSystem('x'), null);
});

test('system add with cookie auth creates the default cookie file and prints its path', async () => {
  const io = fakeIo(['c', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  const s = findSystem('c');
  assert.equal(s.cookieFile, dataPath('cookies', s.id + '.txt')); assert.ok(fs.existsSync(s.cookieFile)); assert.ok(io.text().includes(s.cookieFile));
});

test('system add with an existing name updates it, empty answers keep values, empty passwords keep the password', async () => {
  await runCli(['system', 'add'], fakeIo(['u1', 'cust', 'qa', 'https://u.example.invalid', '100', '', '', '', 'user1', 'Pw-A', 'Pw-A']));
  const before = findSystem('u1');
  const io = fakeIo(['u1', 'newcust', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.match(io.text(), /갱신합니다/);
  const after = findSystem('u1');
  assert.equal(after.id, before.id); assert.equal(after.customer, 'newcust'); assert.equal(after.env, 'qa');
  assert.equal(after.user, 'user1'); assert.equal(getSecret(after.id), 'Pw-A');
});

test('system add refuses a bad address before asking for a password', async () => {
  const io = fakeIo(['bad', '', '', 'http://x.example.invalid', '100', '', '', '', 'u']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.equal(findSystem('bad'), null); assert.equal(io.text().includes('비밀번호:'), false);
});

test('system set-url asks for yes, shows both addresses and changes only the url', async () => {
  const s = upsertSystem({ name: 'w', url: 'https://old.example.invalid', client: '100', user: 'u' }).system;
  const no = fakeIo(['no']);
  assert.equal(await runCli(['system', 'set-url', 'w', 'https://new.example.invalid'], no), 1);
  assert.equal(findSystem('w').url, 'https://old.example.invalid');
  const io = fakeIo(['yes']);
  assert.equal(await runCli(['system', 'set-url', '1', 'https://new.example.invalid/'], io), 0);
  assert.equal(findSystem('w').url, 'https://new.example.invalid'); assert.equal(findSystem('w').id, s.id);
  assert.match(io.text(), /주소를 바꾸면 저장된 비번이 새 주소로 전송됩니다/);
  assert.ok(io.text().includes('https://old.example.invalid') && io.text().includes('https://new.example.invalid'));
  const e = readEvents({}).find((x) => x.type === 'system_saved');
  assert.deepEqual(e.changed, ['url']);
  assert.equal(await runCli(['system', 'set-url', 'w', 'http://plain.example.invalid'], fakeIo(['yes'])), 1);
});

test('readonly off on prd needs a typed yes', async () => {
  upsertSystem({ name: 'p', env: 'prd', url: 'https://p.example.invalid', client: '100', user: 'u' });
  assert.equal(await runCli(['system', 'readonly', 'p', 'off'], fakeIo(['no'])), 1); assert.equal(findSystem('p').readOnly, true);
  assert.equal(await runCli(['system', 'readonly', 'p', 'off'], fakeIo(['yes'])), 0); assert.equal(findSystem('p').readOnly, false);
  assert.equal(await runCli(['system', 'readonly', 'p', 'on'], fakeIo([])), 0); assert.equal(findSystem('p').readOnly, true);
});

test('options stores extra args after -- and refuses forbidden ones', async () => {
  upsertSystem({ name: 'o', url: 'https://o.example.invalid', client: '100', user: 'u' });
  assert.equal(await runCli(['system', 'options', 'o', '--', '--allowed-packages', 'Z*', '--disallowed-ops', 'D'], fakeIo([])), 0);
  assert.deepEqual(findSystem('o').extraArgs, ['--allowed-packages', 'Z*', '--disallowed-ops', 'D']);
  const bad = fakeIo([]);
  assert.equal(await runCli(['system', 'options', 'o', '--', '--password', 'x'], bad), 1);
  assert.deepEqual(findSystem('o').extraArgs, ['--allowed-packages', 'Z*', '--disallowed-ops', 'D']);
  assert.match(bad.text(), /허용되지 않는 값/);
  const show = fakeIo([]);
  assert.equal(await runCli(['system', 'options', 'o'], show), 0); assert.match(show.text(), /--allowed-packages Z\*/);
  assert.equal(await runCli(['system', 'options', 'o', '--'], fakeIo([])), 0); assert.deepEqual(findSystem('o').extraArgs, []);
});

test('set-password clears a login block and logs the field name only', async () => {
  const s = upsertSystem({ name: 's', url: 'https://s.example.invalid', client: '100', user: 'u' }).system;
  recordAuthFailure(s.id); recordAuthFailure(s.id);
  assert.equal(await runCli(['system', 'set-password', 's'], fakeIo(['New-Pw-9', 'New-Pw-9'])), 0);
  assert.equal(isAuthBlocked(s.id), false);
  const e = readEvents({}).find((x) => x.type === 'system_saved');
  assert.deepEqual(e.changed, ['password']); assert.equal(e.by, 'cli');
  assert.equal(fs.readFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), 'utf8').includes('New-Pw-9'), false);
});

test('set-password output never contains the password and mismatches store nothing', async () => {
  const s = upsertSystem({ name: 's2', url: 'https://s.example.invalid', client: '100', user: 'u' }).system;
  const io = fakeIo(['Secret-Zed-7', 'Secret-Zed-7']);
  assert.equal(await runCli(['system', 'set-password', 's2'], io), 0);
  assert.equal(io.text().includes('Secret-Zed-7'), false);
  assert.equal(await runCli(['system', 'set-password', 's2'], fakeIo(['a1', 'b2'])), 1);
  assert.equal(getSecret(s.id), 'Secret-Zed-7');
});

test('unblock needs a typed yes', async () => {
  const s = upsertSystem({ name: 'b', url: 'https://b.example.invalid', client: '100', user: 'u' }).system;
  recordAuthFailure(s.id); recordAuthFailure(s.id);
  assert.equal(await runCli(['system', 'unblock', 'b'], fakeIo(['n'])), 1); assert.equal(isAuthBlocked(s.id), true);
  assert.equal(await runCli(['system', 'unblock', 'b'], fakeIo(['yes'])), 0); assert.equal(isAuthBlocked(s.id), false);
  assert.deepEqual(readEvents({}).find((x) => x.type === 'system_saved').changed, ['authBlock']);
});

test('system list numbers systems and marks a blocked one', async () => {
  upsertSystem({ name: 'l1', url: 'https://l.example.invalid', client: '100', user: 'u' });
  const b = upsertSystem({ name: 'l2', url: 'https://l.example.invalid', client: '100', user: 'u' }).system;
  recordAuthFailure(b.id); recordAuthFailure(b.id);
  const io = fakeIo([]);
  assert.equal(await runCli(['system', 'list'], io), 0);
  const lines = io.text().trim().split('\n');
  assert.match(lines[0], /^1\. l1/); assert.match(lines[1], /^2\. l2.*로그인 막힘$/);
});

test('remove deletes the system and its secret but not the cookie file', async () => {
  await runCli(['system', 'add'], fakeIo(['c', '', '', 'https://c.example.invalid', '100', '', '', 'cookie', '']));
  const f = findSystem('c').cookieFile;
  assert.equal(await runCli(['system', 'remove', 'c'], fakeIo(['yes'])), 0);
  assert.equal(findSystem('c'), null); assert.ok(fs.existsSync(f));
  assert.ok(readEvents({}).some((x) => x.type === 'system_removed' && x.by === 'cli'));
});

test('export then import round-trips without secrets', async () => {
  const outFile = path.join(tmp, 'out.json');
  const s = upsertSystem({ name: 'e', url: 'https://e.example.invalid', client: '100', user: 'u' }).system; setSecret(s.id, 'Pw-Export');
  assert.equal(await runCli(['system', 'export', outFile], fakeIo([])), 0);
  assert.equal(fs.readFileSync(outFile, 'utf8').includes('Pw-Export'), false);
  removeSystem('e');
  assert.equal(await runCli(['system', 'import', outFile], fakeIo([])), 0);
  assert.equal(findSystem('e').url, 'https://e.example.invalid');
  assert.equal(await runCli(['system', 'import', path.join(tmp, 'missing.json')], fakeIo([])), 1);
});

test('import-mcp proposes systems from an existing .mcp.json and never copies passwords', async () => {
  const mcpFile = path.join(tmp, '.mcp.json'); const cookieFile = path.join(tmp, 'c.txt');
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { 'abap-adt': { command: 'vsp', env: { SAP_URL: 'https://my123.example.invalid', SAP_CLIENT: '080', SAP_COOKIE_FILE: cookieFile } }, other: { command: 'x' },
    basic: { command: 'vsp', env: { SAP_URL: 'https://b.example.invalid', SAP_CLIENT: '100', SAP_USER: 'DEV', SAP_PASSWORD: 'Leak-Me', SAP_COOKIE_STRING: 'Leak-Cookie' } },
    plain: { command: 'vsp', env: { SAP_URL: 'http://p.example.invalid', SAP_CLIENT: '100', SAP_USER: 'DEV' } } } }));
  const before = fs.readFileSync(mcpFile, 'utf8');
  const io = fakeIo(['y', 'y']);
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
  const io = fakeIo([]);
  assert.equal(await runCli(['log', '--writes'], io), 0);
  assert.ok(io.text().includes('ZCL_B')); assert.equal(io.text().includes('ZCL_A'), false);
  const lim = fakeIo([]);
  assert.equal(await runCli(['log', '--all', '--limit', '1'], lim), 0); assert.equal(lim.text().trim().split('\n').length, 1);
  assert.equal(await runCli(['log', '--limit', 'x'], fakeIo([])), 2);
});

test('log verbose on writes the setting and warns about content', async () => {
  const io = fakeIo([]);
  assert.equal(await runCli(['log', 'verbose', 'on'], io), 0);
  assert.equal(getSetting('verboseLog'), true); assert.match(io.text(), /고객사 소스와 데이터가 포함될 수 있습니다/);
  assert.equal(await runCli(['log', 'verbose', 'off'], fakeIo([])), 0); assert.equal(getSetting('verboseLog'), false);
});

test('unknown command prints usage listing every command and returns 2', async () => {
  const io = fakeIo([]);
  assert.equal(await runCli(['nope'], io), 2);
  assert.match(io.text(), /사용법/);
  for (const c of ['system list', 'system add', 'set-password', 'set-url', 'readonly', 'options', 'unblock', 'remove', 'export', 'import-mcp', 'permissions migrate', 'tools list', 'tools unblock', 'tools block', 'vsp status', 'vsp install', 'vsp update', 'vsp rollback', 'log verbose', 'doctor']) {
    assert.ok(io.text().includes(c), c);
  }
  assert.equal(await runCli([], fakeIo([])), 2);
  assert.equal(await runCli(['system'], fakeIo([])), 2);
  assert.equal(await runCli(['system', 'remove'], fakeIo([])), 2);
});

test('tools list, unblock and block maintain unblockedTools in canonical spelling', async () => {
  const list = fakeIo([]);
  assert.equal(await runCli(['tools', 'list'], list), 0);
  assert.match(list.text(), /SetTextElements\s+막힘/);
  assert.equal(await runCli(['tools', 'unblock', 'settextelements'], fakeIo(['no'])), 1);
  assert.equal(getSetting('unblockedTools'), undefined);
  const io = fakeIo(['yes']);
  assert.equal(await runCli(['tools', 'unblock', 'settextelements'], io), 0);
  assert.match(io.text(), /CTS를 지정할 수 없는 쓰기 도구입니다. 정말 풉니까\? \(yes 입력\)/);
  assert.deepEqual(getSetting('unblockedTools'), ['SetTextElements']);
  const after = fakeIo([]);
  await runCli(['tools', 'list'], after); assert.match(after.text(), /SetTextElements\s+풀림/); assert.match(after.text(), /CloneObject\s+막힘/);
  assert.equal(await runCli(['tools', 'block', 'SETTEXTELEMENTS'], fakeIo([])), 0);
  assert.deepEqual(getSetting('unblockedTools'), []);
});

test('tools rejects unknown names and treats a non-array setting as empty', async () => {
  const io = fakeIo([]);
  assert.equal(await runCli(['tools', 'unblock', 'GetSource'], io), 1);
  assert.match(io.text(), /막을 수 있는 도구가 아닙니다: GetSource/);
  assert.equal(await runCli(['tools', 'block', 'GetSource'], fakeIo([])), 1);
  setSetting('unblockedTools', 'oops');
  assert.equal(await runCli(['tools', 'unblock', 'CloneObject'], fakeIo(['yes'])), 0);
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
  const io = fakeIo([]);
  assert.equal(await runCli(['vsp', 'status'], io, { vsp: { runVersion, env: vspEnv() } }), 0);
  assert.match(io.text(), /vsp가 설치돼 있지 않습니다/); assert.match(io.text(), /보관 중인 이전 버전: 없음/);
});

test('vsp install declined downloads nothing', async () => {
  const fetch = fakeFetch('v2.62.1');
  const io = fakeIo(['no']);
  assert.equal(await runCli(['vsp', 'install'], io, { vsp: { fetch, runVersion, env: vspEnv() } }), 1);
  assert.match(io.text(), /vsp를 GitHub\(oisee\/vibing-steampunk\)에서 내려받습니다. 계속합니까\? \(yes 입력\)/);
  assert.equal(fetch.calls.length, 0); assert.equal(fs.existsSync(managedVspPath()), false);
});

test('vsp install accepted installs through the fake fetch, logs it, then status and update work', async () => {
  const deps = { vsp: { fetch: fakeFetch('v2.62.1'), runVersion, env: vspEnv() } };
  const io = fakeIo(['yes']);
  assert.equal(await runCli(['vsp', 'install'], io, deps), 0);
  assert.ok(fs.existsSync(managedVspPath()));
  const e = readEvents({}).find((x) => x.type === 'vsp_install');
  assert.equal(e.ok, true); assert.equal(e.to, '2.62.1'); assert.equal(e.from, null); assert.equal(e.by, 'cli');
  const st = fakeIo([]);
  assert.equal(await runCli(['vsp', 'status'], st, deps), 0);
  assert.match(st.text(), /v2\.62\.1/); assert.match(st.text(), /관리하는 사본/);
  const up = { vsp: { fetch: fakeFetch('v2.63.0'), runVersion, env: vspEnv() } };
  assert.equal(await runCli(['vsp', 'update'], fakeIo(['yes']), up), 0);
  const ev = readEvents({}).filter((x) => x.type === 'vsp_update');
  assert.deepEqual([ev[0].from, ev[0].to, ev[0].ok], ['2.62.1', '2.63.0', true]);
  const st2 = fakeIo([]);
  await runCli(['vsp', 'status'], st2, up); assert.match(st2.text(), /보관 중인 이전 버전: v2\.62\.1/);
  assert.equal(await runCli(['vsp', 'rollback'], fakeIo([]), up), 0);
  assert.ok(readEvents({}).some((x) => x.type === 'vsp_rollback' && x.ok === true));
});

test('vsp rollback with nothing kept prints the error and returns 1', async () => {
  const io = fakeIo([]);
  assert.equal(await runCli(['vsp', 'rollback'], io, { vsp: { runVersion, env: vspEnv() } }), 1);
  assert.match(io.text(), /보관된 이전 버전이 없습니다/);
  const e = readEvents({}).find((x) => x.type === 'vsp_rollback'); assert.equal(e.ok, false); assert.match(e.reason, /보관된 이전 버전/);
});

// ---- prompt ----

test('askHidden on a TTY reads raw characters, handles backspace, and never echoes them', async () => {
  const input = new EventEmitter();
  input.isTTY = true; input.raw = [];
  input.setRawMode = (v) => input.raw.push(v); input.resume = () => {}; input.pause = () => {};
  let out = ''; const output = new Writable({ write(c, _e, cb) { out += c; cb(); } });
  const p = askHidden('비밀번호: ', { input, output });
  input.emit('data', 'ab'); input.emit('data', 'X'); input.emit('data', '\u007f'); input.emit('data', 'c\r');
  assert.equal(await p, 'abc');
  assert.equal(out, '비밀번호: \n'); assert.deepEqual(input.raw, [true, false]);
});

test('askHidden on a TTY aborts on Ctrl+C and restores raw mode', async () => {
  const input = new EventEmitter();
  input.isTTY = true; input.raw = [];
  input.setRawMode = (v) => input.raw.push(v); input.resume = () => {}; input.pause = () => {};
  const output = new Writable({ write(_c, _e, cb) { cb(); } });
  const p = askHidden('x: ', { input, output });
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
  assert.equal(await runCli(['system', 'set-password', 'k'], { input, output }), 130);
});

test('ask reads consecutive lines from one stream without losing any', async () => {
  const io = fakeIo(['one', 'two', 'three']);
  assert.equal(await ask('a: ', io), 'one'); assert.equal(await ask('b: ', io), 'two'); assert.equal(await ask('c: ', io), 'three');
  assert.equal(await ask('d: ', io), '');
});
