// The read-only secondary connection behind rapia_read_other: one read tool on another registered system while
// the main connection stays as it is. The connection itself is a second connection manager (secondary: true),
// so expiry, re-login, login-failure accounting, timeout, redaction and hints are the main path's.
import { findSystem, currentNameOf } from './systems.mjs';
import { t } from './i18n/index.mjs';
import { secondaryIdleMin } from './store.mjs';
import { MSG, secondaryRefusal, classIncludeGrepRefusal, findTool, sidClient, validateCallParams } from './guards.mjs';

const IDLE_CHECK_MS = 30000;

/**
 * @param {{
 *   manager: ReturnType<typeof import('./primary.mjs').createConnectionManager>, the secondary manager
 *   primary: ReturnType<typeof import('./primary.mjs').createConnectionManager>, the main connection's manager
 *   guard: ReturnType<typeof import('./primary.mjs').createLoginGuard>,
 *   log: object, now: () => number, isEnded: () => boolean, switchWaitMs: number,
 *   callFields: (systemName: string | undefined, tool: string, args: any) => object,
 *   toolResult: (text: string, isError?: boolean) => object,
 * }} deps
 */
export function createSecondary(deps) {
  const { manager, primary, guard, log, now, isEnded, callFields, toolResult, switchWaitMs } = deps;
  let busy = 0; // rapia_read_other calls past the checks and not yet answered
  let notBusy = []; // resolvers waiting for busy to reach 0
  let lastUsed = 0;
  let timer = null;

  function startIdleTimer() {
    if (timer) return;
    timer = setInterval(() => { checkIdle().catch(() => {}); }, IDLE_CHECK_MS);
    timer.unref();
  }

  function stopIdleTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  /** Stop the secondary when it has not been used for secondaryIdleMin minutes. A call in flight is never cut. */
  function checkIdle() {
    return manager.enqueue(async () => {
      if (!manager.current) { stopIdleTimer(); return; }
      if (busy > 0 || now() - lastUsed < secondaryIdleMin() * 60000) return;
      await manager.stop('idle');
      stopIdleTimer();
    });
  }

  /** Stop the secondary (rapia_disconnect, session end). */
  async function stop(reason, opts) {
    await manager.enqueue(() => manager.stop(reason, opts));
    stopIdleTimer();
  }

  /** Resolves when no rapia_read_other call is past its checks, or after limitMs. */
  function whenNotBusy(limitMs) {
    if (busy === 0) return Promise.resolve();
    let timer;
    return Promise.race([
      new Promise((r) => { notBusy.push(r); }),
      new Promise((r) => { timer = setTimeout(r, limitMs); }),
    ]).finally(() => clearTimeout(timer));
  }

  /**
   * Stop the secondary when it is on system (a main connect to that system), so one account does not hold two
   * sessions on the same system. Calls already past their checks get up to switchWaitMs to finish.
   * Runs in the main queue; it waits for the secondary queue, which never waits for the main queue.
   */
  async function stopIfOn(system) {
    const on = () => manager.current && manager.current.system.id === system.id;
    if (!on()) return;
    await whenNotBusy(switchWaitMs);
    await manager.enqueue(async () => { if (on()) await manager.stop('primary_connect', { wait: true }); });
  }

  /**
   * Stop the secondary before the vsp binary is changed. Calls already past their checks get up to switchWaitMs to
   * finish, as in a switch. Runs in the main queue, so no new rapia_read_other gets past its checks meanwhile.
   * @returns {Promise<boolean>} whether a secondary connection was up
   */
  async function stopForVspChange(reason) {
    await whenNotBusy(switchWaitMs);
    const was = await manager.enqueue(async () => {
      const up = Boolean(manager.current);
      await manager.stop(reason, { wait: true });
      return up;
    });
    stopIdleTimer();
    return was;
  }

  /** The -32602 message for a bad inner tool name or arguments, else null. */
  function validate(args) {
    return validateCallParams({ name: args.tool, arguments: args.arguments });
  }

  function systemName(ref) {
    try { return findSystem(ref)?.name; } catch { return undefined; }
  }

  /**
   * The secondary connection to system: the live one when it is the same system, else a new one. The block check
   * that counts happens inside the login lock (see login in primary.mjs).
   */
  function ensure(system) {
    return manager.enqueue(async () => {
      if (isEnded()) return { text: MSG.childGone };
      return manager.switchTo(system, { reuse: true });
    });
  }

  /** rapia_read_other. args are validated by validate(). */
  async function readOther(args) {
    const { system: ref, tool, arguments: toolArgs } = args;
    const fields = (name) => ({ ...callFields(name, tool, toolArgs), secondary: true });
    const no = (name, { text, blocked }) => {
      log.event('tool_call', { ...fields(name), ok: false, blocked });
      return toolResult(text, true);
    };

    const refusal = secondaryRefusal(tool) || classIncludeGrepRefusal(tool, toolArgs);
    if (refusal) return no(systemName(ref), refusal);
    let system;
    try {
      system = findSystem(ref);
    } catch {
      return no(undefined, { text: MSG.systemsUnreadable, blocked: 'state_error' });
    }
    if (!system) return no(undefined, { text: MSG.unknownSystem(ref), blocked: 'unknown_system' });
    await primary.idle(); // a main connect or switch in progress decides what "the same system" is
    if (primary.current && primary.current.system.id === system.id) return no(system.name, { text: MSG.sameSystem, blocked: 'same_system' });
    // A cheap early check; the one that counts runs again inside the login lock.
    let blocked;
    try {
      blocked = guard.blockedText(system, { secondary: true });
    } catch {
      return no(system.name, { text: MSG.authStateUnreadable, blocked: 'state_error' });
    }
    if (blocked) return no(system.name, { text: blocked, blocked: 'auth_blocked' });

    busy++;
    try {
      const r = await ensure(system);
      if (!r.conn) {
        log.event('tool_call', { ...fields(system.name), ok: false, ...(r.blocked ? { blocked: r.blocked } : {}) });
        return toolResult(r.text, true);
      }
      startIdleTimer();
      const child = findTool(r.conn.tools, tool);
      if (!child) return no(system.name, { text: MSG.unknownTool(tool), blocked: 'unknown_tool' });
      const params = toolArgs === undefined ? { name: child.name } : { name: child.name, arguments: toolArgs };
      return await manager.guardedCall(r.conn, { params, fields: callFields(system.name, tool, toolArgs), write: false });
    } finally {
      busy--;
      lastUsed = now();
      if (busy === 0) { const waiting = notBusy; notBusy = []; for (const r of waiting) r(); }
    }
  }

  /** The rapia_status line, or null without a secondary. */
  function statusLine() {
    const conn = manager.current;
    return conn ? t('relay.secondaryStatus', currentNameOf(conn.system), sidClient(conn.system)) : null;
  }

  return { validate, readOther, stop, stopIfOn, stopForVspChange, statusLine, tick: checkIdle };
}
