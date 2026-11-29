import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { harness, cleanupHarnesses, tempDir, text } from '../test-support/harness.mjs';
import { setSetting } from '../src/store.mjs';
import { upsertSystem } from '../src/systems.mjs';
import { ownTools, OWN_TOOLS } from '../src/own-tools.mjs';
import { instructions } from '../src/relay.mjs';
import { MSG } from '../src/guards.mjs';
import { WORK_MSG } from '../src/work-gate.mjs';
import { handleHookEvent, CONNECT_TOOL, READ_OTHER_TOOL } from '../src/consent-hook.mjs';
import { prepareConnection } from '../src/connection.mjs';

const HANGUL = /[가-힣]/;
const HOOK = fileURLToPath(new URL('../src/consent-hook.mjs', import.meta.url));

afterEach(cleanupHarnesses);

const TOOLS = 'SearchObject,GetSource,EditSource,WriteSource,ImportFromFile,Activate,GetTransport,SAP';
const env = () => ({ FAKE_VSP_TOOLS: TOOLS, FAKE_VSP_TRANSPORT_TOOLS: 'EditSource,WriteSource,ImportFromFile' });
const call = (h, name, args = {}) => h.call('tools/call', { name, arguments: args });

/** A relay harness whose display language is English from the first request. */
async function english() {
  const h = await harness(env());
  setSetting('uiLanguage', 'en');
  return h;
}

/** Every string inside a value. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out));
  return out;
}

test('en: tools/list descriptions and initialize instructions are English', async () => {
  const h = await english();
  const init = await h.init();
  const instr = init.result.instructions;
  assert.doesNotMatch(instr, HANGUL);
  assert.ok(instr.includes('Answer the user in English.'));
  const list = await h.call('tools/list', {});
  const own = list.result.tools.filter((x) => x.name.startsWith('rapia_'));
  assert.ok(own.length >= 18);
  for (const tool of own) {
    for (const s of strings(tool.inputSchema).concat(tool.description)) assert.doesNotMatch(s, HANGUL, tool.name);
  }
  // Names and schema structure do not depend on the language.
  const strip = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'description' ? undefined : x)));
  assert.deepEqual(strip(ownTools('en')), strip(ownTools('ko')));
});

test('ko: OWN_TOOLS and instructions are unchanged', () => {
  assert.deepEqual(ownTools('ko'), OWN_TOOLS);
  const ko = instructions('ko');
  assert.ok(ko.startsWith('RAPIA는 등록해 둔 SAP 시스템 가운데 하나에 연결해 vsp의 ABAP 도구를 중계하는 서버입니다. '));
  assert.ok(ko.endsWith('검증 데이터 파일은 rapia_app_file로 옮기세요.'));
  assert.doesNotMatch(instructions('en'), HANGUL);
});

test('en: refusals and status are English', async () => {
  const h = await english();
  await h.init();
  const seen = [];
  const run = async (name, args) => { const r = await call(h, name, args); seen.push(text(r)); return r; };

  // Before any connection.
  assert.equal(text(await run('GetSource', { name: 'X' })), 'No system is connected. List the systems with rapia_systems first, then connect with rapia_connect.');
  await run('rapia_status');
  await run('rapia_systems');
  await run('rapia_setup_status');
  await run('rapia_log', { scope: 'week' });
  await run('rapia_log', { scope: 'all' });
  await run('rapia_cts_create', { description: 'x', package: 'ZP' });
  await run('rapia_work_cts', { transport: 'ABCK900001' });
  await run('rapia_work_app', { none: true, folder: 'a' });
  await run('rapia_work_names', { names: [] });
  await run('rapia_read_other', { system: 'zzz', tool: 'GetSource', reason: 'r' });
  await run('rapia_vsp', { action: 'bogus' });
  await run('rapia_nothing');
  await run('SAP', {});
  await run('DeleteObject', {});
  const bad = await h.call('tools/call', { name: '', arguments: {} });
  seen.push(bad.error.message);
  const worse = await h.call('tools/call', { name: 'rapia_log', arguments: 3 });
  seen.push(worse.error.message);
  const nomethod = await h.call('nothing/here', {});
  seen.push(nomethod.error.message);

  // Connected: status, switch notes, write refusals of the work gate.
  h.addSystem({ name: 'dev one', sid: 'abc', sapUser: 'CB0000000001', transportTarget: '/XXX_ATO/' }, 'pw');
  h.addSystem({ name: 'qa one', sid: 'abe', env: 'qa' }, 'pw');
  await run('rapia_systems');
  await run('rapia_setup_status');
  const connect = await run('rapia_connect', { system: 'dev one' });
  assert.equal(connect.result.isError, undefined);
  await run('rapia_status');
  await run('rapia_work_app', { none: true });
  await run('rapia_status');
  const gate = await call(h, 'EditSource', { object_url: '/x', transport: 'ABCK900001' });
  seen.push(text(gate));
  await run('rapia_work_cts', { transport: 'nonsense' });
  await run('rapia_work_cts', { transport: 'ABCK900001' });
  await run('rapia_work_names', { names: [{ name: 'bad name', type: 'CLAS' }] });
  await run('rapia_work_names', { names: [{ name: 'ZCL_NEW', type: 'CLAS' }] });
  seen.push(text(await call(h, 'EditSource', { object_url: '/x', transport: 'ABCK900002' })));
  seen.push(text(await call(h, 'WriteSource', { name: 'ZCL_OTHER', object_type: 'CLAS', transport: 'ABCK900001' })));
  seen.push(text(await call(h, 'Activate', { object_url: '/x' })));
  await run('rapia_log', { scope: 'all' });
  await run('rapia_read_other', { system: 'qa one', tool: 'SearchObject', arguments: { query: 'x' }, reason: 'r' });
  await run('rapia_system_save', { name: 'dev one', url: 'https://x.example.invalid', password: 'p' });
  await run('rapia_system_save', { name: 'new one', url: 'https://n.example.invalid', client: '100', sid: 'nnn', env: 'dev', auth: 'cookie' });
  await run('rapia_system_save', { name: 'new two', url: 'https://n.example.invalid', client: '100', auth: 'basic' });
  await run('rapia_system_save', { name: 'New  One' });
  await run('rapia_disconnect');
  await run('rapia_status');
  await run('rapia_setup_status');

  for (const s of seen) assert.doesNotMatch(s, HANGUL, s);
  assert.ok(seen.length > 30);
});

test('en: a language change keeps replies in the new language and the restart note is English', async () => {
  const h = await harness(env());
  await h.init();
  assert.match(text(await call(h, 'rapia_ui_language', { language: 'en' })), /English|en/i);
  const r = text(await call(h, 'rapia_status'));
  assert.doesNotMatch(r, HANGUL);
});

test('en: the consent hook asks in English', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-consent-en-'));
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    setSetting('uiLanguage', 'en');
    upsertSystem({ name: 'ACME QA', env: 'qa', url: 'https://q.example.invalid', client: '100', user: 'u' });
    const reasons = [];
    for (const input of [
      { hook_event_name: 'PreToolUse', session_id: 's', prompt_id: 'p', tool_name: CONNECT_TOOL, tool_input: { system: 'ACME QA' } },
      { hook_event_name: 'PreToolUse', session_id: 's', prompt_id: 'p', tool_name: CONNECT_TOOL, tool_input: {} },
      { hook_event_name: 'PreToolUse', session_id: 's', tool_name: READ_OTHER_TOOL, tool_input: { system: 'ACME QA', tool: 'GetSource', reason: 'check' } },
      { hook_event_name: 'PreToolUse', session_id: 's', tool_name: READ_OTHER_TOOL, tool_input: { system: 'ACME QA' } },
    ]) reasons.push(handleHookEvent(input).hookSpecificOutput.permissionDecisionReason);
    for (const r of reasons) { assert.doesNotMatch(r, HANGUL, r); assert.match(r, /^\[RAPIA\]/); }
    // The same through the hook process itself.
    const out = execFileSync(process.execPath, [HOOK], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', prompt_id: 'p', tool_name: CONNECT_TOOL, tool_input: { system: 'ACME QA' } }),
      env: { ...process.env, RAPIA_HOME: home }, encoding: 'utf8',
    });
    const reason = JSON.parse(out).hookSpecificOutput.permissionDecisionReason;
    assert.doesNotMatch(reason, HANGUL);
    assert.match(reason, /ACME QA/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});

test('MSG and WORK_MSG follow the language, the Korean text is the same as before', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-msg-'));
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    assert.equal(MSG.sapRefused, '범용 SAP 도구는 RAPIA에서 사용할 수 없습니다. 개별 도구를 사용하세요.');
    assert.equal(WORK_MSG.ctsMismatch('A', 'B').startsWith('이 호출의 CTS(A)가 이 작업에 정한 CTS(B)와'), true);
    setSetting('uiLanguage', 'en');
    assert.doesNotMatch(MSG.sapRefused, HANGUL);
    assert.doesNotMatch(WORK_MSG.ctsMismatch('A', 'B'), HANGUL);
    assert.doesNotMatch(MSG.cookieExpired('acme', 'f.txt'), HANGUL);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});

test('a missing password is recognised by its error code, not by its text', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-nopw-'));
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    for (const l of ['ko', 'en']) {
      setSetting('uiLanguage', l);
      const { system } = upsertSystem({ name: 'nopw', url: 'https://s.example.invalid', client: '100', user: 'u@example.invalid' });
      await assert.rejects(
        prepareConnection({ system, resolveVsp: async () => ({ path: process.execPath, version: '2.62.1' }) }),
        (e) => (l === 'ko' ? /^비번이 등록되지 않았습니다\. 터미널에서 rapia system set-password/ : /^No password is registered\. /).test(e.message),
      );
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});

test('en: the logged vsp abort reason stays the Korean text, the answer is English', async () => {
  const { createVspTool } = await import('../src/vsp-tool.mjs');
  const { tl } = await import('../src/i18n/index.mjs');
  const home = tempDir();
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    for (const l of ['en', 'ko']) {
      setSetting('uiLanguage', l);
      const events = [];
      const tool = createVspTool({
        fns: { aborted: true, resolve: async () => ({ path: 'x', version: '1.0.0', managed: true }), installVsp: async () => { throw new Error('stopped'); }, updateVsp: async () => { throw new Error('stopped'); }, rollbackVsp: async () => { throw new Error('stopped'); }, dropCache() {} },
        env: {}, log: { event: (type, fields) => events.push({ type, ...fields }) }, checkMs: 10,
        primary: { enqueue: (fn) => fn(), current: null, stop: async () => {} }, secondary: { stopForVspChange: async () => false },
        notifyIfChanged() {}, isEnded: () => false, toolResult: (textValue, isError) => ({ content: [{ type: 'text', text: textValue }], isError }),
      });
      const r = await tool.call({ action: 'update' });
      assert.equal(r.isError, true);
      assert.equal(r.content[0].text, tl(l, 'relay.vspAborted'));
      assert.equal(events.length, 1);
      assert.equal(events[0].reason, '세션이 끝나 내려받기를 멈췄습니다.', l);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});

test('hints come from SAP and vsp text only, never from RAPIA\'s own refusals', async () => {
  const { createCtsCreator } = await import('../src/cts-create.mjs');
  const { createLoginGuard } = await import('../src/primary.mjs');
  const { decorateResult } = await import('../src/guards.mjs');
  const { tl } = await import('../src/i18n/index.mjs');
  const home = tempDir();
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    const { system } = upsertSystem({ name: 'ro', url: 'https://s.example.invalid', client: '100', env: 'dev', auth: 'cookie', cookieFile: path.join(home, 'c.txt'), readOnly: true }, { allowProtected: true });
    fs.writeFileSync(path.join(home, 'c.txt'), 'x');
    const secrets = new Set();
    const redact = (s) => s;
    const log = { event() {} };
    const guard = createLoginGuard({ log, redact });
    const cts = createCtsCreator({ log, env: {}, resolveVsp: async () => ({ path: process.execPath, version: '2.62.1' }), spawnLaunch: async () => { throw new Error('must not start'); }, secrets, redact, guard, isEnded: () => false });
    for (const l of ['en', 'ko']) {
      setSetting('uiLanguage', l);
      // A read-only system: buildLaunch refuses with RAPIA's own text.
      const r = await cts.create(system, { name: 'SAP', arguments: {} }, { ownerUser: 'ABC' });
      assert.equal(r.text, tl(l, 'relay.launchReadOnlyCts'), l);
      const result = { content: [{ type: 'text', text: r.text }], isError: true };
      const shown = decorateResult(result, { tool: 'rapia_cts_create', system, write: true, hint: !r.own });
      assert.equal(shown.content.filter((c) => c.text.startsWith('[RAPIA] Hint') || c.text.includes(tlHint(l))).length, 0, l);
      // The same words from SAP or vsp still get the hint.
      const vsp = decorateResult({ content: [{ type: 'text', text: 'system is read-only' }], isError: true }, { tool: 'rapia_cts_create', system, write: true });
      assert.ok(vsp.content.some((c) => c.text.includes(tlHint(l))), l);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});

function tlHint(l) {
  return l === 'en' ? 'This system is registered as read-only' : '읽기 전용으로 등록';
}

test('CTS creator: every failure RAPIA makes is its own text, only the child\'s answer is not', async () => {
  const { createCtsCreator } = await import('../src/cts-create.mjs');
  const { createLoginGuard } = await import('../src/primary.mjs');
  const { decorateResult } = await import('../src/guards.mjs');
  const { tl } = await import('../src/i18n/index.mjs');
  const home = tempDir();
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    const cookie = path.join(home, 'c.txt');
    const sys = (over) => upsertSystem({ name: over.name, url: 'https://s.example.invalid', client: '100', env: 'dev', ...over }, { allowProtected: true }).system;
    const log = { event() {} };
    const redact = (s) => s;
    const mk = (resolveVsp) => createCtsCreator({ log, env: {}, resolveVsp, spawnLaunch: async () => { throw new Error('read-only: spawn failed'); }, secrets: new Set(), redact, guard: createLoginGuard({ log, redact }), isEnded: () => false });
    const ok = async () => ({ path: process.execPath, version: '2.62.1' });
    for (const l of ['en', 'ko']) {
      setSetting('uiLanguage', l);
      const cases = [];
      fs.writeFileSync(cookie, 'x');
      cases.push([mk(ok), sys({ name: `ro${l}`, auth: 'cookie', cookieFile: cookie, readOnly: true }), tl(l, 'relay.launchReadOnlyCts')]);
      cases.push([mk(ok), sys({ name: `nocookie${l}`, auth: 'cookie', cookieFile: path.join(home, 'none.txt'), readOnly: false, confirmed: true }), null]);
      cases.push([mk(ok), sys({ name: `nopw${l}`, auth: 'basic', user: 'u@example.invalid', readOnly: false, confirmed: true }), null]);
      cases.push([mk(async () => ({ error: 'vsp missing, read-only' })), sys({ name: `novsp${l}`, auth: 'cookie', cookieFile: cookie, readOnly: false, confirmed: true }), 'vsp missing, read-only']);
      for (const [cts, system, exact] of cases) {
        const r = await cts.create(system, { name: 'SAP', arguments: {} }, { ownerUser: 'ABC' });
        assert.equal(r.own, true, `${l} ${system.name}: ${r.text}`);
        if (exact) assert.equal(r.text, exact, `${l} ${system.name}`);
        const shown = decorateResult({ content: [{ type: 'text', text: r.text + ' read-only' }], isError: true }, { tool: 'rapia_cts_create', system, write: true, hint: !r.own });
        assert.equal(shown.content.some((c) => c.text.includes(tlHint(l))), false, `${l} ${system.name}`);
      }
      // A spawn failure carries vsp's own text; it is RAPIA's failure as well, but a result from the child is not own.
      const vspResult = decorateResult({ content: [{ type: 'text', text: 'system is read-only' }], isError: true }, { tool: 'rapia_cts_create', system: cases[0][1], write: true });
      assert.ok(vspResult.content.some((c) => c.text.includes(tlHint(l))), l);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});

test('CTS creator: vsp output in a spawn or request failure keeps its hint', async () => {
  const { createCtsCreator } = await import('../src/cts-create.mjs');
  const { createLoginGuard } = await import('../src/primary.mjs');
  const { decorateResult } = await import('../src/guards.mjs');
  const { tl } = await import('../src/i18n/index.mjs');
  const home = tempDir();
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    const cookie = path.join(home, 'c.txt');
    fs.writeFileSync(cookie, 'x');
    const { system } = upsertSystem({ name: 'rw', url: 'https://s.example.invalid', client: '100', env: 'dev', auth: 'cookie', cookieFile: cookie, readOnly: false, confirmed: true }, { allowProtected: true });
    const log = { event() {} };
    const redact = (s) => s;
    const spawns = {
      spawn: async () => { throw new Error('object is locked by USER1'); },
      request: async () => ({ request: async () => { throw new Error('object is locked by USER1'); }, stop: async () => {}, stderrTail: () => '' }),
    };
    for (const l of ['en', 'ko']) {
      setSetting('uiLanguage', l);
      for (const [kind, spawnLaunch] of Object.entries(spawns)) {
        const cts = createCtsCreator({ log, env: {}, resolveVsp: async () => ({ path: process.execPath, version: '2.62.1' }), spawnLaunch, secrets: new Set(), redact, guard: createLoginGuard({ log, redact }), isEnded: () => false });
        const r = await cts.create(system, { name: 'SAP', arguments: {} }, { ownerUser: 'ABC' });
        assert.match(r.text, /locked by USER1/, `${l} ${kind}`);
        assert.notEqual(r.own, true, `${l} ${kind}`);
        const shown = decorateResult({ content: [{ type: 'text', text: r.text }], isError: true }, { tool: 'rapia_cts_create', system, write: true, hint: !r.own });
        assert.ok(shown.content.some((c) => c.text.includes(tl(l, 'relay.hintLocked'))), `${l} ${kind}`);
      }
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
  }
});
