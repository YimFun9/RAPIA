// The main connection of a relay session: connect, switch, disconnect, re-login after expiry,
// login-failure accounting and the guarded forwarding of a tools/call (timeout, expiry, hint, target line).
import { dataPath } from './paths.mjs';
import { writeJsonAtomic } from './store.mjs';
import { findSystem } from './systems.mjs';
import { prepareConnection, startConnection, callTimeoutSec } from './connection.mjs';
import { recordAuthFailure, clearAuthFailures, isAuthBlocked, isNetworkError, MAX_AUTH_FAILURES } from './authguard.mjs';
import { isExpired } from './expiry.mjs';
import { MSG, decorateResult, sidClient } from './guards.mjs';

// Failures that are not a rejected logon: a wrong system pin (vsp stops before logon) or a vsp that cannot run.
const NOT_LOGIN_FAILURE_RE = /identity pin refused|spawn\S* .*(ENOENT|EACCES|EPERM)/i;

/**
 * The text a start failure is classified on: the probe result when the probe failed, otherwise the last
 * non-empty stderr line (earlier debug lines must not turn a rejected logon into a network error).
 */
function failureText(e) {
  if (e && typeof e.probeText === 'string') return e.probeText;
  const lines = String((e && e.stderrTail) || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

/**
 * @param {{
 *   log: object, env: object, now: () => number, switchWaitMs: number,
 *   resolveVsp: Function, spawnLaunch: Function, secrets: Set<string>,
 *   redact: (t: string) => string, redactAll: (v: any) => any,
 *   toolResult: (text: string, isError?: boolean) => object,
 *   notifyIfChanged: () => void, sendNotification: (msg: object) => void, isEnded: () => boolean,
 * }} deps
 */
export function createPrimary(deps) {
  const {
    log, env, now, switchWaitMs, resolveVsp, spawnLaunch, secrets,
    redact, redactAll, toolResult, notifyIfChanged, sendNotification, isEnded,
  } = deps;
  let primary = null; // current main connection
  let queue = Promise.resolve(); // serial chain for connect, switch, disconnect, re-login, tool refresh, shutdown
  const unrecorded = new Set(); // systems whose failure could not be recorded: refused for the rest of the session

  /** Run fn after every earlier connection operation; the chain itself never rejects. */
  function enqueue(fn) {
    const run = queue.then(fn);
    queue = run.then(() => {}, () => {});
    return run;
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
      // Queued, so a call that arrives after this notification is checked against the refreshed list.
      if (isEnded()) return;
      enqueue(async () => {
        if (conn !== primary) return;
        try { await conn.refreshTools(); } catch { return; }
        if (conn !== primary) return;
        writeCache(conn);
        notifyIfChanged();
      });
      return;
    }
    sendNotification(redactAll(msg));
  }

  /** Block text when the system is blocked by login failures (and the auth_blocked event), else null. */
  function blockedText(system) {
    if (!unrecorded.has(system.id) && !isAuthBlocked(system.id)) return null;
    log.event('auth_blocked', { system: system.name, failures: MAX_AUTH_FAILURES });
    return MSG.authBlocked(system.name);
  }

  /**
   * Count a failed logon for saml and basic systems. Returns { failures, blocked } or null when not counted.
   * If the count cannot be written, fail closed: the system is blocked for the rest of this session.
   */
  function countLoginFailure(system, reason) {
    if (system.auth !== 'saml' && system.auth !== 'basic') return null;
    if (isNetworkError(reason) || NOT_LOGIN_FAILURE_RE.test(reason)) return null;
    let failures;
    try {
      failures = recordAuthFailure(system.id);
    } catch (e) {
      unrecorded.add(system.id);
      log.event('relay_error', { system: system.name, method: 'recordAuthFailure', reason: redact(String(e && e.message)).slice(0, 300) });
      return { failures: undefined, blocked: true };
    }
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
      const err = new Error(`vsp가 종료되었습니다.\n${conn.stderrTail()}`);
      err.stderrTail = conn.stderrTail();
      throw err;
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
    const counted = countLoginFailure(system, failureText(e));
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
    if (isEnded()) return { text: null, retried: false }; // the client is gone: never log in again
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
    const sec = callTimeoutSec();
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
    // Once the session is ending nothing may be queued (shutdown waits for this handler) and nobody logs in.
    if (isEnded()) {
      expired({ retried: false });
      return expiredResult;
    }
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
    if (!isEnded()) await enqueue(async () => { if (primary === r.conn) { await stopPrimary('expired'); notifyIfChanged(); } });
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

  return {
    get current() { return primary; },
    /** Resolves when every queued connection operation so far has finished. */
    idle: () => queue,
    enqueue,
    connect,
    disconnect,
    stop: stopPrimary,
    guardedCall,
  };
}
