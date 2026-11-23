// The work gate: per relay process state that a write needs before it reaches vsp (app folder, CTS, new object
// names) and the pure helpers the relay uses for it. The checks themselves run in relay.mjs after every older guard.
import path from 'node:path';
import { TRANSPORT_NO_EXACT_RE } from './cts-create.mjs';

// An ABAP object name as registered: letters, digits, underscore, namespace slashes, $ (local packages).
export const OBJECT_NAME_RE = /^[A-Z0-9_/$]{1,40}$/;
export const TMP = '$TMP';

export const WORK_MSG = Object.freeze({
  appUndeclared: '이 대화의 앱 폴더를 정하지 않아 SAP에 쓰지 않았습니다. rapia_app_find로 앱 폴더를 찾고(없으면 사용자에게 물어 rapia_app_create로 만든 뒤) rapia_work_app으로 정하세요. 폴더 없이 작업하는 것은 사용자가 그렇게 하라고 했을 때만 rapia_work_app의 none으로 정하세요.',
  ctsUndeclared: '이 작업의 CTS를 정하지 않아 SAP에 쓰지 않았습니다. 사용자에게 "사용할 CTS가 있습니까?"라고 물어, 있으면 받은 번호를 rapia_work_cts로 정하고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만드세요.',
  ctsMismatch: (given, declared) => `이 호출의 CTS(${given})가 이 작업에 정한 CTS(${declared})와 달라 SAP에 쓰지 않았습니다. 정한 CTS로 다시 부르세요. 다른 CTS를 써야 하면 먼저 사용자에게 묻고, 사용자가 바꾸라고 한 뒤에만 rapia_work_cts로 바꾸세요.`,
  newName: (name) => `${name}은(는) 아직 없는 오브젝트라 SAP에 쓰지 않았습니다. 새로 만들 오브젝트의 이름은 사용자에게 확인받은 뒤 rapia_work_names로 등록하세요. 이름을 스스로 등록하지 마세요.`,
  lookupFailed: (name, reason) => `${name}이(가) 이미 있는 오브젝트인지 확인하지 못해 SAP에 쓰지 않았습니다(${reason}). 다시 시도하거나, 사용자에게 이 이름을 확인받은 뒤 rapia_work_names로 등록하면 쓸 수 있습니다.`,
  pending: (n) => `[RAPIA] 작업이 끝나면 rapia_app_history로 이력을 기록하세요 (기록하지 않은 쓰기 ${n}건).`,
  ctsAutoDeclared: (no) => `[RAPIA] 이 작업의 CTS를 ${no}(으)로 정했습니다.`,
  ctsNotConnected: '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.',
  ctsReadOnly: '이 시스템은 읽기 전용이라 CTS를 정할 수 없습니다.',
  ctsBad: 'transport는 CTS 번호(예: ABCK900001) 또는 "$TMP"여야 합니다.',
  namesEmpty: 'names에 사용자가 확인한 새 오브젝트 이름을 하나 이상 넘기세요.',
  nameBad: (v) => `오브젝트 이름으로 쓸 수 없는 값입니다: ${JSON.stringify(String(v ?? ''))}. 영문 대문자, 숫자, 밑줄, 슬래시, $만 40자 이내로 쓸 수 있습니다. 아무 이름도 등록하지 않았습니다.`,
  appBoth: 'none과 folder를 함께 넘길 수 없습니다. 폴더 없이 작업하면 none: true만, 앱 폴더가 있으면 root와 folder만 넘기세요.',
  searchMissing: '이 vsp에 SearchObject 도구가 없음',
  searchUnreadable: '검색 결과를 읽을 수 없음',
  connectionLost: '확인하는 동안 연결이 끊어짐',
});

/** The state of one relay process. app: null (undeclared), 'none', or { rootReal, folder }. */
export function createWorkState() {
  return {
    app: null,
    cts: null, // '<number>' upper case or '$TMP'
    ctsSystemId: null, // the system the CTS was declared on
    names: new Set(), // registered new object names (upper case)
    known: new Set(), // names found to exist on the connected system in this session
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

/** The names of rapia_work_names upper-cased and trimmed, or { bad } with the first malformed value. */
export function namesOf(list) {
  if (!Array.isArray(list) || list.length === 0) return { empty: true };
  const out = [];
  for (const raw of list) {
    const v = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!OBJECT_NAME_RE.test(v)) return { bad: raw };
    out.push(v);
  }
  return { names: out };
}

const lower = (s) => String(s).toLowerCase();
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Whether a write tool can create an object, and the object name when one can be told (upper case, or null).
 * WriteSource creates unless mode is update or only one method is written; CreateTable, CreatePackage and every other
 * Create* tool take the name in `name`; ImportFromFile names the object by the file name before the first dot.
 * EditSource and every other tool never create.
 * @returns {{ creates: boolean, name: string | null }}
 */
export function createdObjectOf(tool, args) {
  const a = args && typeof args === 'object' ? args : {};
  const t = lower(tool);
  const upper = (v) => (v ? v.toUpperCase() : null);
  if (t === 'writesource') {
    if (lower(str(a.mode)) === 'update' || str(a.method)) return { creates: false, name: null };
    return { creates: true, name: upper(str(a.name)) };
  }
  if (t === 'importfromfile') {
    const file = str(a.file_path);
    const base = file ? path.basename(file.replace(/\\/g, '/')) : '';
    return { creates: true, name: upper(base.split('.')[0].trim()) };
  }
  if (t.startsWith('create') || t === 'cloneobject') return { creates: true, name: upper(str(a.name)) };
  return { creates: false, name: null };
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

const NAME_KEYS = new Set(['name', 'objectname', 'object_name']);

/**
 * Whether a SearchObject answer lists an object with exactly this name (any case): true or false, or null when the
 * answer cannot be read (not JSON, or JSON without a list or object).
 */
export function searchLists(text, name) {
  const value = looseJson(String(text ?? '').trim());
  if (value === undefined || value === null || typeof value !== 'object') return null;
  const found = [];
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string' && NAME_KEYS.has(k.toLowerCase())) found.push(x.trim().toUpperCase());
        else walk(x);
      }
    }
  };
  walk(value);
  return found.includes(name);
}
