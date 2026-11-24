// The work gate: per relay process state that a write needs before it reaches vsp (app folder, CTS, new object
// names) and the pure helpers the relay uses for it. The checks themselves run in relay.mjs after every older guard.
import path from 'node:path';
import { TRANSPORT_NO_EXACT_RE } from './cts-create.mjs';

// An ABAP object name as registered: letters, digits, underscore, namespace slashes, $ (local packages).
export const OBJECT_NAME_RE = /^[A-Z0-9_/$]{1,40}$/;
// An ADT main object type as registered: four letters or digits (CLAS, DDLS, BDEF, TABL, ...).
export const OBJECT_TYPE_RE = /^[A-Z0-9]{4}$/;
export const TMP = '$TMP';

export const WORK_MSG = Object.freeze({
  appUndeclared: '이 대화의 앱 폴더를 정하지 않아 SAP에 쓰지 않았습니다. rapia_app_find로 앱 폴더를 찾고(없으면 사용자에게 물어 rapia_app_create로 만든 뒤) rapia_work_app으로 정하세요. 폴더 없이 작업하는 것은 사용자가 그렇게 하라고 했을 때만 rapia_work_app의 none으로 정하세요.',
  ctsUndeclared: '이 작업의 CTS를 정하지 않아 SAP에 쓰지 않았습니다. 사용자에게 "사용할 CTS가 있습니까?"라고 물어, 있으면 받은 번호를 rapia_work_cts로 정하고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만드세요.',
  ctsMismatch: (given, declared) => `이 호출의 CTS(${given})가 이 작업에 정한 CTS(${declared})와 달라 SAP에 쓰지 않았습니다. 정한 CTS로 다시 부르세요. 다른 CTS를 써야 하면 먼저 사용자에게 묻고, 사용자가 바꾸라고 한 뒤에만 rapia_work_cts로 바꾸세요.`,
  // otherTypes: the types this name is registered under when the call's type is not one of them.
  newName: (name, type, otherTypes = []) => `${labelOf(name, type)}은(는) 아직 없는 오브젝트라 SAP에 쓰지 않았습니다. 새로 만들 오브젝트는 사용자에게 이름을 확인받은 뒤 rapia_work_names로 이름과 종류를 등록하세요. 스스로 등록하지 마세요.`
    + (otherTypes.length ? ` 이 이름은 ${otherTypes.join(', ')} 종류로만 등록돼 있습니다. 종류가 다른 오브젝트는 따로 확인받아 등록해야 합니다.` : ''),
  lookupFailed: (name, reason, type) => `${labelOf(name, type)}이(가) 이미 있는 오브젝트인지 확인하지 못해 SAP에 쓰지 않았습니다(${reason}). 다시 시도하거나, 사용자에게 이 이름을 확인받은 뒤 rapia_work_names로 이름과 종류를 등록하면 쓸 수 있습니다.`,
  pending: (n) => `[RAPIA] 작업이 끝나면 rapia_app_history로 이력을 기록하세요 (기록하지 않은 쓰기 ${n}건).`,
  ctsAutoDeclared: (no) => `[RAPIA] 이 작업의 CTS를 ${no}(으)로 정했습니다.`,
  ctsKept: (declared, created) => `[RAPIA] 이 작업에는 이미 CTS ${declared}가 정해져 있어 새 CTS ${created}(으)로 바꾸지 않았습니다. 새 CTS를 쓰려면 사용자에게 묻고, 사용자가 바꾸라고 한 뒤에만 rapia_work_cts로 바꾸세요.`,
  nameUnknown: (tool) => `${tool}가 만들 오브젝트의 이름을 알 수 없어 SAP에 쓰지 않았습니다. 이 도구로 새 오브젝트를 만들어야 하면 사용자에게 알리세요.`,
  ctsNotConnected: '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.',
  ctsReadOnly: '이 시스템은 읽기 전용이라 CTS를 정할 수 없습니다.',
  ctsBad: 'transport는 CTS 번호(예: ABCK900001) 또는 "$TMP"여야 합니다.',
  namesEmpty: 'names에 사용자가 확인한 새 오브젝트를 { name, type } 모양으로 하나 이상 넘기세요.',
  entryBad: 'names의 항목은 이름과 종류를 함께 적은 { name, type } 모양이어야 합니다 (예: { "name": "ZR_ORDER", "type": "DDLS" }). 아무 이름도 등록하지 않았습니다.',
  typeBad: (v) => `오브젝트 종류로 쓸 수 없는 값입니다: ${JSON.stringify(String(v ?? ''))}. 영문과 숫자 4자의 종류 코드를 쓰세요 (CLAS 클래스, INTF 인터페이스, DDLS CDS 뷰, BDEF 동작 정의, SRVD 서비스 정의, SRVB 서비스 바인딩, DDLX 메타데이터 확장, TABL 테이블, PROG 프로그램, FUGR 함수 그룹, FUNC 함수 모듈, DEVC 패키지). 아무 이름도 등록하지 않았습니다.`,
  nameBad: (v) => `오브젝트 이름으로 쓸 수 없는 값입니다: ${JSON.stringify(String(v ?? ''))}. 영문 대문자, 숫자, 밑줄, 슬래시, $만 40자 이내로 쓸 수 있습니다. 아무 이름도 등록하지 않았습니다.`,
  appBoth: 'none과 folder를 함께 넘길 수 없습니다. 폴더 없이 작업하면 none: true만, 앱 폴더가 있으면 root와 folder만 넘기세요.',
  searchMissing: '이 vsp에 SearchObject 도구가 없음',
  searchUnreadable: '검색 결과를 읽을 수 없음',
  connectionLost: '확인하는 동안 연결이 끊어짐',
});

/** A name with its type when one is known: `ZR_ORDER (BDEF)`. */
function labelOf(name, type) {
  return type ? `${name} (${type})` : name;
}

/** The state of one relay process. app: null (undeclared), 'none', or { rootReal, folder }. */
export function createWorkState() {
  return {
    app: null,
    cts: null, // '<number>' upper case or '$TMP'
    ctsSystemId: null, // the system the CTS was declared on
    names: new Set(), // registered new objects as 'TYPE:NAME' keys (upper case)
    known: new Set(), // 'TYPE:NAME' keys found to exist on the connected system in this session
    pending: 0,
    systemId: null, // the system of the last successful connect
  };
}

/** Forget what belongs to one system: the CTS, the registered names and the existence cache. */
export function clearSystemPart(work) {
  work.cts = null;
  work.ctsSystemId = null;
  work.names.clear();
  work.known.clear();
}

/** The declared CTS from a rapia_work_cts argument: upper-case number or '$TMP'; null when malformed. */
export function ctsValueOf(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim().toUpperCase();
  if (t === TMP) return TMP;
  return TRANSPORT_NO_EXACT_RE.test(t) ? t : null;
}

/**
 * The entries of rapia_work_names, each { name, type } upper-cased and trimmed, or { error } with the message for
 * the first malformed entry (nothing is registered then).
 */
export function namesOf(list) {
  if (!Array.isArray(list) || list.length === 0) return { error: WORK_MSG.namesEmpty };
  const entries = [];
  for (const raw of list) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { error: WORK_MSG.entryBad };
    if (raw.type === undefined || raw.name === undefined) return { error: WORK_MSG.entryBad };
    const name = typeof raw.name === 'string' ? raw.name.trim().toUpperCase() : '';
    if (!OBJECT_NAME_RE.test(name)) return { error: WORK_MSG.nameBad(raw.name) };
    const type = typeof raw.type === 'string' ? raw.type.trim().toUpperCase() : '';
    if (!OBJECT_TYPE_RE.test(type)) return { error: WORK_MSG.typeBad(raw.type) };
    entries.push({ name, type });
  }
  return { entries };
}

const keyOf = (name, type) => `${type}:${name}`;

/** Adds checked entries to the registered new objects. */
export function registerNames(work, entries) {
  for (const e of entries) work.names.add(keyOf(e.name, e.type));
}

/** The types a name is registered under, in the order registered. */
export function registeredTypes(work, name) {
  return [...work.names].filter((k) => k.slice(k.indexOf(':') + 1) === name).map((k) => k.slice(0, k.indexOf(':')));
}

/**
 * Whether a new object of this name and type is registered. A call whose type cannot be told (type null) passes when
 * the name is registered under any type, because such a tool could never be matched otherwise.
 */
export function isRegistered(work, name, type) {
  return type ? work.names.has(keyOf(name, type)) : registeredTypes(work, name).length > 0;
}

/** The registered new objects for display: `ZR_ORDER (DDLS), ZR_ORDER (BDEF)`. */
export function registeredList(work) {
  return [...work.names].map((k) => labelOf(k.slice(k.indexOf(':') + 1), k.slice(0, k.indexOf(':'))));
}

const lower = (s) => String(s).toLowerCase();
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Whether a write tool can create an object, the object name when one can be told (upper case, or null) and the
 * object type when one can be told (upper case ADT main type such as CLAS, DDLS, TABL, DEVC, FUGR, or FUNC for a
 * function module; null when unknown).
 * - WriteSource: always checked (mode and method are not trusted), name and object_type from the arguments.
 * - ImportFromFile: name and type from the file name (abapGit style, # stands for a namespace slash).
 * - CloneObject: the new object is target_name, its type object_type.
 * - CreateTable: TABL; CreatePackage: DEVC; every other Create* tool: name only.
 * - DeployZip and Install* tools create objects whose names the call does not give: creates, no name.
 * EditSource and every other tool never create.
 * @returns {{ creates: boolean, name: string | null, type: string | null }}
 */
export function createdObjectOf(tool, args) {
  const a = args && typeof args === 'object' ? args : {};
  const t = lower(tool);
  const upper = (v) => (v ? v.toUpperCase() : null);
  const none = { creates: false, name: null, type: null };
  if (t === 'writesource') return { creates: true, name: upper(str(a.name)), type: upper(str(a.object_type)) };
  if (t === 'importfromfile') return { creates: true, ...importedObjectOf(str(a.file_path)) };
  if (t === 'cloneobject') return { creates: true, name: upper(str(a.target_name)), type: upper(str(a.object_type)) };
  if (t === 'createtable') return { creates: true, name: upper(str(a.name)), type: 'TABL' };
  if (t === 'createpackage') return { creates: true, name: upper(str(a.name)), type: 'DEVC' };
  if (t.startsWith('create')) return { creates: true, name: upper(str(a.name)), type: null };
  if (t === 'deployzip' || t.startsWith('install')) return { creates: true, name: null, type: null };
  return none;
}

// File kinds ImportFromFile takes (the part after the object name), and the object type each one creates or changes.
const FILE_TYPES = [
  [/^prog\.abap$/, 'PROG'], [/^clas(\.[a-z_]+)?\.abap$/, 'CLAS'], [/^intf\.abap$/, 'INTF'], [/^fugr\.abap$/, 'FUGR'],
  [/^func\.abap$/, 'FUNC'], [/^ddls\.asddls$/, 'DDLS'], [/^bdef\.asbdef$/, 'BDEF'], [/^srvd\.srvdsrv$/, 'SRVD'],
];

/**
 * The object of an ImportFromFile file name: `<name>.<kind>` as in FILE_TYPES. A function module in the abapGit
 * form `<group>.fugr.<module>.abap` is the module (FUNC), not its group. `#` in a name is a namespace slash.
 * @returns {{ name: string | null, type: string | null }}
 */
function importedObjectOf(file) {
  const base = file ? path.basename(file.replace(/\\/g, '/')).trim() : '';
  const parts = base.toLowerCase().split('.');
  const nameOf = (s) => (s ? s.replace(/#/g, '/').toUpperCase() : null);
  if (parts.length === 4 && parts[1] === 'fugr' && parts[3] === 'abap') return { name: nameOf(parts[2]), type: 'FUNC' };
  const kind = parts.slice(1).join('.');
  const hit = FILE_TYPES.find(([re]) => re.test(kind));
  return { name: nameOf(parts[0]), type: hit ? hit[1] : null };
}

/** The JSON value of a result text, or of its part from the first [ or {; undefined when none parses. */
function looseJson(text) {
  const tries = [text];
  const i = text.search(/[[{]/);
  if (i > 0) tries.push(text.slice(i));
  for (const t of tries) {
    try { return JSON.parse(t); } catch { /* next */ }
  }
  return undefined;
}

const NAME_KEYS = ['name', 'objectname', 'object_name'];
const TYPE_KEYS = ['type', 'objecttype', 'object_type'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The value of the first own key of o whose lower-case form is in keys, when it is a string. */
const field = (o, keys) => {
  for (const [k, v] of Object.entries(o)) if (keys.includes(k.toLowerCase()) && typeof v === 'string') return v.trim();
  return null;
};

/**
 * The hit entries of a search answer: the objects of a top-level list, or of a list held directly by a top-level
 * object (for example { "results": [...] }; every such list is read). Nested values below an entry never count.
 * The JSON value null is an empty answer: the real vsp answers a search without hits with the text null.
 * null when there is no list of hits.
 */
function hitEntries(value) {
  if (value === null) return [];
  if (Array.isArray(value)) return value.filter(isObj);
  if (isObj(value)) {
    const lists = Object.values(value).filter((v) => Array.isArray(v));
    if (lists.length) return lists.flat().filter(isObj);
    if (field(value, NAME_KEYS) !== null) return [value]; // a single hit object
  }
  return null;
}

/**
 * Whether an ADT search type (for example CLAS/OC, DDLS/DF, FUGR/FF) is the expected object type. FUNC is a function
 * module (FUGR/FF); FUGR is a function group (FUGR but not FUGR/FF); every other type compares the part before '/'.
 */
export function sameObjectType(hitType, expected) {
  const full = hitType.toUpperCase();
  const main = full.split('/')[0];
  if (expected === 'FUNC') return full === 'FUGR/FF';
  if (expected === 'FUGR') return main === 'FUGR' && full !== 'FUGR/FF';
  // An include is listed as PROG/I, a program as PROG/P (the include case is not verified on a real system).
  if (expected === 'INCL') return full === 'PROG/I';
  if (expected === 'PROG') return main === 'PROG' && full !== 'PROG/I';
  return main === expected;
}

/**
 * Whether a SearchObject answer lists the object: a top-level hit with exactly this name (any case) and, when both
 * the expected type and the hit's type are known, the same type. null when the answer cannot be read (not JSON, or
 * no list of hits).
 */
export function searchLists(text, name, type = null) {
  const value = looseJson(String(text ?? '').trim());
  const entries = value === undefined ? null : hitEntries(value);
  if (!entries) return null;
  return entries.some((e) => {
    const n = field(e, NAME_KEYS);
    if (n === null || n.toUpperCase() !== name) return false;
    const t = field(e, TYPE_KEYS);
    return !type || !t || sameObjectType(t, type);
  });
}
