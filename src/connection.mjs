// One connection to a registered SAP system: a vsp child that passed the connect probe.
import { getSecretRecord } from './secrets.mjs';
import { validateSystem } from './systems.mjs';
import { callTimeoutSec } from './store.mjs';
import { buildLaunch, PROBE } from './vsp-launch.mjs';
import { resultText } from './guards.mjs';

export { callTimeoutSec };

const LIST_TIMEOUT_MS = 30000;

async function listAllTools(child) {
  const tools = [];
  let cursor;
  for (let page = 0; page < 50; page++) {
    const r = await child.request('tools/list', cursor ? { cursor } : {}, LIST_TIMEOUT_MS);
    if (Array.isArray(r.tools)) tools.push(...r.tools);
    if (!r.nextCursor) break;
    cursor = r.nextCursor;
  }
  return tools;
}

/**
 * The cheap checks that need no child: vsp is found and the launch can be built (secret, cookie file, extraArgs).
 * Throws an Error with a Korean message on failure.
 * @param {{
 *   system: object, forceReadOnly?: boolean, baseEnv?: object,
 *   resolveVsp: () => Promise<{ path: string, version?: string } | { error: string }>,
 *   onSecret?: (secret: string) => void,
 * }} opts
 * @returns {Promise<{ system: object, readOnly: boolean, launch: object, secret: string | null, vspVersion: string }>}
 */
export async function prepareConnection(opts) {
  const { system, forceReadOnly = false, resolveVsp, baseEnv = process.env } = opts;

  // A record that does not validate (hand-edited, or from an older version) is never connected.
  const problems = validateSystem(system);
  if (problems.length > 0) {
    const list = problems.map((p) => p.replace(/\.$/, '')).join(', ');
    throw new Error(`등록 정보가 올바르지 않아 연결하지 않았습니다: ${list}. 터미널에서 rapia system add로 다시 등록하세요.`);
  }

  const vsp = await resolveVsp();
  if (!vsp || vsp.error) throw new Error(vsp && vsp.error ? vsp.error : 'vsp를 찾을 수 없습니다.');

  let secret = null;
  if (system.auth !== 'cookie') {
    const rec = getSecretRecord(system.id);
    // The password goes only to the address and account it was registered for.
    if (rec && (rec.url !== system.url || rec.user !== system.user)) {
      throw new Error(`등록 뒤에 주소나 아이디가 바뀌었습니다. 터미널에서 rapia system set-password "${system.name}"으로 비번을 다시 등록하세요.`);
    }
    secret = rec ? rec.password : null;
  }
  if (secret && opts.onSecret) opts.onSecret(secret);

  let launch;
  try {
    launch = buildLaunch(system, { vspPath: vsp.path, secret, baseEnv, forceReadOnly });
  } catch (e) {
    if (e.message === '비번이 등록되지 않았습니다') {
      throw new Error(`비번이 등록되지 않았습니다. 터미널에서 rapia system set-password "${system.name}" 명령으로 등록하세요.`);
    }
    throw e;
  }
  // Writable only when the record says exactly false.
  return { system, readOnly: system.readOnly !== false || forceReadOnly, launch, secret, vspVersion: vsp.version || '' };
}

/**
 * Starts vsp from a prepared launch, lists its tools and runs the probe. Throws an Error with a Korean message on
 * failure; the child is stopped before throwing.
 * @param {Awaited<ReturnType<typeof prepareConnection>>} prepared
 * @param {{
 *   spawnLaunch: Function,
 *   onNotification?: (msg: object) => void,
 *   onExit?: (code: number, stderrTail: string) => void,
 * }} opts
 */
export async function startConnection(prepared, opts) {
  const { system, launch, secret } = prepared;
  const child = await opts.spawnLaunch(launch, {
    onNotification: opts.onNotification,
    onExit: opts.onExit,
    redact: secret ? [secret] : [],
  });

  const inflight = new Set(); // forwarded tools/call requests not yet answered

  const conn = {
    system,
    readOnly: prepared.readOnly,
    vspVersion: prepared.vspVersion,
    tools: [],
    stopping: false,
    get alive() { return child.alive && !conn.stopping; },
    stderrTail: () => child.stderrTail(),
    forwardCall,
    refreshTools,
    drain,
    stop,
  };

  /** Forward one tools/call to the child and return its JSON-RPC result. */
  function forwardCall(params, timeoutMs) {
    const p = child.request('tools/call', params, timeoutMs);
    inflight.add(p);
    const forget = () => inflight.delete(p);
    p.then(forget, forget);
    return p;
  }

  /** List the child's tools again (after it announced a change). */
  async function refreshTools() {
    conn.tools = await listAllTools(child);
    return conn.tools;
  }

  /** Wait until the forwarded calls in flight are answered, at most limitMs. */
  async function drain(limitMs) {
    if (inflight.size === 0) return;
    let timer;
    await Promise.race([
      Promise.allSettled([...inflight]),
      new Promise((r) => { timer = setTimeout(r, limitMs); }),
    ]);
    clearTimeout(timer);
  }

  async function stop() {
    conn.stopping = true;
    await child.stop();
  }

  try {
    conn.tools = await listAllTools(child);
    if (conn.tools.some((t) => t && t.name === PROBE.name)) {
      const r = await forwardCall({ name: PROBE.name, arguments: PROBE.arguments }, callTimeoutSec() * 1000);
      if (r && r.isError) {
        const err = new Error(`연결 확인 조회가 실패했습니다: ${resultText(r) || '원인 불명'}`);
        err.probeText = resultText(r);
        throw err;
      }
    }
  } catch (e) {
    await stop();
    if (e && typeof e === 'object' && e.stderrTail === undefined) e.stderrTail = child.stderrTail();
    throw e;
  }
  return conn;
}

/** prepareConnection followed by startConnection. */
export async function openConnection(opts) {
  return startConnection(await prepareConnection(opts), opts);
}
