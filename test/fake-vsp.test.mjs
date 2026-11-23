import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FAKE = fileURLToPath(new URL('../test-support/fake-vsp.mjs', import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fakevsp-'));
const HTML = 'search failed: expected element type <objectReferences> but have <html>';

// Sends the requests, closes stdin, resolves { replies, code, stderr }.
function run(requests, env = {}, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [FAKE, ...args], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ replies: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)), code, stderr: err }));
    child.stdin.on('error', () => {});
    for (const r of requests) child.stdin.write(JSON.stringify(r) + '\n');
    child.stdin.end();
  });
}
const call = (id, name = 'SearchObject', args = { q: 1 }) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } };

test('initialize echoes the protocol version and tools/list returns the default tools', async () => {
  const { replies, code } = await run([init, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'nope' }, call(4)]);
  assert.equal(code, 0);
  assert.deepEqual(replies[0].result, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-vsp', version: '0' } });
  assert.deepEqual(replies[1].result.tools.map((t) => t.name), ['SearchObject', 'GetSource', 'EditSource']);
  assert.deepEqual(replies[1].result.tools[0], { name: 'SearchObject', description: 'SearchObject', inputSchema: { type: 'object', properties: {} } });
  assert.equal(replies[2].error.code, -32601);
  assert.equal(replies[3].result.content[0].text, 'SearchObject ok {"q":1}');
  assert.equal(replies.length, 4);
});

test('FAKE_VSP_TOOLS changes the tool list', async () => {
  const { replies } = await run([{ jsonrpc: '2.0', id: 2, method: 'tools/list' }], { FAKE_VSP_TOOLS: 'a,b' });
  assert.deepEqual(replies[0].result.tools.map((t) => t.name), ['a', 'b']);
});

test('probe-fail answers every call, including the first, with the HTML error', async () => {
  const { replies } = await run([call(1), call(2)], { FAKE_VSP_MODE: 'probe-fail' });
  assert.equal(replies.length, 2);
  for (const r of replies) assert.deepEqual(r.result, { content: [{ type: 'text', text: HTML }], isError: true });
});

test('expired-once fails the second call of the first process only', async () => {
  const state = path.join(tmp(), 'state');
  const env = { FAKE_VSP_MODE: 'expired-once', FAKE_VSP_STATE: state };
  const a = await run([call(1), call(2), call(3)], env);
  assert.equal(a.replies[0].result.isError, undefined);
  assert.equal(a.replies[1].result.isError, true);
  assert.equal(a.replies[2].result.isError, undefined);
  assert.ok(fs.existsSync(state));
  const b = await run([call(1), call(2)], env);
  assert.equal(b.replies.every((r) => !r.result.isError), true);
});

test('crash-on-call exits non-zero on the second call without answering it', async () => {
  const { replies, code } = await run([call(1), call(2)], { FAKE_VSP_MODE: 'crash-on-call' });
  assert.equal(replies.length, 1);
  assert.equal(code, 1);
});

test('exit-at-start writes FAKE_VSP_STDERR to stderr and exits 1', async () => {
  const { replies, code, stderr } = await run([], { FAKE_VSP_MODE: 'exit-at-start', FAKE_VSP_STDERR: 'boom text' });
  assert.equal(code, 1);
  assert.match(stderr, /boom text/);
  assert.equal(replies.length, 0);
});

test('FAKE_VSP_LOG appends argv and only SAP_/VSP_ env, one line per process', async () => {
  const log = path.join(tmp(), 'log.jsonl');
  const env = { FAKE_VSP_LOG: log, SAP_URL: 'https://x.example.invalid', VSP_Z: '1', OTHER_VAR: 'no' };
  await run([], env, ['--mode', 'focused']);
  await run([], env, ['--second']);
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].argv, ['--mode', 'focused']);
  assert.deepEqual(lines[1].argv, ['--second']);
  assert.equal(lines[1].env.SAP_URL, 'https://x.example.invalid');
  assert.equal(lines[1].env.VSP_Z, '1');
  assert.equal('OTHER_VAR' in lines[1].env, false);
  assert.ok(Object.keys(lines[1].env).every((k) => /^(SAP_|VSP_)/i.test(k)));
});
