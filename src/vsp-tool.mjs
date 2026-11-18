// The relay's side of the managed vsp copy: which vsp functions it uses, the rapia_vsp tool (status, install,
// update, rollback) and the one-line update notice after a successful rapia_connect.
import * as manager from './vsp-manager.mjs';
import { keptVspVersion } from './doctor.mjs';

export const VSP_CHECK_MS = 1500;
const ACTIONS = ['status', 'install', 'update', 'rollback'];

const T = {
  badAction: 'action은 status, install, update, rollback 중 하나여야 합니다.',
  userSpecified: '사용자가 지정한 vsp는 RAPIA가 바꾸지 않습니다.',
  userSpecifiedInstall: 'RAPIA_VSP_PATH로 vsp를 직접 지정한 상태입니다. 지정을 없앤 뒤 설치하세요.',
  reconnect: '연결을 끊었습니다. 다시 연결하세요.',
  ended: '세션이 끝나 vsp를 바꾸지 않았습니다.',
  notice: (u) => `vsp 새 버전 v${u.latest}이 있습니다(현재 v${u.current}). 올리려면 "vsp 업데이트해"라고 하세요.`,
};
const ver = (v) => (v ? `v${v}` : '알 수 없는 버전');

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
 * resolve() remembers its last answer (last()), so the update notice knows whether the connect used a
 * user-specified vsp without running vsp again.
 * @param {{ resolveVsp?: Function, vsp?: object }} deps
 * @param {object} env
 */
export function vspFunctions(deps, env) {
  const fns = { ...manager, ...(deps.vsp || {}) };
  const own = deps.resolveVsp || (deps.vsp && deps.vsp.resolveVsp);
  // The manager runs vsp --version synchronously: let the answer that was being written go out first.
  const base = own ? () => own({ env }) : async () => { await new Promise((r) => setImmediate(r)); return manager.resolveVsp({ env }); };
  let lastResolved = null;
  return {
    async resolve() {
      const r = await base();
      lastResolved = r;
      return r;
    },
    last: () => lastResolved,
    checkUpdate: () => fns.checkUpdate({ env }),
    installVsp: () => fns.installVsp({ env }),
    updateVsp: () => fns.updateVsp({ env }),
    rollbackVsp: () => fns.rollbackVsp({ env }),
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
      lines.push('vsp: 확인하지 못했습니다');
    } else if (r.error) {
      lines.push(r.error);
    } else {
      lines.push(`vsp 위치: ${r.path}`, `vsp 버전: v${r.version}`);
      lines.push(`종류: ${userSpecified(r) ? '사용자 지정 파일(RAPIA_VSP_PATH)' : 'RAPIA가 관리하는 사본'}`);
      if (!userSpecified(r)) {
        let u = null;
        try { u = await fns.checkUpdate(); } catch { /* reported below */ }
        lines.push(u ? `최신 버전: v${u.latest} (${u.updateAvailable ? '업데이트 가능' : '최신 상태'})` : '최신 버전: 확인하지 못했습니다');
      }
    }
    let kept = null;
    try { kept = keptVspVersion(); } catch { kept = 'failed'; }
    if (kept === 'failed') lines.push('보관 중인 이전 버전: 확인하지 못했습니다');
    else lines.push(kept ? `보관 중인 이전 버전: ${kept === 'unknown' ? '버전 미확인' : 'v' + kept}` : '보관 중인 이전 버전: 없음');
    return toolResult(lines.join('\n'));
  }

  /** install, update or rollback. Runs in the main queue: never interleaved with a connect or a forwarded call. */
  function change(action) {
    return primary.enqueue(async () => {
      if (isEnded()) return toolResult(T.ended, true);
      let cur = null;
      try { cur = await fns.resolve(); } catch { /* unknown current version */ }
      if (userSpecified(cur)) return toolResult(action === 'install' ? T.userSpecifiedInstall : T.userSpecified, true);

      const type = `vsp_${action}`;
      const hadMain = Boolean(primary.current);
      const [, hadSecondary] = await Promise.all([primary.stop(type, { wait: true }), secondary.stopForVspChange(type)]);
      if (hadMain) notifyIfChanged();
      const tail = hadMain || hadSecondary ? `\n${T.reconnect}` : '';
      const from = cur && !cur.error ? cur.version ?? null : null;
      try {
        let fields;
        let msg;
        if (action === 'install') {
          const r = await fns.installVsp();
          fields = { from, to: r.version };
          msg = `vsp ${ver(r.version)}을 설치했습니다.`;
        } else if (action === 'update') {
          const r = await fns.updateVsp();
          fields = { from: r.from ?? null, to: r.to };
          msg = `vsp를 ${ver(r.from)}에서 ${ver(r.to)}로 올렸습니다.`;
        } else {
          const r = await fns.rollbackVsp();
          fields = { from: r.from ?? null, to: r.to ?? null };
          msg = `vsp를 ${ver(r.from)}에서 ${ver(r.to)}로 되돌렸습니다.`;
        }
        log.event(type, { ...fields, ok: true });
        return toolResult(msg + tail);
      } catch (e) {
        const reason = e && e.message ? String(e.message) : String(e);
        log.event(type, { from, to: null, ok: false, reason: reason.slice(0, 300) });
        return toolResult(reason + tail, true);
      }
    });
  }

  /** rapia_vsp. Not async: install, update and rollback join the main queue in the order the calls arrived. */
  function call(args) {
    const action = args.action;
    if (!ACTIONS.includes(action)) return toolResult(T.badAction, true);
    return action === 'status' ? status() : change(action);
  }

  /** The notice line for a newer vsp after a successful connect, or null. Waits at most checkMs. */
  async function updateNotice() {
    if (isEnded() || userSpecified(fns.last())) return null;
    const u = await within(() => fns.checkUpdate(), checkMs);
    return u && u.updateAvailable ? T.notice(u) : null;
  }

  /** The resolved vsp version for session_start, or null. Waits at most checkMs; never throws. */
  async function sessionVersion() {
    const r = await within(() => fns.resolve(), checkMs);
    return r && !r.error && r.version ? r.version : null;
  }

  return { call, updateNotice, sessionVersion };
}
