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
  ssoName, profileKey, profileDir, workDir, vspCacheFile, buildVspConfig, cacheToCookieText, browserLogin, pruneProfiles,
  hasLoggedIn, lockFile, LOCK_STALE_MS,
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
  // Windows releases a folder a moment after the last process using it has ended (the tests that hold the run
  // folder with a real process end it first): retry for a few seconds.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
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
  assert.equal(r.ok, true); assert.deepEqual(r.leftovers, []);
  assert.ok(r.text.includes(`SAP_SESSIONID_ABC_080\t${SESSION_VALUE}`));
  const call = f.calls[0];
  assert.equal(call.cmd, 'VSP'); assert.deepEqual(call.args, ['-s', ssoName(s), 'sso', 'login']);
  assert.equal(call.opts.cwd, workDir(s));
  assert.deepEqual(call.opts.env, { KEEP: '1' }); // no SAP_ or VSP_ variable reaches vsp
  assert.equal(fs.existsSync(vspCacheFile(s, home)), false);
  assert.equal(fs.existsSync(workDir(s)), false);
  assert.equal(fs.existsSync(profileDir(s)), true);
  assert.equal(fs.existsSync(lockFile(s)), false);
  // The login succeeded: the next run asks vsp for a refresh (silent first).
  assert.equal(hasLoggedIn(s), true);
  const f2 = fakeSpawn({ home });
  const r2 = await browserLogin(s, { vspPath: 'VSP', spawnFn: f2.spawnFn, home, env: {} });
  assert.equal(r2.ok, true); assert.deepEqual(f2.calls[0].args, ['-s', ssoName(s), 'sso', 'refresh']);
});

test('browserLogin: a stale cache is never used, failures are told apart, and everything is cleaned up', async () => {
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  fs.mkdirSync(path.dirname(vspCacheFile(s, home)), { recursive: true });
  fs.writeFileSync(vspCacheFile(s, home), CACHE); // left by an earlier run
  const failed = await browserLogin(s, { vspPath: 'VSP', spawnFn: fakeSpawn({ home, code: 1, cache: null, stderr: 'line one\nError: browser not found\n' }).spawnFn, home, env: {} });
  assert.deepEqual(failed, { ok: false, reason: 'failed', detail: 'Error: browser not found', leftovers: [] });
  assert.equal(fs.existsSync(vspCacheFile(s, home)), false);
  const none = await browserLogin(s, { vspPath: 'VSP', spawnFn: fakeSpawn({ home, cache: null }).spawnFn, home, env: {} });
  assert.deepEqual(none, { ok: false, reason: 'no_session', detail: '', leftovers: [] });
  const start = await browserLogin(s, { vspPath: 'VSP', spawnFn: () => { const e = new Error('x'); e.code = 'ENOENT'; throw e; }, home, env: {} });
  assert.deepEqual(start, { ok: false, reason: 'start', detail: 'ENOENT', leftovers: [] });
  const slow = fakeSpawn({ home, never: true });
  const timeout = await browserLogin(s, { vspPath: 'VSP', spawnFn: slow.spawnFn, home, env: {}, limitMs: 30, killTree: (c) => c.kill(), waitCloseMs: 30 });
  assert.deepEqual(timeout, { ok: false, reason: 'timeout', detail: '', leftovers: [] });
  // A profile folder alone (failed logins only) never means a refresh.
  assert.equal(fs.existsSync(profileDir(s)), true); assert.equal(hasLoggedIn(s), false);
  const again = fakeSpawn({ home, cache: null });
  await browserLogin(s, { vspPath: 'VSP', spawnFn: again.spawnFn, home, env: {} });
  assert.deepEqual(again.calls[0].args.slice(-1), ['login']);
  assert.equal(slow.calls[0].child.killed, true);
  assert.equal(fs.existsSync(workDir(s)), false);
});

test('system login stores the session as the cookie file and never shows or logs a value', async () => {
  const s = addSystem();
  const seen = [];
  const deps = { ...vspDeps(), browserLogin: async (system, opts) => { seen.push({ id: system.id, vspPath: opts.vspPath }); return { ok: true, text: cacheToCookieText(CACHE, system), leftovers: [] }; } };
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
    [{ ok: true, text: cacheToCookieText(other, s), leftovers: [] }, '로그인한 시스템이 등록 정보와 다릅니다(로그인: XYZ/080, 등록: ABC/080).'],
    [{ ok: true, text: cacheToCookieText('{"cookies":{"sap-usercontext":"x"}}', s), leftovers: [] }, '로그인 세션 쿠키(SAP_SESSIONID_...)를 받지 못했습니다.'],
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
  assert.deepEqual(pruneProfiles(listSystems()), []);
  assert.equal(await runCli(['system', 'remove', 'a'], ttyIo(['yes'])), 0);
  assert.equal(fs.existsSync(profileDir(b)), true); // b still uses it
  assert.equal(await runCli(['system', 'remove', 'b'], ttyIo(['yes'])), 0);
  assert.equal(fs.existsSync(profileDir(b)), false);
  assert.equal(findSystem('b'), null);
});

// --- review 2 (R5): login robustness ---

test('R5: a timeout with a REAL child process never throws and leaves no run folder or cache behind', async () => {
  const { spawn } = await import('node:child_process');
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  // The child runs in the run folder like vsp and starts a grandchild there (like the browser vsp opens). Both hold
  // the folder on Windows until they have ended: only ending the whole tree lets the folder go.
  const grandchild = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', detached: true }); setTimeout(() => {}, 60000);";
  const spawnFn = (cmd, args, opts) => spawn(process.execPath, ['-e', grandchild], opts);
  const r = await browserLogin(s, { vspPath: 'VSP', spawnFn, home, env: {}, limitMs: 1500 });
  assert.deepEqual(r, { ok: false, reason: 'timeout', detail: '', leftovers: [] });
  assert.equal(fs.existsSync(workDir(s)), false); assert.equal(fs.existsSync(vspCacheFile(s, home)), false);
  assert.equal(fs.existsSync(lockFile(s)), false);
});

test('R5: one login per profile at a time; a stale lock is taken over', async () => {
  const a = addSystem('a'); const b = addSystem('b'); // same customer: one profile
  const home = path.join(tmp, 'userhome');
  fs.mkdirSync(path.dirname(lockFile(a)), { recursive: true });
  fs.writeFileSync(lockFile(a), '1\n');
  const f = fakeSpawn({ home });
  assert.deepEqual(await browserLogin(b, { vspPath: 'VSP', spawnFn: f.spawnFn, home, env: {} }), { ok: false, reason: 'busy', detail: '', leftovers: [] });
  assert.equal(f.calls.length, 0); assert.equal(fs.existsSync(lockFile(a)), true); // the other run's lock stays
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'login', 'b'], io, { ...vspDeps(), browserLogin: async () => ({ ok: false, reason: 'busy', detail: '', leftovers: [] }) }), 1);
  assert.ok(io.text().includes('이 고객사의 브라우저 로그인이 이미 진행 중입니다. 끝난 뒤 다시 실행하세요.'));
  assert.equal(io.text().includes('저장하지 않았습니다.'), false);
  const later = Date.now() + LOCK_STALE_MS + 1000;
  // Two runs at once on a stale lock: one takes it over, the other is busy; never both.
  const slow = fakeSpawn({ home });
  const [r, other] = await Promise.all([
    browserLogin(b, { vspPath: 'VSP', spawnFn: slow.spawnFn, home, env: {}, now: () => later }),
    browserLogin(a, { vspPath: 'VSP', spawnFn: f.spawnFn, home, env: {} }),
  ]);
  assert.equal(r.ok, true); assert.equal(other.reason, 'busy'); assert.equal(f.calls.length, 0);
  assert.equal(fs.existsSync(lockFile(a)), false);
  // A lock taken over by another run between the age check and the takeover is put back, not removed.
  fs.writeFileSync(lockFile(a), 'old\n');
  const realRename = fs.renameSync;
  fs.renameSync = (from, to) => {
    realRename(from, to);
    if (from === lockFile(a)) fs.writeFileSync(to, 'fresh lock of another run\n'); // the other run's lock moved aside
  };
  try {
    const raced = await browserLogin(b, { vspPath: 'VSP', spawnFn: f.spawnFn, home, env: {}, now: () => later });
    assert.equal(raced.reason, 'busy');
  } finally { fs.renameSync = realRename; }
  assert.equal(fs.readFileSync(lockFile(a), 'utf8'), 'fresh lock of another run\n');
});

test('R5: a session cache of another host is refused and not stored', async () => {
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  const other = JSON.stringify({ host: 'idp.example.invalid', cookies: { SAP_SESSIONID_ABC_080: SESSION_VALUE } });
  const r = await browserLogin(s, { vspPath: 'VSP', spawnFn: fakeSpawn({ home, cache: other }).spawnFn, home, env: {} });
  assert.deepEqual(r, { ok: false, reason: 'host', detail: '', leftovers: [] });
  assert.equal(hasLoggedIn(s), false);
  const upper = JSON.stringify({ host: HOST.toUpperCase(), cookies: { SAP_SESSIONID_ABC_080: SESSION_VALUE } });
  assert.equal((await browserLogin(s, { vspPath: 'VSP', spawnFn: fakeSpawn({ home, cache: upper }).spawnFn, home, env: {} })).ok, true);
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'login', 'c'], io, { ...vspDeps(), browserLogin: async () => ({ ok: false, reason: 'host', detail: '', leftovers: [] }) }), 1);
  assert.ok(io.text().includes('로그인한 주소가 등록된 주소와 다릅니다. 저장하지 않았습니다.'));
});

test('R5: an interruption while vsp runs removes the cache and the run folder at once', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  const proc = new Emitter(); proc.exited = null; proc.exit = (code) => { proc.exited = code; };
  const slow = fakeSpawn({ home, never: true });
  const running = browserLogin(s, { vspPath: 'VSP', spawnFn: slow.spawnFn, home, env: {}, proc, limitMs: 200, killTree: (c) => c.kill(), waitCloseMs: 10 });
  await new Promise((r) => setTimeout(r, 30));
  fs.mkdirSync(path.dirname(vspCacheFile(s, home)), { recursive: true }); fs.writeFileSync(vspCacheFile(s, home), CACHE);
  assert.equal(proc.listenerCount('SIGINT'), 1);
  proc.emit('SIGINT');
  assert.equal(proc.exited, 130); assert.equal(slow.calls[0].child.killed, true);
  assert.equal(fs.existsSync(vspCacheFile(s, home)), false); assert.equal(fs.existsSync(workDir(s)), false);
  await running;
  assert.equal(proc.listenerCount('SIGINT'), 0); assert.equal(proc.listenerCount('exit'), 0);
});

test('R5: files that cannot be removed are named and the user is told to remove them', async () => {
  const s = addSystem();
  const left = [path.join(tmp, 'left', 'cache.json')];
  const io = ttyIo([]);
  const deps = { ...vspDeps(), browserLogin: async (system) => ({ ok: true, text: cacheToCookieText(CACHE, system), leftovers: left }) };
  assert.equal(await runCli(['system', 'login', 'c'], io, deps), 0);
  assert.ok(io.text().includes(`지우지 못한 파일이 있습니다. 직접 지우세요: ${left[0]}`));
  const io2 = ttyIo([]);
  assert.equal(await runCli(['system', 'login', 'c'], io2, { ...vspDeps(), browserLogin: async () => ({ ok: false, reason: 'timeout', detail: '', leftovers: left }) }), 1);
  assert.ok(io2.text().includes(`지우지 못한 파일이 있습니다. 직접 지우세요: ${left[0]}`));
  assert.ok(fs.readFileSync(s.cookieFile, 'utf8').includes('SAP_SESSIONID_ABC_080'));
});

test('R5: profiles no registered system maps to are removed at login, after remove and after a customer change', async () => {
  const a = addSystem('a'); addSystem('b', { customer: 'other' });
  const orphan = dataPath('browser', 'profile-000000000000');
  fs.mkdirSync(orphan, { recursive: true }); fs.mkdirSync(profileDir(a), { recursive: true });
  assert.equal(await runCli(['system', 'login', 'a'], ttyIo([]), { ...vspDeps(), browserLogin: async (system) => ({ ok: true, text: cacheToCookieText(CACHE, system), leftovers: [] }) }), 0);
  assert.equal(fs.existsSync(orphan), false); assert.equal(fs.existsSync(profileDir(a)), true);
  // The customer of a changes: its old profile (a signed-in identity) is not left behind.
  const before = profileDir(a);
  assert.equal(await runCli(['system', 'edit', 'a'], ttyIo(['2', 'acme corp', ''])), 0);
  assert.equal(fs.existsSync(before), false);
  // A running login (fresh lock) keeps its profile.
  fs.mkdirSync(orphan, { recursive: true }); fs.writeFileSync(`${orphan}.lock`, '1\n');
  assert.deepEqual(pruneProfiles(listSystems()), []);
  assert.equal(fs.existsSync(orphan), true);
});

test('review 2 (R6): system login drops the session of another client and stores the registered one', async () => {
  const s = addSystem();
  const two = JSON.stringify({ host: HOST, cookies: { SAP_SESSIONID_ABC_080: SESSION_VALUE, SAP_SESSIONID_ABC_200: 'made-up-other-client' } });
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'login', 'c'], io, { ...vspDeps(), browserLogin: async (system) => ({ ok: true, text: cacheToCookieText(two, system), leftovers: [] }) }), 0);
  const stored = fs.readFileSync(s.cookieFile, 'utf8');
  assert.ok(stored.includes('SAP_SESSIONID_ABC_080')); assert.equal(stored.includes('SAP_SESSIONID_ABC_200'), false);
});

// --- review 3 (ruling A): browserLogin always returns, also when the run folder stays busy ---

/** Wait until a process has ended (bounded). */
async function gone(pid, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    try { process.kill(pid, 0); } catch (e) { if (e.code !== 'EPERM') return; } // EPERM: still there
    if (Date.now() > end) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('A: with the run folder held by another REAL process, the real browserLogin returns the session and names the folder', async () => {
  const { spawn } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  const home = path.join(tmp, 'userhome');
  const script = path.join(tmp, 'held.mjs');
  // A plain node process with nothing else to wait for, as the terminal command is after vsp has ended.
  fs.writeFileSync(script, [
    "import fs from 'node:fs'; import path from 'node:path'; import { EventEmitter } from 'node:events'; import { spawn } from 'node:child_process';",
    `const bl = await import(${JSON.stringify(pathToFileURL(path.resolve('src/browser-login.mjs')).href)});`,
    `const system = JSON.parse(process.argv[2]); const home = process.argv[3];`,
    'let holder = null;',
    'const spawnFn = () => { const child = new EventEmitter(); child.kill = () => {}; setTimeout(() => {',
    '  const cache = bl.vspCacheFile(system, home); fs.mkdirSync(path.dirname(cache), { recursive: true });',
    `  fs.writeFileSync(cache, ${JSON.stringify(CACHE)});`,
    "  holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 3000)'], { cwd: bl.workDir(system), stdio: 'ignore', detached: true }); holder.unref();",
    "  setTimeout(() => child.emit('close', 0), 300); }, 50); return child; };",
    "const r = await bl.browserLogin(system, { vspPath: 'VSP', spawnFn, home, removePauseMs: 100 });",
    "console.log(JSON.stringify({ returned: true, ok: r.ok, hasText: Boolean(r.text), leftovers: r.leftovers, holder: holder && holder.pid }));",
  ].join('\n'));
  const s = addSystem();
  const out = await new Promise((resolve) => {
    let text = '';
    const p = spawn(process.execPath, [script, JSON.stringify(s), home], { env: { ...process.env }, stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', (c) => { text += c; });
    p.on('close', (code) => resolve({ code, text }));
  });
  assert.equal(out.code, 0, out.text);
  const r = JSON.parse(out.text.trim().split('\n').pop());
  assert.equal(r.returned, true); assert.equal(r.ok, true); assert.equal(r.hasText, true);
  if (process.platform === 'win32') assert.deepEqual(r.leftovers, [workDir(s)]);
  await gone(r.holder);
});

test('A: the terminal command stores the session and prints the leftover folder when the real cleanup could not remove it', async () => {
  const { spawn } = await import('node:child_process');
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  let holder = null;
  const spawnFn = () => {
    const child = new EventEmitter(); child.kill = () => {};
    setTimeout(() => {
      const cache = vspCacheFile(s, home);
      fs.mkdirSync(path.dirname(cache), { recursive: true }); fs.writeFileSync(cache, CACHE);
      holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 3000)'], { cwd: workDir(s), stdio: 'ignore' });
      setTimeout(() => child.emit('close', 0), 300);
    }, 50);
    return child;
  };
  const io = ttyIo([]);
  const deps = { ...vspDeps(), browserLogin: (system, o) => browserLogin(system, { ...o, spawnFn, home, removePauseMs: 100 }) };
  assert.equal(await runCli(['system', 'login', 'c'], io, deps), 0, io.text());
  assert.ok(fs.readFileSync(s.cookieFile, 'utf8').includes('SAP_SESSIONID_ABC_080'));
  if (process.platform === 'win32') assert.ok(io.text().includes(`지우지 못한 파일이 있습니다. 직접 지우세요: ${workDir(s)}`), io.text());
  if (holder) {
    const exited = holder.exitCode !== null || holder.signalCode !== null ? Promise.resolve() : new Promise((r) => holder.once('exit', r));
    holder.kill();
    await exited; await gone(holder.pid);
  }
});

test('review 3 (T-4): in a real process an interruption during the login ends it with 130 and removes the cache and run folder', async () => {
  const { spawn } = await import('node:child_process');
  const { pathToFileURL } = await import('node:url');
  const s = addSystem();
  const home = path.join(tmp, 'userhome');
  const script = path.join(tmp, 'interrupt.mjs');
  fs.writeFileSync(script, [
    "import fs from 'node:fs'; import path from 'node:path'; import { EventEmitter } from 'node:events';",
    `const bl = await import(${JSON.stringify(pathToFileURL(path.resolve('src/browser-login.mjs')).href)});`,
    'const system = JSON.parse(process.argv[2]); const home = process.argv[3];',
    // vsp that never ends: the cache appears, then the user presses Ctrl+C (the real process gets SIGINT).
    'const spawnFn = () => { const child = new EventEmitter(); child.kill = () => {}; setTimeout(() => {',
    '  const cache = bl.vspCacheFile(system, home); fs.mkdirSync(path.dirname(cache), { recursive: true });',
    `  fs.writeFileSync(cache, ${JSON.stringify(CACHE)});`,
    "  process.emit('SIGINT'); }, 100); return child; };",
    "await bl.browserLogin(system, { vspPath: 'VSP', spawnFn, home, limitMs: 30000 });",
    "console.log('NOT INTERRUPTED');",
  ].join('\n'));
  const out = await new Promise((resolve) => {
    let text = '';
    const p = spawn(process.execPath, [script, JSON.stringify(s), home], { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', (c) => { text += c; });
    p.on('close', (code) => resolve({ code, text }));
  });
  assert.equal(out.code, 130); assert.equal(out.text.includes('NOT INTERRUPTED'), false);
  assert.equal(fs.existsSync(vspCacheFile(s, home)), false); assert.equal(fs.existsSync(workDir(s)), false);
  assert.equal(fs.existsSync(lockFile(s)), false);
});

test('killProcessTree does not run taskkill for a child that already ended (its process id may be reused)', async () => {
  const { killProcessTree } = await import('../src/browser-login.mjs');
  const calls = [];
  const spawnSyncFn = (exe, args) => { calls.push(args); return {}; };
  let killed = 0;
  const ended = { pid: 4242, exitCode: 0, signalCode: null, kill: () => { killed++; } };
  killProcessTree(ended, { platform: 'win32', env: { SystemRoot: 'C:\Windows' }, spawnSyncFn });
  assert.deepEqual(calls, []);
  const signalled = { pid: 4243, exitCode: null, signalCode: 'SIGTERM', kill: () => { killed++; } };
  killProcessTree(signalled, { platform: 'win32', env: { SystemRoot: 'C:\Windows' }, spawnSyncFn });
  assert.deepEqual(calls, []);
  const running = { pid: 4244, exitCode: null, signalCode: null, kill: () => { killed++; } };
  killProcessTree(running, { platform: 'win32', env: { SystemRoot: 'C:\Windows' }, spawnSyncFn });
  assert.deepEqual(calls, [['/pid', '4244', '/T', '/F']]);
  assert.equal(killed, 3); // ending the child itself is always tried and never throws
});
