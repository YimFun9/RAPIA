// One connection to a registered SAP system: a vsp child that passed the connect probe.
import { getSecret } from './secrets.mjs';
import { getSetting } from './store.mjs';
import { buildLaunch, PROBE } from './vsp-launch.mjs';

const LIST_TIMEOUT_MS = 30000;

function resultText(result) {
  const parts = (result && Array.isArray(result.content) ? result.content : [])
    .filter((c) => c && typeof c.text === 'string').map((c) => c.text);
  return parts.join('\n');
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
 * Starts vsp for `system`, lists its tools and runs the probe. Throws an Error with a Korean message on failure;
 * the child is stopped before throwing.
 * @param {{
 *   system: object, forceReadOnly?: boolean,
 *   resolveVsp: () => Promise<{ path: string, version?: string } | { error: string }>,
 *   spawnLaunch: Function, baseEnv?: object,
 *   onSecret?: (secret: string) => void,
 *   onNotification?: (msg: object) => void,
 *   onExit?: (code: number, stderrTail: string) => void,
 * }} opts
 */
export async function openConnection(opts) {
  const { system, forceReadOnly = false, resolveVsp, spawnLaunch, baseEnv = process.env } = opts;

  const vsp = await resolveVsp();
  if (!vsp || vsp.error) throw new Error(vsp && vsp.error ? vsp.error : 'vsp를 찾을 수 없습니다.');

  const secret = system.auth === 'cookie' ? null : getSecret(system.id);
  if (secret && opts.onSecret) opts.onSecret(secret);

  let launch;
  try {
    launch = buildLaunch(system, { vspPath: vsp.path, secret, baseEnv, forceReadOnly });
  } catch (e) {
    if (e.message === '비번이 등록되지 않았습니다') {
      throw new Error(`비번이 등록되지 않았습니다. 터미널에서 rapia system set-password ${system.name} 명령으로 등록하세요.`);
    }
    throw e;
  }

  const child = await spawnLaunch(launch, {
    onNotification: opts.onNotification,
    onExit: opts.onExit,
    redact: secret ? [secret] : [],
  });

  const conn = {
    system,
    readOnly: Boolean(system.readOnly || forceReadOnly),
    vspVersion: vsp.version || '',
    tools: [],
    stopping: false,
    get alive() { return child.alive && !conn.stopping; },
    stderrTail: () => child.stderrTail(),
    forwardCall,
    stop,
  };

  /** Forward one tools/call to the child and return its JSON-RPC result. */
  function forwardCall(params, timeoutMs) {
    return child.request('tools/call', params, timeoutMs);
  }

  async function stop() {
    conn.stopping = true;
    await child.stop();
  }

  try {
    conn.tools = await listAllTools(child);
    if (conn.tools.some((t) => t && t.name === PROBE.name)) {
      const r = await forwardCall({ name: PROBE.name, arguments: PROBE.arguments }, getSetting('callTimeoutSec') * 1000);
      if (r && r.isError) throw new Error(`연결 확인 조회가 실패했습니다: ${resultText(r) || '원인 불명'}`);
    }
  } catch (e) {
    await stop();
    throw e;
  }
  return conn;
}
