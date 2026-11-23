// One connection to a registered SAP system: a vsp child that passed the connect probe.
import fs from 'node:fs';
import { getSecretRecord } from './secrets.mjs';
import { validateSystem, nameInCommand, nameNote, isWritableRecord, confirmedInvalid } from './systems.mjs';
import { callTimeoutSec } from './store.mjs';
import { buildLaunch, PROBE } from './vsp-launch.mjs';
import { resultText, MSG } from './guards.mjs';

export { callTimeoutSec };

const LIST_TIMEOUT_MS = 30000;
/** The connect probe's own limit, independent of callTimeoutSec (a silent SAP must not hold a connect for minutes). */
export const PROBE_TIMEOUT_MS = 45000;

// Cookie names that carry a session or a credential.
const SESSION_COOKIE_RE = /session|sso|token|auth|saml|jwt/i;

/**
 * Values of a Netscape cookie file worth redacting. For each line that is not a comment (#HttpOnly_ lines are
 * cookies) the value is the last tab-separated field and the name the one before it. A value is redacted when it
 * is 16 characters or longer, or when its name looks like a session or credential cookie and it is 8 or longer
 * (short plain values such as sap-client=100 would otherwise be hidden in ordinary results).
 * An unreadable file gives none.
 */
function cookieValues(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) continue;
    const fields = line.split('\t');
    const value = fields[fields.length - 1].trim();
    const name = fields.length >= 2 ? fields[fields.length - 2].trim() : '';
    if (value.length >= 16 || (value.length >= 8 && SESSION_COOKIE_RE.test(name))) out.push(value);
  }
  return out;
}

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
 *   onSecret?: (secret: string) => void, transportsForCreate?: boolean, ownerUser?: string,
 * }} opts transportsForCreate and ownerUser: only src/cts-create.mjs passes them (see buildLaunch); connection
 *   managers never do.
 * @returns {Promise<{ system: object, readOnly: boolean, launch: object, secret: string | null, redact: string[], vspVersion: string }>}
 */
export async function prepareConnection(opts) {
  const { system, forceReadOnly = false, resolveVsp, baseEnv = process.env, transportsForCreate = false, ownerUser = '' } = opts;

  // A record that does not validate (hand-edited, or from an older version) is never connected.
  const problems = validateSystem(system);
  if (problems.length > 0) {
    const list = problems.map((p) => p.replace(/\.$/, '')).join(', ');
    const n = nameInCommand(system.name);
    // A broken confirmed value is repaired by rapia system edit (it asks the confirmation question).
    const edit = confirmedInvalid(system) ? `, rapia system edit "${n}"` : '';
    throw new Error(`등록 정보가 올바르지 않아 연결하지 않았습니다: ${list}. 터미널에서 rapia system readonly "${n}" on|off, rapia system options "${n}" --${edit} 또는 rapia system add로 고치세요.${nameNote(system.name)}`);
  }

  const vsp = await resolveVsp();
  if (!vsp || vsp.error) throw new Error(vsp && vsp.error ? vsp.error : 'vsp를 찾을 수 없습니다.');

  let secret = null;
  if (system.auth !== 'cookie') {
    const rec = getSecretRecord(system.id);
    // The password goes only to the address and account it was registered for.
    if (rec && (rec.url !== system.url || rec.user !== system.user)) {
      throw new Error(`등록 뒤에 주소나 아이디가 바뀌었습니다. 터미널에서 rapia system set-password "${nameInCommand(system.name)}"으로 비번을 다시 등록하세요.${nameNote(system.name)}`);
    }
    secret = rec ? rec.password : null;
  }
  // Strings never to show: the password, or the values of a cookie connection's cookie file.
  const redact = system.auth === 'cookie' ? cookieValues(system.cookieFile) : secret ? [secret] : [];
  if (opts.onSecret) for (const s of redact) opts.onSecret(s);

  // A cookie system without its cookie file: the user is told how to get the cookies (R7).
  if (system.auth === 'cookie' && !fs.existsSync(system.cookieFile)) throw new Error(MSG.cookieMissing(system.name));

  let launch;
  try {
    launch = buildLaunch(system, { vspPath: vsp.path, secret, baseEnv, forceReadOnly, transportsForCreate, ownerUser });
  } catch (e) {
    if (e.message === '비번이 등록되지 않았습니다') {
      throw new Error(`비번이 등록되지 않았습니다. 터미널에서 rapia system set-password "${nameInCommand(system.name)}" 명령으로 등록하세요.${nameNote(system.name)}`);
    }
    throw e;
  }
  // Writable only when the record says exactly false and the system is confirmed (review 5, O1).
  return { system, readOnly: !isWritableRecord(system) || forceReadOnly, launch, secret, redact, vspVersion: vsp.version || '' };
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
    redact: prepared.redact ?? (secret ? [secret] : []),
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
      const r = await forwardCall({ name: PROBE.name, arguments: PROBE.arguments }, PROBE_TIMEOUT_MS);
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

