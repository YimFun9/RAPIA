import crypto from 'node:crypto';
import { dataPath } from './paths.mjs';
import { readJson, writeJsonAtomic } from './store.mjs';

/**
 * Fields of an existing system that can only be changed from the terminal (or by import). sid and client pin the
 * system's identity (--expect), so an agent must not be able to remove or change them. env is here because relabelling
 * a QA or PRD system as dev would drop the confirmation of rapia system readonly ... off. confirmed is here because
 * only the user, in a real terminal, may confirm a system registered from the conversation.
 */
export const PROTECTED_FIELDS = ['url', 'readOnly', 'auth', 'cookieFile', 'extraArgs', 'sid', 'client', 'env', 'confirmed'];

/** Fields whose change by import is shown field by field and needs the user's yes. */
export const IMPORT_CONFIRM_FIELDS = [...PROTECTED_FIELDS, 'user'];

const STRING_FIELDS = ['customer', 'url', 'client', 'sid', 'language', 'user', 'cookieFile', 'sapUser', 'transportTarget', 'softwareComponent'];
const SYSTEM_KEYS = [
  'id', 'name', 'customer', 'env', 'url', 'client', 'sid', 'language', 'auth', 'user', 'sapUser', 'transportTarget',
  'softwareComponent', 'cookieFile', 'readOnly', 'extraArgs', 'confirmed',
];

/**
 * A system registered from the conversation (rapia_system_save) is unconfirmed (confirmed: false) until the user
 * confirms its address and environment in a real terminal. A record without the field counts as confirmed (it was
 * made before the field existed, or in the terminal).
 */
export function isConfirmed(s) {
  return !s || s.confirmed !== false;
}

/** True when the record has a confirmed value that is not a boolean (hand-edited); rapia system edit repairs it. */
export function confirmedInvalid(s) {
  return Boolean(s) && s.confirmed !== undefined && typeof s.confirmed !== 'boolean';
}

/** Writable only when the record says exactly readOnly false and the system is confirmed. */
export function isWritableRecord(s) {
  return Boolean(s) && s.readOnly === false && isConfirmed(s);
}

/**
 * sapUser: the SAP user id that owns the tasks of transports RAPIA creates (vsp writes it as the task owner). It is
 * not the login id (with SAML that is an e-mail address) and is never used to log in. Stored upper-case.
 */
export const SAP_USER_ID_RE = /^[A-Za-z0-9_]{1,12}$/;
export const SAP_USER_ID_MESSAGE = 'SAP 사용자 ID는 비우거나 영문, 숫자, 밑줄로 된 12자 이내여야 합니다.';

/**
 * transportTarget: the transport target (for example /XXX_ATO/) new transport requests are created for. Without it
 * SAP creates a local request that can never be transported. Stored as given (trimmed).
 */
export const TRANSPORT_TARGET_RE = /^[^\u0000-\u001f\u007f"'<>]{1,30}$/;
export const TRANSPORT_TARGET_MESSAGE = 'CTS 대상은 비우거나 따옴표, 꺾쇠, 제어 문자 없이 30자 이내여야 합니다.';

/**
 * softwareComponent: the software component new transportable packages are created with. SAP does not take it from
 * the parent package and vsp cannot read it, so it is remembered per system. Stored upper-case.
 */
export const SOFTWARE_COMPONENT_RE = /^[A-Za-z0-9_/]{1,30}$/;
export const SOFTWARE_COMPONENT_MESSAGE = '소프트웨어 컴포넌트는 비우거나 영문, 숫자, 밑줄, 슬래시로 된 30자 이내여야 합니다.';
const ENVS = ['dev', 'qa', 'prd'];
const AUTHS = ['saml', 'basic', 'cookie'];

/** The Korean environment words a terminal answer may use for dev, qa and prd. */
const ENV_WORDS = { '개발': 'dev', '품질': 'qa', '운영': 'prd' };

/**
 * A typed environment answer as it is stored: the Korean words for development, quality and production become dev,
 * qa and prd; anything else is trimmed and lower-cased (DEV, QA, PRD in any case). Other values stay invalid.
 */
export function normalizeEnv(value) {
  const text = String(value ?? '').trim();
  return Object.hasOwn(ENV_WORDS, text) ? ENV_WORDS[text] : text.toLowerCase();
}

export const ENV_MESSAGE = '환경은 개발(DEV), 품질(QA), 운영(PRD) 중 하나여야 합니다.';

/** The cookie file RAPIA chooses for a cookie system with this id (rapia system add with an empty answer). */
export function defaultCookieFile(id) {
  return dataPath('cookies', `${id}.txt`);
}

/**
 * The name of an option element: lower case, _ read as -, without an =value part. Shared by the extra-option
 * check here and the --disallowed-ops merge in vsp-launch.mjs.
 */
export function optionName(a) {
  const l = String(a).toLowerCase();
  const eq = l.indexOf('=');
  return (eq < 0 ? l : l.slice(0, eq)).replace(/_/g, '-');
}

/**
 * extraArgs with every option element (one starting with --) in canonical spelling: the name lower case with -
 * for _, any =value part kept as given. Separate values and other elements are kept as they are.
 */
export function canonicalExtraArgs(args) {
  return args.map((a) => {
    if (typeof a !== 'string' || !a.startsWith('--')) return a;
    const eq = a.indexOf('=');
    return optionName(a) + (eq < 0 ? '' : a.slice(eq));
  });
}

// The extra vsp options a user may add (an allow-list): each takes the value its check accepts, or none.
const EXTRA_OPTIONS = {
  '--allowed-packages': (v) => v !== '' && !v.startsWith('-'),
  '--disallowed-ops': (v) => /^[A-Za-z]+$/.test(v),
  '--block-free-sql': null,
};

export const EXTRA_ARGS_ALLOWED = '쓸 수 있는 옵션: --allowed-packages <패키지>, --block-free-sql, --disallowed-ops <글자>';

/** The refusal for the rejected extra options. */
export function extraArgsMessage(bad) {
  return `허용되지 않는 추가 옵션입니다: ${bad.join(' ')}. ${EXTRA_ARGS_ALLOWED}`;
}

/**
 * The extraArgs elements outside the allow-list: --allowed-packages <value> or =<value> (value not starting with -),
 * --block-free-sql, --disallowed-ops <letters> or =<letters> (ASCII letters). Names match ignoring case, with _ read
 * as -. Everything else is rejected: other options, single-dash and short flags, bare words, a missing value.
 * An option with a bad separate value is reported together with that value.
 */
export function rejectedExtraArgs(args) {
  const list = Array.isArray(args) ? args : [];
  const bad = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (typeof a !== 'string') { bad.push(String(a)); continue; }
    const name = optionName(a);
    if (!a.startsWith('--') || !Object.hasOwn(EXTRA_OPTIONS, name)) { bad.push(a); continue; }
    const check = EXTRA_OPTIONS[name];
    const eq = a.indexOf('=');
    if (!check) {
      if (eq >= 0) bad.push(a);
      continue;
    }
    if (eq >= 0) {
      if (!check(a.slice(eq + 1))) bad.push(a);
      continue;
    }
    const next = list[i + 1];
    if (typeof next !== 'string' || next.startsWith('-')) { bad.push(a); continue; }
    i++; // the value belongs to the option
    if (!check(next)) bad.push(a, next);
  }
  return bad;
}

function file() {
  return dataPath('systems.json');
}

/** Code of the error thrown when systems.json cannot be read or does not have the expected shape. */
export const SYSTEMS_UNREADABLE = 'SYSTEMS_UNREADABLE';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function unreadable(message) {
  const e = new Error(message);
  e.code = SYSTEMS_UNREADABLE;
  return e;
}

/**
 * The registry's systems. Throws an error with code SYSTEMS_UNREADABLE when the file cannot be read, is not JSON,
 * or is not { systems: [ {...}, ... ] } (a missing systems key is an empty list).
 */
function load() {
  let data;
  try {
    data = readJson(file(), { systems: [] });
  } catch (e) {
    throw unreadable(e && e.message ? e.message : String(e));
  }
  const bad = () => unreadable(`${file()} 파일의 형식이 올바르지 않습니다.`);
  if (!isPlainObject(data)) throw bad();
  if (data.systems === undefined) return [];
  if (!Array.isArray(data.systems) || !data.systems.every(isPlainObject)) throw bad();
  return data.systems;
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

/**
 * The current name of the record with system's id (it may have been renamed since a connection started), or
 * system.name when the record is gone or the registry cannot be read. Never throws.
 */
export function currentNameOf(system) {
  try {
    const r = load().find((s) => s.id === system.id);
    return r && typeof r.name === 'string' && r.name ? r.name : system.name;
  } catch {
    return system.name;
  }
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
  if (key === 'readOnly' || key === 'env' || key === 'auth' || key === 'confirmed') return value;
  if (key === 'extraArgs') return Array.isArray(value) ? canonicalExtraArgs(value) : value;
  let text = String(value ?? '').trim();
  if (key === 'url') text = text.replace(/\/+$/, '');
  if (key === 'sapUser' || key === 'softwareComponent') text = text.toUpperCase();
  return text;
}

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Apply one upsert to the in-memory list. Validates; does not save.
 * opts.allowProtected: every field is taken (terminal and import). opts.allowNewCookie: a NEW system may be created
 * with auth cookie; its cookie file is then always defaultCookieFile(id), never a given one. Nothing else changes:
 * an existing system's auth stays protected.
 */
function applyUpsert(systems, input, opts) {
  const allowProtected = opts.allowProtected === true;
  const allowNewCookie = opts.allowNewCookie === true;
  const key = nameKey(input.name);
  const index = systems.findIndex((s) => nameKey(s.name) === key);
  const created = index < 0;

  const given = {};
  for (const k of ['env', 'name', 'auth', ...STRING_FIELDS, 'readOnly', 'extraArgs', 'confirmed']) {
    if (input[k] !== undefined) given[k] = normalizeField(k, input[k]);
  }

  let system;
  const changed = [];
  if (created) {
    if (!allowProtected && !allowNewCookie && given.auth === 'cookie') {
      throw new Error('쿠키 방식 시스템은 터미널에서만 등록할 수 있습니다');
    }
    // Only new names: an existing name is left as it is.
    const chars = nameCharProblems(given.name);
    if (chars.length) throw new Error(chars[0]);
    const env = given.env ?? 'dev';
    const id = crypto.randomBytes(4).toString('hex');
    let cookieFile = '';
    if (allowProtected) cookieFile = given.cookieFile ?? '';
    else if (given.auth === 'cookie') cookieFile = defaultCookieFile(id);
    system = {
      id,
      name: given.name ?? '',
      customer: given.customer ?? '',
      env,
      url: given.url ?? '',
      client: given.client ?? '',
      sid: given.sid ?? '',
      language: given.language ?? '',
      auth: given.auth ?? 'saml',
      user: given.user ?? '',
      cookieFile,
      readOnly: allowProtected && given.readOnly !== undefined ? given.readOnly : env !== 'dev',
      extraArgs: allowProtected && given.extraArgs !== undefined ? given.extraArgs : [],
      // Made outside the terminal (rapia_system_save): unconfirmed. The terminal and import may say otherwise.
      confirmed: allowProtected ? given.confirmed ?? true : false,
      ...(given.sapUser ? { sapUser: given.sapUser } : {}),
      ...(given.transportTarget ? { transportTarget: given.transportTarget } : {}),
      ...(given.softwareComponent ? { softwareComponent: given.softwareComponent } : {}),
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

/**
 * The key two names are "similar" by: NFC normalised, lower case, every run of whitespace (any kind) one space,
 * trimmed. rapia system add asks about such a name; rapia_system_save refuses to create one.
 */
function looseKey(name) {
  return String(name ?? '').normalize('NFC').replace(/\p{Cf}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * An existing system whose name differs from name only by Unicode normalisation, letter case or whitespace, but is
 * not the same trimmed name. Null when there is none.
 */
export function findSimilarSystem(name) {
  const exact = String(name ?? '').trim();
  const key = looseKey(name);
  if (!key) return null;
  return load().find((s) => s.name !== exact && looseKey(s.name) === key) ?? null;
}

// Characters a new name may not contain: they change the meaning of a command line the user is told to paste
// (PowerShell and cmd), cannot be typed at all, or are invisible (control and format characters such as zero-width
// spaces and bidi marks, which make two names look the same).
const NAME_BAD_CHAR_RE = /["`$%;|&<>\p{Cc}\p{Cf}]/gu;

/** A character as it is shown in a refusal: control and format characters as U+XXXX. */
const charShown = (ch) => (/[\p{Cc}\p{Cf}]/u.test(ch) ? `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}` : ch);

/** The refusal for the characters of name a new name may not contain, or [] when there are none. */
export function nameCharProblems(name) {
  const bad = [...new Set(String(name ?? '').match(NAME_BAD_CHAR_RE) ?? [])];
  return bad.length ? [`이름에 쓸 수 없는 문자가 있습니다: ${bad.map(charShown).join(' ')}`] : [];
}

/** True when name can be put between double quotes in a command the user is told to run. */
export function nameIsSafe(name) {
  return nameCharProblems(name).length === 0;
}

/**
 * The name as it goes into a suggested command: the name itself, or a placeholder (the Korean word for name in angle
 * brackets) for an older name with
 * characters that would change the command. nameNote gives the sentence that then says where to find the name.
 */
export function nameInCommand(name) {
  return nameIsSafe(name) ? String(name) : '<이름>';
}
export function nameNote(name) {
  return nameIsSafe(name) ? '' : ' (이름은 rapia system list에서 확인)';
}

/** The problems of name as the name of the system exceptId (or of a new system when exceptId is null). */
export function nameProblems(name, exceptId = null) {
  const text = String(name ?? '').trim();
  if (!text) return ['이름이 비어 있습니다.'];
  if (/^[0-9]+$/.test(text)) return ['이름을 숫자만으로 지을 수 없습니다(번호와 구분되지 않습니다).'];
  const chars = nameCharProblems(text);
  if (chars.length) return chars;
  const other = load().find((s) => s.id !== exceptId && nameKey(s.name) === nameKey(text));
  return other ? [`같은 이름의 시스템이 이미 있습니다: ${other.name}`] : [];
}

/**
 * Rename the system with this id. Everything else (password, login failures, cookie file) is keyed by the id, so
 * only the name changes. Throws with the name problems.
 */
export function renameSystem(id, newName) {
  const problems = nameProblems(newName, id);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  const systems = load();
  const index = systems.findIndex((s) => s.id === id);
  if (index < 0) throw new Error('시스템을 찾을 수 없습니다.');
  const system = { ...systems[index], name: String(newName).trim() };
  systems[index] = system;
  save(systems);
  return system;
}

/**
 * Put a record back exactly as it was (every field, by its id): the rollback of a terminal command that changed it.
 * A record whose id is gone is added again.
 */
export function restoreSystem(record) {
  const systems = load();
  const index = systems.findIndex((s) => s.id === record.id);
  if (index < 0) systems.push({ ...record });
  else systems[index] = { ...record };
  save(systems);
}

/** Remove the record with this id (the rollback of a system created by the same command). */
export function removeSystemById(id) {
  save(load().filter((s) => s.id !== id));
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
  if (!ENVS.includes(s.env)) problems.push(ENV_MESSAGE);
  if (!AUTHS.includes(s.auth)) problems.push('인증 방식은 saml, basic, cookie 중 하나여야 합니다.');
  if ((s.auth === 'saml' || s.auth === 'basic') && !s.user) problems.push('이 인증 방식에는 사용자가 필요합니다.');
  if (s.auth === 'cookie' && !s.cookieFile) problems.push('쿠키 인증에는 쿠키 파일이 필요합니다.');
  if (s.sid && !/^[A-Za-z0-9]{3}$/.test(s.sid)) problems.push('SID는 비우거나 영숫자 3자여야 합니다.');
  if (s.language && !/^[A-Za-z]{2}$/.test(s.language)) problems.push('언어는 비우거나 영문 2자여야 합니다.');
  if (s.sapUser !== undefined && s.sapUser !== '' && !(typeof s.sapUser === 'string' && SAP_USER_ID_RE.test(s.sapUser))) {
    problems.push(SAP_USER_ID_MESSAGE);
  }
  if (s.transportTarget !== undefined && s.transportTarget !== ''
    && !(typeof s.transportTarget === 'string' && TRANSPORT_TARGET_RE.test(s.transportTarget))) {
    problems.push(TRANSPORT_TARGET_MESSAGE);
  }
  if (s.softwareComponent !== undefined && s.softwareComponent !== ''
    && !(typeof s.softwareComponent === 'string' && SOFTWARE_COMPONENT_RE.test(s.softwareComponent))) {
    problems.push(SOFTWARE_COMPONENT_MESSAGE);
  }
  if (typeof s.readOnly !== 'boolean') problems.push('읽기 전용은 true 또는 false여야 합니다');
  if (s.confirmed !== undefined && typeof s.confirmed !== 'boolean') problems.push('확인 여부는 true 또는 false여야 합니다');
  const args = s.extraArgs === undefined ? [] : s.extraArgs;
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    problems.push('추가 옵션은 문자열 목록이어야 합니다.');
  } else {
    const bad = rejectedExtraArgs(args);
    if (bad.length > 0) problems.push(extraArgsMessage(bad));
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

/** The environment as it is shown: upper case (DEV, QA, PRD). It is stored and compared in lower case. */
export function envShown(env) {
  return String(env || '').toUpperCase();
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
      // A new item whose name has a character new names may not have is skipped; the others are still imported.
      if (!before && nameCharProblems(rest.name).length) {
        items.push({ name: label, created: false, skipped: true, badName: true, changes: [] });
        return;
      }
      // A NEW system from a file is unconfirmed whatever the file says: the user confirms it when registering its
      // password or cookies (an export file can be written by anyone). Existing systems keep their state unless the
      // file changes it, which is shown for the per-system yes.
      const r = applyUpsert(systems, before ? rest : { ...rest, confirmed: false }, { allowProtected: true });
      const changes = before
        ? IMPORT_CONFIRM_FIELDS.filter((k) => (k === 'confirmed' ? isConfirmed(before) !== isConfirmed(r.system) : !sameValue(before[k], r.system[k]))).map((k) => ({ field: k, from: before[k], to: r.system[k] }))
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
    badNames: items.filter((x) => x.badName).map((x) => x.name),
  };
}
