// C: the shim folder <RAPIA_HOME>/bin, rapia setup path, the first-run offer, rapia_status and doctor lines.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli, USAGE } from '../src/cli.mjs';
import { dataPath } from '../src/paths.mjs';
import { getSetting, setSetting } from '../src/store.mjs';
import { upsertSystem, findSystem } from '../src/systems.mjs';
import { readEvents } from '../src/log.mjs';
import { doctorReport } from '../src/doctor.mjs';
import {
  ensureShim, shimDir, shimCommand, pluginCommand, pathHasDir, withDirAdded, withDirRemoved, pathValueOf,
} from '../src/shim.mjs';
import { fakeIo, ttyIo } from '../test-support/cli-io.mjs';

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-cli-path-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

/** Injected PATH access: a fake user Path (null = cannot be read) and the process PATH. */
function pathSetup({ platform = 'win32', user = 'C:\\Tools;C:\\Other', processPath = 'C:\\Windows' } = {}) {
  const ps = {
    platform, processPath, user, writes: [],
    readUserPath: () => { if (ps.user === null) throw new Error('cannot read'); return ps.user; },
    writeUserPath: (v) => { ps.writes.push(v); ps.user = v; },
  };
  return ps;
}
const withPath = (io, ps) => Object.assign(io, { pathSetup: ps });

// ---------- shim ----------

test('C: ensureShim writes rapia.cmd and a 755 POSIX script that run the current src/cli.mjs, only when different', () => {
  const r = ensureShim();
  assert.equal(r.error, undefined);
  assert.deepEqual(r.written.sort(), ['rapia', 'rapia.cmd']);
  assert.equal(shimDir(), dataPath('bin'));
  const cmd = fs.readFileSync(path.join(shimDir(), 'rapia.cmd'), 'utf8');
  const sh = fs.readFileSync(path.join(shimDir(), 'rapia'), 'utf8');
  assert.equal(cmd, `@node "${CLI}" %*\r\n`);
  assert.ok(sh.startsWith('#!/bin/sh\n')); assert.ok(sh.includes(`exec node '${CLI}' "$@"`));
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(shimDir(), 'rapia')).mode & 0o777, 0o755);
  assert.deepEqual(ensureShim().written, []);
  fs.writeFileSync(path.join(shimDir(), 'rapia.cmd'), '@node "C:\\old\\cli.mjs" %*\r\n');
  assert.deepEqual(ensureShim().written, ['rapia.cmd']);
  assert.equal(fs.readFileSync(path.join(shimDir(), 'rapia.cmd'), 'utf8'), cmd);
  assert.equal(shimCommand('win32'), path.join(shimDir(), 'rapia.cmd')); assert.equal(shimCommand('linux'), path.join(shimDir(), 'rapia'));
  assert.equal(pluginCommand('win32'), path.join(path.dirname(path.dirname(CLI)), 'bin', 'rapia.cmd'));
});

test('C: ensureShim quotes a single quote and a percent sign in the plugin path', () => {
  ensureShim("C:\\it's 100%\\cli.mjs");
  assert.ok(fs.readFileSync(path.join(shimDir(), 'rapia'), 'utf8').includes(`exec node 'C:\\it'\\''s 100%\\cli.mjs' "$@"`));
  assert.ok(fs.readFileSync(path.join(shimDir(), 'rapia.cmd'), 'utf8').includes('"C:\\it\'s 100%%\\cli.mjs"'));
});

test('C: ensureShim never throws; every rapia command still runs and logs the failure', async () => {
  fs.mkdirSync(process.env.RAPIA_HOME, { recursive: true });
  fs.writeFileSync(dataPath('bin'), 'not a folder');
  const r = ensureShim();
  assert.ok(r.error);
  const io = fakeIo([]);
  assert.equal(await runCli(['system', 'list'], io), 0);
  assert.ok(readEvents({}).some((e) => e.type === 'shim_error'));
});

test('C: every rapia command run (re)writes the shim', async () => {
  assert.equal(await runCli(['system', 'list'], fakeIo([])), 0);
  assert.ok(fs.existsSync(path.join(shimDir(), 'rapia.cmd'))); assert.ok(fs.existsSync(path.join(shimDir(), 'rapia')));
});

// ---------- PATH helpers ----------

test('C: PATH comparison on Windows ignores case, a trailing backslash and quotes; elsewhere it is exact', () => {
  const dir = 'C:\\Users\\x\\.rapia\\bin';
  assert.equal(pathHasDir('C:\\A;c:\\users\\X\\.rapia\\BIN\\;C:\\B', dir, 'win32'), true);
  assert.equal(pathHasDir('C:\\A;"C:\\Users\\x\\.rapia\\bin"', dir, 'win32'), true);
  assert.equal(pathHasDir('C:\\A;C:\\Users\\x\\.rapia', dir, 'win32'), false);
  assert.equal(pathHasDir('/usr/bin:/home/x/.rapia/bin/', '/home/x/.rapia/bin', 'linux'), true);
  assert.equal(pathHasDir('/usr/bin:/home/x/.RAPIA/bin', '/home/x/.rapia/bin', 'linux'), false);
  assert.deepEqual(withDirAdded('C:\\A;', dir, 'win32'), { value: `C:\\A;${dir}`, changed: true });
  assert.deepEqual(withDirAdded('', dir, 'win32'), { value: dir, changed: true });
  assert.deepEqual(withDirAdded(`C:\\A;${dir.toUpperCase()}\\`, dir, 'win32').changed, false);
  assert.deepEqual(withDirRemoved(`C:\\A;${dir.toLowerCase()}\\;C:\\B`, dir, 'win32'), { value: 'C:\\A;C:\\B', changed: true });
  assert.deepEqual(withDirRemoved('C:\\A', dir, 'win32'), { value: 'C:\\A', changed: false });
  assert.equal(pathValueOf({ Path: 'x' }), 'x'); assert.equal(pathValueOf({ PATH: 'y' }), 'y'); assert.equal(pathValueOf({}), '');
});

// ---------- setup path ----------

test('C: setup path is terminal-only and in the usage text', async () => {
  const ps = pathSetup();
  const io = withPath(fakeIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path'], io), 1);
  assert.equal(io.text().trim(), '이 명령은 사용자가 터미널에서 직접 실행해야 합니다.');
  assert.deepEqual(ps.writes, []);
  assert.ok(USAGE.includes('rapia setup path'));
  const u = ttyIo([]); await runCli(['nope'], u); assert.ok(u.text().includes('setup path'));
});

test('C: setup path on Windows appends the folder to the user Path after a typed yes and records done', async () => {
  const ps = pathSetup();
  const no = withPath(ttyIo(['no']), ps);
  assert.equal(await runCli(['setup', 'path'], no), 1);
  assert.ok(no.text().includes(shimDir())); assert.ok(no.text().includes('이 폴더를 사용자 PATH에 등록할까요? (yes 입력) '));
  assert.deepEqual(ps.writes, []);
  const io = withPath(ttyIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path'], io), 0);
  assert.deepEqual(ps.writes, [`C:\\Tools;C:\\Other;${shimDir()}`]);
  assert.ok(io.text().includes('등록했습니다. 터미널을 새로 열면 rapia만 입력해도 됩니다.'));
  assert.equal(getSetting('pathOffer'), 'done');
  const again = withPath(ttyIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path'], again), 0);
  assert.equal(ps.writes.length, 1); // already there: nothing written
});

test('C: setup path writes nothing when the user Path cannot be read', async () => {
  const ps = pathSetup({ user: null });
  const io = withPath(ttyIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path'], io), 1);
  assert.deepEqual(ps.writes, []);
  assert.match(io.text(), /사용자 PATH를 읽지 못해 아무것도 바꾸지 않았습니다/);
  assert.equal(getSetting('pathOffer'), undefined);
});

test('C: setup path --remove takes the folder out again after a typed yes', async () => {
  const ps = pathSetup({ user: `C:\\Tools;${shimDir().toUpperCase()}\\;C:\\Other` });
  assert.equal(await runCli(['setup', 'path', '--remove'], withPath(ttyIo(['n']), ps)), 1);
  assert.deepEqual(ps.writes, []);
  const io = withPath(ttyIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path', '--remove'], io), 0);
  assert.deepEqual(ps.writes, ['C:\\Tools;C:\\Other']);
  assert.match(io.text(), /뺐습니다/);
  assert.equal(await runCli(['setup', 'path', '--remove'], withPath(ttyIo(['yes']), pathSetup({ user: null }))), 1);
});

test('C: setup path elsewhere edits no profile and prints the export line', async () => {
  const ps = pathSetup({ platform: 'linux', processPath: '/usr/bin' });
  ps.readUserPath = () => { throw new Error('must not be called'); };
  ps.writeUserPath = () => { throw new Error('must not be called'); };
  const io = withPath(ttyIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path'], io), 0);
  assert.ok(io.text().includes(`export PATH="${shimDir()}:$PATH"`));
  assert.match(io.text(), /~\/\.bashrc/);
  assert.equal(io.text().includes('등록했습니다.'), false);
});

test('C: without injected PATH access setup path changes nothing and says why', async () => {
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['setup', 'path'], io), 1);
  assert.match(io.text(), /아무것도 바꾸지 않았습니다/);
});

// ---------- first-run offer ----------

const OFFER = 'rapia를 어디서나 쓸 수 있게 PATH에 등록할까요? (yes 입력, 다시 묻지 않으려면 no) ';
const seed = () => upsertSystem({ name: 's', url: 'https://s.example.invalid', client: '100', user: 'u', env: 'qa' }, { allowProtected: true });

test('C: the first terminal-only command asks once before running; yes registers and records done', async () => {
  seed();
  const ps = pathSetup();
  const io = withPath(ttyIo(['yes', 'on']), ps);
  assert.equal(await runCli(['system', 'readonly', 's', 'on'], io), 0);
  assert.ok(io.text().startsWith(OFFER), io.text());
  assert.deepEqual(ps.writes, [`C:\\Tools;C:\\Other;${shimDir()}`]);
  assert.equal(getSetting('pathOffer'), 'done');
  assert.equal(findSystem('s').readOnly, true);
  const next = withPath(ttyIo([]), ps);
  await runCli(['system', 'readonly', 's', 'on'], next);
  assert.equal(next.text().includes(OFFER), false);
});

test('C: no records declined and is not asked again; an empty answer asks again next time', async () => {
  seed();
  const ps = pathSetup();
  const empty = withPath(ttyIo(['']), ps);
  await runCli(['system', 'readonly', 's', 'on'], empty);
  assert.ok(empty.text().includes(OFFER)); assert.equal(getSetting('pathOffer'), undefined); assert.deepEqual(ps.writes, []);
  const no = withPath(ttyIo(['no']), ps);
  await runCli(['system', 'readonly', 's', 'on'], no);
  assert.ok(no.text().includes(OFFER)); assert.equal(getSetting('pathOffer'), 'declined');
  const later = withPath(ttyIo([]), ps);
  await runCli(['system', 'readonly', 's', 'on'], later);
  assert.equal(later.text().includes(OFFER), false); assert.deepEqual(ps.writes, []);
});

test('C: never asked for read-only commands, without a terminal, when the folder is on PATH, or by setup path itself', async () => {
  seed();
  for (const [argv, io, ps] of [
    [['system', 'list'], ttyIo([]), pathSetup()],
    [['doctor'], ttyIo([]), pathSetup()],
    [['system', 'readonly', 's', 'on'], fakeIo([]), pathSetup()],
    [['system', 'readonly', 's', 'on'], ttyIo([]), pathSetup({ processPath: `C:\\Windows;${dataPath('bin')}\\` })],
    [['setup', 'path'], ttyIo(['no']), pathSetup()],
  ]) {
    withPath(io, ps);
    await runCli(argv, io, { doctor: { resolveVsp: async () => ({ error: 'none' }), runOpenwiki: async () => null } });
    assert.equal(io.text().includes(OFFER), false, argv.join(' '));
    assert.deepEqual(ps.writes, [], argv.join(' '));
  }
  setSetting('pathOffer', 'done');
  const io = withPath(ttyIo([]), pathSetup());
  await runCli(['system', 'readonly', 's', 'on'], io);
  assert.equal(io.text().includes(OFFER), false);
});

// ---------- doctor ----------

test('C: doctor reports the PATH registration as a hint, never a failure', async () => {
  ensureShim();
  const base = { resolveVsp: async () => ({ error: 'none' }), runOpenwiki: async () => null, platform: 'win32' };
  const off = await doctorReport({ ...base, processPath: 'C:\\Windows' });
  const line = off.lines.find((l) => l.includes('PATH'));
  assert.ok(line.startsWith('[주의]'), line);
  assert.ok(line.includes(`"${shimCommand('win32')}" setup path`), line);
  const on = await doctorReport({ ...base, processPath: `C:\\Windows;${shimDir()}` });
  assert.ok(on.lines.some((l) => l.startsWith('[OK]') && l.includes('PATH')));
  assert.equal(off.ok, on.ok);
});

test('C: the real PATH writer uses the user Path through .NET by full PowerShell path, never setx or the machine Path', () => {
  const src = fs.readFileSync(new URL('../src/shim.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("[Environment]::GetEnvironmentVariable('Path','User')"));
  assert.ok(src.includes("[Environment]::SetEnvironmentVariable('Path',$v,'User')"));
  assert.ok(src.includes("from './secrets.mjs'") && src.includes('runPowerShell('));
  assert.equal(/setx|Machine/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), false);
  const cli = fs.readFileSync(new URL('../src/cli.mjs', import.meta.url), 'utf8');
  assert.equal(cli.split('realPathSetup()').length, 2); // used once: in the direct-run entry
  assert.ok(cli.slice(cli.indexOf('if (isMainModule(import.meta.url))')).includes('realPathSetup()'));
});
