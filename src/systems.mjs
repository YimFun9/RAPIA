import crypto from 'node:crypto';
import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic } from './store.mjs';

/**
 * Fields of an existing system that can only be changed from the terminal (or by import). sid and client pin the
 * system's identity (--expect), so an agent must not be able to remove or change them.
 */
export const PROTECTED_FIELDS = ['url', 'readOnly', 'auth', 'cookieFile', 'extraArgs', 'sid', 'client'];

/** Fields whose change by import is shown field by field and needs the user's yes. */
export const IMPORT_CONFIRM_FIELDS = [...PROTECTED_FIELDS, 'user'];

const STRING_FIELDS = ['customer', 'url', 'client', 'sid', 'language', 'user', 'cookieFile'];
const SYSTEM_KEYS = ['id', 'name', 'customer', 'env', 'url', 'client', 'sid', 'language', 'auth', 'user', 'cookieFile', 'readOnly', 'extraArgs'];
const ENVS = ['dev', 'qa', 'prd'];
const AUTHS = ['saml', 'basic', 'cookie'];

// extraArgs elements starting with one of these change address, account, auth, mode, read-only or the call
// timeout the relay sets (a second --call-timeout after it would override it).
const FORBIDDEN_ARG_PREFIXES = [
  '--url', '--service', '--client', '--user', '-u', '--password', '--pass', '-p',
  '--saml-', '--cookie-', '--sso', '--browser-auth', '--credential-cmd',
  '--transport-cmd', '--transport-arg', '--mode', '--read-only', '--insecure',
  '--system', '-s', '--expect', '--language', '--allowed-ops',
  '--enable-transports', '--allow-transportable-edits', '--transport-choice', '--call-timeout',
];

// The same prefixes in lower case, plus the single-dash spelling of every long option (vsp's flag parser
// accepts both). Genuine short flags (-u, -p, -s) stay prefix matches as they are.
const FORBIDDEN_ARG_MATCHERS = [...new Set(FORBIDDEN_ARG_PREFIXES.flatMap((p) => (p.startsWith('--') ? [p, p.slice(1)] : [p])))];

/** An option element in lower case with _ read as - in its name (up to the first =); values stay as they are. */
function normalisedOption(a) {
  const l = a.toLowerCase();
  if (!l.startsWith('-')) return l;
  const eq = l.indexOf('=');
  return eq < 0 ? l.replace(/_/g, '-') : l.slice(0, eq).replace(/_/g, '-') + l.slice(eq);
}

/**
 * The extraArgs elements that would override address, account, auth, mode, read-only or the call timeout
 * (case-insensitive, and _ counts as - in option names so --read_only is caught like --read-only).
 */
export function forbiddenExtraArgs(args) {
  return (Array.isArray(args) ? args : []).filter((a) => typeof a === 'string'
    && FORBIDDEN_ARG_MATCHERS.some((p) => normalisedOption(a).startsWith(p)));
}

function file() {
  return dataPath('systems.json');
}

function load() {
  const data = readJson(file(), { systems: [] });
  return Array.isArray(data.systems) ? data.systems : [];
}

function save(systems) {
  // Rebuild from known keys so stray keys (for example a hand-added password) never survive a save.
  const clean = systems.map((sys) =>
    Object.fromEntries(SYSTEM_KEYS.filter((k) => sys[k] !== undefined).map((k) => [k, sys[k]])));
  writeJsonAtomic(file(), { systems: clean });
}

function nameKey(name) {
  return String(name ?? '').trim().toLowerCase();
}

export function listSystems() {
  return load();
}

/** Exact name lookup (trimmed, case-insensitive). Never reads digits as a list number. */
export function findSystemByName(name) {
  const key = nameKey(name);
  return load().find((s) => nameKey(s.name) === key) ?? null;
}

export function findSystem(ref) {
  const text = String(ref ?? '').trim();
  const systems = load();
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    return n >= 1 ? systems[n - 1] ?? null : null;
  }
  const key = nameKey(text);
  return systems.find((s) => nameKey(s.name) === key) ?? null;
}

function normalizeField(key, value) {
  if (key === 'name') return String(value ?? '').trim();
  // readOnly, env and auth are kept as given so validateSystem can reject bad values.
  if (key === 'readOnly' || key === 'env' || key === 'auth') return value;
  if (key === 'extraArgs') return Array.isArray(value) ? [...value] : value;
  let text = String(value ?? '').trim();
  if (key === 'url') text = text.replace(/\/+$/, '');
  return text;
}

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Apply one upsert to the in-memory list. Validates; does not save. */
function applyUpsert(systems, input, opts) {
  const allowProtected = opts.allowProtected === true;
  const key = nameKey(input.name);
  const index = systems.findIndex((s) => nameKey(s.name) === key);
  const created = index < 0;

  const given = {};
  for (const k of ['env', 'name', 'auth', ...STRING_FIELDS, 'readOnly', 'extraArgs']) {
    if (input[k] !== undefined) given[k] = normalizeField(k, input[k]);
  }

  let system;
  const changed = [];
  if (created) {
    if (!allowProtected && given.auth === 'cookie') {
      throw new Error('쿠키 방식 시스템은 터미널에서만 등록할 수 있습니다');
    }
    const env = given.env ?? 'dev';
    system = {
      id: crypto.randomBytes(4).toString('hex'),
      name: given.name ?? '',
      customer: given.customer ?? '',
      env,
      url: given.url ?? '',
      client: given.client ?? '',
      sid: given.sid ?? '',
      language: given.language ?? '',
      auth: given.auth ?? 'saml',
      user: given.user ?? '',
      cookieFile: allowProtected ? given.cookieFile ?? '' : '',
      readOnly: allowProtected && given.readOnly !== undefined ? given.readOnly : env !== 'dev',
      extraArgs: allowProtected && given.extraArgs !== undefined ? given.extraArgs : [],
    };
  } else {
    system = { ...systems[index] };
    for (const [k, v] of Object.entries(given)) {
      if (k === 'name') continue; // keep the stored spelling of the name
      if (!allowProtected && PROTECTED_FIELDS.includes(k)) continue;
      if (!sameValue(system[k], v)) {
        system[k] = v;
        changed.push(k);
      }
    }
  }

  const problems = validateSystem(system);
  if (problems.length > 0) throw new Error(problems.join('\n'));

  if (created) systems.push(system);
  else systems[index] = system;
  return { system, created, changed };
}

export function upsertSystem(input, opts = {}) {
  const systems = load();
  const result = applyUpsert(systems, input, opts);
  save(systems);
  return result;
}

export function removeSystem(ref) {
  const target = findSystem(ref);
  if (!target) return null;
  save(load().filter((s) => s.id !== target.id));
  return target;
}

export function validateSystem(s) {
  const problems = [];
  if (!s.name || !String(s.name).trim()) problems.push('이름이 비어 있습니다.');
  else if (/^[0-9]+$/.test(String(s.name).trim())) problems.push('이름을 숫자만으로 지을 수 없습니다(번호와 구분되지 않습니다).');
  if (!/^https:\/\/\S+$/.test(s.url ?? '')) problems.push('주소는 https:// 로 시작해야 합니다.');
  else if (/^https:\/\/[^/?#]*@/.test(s.url)) problems.push('주소에 계정 정보를 넣을 수 없습니다');
  if (!/^\d{3}$/.test(s.client ?? '')) problems.push('클라이언트는 숫자 3자리여야 합니다.');
  if (!ENVS.includes(s.env)) problems.push('환경은 dev, qa, prd 중 하나여야 합니다.');
  if (!AUTHS.includes(s.auth)) problems.push('인증 방식은 saml, basic, cookie 중 하나여야 합니다.');
  if ((s.auth === 'saml' || s.auth === 'basic') && !s.user) problems.push('이 인증 방식에는 사용자가 필요합니다.');
  if (s.auth === 'cookie' && !s.cookieFile) problems.push('쿠키 인증에는 쿠키 파일이 필요합니다.');
  if (s.sid && !/^[A-Za-z0-9]{3}$/.test(s.sid)) problems.push('SID는 비우거나 영숫자 3자여야 합니다.');
  if (s.language && !/^[A-Za-z]{2}$/.test(s.language)) problems.push('언어는 비우거나 영문 2자여야 합니다.');
  if (typeof s.readOnly !== 'boolean') problems.push('읽기 전용은 true 또는 false여야 합니다');
  const args = s.extraArgs === undefined ? [] : s.extraArgs;
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    problems.push('추가 옵션은 문자열 목록이어야 합니다.');
  } else {
    const bad = forbiddenExtraArgs(args);
    if (bad.length > 0) problems.push(`추가 옵션에 허용되지 않는 값이 있습니다: ${bad.join(' ')}`);
  }
  return problems;
}

export function maskUser(user) {
  const text = String(user ?? '');
  const at = text.indexOf('@');
  const local = at >= 0 ? text.slice(0, at) : text;
  const head = local.length <= 4 ? local.slice(0, 1) : local.slice(0, 4);
  return `${head}***${at >= 0 ? '@…' : ''}`;
}

export function describeSystem(s) {
  const who = s.auth === 'cookie' ? '쿠키' : maskUser(s.user);
  return [s.name, who, s.readOnly ? '읽기 전용' : null].filter(Boolean).join('  ');
}

export function exportSystems() {
  return { rapiaExport: 1, systems: load().map(({ id, ...rest }) => rest) };
}

/**
 * Apply every item of an export file in memory. Items whose name is in skip (name keys) are left as they are.
 * @returns {{ systems: object[], items: { name: string, created: boolean, skipped: boolean, changes: { field: string, from: any, to: any }[] }[] }}
 *   changes: the IMPORT_CONFIRM_FIELDS of an existing system that the item changes
 */
function planImport(data, skip) {
  if (!data || data.rapiaExport !== 1 || !Array.isArray(data.systems)) {
    throw new Error('RAPIA 내보내기 파일이 아닙니다.');
  }
  const systems = load();
  const items = [];
  data.systems.forEach((item, i) => {
    const isObj = item && typeof item === 'object';
    const label = isObj && String(item.name ?? '').trim() ? String(item.name).trim() : `#${i + 1}`;
    try {
      if (!isObj) throw new Error('항목 형식이 올바르지 않습니다.');
      const { id, ...rest } = item;
      const key = nameKey(rest.name);
      const before = systems.find((s) => nameKey(s.name) === key);
      if (before && skip.has(key)) {
        items.push({ name: before.name, created: false, skipped: true, changes: [] });
        return;
      }
      const r = applyUpsert(systems, rest, { allowProtected: true });
      const changes = before
        ? IMPORT_CONFIRM_FIELDS.filter((k) => !sameValue(before[k], r.system[k])).map((k) => ({ field: k, from: before[k], to: r.system[k] }))
        : [];
      items.push({ name: r.system.name, created: r.created, skipped: false, changes });
    } catch (e) {
      throw new Error(`${label}: ${e.message}`);
    }
  });
  return { systems, items };
}

/** What importSystems would do, without saving: per item whether it is new and which confirmed fields change. */
export function previewImport(data) {
  return planImport(data, new Set()).items;
}

/**
 * All-or-nothing: every item is validated and applied in memory, saved once at the end.
 * @param {{ skip?: string[] }} [opts] skip: names of existing systems to leave unchanged (the user declined them)
 */
export function importSystems(data, opts = {}) {
  const { systems, items } = planImport(data, new Set((opts.skip ?? []).map(nameKey)));
  save(systems);
  return {
    added: items.filter((x) => x.created).map((x) => x.name),
    updated: items.filter((x) => !x.created && !x.skipped).map((x) => x.name),
  };
}
