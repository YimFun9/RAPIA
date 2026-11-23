// H: the progress indicator of the terminal command (withProgress) and where the command uses it.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { withProgress, width } from '../src/progress.mjs';
import { runCli } from '../src/cli.mjs';
import { upsertSystem } from '../src/systems.mjs';
import { manualTimers, ttyIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-progress-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

function out(isTTY) {
  const writes = [];
  const output = new Writable({ write(c, _e, cb) { writes.push(c.toString()); cb(); } });
  if (isTTY) output.isTTY = true;
  return { output, writes, text: () => writes.join('') };
}

test('H: a fast step shows nothing and leaves no timer', async () => {
  for (const tty of [true, false]) {
    const o = out(tty);
    const timers = manualTimers();
    assert.equal(await withProgress({ output: o.output, timers }, '점검하는 중', async () => 7), 7);
    assert.equal(o.text(), '');
    assert.equal(timers.pending(), 0);
    assert.equal(timers.created[0].ms, 300);
    assert.ok(timers.created.every((h) => h.unrefd));
  }
});

test('H: a slow step on a terminal animates the dots on one line and clears the line at the end', async () => {
  const o = out(true);
  const timers = manualTimers();
  const r = await withProgress({ output: o.output, timers }, 'PATH에 등록하는 중', async () => {
    timers.tick(); // 300 ms: first frame, the animation starts
    for (let i = 0; i < 4; i++) timers.tick();
    return 'ok';
  });
  assert.equal(r, 'ok');
  const L = 'PATH에 등록하는 중';
  assert.deepEqual(o.writes.slice(0, 5), [`\r${L}   `, `\r${L}.  `, `\r${L}.. `, `\r${L}...`, `\r${L}   `]);
  const last = o.writes[o.writes.length - 1];
  assert.match(last, /^\r +\r$/);
  assert.ok(last.length - 2 >= 4 + 2 * 7 + 3); // wide characters count twice
  assert.equal(o.text().includes('\n'), false);
  assert.equal(timers.pending(), 0);
  assert.ok(timers.created.every((h) => h.unrefd));
  assert.equal(timers.created.find((h) => h.repeat).ms, 300);
});

test('H: a slow step elsewhere prints the label once as a plain line, without control characters', async () => {
  const o = out(false);
  const timers = manualTimers();
  await withProgress({ output: o.output, timers }, 'vsp를 내려받는 중', async () => { timers.tick(); timers.tick(); timers.tick(); });
  assert.equal(o.text(), 'vsp를 내려받는 중\n');
  assert.equal(timers.pending(), 0);
});

test('H: an exception in the step clears the line and timers and is rethrown', async () => {
  const o = out(true);
  const timers = manualTimers();
  const boom = new Error('boom');
  await assert.rejects(withProgress({ output: o.output, timers }, '점검하는 중', async () => { timers.tick(); throw boom; }), (e) => e === boom);
  assert.match(o.writes[o.writes.length - 1], /^\r +\r$/);
  assert.equal(timers.pending(), 0);
  // A sync throw too.
  await assert.rejects(withProgress({ output: o.output, timers }, 'x', () => { throw boom; }), (e) => e === boom);
  assert.equal(timers.pending(), 0);
});

// ---------- where the command uses it ----------

test('H: setup path shows its label while the registry step is slow', async () => {
  const io = ttyIo(['yes']);
  io.pathSetup = {
    platform: 'win32', processPath: 'C:\\Windows', env: {},
    readUserPath: () => ({ value: 'C:\\Tools', kind: 'String' }),
    writeUserPath: async () => { io.timers.tick(); return {}; },
    broadcast: () => {},
  };
  assert.equal(await runCli(['setup', 'path'], io), 0);
  assert.ok(io.text().includes('PATH에 등록하는 중\n'), io.text());
  const rm = ttyIo(['yes']);
  rm.pathSetup = { ...io.pathSetup, readUserPath: () => { rm.timers.tick(); return { value: `C:\\Tools;${path.join(process.env.RAPIA_HOME, 'bin')}`, kind: 'String' }; } };
  assert.equal(await runCli(['setup', 'path', '--remove'], rm), 0);
  assert.ok(rm.text().includes('PATH에서 빼는 중\n'), rm.text());
});

test('H: vsp install shows its label while the download is slow', async () => {
  const io = ttyIo(['yes']);
  const fetch = async () => { io.timers.tick(); throw new Error('network down'); };
  assert.equal(await runCli(['vsp', 'install'], io, { vsp: { fetch, runVersion: async () => null, env: { ...process.env, RAPIA_VSP_PATH: '' } } }), 1);
  assert.ok(io.text().includes('vsp를 내려받는 중\n'), io.text());
});

test('H: rapia doctor shows its label while a check is slow', async () => {
  const io = ttyIo([]);
  const resolveVsp = async () => { io.timers.tick(); return { error: 'none' }; };
  await runCli(['doctor'], io, { doctor: { resolveVsp, runOpenwiki: async () => null } });
  assert.ok(io.text().startsWith('점검하는 중\n'), io.text());
});

test('H: saving a password shows its label while the store is slow', async () => {
  const s = upsertSystem({ name: 'pw', url: 'https://pw.example.invalid', client: '100', user: 'u', env: 'qa' }, { allowProtected: true }).system;
  const io = ttyIo(['Secret-1', 'Secret-1']);
  const saved = [];
  const setSecret = async (id, value) => { io.timers.tick(); saved.push(id); assert.equal(typeof value, 'string'); };
  assert.equal(await runCli(['system', 'set-password', 'pw'], io, { setSecret }), 0);
  assert.deepEqual(saved, [s.id]);
  assert.ok(io.text().includes('비밀번호를 저장하는 중\n'), io.text());
  assert.equal(io.text().includes('Secret-1'), false);
});

test('review 2: width counts two columns only for Hangul, CJK and full-width forms', () => {
  assert.equal(width('abc'), 3);
  assert.equal(width('\u1100\u115F'), 4); assert.equal(width('\u1160'), 1);
  assert.equal(width('\uAC00\uD7A3'), 4); assert.equal(width('\u4E00'), 2); assert.equal(width('\u2E80\uA4CF'), 4);
  assert.equal(width('\uF900\uFAFF\uFE30\uFE4F\uFF00\uFF60\uFFE0\uFFE6'), 16);
  // An en dash, an arrow and an ellipsis take one column in a Korean console.
  assert.equal(width('\u2013\u2192\u2026'), 3); assert.equal(width('\uFF61\uFFE7\uA4D0\uD7A4'), 4);
});
