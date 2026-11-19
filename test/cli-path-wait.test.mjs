// 0.3.1: setup path says it is busy, does not wait for the settings broadcast, drops keys typed while busy,
// gives editor-aware guidance, reads the registry for the PATH line, and prints PowerShell-safe full-path commands.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { runCli } from '../src/cli.mjs';
import { getSetting } from '../src/store.mjs';
import { upsertSystem } from '../src/systems.mjs';
import { doctorReport } from '../src/doctor.mjs';
import { ask } from '../src/prompt.mjs';
import {
  shimDir, shimCommand, ensureShim, buildWriteUserPathScript, buildBroadcastScript, runPathBroadcast, realPathSetup,
  pasteCommand,
} from '../src/shim.mjs';
import { ttyIo, scriptedTty } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-cli-wait-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

/** Injected PATH access (Windows unless told otherwise); onWrite runs inside the slow write step. */
function pathSetup({ user = 'C:\\Tools', processPath = 'C:\\Windows', platform = 'win32', onRead, onWrite } = {}) {
  const ps = {
    platform, processPath, env: {}, user, writes: [], broadcasts: 0, reads: 0,
    readUserPath: () => { ps.reads++; if (onRead) onRead(); if (ps.user === null) throw new Error('cannot read'); return { value: ps.user, kind: 'ExpandString' }; },
    writeUserPath: (v) => { if (onWrite) onWrite(); ps.writes.push(v); ps.user = v; return {}; },
    broadcast: () => { ps.broadcasts++; },
  };
  return ps;
}
const withPath = (io, ps) => Object.assign(io, { pathSetup: ps });

// ---------- A (replaced by the progress indicator H) ----------

test('0.3.1 A: the registry step shows its progress label before it ends; no static key warning is printed', async () => {
  let seenAtWrite = null;
  const io = ttyIo(['yes']);
  io.pathSetup = pathSetup({ onRead: () => io.timers.tick(), onWrite: () => { seenAtWrite = io.text(); } });
  assert.equal(await runCli(['setup', 'path'], io), 0);
  assert.ok(seenAtWrite.includes('PATH에 등록하는 중\n'), seenAtWrite);
  assert.ok(io.text().indexOf('PATH에 등록하는 중') < io.text().indexOf('등록했습니다.'));
  assert.equal(io.text().includes('키를 누르지 마세요'), false);
  let removeSeen = null;
  const io2 = ttyIo(['yes']);
  io2.pathSetup = pathSetup({ user: `C:\\Tools;${shimDir()}`, onRead: () => io2.timers.tick(), onWrite: () => { removeSeen = io2.text(); } });
  assert.equal(await runCli(['setup', 'path', '--remove'], io2), 0);
  assert.ok(removeSeen.includes('PATH에서 빼는 중\n'), removeSeen);
  assert.equal(io2.text().includes('키를 누르지 마세요'), false);
});

// ---------- B ----------

test('0.3.1 B: the synchronous write script no longer broadcasts; the broadcast script sets and removes the throwaway variable', () => {
  const write = buildWriteUserPathScript();
  assert.equal(write.includes('RAPIA_PATH_REFRESH'), false);
  assert.equal(/SetEnvironmentVariable/.test(write), false);
  assert.ok(write.includes("Set-ItemProperty -LiteralPath 'HKCU:\\Environment' -Name Path -Value $v -Type $kind"));
  const b = buildBroadcastScript();
  assert.ok(b.includes("SetEnvironmentVariable('RAPIA_PATH_REFRESH','1','User')"));
  assert.ok(b.includes("SetEnvironmentVariable('RAPIA_PATH_REFRESH',$null,'User')"));
  assert.equal(/setx|Machine|HKLM|SetEnvironmentVariable\('Path'/i.test(b), false);
  assert.ok(b.startsWith("$ErrorActionPreference='Stop';") && b.endsWith("[Console]::Out.Write('OK')"));
  assert.equal(/try\{|catch/.test(b), false); // a failure must be seen, not swallowed
});

test('0.3.5: runPathBroadcast runs the broadcast script and waits for it; anything but OK is a failure', async () => {
  const calls = [];
  const order = [];
  const run = async (script, input) => { calls.push({ script, input }); await new Promise((r) => setTimeout(r, 20)); order.push('ended'); return 'OK'; };
  await runPathBroadcast(run); order.push('returned');
  assert.deepEqual(order, ['ended', 'returned']);
  assert.deepEqual(calls, [{ script: buildBroadcastScript(), input: '' }]);
  await assert.rejects(runPathBroadcast(async () => ''), /변경을 알리지 못했습니다/);
  await assert.rejects(runPathBroadcast(async () => { throw new Error('변경을 알리지 못했습니다.'); }), /변경을 알리지 못했습니다/);
  const real = realPathSetup();
  if (process.platform === 'win32') assert.equal(typeof real.broadcast, 'function');
  else assert.equal(real.broadcast, null);
});

test('0.3.5: setup path waits for the broadcast under its own progress label before it says it is registered', async () => {
  const ps = pathSetup();
  const seen = [];
  const io = withPath(ttyIo(['yes']), ps);
  ps.broadcast = async () => { io.timers.tick(); seen.push(io.text().includes('등록했습니다.')); ps.broadcasts++; };
  assert.equal(await runCli(['setup', 'path'], io), 0);
  assert.deepEqual(seen, [false]); // the result line comes after the broadcast ended
  assert.ok(io.text().includes('실행 중인 프로그램에 알리는 중 (20초쯤 걸릴 수 있습니다)'));
  assert.equal(io.text().includes('로그아웃'), false);
});

test('setup path broadcasts once after a write, never when nothing changed; a failed broadcast keeps the registration and says so', async () => {
  const ps = pathSetup();
  const io = withPath(ttyIo(['yes']), ps);
  assert.equal(await runCli(['setup', 'path'], io), 0);
  assert.equal(ps.broadcasts, 1);
  assert.equal(io.text().includes('로그아웃'), false);
  assert.equal(await runCli(['setup', 'path'], withPath(ttyIo(['yes']), ps)), 0);
  assert.equal(ps.broadcasts, 1); // already there: no write, no broadcast
  const bad = pathSetup();
  bad.broadcast = () => { throw new Error('boom'); };
  const io2 = withPath(ttyIo(['yes']), bad);
  assert.equal(await runCli(['setup', 'path'], io2), 0);
  assert.ok(io2.text().includes('등록했습니다.'));
  assert.ok(io2.text().includes('Windows에서 로그아웃했다가 다시 로그인하세요.'));
  assert.equal(bad.writes.length, 1);
  assert.equal(getSetting('pathOffer'), 'done');
});

// ---------- C ----------

test('0.3.1 C: an Enter pressed during the registration does not answer the next question of the command', async () => {
  upsertSystem({ name: 'alpha', url: 'https://a.example.invalid', client: '100', user: 'u', env: 'qa' }, { allowProtected: true });
  const io = scriptedTty(['yes', '1', 'beta', '']);
  // The user presses Enter while the slow registry write runs.
  io.pathSetup = pathSetup({ onWrite: () => io.type('\r\n') });
  const code = await runCli(['system', 'edit'], io);
  const t = io.text();
  assert.ok(t.includes('등록했습니다.'), t);
  assert.equal(t.includes('취소했습니다'), false, t);
  assert.ok(t.includes('바꿀 항목 번호 (끝내려면 Enter): '), t);
  assert.equal(code, 0, t);
});

/** A tty-like input whose keys arrive when the test types them, and a fake clock. */
function ttyPrompt({ discard } = {}) {
  const input = new PassThrough();
  input.isTTY = true;
  let text = '';
  const output = new Writable({ write(c, _e, cb) { text += c.toString(); cb(); } });
  let now = 1000;
  const io = { input, output, now: () => now, text: () => text };
  if (discard) io.discardPending = discard;
  return { io, input, advance: (ms) => { now += ms; } };
}

test('0.3.1 C: before a question that follows more than 300 ms without reading, keys typed meanwhile are dropped', async () => {
  const { io, input, advance } = ttyPrompt();
  const first = ask('a: ', io);
  setTimeout(() => input.write('one\n'), 120); // typed after the question appears (the first question also discards)
  assert.equal(await first, 'one');
  // Quick next question: what is already typed is kept (typing ahead between quick questions works).
  input.write('two\n');
  advance(100);
  assert.equal(await ask('b: ', io), 'two');
  // Slow step: an Enter typed meanwhile is dropped; the real answer typed after the question is used.
  input.write('\r\n');
  advance(1500);
  const third = ask('c: ', io);
  setTimeout(() => input.write('three\n'), 120);
  assert.equal(await third, 'three');
});

test('0.3.1 C: the discard step is injectable through io and is not used for a non-terminal input', async () => {
  let called = 0;
  const { io, input, advance } = ttyPrompt({ discard: async () => { called++; } });
  input.write('x\n');
  advance(1000);
  assert.equal(await ask('q: ', io), 'x'); // the injected step decides what is dropped
  assert.equal(called, 1);
  const plain = new PassThrough();
  plain.write('kept\n');
  let used = 0;
  const out = new Writable({ write(_c, _e, cb) { cb(); } });
  assert.equal(await ask('q: ', { input: plain, output: out, now: () => 1e9, discardPending: async () => { used++; } }), 'kept');
  assert.equal(used, 0);
});

// ---------- D ----------

test('0.3.1 D: Windows success text says how to use it now and that editor terminals need an editor restart; removal text', async () => {
  const io = withPath(ttyIo(['yes']), pathSetup());
  assert.equal(await runCli(['setup', 'path'], io), 0);
  const dir = shimDir();
  assert.ok(io.text().includes([
    '등록했습니다.',
    `- 지금 이 터미널에서 바로 쓰려면: $env:Path += ";${dir}"   (cmd에서는: set "PATH=%PATH%;${dir}")`,
    '- 그 밖에는 터미널 프로그램을 새로 열면 됩니다. 에디터(Cursor, VS Code) 안의 터미널은 에디터를 완전히 종료했다가 다시 켜야 적용됩니다.',
  ].join('\n') + '\n'), io.text());
  assert.equal(io.text().includes('터미널을 새로 열면 rapia만 입력해도 됩니다.'), false);
  const rm = withPath(ttyIo(['yes']), pathSetup({ user: `C:\\Tools;${dir}` }));
  assert.equal(await runCli(['setup', 'path', '--remove'], rm), 0);
  assert.ok(rm.text().includes('뺐습니다. 이미 열려 있는 터미널에는 남아 있습니다.\n'), rm.text());
  const posix = withPath(ttyIo(['yes']), pathSetup({ platform: 'linux', processPath: '/usr/bin' }));
  assert.equal(await runCli(['setup', 'path'], posix), 0);
  assert.ok(posix.text().includes('넣은 뒤 터미널을 새로 열면 rapia만 입력해도 됩니다.'));
  assert.equal(posix.text().includes('$env:Path'), false);
});

// ---------- E ----------

const doctorBase = { resolveVsp: async () => ({ error: 'none' }), runOpenwiki: async () => null };

test('0.3.1 E: doctor judges PATH from the registry when the process PATH lacks the folder; a read failure falls back', async () => {
  ensureShim();
  const reg = await doctorReport({ ...doctorBase, platform: 'win32', processPath: 'C:\\Windows', readUserPath: () => ({ value: `C:\\A;${shimDir()}`, kind: 'String' }) });
  assert.ok(reg.lines.includes('[OK] PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)'), reg.lines.join('\n'));
  const fail = await doctorReport({ ...doctorBase, platform: 'win32', processPath: 'C:\\Windows', readUserPath: () => { throw new Error('x'); } });
  assert.ok(fail.lines.some((l) => l.startsWith('[주의] PATH 등록: 안 됨')));
  const absent = await doctorReport({ ...doctorBase, platform: 'win32', processPath: 'C:\\Windows', readUserPath: () => ({ value: 'C:\\A', kind: 'String' }) });
  assert.ok(absent.lines.some((l) => l.startsWith('[주의] PATH 등록: 안 됨')));
  let read = 0;
  const onPath = await doctorReport({ ...doctorBase, platform: 'win32', processPath: `C:\\Windows;${shimDir()}`, readUserPath: () => { read++; return null; } });
  assert.ok(onPath.lines.some((l) => l.startsWith('[OK] PATH 등록: 됨 (')));
  assert.equal(read, 0); // the process PATH is enough
  // rapia doctor passes the injected reader.
  const io = withPath(ttyIo([]), pathSetup({ user: `C:\\A;${shimDir()}` }));
  await runCli(['doctor'], io, { doctor: doctorBase });
  assert.ok(io.text().includes('[OK] PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)'), io.text());
});

test('0.3.1 E: the first-run offer is not asked when the registry already has the folder, and done is recorded', async () => {
  upsertSystem({ name: 's', url: 'https://s.example.invalid', client: '100', user: 'u', env: 'qa' }, { allowProtected: true });
  const ps = pathSetup({ user: `C:\\Tools;${shimDir()}` });
  const io = withPath(ttyIo(['on']), ps);
  assert.equal(await runCli(['system', 'readonly', 's', 'on'], io), 0);
  assert.equal(io.text().includes('PATH에 등록할까요?'), false, io.text());
  assert.equal(getSetting('pathOffer'), 'done');
  assert.deepEqual(ps.writes, []);
});

// ---------- F ----------

test('0.3.1 F: a full-path command for the user is "& \\"<path>\\" <args>" on Windows and "\\"<path>\\" <args>" elsewhere', async () => {
  assert.equal(pasteCommand('C:\\x\\rapia.cmd', 'setup path', 'win32'), '& "C:\\x\\rapia.cmd" setup path');
  assert.equal(pasteCommand('/home/x/.rapia/bin/rapia', 'setup path', 'linux'), '"/home/x/.rapia/bin/rapia" setup path');
  ensureShim();
  const win = await doctorReport({ ...doctorBase, platform: 'win32', processPath: 'C:\\Windows' });
  assert.ok(win.lines.some((l) => l.includes(`터미널에서 & "${shimCommand('win32')}" setup path`)), win.lines.join('\n'));
  const lin = await doctorReport({ ...doctorBase, platform: 'linux', processPath: '/usr/bin' });
  const line = lin.lines.find((l) => l.includes('PATH 등록'));
  assert.ok(line.includes(`터미널에서 "${shimCommand('linux')}" setup path`), line);
  assert.equal(line.includes('& "'), false);
});
