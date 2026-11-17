import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataPath } from '../src/paths.mjs';
import { setSetting } from '../src/store.mjs';
import {
  createLogger, readEvents, formatEvent, pruneLogs, objectOf, isWriteTool, isDeleteTool, DELETE_EXCEPTIONS,
} from '../src/log.mjs';

function withHome(fn) {
  return () => {
    const prev = process.env.RAPIA_HOME;
    process.env.RAPIA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-log-'));
    try { fn(); } finally {
      fs.rmSync(process.env.RAPIA_HOME, { recursive: true, force: true });
      if (prev === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = prev;
    }
  };
}

test('event appends one JSON line with ts, session and type to the dated file', withHome(() => {
  const log = createLogger({ session: 'abcd1234', now: () => new Date(2026, 10, 17, 9, 5, 0) }); log.event('connect', { system: 'acme (dev)', ms: 1200 });
  const e = JSON.parse(fs.readFileSync(dataPath('logs', '2026-11-17.log'), 'utf8').trim().split('\n')[0]);
  assert.equal(e.type, 'connect'); assert.equal(e.session, 'abcd1234'); assert.equal(e.system, 'acme (dev)'); assert.ok(e.ts);
}));

test('registered secrets are replaced with *** wherever they appear', withHome(() => {
  const log = createLogger({ secrets: () => ['Sup3r-Secret!', ''] });
  log.event('connect_failed', { system: 's', reason: 'login failed for Sup3r-Secret!', stderrTail: 'x Sup3r-Secret! y' });
  const t = fs.readFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), 'utf8');
  assert.equal(t.includes('Sup3r-Secret!'), false); assert.ok(t.includes('***'));
}));

test('secrets containing a quote and a backslash are scrubbed in raw and JSON-escaped form', withHome(() => {
  const secret = 'pa"ss\\word';
  const log = createLogger({ secrets: () => [secret] });
  log.event('connect_failed', { system: 's', reason: 'bad ' + secret });
  const t = fs.readFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), 'utf8');
  assert.equal(t.includes(JSON.stringify(secret).slice(1, -1)), false);
  assert.equal(t.includes(secret), false);
  assert.equal(t.includes('word'), false);
  assert.ok(t.includes('***'));
  assert.doesNotThrow(() => JSON.parse(t.trim()));
}));

test('event never throws when the log folder cannot be written', withHome(() => {
  fs.mkdirSync(dataPath(), { recursive: true }); fs.writeFileSync(dataPath('logs'), 'not a folder');
  assert.doesNotThrow(() => createLogger().event('connect', { system: 's' }));
}));

test('verbose follows the setting or RAPIA_LOG=debug', withHome(() => {
  assert.equal(createLogger({ env: {} }).verbose, false);
  assert.equal(createLogger({ env: { RAPIA_LOG: 'debug' } }).verbose, true);
  setSetting('verboseLog', true);
  assert.equal(createLogger({ env: {} }).verbose, true);
}));

test('readEvents filters by system, errors and writes, and skips bad lines', withHome(() => {
  const log = createLogger({ session: 's1' });
  log.event('tool_call', { system: 'a', tool: 'GetSource', write: false, ok: true }); log.event('tool_call', { system: 'a', tool: 'EditSource', write: true, ok: true });
  log.event('tool_call', { system: 'b', tool: 'SearchObject', write: false, ok: false });
  fs.appendFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), 'garbage\n');
  assert.equal(readEvents({ system: 'a' }).length, 2); assert.deepEqual(readEvents({ writesOnly: true }).map((e) => e.tool), ['EditSource']);
  assert.deepEqual(readEvents({ errorsOnly: true }).map((e) => e.tool), ['SearchObject']);
}));

test('readEvents applies limit to the most recent events, in time order', withHome(() => {
  const log = createLogger({ session: 's1' });
  for (let i = 0; i < 5; i++) log.event('tool_call', { system: 'a', tool: 'T' + i, ok: true });
  assert.deepEqual(readEvents({ limit: 2 }).map((e) => e.tool), ['T3', 'T4']);
}));

test('errorsOnly also includes connect_failed, child_exit, expired, auth_blocked and timeout', withHome(() => {
  const log = createLogger(); for (const t of ['connect_failed', 'child_exit', 'expired', 'auth_blocked', 'timeout', 'connect']) log.event(t, { system: 's' });
  assert.deepEqual(readEvents({ errorsOnly: true }).map((e) => e.type), ['connect_failed', 'child_exit', 'expired', 'auth_blocked', 'timeout']);
}));

test('pruneLogs deletes files older than keepDays and keeps the rest', withHome(() => {
  fs.mkdirSync(dataPath('logs'), { recursive: true }); for (const d of ['2026-10-01', '2026-11-03', '2026-11-17']) fs.writeFileSync(dataPath('logs', d + '.log'), '{}\n');
  fs.writeFileSync(dataPath('logs', 'notes.txt'), 'keep');
  assert.equal(pruneLogs(14, () => new Date(2026, 10, 17)), 1); assert.deepEqual(fs.readdirSync(dataPath('logs')).sort(), ['2026-11-03.log', '2026-11-17.log', 'notes.txt']);
}));

test('objectOf picks the target and caps length; isWriteTool by prefix', () => {
  assert.equal(objectOf({ object_url: '/sap/bc/adt/oo/classes/zcl_x', source: 'long code' }), '/sap/bc/adt/oo/classes/zcl_x');
  assert.equal(objectOf({ query: 'Z*' }), 'Z*'); assert.equal(objectOf({ sql: 'select' }), ''); assert.equal(objectOf({ name: 'x'.repeat(500) }).length, 200);
  assert.equal(isWriteTool('EditSource'), true); assert.equal(isWriteTool('Activate'), true); assert.equal(isWriteTool('SAP'), true);
  assert.equal(isWriteTool('GetSource'), false); assert.equal(isWriteTool('SearchObject'), false); assert.equal(isWriteTool('RunQuery'), false);
});

test('isDeleteTool matches Delete prefix except listed exceptions', () => {
  assert.deepEqual(DELETE_EXCEPTIONS, ['DeleteBreakpoint']);
  assert.equal(isDeleteTool('DeleteObject'), true); assert.equal(isDeleteTool('DeleteBreakpoint'), false);
  assert.equal(isDeleteTool('EditSource'), false); assert.equal(isDeleteTool('GetSource'), false);
});

test('formatEvent renders a readable line', () => {
  const s = formatEvent({ ts: new Date(2026, 10, 17, 9, 5, 7).toISOString(), session: 'abcd1234', type: 'tool_call', system: 'acme (dev)', tool: 'EditSource', object: 'ZCL_X', write: true, ok: true, ms: 840 });
  assert.match(s, /^09:05:07 \[abcd\] tool_call acme \(dev\) /); assert.ok(s.includes('EditSource')); assert.ok(s.includes('ZCL_X'));
  assert.ok(s.includes('쓰기')); assert.ok(s.includes('0.8초')); assert.equal(s.includes('실패'), false);
  assert.ok(formatEvent({ ts: new Date().toISOString(), session: 'abcd1234', type: 'tool_call', tool: 'X', ok: false }).includes('실패'));
});
