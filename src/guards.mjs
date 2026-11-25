// Decisions the relay makes about a tools/call before and after it reaches vsp. Pure functions, no state.
// This module must not import log.mjs (log.mjs may import from here).
import { hintFor } from './hints.mjs';
import { nameInCommand as cmd, nameNote as note, currentNameOf } from './systems.mjs';

const WRITE_PREFIXES = [
  'Edit', 'Write', 'Create', 'Delete', 'Activate', 'Import', 'Deploy', 'Clone', 'Move',
  'Lock', 'Unlock', 'SetTextElements', 'Install', 'CallRFC', 'RunReport', 'Execute',
  'Remove', 'Drop', 'Undeploy', 'Purge', 'Release',
];

/** Names starting with one of these delete SAP objects (matched case-insensitively). */
const DELETE_PREFIXES = ['Delete', 'Remove', 'Drop', 'Undeploy', 'Purge'];

/** Tools starting with Delete that do not delete SAP objects (matched case-insensitively). */
export const DELETE_EXCEPTIONS = Object.freeze(['DeleteBreakpoint']);

/** Tools that run an arbitrary function module or report: always refused (exact names, any case). */
const ARBITRARY_EXEC_EXACT = ['CallRFC', 'RunReport', 'RunReportAsync'];

/** The only transport tools that are allowed: they read. */
const TRANSPORT_READ_TOOLS = ['ListTransports', 'GetTransport'];

/** Fails closed: a non-string name counts as a write tool. */
export function isWriteTool(name) {
  if (typeof name !== 'string') return true;
  const n = name.toLowerCase();
  return n === 'sap' || WRITE_PREFIXES.some((p) => n.startsWith(p.toLowerCase()));
}

/** Fails closed: a non-string name counts as a delete tool. */
export function isDeleteTool(name) {
  if (typeof name !== 'string') return true;
  const n = name.toLowerCase();
  return DELETE_PREFIXES.some((p) => n.startsWith(p.toLowerCase())) && !DELETE_EXCEPTIONS.some((x) => x.toLowerCase() === n);
}

/** CallRFC, RunReport, RunReportAsync and every name starting with Execute (any case). Fails closed. */
export function isArbitraryExecTool(name) {
  if (typeof name !== 'string') return true;
  const n = name.toLowerCase();
  return ARBITRARY_EXEC_EXACT.some((x) => x.toLowerCase() === n) || n.startsWith('execute');
}

/** Names starting with Release, or containing Transport other than ListTransports and GetTransport. Fails closed. */
export function isTransportChangeTool(name) {
  if (typeof name !== 'string') return true;
  const n = name.toLowerCase();
  if (n.startsWith('release')) return true;
  return n.includes('transport') && !TRANSPORT_READ_TOOLS.some((x) => x.toLowerCase() === n);
}

/**
 * Tools blocked by default (any case), liftable with the unblockedTools setting. Most are write tools that take no
 * transport, so the CTS rule cannot protect them. CreatePackage is here for another reason (UNSUPPORTED_TOOLS).
 */
export const BLOCKED_TOOLS = Object.freeze([
  'SetTextElements', 'CloneObject', 'MoveObject', 'DeployZip', 'InstallZADTVSP', 'InstallAbapGit', 'InstallDummyTest',
  'CreatePackage',
]);

/**
 * Default-blocked tools that are blocked because they do not work, not because of the CTS rule.
 * CreatePackage: vsp always sends an empty transport layer, so SAP refuses a transportable package.
 */
const UNSUPPORTED_TOOLS = Object.freeze(['CreatePackage']);

export const MSG = Object.freeze({
  sapRefused: '범용 SAP 도구는 RAPIA에서 사용할 수 없습니다. 개별 도구를 사용하세요.',
  unknownRapia: (name) => `알 수 없는 RAPIA 도구입니다: ${name}`,
  deleteRefused: '오브젝트 삭제는 RAPIA에서 막혀 있습니다. 삭제가 필요하면 사용자가 ADT에서 직접 해야 합니다. 다른 방법으로 삭제를 시도하지 마세요.',
  blockedTool: (name) => `${name}는 CTS를 지정할 수 없는 쓰기 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.`,
  packageUnsupported: '패키지 생성은 RAPIA에서 지원하지 않습니다. vsp가 전송 계층을 보내지 못해 SAP가 거절합니다. 사용자에게 ADT에서 직접 만들어 달라고 요청하세요. 다른 방법으로 만들지 마세요.',
  noTransport: 'CTS 번호가 없습니다. 임의로 고르지 말고 사용자에게 "사용할 CTS가 있습니까?"라고 물으세요. 있으면 번호를 받아 transport 인자로 넘기고, 없으면 새 CTS의 설명을 받아 rapia_cts_create로 만든 뒤 그 번호를 넘기세요. 로컬($TMP) 오브젝트라면 transport에 "$TMP"를 넘기세요.',
  timeout: (tool, sec) => `${tool}가 ${sec}초 안에 끝나지 않았습니다. 대상 범위를 줄여 다시 시도하세요.`,
  childGone: 'vsp가 종료됐습니다. 다시 연결하세요.',
  cookieExpired: (name, file) => `쿠키가 만료됐습니다. 브라우저에서 이 시스템에 로그인하고 쿠키 확장 프로그램의 Copy를 누른 뒤, 터미널에서 rapia system cookie "${cmd(name)}"을 실행하고 다시 연결하세요. 브라우저에 로그인해 두지 않았다면 rapia system login "${cmd(name)}"으로 로그인해도 됩니다. (쿠키 파일: ${file})${note(name)}`,
  cookieMissing: (name) => `쿠키 파일이 없습니다. 브라우저에서 이 시스템에 로그인하고 쿠키 확장 프로그램의 Copy를 누른 뒤 터미널에서 rapia system cookie "${cmd(name)}"을 실행하거나, rapia system login "${cmd(name)}"으로 로그인한 뒤 다시 연결하세요.${note(name)}`,
  reloginFailed: '세션이 만료됐고 다시 로그인하지 못했습니다. 비번이 바뀌었는지 확인한 뒤 다시 연결하세요.',
  authBlocked: (name) => `로그인이 2번 연속 실패해 이 시스템의 연결을 막았습니다(SAP 계정 잠금 방지). 터미널에서 rapia system set-password "${cmd(name)}"으로 비번을 다시 등록하거나, 비번이 맞다면 rapia system unblock "${cmd(name)}"을 실행한 뒤 다시 연결하세요.${note(name)}`,
  keepConnection: (name) => `기존 연결(${name})은 그대로입니다.`,
  ctsNotConnected: '연결된 시스템이 없습니다. 먼저 rapia_connect로 연결하세요.',
  ctsReadOnly: '이 시스템은 읽기 전용이라 CTS를 만들 수 없습니다.',
  ctsNoDescription: '새 CTS의 설명이 필요합니다. 사용자에게 설명을 받아 description으로 넘기세요.',
  ctsUnsupported: '이 vsp에는 CTS 생성 기능이 없습니다.',
  unknownWrite: (name) => `알 수 없는 쓰기 도구입니다: ${name}. 도구 목록을 다시 확인하세요.`,
  authBlockedSession: '로그인 실패를 기록하지 못해 이번 세션에서는 이 시스템의 연결을 막았습니다. 원인을 해결한 뒤 새 세션에서 다시 연결하세요.',
  unknownSystem: (ref) => `'${ref ?? ''}' 시스템을 찾을 수 없습니다. rapia_systems로 목록을 확인하세요.`,
  secondaryWrite: '보조 조회로는 읽기 도구만 부를 수 있습니다.',
  sameSystem: '이미 연결된 시스템입니다. 도구를 직접 부르세요.',
  unknownTool: (name) => `알 수 없는 도구입니다: ${name}. 도구 목록을 확인하세요.`,
  systemsUnreadable: '시스템 목록 파일을 읽지 못했습니다. 터미널에서 rapia doctor로 확인하세요.',
  noSystems: '등록된 시스템이 없습니다. 처음이면 /rapia:onboarding 을 실행하세요.',
  unconfirmedTail: ' · 터미널에서 확인하기 전이라 읽기 전용',
  authStateUnreadable: '로그인 실패 기록(state/auth-fail.json)을 읽지 못했습니다. 파일을 확인하세요.',
  arbitraryExec: (name) => `${name}는 임의의 프로그램이나 함수를 실행하는 도구라 RAPIA에서 막아 두었습니다. 필요하면 사용자에게 알리세요.`,
  transportChange: 'CTS를 바꾸는 도구는 RAPIA에서 막혀 있습니다. CTS 릴리즈와 정리는 사용자가 직접 합니다.',
  readOnlyWrite: '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.',
  authRejected: 'SAP가 로그인을 거부했습니다. 비번이 바뀌었는지 확인하세요.',
  softwareComponentUnknown: '소프트웨어 컴포넌트를 모릅니다. 사용자에게 한 번만 물어(ADT에서 같은 상위 패키지 아래의 패키지를 열면 Transport Properties에 보입니다) rapia_system_save의 softwareComponent로 저장한 뒤 다시 시도하세요. 값을 지어내지 마세요.',
  softwareComponentFilled: (value) => `[RAPIA] 소프트웨어 컴포넌트 ${value}을(를) 채워서 보냈습니다.`,
  classIncludeGrep: (urls) => `클래스 include(${urls.join(', ')})는 GrepObjects로 검색할 수 없습니다. vsp가 이 URL 뒤에 /source/main을 붙여 소스를 읽지 못하고, 읽지 못한 것을 "No matches found"(0건)로 답합니다. GetSource에 include(예: "implementations")를 지정해 소스를 읽은 뒤 그 안에서 확인하세요. 클래스의 본문 URL(/sap/bc/adt/oo/classes/<이름>)은 GrepObjects로 검색할 수 있습니다.`,
});

// A class include URL: /sap/bc/adt/oo/classes/<name>/includes/<include>[/...] (any case). Program includes
// (/programs/includes/<name>) are not class includes; their source does live under /source/main.
const CLASS_INCLUDE_URL_RE = /\/oo\/classes\/[^/]+\/includes(\/|$)/i;

/**
 * vsp's GrepObject appends /source/main to every URL that does not end with it, so a class include URL (CCIMP and
 * the other local includes) becomes a path SAP does not serve, and the failed read comes back as "No matches
 * found". A GrepObjects or GrepObject call (any case) naming a class include is refused with a pointer to GetSource.
 * @returns {{ text: string, blocked: string } | null}
 */
export function classIncludeGrepRefusal(name, args) {
  if (typeof name !== 'string') return null;
  const n = lower(name);
  if (n !== 'grepobjects' && n !== 'grepobject') return null;
  const a = isPlainObject(args) ? args : {};
  const urls = [
    ...(Array.isArray(a.object_urls) ? a.object_urls : []),
    ...(a.object_url !== undefined ? [a.object_url] : []),
  ].filter((u) => typeof u === 'string' && CLASS_INCLUDE_URL_RE.test(u));
  return urls.length ? { text: MSG.classIncludeGrep(urls), blocked: 'class_include_grep' } : null;
}

/**
 * A CreatePackage call (any case) for a transportable package: its name does not start with $ (a missing name
 * counts as transportable, the safe side). SAP needs a software component for it and does not take the parent's.
 */
export function needsSoftwareComponent(name, args) {
  if (typeof name !== 'string' || name.toLowerCase() !== 'createpackage') return false;
  const pkg = isPlainObject(args) && typeof args.name === 'string' ? args.name.trim() : '';
  return !pkg.startsWith('$');
}

/** The software_component a call gives: a non-empty string (trimmed), else ''. */
export function givenSoftwareComponent(args) {
  const v = isPlainObject(args) ? args.software_component : undefined;
  return typeof v === 'string' ? v.trim() : '';
}

const lower = (s) => String(s).toLowerCase();
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True for the universal vsp tool named SAP (any case). */
export function isUniversalTool(name) {
  return typeof name === 'string' && lower(name) === 'sap';
}

/** The unblockedTools setting as a list of names; anything else counts as empty. */
export function unblockedFrom(value) {
  return Array.isArray(value) && value.every((x) => typeof x === 'string') ? value : [];
}

function isBlockedTool(name, unblocked) {
  const n = lower(name);
  return BLOCKED_TOOLS.some((b) => lower(b) === n) && !unblocked.some((u) => lower(u) === n);
}

/**
 * Refusals no setting can lift (unblockedTools included): delete, transport-changing and arbitrary-execution tools.
 * @returns {{ text: string, blocked: string } | null}
 */
export function alwaysRefused(name) {
  if (isDeleteTool(name)) return { text: MSG.deleteRefused, blocked: 'delete' };
  if (isTransportChangeTool(name)) return { text: MSG.transportChange, blocked: 'transport_change' };
  if (isArbitraryExecTool(name)) return { text: MSG.arbitraryExec(name), blocked: 'arbitrary_exec' };
  return null;
}

const isUnsupportedTool = (name) => UNSUPPORTED_TOOLS.some((u) => lower(u) === lower(name));

/**
 * Child tools the relay shows: no rapia_* names, no universal SAP tool, no always-refused tools, no blocked tools.
 * A blocked unsupported tool (CreatePackage) stays listed, so that a call reaches the refusal text; its description
 * starts with that text.
 */
export function visibleChildTools(tools, unblocked = []) {
  return (Array.isArray(tools) ? tools : []).filter((t) => t && typeof t.name === 'string'
    && !lower(t.name).startsWith('rapia_') && !isUniversalTool(t.name) && !alwaysRefused(t.name)
    && (!isBlockedTool(t.name, unblocked) || isUnsupportedTool(t.name)))
    .map((t) => (isBlockedTool(t.name, unblocked)
      ? { ...t, description: `[RAPIA] ${MSG.packageUnsupported}${typeof t.description === 'string' && t.description ? `
${t.description}` : ''}` }
      : t));
}

/** @returns {string | null} the -32602 message for bad tools/call params */
export function validateCallParams(params) {
  if (!isPlainObject(params) || typeof params.name !== 'string' || params.name === '' || params.name.trim() !== params.name) {
    return '도구 이름이 필요합니다';
  }
  if (params.arguments !== undefined && !isPlainObject(params.arguments)) return 'arguments는 객체여야 합니다';
  return null;
}

/**
 * Refusals that do not depend on the connection. Own rapia_ tools are handled before this.
 * @returns {{ text: string, blocked: string } | null}
 */
export function refusalFor(name, unblocked = []) {
  if (isUniversalTool(name)) return { text: MSG.sapRefused, blocked: 'universal' };
  if (lower(name).startsWith('rapia_')) return { text: MSG.unknownRapia(name), blocked: 'unknown_rapia' };
  const always = alwaysRefused(name);
  if (always) return always;
  if (isBlockedTool(name, unblocked)) {
    if (isUnsupportedTool(name)) return { text: MSG.packageUnsupported, blocked: 'unsupported' };
    return { text: MSG.blockedTool(name), blocked: 'no_transport_param' };
  }
  return null;
}

/** The only tools the secondary connection forwards: names starting with a prefix, or equal to an exact name (any case). */
export const SECONDARY_READ_TOOLS = Object.freeze({
  prefixes: Object.freeze(['Get', 'Search', 'Grep', 'List', 'Find', 'Compare', 'Analyze', 'Check', 'UI5Get', 'UI5List']),
  exact: Object.freeze(['SyntaxCheck', 'RunQuery', 'GitTypes', 'PrettyPrint']),
});

export function isSecondaryReadTool(name) {
  if (typeof name !== 'string') return false;
  const n = lower(name);
  return SECONDARY_READ_TOOLS.prefixes.some((p) => n.startsWith(lower(p))) || SECONDARY_READ_TOOLS.exact.some((x) => lower(x) === n);
}

/**
 * What the read-only secondary connection refuses: everything outside the read allow-list, and as a second layer
 * write and delete tools, the universal SAP tool, rapia_ names and every default-blocked tool (the
 * unblockedTools setting does not apply here).
 * @returns {{ text: string, blocked: string } | null}
 */
export function secondaryRefusal(name) {
  // The arbitrary-execution and transport-changing classes keep their own text here; delete keeps the secondary text.
  if (isArbitraryExecTool(name)) return { text: MSG.arbitraryExec(name), blocked: 'arbitrary_exec' };
  if (isTransportChangeTool(name)) return { text: MSG.transportChange, blocked: 'transport_change' };
  const n = lower(name);
  if (!isSecondaryReadTool(name) || isWriteTool(name) || isDeleteTool(name) || isUniversalTool(name) || n.startsWith('rapia_')
    || BLOCKED_TOOLS.some((b) => lower(b) === n)) {
    return { text: MSG.secondaryWrite, blocked: 'secondary_write' };
  }
  return null;
}

/** The child's tool with this name: exact match first, then ignoring case. */
export function findTool(tools, name) {
  const list = Array.isArray(tools) ? tools : [];
  return list.find((t) => t && t.name === name) || list.find((t) => t && typeof t.name === 'string' && lower(t.name) === lower(name));
}

/** A tool outside the read allow-list whose schema (from the child's tools/list) has a transport property. */
export function takesTransport(tools, name) {
  if (isSecondaryReadTool(name)) return false;
  const props = findTool(tools, name)?.inputSchema?.properties;
  return isPlainObject(props) && Object.hasOwn(props, 'transport');
}

/**
 * The CTS rule: a write must never let vsp choose a transport. Any tool outside the read allow-list whose schema
 * has a transport property needs one, whatever its name. On a writable connection a write-named tool that is not
 * in the child's list fails closed (its schema is unknown, so the rule could not be checked). On a read-only
 * connection the relay itself refuses write tools (vsp's --read-only is the second layer).
 * @returns {{ args: object | undefined } | { text: string, blocked: string }}
 */
export function applyTransportRule(name, args, { readOnly, tools }) {
  if (readOnly) {
    if (isWriteTool(name) || takesTransport(tools, name)) return { text: MSG.readOnlyWrite, blocked: 'read_only' };
    return { args };
  }
  if (isWriteTool(name) && !findTool(tools, name)) return { text: MSG.unknownWrite(name), blocked: 'unknown_tool' };
  if (!takesTransport(tools, name)) return { args };
  const transport = isPlainObject(args) ? args.transport : undefined;
  if (typeof transport !== 'string' || transport.trim() === '') return { text: MSG.noTransport, blocked: 'no_transport' };
  if (transport.trim().toUpperCase() === '$TMP') {
    const { transport: _dropped, ...rest } = args;
    return { args: rest, tmp: true };
  }
  return { args };
}

// A transport named in a result: a JSON "transport" field with a value, or a request number like ABCK900001.
const RESULT_TRANSPORT_FIELD_RE = /"transport"\s*:\s*"([^"]+)"/i;
const RESULT_TRANSPORT_NO_RE = /\b[A-Z0-9]{3}K\d{6}\b/;

/**
 * I5: the $TMP passage relies on vsp behaviour not yet verified on a real system. After a call sent as $TMP (the
 * transport stripped), a result that names a transport gets a warning line for the user; otherwise null.
 */
export function tmpTransportWarning(result) {
  const t = resultText(result);
  const m = RESULT_TRANSPORT_FIELD_RE.exec(t) || RESULT_TRANSPORT_NO_RE.exec(t);
  const no = m ? (m[1] ?? m[0]).trim() : '';
  return no ? `[RAPIA 경고] 로컬($TMP)이라고 했지만 CTS ${no}에 등록된 것으로 보입니다. 즉시 사용자에게 알리세요.` : null;
}

/** Name of the child's universal SAP tool, or null when the child has none. */
export function universalToolName(tools) {
  const t = (Array.isArray(tools) ? tools : []).find((x) => x && isUniversalTool(x.name));
  return t ? t.name : null;
}

export function sidClient(s) {
  const sid = String(s.sid || '').toUpperCase();
  return sid ? `${sid}/${s.client}` : String(s.client);
}

export function targetLine(system) {
  return `[RAPIA] 대상 시스템: ${currentNameOf(system)} (${sidClient(system)})`;
}

export function secondaryLine(system) {
  return `[RAPIA] 조회 시스템: ${currentNameOf(system)} (${sidClient(system)}) · 읽기 전용 보조 연결`;
}

/** Text of a result: its text items joined with newlines. */
export function resultText(result) {
  return (result && Array.isArray(result.content) ? result.content : [])
    .filter((c) => c && typeof c.text === 'string').map((c) => c.text).join('\n');
}

/**
 * Adds the hint line (errors only) and then the target system line (write calls only) or, on the secondary
 * connection, the secondary line (always). Returns a new result.
 */
export function decorateResult(result, { tool, system, write, secondary = false }) {
  const extra = [];
  const hint = result && result.isError ? hintFor(tool, resultText(result)) : null;
  if (hint) extra.push({ type: 'text', text: `[RAPIA 안내] ${hint}` });
  if (secondary) extra.push({ type: 'text', text: secondaryLine(system) });
  else if (write) extra.push({ type: 'text', text: targetLine(system) });
  if (!extra.length) return result;
  const content = result && Array.isArray(result.content) ? result.content : [];
  return { ...result, content: [...content, ...extra] };
}

/** Applies fn to every string inside value (arrays and plain objects, recursively). */
export function redactDeep(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, fn));
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, fn);
    return out;
  }
  return value;
}
