// The read-only secondary connection behind rapia_read_other: one read tool on another registered system while
// the main connection stays as it is. The connection itself is a second connection manager (secondary: true),
// so expiry, re-login, login-failure accounting, timeout, redaction and hints are the main path's.
import { findSystem } from './systems.mjs';
import { secondaryIdleMin } from './store.mjs';
import { MSG, secondaryRefusal, findTool, sidClient, validateCallParams } from './guards.mjs';

const IDLE_CHECK_MS = 30000;

/**
 * @param {{
 *   manager: ReturnType<typeof import('./primary.mjs').createConnectionManager>, the secondary manager
 *   primary: ReturnType<typeof import('./primary.mjs').createConnectionManager>, the main connection's manager
 *   guard: ReturnType<typeof import('./primary.mjs').createLoginGuard>,
 *   log: object, now: () => number, isEnded: () => boolean,
 *   callFields: (systemName: string | undefined, tool: string, args: any) => object,
 *   toolResult: (text: string, isError?: boolean) => object,
 * }} deps
 */
export function createSecondary(deps) {
  const { manager, primary, guard, log, now, isEnded, callFields, toolResult } = deps;
  let busy = 0; // rapia_read_other calls past the checks and not yet answered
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

  /** The -32602 message for a bad inner tool name or arguments, else null. */
  function validate(args) {
    return validateCallParams({ name: args.tool, arguments: args.arguments });
  }

  function systemName(ref) {
    try { return findSystem(ref)?.name; } catch { return undefined; }
  }

  /** The secondary connection to system: the live one when it is the same system, else a new one. */
  function ensure(system) {
    return manager.enqueue(async () => {
      if (isEnded()) return { text: MSG.childGone };
      const cur = manager.current;
      if (cur && cur.alive && cur.system.id === system.id) return { conn: cur };
      return manager.switchTo(system);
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

    const refusal = secondaryRefusal(tool);
    if (refusal) return no(systemName(ref), refusal);
    const system = findSystem(ref);
    if (!system) return no(undefined, { text: MSG.unknownSystem(ref), blocked: 'unknown_system' });
    await primary.idle(); // a main connect or switch in progress decides what "the same system" is
    if (primary.current && primary.current.system.id === system.id) return no(system.name, { text: MSG.sameSystem, blocked: 'same_system' });
    const blocked = guard.blockedText(system, { secondary: true });
    if (blocked) return no(system.name, { text: blocked, blocked: 'auth_blocked' });

    busy++;
    try {
      const r = await ensure(system);
      if (!r.conn) {
        log.event('tool_call', { ...fields(system.name), ok: false });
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
    }
  }

  /** The rapia_status line, or null without a secondary. */
  function statusLine() {
    const conn = manager.current;
    return conn ? `보조 연결: ${conn.system.name} (${sidClient(conn.system)})` : null;
  }

  return { validate, readOther, stop, statusLine, tick: checkIdle };
}
