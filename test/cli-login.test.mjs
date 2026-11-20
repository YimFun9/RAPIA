// rapia system login: a browser sign-in run by vsp, stored as the cookie file of a cookie-auth system.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { runCli } from '../src/cli.mjs';
import { dataPath } from '../src/paths.mjs';
import { upsertSystem, findSystem, listSystems } from '../src/systems.mjs';
import {
  ssoName, profileKey, profileDir, workDir, vspCacheFile, buildVspConfig, cacheToCookieText, browserLogin, removeProfileIfUnused,
} from '../src/browser-login.mjs';
import { fakeIo, ttyIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-login-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

// Made-up values: none of these is a real session.
const HOST = 'my000000.example.invalid';
const SESSION_VALUE = 'made-up-session-value-0123456789';
const CACHE = JSON.stringify({ host: HOST, captured_at: '2020-01-01T00:00:00Z', cookies: { SAP_SESSIONID_ABC_080: SESSION_VALUE, 'sap-usercontext': 'sap-client=080' } });

function addSystem(name = 'c', extra = {}) {
  return upsertSystem({
    name, customer: 'acme', env: 'dev', url: `https://${HOST}`, client: '080', sid: 'ABC', auth: 'cookie',
    cookieFile: path.join(tmp, 'cookies', `${name}.txt`), readOnly: false, ...extra,
  }, { allowProtected: true }).system;
}
/** A vsp path the version check accepts without running anything. */
const vspDeps = () => ({ vsp: { env: { RAPIA_VSP_PATH: process.execPath }, runVersion: async () => '2.62.1' } });
const allLogs = () => {
  try { return fs.readdirSync(dataPath('logs')).map((f) => fs.readFileSync(dataPath('logs', f), 'utf8')).join('\n'); } catch { return ''; }
};

test('names and folders: the vsp name is safe, one customer shares a profile, no customer means an own profile', () => {
  const a = addSystem('a'); const b = addSystem('b'); const c = addSystem('n', { customer: '' }); const d = addSystem('m', { customer: '' });
  assert.match(ssoName(a), /^rapia-[A-Za-z0-9]+$/);
  assert.notEqual(ssoName(a), ssoName(b));
  assert.equal(profileKey(a), profileKey(b));
  assert.equal(profileKey(a), profileKey({ ...b, customer: ' ACME ' }));
  assert.notEqual(profileKey(c), profileKey(d)); assert.notEqual(profileKey(a), profileKey(c));
  assert.ok(profileDir(a).startsWith(dataPath('browser'))); assert.ok(workDir(a).startsWith(dataPath('browser')));
  assert.equal(vspCacheFile(a, 'H'), path.join('H', '.vsp', 'sso', `${ssoName(a)}.json`));
});

test('buildVspConfig names the system, its address and client, sso with the profile and the ten minute window, and no secret', () => {
  const s = addSystem();
  const cfg = JSON.parse(buildVspConfig(s));
  const entry = cfg.systems[ssoName(s)];
  assert.deepEqual(Object.keys(cfg.systems), [ssoName(s)]);
  assert.equal(entry.url, `https://${HOST}`); assert.equal(entry.client, '080'); assert.equal(entry.auth, 'sso');
  assert.equal(entry.sso.interactive_timeout, '10m');
  assert.equal(entry.sso.profile, profileDir(s).replace(/\\/g, '/'));
  assert.deepEqual(Object.keys(entry).sort(), ['auth', 'client', 'sso', 'url']);
});

test('cacheToCookieText writes one cookie file line per cookie for the host and drops what cannot be stored', () => {
  const s = addSystem();
  assert.equal(cacheToCookieText(CACHE, s),
    `${HOST}\tFALSE\t/\tTRUE\t0\tSAP_SESSIONID_ABC_080\t${SESSION_VALUE}\n${HOST}\tFALSE\t/\tTRUE\t0\tsap-usercontext\tsap-client=080\n`);
  assert.equal(cacheToCookieText('not json', s), '');
  assert.equal(cacheToCookieText('{"cookies":{}}', s), '');
  assert.equal(cacheToCookieText(JSON.stringify({ cookies: { ok: 'v', 'bad\tname': 'v', bad: 'a\nb', n: 5 } }), s), `${HOST}\tFALSE\t/\tTRUE\t0\tok\tv\n`);
});

/** A fake vsp: writes the cache (or not) and ends with the given exit code. */
function fakeSpawn({ code = 0, cache = CACHE, home, stderr = '', never = false }) {
  const calls = [];
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; };
    const config = fs.readFileSync(path.join(opts.cwd, '.vsp.json'), 'utf8');
    calls.push({ cmd, args, opts, config, child });
    if (!never) {
      setImmediate(() => {
        if (cache !== null) {
          const name = Object.keys(JSON.parse(config).systems)[0];
          fs.mkdirSync(path.join(home, '.vsp', 'sso'), { recursive: true });
          fs.writeFileSync(path.join(home, '.vsp', 'sso', `${name}.json`), cache);
        }
        if (stderr) child.stderr.emit('data', stderr);
        child.emit('close', code);
      });
    }
    return child;
  };
  return { spawnFn, calls };
}

test('browserLogin runs vsp sso login in its own folder, returns the cookies and leaves no config or cache behind', async () => {
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  const f = fakeSpawn({ home });
  const r = await browserLogin(s, { vspPath: 'VSP', spawnFn: f.spawnFn, home, env: { SAP_PASSWORD: 'x', VSP_DEBUG: 'true', KEEP: '1' } });
  assert.equal(r.ok, true); assert.equal(r.silentTried, false);
  assert.ok(r.text.includes(`SAP_SESSIONID_ABC_080\t${SESSION_VALUE}`));
  const call = f.calls[0];
  assert.equal(call.cmd, 'VSP'); assert.deepEqual(call.args, ['-s', ssoName(s), 'sso', 'login']);
  assert.equal(call.opts.cwd, workDir(s));
  assert.deepEqual(call.opts.env, { KEEP: '1' }); // no SAP_ or VSP_ variable reaches vsp
  assert.equal(fs.existsSync(vspCacheFile(s, home)), false);
  assert.equal(fs.existsSync(workDir(s)), false);
  assert.equal(fs.existsSync(profileDir(s)), true);
  // The profile exists now: the next run asks vsp for a refresh (silent first).
  const f2 = fakeSpawn({ home });
  const r2 = await browserLogin(s, { vspPath: 'VSP', spawnFn: f2.spawnFn, home, env: {} });
  assert.equal(r2.silentTried, true); assert.deepEqual(f2.calls[0].args, ['-s', ssoName(s), 'sso', 'refresh']);
});

test('browserLogin: a stale cache is never used, failures are told apart, and everything is cleaned up', async () => {
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  fs.mkdirSync(path.dirname(vspCacheFile(s, home)), { recursive: true });
  fs.writeFileSync(vspCacheFile(s, home), CACHE); // left by an earlier run
  const failed = await browserLogin(s, { vspPath: 'VSP', spawnFn: fakeSpawn({ home, code: 1, cache: null, stderr: 'line one\nError: browser not found\n' }).spawnFn, home, env: {} });
  assert.deepEqual(failed, { ok: false, reason: 'failed', detail: 'Error: browser not found' });
  assert.equal(fs.existsSync(vspCacheFile(s, home)), false);
  const none = await browserLogin(s, { vspPath: 'VSP', spawnFn: fakeSpawn({ home, cache: null }).spawnFn, home, env: {} });
  assert.deepEqual(none, { ok: false, reason: 'no_session', detail: '' });
  const start = await browserLogin(s, { vspPath: 'VSP', spawnFn: () => { const e = new Error('x'); e.code = 'ENOENT'; throw e; }, home, env: {} });
  assert.deepEqual(start, { ok: false, reason: 'start', detail: 'ENOENT' });
  const slow = fakeSpawn({ home, never: true });
  const timeout = await browserLogin(s, { vspPath: 'VSP', spawnFn: slow.spawnFn, home, env: {}, limitMs: 30 });
  assert.deepEqual(timeout, { ok: false, reason: 'timeout', detail: '' });
  assert.equal(slow.calls[0].child.killed, true);
  assert.equal(fs.existsSync(workDir(s)), false);
});

test('system login stores the session as the cookie file and never shows or logs a value', async () => {
  const s = addSystem();
  const seen = [];
  const deps = { ...vspDeps(), browserLogin: async (system, opts) => { seen.push({ id: system.id, vspPath: opts.vspPath }); return { ok: true, text: cacheToCookieText(CACHE, system), silentTried: false }; } };
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'login', 'c'], io, deps), 0);
  assert.deepEqual(seen, [{ id: s.id, vspPath: process.execPath }]);
  assert.ok(fs.readFileSync(s.cookieFile, 'utf8').includes(`SAP_SESSIONID_ABC_080\t${SESSION_VALUE}`));
  const t = io.text();
  assert.ok(t.includes('브라우저 창이 열리면 그 창에서 로그인하세요(2단계 인증 포함). 최대 10분 기다립니다.'));
  assert.ok(t.includes('로그인했습니다. 쿠키 2개를 저장했습니다(세션: SAP_SESSIONID_ABC_080).'));
  assert.ok(t.includes('이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.'));
  assert.equal(t.includes(SESSION_VALUE), false); assert.equal(allLogs().includes(SESSION_VALUE), false);
  assert.ok(allLogs().includes('"by_login":true'));
});

test('system login refuses: not a cookie system, not a terminal, a session of another system, and each failed run', async () => {
  upsertSystem({ name: 'p', env: 'dev', url: `https://${HOST}`, client: '080', auth: 'saml', user: 'u', readOnly: false }, { allowProtected: true });
  const never = { ...vspDeps(), browserLogin: async () => { throw new Error('must not run'); } };
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'login', 'p'], io, never), 1);
  assert.ok(io.text().includes('쿠키 방식이 아닙니다(인증 방식: saml)'));
  const s = addSystem();
  const agent = fakeIo([]);
  assert.equal(await runCli(['system', 'login', 'c'], agent, never), 1);
  assert.ok(agent.text().includes('이 명령은 사용자가 터미널에서 직접 실행해야 합니다.'));
  fs.mkdirSync(path.dirname(s.cookieFile), { recursive: true }); fs.writeFileSync(s.cookieFile, 'old\n');
  const other = JSON.stringify({ cookies: { SAP_SESSIONID_XYZ_080: SESSION_VALUE } });
  const cases = [
    [{ ok: true, text: cacheToCookieText(other, s), silentTried: false }, '로그인한 시스템이 등록 정보와 다릅니다(로그인: XYZ/080, 등록: ABC/080).'],
    [{ ok: true, text: cacheToCookieText('{"cookies":{"sap-usercontext":"x"}}', s), silentTried: false }, '로그인 세션 쿠키(SAP_SESSIONID_...)를 받지 못했습니다.'],
    [{ ok: false, reason: 'timeout', detail: '' }, '시간 안에 로그인이 끝나지 않았습니다.'],
    [{ ok: false, reason: 'start', detail: 'ENOENT' }, '브라우저 로그인을 시작하지 못했습니다(ENOENT).'],
    [{ ok: false, reason: 'no_session', detail: '' }, '로그인된 세션을 받지 못했습니다.'],
    [{ ok: false, reason: 'failed', detail: 'Error: browser not found' }, '브라우저 로그인이 실패했습니다: Error: browser not found'],
  ];
  for (const [result, message] of cases) {
    const io2 = ttyIo([]);
    assert.equal(await runCli(['system', 'login', 'c'], io2, { ...vspDeps(), browserLogin: async () => result }), 1, message);
    assert.ok(io2.text().includes(message), io2.text());
    assert.ok(io2.text().includes('저장하지 않았습니다.'));
    assert.equal(fs.readFileSync(s.cookieFile, 'utf8'), 'old\n');
  }
});

test('system login says a missing vsp instead of opening anything', async () => {
  addSystem();
  const io = ttyIo([]);
  const deps = { vsp: { env: { RAPIA_VSP_PATH: path.join(tmp, 'no-such-vsp.exe') } }, browserLogin: async () => { throw new Error('must not run'); } };
  assert.equal(await runCli(['system', 'login', 'c'], io, deps), 1);
  assert.ok(io.text().includes('RAPIA_VSP_PATH가 가리키는 파일이 없습니다'));
});

test('removing a system removes its browser profile only when no other system shares it', async () => {
  const a = addSystem('a'); const b = addSystem('b');
  fs.mkdirSync(profileDir(a), { recursive: true });
  assert.equal(removeProfileIfUnused(a, listSystems()), false);
  assert.equal(await runCli(['system', 'remove', 'a'], ttyIo(['yes'])), 0);
  assert.equal(fs.existsSync(profileDir(b)), true); // b still uses it
  assert.equal(await runCli(['system', 'remove', 'b'], ttyIo(['yes'])), 0);
  assert.equal(fs.existsSync(profileDir(b)), false);
  assert.equal(findSystem('b'), null);
});
