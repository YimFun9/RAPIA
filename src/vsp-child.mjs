// One vsp child process: start, MCP initialize, requests by id, stop.
import { spawn } from 'node:child_process';
import { t } from './i18n/index.mjs';
import { createLineReader, writeMessage } from './jsonrpc.mjs';

const STDERR_RAW_KEEP = 16000; // kept before redaction, so a secret is never cut in half before it is replaced
const STDERR_TAIL = 2000; // what is shown, after redaction
const INIT_TIMEOUT_MS = 30000;
const STOP_WAIT_MS = 2000;
const EXIT_GRACE_MS = 200;
const PROTOCOL_VERSION = '2025-06-18';

/** Replace every non-empty string of `redact` with ***. */
export function redactText(textValue, redact = []) {
  let out = String(textValue ?? '');
  const list = redact.filter((s) => typeof s === 'string' && s !== '').sort((a, b) => b.length - a.length);
  for (const s of list) out = out.split(s).join('***');
  return out;
}

function failure(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * @param {{ command: string, args: string[], env: object }} launch
 * @param {{ onNotification?: (msg: object) => void, onExit?: (code: number, stderrTail: string) => void, redact?: string[] }} [opts]
 * @returns {Promise<{ request: Function, stop: () => Promise<void>, alive: boolean, stderrTail: () => string }>}
 */
export function startVspChild(launch, opts = {}) {
  const redact = opts.redact || [];
  let stderr = '';
  let nextId = 1;
  const pending = new Map(); // id -> { resolve, reject, timer }
  let exited = false;
  let resolveClosed;
  const closed = new Promise((r) => { resolveClosed = r; });

  const proc = spawn(launch.command, launch.args, {
    env: launch.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const tail = () => redactText(stderr, redact).slice(-STDERR_TAIL);

  const child = {
    alive: true,
    stderrTail: tail,
    request,
    stop,
  };

  function settle(id) {
    const p = pending.get(id);
    if (!p) return null;
    pending.delete(id);
    if (p.timer) clearTimeout(p.timer);
    return p;
  }

  function onMessage(msg) {
    try {
      if (!msg || typeof msg !== 'object') return;
      const hasId = msg.id !== undefined && msg.id !== null;
      if (typeof msg.method === 'string') {
        if (hasId) {
          // The relay does not serve requests from vsp.
          writeMessage(proc.stdin, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
        } else if (opts.onNotification) {
          opts.onNotification(msg);
        }
        return;
      }
      if (!hasId) return;
      const p = settle(msg.id);
      if (!p) return; // unknown id: ignore
      if (msg.error) {
        const err = failure(redactText(msg.error.message || t('relay.vspError'), redact), 'rpc');
        err.rpcError = msg.error;
        p.reject(err);
      } else {
        p.resolve(msg.result ?? {});
      }
    } catch { /* a bad message must not break the reader */ }
  }

  const reader = createLineReader(onMessage);
  proc.stdout.on('data', (chunk) => { try { reader.push(chunk); } catch { /* handled in onMessage */ } });
  proc.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_RAW_KEEP);
  });
  proc.stdin.on('error', () => { /* child gone; exit handling rejects the requests */ });

  function onGone(code) {
    if (exited) return;
    exited = true;
    child.alive = false;
    for (const id of [...pending.keys()]) {
      settle(id).reject(failure(`${t('relay.vspExitedWithCode', code)}${tail() ? '\n' + tail() : ''}`, 'exit'));
    }
    resolveClosed();
    try { if (opts.onExit) opts.onExit(code, tail()); } catch { /* never throw from the exit path */ }
  }
  proc.on('close', (code) => onGone(code ?? -1));
  // 'close' can be held back by a grandchild that keeps the pipes open. 'exit' marks the child dead at once;
  // the requests are ended at 'close' or after a short grace that lets an answer already in the pipe arrive.
  proc.on('exit', (code) => {
    child.alive = false;
    const timer = setTimeout(() => {
      onGone(code ?? -1);
      for (const s of [proc.stdout, proc.stderr, proc.stdin]) { try { s.destroy(); } catch { /* ignore */ } }
    }, EXIT_GRACE_MS);
    timer.unref();
    closed.then(() => clearTimeout(timer));
  });
  proc.on('error', (e) => {
    stderr = (stderr + `\n${e.message}`).slice(-STDERR_RAW_KEEP);
    onGone(-1);
  });

  function request(method, params, timeoutMs) {
    if (exited || !child.alive) return Promise.reject(failure(`${t('relay.vspExited')}${tail() ? '\n' + tail() : ''}`, 'exit'));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null };
      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          if (settle(id)) reject(failure(t('relay.vspNoAnswer', Math.round(timeoutMs / 1000)), 'timeout'));
        }, timeoutMs);
      }
      pending.set(id, entry);
      writeMessage(proc.stdin, { jsonrpc: '2.0', id, method, params });
    });
  }

  async function stop() {
    if (exited) return;
    try { proc.stdin.end(); } catch { /* ignore */ }
    let timer;
    const waited = await Promise.race([
      closed.then(() => true),
      new Promise((r) => { timer = setTimeout(() => r(false), STOP_WAIT_MS); }),
    ]);
    clearTimeout(timer);
    if (!waited) {
      try { proc.kill(); } catch { /* ignore */ }
      await Promise.race([closed, new Promise((r) => { timer = setTimeout(r, STOP_WAIT_MS); })]);
      clearTimeout(timer);
    }
  }

  return (async () => {
    try {
      await request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'rapia', version: '0' },
      }, INIT_TIMEOUT_MS);
    } catch (e) {
      await stop();
      const why = e.code === 'timeout'
        ? t('relay.vspStartTimeout')
        : e.code === 'exit' ? t('relay.vspStartExit') : t('relay.vspInitFailed', e.message);
      const err = failure(`${why}${tail() ? '\n' + tail() : ''}`, e.code);
      err.stderrTail = tail();
      throw err;
    }
    writeMessage(proc.stdin, { jsonrpc: '2.0', method: 'notifications/initialized' });
    return child;
  })();
}
