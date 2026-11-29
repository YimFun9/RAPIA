// The work gate: per relay process state that a write needs before it reaches vsp (app folder, CTS, new object
// names) and the pure helpers the relay uses for it. The checks themselves run in relay.mjs after every older guard.
import path from 'node:path';
import { TRANSPORT_NO_EXACT_RE } from './cts-create.mjs';
import { view } from './i18n/index.mjs';

// An ABAP object name as registered: letters, digits, underscore, namespace slashes, $ (local packages).
export const OBJECT_NAME_RE = /^[A-Z0-9_/$]{1,40}$/;
// An ADT main object type as registered: four letters or digits (CLAS, DDLS, BDEF, TABL, ...).
export const OBJECT_TYPE_RE = /^[A-Z0-9]{4}$/;
export const TMP = '$TMP';

// The texts live in the catalogs (work.*); the language is read on every access.
// Only the refusals and notes listed here are exposed; the area also holds the texts of the answers the relay builds.
const WORK_KEYS = [
  'appUndeclared', 'ctsUndeclared', 'ctsMismatch', 'newName', 'lookupFailed', 'pending', 'ctsAutoDeclared',
  'ctsKept', 'nameUnknown', 'ctsNotConnected', 'ctsReadOnly', 'ctsBad', 'namesEmpty', 'entryBad', 'typeBad',
  'nameBad', 'appBoth', 'searchMissing', 'searchUnreadable', 'connectionLost',
];
export const WORK_MSG = view('work', {
  newName: (name, type, otherTypes = []) => [labelOf(name, type), otherTypes],
  lookupFailed: (name, reason, type) => [labelOf(name, type), reason],
}, WORK_KEYS);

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
