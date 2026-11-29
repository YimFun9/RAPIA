// The relay's side of the managed vsp copy: which vsp functions it uses, the rapia_vsp tool (status, install,
// update, rollback) and the one-line update notice after a successful rapia_connect.
import * as manager from './vsp-manager.mjs';
import { t, tl } from './i18n/index.mjs';

export const VSP_CHECK_MS = 1500;
const ACTIONS = ['status', 'install', 'update', 'rollback'];

const ver = (v) => (v ? `v${v}` : t('relay.vspVersionUnknown'));

/** The value of fn() (called right away), or null when it throws, rejects or takes longer than ms. */
export function within(fn, ms) {
  let value;
  try { value = Promise.resolve(fn()).catch(() => null); } catch { return Promise.resolve(null); }
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r(null), ms); });
  return Promise.race([value, late]).finally(() => clearTimeout(timer));
}

/**
 * The vsp functions of a relay: deps.resolveVsp wins for resolving, then deps.vsp.resolveVsp, then the manager.
 * Keys of deps.vsp whose value is undefined keep the manager's function.
 * resolve() remembers its last answer (last()), so the update notice and the version shown for a user-specified
 * vsp need no second run. The parsed version of an unchanged binary is cached for the life of the relay
 * (dropCache() after a change); downloads stop when abort() is called at session end.
 * @param {{ resolveVsp?: Function, vsp?: object }} deps
 * @param {object} env
 */
export function vspFunctions(deps, env) {
  const given = Object.fromEntries(Object.entries(deps.vsp || {}).filter(([, v]) => v !== undefined));
  const fns = { ...manager, ...given };
  const own = deps.resolveVsp || given.resolveVsp || manager.resolveVsp;
  let versionCache = new Map();
  const controller = new AbortController();
  const d = () => ({ env, versionCache, signal: controller.signal });
  let lastResolved = null;
  return {
    async resolve() {
      const r = await own(d());
      lastResolved = r;
      return r;
    },
    last: () => lastResolved,
    recordedVersion: () => fns.recordedVersion(),
    checkUpdate: () => fns.checkUpdate(d()),
    installVsp: () => fns.installVsp(d()),
    updateVsp: () => fns.updateVsp(d()),
    rollbackVsp: () => fns.rollbackVsp(d()),
    dropCache() { versionCache = new Map(); },
    abort() { controller.abort(); },
    get aborted() { return controller.signal.aborted; },
  };
}

/**
 * @param {{
 *   fns: ReturnType<typeof vspFunctions>, env: object, log: object, checkMs: number,
 *   primary: object, secondary: object, notifyIfChanged: () => void, isEnded: () => boolean,
 *   toolResult: (text: string, isError?: boolean) => object,
 * }} deps primary: the main connection manager; secondary: the object from createSecondary
 */
export function createVspTool(deps) {
  const { fns, env, log, checkMs, primary, secondary, notifyIfChanged, isEnded, toolResult } = deps;

  const userSpecified = (r) => Boolean(env.RAPIA_VSP_PATH) || Boolean(r && r.managed === false);

  async function status() {
    const lines = [];
    let r = null;
    try { r = await fns.resolve(); } catch { /* reported below */ }
    if (!r) {
      lines.push(t('relay.vspStatusUnknown'));
    } else if (r.error) {
      lines.push(r.error);
    } else {
      lines.push(t('relay.vspLocation', r.path), t('relay.vspVersionLine', r.version));
      lines.push(t('relay.vspKind', userSpecified(r)));
      if (!userSpecified(r)) {
        let u = null;
        try { u = await fns.checkUpdate(); } catch { /* reported below */ }
        lines.push(u ? t('relay.vspLatest', u.latest, u.updateAvailable) : t('relay.vspLatestUnknown'));
      }
    }
    let kept = null;
    try { kept = manager.keptVspVersion(); } catch { kept = 'failed'; }
    if (kept === 'failed') lines.push(t('relay.vspKeptFailed'));
    else lines.push(kept ? t('relay.vspKept', kept) : t('relay.vspKeptNone'));
    return toolResult(lines.join('\n'));
  }

  /** install, update or rollback. Runs in the main queue: never interleaved with a connect or a forwarded call. */
  function change(action) {
    return primary.enqueue(async () => {
      if (isEnded()) return toolResult(t('relay.vspEnded'), true);
      let cur = null;
      try { cur = await fns.resolve(); } catch { /* unknown current version */ }
      if (userSpecified(cur)) return toolResult(action === 'install' ? t('relay.vspUserSpecifiedInstall') : t('relay.vspUserSpecified'), true);

      const type = `vsp_${action}`;
      const hadMain = Boolean(primary.current);
      const [, hadSecondary] = await Promise.all([primary.stop(type, { wait: true }), secondary.stopForVspChange(type)]);
      if (hadMain) notifyIfChanged();
      const tail = hadMain || hadSecondary ? `\n${t('relay.vspReconnect')}` : '';
      const from = cur && !cur.error ? cur.version ?? null : null;
      try {
        let fields;
        let msg;
        if (action === 'install') {
          const r = await fns.installVsp();
          fields = { from, to: r.version };
          msg = t('relay.vspDidInstall', ver(r.version));
        } else if (action === 'update') {
          const r = await fns.updateVsp();
          fields = { from: r.from ?? null, to: r.to };
          msg = t('relay.vspDidUpdate', ver(r.from), ver(r.to));
        } else {
          const r = await fns.rollbackVsp();
          fields = { from: r.from ?? null, to: r.to ?? null };
          msg = t('relay.vspDidRollback', ver(r.from), ver(r.to));
        }
        log.event(type, { ...fields, ok: true });
        return toolResult(msg + tail);
      } catch (e) {
        const reason = fns.aborted ? t('relay.vspAborted') : e && e.message ? String(e.message) : String(e);
        // The log keeps the Korean text of the abort whatever the display language is.
        const logged = fns.aborted ? tl('ko', 'relay.vspAborted') : reason;
        log.event(type, { from, to: null, ok: false, reason: logged.slice(0, 300) });
        return toolResult(reason + tail, true);
      } finally {
        fns.dropCache(); // the binary may have changed: the next resolve runs it again
      }
    });
  }

  /** rapia_vsp. Not async: install, update and rollback join the main queue in the order the calls arrived. */
  function call(args) {
    const action = args.action;
    if (!ACTIONS.includes(action)) return toolResult(t('relay.vspBadAction'), true);
    return action === 'status' ? status() : change(action);
  }

  /** The notice line for a newer vsp after a successful connect, or null. Waits at most checkMs. */
  async function updateNotice() {
    if (isEnded() || userSpecified(fns.last())) return null;
    const u = await within(() => fns.checkUpdate(), checkMs);
    return u && u.updateAvailable ? t('relay.vspNotice', u.latest, u.current) : null;
  }

  /**
   * The vsp version known without running anything (session_start, rapia_status), or null: for the managed copy the
   * version recorded in vsp/state.json, for a user-specified vsp the version of its last resolve.
   */
  function knownVersion() {
    const last = fns.last();
    const lastOk = last && !last.error && last.version ? last.version : null;
    if (userSpecified(last)) return lastOk;
    let recorded = null;
    try { recorded = fns.recordedVersion(); } catch { /* none */ }
    return recorded || lastOk;
  }

  return { call, updateNotice, knownVersion, abort: () => fns.abort() };
}
