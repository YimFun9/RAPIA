// Decisions the relay makes about a tools/call before and after it reaches vsp. Pure functions, no state.
// This module must not import log.mjs (log.mjs may import from here).
import { hintFor } from './hints.mjs';
import { nameInCommand as cmd, nameNote as note, currentNameOf } from './systems.mjs';
import { t as say, view } from './i18n/index.mjs';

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

// The texts live in the catalogs (guards.*); the language is read on every access.
// Only the messages listed here are exposed; the catalog area also holds helper texts (hint, target and secondary lines).
const MSG_KEYS = [
  'sapRefused', 'unknownRapia', 'deleteRefused', 'blockedTool', 'packageUnsupported', 'noTransport',
  'timeout', 'childGone', 'cookieExpired', 'cookieMissing', 'reloginFailed', 'authBlocked', 'keepConnection',
  'ctsNotConnected', 'ctsReadOnly', 'ctsNoDescription', 'ctsUnsupported', 'unknownWrite',
  'authBlockedSession', 'unknownSystem', 'secondaryWrite', 'sameSystem', 'unknownTool', 'systemsUnreadable',
  'noSystems', 'unconfirmedTail', 'authStateUnreadable', 'arbitraryExec', 'transportChange', 'readOnlyWrite',
  'authRejected', 'softwareComponentUnknown', 'softwareComponentFilled', 'classIncludeGrep',
];
export const MSG = view('guards', {
  cookieExpired: (name, file) => [cmd(name), file, note(name)],
  cookieMissing: (name) => [cmd(name), note(name)],
  authBlocked: (name) => [cmd(name), note(name)],
  classIncludeGrep: (urls) => [urls.join(', ')],
}, MSG_KEYS);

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
      ? { ...t, description: `${say('guards.unsupportedToolDescription', MSG.packageUnsupported)}${typeof t.description === 'string' && t.description ? `
${t.description}` : ''}` }
      : t));
}

/** @returns {string | null} the -32602 message for bad tools/call params */
export function validateCallParams(params) {
  if (!isPlainObject(params) || typeof params.name !== 'string' || params.name === '' || params.name.trim() !== params.name) {
    return say('guards.toolNameNeeded');
  }
  if (params.arguments !== undefined && !isPlainObject(params.arguments)) return say('guards.argumentsObject');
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
  return no ? say('guards.tmpWarning', no) : null;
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
  return say('guards.targetLine', currentNameOf(system), sidClient(system));
}

export function secondaryLine(system) {
  return say('guards.secondaryLine', currentNameOf(system), sidClient(system));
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
export function decorateResult(result, { tool, system, write, secondary = false, hint: wantHint = true }) {
  const extra = [];
  const hint = wantHint && result && result.isError ? hintFor(tool, resultText(result)) : null;
  if (hint) extra.push({ type: 'text', text: say('guards.hintLine', hint) });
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
