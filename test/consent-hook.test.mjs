import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { upsertSystem } from '../src/systems.mjs';
import { handleHookEvent, consentDir, CONNECT_TOOL, READ_OTHER_TOOL } from '../src/consent-hook.mjs';

const HOOK = fileURLToPath(new URL('../src/consent-hook.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

let saved;
test.beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-consent-'));
  upsertSystem({ name: 'ACME Dev', url: 'https://d.example.invalid', client: '080', user: 'u' });
  upsertSystem({ name: 'ACME QA', env: 'qa', url: 'https://q.example.invalid', client: '100', user: 'u' });
});
test.afterEach(() => {
  fs.rmSync(process.env.RAPIA_HOME, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

const S = 'sess-1';
const expansion = (args, promptId = 'p1', extra = {}) => handleHookEvent({
  hook_event_name: 'UserPromptExpansion', session_id: S, prompt_id: promptId, expansion_type: 'slash_command',
  command_name: 'rapia:connect', command_args: args, command_source: 'plugin', ...extra,
});
const pre = (tool, toolInput, promptId = 'p1', session = S) => handleHookEvent({
  hook_event_name: 'PreToolUse', session_id: session, prompt_id: promptId, tool_name: tool, tool_input: toolInput,
});
const post = (toolInput, session = S) => handleHookEvent({
  hook_event_name: 'PostToolUse', session_id: session, tool_name: READ_OTHER_TOOL, tool_input: toolInput,
});
const decision = (out) => out?.hookSpecificOutput?.permissionDecision ?? null;

test('connect typed by the user as /rapia:connect passes for that prompt only, by number or by name', () => {
  expansion('2');
  assert.equal(pre(CONNECT_TOOL, { system: '2' }), null);
  assert.equal(pre(CONNECT_TOOL, { system: 'acme qa' }), null); // same system, other spelling
  assert.equal(decision(pre(CONNECT_TOOL, { system: '2' }, 'p2')), 'ask'); // a later prompt
  assert.equal(decision(pre(CONNECT_TOOL, { system: '1' })), 'ask'); // another system than typed
  assert.equal(decision(pre(CONNECT_TOOL, { system: '2' }, 'p1', 'other-session')), 'ask');
});

test('connect without a typed command asks, and the prompt names the system', () => {
  const out = pre(CONNECT_TOOL, { system: '2' });
  assert.equal(decision(out), 'ask');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /"ACME QA"/);
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
});

test('only a plugin /rapia:connect expansion counts: other commands and sources are ignored', () => {
  expansion('2', 'p1', { command_name: 'rapia:list' });
  expansion('2', 'p1', { command_source: 'user' });
  assert.equal(decision(pre(CONNECT_TOOL, { system: '2' })), 'ask');
});

test('connect without a prompt id never passes', () => {
  expansion('2', null); // a default parameter would turn undefined into 'p1'
  assert.equal(decision(pre(CONNECT_TOOL, { system: '2' }, null)), 'ask');
});

test('read_other asks once per session and system; a completed call records the consent', () => {
  const first = pre(READ_OTHER_TOOL, { system: '2', tool: 'RunQuery', reason: '사용자가 요청한 QA 이관 확인' });
  assert.equal(decision(first), 'ask');
  assert.match(first.hookSpecificOutput.permissionDecisionReason, /"ACME QA".*RunQuery.*사용자가 요청한 QA 이관 확인/);
  post({ system: '2', tool: 'RunQuery' });
  assert.equal(pre(READ_OTHER_TOOL, { system: 'ACME QA', tool: 'GetSource' }), null); // same system, other spelling
  assert.equal(decision(pre(READ_OTHER_TOOL, { system: '1', tool: 'GetSource' })), 'ask'); // another system
  assert.equal(decision(pre(READ_OTHER_TOOL, { system: '2', tool: 'GetSource' }, 'p1', 'other-session')), 'ask');
});

test('read_other without a reason still asks and says the reason is missing', () => {
  const out = pre(READ_OTHER_TOOL, { system: '2', tool: 'GetSource' });
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /이유를 적지 않았습니다/);
});

test('an unreadable consent file asks instead of passing (fails closed)', () => {
  expansion('2');
  fs.writeFileSync(path.join(consentDir(), `${S}.json`), '{not json');
  assert.equal(decision(pre(CONNECT_TOOL, { system: '2' })), 'ask');
  assert.equal(decision(pre(READ_OTHER_TOOL, { system: '2', tool: 'GetSource' })), 'ask');
});

test('other tools and events give no output; odd session ids write nothing outside the consent folder', () => {
  assert.equal(pre('mcp__plugin_rapia_sap__GetSource', {}), null);
  assert.equal(handleHookEvent({ hook_event_name: 'Stop', session_id: S }), null);
  assert.equal(handleHookEvent(undefined), null);
  handleHookEvent({ hook_event_name: 'UserPromptExpansion', session_id: '../../evil', prompt_id: 'p', command_name: 'rapia:connect', command_args: '2', command_source: 'plugin' });
  assert.deepEqual(fs.readdirSync(consentDir()), ['evil.json']);
});

test('session files older than a week are swept when a new command is recorded', () => {
  fs.mkdirSync(consentDir(), { recursive: true });
  const old = path.join(consentDir(), 'old.json'); fs.writeFileSync(old, '{}');
  const weekAgo = (Date.now() - 8 * 24 * 60 * 60 * 1000) / 1000; fs.utimesSync(old, weekAgo, weekAgo);
  expansion('2');
  assert.equal(fs.existsSync(old), false);
});

test('run as a process: reads stdin, prints the decision JSON; a PreToolUse it cannot read asks', () => {
  const run = (input) => execFileSync(process.execPath, [HOOK], { input, env: { ...process.env } }).toString();
  const out = JSON.parse(run(JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', prompt_id: 'p', tool_name: CONNECT_TOOL, tool_input: { system: '2' } })));
  assert.equal(out.hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(run(JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Other' })), '');
  assert.equal(run('not json'), ''); // no event: nothing to decide
});

test('hooks/hooks.json wires the hook to the plugin MCP tool names and the expansion event', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const pre = cfg.hooks.PreToolUse[0];
  assert.deepEqual(pre.matcher.split('|').sort(), [CONNECT_TOOL, READ_OTHER_TOOL].sort());
  assert.equal(pre.hooks[0].onFailure, 'block');
  assert.equal(cfg.hooks.PostToolUse[0].matcher, READ_OTHER_TOOL);
  assert.ok(cfg.hooks.UserPromptExpansion);
  for (const list of Object.values(cfg.hooks)) {
    for (const h of list[0].hooks) assert.deepEqual(h.args, ['${CLAUDE_PLUGIN_ROOT}/src/consent-hook.mjs']);
  }
});
