// Shared test harness for the relay: runs createRelay over in-memory streams with the fake vsp as child.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createRelay } from '../src/relay.mjs';
import { startVspChild } from '../src/vsp-child.mjs';
import { createLineReader, writeMessage } from '../src/jsonrpc.mjs';
import { upsertSystem, findSystem } from '../src/systems.mjs';
import { setSecret } from '../src/secrets.mjs';
import * as manager from '../src/vsp-manager.mjs';

export const FAKE_VSP = fileURLToPath(new URL('./fake-vsp.mjs', import.meta.url));

const open = new Set();
const tempDirs = new Set();
const ORIGINAL_HOME = process.env.RAPIA_HOME;

/** New temp folder, removed by cleanupHarnesses. */
export function tempDir(prefix = 'rapia-relay-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.add(dir);
  return dir;
}

/** Text of a tools/call response: the content texts joined with newlines. */
export function text(res) {
  return ((res.result && res.result.content) || []).map((c) => c.text).join('\n');
}

const unexpected = (name) => async () => { throw new Error(`unexpected ${name} call in a test`); };

/** Stubs for the vsp manager. The recorded version matches the default resolver stub. */
function stubVsp(ownResolver) {
  return {
    checkUpdate: async () => null, installVsp: unexpected('installVsp'), updateVsp: unexpected('updateVsp'), rollbackVsp: unexpected('rollbackVsp'),
    recordedVersion: ownResolver ? () => null : () => '2.62.1',
  };
}

/** The real vsp manager on the test's RAPIA_HOME with injected runVersion and fetch (fetch fails unless given). */
function realVsp(extra) {
  const inject = { fetch: async () => { throw new Error('no network in tests'); }, ...extra };
  const wrap = (fn) => (d) => fn({ ...d, ...inject });
  return {
    resolveVsp: wrap(manager.resolveVsp), checkUpdate: wrap(manager.checkUpdate), installVsp: wrap(manager.installVsp),
    updateVsp: wrap(manager.updateVsp), rollbackVsp: wrap(manager.rollbackVsp), recordedVersion: manager.recordedVersion,
  };
}

/**
 * @param {object} childEnv extra env for the fake vsp child (can be changed later via h.childEnv)
 * @param {{
 *   home?: string, env?: object, now?: () => number, resolveVsp?: Function, switchWaitMs?: number,
 *   vsp?: { resolveVsp?, checkUpdate?, installVsp?, updateVsp?, rollbackVsp?, recordedVersion? }, vspCheckMs?: number,
 *   realVsp?: { runVersion?: Function, fetch?: Function },
 * }} opts vsp: stubs for the vsp manager functions (resolveVsp here is passed as deps.vsp.resolveVsp);
 *   realVsp: use the real manager with these injected (overridden per function by opts.vsp)
 */
export async function harness(childEnv = {}, opts = {}) {
  const home = opts.home || tempDir();
  process.env.RAPIA_HOME = home;
  const input = new PassThrough();
  const output = new PassThrough();
  let nextId = 1;
  const pending = new Map();
  const outChunks = [];

  const h = {
    home,
    childEnv: { ...childEnv },
    notifications: [],
    spawnCount: 0,
    spawnError: null, // when set, the next spawns reject with this error
    closed: false,
    unmatched: [], // responses without a waiting call (for example id null)
  };
  const waiters = []; // { method, count, resolve }

  const reader = createLineReader((msg) => {
    if (msg.method !== undefined && msg.id === undefined) {
      h.notifications.push(msg);
      for (const w of [...waiters]) {
        if (h.count(w.method) >= w.count) { waiters.splice(waiters.indexOf(w), 1); w.resolve(); }
      }
      return;
    }
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); p(msg); } else h.unmatched.push(msg);
  });
  output.on('data', (chunk) => { outChunks.push(chunk); reader.push(chunk); });

  const spawnLaunch = (launch, childOpts) => {
    h.spawnCount++;
    if (h.spawnError) return Promise.reject(h.spawnError); // a spawn that fails before any child output
    return startVspChild({
      command: process.execPath,
      args: [FAKE_VSP, ...launch.args],
      env: { ...launch.env, ...h.childEnv },
    }, childOpts);
  };

  // A RAPIA_VSP_PATH of the machine running the tests must not change what a test sees.
  const env = { ...process.env };
  delete env.RAPIA_VSP_PATH;
  // The top-level resolver is left unset when a test gives one through opts.vsp or uses the real manager.
  const ownResolver = Boolean(opts.resolveVsp || (opts.vsp && opts.vsp.resolveVsp) || opts.realVsp);
  const relay = createRelay({
    input,
    output,
    env: { ...env, ...(opts.env || {}) },
    resolveVsp: opts.resolveVsp || (ownResolver ? undefined : async () => ({ path: process.execPath, version: '2.62.1' })),
    // No test reaches GitHub: no update is ever found, and install, update and rollback fail unless a test stubs them.
    vsp: { ...(opts.realVsp ? realVsp(opts.realVsp) : stubVsp(ownResolver)), ...(opts.vsp || {}) },
    vspCheckMs: opts.vspCheckMs,
    spawnLaunch,
    now: opts.now,
    switchWaitMs: opts.switchWaitMs,
    // Never the real registry: a test gives its own reader (and platform) or there is none.
    readUserPath: opts.readUserPath,
    platform: opts.platform,
  });

  h.call = (method, params) => new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    writeMessage(input, { jsonrpc: '2.0', id, method, params });
  });
  h.notify = (method, params) => writeMessage(input, { jsonrpc: '2.0', method, params });
  h.raw = (line) => input.write(line + '\n');
  /** Number of notifications received so far with this method. */
  h.count = (method) => h.notifications.filter((n) => n.method === method).length;
  /** Resolves once `count` notifications with this method have arrived in total. */
  h.waitForNotification = (method, count) => new Promise((resolve) => {
    if (h.count(method) >= count) resolve();
    else waiters.push({ method, count, resolve });
  });
  h.init = async () => {
    const r = await h.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    h.notify('notifications/initialized', {});
    return r;
  };
  h.addSystem = (fields, password) => {
    const input = { url: 'https://s.example.invalid', client: '100', user: 'u@example.invalid', ...fields };
    const { system } = upsertSystem(input, { allowProtected: true });
    if (password !== null && password !== undefined) setSecret(system.id, password, { url: system.url, user: system.user });
    return system;
  };
  h.system = (name) => findSystem(name);
  /**
   * For tests whose purpose is not the work gate: declare work without an app folder and, when given, the CTS (needs
   * a connected writable system), and register new object names. Each answer is checked.
   */
  h.declareWork = async (transport, names) => {
    const steps = [['rapia_work_app', { none: true }]];
    if (transport) steps.push(['rapia_work_cts', { transport }]);
    if (names && names.length) steps.push(['rapia_work_names', { names }]);
    for (const [name, args] of steps) {
      const r = await h.call('tools/call', { name, arguments: args });
      if (!r.result || r.result.isError) throw new Error(`${name} failed: ${text(r)}`);
    }
  };
  /** Runs the relay's periodic idle check once (with the injected clock) and waits for what it does. */
  h.tick = () => relay.tick();
  h.rawLog = () => {
    const dir = path.join(home, 'logs');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.log')).sort(); } catch { return ''; }
    return files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
  };
  h.events = () => h.rawLog().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  h.everything = () => Buffer.concat(outChunks).toString('utf8') + '\n' + h.rawLog();
  h.close = async () => {
    if (h.closed) return;
    h.closed = true;
    input.end();
    await relay.done;
    open.delete(h);
  };

  open.add(h);
  return h;
}

/** Close every open harness, remove temp folders, restore RAPIA_HOME. Use in afterEach. */
export async function cleanupHarnesses() {
  for (const h of [...open]) await h.close();
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  tempDirs.clear();
  if (ORIGINAL_HOME === undefined) delete process.env.RAPIA_HOME;
  else process.env.RAPIA_HOME = ORIGINAL_HOME;
}
