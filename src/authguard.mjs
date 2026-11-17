import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic } from './store.mjs';

export const MAX_AUTH_FAILURES = 2;

const ID_RE = /^[0-9a-f]{8}$/;
const NETWORK_RE = /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|no such host|connection refused|i\/o timeout|certificate|x509|dial tcp/i;

export function checkId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('시스템 ID 형식이 올바르지 않습니다.');
}

function stateFile() {
  return dataPath('state', 'auth-fail.json');
}

function load(lenient = false) {
  let data;
  try {
    data = readJson(stateFile(), {});
  } catch (e) {
    if (!lenient) throw e;
    data = {};
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

/** Add one consecutive failure for the system and return the new count. */
export function recordAuthFailure(id) {
  checkId(id);
  const data = load();
  const count = (Number(data[id]?.count) || 0) + 1;
  data[id] = { count, lastAt: new Date().toISOString() };
  writeJsonAtomic(stateFile(), data);
  return count;
}

export function clearAuthFailures(id) {
  checkId(id);
  let corrupt = false;
  try {
    readJson(stateFile(), {});
  } catch {
    corrupt = true;
  }
  const data = load(true);
  if (!corrupt && !Object.hasOwn(data, id)) return;
  delete data[id];
  writeJsonAtomic(stateFile(), data);
}

export function isAuthBlocked(id) {
  checkId(id);
  return (Number(load()[id]?.count) || 0) >= MAX_AUTH_FAILURES;
}

/** True when the error text looks like a network or certificate problem, not a login rejection. */
export function isNetworkError(text) {
  return NETWORK_RE.test(String(text));
}
