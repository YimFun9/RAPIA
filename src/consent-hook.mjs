// Claude Code hook: the user, not the agent, decides when another SAP system is reached.
//
// - UserPromptExpansion: a /rapia:connect <system> the user typed is recorded for that prompt (session_id + prompt_id).
// - PreToolUse rapia_connect: passes without a question only when the same prompt carries a /rapia:connect naming
//   the same system; any other connect or switch (the agent's own idea, a plain-language request) asks the user.
// - PreToolUse rapia_read_other: asks the first time a session reads a system; the prompt shows the system, the tool
//   and the agent's reason.
// - PostToolUse rapia_read_other: the call ran, so the user said yes; later reads of that system in the session pass.
//
// The permission prompt is Claude Code's own; the agent cannot answer it. A failure in the PreToolUse path asks
// (fails closed); a failure in the recording paths only means the user is asked again.
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from './paths.mjs';
import { findSystem } from './systems.mjs';
import { isMainModule } from './is-main.mjs';

export const CONNECT_TOOL = 'mcp__plugin_rapia_sap__rapia_connect';
export const READ_OTHER_TOOL = 'mcp__plugin_rapia_sap__rapia_read_other';
const CONNECT_COMMAND = 'rapia:connect';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The consent state folder (one small JSON file per session). */
export function consentDir() {
  return dataPath('state', 'consent');
}

function sessionFile(sessionId) {
  const safe = String(sessionId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  return safe ? path.join(consentDir(), `${safe}.json`) : null;
}

function readState(sessionId) {
  const file = sessionFile(sessionId);
  if (!file || !fs.existsSync(file)) return { connect: [], readOther: [] };
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    connect: Array.isArray(s.connect) ? s.connect : [],
    readOther: Array.isArray(s.readOther) ? s.readOther : [],
  };
}

function writeState(sessionId, state) {
  const file = sessionFile(sessionId);
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state));
}

/** Removes session files not touched for a week. Best effort. */
function sweepOld(now) {
  try {
    for (const f of fs.readdirSync(consentDir())) {
      const p = path.join(consentDir(), f);
      if (now - fs.statSync(p).mtimeMs > MAX_AGE_MS) fs.rmSync(p, { force: true });
    }
  } catch { /* nothing to sweep */ }
}

/**
 * A stable key for a system reference: the registered system's id when it resolves ("2" and "GIGALANE QA" give the
 * same key), else the trimmed, lower-cased text.
 */
export function systemKey(ref) {
  const text = String(ref ?? '').trim();
  try {
    const s = findSystem(text);
    if (s) return `id:${s.id ?? s.name}`;
  } catch { /* unreadable registry: fall back to the text */ }
  return `ref:${text.toLowerCase()}`;
}

function systemLabel(ref) {
  const text = String(ref ?? '').trim();
  try {
    const s = findSystem(text);
    if (s) return s.name;
  } catch { /* fall back */ }
  return text || '(시스템 없음)';
}

const ask = (reason) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason },
});

export const REASON = Object.freeze({
  connect: (label) => `[RAPIA] 에이전트가 SAP 시스템 "${label}"에 연결하거나 연결을 바꾸려 합니다. 이번 메시지에 /rapia:connect로 이 시스템을 지정하지 않았습니다. 허락할 때만 Yes를 누르세요.`,
  readOther: (label, tool, why) => `[RAPIA] 에이전트가 다른 SAP 시스템 "${label}"에 읽기 전용 보조 연결로 로그인해 ${tool || '(도구 없음)'}을(를) 부르려 합니다. 이유: ${why || '(에이전트가 이유를 적지 않았습니다)'}. 허락하면 이 대화에서는 이 시스템을 다시 묻지 않습니다.`,
  failed: '[RAPIA] 연결 확인 기록을 읽지 못해 확인을 요청합니다. 허락할 때만 Yes를 누르세요.',
});

/**
 * Handles one hook event. Returns the JSON to print, or null for no output (Claude Code's normal flow decides).
 * @param {object} input the hook input from stdin
 */
export function handleHookEvent(input, { now = Date.now() } = {}) {
  const event = input?.hook_event_name;
  const sessionId = input?.session_id;

  if (event === 'UserPromptExpansion') {
    if (input.command_name !== CONNECT_COMMAND || input.command_source !== 'plugin') return null;
    try {
      const state = readState(sessionId);
      state.connect = [...state.connect.slice(-19), { promptId: input.prompt_id ?? null, system: systemKey(input.command_args) }];
      writeState(sessionId, state);
      sweepOld(now);
    } catch { /* not recorded: the connect will ask */ }
    return null;
  }

  if (event === 'PreToolUse') {
    const args = input.tool_input ?? {};
    let state;
    try {
      state = readState(sessionId);
    } catch {
      return ask(REASON.failed);
    }
    if (input.tool_name === CONNECT_TOOL) {
      const key = systemKey(args.system);
      const typed = input.prompt_id != null
        && state.connect.some((c) => c.promptId === input.prompt_id && c.system === key);
      return typed ? null : ask(REASON.connect(systemLabel(args.system)));
    }
    if (input.tool_name === READ_OTHER_TOOL) {
      if (state.readOther.includes(systemKey(args.system))) return null;
      return ask(REASON.readOther(systemLabel(args.system), args.tool, typeof args.reason === 'string' ? args.reason.trim() : ''));
    }
    return null;
  }

  if (event === 'PostToolUse' && input.tool_name === READ_OTHER_TOOL) {
    try {
      const state = readState(sessionId);
      const key = systemKey(input.tool_input?.system);
      if (!state.readOther.includes(key)) state.readOther.push(key);
      writeState(sessionId, state);
    } catch { /* not recorded: the next read asks again */ }
    return null;
  }

  return null;
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input = {};
  try { input = JSON.parse(raw); } catch { input = {}; }
  let out;
  try {
    out = handleHookEvent(input);
  } catch {
    out = input?.hook_event_name === 'PreToolUse' ? ask(REASON.failed) : null;
  }
  if (out) process.stdout.write(JSON.stringify(out));
}

if (isMainModule(import.meta.url)) main();
