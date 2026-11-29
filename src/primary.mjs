// A connection manager of a relay session: connect, switch, disconnect, re-login after expiry and the guarded
// forwarding of a tools/call (timeout, expiry, hint, result line). The relay runs two instances: the main
// connection and the read-only secondary connection. Login-failure accounting is shared by both (same account).
import { dataPath } from './paths.mjs';
import { t } from './i18n/index.mjs';
import { writeJsonAtomic } from './store.mjs';
import { findSystem, listSystems, SYSTEMS_UNREADABLE, currentNameOf, isConfirmed } from './systems.mjs';
import { prepareConnection, startConnection, callTimeoutSec } from './connection.mjs';
import {
  recordAuthFailure, clearAuthFailures, isAuthBlocked, isNetworkError, MAX_AUTH_FAILURES, reserveAttempt, releaseAttempt,
  authFailureCount,
} from './authguard.mjs';
import { isExpired, isExpiredText, isAuthRejected, isAuthRejectedText } from './expiry.mjs';
import { MSG, decorateResult, sidClient, tmpTransportWarning } from './guards.mjs';

/** The longest stderr tail, verbose args and verbose result kept in one log line. */
export const VERBOSE_MAX = 2000;

// Failures that are not a rejected logon: a wrong system pin (vsp stops before logon) or a vsp that cannot run.
const NOT_LOGIN_FAILURE_RE = /identity pin refused|spawn\S* .*(ENOENT|EACCES|EPERM)/i;

/**
 * The text a start failure is classified on: the probe result when the probe failed, otherwise the last
 * non-empty stderr line (earlier debug lines must not turn a rejected logon into a network error), and the error
 * message when there is no stderr either (for example a spawn that failed before the child wrote anything).
 */
export function failureText(e) {
  if (e && typeof e.probeText === 'string') return e.probeText;
  const lines = stderrLines(e);
  if (lines.length) return lines[lines.length - 1];
  return e && typeof e.message === 'string' ? e.message : '';
}

function stderrLines(e) {
  return String((e && e.stderrTail) || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

/** A text that says the login did not work: SAP refused it (401, logon failed, ...) or answered with its login page. */
const saysLoginRejected = (t) => isAuthRejectedText(t) || isExpiredText(t);

/** Whether a start failure's probe answer (or, without one, a stderr line) says the login was refused or expired. */
function saysLoggedOut(e) {
  if (e && typeof e.probeText === 'string') return saysLoginRejected(e.probeText);
  return stderrLines(e).some(saysLoginRejected);
}

/**
 * Whether a start failure of a reserved attempt (network errors and a refused identity pin are checked before this)
 * stays counted as a failed login. It stays only when:
 *   - the probe failed and its text says the login was rejected or shows the SAP login page, or
 *   - there is no probe text and some stderr line says so, or
 *   - there is no probe text, no stderr at all, and vsp ended (code 'exit'): nothing tells a refused login apart
 *     from anything else, so it stays counted (safe side).
 * Everything else (an unknown option, a timeout, an RPC error, any text not recognised) gives the attempt back.
 */
export function isLoginRejection(e) {
  if (e && typeof e.probeText === 'string') return saysLoginRejected(e.probeText);
  const lines = stderrLines(e);
  if (lines.some(saysLoginRejected)) return true;
  return lines.length === 0 && Boolean(e) && e.code === 'exit';
}

/**
 * Login-failure accounting and the block check, shared by every connection of a session.
 * @param {{ log: object, redact: (t: string) => string }} deps
 */
export function createLoginGuard({ log, redact }) {
  const unrecorded = new Set(); // systems whose failure could not be recorded: refused for the rest of the session

  /** The block text for a blocked system. The in-session block cannot be lifted with rapia system unblock. */
  function blockMessage(system) {
    return unrecorded.has(system.id) ? MSG.authBlockedSession : MSG.authBlocked(currentNameOf(system));
  }

  /** Block text when the system is blocked by login failures (and the auth_blocked event), else null. */
  function blockedText(system, extra = {}) {
    if (!unrecorded.has(system.id) && !isAuthBlocked(system.id)) return null;
    log.event('auth_blocked', { system: system.name, failures: MAX_AUTH_FAILURES, ...extra });
    return blockMessage(system);
  }

  const counts = (system) => system.auth === 'saml' || system.auth === 'basic';
  const relayError = (system, method, e, extra) => log.event('relay_error', {
    system: system.name, method, reason: redact(String(e && e.message)).slice(0, 300), ...extra,
  });

  /**
   * Count a failed logon found outside a login attempt (a rejected or still-expired call) for saml and basic
   * systems. Returns { failures, blocked } or null when not counted. If the count cannot be written, fail closed:
   * the system is blocked for the rest of this session.
   */
  function countLoginFailure(system, reason, extra = {}) {
    if (!counts(system)) return null;
    if (isNetworkError(reason) || NOT_LOGIN_FAILURE_RE.test(reason)) return null;
    let failures;
    try {
      failures = recordAuthFailure(system.id);
    } catch (e) {
      unrecorded.add(system.id);
      relayError(system, 'recordAuthFailure', e, extra);
      return { failures: undefined, blocked: true };
    }
    const blocked = failures >= MAX_AUTH_FAILURES;
    if (blocked) log.event('auth_blocked', { system: system.name, failures, ...extra });
    return { failures, blocked };
  }

  /**
   * Reserve a login attempt in the shared state before vsp is started (saml and basic only), so that every
   * process together makes at most MAX_AUTH_FAILURES attempts in a row.
   * @returns {{ ok: true, reserved: boolean } | { ok: false, text: string, kind: 'blocked' | 'state' }}
   */
  function reserve(system, extra = {}) {
    if (!counts(system)) return { ok: true, reserved: false };
    if (unrecorded.has(system.id)) return { ok: false, text: blockMessage(system), kind: 'blocked' };
    let r;
    try {
      r = reserveAttempt(system.id);
    } catch (e) {
      relayError(system, 'reserveAttempt', e, extra);
      return { ok: false, text: MSG.authStateUnreadable, kind: 'state' };
    }
    if (r.ok) return { ok: true, reserved: true };
    log.event('auth_blocked', { system: system.name, failures: MAX_AUTH_FAILURES, ...extra });
    return { ok: false, text: blockMessage(system), kind: 'blocked' };
  }

  /**
   * After a reserved attempt failed (e: the start error): only a failure that looks like a rejected login (see
   * isLoginRejection) keeps the attempt as the failure; a network error, a refused identity pin and every other
   * start failure give it back. Returns { failures, blocked } or null when the failure was not counted.
   */
  function settleFailedAttempt(system, e, extra = {}) {
    const reason = failureText(e);
    if (isNetworkError(reason) || NOT_LOGIN_FAILURE_RE.test(reason) || !isLoginRejection(e)) {
      try { releaseAttempt(system.id); } catch (e) { relayError(system, 'releaseAttempt', e, extra); }
      return null;
    }
    let failures;
    try { failures = authFailureCount(system.id); } catch { failures = Infinity; }
    const blocked = failures >= MAX_AUTH_FAILURES;
    if (blocked) log.event('auth_blocked', { system: system.name, failures: Number.isFinite(failures) ? failures : undefined, ...extra });
    return { failures, blocked };
  }

  /** Whether the system is blocked now (no event). Unreadable state counts as blocked. */
  function isBlockedNow(system) {
    if (unrecorded.has(system.id)) return true;
    try { return isAuthBlocked(system.id); } catch { return true; }
  }

  const locks = new Map(); // system id -> tail of the chain of logins waiting for that system

  /**
   * Run fn while holding the login lock of one system: logins to the same system, from any connection manager,
   * run one after the other. The chain never rejects; the entry is removed when the last holder is done.
   */
  async function withLogin(id, fn) {
    const prev = locks.get(id) || Promise.resolve();
    let release;
    const gate = new Promise((r) => { release = r; });
    const tail = prev.then(() => gate);
    locks.set(id, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(id) === tail) locks.delete(id);
    }
  }

  return { blockMessage, blockedText, countLoginFailure, reserve, settleFailedAttempt, isBlockedNow, withLogin };
}

/**
 * @param {{
 *   log: object, env: object, now: () => number, switchWaitMs: number,
 *   resolveVsp: Function, spawnLaunch: Function, secrets: Set<string>,
 *   redact: (t: string) => string, redactAll: (v: any) => any,
 *   toolResult: (text: string, isError?: boolean) => object,
 *   guard: ReturnType<typeof createLoginGuard>, isEnded: () => boolean,
 *   secondary?: boolean,
 *   notifyIfChanged?: () => void, sendNotification?: (msg: object) => void,
 *   beforeConnect?: (system: object) => Promise<void>,
 * }} deps secondary: always read-only, events carry secondary: true, child notifications are not forwarded,
 *   the tool cache is not written and notifyIfChanged is never called. beforeConnect: runs in connect after the
 *   cheap checks and before the login (the relay stops a secondary on the same system there).
 */
export function createConnectionManager(deps) {
  const {
    log, env, now, switchWaitMs, resolveVsp, spawnLaunch, secrets,
    redact, redactAll, toolResult, guard, isEnded, secondary = false,
  } = deps;
  const notifyIfChanged = secondary ? () => {} : deps.notifyIfChanged || (() => {});
  const sendNotification = secondary ? () => {} : deps.sendNotification || (() => {});
  const extra = secondary ? { secondary: true } : {};
  const event = (type, fields) => log.event(type, { ...fields, ...extra });

  let current = null; // the connection of this manager
  let queue = Promise.resolve(); // serial chain for connect, switch, disconnect, re-login, tool refresh, shutdown

  /** Run fn after every earlier connection operation; the chain itself never rejects. */
  function enqueue(fn) {
    const run = queue.then(fn);
    queue = run.then(() => {}, () => {});
    return run;
  }

  /** Stop the connection. With wait, forwarded calls in flight get up to switchWaitMs to finish first. */
  async function stopCurrent(reason, { wait = false } = {}) {
    const conn = current;
    if (!conn) return;
    if (wait) await conn.drain(switchWaitMs);
    if (current !== conn) return; // the child ended by itself meanwhile
    current = null;
    await conn.stop();
    event('disconnect', { system: conn.system.name, reason });
  }

  function onChildExit(conn, code, stderrTail) {
    if (!conn || conn.stopping || conn !== current) return;
    current = null;
    event('child_exit', { system: conn.system.name, code, stderrTail: redact(String(stderrTail ?? '')).slice(-VERBOSE_MAX) });
    notifyIfChanged();
  }

  function writeCache(conn) {
    if (secondary) return;
    try { writeJsonAtomic(dataPath('cache', 'vsp-tools.json'), { vspVersion: conn.vspVersion, tools: conn.tools }); } catch { /* cache is optional */ }
  }

  function onChildNotification(conn, msg) {
    if (!conn || conn !== current) return;
    if (msg.method === 'notifications/tools/list_changed') {
      // The relay owns the client's tool list: re-list the child and announce only a visible change.
      // Queued, so a call that arrives after this notification is checked against the refreshed list.
      if (isEnded()) return;
      enqueue(async () => {
        if (conn !== current) return;
        try { await conn.refreshTools(); } catch { return; }
        if (conn !== current) return;
        writeCache(conn);
        notifyIfChanged();
      });
      return;
    }
    sendNotification(redactAll(msg));
  }

  /** Start the child for a prepared connection and make it this manager's connection. Throws on spawn or probe failure. */
  async function startCurrent(prepared) {
    const started = now();
    let conn;
    conn = await startConnection(prepared, {
      spawnLaunch,
      onNotification: (msg) => onChildNotification(conn, msg),
      onExit: (code, tail) => onChildExit(conn, code, tail),
    });
    if (!conn.alive) {
      await conn.stop();
      const err = new Error(`${t('relay.vspExited')}\n${conn.stderrTail()}`);
      err.stderrTail = conn.stderrTail();
      err.code = 'exit';
      throw err;
    }
    current = conn;
    writeCache(conn);
    try {
      clearAuthFailures(prepared.system.id);
    } catch (e) {
      // The login worked and the connection stays; the reservation may still be counted, so the log says so.
      event('relay_error', { system: prepared.system.name, method: 'clearAuthFailures', reason: redact(String(e && e.message)).slice(0, 300) });
    }
    event('connect', { system: prepared.system.name, auth: prepared.system.auth, readOnly: conn.readOnly, vspVersion: conn.vspVersion, ms: now() - started });
    notifyIfChanged();
    return conn;
  }

  /**
   * Log a failed spawn or probe of a reserved attempt: a rejected logon keeps the reservation as the failure,
   * anything else gives it back. A probe answer that says SAP refused the login gets the rejection text.
   */
  function startFailed(system, e, reserved) {
    const reason = redact(e && e.message ? e.message : String(e));
    const counted = reserved ? guard.settleFailedAttempt(system, e, extra) : null;
    event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500), authFailure: Boolean(counted) });
    notifyIfChanged();
    const rejected = Boolean(counted) && isAuthRejectedText(e && e.probeText);
    // A cookie system whose cookies no longer log in is told how to get new ones (never counted: R7).
    if (system.auth === 'cookie' && saysLoggedOut(e)) {
      return { reason: MSG.cookieExpired(currentNameOf(system), system.cookieFile), rejected: false, blocked: false };
    }
    return { reason: rejected ? MSG.authRejected : reason, rejected, blocked: Boolean(counted && counted.blocked) };
  }

  const prepare = (system) => prepareConnection({ system, forceReadOnly: secondary, resolveVsp, baseEnv: env, onSecret: (s) => secrets.add(s) });

  function prepareFailed(system, e) {
    const reason = redact(e && e.message ? e.message : String(e));
    event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500) });
    return reason;
  }

  /**
   * The only path that starts a child. Must run inside this manager's queue. Holds the system's login lock (shared
   * by every manager of the session) from the block check until the start succeeded or its failure was recorded,
   * so logins to one system never overlap and each sees the failures of the one before.
   * @param {{ reuse?: boolean, stop?: { reason: string, wait: boolean } }} opts reuse: keep a live connection
   *   to the same system; stop: how to stop the current connection once the pre-checks passed
   * @returns {Promise<{ conn: object } | { text: string, kind: 'ended' | 'blocked' | 'state' | 'prepare' | 'start', nowBlocked?: boolean }>}
   *   nowBlocked: this start failure blocked the system
   */
  function login(system, { reuse = false, stop } = {}) {
    return guard.withLogin(system.id, async () => {
      if (isEnded()) return { text: MSG.childGone, kind: 'ended' }; // waited for the lock while the session ended
      if (reuse && current && current.alive && current.system.id === system.id) return { conn: current };
      let prepared;
      try {
        const blocked = guard.blockedText(system, extra);
        if (blocked) return { text: blocked, kind: 'blocked' };
      } catch (e) {
        return { text: prepareFailed(system, e), kind: 'state' };
      }
      try {
        prepared = await prepare(system);
      } catch (e) {
        return { text: prepareFailed(system, e), kind: 'prepare' };
      }
      // The attempt is reserved in the shared state before vsp starts (I6); a refusal keeps the current connection.
      const reservation = guard.reserve(system, extra);
      if (!reservation.ok) return { text: reservation.text, kind: reservation.kind };
      if (stop) await stopCurrent(stop.reason, { wait: stop.wait });
      try {
        return { conn: await startCurrent(prepared) };
      } catch (e) {
        const f = startFailed(system, e, reservation.reserved);
        if (f.blocked) {
          const block = guard.blockMessage(system);
          return { text: f.rejected ? `${MSG.authRejected}\n${block}` : block, kind: 'start', nowBlocked: true };
        }
        return { text: f.reason, kind: 'start' };
      }
    });
  }

  const BLOCKED_BY_KIND = { blocked: 'auth_blocked', state: 'state_error' };

  /**
   * Replace the connection by a new one to system (or, with reuse, keep a live one to it). Runs in the queue.
   * @returns {Promise<{ conn: object } | { text: string, kept: boolean, blocked?: string }>} kept: the pre-checks
   *   failed and the previous connection is still up
   */
  async function switchTo(system, { reuse = false } = {}) {
    const r = await login(system, { reuse, stop: { reason: 'switch', wait: true } });
    if (r.conn) return r;
    return { text: r.text, kept: r.kind !== 'start', blocked: BLOCKED_BY_KIND[r.kind] };
  }

  async function connect(ref) {
    // Cheap checks first: when one fails, the current connection stays up.
    const keep = (textValue) => toolResult(current ? `${textValue}\n${MSG.keepConnection(current.system.name)}` : textValue, true);
    let system;
    let none = false;
    try {
      system = findSystem(ref);
      // Nothing registered at all: the first-time hint instead of "not found".
      none = !system && listSystems().length === 0;
    } catch (e) {
      if (e && e.code === SYSTEMS_UNREADABLE) return keep(MSG.systemsUnreadable);
      throw e;
    }
    if (none) return keep(MSG.noSystems);
    if (!system) return keep(MSG.unknownSystem(ref));
    try {
      const blocked = guard.blockedText(system, extra);
      if (blocked) return keep(blocked);
    } catch (e) {
      return keep(prepareFailed(system, e));
    }
    // Outside the login lock: the hook may wait for another manager's queue.
    if (deps.beforeConnect) await deps.beforeConnect(system);
    const r = await switchTo(system);
    if (r.text !== undefined) return r.kept ? keep(r.text) : toolResult(r.text, true);
    let msg = t('relay.connected', system.name, sidClient(system), t(r.conn.readOnly ? 'relay.readOnly' : 'relay.writable'));
    if (!isConfirmed(system)) msg += MSG.unconfirmedTail;
    if (log.verbose) msg += `\n${t('relay.verboseOn')}`;
    return toolResult(msg);
  }

  async function disconnect() {
    await stopCurrent('user', { wait: true });
    notifyIfChanged();
    return toolResult(t('relay.disconnected'));
  }

  /**
   * Runs in the queue after a saml or basic call came back expired on conn.
   * @returns {Promise<{ conn: object } | { text: string | null, retried: boolean }>} text null: conn was switched away
   */
  async function relogin(conn) {
    if (isEnded()) return { text: null, retried: false }; // the client is gone: never log in again
    if (current !== conn) {
      if (current && current.system.id === conn.system.id) return { conn: current }; // another call re-logged already
      return { text: null, retried: false };
    }
    const system = conn.system;
    await stopCurrent('expired');
    const r = await login(system);
    if (r.conn) return r;
    if (r.kind === 'start') return { text: r.nowBlocked ? r.text : MSG.reloginFailed, retried: true };
    notifyIfChanged();
    if (r.kind === 'ended') return { text: null, retried: false };
    if (r.kind === 'blocked') return { text: r.text, retried: false };
    return { text: MSG.reloginFailed, retried: true };
  }

  /** One forwarded call with the timeout; timeouts and a gone child become error results. */
  async function attempt(conn, params, toolName) {
    const sec = callTimeoutSec();
    try {
      return await conn.forwardCall(params, sec * 1000);
    } catch (e) {
      if (e.code === 'timeout') {
        event('timeout', { system: conn.system.name, tool: toolName, sec });
        return toolResult(MSG.timeout(toolName, sec), true);
      }
      if (e.code === 'exit') return toolResult(MSG.childGone, true);
      return toolResult(e.message, true);
    }
  }

  /** Rule 1: cookie systems disconnect; saml and basic re-login once and retry the call once. */
  async function afterExpired(conn, params, toolName, expiredResult) {
    const system = conn.system;
    const expired = (f) => event('expired', { system: system.name, tool: toolName, ...f });
    // Once the session is ending nothing may be queued (shutdown waits for this handler) and nobody logs in.
    if (isEnded()) {
      expired({ retried: false });
      return expiredResult;
    }
    if (system.auth === 'cookie') {
      expired({ retried: false });
      await enqueue(async () => { if (current === conn) { await stopCurrent('expired'); notifyIfChanged(); } });
      return toolResult(MSG.cookieExpired(currentNameOf(system), system.cookieFile), true);
    }
    const r = await enqueue(() => relogin(conn));
    if (!r.conn) {
      expired({ retried: r.retried, recovered: false });
      return r.text === null ? expiredResult : toolResult(r.text, true);
    }
    const again = await attempt(r.conn, params, toolName);
    if (isAuthRejected(again)) {
      expired({ retried: true, recovered: false });
      return afterAuthRejected(r.conn, toolName);
    }
    if (!isExpired(again)) {
      expired({ retried: true, recovered: true });
      return again;
    }
    expired({ retried: true, recovered: false });
    const blocked = countOncePerConnection(r.conn);
    if (!isEnded()) await enqueue(async () => { if (current === r.conn) { await stopCurrent('expired'); notifyIfChanged(); } });
    return toolResult(blocked ? guard.blockMessage(system) : MSG.reloginFailed, true);
  }

  /**
   * Count one login failure for a connection, however many parallel calls find it: the first counts, the others
   * only read whether the system is blocked now (M13). Returns whether the system is blocked.
   */
  function countOncePerConnection(conn) {
    if (conn.loginFailureCounted) return guard.isBlockedNow(conn.system);
    conn.loginFailureCounted = true;
    const counted = guard.countLoginFailure(conn.system, '', extra);
    return Boolean(counted && counted.blocked);
  }

  /**
   * I7: SAP refused the login in a forwarded result (saml and basic). Counted as a login failure, the connection is
   * stopped and the call is not retried (a re-login would send the same refused credentials again).
   */
  async function afterAuthRejected(conn, toolName) {
    event('auth_rejected', { system: conn.system.name, tool: toolName });
    const blocked = countOncePerConnection(conn);
    if (!isEnded()) await enqueue(async () => { if (current === conn) { await stopCurrent('auth_rejected'); notifyIfChanged(); } });
    return toolResult(blocked ? `${MSG.authRejected}\n${guard.blockMessage(conn.system)}` : MSG.authRejected, true);
  }

  /**
   * The refusal for a call on a connection whose system is blocked now (the connection is stopped), else null.
   * An unreadable state counts as blocked (isBlockedNow fails closed).
   */
  async function blockedBeforeForward(conn, fields) {
    if (!guard.isBlockedNow(conn.system)) return null;
    event('auth_blocked', { system: conn.system.name, failures: MAX_AUTH_FAILURES });
    event('tool_call', { ...fields, ok: false, blocked: 'auth_blocked' });
    if (!isEnded()) await enqueue(async () => { if (current === conn) { await stopCurrent('auth_blocked'); notifyIfChanged(); } });
    return toolResult(guard.blockMessage(conn.system), true);
  }

  /**
   * Forward a call with timeout, expiry handling, redaction, hint and result line; one tool_call event.
   * tmp: the call was sent with transport "$TMP" removed (see tmpTransportWarning).
   */
  async function guardedCall(conn, { params, fields, write, tmp = false }) {
    const started = now();
    // A basic connection sends the password with every call: once any window has blocked the system, nothing more
    // is sent (I7). Read fresh from the shared state before each call.
    if (conn.system.auth === 'basic') {
      const refused = await blockedBeforeForward(conn, fields);
      if (refused) return refused;
    }
    let result = await attempt(conn, params, fields.tool);
    const counted = conn.system.auth === 'saml' || conn.system.auth === 'basic';
    if (counted && isAuthRejected(result)) result = await afterAuthRejected(conn, fields.tool);
    else if (isExpired(result)) result = await afterExpired(conn, params, fields.tool, result);
    const clean = redactAll(result);
    const done = { ...fields, ok: !(result && result.isError), ms: now() - started };
    try { done.bytes = Buffer.byteLength(JSON.stringify(clean ?? null)); } catch { /* unserializable */ }
    if (log.verbose) {
      try { done.result = JSON.stringify(clean ?? null).slice(0, VERBOSE_MAX); } catch { /* unserializable */ }
    }
    event('tool_call', done);
    // I5: a call sent as $TMP whose result names a transport gets a warning before the hint and target lines.
    const warning = tmp ? tmpTransportWarning(clean) : null;
    const shown = warning ? { ...clean, content: [...(Array.isArray(clean && clean.content) ? clean.content : []), { type: 'text', text: warning }] } : clean;
    return decorateResult(shown, { tool: fields.tool, system: conn.system, write, secondary });
  }

  return {
    get current() { return current; },
    /** Resolves when every queued connection operation so far has finished. */
    idle: () => queue,
    enqueue,
    connect,
    switchTo,
    disconnect,
    stop: stopCurrent,
    guardedCall,
  };
}
