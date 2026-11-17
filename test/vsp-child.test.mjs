import test from 'node:test';
import assert from 'node:assert/strict';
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
