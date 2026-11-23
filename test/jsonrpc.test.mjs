import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createLineReader, writeMessage } from '../src/jsonrpc.mjs';

test('one message split across chunks', () => {
  const got = [];
  const r = createLineReader((m) => got.push(m));
  const s = Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
  r.push(s.subarray(0, 7));
  r.push(s.subarray(7));
  assert.deepEqual(got, [{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
});

test('two messages in one chunk, CRLF tolerated, blank lines ignored', () => {
  const got = [];
  const r = createLineReader((m) => got.push(m));
  r.push(Buffer.from('{"id":1}\r\n\n{"id":2}\n'));
  assert.deepEqual(got, [{ id: 1 }, { id: 2 }]);
});

test('multibyte character split at chunk boundary', () => {
  const got = [];
  const r = createLineReader((m) => got.push(m));
  const s = Buffer.from('{"t":"한글"}\n');
  const cut = s.indexOf(Buffer.from('글')) + 1;
  r.push(s.subarray(0, cut));
  r.push(s.subarray(cut));
  assert.deepEqual(got, [{ t: '한글' }]);
});

test('5 MB single line', () => {
  const got = [];
  const r = createLineReader((m) => got.push(m));
  const big = 'x'.repeat(5 * 1024 * 1024);
  const s = Buffer.from(JSON.stringify({ t: big }) + '\n');
  for (let i = 0; i < s.length; i += 65536) r.push(s.subarray(i, i + 65536));
  assert.equal(got[0].t.length, big.length);
});

test('bad line is reported and reading continues', () => {
  const got = [];
  const bad = [];
  const r = createLineReader((m) => got.push(m), (l) => bad.push(l));
  r.push(Buffer.from('not json\n{"id":3}\n'));
  assert.deepEqual(bad, ['not json']);
  assert.deepEqual(got, [{ id: 3 }]);
});

test('writeMessage writes one JSON line', () => {
  const out = new PassThrough();
  writeMessage(out, { id: 1, t: '한글' });
  assert.equal(out.read().toString('utf8'), '{"id":1,"t":"한글"}\n');
});

test('a throwing handler does not drop later lines in the same chunk; push rethrows', () => {
  const got = [];
  const boom = new Error('boom');
  const r = createLineReader((m) => {
    if (m.id === 1) throw boom;
    got.push(m);
  });
  assert.throws(() => r.push(Buffer.from('{"id":1}\n{"id":2}\n')), (e) => e === boom);
  assert.deepEqual(got, [{ id: 2 }]);
});

test('after a throw, a trailing partial line is completed by the next push', () => {
  const got = [];
  const r = createLineReader((m) => {
    if (m.id === 1) throw new Error('boom');
    got.push(m);
  });
  assert.throws(() => r.push(Buffer.from('{"id":1}\n{"id":2,"t":')), /boom/);
  r.push(Buffer.from('"x"}\n'));
  assert.deepEqual(got, [{ id: 2, t: 'x' }]);
});
