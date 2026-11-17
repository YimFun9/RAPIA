// The relay MCP server: own rapia_* tools plus the tools of the vsp child for the connected system.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLineReader, writeMessage } from './jsonrpc.mjs';
import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic, getSetting } from './store.mjs';
import { listSystems, findSystem, upsertSystem, describeSystem, PROTECTED_FIELDS } from './systems.mjs';
import { createLogger, readEvents, formatEvent, objectOf, isWriteTool, isDeleteTool } from './log.mjs';
import { startVspChild, redactText } from './vsp-child.mjs';
import { openConnection } from './connection.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RAPIA_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '0'; } catch { return '0'; }
})();

const NOT_CONNECTED = '연결된 시스템이 없습니다. 먼저 rapia_systems로 목록을 보고 rapia_connect로 연결하세요.';
const SAP_REFUSED = '범용 SAP 도구는 RAPIA에서 사용할 수 없습니다. 개별 도구를 사용하세요.';
const PROTECTED_NOTE = '주소, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 터미널에서만 바꿀 수 있습니다.';
const VERBOSE_ARGS_MAX = 500;
const LOG_LIMIT_DEFAULT = 50;
const LOG_LIMIT_MAX = 200;

const noInput = { type: 'object', properties: {}, additionalProperties: false };

const OWN_TOOLS = [
  {
    name: 'rapia_systems',
    description: '등록된 SAP 시스템 목록과 현재 연결된 시스템을 보여줍니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_connect',
    description: 'SAP 시스템에 연결합니다. 이미 연결된 시스템이 있으면 끊고 새 시스템으로 바꿉니다.',
    inputSchema: {
      type: 'object',
      properties: { system: { type: 'string', description: 'rapia_systems 목록의 번호 또는 시스템 이름' } },
      required: ['system'],
    },
  },
  {
    name: 'rapia_disconnect',
    description: '현재 SAP 시스템 연결을 끊습니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_status',
    description: '현재 연결 상태(시스템, 읽기 전용 여부, 인증 방식, vsp 버전, 터미널 명령 위치)를 보여줍니다.',
    inputSchema: noInput,
  },
  {
    name: 'rapia_system_save',
    description: 'SAP 시스템을 등록하거나 정보를 고칩니다. 비번은 받지 않으며 터미널에서 등록해야 합니다. 주소와 인증 방식 등 보호 항목은 기존 시스템에서 바꿀 수 없습니다.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '시스템 이름' },
        customer: { type: 'string', description: '고객사' },
        env: { type: 'string', enum: ['dev', 'qa', 'prd'], description: '환경' },
        url: { type: 'string', description: 'https:// 로 시작하는 주소 (새 시스템에만 적용)' },
        client: { type: 'string', description: '클라이언트 (숫자 3자리)' },
        sid: { type: 'string', description: 'SID (영숫자 3자)' },
        language: { type: 'string', description: '로그인 언어 (영문 2자)' },
        user: { type: 'string', description: '사용자' },
      },
      required: ['name'],
    },
  },
  {
    name: 'rapia_log',
    description: 'RAPIA 사건 로그를 보여줍니다. 기본은 이번 세션의 로그입니다.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['session', 'today', 'all'], description: '범위 (기본 session)' },
        system: { type: 'string', description: '시스템 이름으로 거르기' },
        errorsOnly: { type: 'boolean', description: '오류만' },
        writesOnly: { type: 'boolean', description: '쓰기 도구 호출만' },
        limit: { type: 'integer', minimum: 1, maximum: LOG_LIMIT_MAX, description: '최대 줄 수 (기본 50)' },
      },
    },
  },
];
const OWN_NAMES = new Set(OWN_TOOLS.map((t) => t.name));

/** True for the universal vsp tool named SAP (any case). */
function isUniversalTool(name) {
  return typeof name === 'string' && name.toLowerCase() === 'sap';
}

/** Child tools the relay passes on: no rapia_* names, no universal SAP tool, no delete tools. */
function visibleChildTools(tools) {
  return (Array.isArray(tools) ? tools : []).filter((t) => t && typeof t.name === 'string'
    && !t.name.toLowerCase().startsWith('rapia_') && !isUniversalTool(t.name) && !isDeleteTool(t.name));
}

function terminalCommand() {
  return path.join(ROOT, 'bin', process.platform === 'win32' ? 'rapia.cmd' : 'rapia');
}

function sidClient(s) {
  const sid = String(s.sid || '').toUpperCase();
  return sid ? `${sid}/${s.client}` : String(s.client);
}

/**
 * @param {{
 *   input: import('node:stream').Readable, output: import('node:stream').Writable, env?: object,
 *   resolveVsp: () => Promise<{ path: string, version?: string } | { error: string }>,
 *   spawnLaunch?: typeof startVspChild, now?: () => number,
 * }} deps
 * @returns {{ done: Promise<void> }}
 */
export function createRelay(deps) {
  const { input, output, resolveVsp, spawnLaunch = startVspChild } = deps;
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

  function redactResult(result) {
    if (secrets.size === 0 || !result || !Array.isArray(result.content)) return result;
    return {
      ...result,
      content: result.content.map((c) => (c && typeof c.text === 'string' ? { ...c, text: redact(c.text) } : c)),
    };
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
    return [...OWN_TOOLS, ...visibleChildTools(child)];
  }

  const namesKey = (tools) => tools.map((t) => t.name).sort().join('\n');

  function notifyIfChanged() {
    const key = namesKey(currentTools());
    if (advertised !== null && key !== advertised) {
      advertised = key;
      send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }
  }

  async function stopPrimary(reason) {
    const conn = primary;
    if (!conn) return;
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

  async function connect(ref) {
    const system = findSystem(ref);
    if (!system) return toolResult(`'${ref ?? ''}' 시스템을 찾을 수 없습니다. rapia_systems로 목록을 확인하세요.`, true);
    await stopPrimary('switch');
    const started = now();
    let conn;
    try {
      conn = await openConnection({
        system,
        resolveVsp,
        spawnLaunch,
        baseEnv: env,
        onSecret: (s) => secrets.add(s),
        onNotification: (msg) => { if (conn && conn === primary) send(msg); },
        onExit: (code) => onChildExit(conn, code),
      });
    } catch (e) {
      const reason = redact(e && e.message ? e.message : String(e));
      log.event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500) });
      notifyIfChanged();
      return toolResult(reason, true);
    }
    if (!conn.alive) {
      log.event('connect_failed', { system: system.name, auth: system.auth, reason: 'vsp가 종료되었습니다.' });
      notifyIfChanged();
      return toolResult(`vsp가 종료되었습니다.\n${conn.stderrTail()}`, true);
    }
    primary = conn;
    try { writeJsonAtomic(dataPath('cache', 'vsp-tools.json'), { vspVersion: conn.vspVersion, tools: conn.tools }); } catch { /* cache is optional */ }
    log.event('connect', { system: system.name, auth: system.auth, readOnly: conn.readOnly, vspVersion: conn.vspVersion, ms: now() - started });
    notifyIfChanged();
    let msg = `${system.name} 연결됨 · ${sidClient(system)} · ${conn.readOnly ? '읽기 전용' : '쓰기 가능'}`;
    if (log.verbose) msg += '\n자세한 로그가 켜져 있습니다.';
    return toolResult(msg);
  }

  async function disconnect() {
    await stopPrimary('user');
    notifyIfChanged();
    return toolResult('연결을 끊었습니다');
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

  async function callOwnTool(name, args) {
    switch (name) {
      case 'rapia_systems': return systemsTool();
      case 'rapia_connect': return enqueue(() => connect(args.system));
      case 'rapia_disconnect': return enqueue(disconnect);
      case 'rapia_status': return statusTool();
      case 'rapia_system_save': return systemSaveTool(args);
      case 'rapia_log': return logTool(args);
      default: throw new Error(`unknown own tool ${name}`);
    }
  }

  async function callVspTool(params) {
    await queue; // a call that arrives during a switch waits for it
    const conn = primary;
    if (!conn) return toolResult(NOT_CONNECTED, true);
    const tool = params.name;
    const args = params.arguments;
    const fields = { system: conn.system.name, tool, object: objectOf(args, tool), write: isWriteTool(tool) };
    if (log.verbose) {
      try { fields.args = JSON.stringify(args ?? {}).slice(0, VERBOSE_ARGS_MAX); } catch { /* unserializable */ }
    }
    const started = now();
    try {
      const result = await conn.forwardCall(params);
      log.event('tool_call', { ...fields, ok: !(result && result.isError), ms: now() - started });
      return redactResult(result);
    } catch (e) {
      log.event('tool_call', { ...fields, ok: false, ms: now() - started, reason: redact(e.message).slice(0, 300) });
      return toolResult(e.message, true);
    }
  }

  async function onToolsCall(params) {
    const name = params && params.name;
    const args = params && params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    if (OWN_NAMES.has(name)) return callOwnTool(name, args);
    if (isUniversalTool(name)) return toolResult(SAP_REFUSED, true);
    return callVspTool(params || {});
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
      case 'tools/call':
        return reply(msg.id, await onToolsCall(msg.params));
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
  relay.done.then(() => process.exit(0));
}
