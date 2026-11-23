import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startVspChild } from '../src/vsp-child.mjs';
import { FAKE_VSP } from '../test-support/harness.mjs';

const launch = (env = {}) => ({ command: process.execPath, args: [FAKE_VSP], env: { ...process.env, ...env } });

test('initializes, answers requests by its own ids, and stops', async () => {
  const c = await startVspChild(launch());
  assert.equal(c.alive, true);
  const [a, b] = await Promise.all([
    c.request('tools/call', { name: 'GetSource', arguments: { n: 1 } }),
    c.request('tools/call', { name: 'GetSource', arguments: { n: 2 } }),
  ]);
  assert.equal(a.content[0].text, 'GetSource ok {"n":1}'); assert.equal(b.content[0].text, 'GetSource ok {"n":2}');
  await c.stop();
  assert.equal(c.alive, false);
});

test('rejection codes: rpc for an error response, timeout, exit for a crashed child', async () => {
  const c = await startVspChild(launch({ FAKE_VSP_MODE: 'crash-on-call' }));
  await assert.rejects(c.request('nope', {}), (e) => e.code === 'rpc');
  await c.request('tools/call', { name: 'x', arguments: {} }); // first call is the normal probe answer
  let exitCode;
  const c2 = await startVspChild(launch({ FAKE_VSP_MODE: 'hang' }), { onExit: (code) => { exitCode = code; } });
  await c2.request('tools/call', { name: 'x', arguments: {} });
  await assert.rejects(c2.request('tools/call', { name: 'x', arguments: {} }, 50), (e) => e.code === 'timeout');
  await c2.stop();
  assert.equal(typeof exitCode, 'number');
  await assert.rejects(c.request('tools/call', { name: 'x', arguments: {} }), (e) => e.code === 'exit');
  assert.equal(c.alive, false);
});

test('a child that exits at start is rejected with its redacted stderr tail', async () => {
  await assert.rejects(
    startVspChild(launch({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'x'.repeat(3000) + ' pw=hunter2 end' }), { redact: ['hunter2'] }),
    (e) => {
      assert.equal(e.code, 'exit'); assert.match(e.message, /pw=\*\*\* end/); assert.equal(e.message.includes('hunter2'), false);
      assert.ok(e.message.length < 2200);
      return true;
    },
  );
});

test('a child that exits while a grandchild keeps its pipes open still ends pending requests, once', { timeout: 20000 }, async () => {
  // The grandchild inherits stdout and stderr, so 'close' does not come until it ends; 'exit' must be enough.
  // M12: the grandchild outlives the test unless killed, so a wait for 'close' would hang and fail through the test
  // timeout; no wall-clock bound is needed.
  const script = String.raw`
    const { spawn } = require('node:child_process');
    const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
    require('node:fs').writeFileSync(process.env.GRANDCHILD_PID_FILE, String(g.pid));
    let buf = '';
    process.stdin.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (msg.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
        if (msg.method === 'tools/call') process.exit(3);
      }
    });`;
  const exits = [];
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-gc-')), 'child.cjs');
  fs.writeFileSync(file, script);
  const pidFile = path.join(path.dirname(file), 'grandchild.pid');
  const c = await startVspChild({ command: process.execPath, args: [file], env: { ...process.env, GRANDCHILD_PID_FILE: pidFile } }, { onExit: (code) => exits.push(code) });
  let rejections = 0;
  try {
    await c.request('tools/call', { name: 'x', arguments: {} }).catch((e) => { rejections++; assert.equal(e.code, 'exit'); });
  } finally {
    try { process.kill(Number(fs.readFileSync(pidFile, 'utf8'))); } catch { /* already gone */ }
  }
  assert.equal(rejections, 1); assert.equal(c.alive, false); assert.deepEqual(exits, [3]);
  await assert.rejects(c.request('tools/call', {}), (e) => e.code === 'exit');
  await c.stop();
  assert.deepEqual(exits, [3]);
});

test('M4: the stderr tail is redacted before it is cut, so a password across the cut never shows', async () => {
  const pw = 'Cut-Through-Secret-1234';
  await assert.rejects(
    startVspChild(launch({ FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'start ' + pw + 'x'.repeat(1990) }), { redact: [pw] }),
    (e) => {
      assert.equal(e.message.includes(pw.slice(14)), false); assert.equal(e.stderrTail.includes(pw.slice(14)), false);
      assert.ok(e.stderrTail.length <= 2000);
      return true;
    },
  );
});
