import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataPath } from '../src/paths.mjs';
import { setSetting } from '../src/store.mjs';
import {
  createLogger, readEvents, formatEvent, pruneLogs, objectOf,
} from '../src/log.mjs';
import { isWriteTool, isDeleteTool, DELETE_EXCEPTIONS } from '../src/guards.mjs';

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
  assert.equal(objectOf({ query: 'Z*' }, 'SearchObject'), 'Z*'); assert.equal(objectOf({ query: 'select * from x' }, 'RunQuery'), ''); assert.equal(objectOf({ query: 'Z*' }), ''); assert.equal(objectOf({ sql: 'select' }), ''); assert.equal(objectOf({ object_url: '', name: 'n' }), 'n'); assert.equal(objectOf({ name: 'x'.repeat(500) }).length, 200);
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

test('createLogger and pruneLogs never throw on a corrupt settings.json', withHome(() => {
  fs.mkdirSync(dataPath(), { recursive: true }); fs.writeFileSync(dataPath('settings.json'), '{ not json');
  let log;
  assert.doesNotThrow(() => { log = createLogger({ session: 'zz' }); });
  assert.doesNotThrow(() => pruneLogs());
  log.event('connect', { system: 's' });
  assert.equal(readEvents().length, 1);
}));

test('scrubbing fails closed when secrets() throws', withHome(() => {
  const log = createLogger({ session: 'zz', secrets: () => { throw new Error('boom'); } });
  log.event('connect_failed', { system: 's', reason: 'PRIVATE-TEXT' });
  const t = fs.readFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), 'utf8');
  assert.equal(t.includes('PRIVATE-TEXT'), false);
  const e = JSON.parse(t.trim());
  assert.equal(e.scrubFailed, true); assert.equal(e.type, 'connect_failed'); assert.equal(e.system, undefined);
}));

test('caller fields cannot override ts, session or type; non-object lines are skipped', withHome(() => {
  const log = createLogger({ session: 'real' });
  log.event('connect', { session: 'fake', type: 'fake', ts: 'x', system: 's' });
  fs.appendFileSync(dataPath('logs', fs.readdirSync(dataPath('logs'))[0]), '[1,2]\n42\nnull\n');
  const ev = readEvents();
  assert.equal(ev.length, 1); assert.equal(ev[0].session, 'real'); assert.equal(ev[0].type, 'connect'); assert.notEqual(ev[0].ts, 'x');
}));

test('tool gates are case-insensitive and fail closed', () => {
  assert.equal(isWriteTool('editsource'), true); assert.equal(isWriteTool('sap'), true); assert.equal(isWriteTool('getsource'), false);
  assert.equal(isWriteTool(undefined), true); assert.equal(isWriteTool(42), true);
  assert.equal(isDeleteTool('DELETEOBJECT'), true); assert.equal(isDeleteTool('deletebreakpoint'), false);
  assert.equal(isDeleteTool(null), true); assert.equal(isDeleteTool('getsource'), false);
  assert.ok(Object.isFrozen(DELETE_EXCEPTIONS));
});

test('formatEvent summarizes each event type', () => {
  const f = (o) => formatEvent({ ts: new Date(2026, 10, 17, 9, 0, 0).toISOString(), session: 'abcd1234', ...o });
  const c = f({ type: 'connect', system: 's', auth: 'basic', readOnly: true, secondary: true, ms: 1200 });
  for (const w of ['basic', '읽기 전용', '보조', '1.2초']) assert.ok(c.includes(w), w);
  assert.ok(f({ type: 'disconnect', system: 's', secondary: true }).includes('보조'));
  const ss = f({ type: 'session_start', rapiaVersion: '1.0.0', vspVersion: '2.3.4' });
  assert.ok(ss.includes('rapia 1.0.0') && ss.includes('vsp 2.3.4'));
  assert.ok(f({ type: 'session_end', rapiaVersion: '1.0.0' }).includes('rapia 1.0.0'));
  assert.ok(f({ type: 'auth_blocked', system: 's', failures: 3 }).includes('연속 실패 3회'));
  assert.ok(f({ type: 'expired', system: 's', retried: true, recovered: true }).includes('재로그인 성공'));
  assert.ok(f({ type: 'expired', system: 's', retried: true, recovered: false }).includes('재로그인 실패'));
  assert.ok(f({ type: 'expired', system: 's', retried: false }).includes('재시도 안 함'));
  const cf = f({ type: 'connect_failed', system: 's', reason: 'bad', authFailure: true });
  assert.ok(cf.includes('bad') && cf.includes('로그인 실패'));
  const to = f({ type: 'timeout', system: 's', tool: 'GetSource', sec: 30 });
  assert.ok(to.includes('GetSource') && to.includes('30초 초과'));
  const tc = f({ type: 'tool_call', system: 's', tool: 'EditSource', secondary: true, blocked: 'readonly' });
  assert.ok(tc.includes('보조') && tc.includes('차단'));
});

test('M13: formatEvent replaces control characters in free-text fields', () => {
  const line = formatEvent({ ts: new Date(2026, 10, 17, 9, 0, 0).toISOString(), session: 'abcd1234', type: 'connect_failed', system: 's\u001b[2J', reason: 'bad\r\nFAKE 09:00:00 [zzzz] connect\u0007\u009b' });
  assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(line), false); assert.ok(line.includes('FAKE'));
});

test('M5: a logKeepDays below 1 or not a finite number keeps 14 days, so current logs are never deleted', withHome(() => {
  fs.mkdirSync(dataPath('logs'), { recursive: true });
  for (const v of [-1, 0, 0.5, 'x', null]) {
    fs.writeFileSync(dataPath('settings.json'), JSON.stringify({ logKeepDays: v }));
    for (const d of ['2026-11-17', '2026-11-10', '2026-10-01']) fs.writeFileSync(dataPath('logs', d + '.log'), '{}\n');
    pruneLogs(undefined, () => new Date(2026, 10, 17));
    assert.deepEqual(fs.readdirSync(dataPath('logs')).sort(), ['2026-11-10.log', '2026-11-17.log'], String(v));
    createLogger({ now: () => new Date(2026, 10, 17) });
    assert.ok(fs.existsSync(dataPath('logs', '2026-11-17.log')), String(v));
  }
}));
