// The relay MCP server: own rapia_* tools plus the tools of the vsp child for the connected system.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLineReader, writeMessage } from './jsonrpc.mjs';
import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic, getSetting } from './store.mjs';
import { listSystems, findSystem, upsertSystem, describeSystem, PROTECTED_FIELDS } from './systems.mjs';
import { createLogger, readEvents, formatEvent, objectOf, isWriteTool } from './log.mjs';
import { startVspChild, redactText } from './vsp-child.mjs';
import { prepareConnection, startConnection } from './connection.mjs';
import { recordAuthFailure, clearAuthFailures, isAuthBlocked, isNetworkError, MAX_AUTH_FAILURES } from './authguard.mjs';
import { isExpired } from './expiry.mjs';
import { OWN_TOOLS, OWN_NAMES, LOG_LIMIT_MAX } from './own-tools.mjs';
import {
  MSG, refusalFor, applyTransportRule, validateCallParams, unblockedFrom, visibleChildTools,
  universalToolName, decorateResult, redactDeep, sidClient,
} from './guards.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RAPIA_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '0'; } catch { return '0'; }
})();

const NOT_CONNECTED = '연결된 시스템이 없습니다. 먼저 rapia_systems로 목록을 보고 rapia_connect로 연결하세요.';
const PROTECTED_NOTE = '주소, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 터미널에서만 바꿀 수 있습니다.';
const VERBOSE_ARGS_MAX = 500;
const LOG_LIMIT_DEFAULT = 50;
const SWITCH_WAIT_MS = 10000;
const DEFAULT_TIMEOUT_SEC = 600;
// Failures that are not a rejected logon: a wrong system pin (vsp stops before logon) or a vsp that cannot run.
const NOT_LOGIN_FAILURE_RE = /identity pin refused|spawn\S* .*(ENOENT|EACCES|EPERM)/i;

function terminalCommand() {
  return path.join(ROOT, 'bin', process.platform === 'win32' ? 'rapia.cmd' : 'rapia');
}

/**
 * @param {{
 *   input: import('node:stream').Readable, output: import('node:stream').Writable, env?: object,
 *   resolveVsp: () => Promise<{ path: string, version?: string } | { error: string }>,
 *   spawnLaunch?: typeof startVspChild, now?: () => number, switchWaitMs?: number,
 * }} deps
 * @returns {{ done: Promise<void> }}
 */
export function createRelay(deps) {
  const { input, output, resolveVsp, spawnLaunch = startVspChild, switchWaitMs = SWITCH_WAIT_MS } = deps;
  const env = deps.env || process.env;
  const now = deps.now || (() => Date.now());
  const secrets = new Set(); // passwords of systems tried in this session
  const log = createLogger({ env, now: () => new Date(now()), secrets: () => [...secrets] });

  let primary = null; // current main connection
  let queue = Promise.resolve(); // serial chain for connect, switch, disconnect, shutdown
  let advertised = null; // tool-name key last given (or implied) to the client
  let ended = false;
  const inflight = new Set(); // request handlers still running
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });

  const redact = (t) => redactText(t, [...secrets]);
  const send = (msg) => { try { writeMessage(output, msg); } catch { /* output gone */ } };
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  /** Run fn after every earlier connection operation; the chain itself never rejects. */
  function enqueue(fn) {
    const run = queue.then(fn);
    queue = run.then(() => {}, () => {});
    return run;
  }

  function toolResult(textValue, isError = false) {
    const r = { content: [{ type: 'text', text: redact(textValue) }] };
    if (isError) r.isError = true;
    return r;
  }

  /** Every string of a result or notification (text, resource text, structuredContent) without session secrets. */
  const redactAll = (value) => (secrets.size === 0 ? value : redactDeep(value, redact));

  function unblocked() {
    try { return unblockedFrom(getSetting('unblockedTools')); } catch { return []; }
  }

  function timeoutSec() {
    let n;
    try { n = Number(getSetting('callTimeoutSec')); } catch { n = NaN; }
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_SEC;
  }

  function cachedTools() {
    try {
      if (!getSetting('showToolsBeforeConnect')) return [];
      const cache = readJson(dataPath('cache', 'vsp-tools.json'), null);
      return cache && Array.isArray(cache.tools) ? cache.tools : [];
    } catch { return []; }
  }

  function currentTools() {
    const child = primary ? primary.tools : cachedTools();
    return [...OWN_TOOLS, ...visibleChildTools(child, unblocked())];
  }

  const namesKey = (tools) => tools.map((t) => t.name).sort().join('\n');

  function notifyIfChanged() {
    const key = namesKey(currentTools());
    if (advertised !== null && key !== advertised) {
      advertised = key;
      send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }
  }

  /** Stop the main connection. With wait, forwarded calls in flight get up to switchWaitMs to finish first. */
  async function stopPrimary(reason, { wait = false } = {}) {
    const conn = primary;
    if (!conn) return;
    if (wait) await conn.drain(switchWaitMs);
    if (primary !== conn) return; // the child ended by itself meanwhile
    primary = null;
    await conn.stop();
    log.event('disconnect', { system: conn.system.name, reason });
  }

  function onChildExit(conn, code) {
    if (!conn || conn.stopping || conn !== primary) return;
    primary = null;
    log.event('child_exit', { system: conn.system.name, code });
    notifyIfChanged();
  }

  function writeCache(conn) {
    try { writeJsonAtomic(dataPath('cache', 'vsp-tools.json'), { vspVersion: conn.vspVersion, tools: conn.tools }); } catch { /* cache is optional */ }
  }

  function onChildNotification(conn, msg) {
    if (!conn || conn !== primary) return;
    if (msg.method === 'notifications/tools/list_changed') {
      // The relay owns the client's tool list: re-list the child and announce only a visible change.
      conn.refreshTools().then(() => {
        if (conn !== primary) return;
        writeCache(conn);
        notifyIfChanged();
      }, () => {});
      return;
    }
    send(redactAll(msg));
  }

  /** Block text when the system is blocked by login failures (and the auth_blocked event), else null. */
  function blockedText(system) {
    if (!isAuthBlocked(system.id)) return null;
    log.event('auth_blocked', { system: system.name, failures: MAX_AUTH_FAILURES });
    return MSG.authBlocked(system.name);
  }

  /** Count a failed logon for saml and basic systems. Returns { failures, blocked } or null when not counted. */
  function countLoginFailure(system, reason) {
    if (system.auth !== 'saml' && system.auth !== 'basic') return null;
    if (isNetworkError(reason) || NOT_LOGIN_FAILURE_RE.test(reason)) return null;
    let failures;
    try { failures = recordAuthFailure(system.id); } catch { return null; }
    const blocked = failures >= MAX_AUTH_FAILURES;
    if (blocked) log.event('auth_blocked', { system: system.name, failures });
    return { failures, blocked };
  }

  /** Start the child for a prepared connection and make it the main connection. Throws on spawn or probe failure. */
  async function startPrimary(prepared) {
    const started = now();
    let conn;
    conn = await startConnection(prepared, {
      spawnLaunch,
      onNotification: (msg) => onChildNotification(conn, msg),
      onExit: (code) => onChildExit(conn, code),
    });
    if (!conn.alive) {
      await conn.stop();
      throw new Error(`vsp가 종료되었습니다.\n${conn.stderrTail()}`);
    }
    primary = conn;
    writeCache(conn);
    try { clearAuthFailures(prepared.system.id); } catch { /* state file problem; the next failure reports it */ }
    log.event('connect', { system: prepared.system.name, auth: prepared.system.auth, readOnly: conn.readOnly, vspVersion: conn.vspVersion, ms: now() - started });
    notifyIfChanged();
    return conn;
  }

  /** Log a failed spawn or probe, count it when it is a rejected logon. */
  function startFailed(system, e) {
    const reason = redact(e && e.message ? e.message : String(e));
    const counted = countLoginFailure(system, reason);
    log.event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500), authFailure: Boolean(counted) });
    notifyIfChanged();
    return { reason, blocked: Boolean(counted && counted.blocked) };
  }

  const prepare = (system) => prepareConnection({ system, resolveVsp, baseEnv: env, onSecret: (s) => secrets.add(s) });

  async function connect(ref) {
    // Cheap checks first: when one fails, the current connection stays up.
    const keep = (textValue) => toolResult(primary ? `${textValue}\n${MSG.keepConnection(primary.system.name)}` : textValue, true);
    const system = findSystem(ref);
    if (!system) return keep(`'${ref ?? ''}' 시스템을 찾을 수 없습니다. rapia_systems로 목록을 확인하세요.`);
    let prepared;
    try {
      const blocked = blockedText(system);
      if (blocked) return keep(blocked);
      prepared = await prepare(system);
    } catch (e) {
      const reason = redact(e && e.message ? e.message : String(e));
      log.event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500) });
      return keep(reason);
    }
    await stopPrimary('switch', { wait: true });
    let conn;
    try {
      conn = await startPrimary(prepared);
    } catch (e) {
      const f = startFailed(system, e);
      return toolResult(f.blocked ? MSG.authBlocked(system.name) : f.reason, true);
    }
    let msg = `${system.name} 연결됨 · ${sidClient(system)} · ${conn.readOnly ? '읽기 전용' : '쓰기 가능'}`;
    if (log.verbose) msg += '\n자세한 로그가 켜져 있습니다.';
    return toolResult(msg);
  }

  async function disconnect() {
    await stopPrimary('user', { wait: true });
    notifyIfChanged();
    return toolResult('연결을 끊었습니다');
  }

  /**
   * Runs in the queue after a saml or basic call came back expired on conn.
   * @returns {Promise<{ conn: object } | { text: string | null, retried: boolean }>} text null: conn was switched away
   */
  async function relogin(conn) {
    if (primary !== conn) {
      if (primary && primary.system.id === conn.system.id) return { conn: primary }; // another call re-logged already
      return { text: null, retried: false };
    }
    const system = conn.system;
    await stopPrimary('expired');
    let prepared;
    try {
      const blocked = blockedText(system);
      if (blocked) { notifyIfChanged(); return { text: blocked, retried: false }; }
      prepared = await prepare(system);
    } catch (e) {
      log.event('connect_failed', { system: system.name, auth: system.auth, reason: redact(String(e && e.message)).slice(0, 500) });
      notifyIfChanged();
      return { text: MSG.reloginFailed, retried: true };
    }
    try {
      return { conn: await startPrimary(prepared) };
    } catch (e) {
      const f = startFailed(system, e);
      return { text: f.blocked ? MSG.authBlocked(system.name) : MSG.reloginFailed, retried: true };
    }
  }

  /** One forwarded call with the timeout; timeouts and a gone child become error results. */
  async function attempt(conn, params, toolName) {
    const sec = timeoutSec();
    try {
      return await conn.forwardCall(params, sec * 1000);
    } catch (e) {
      if (e.code === 'timeout') {
        log.event('timeout', { system: conn.system.name, tool: toolName, sec });
        return toolResult(MSG.timeout(toolName, sec), true);
      }
      if (e.code === 'exit') return toolResult(MSG.childGone, true);
      return toolResult(e.message, true);
    }
  }

  /** Rule 1: cookie systems disconnect; saml and basic re-login once and retry the call once. */
  async function afterExpired(conn, params, toolName, expiredResult) {
    const system = conn.system;
    const expired = (f) => log.event('expired', { system: system.name, tool: toolName, ...f });
    if (system.auth === 'cookie') {
      expired({ retried: false });
      await enqueue(async () => { if (primary === conn) { await stopPrimary('expired'); notifyIfChanged(); } });
      return toolResult(MSG.cookieExpired(system.cookieFile), true);
    }
    const r = await enqueue(() => relogin(conn));
    if (!r.conn) {
      expired({ retried: r.retried, recovered: false });
      return r.text === null ? expiredResult : toolResult(r.text, true);
    }
    const again = await attempt(r.conn, params, toolName);
    if (!isExpired(again)) {
      expired({ retried: true, recovered: true });
      return again;
    }
    expired({ retried: true, recovered: false });
    const counted = countLoginFailure(system, '');
    await enqueue(async () => { if (primary === r.conn) { await stopPrimary('expired'); notifyIfChanged(); } });
    return toolResult(counted && counted.blocked ? MSG.authBlocked(system.name) : MSG.reloginFailed, true);
  }

  /** Forward a call with timeout, expiry handling, redaction, hint and target system line; one tool_call event. */
  async function guardedCall(conn, { params, fields, write }) {
    const started = now();
    let result = await attempt(conn, params, fields.tool);
    if (isExpired(result)) result = await afterExpired(conn, params, fields.tool, result);
    log.event('tool_call', { ...fields, ok: !(result && result.isError), ms: now() - started });
    return decorateResult(redactAll(result), { tool: fields.tool, system: conn.system, write });
  }

  function callFields(conn, tool, args) {
    const fields = { system: conn ? conn.system.name : undefined, tool, object: objectOf(args, tool), write: isWriteTool(tool) };
    if (log.verbose) {
      try { fields.args = JSON.stringify(args ?? {}).slice(0, VERBOSE_ARGS_MAX); } catch { /* unserializable */ }
    }
    return fields;
  }

  /** A call the relay answers itself without forwarding; logged once. */
  function refuse(conn, tool, args, refusal) {
    log.event('tool_call', { ...callFields(conn, tool, args), ok: false, blocked: refusal.blocked });
    return toolResult(refusal.text, true);
  }

  function systemsTool() {
    const systems = listSystems();
    if (systems.length === 0) {
      return toolResult('등록된 시스템이 없습니다. 터미널에서 rapia system add 명령으로 등록하세요.');
    }
    const lines = systems.map((s, i) => `${i + 1}. ${describeSystem(s)}`);
    lines.push(`현재: ${primary ? primary.system.name : '연결 없음'}`);
    return toolResult(lines.join('\n'));
  }

  async function statusTool() {
    const lines = [];
    let vspVersion = primary ? primary.vspVersion : '';
    if (!vspVersion) {
      try {
        const v = await resolveVsp();
        vspVersion = v && !v.error ? v.version || '알 수 없음' : '설치 안 됨';
      } catch { vspVersion = '확인 실패'; }
    }
    if (primary) {
      const s = primary.system;
      lines.push(`현재 시스템: ${s.name}`);
      if (s.customer) lines.push(`고객사: ${s.customer}`);
      lines.push(`환경: ${s.env}`);
      lines.push(`SID/클라이언트: ${sidClient(s)}`);
      lines.push(primary.readOnly ? '읽기 전용' : '쓰기 가능');
      lines.push(`인증 방식: ${s.auth}`);
    } else {
      lines.push('현재 시스템: 연결 없음');
    }
    lines.push(`vsp 버전: ${vspVersion}`);
    lines.push(`터미널 명령: ${terminalCommand()}`);
    return toolResult(lines.join('\n'));
  }

  function systemSaveTool(args) {
    const input = {};
    for (const k of ['name', 'customer', 'env', 'url', 'client', 'sid', 'language', 'user', ...PROTECTED_FIELDS]) {
      if (args[k] !== undefined) input[k] = args[k];
    }
    let r;
    try {
      r = upsertSystem(input);
    } catch (e) {
      return toolResult(e.message, true);
    }
    const lines = [];
    if (r.created) lines.push(`${r.system.name} 시스템을 등록했습니다.`);
    else if (r.changed.length) lines.push(`${r.system.name} 시스템을 고쳤습니다: ${r.changed.join(', ')}`);
    else lines.push(`${r.system.name} 시스템에서 바뀐 항목이 없습니다.`);
    // Protected fields are ignored on update; on create only url and auth are taken.
    const ignored = PROTECTED_FIELDS.filter((k) => Object.hasOwn(args, k) && !(r.created && (k === 'url' || k === 'auth')));
    if (ignored.length) lines.push(PROTECTED_NOTE);
    if (Object.hasOwn(args, 'password')) lines.push('비번은 대화로 받지 않습니다. 입력한 비번은 저장하지 않았습니다.');
    lines.push(`비번은 터미널에서 rapia system set-password ${r.system.name} 명령으로 등록하세요.`);
    if (r.created || r.changed.length) log.event('system_saved', { system: r.system.name, by: 'agent', created: r.created, changed: r.changed });
    return toolResult(lines.join('\n'));
  }

  function logTool(args) {
    const scope = args.scope ?? 'session';
    const filter = {};
    if (scope === 'session') filter.session = log.session;
    else if (scope === 'today') { const d = new Date(now()); d.setHours(0, 0, 0, 0); filter.since = d; }
    else if (scope !== 'all') return toolResult('scope는 session, today, all 중 하나여야 합니다.', true);
    if (typeof args.system === 'string' && args.system !== '') filter.system = args.system;
    if (args.errorsOnly === true) filter.errorsOnly = true;
    if (args.writesOnly === true) filter.writesOnly = true;
    const n = Number(args.limit);
    filter.limit = Number.isInteger(n) && n > 0 ? Math.min(n, LOG_LIMIT_MAX) : LOG_LIMIT_DEFAULT;
    const events = readEvents(filter);
    return toolResult(events.length ? events.map(formatEvent).join('\n') : '해당하는 로그가 없습니다.');
  }

  /** The only path to the child's hidden SAP tool: create a transport request, nothing else. */
  async function ctsCreateTool(args) {
    await queue;
    const conn = primary;
    if (!conn) return toolResult(MSG.ctsNotConnected, true);
    if (conn.readOnly) return toolResult(MSG.ctsReadOnly, true);
    const description = typeof args.description === 'string' ? args.description.trim() : '';
    if (!description) return toolResult(MSG.ctsNoDescription, true);
    const sap = universalToolName(conn.tools);
    if (!sap) return toolResult(MSG.ctsUnsupported, true);
    const pkg = typeof args.package === 'string' ? args.package.trim() : '';
    const params = { name: sap, arguments: { action: 'system', params: { type: 'create_transport', description, ...(pkg ? { package: pkg } : {}) } } };
    const fields = { system: conn.system.name, tool: 'rapia_cts_create', object: description.slice(0, 200), write: true };
    return guardedCall(conn, { params, fields, write: true });
  }

  async function callOwnTool(name, args) {
    switch (name) {
      case 'rapia_systems': return systemsTool();
      case 'rapia_connect': return enqueue(() => connect(args.system));
      case 'rapia_disconnect': return enqueue(disconnect);
      case 'rapia_status': return statusTool();
      case 'rapia_system_save': return systemSaveTool(args);
      case 'rapia_log': return logTool(args);
      case 'rapia_cts_create': return ctsCreateTool(args);
      default: throw new Error(`unknown own tool ${name}`);
    }
  }

  async function callVspTool(params) {
    await queue; // a call that arrives during a switch waits for it
    const conn = primary;
    if (!conn) return toolResult(NOT_CONNECTED, true);
    const tool = params.name;
    const rule = applyTransportRule(tool, params.arguments, { readOnly: conn.readOnly, tools: conn.tools });
    if (rule.text) return refuse(conn, tool, params.arguments, rule);
    const forwarded = rule.args === params.arguments ? params : { ...params, arguments: rule.args };
    return guardedCall(conn, { params: forwarded, fields: callFields(conn, tool, params.arguments), write: isWriteTool(tool) });
  }

  /** params are validated: name is a non-empty string, arguments absent or a plain object. */
  async function onToolsCall(params) {
    const name = params.name;
    if (OWN_NAMES.has(name)) return callOwnTool(name, params.arguments || {});
    const refusal = refusalFor(name, unblocked());
    if (refusal) return refuse(primary, name, params.arguments, refusal);
    return callVspTool(params);
  }

  async function handleRequest(msg) {
    switch (msg.method) {
      case 'initialize': {
        const p = msg.params || {};
        log.event('session_start', { rapiaVersion: RAPIA_VERSION });
        if (advertised === null) advertised = namesKey(currentTools());
        return reply(msg.id, {
          protocolVersion: p.protocolVersion,
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'rapia', version: RAPIA_VERSION },
        });
      }
      case 'ping':
        return reply(msg.id, {});
      case 'tools/list': {
        const tools = currentTools();
        advertised = namesKey(tools);
        return reply(msg.id, { tools });
      }
      case 'tools/call': {
        const bad = validateCallParams(msg.params);
        if (bad) return replyError(msg.id, -32602, bad);
        return reply(msg.id, await onToolsCall(msg.params));
      }
      default:
        return replyError(msg.id, -32601, `지원하지 않는 메서드입니다: ${msg.method}`);
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return; // responses are not expected
    const isRequest = msg.id !== undefined && msg.id !== null;
    if (!isRequest) return; // notifications, including notifications/initialized
    if (ended) return;
    const work = handleRequest(msg);
    inflight.add(work);
    try {
      await work;
    } catch (e) {
      log.event('relay_error', { method: msg.method, reason: redact(String(e && e.message)).slice(0, 300) });
      replyError(msg.id, -32603, '중계 서버 내부 오류가 발생했습니다.');
    } finally {
      inflight.delete(work);
    }
  }

  const reader = createLineReader(
    (msg) => { handleMessage(msg).catch(() => {}); },
    () => replyError(null, -32700, 'JSON 형식이 올바르지 않습니다.'),
  );
  input.on('data', (chunk) => { try { reader.push(chunk); } catch { /* handlers catch their own errors */ } });

  function shutdown() {
    if (ended) return;
    ended = true;
    enqueue(async () => {
      await stopPrimary('session_end');
      // Stopping the child settles pending vsp calls; let every answer go out before done.
      await Promise.allSettled([...inflight]);
      log.event('session_end', { rapiaVersion: RAPIA_VERSION });
    }).then(resolveDone, resolveDone);
  }
  input.on('end', shutdown);
  input.on('close', shutdown);
  input.on('error', shutdown);

  return { done };
}

/** Temporary vsp lookup until the vsp manager exists: the file named by RAPIA_VSP_PATH. */
async function resolveVspFromEnv() {
  const p = process.env.RAPIA_VSP_PATH;
  if (!p || !fs.existsSync(p)) return { error: 'vsp가 설치돼 있지 않습니다. rapia_vsp 도구의 install로 설치할 수 있습니다.' };
  return { path: p };
}

function isMain() {
  try { return Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url; } catch { return false; }
}

if (isMain()) {
  const relay = createRelay({ input: process.stdin, output: process.stdout, resolveVsp: resolveVspFromEnv });
  // No process.exit: pending stdout writes drain and the process ends when nothing is left to do.
  relay.done.then(() => { process.exitCode = 0; });
}
