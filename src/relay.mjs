// The relay MCP server: own rapia_* tools plus the tools of the vsp child for the connected system.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './is-main.mjs';
import { createLineReader, writeMessage } from './jsonrpc.mjs';
import { dataPath } from './paths.mjs';
import { readJson, getSetting } from './store.mjs';
import {
  listSystems, upsertSystem, describeSystem, PROTECTED_FIELDS, SYSTEMS_UNREADABLE, SAP_USER_ID_RE, TRANSPORT_TARGET_RE,
  transportTargetMessage, SOFTWARE_COMPONENT_RE, nameInCommand, nameNote, removeSystemById, envShown,
  findSystemByName, findSimilarSystem, isConfirmed,
} from './systems.mjs';
import { managedVspPath } from './vsp-manager.mjs';
import { hasSecret } from './secrets.mjs';
import { parseCookieText, isSessionCookie } from './cookie-paste.mjs';
import { createLogger, readEvents, formatEvent, objectOf } from './log.mjs';
import { startVspChild, redactText } from './vsp-child.mjs';
import { createConnectionManager, createLoginGuard, VERBOSE_MAX } from './primary.mjs';
import { createSecondary } from './secondary.mjs';
import {
  createCtsCreator, CTS_TOOL, ctsPackageRequired, ctsOwnerUnknown, ctsTargetUnknown, ctsOwnerHint, ctsSeveralTargets,
  isTaskOwnerRefusal, onSeparateLines, ownersOf, targetsOf, ctsSeveralOwners, ctsLookupFailed, ctsOwnerSaved, ctsTargetSaved,
  ctsTargetVerified, ctsTargetUnverified, ctsTargetMismatch, sameTarget, createdTransportOf, transportTargetOf,
} from './cts-create.mjs';
import { ownTools, OWN_NAMES, LOG_LIMIT_MAX } from './own-tools.mjs';
import { t, tl, lang, langSet, setLang } from './i18n/index.mjs';
import {
  ensureShim, shimDir, terminalCommandPath, pathHasDir, pathValueOf, registryHasShimDir, pasteCommand, realPathSetup,
} from './shim.mjs';
import { vspFunctions, createVspTool, VSP_CHECK_MS } from './vsp-tool.mjs';
import { findApps, createApp, appendHistory, checkAppFolder, sameAppFolder, fold } from './workspace.mjs';
import { findWiki } from './wiki.mjs';
import { moveDataFile } from './app-file.mjs';
import {
  MSG, refusalFor, classIncludeGrepRefusal, applyTransportRule, validateCallParams, unblockedFrom, visibleChildTools,
  universalToolName, redactDeep, sidClient, isWriteTool, decorateResult, resultText, needsSoftwareComponent,
  givenSoftwareComponent, takesTransport, DELETE_EXCEPTIONS,
} from './guards.mjs';
import {
  WORK_MSG, createWorkState, clearSystemPart, ctsValueOf, namesOf, createdObjectOf, searchLists,
  registerNames, registeredTypes, isRegistered, registeredList,
} from './work-gate.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RAPIA_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '0'; } catch { return '0'; }
})();

// The auth values rapia_system_save takes, and only for a system that does not exist yet.
const NEW_SYSTEM_AUTHS = ['saml', 'cookie'];
/** The instructions of the initialize answer, in language l. */
export function instructions(l = lang()) {
  return tl(l, 'relay.instructions');
}
const LOG_LIMIT_DEFAULT = 50;
const SWITCH_WAIT_MS = 10000;

/**
 * @param {{
 *   input: import('node:stream').Readable, output: import('node:stream').Writable, env?: object,
 *   resolveVsp?: () => Promise<{ path: string, version?: string, managed?: boolean } | { error: string }>,
 *   vsp?: { resolveVsp?, checkUpdate?, installVsp?, updateVsp?, rollbackVsp?, recordedVersion? }, vspCheckMs?: number,
 *   spawnLaunch?: typeof startVspChild, now?: () => number, switchWaitMs?: number,
 * }} deps resolveVsp wins over vsp.resolveVsp; both default to src/vsp-manager.mjs. vspCheckMs: the longest
 *   wait for the update check after a connect.
 * @returns {{ done: Promise<void>, tick: () => Promise<void> }} tick: runs the secondary idle check once
 */
export function createRelay(deps) {
  const { input, output, spawnLaunch = startVspChild, switchWaitMs = SWITCH_WAIT_MS } = deps;
  const env = deps.env || process.env;
  const platform = deps.platform || process.platform;
  const vspFns = vspFunctions(deps, env);
  const resolveVsp = vspFns.resolve;
  const now = deps.now || (() => Date.now());
  const secrets = new Set(); // passwords of systems tried in this session
  const log = createLogger({ env, now: () => new Date(now()), secrets: () => [...secrets] });

  let initLang = null; // the display language when the connection started
  let restartNoted = false;
  let advertised = null; // tool-name key last given (or implied) to the client
  let ended = false;
  const inflight = new Set(); // request handlers still running
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });

  const redact = (t) => redactText(t, [...secrets]);
  const send = (msg) => { try { writeMessage(output, msg); } catch { /* output gone */ } };
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  function toolResult(textValue, isError = false) {
    const r = { content: [{ type: 'text', text: redact(textValue) }] };
    if (isError) r.isError = true;
    return r;
  }

  /** Every string of a result or notification (text, resource text, structuredContent) without session secrets. */
  const redactAll = (value) => (secrets.size === 0 ? value : redactDeep(value, redact));

  function unblocked() {
    try { return unblockedFrom(getSetting('unblockedTools')); } catch { return []; }
  }

  function cachedTools() {
    try {
      if (!getSetting('showToolsBeforeConnect')) return [];
      const cache = readJson(dataPath('cache', 'vsp-tools.json'), null);
      return cache && Array.isArray(cache.tools) ? cache.tools : [];
    } catch { return []; }
  }

  function currentTools() {
    const child = mgr.current ? mgr.current.tools : cachedTools();
    return [...ownTools(), ...visibleChildTools(child, unblocked())];
  }

  // The advertised list changes with the tool names and with the display language (descriptions).
  const namesKey = (tools) => tools.map((x) => x.name).sort().join('\n') + '\n#' + lang();

  function notifyIfChanged() {
    const key = namesKey(currentTools());
    if (advertised !== null && key !== advertised) {
      advertised = key;
      send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }
  }

  /**
   * The per-call check: only a language change is noticed here. The tool names are not compared, because during a
   * connection switch the current connection is briefly missing and the list would look reduced.
   */
  function notifyIfLanguageChanged() {
    if (advertised !== null && !advertised.endsWith('#' + lang())) notifyIfChanged();
  }

  const guard = createLoginGuard({ log, redact });
  const managerDeps = {
    log, env, now, switchWaitMs, resolveVsp, spawnLaunch, secrets, redact, redactAll, toolResult, guard, isEnded: () => ended,
  };
  // A main connect to the system the secondary is on stops the secondary first (sec is defined below).
  const mgr = createConnectionManager({ ...managerDeps, notifyIfChanged, sendNotification: send, beforeConnect: (s) => sec.stopIfOn(s) });

  function callFields(systemName, tool, args) {
    const fields = { system: systemName, tool, object: objectOf(args, tool), write: isWriteTool(tool) };
    if (log.verbose) {
      try { fields.args = JSON.stringify(args ?? {}).slice(0, VERBOSE_MAX); } catch { /* unserializable */ }
    }
    return fields;
  }

  const sec = createSecondary({
    manager: createConnectionManager({ ...managerDeps, secondary: true }),
    primary: mgr, guard, log, now, isEnded: () => ended, callFields, toolResult, switchWaitMs,
  });

  const cts = createCtsCreator({ log, env, resolveVsp, spawnLaunch, secrets, redact, guard, isEnded: () => ended });

  const vspTool = createVspTool({
    fns: vspFns, env, log, checkMs: deps.vspCheckMs ?? VSP_CHECK_MS, primary: mgr, secondary: sec, notifyIfChanged,
    isEnded: () => ended, toolResult,
  });

  // The work state of this relay process (src/work-gate.mjs): app folder, CTS, new names, unrecorded writes.
  const work = createWorkState();

  /** A result with one more text item. */
  const withLine = (result, line) => ({
    ...result, content: [...(result && Array.isArray(result.content) ? result.content : []), { type: 'text', text: line }],
  });
  /** The history reminder appended while writes are unrecorded. */
  const withReminder = (result) => (work.pending > 0 ? withLine(result, WORK_MSG.pending(work.pending)) : result);

  /** After a successful connect: a different system than the last one clears the CTS and the names. */
  function connectedTo(conn) {
    if (!conn) return;
    if (work.systemId !== null && work.systemId !== conn.system.id) clearSystemPart(work);
    work.systemId = conn.system.id;
  }

  /** rapia_connect; a successful connect gets one more line when a newer vsp exists. */
  async function connectTool(args) {
    const r = await mgr.enqueue(() => mgr.connect(args.system));
    if (r.isError) return withReminder(r);
    connectedTo(mgr.current);
    const notice = await vspTool.updateNotice();
    if (notice) r.content[r.content.length - 1].text += `\n${notice}`;
    return withReminder(r);
  }

  /** A call the relay answers itself without forwarding; logged once. */
  function refuse(conn, tool, args, refusal) {
    log.event('tool_call', { ...callFields(conn ? conn.system.name : undefined, tool, args), ok: false, blocked: refusal.blocked });
    return toolResult(refusal.text, true);
  }

  function systemsTool() {
    let systems;
    try {
      systems = listSystems();
    } catch (e) {
      if (e && e.code === SYSTEMS_UNREADABLE) return toolResult(MSG.systemsUnreadable, true);
      throw e;
    }
    if (systems.length === 0) return toolResult(MSG.noSystems);
    const lines = systems.map((s, i) => `${i + 1}. ${describeSystem(s)}`);
    lines.push(t('relay.systemsCurrent', mgr.current ? freshRecord(mgr.current.system).name : t('relay.noConnection')));
    return toolResult(lines.join('\n'));
  }

  /** The registry's current record of a connected system (it may have changed since the connect), else system. */
  function freshRecord(system) {
    try {
      return listSystems().find((x) => x.id === system.id) || system;
    } catch {
      return system;
    }
  }

  async function statusTool() {
    const lines = [];
    if (langSet()) lines.push(t('i18n.languageLine', lang()));
    const primary = mgr.current;
    // Never runs vsp: the connection's version, else the recorded or last resolved one.
    let vspVersion = (primary && primary.vspVersion) || vspTool.knownVersion();
    if (!vspVersion) vspVersion = env.RAPIA_VSP_PATH ? t('relay.vspUnverified') : t('relay.vspNotInstalled');
    if (primary) {
      const s = primary.system;
      lines.push(t('relay.statusSystem', freshRecord(s).name));
      if (s.customer) lines.push(t('relay.statusCustomer', s.customer));
      lines.push(t('relay.statusEnv', String(s.env || '').toUpperCase()));
      lines.push(t('relay.statusSidClient', sidClient(s)));
      lines.push(t(primary.readOnly ? 'relay.readOnly' : 'relay.writable'));
      if (!isConfirmed(s)) lines.push(t('relay.statusUnconfirmed'));
      lines.push(t('relay.statusAuth', s.auth));
      const record = freshRecord(s);
      if (record.sapUser) lines.push(t('relay.statusSapUser', record.sapUser));
      if (record.transportTarget) lines.push(t('relay.statusTransportTarget', record.transportTarget));
      if (record.softwareComponent) lines.push(t('relay.statusSoftwareComponent', record.softwareComponent));
    } else {
      lines.push(t('relay.statusNoSystem'));
    }
    const secondaryLine = sec.statusLine();
    if (secondaryLine) lines.push(secondaryLine);
    lines.push(t('relay.statusApp', work.app === null ? t('relay.unset') : work.app === 'none' ? t('relay.statusAppNone') : work.app.folder));
    lines.push(t('relay.statusCts', work.cts || t('relay.unset')));
    lines.push(t('relay.statusNames', work.names.size ? registeredList(work).join(', ') : t('relay.none')));
    lines.push(t('relay.statusPending', work.pending));
    if (work.pending > 0) lines.push(WORK_MSG.pending(work.pending));
    lines.push(t('relay.statusVsp', vspVersion));
    const command = terminalCommandPath(platform);
    lines.push(t('relay.statusCommand', command));
    // Judged from this relay process's own PATH, then from the user Path in the registry (deps.readUserPath, given
    // by the relay entry on Windows): registered there means it takes effect once this program is restarted.
    if (pathHasDir(pathValueOf(env), shimDir(), platform)) lines.push(t('relay.pathYes'));
    else if (await registryHasShimDir(deps.readUserPath, platform, env)) lines.push(t('relay.pathYesRestart'));
    else lines.push(t('relay.pathNo', pasteCommand(command, 'setup path', platform)));
    return toolResult(lines.join('\n'));
  }

  function systemSaveTool(args) {
    const input = {};
    // cookieFile and confirmed are never taken from the conversation; the other protected fields are passed and
    // upsertSystem keeps them out of existing systems (on create it takes url, sid, client and env only, and the new
    // system is unconfirmed until the user confirms it in a terminal).
    for (const k of ['name', 'customer', 'env', 'url', 'client', 'sid', 'language', 'user', 'sapUser', 'transportTarget', 'softwareComponent', ...PROTECTED_FIELDS]) {
      if (k !== 'auth' && k !== 'cookieFile' && k !== 'confirmed' && args[k] !== undefined) input[k] = args[k];
    }
    // A NEW name that looks like an existing one (Unicode normalisation, case, whitespace) is refused; the exact
    // existing name (trimmed, any case) still updates that system.
    try {
      if (!findSystemByName(args.name)) {
        const similar = findSimilarSystem(args.name);
        if (similar) return toolResult(t('relay.similarName', similar.name), true);
      }
    } catch (e) {
      if (e && e.code === SYSTEMS_UNREADABLE) return toolResult(MSG.systemsUnreadable, true);
      throw e;
    }
    // auth: saml or cookie, and only a NEW system takes it (upsertSystem never changes an existing system's auth).
    // A cookie system made here always gets the default cookie file. Any other value (basic) is not taken.
    const authGiven = Object.hasOwn(args, 'auth');
    const authTaken = authGiven && NEW_SYSTEM_AUTHS.includes(args.auth);
    if (authTaken) input.auth = args.auth;
    const authNote = authGiven && !authTaken;
    let r;
    try {
      r = upsertSystem(input, { allowNewCookie: true });
    } catch (e) {
      if (e && e.code === SYSTEMS_UNREADABLE) return toolResult(MSG.systemsUnreadable, true);
      return toolResult(authNote ? `${e.message}\n${t('relay.authNote')}` : e.message, true);
    }
    if (r.created && r.system.auth === 'cookie') {
      const failed = prepareCookieFile(r.system);
      if (failed) return toolResult(failed, true);
    }
    const lines = [];
    if (r.created) lines.push(t('relay.saved', r.system.name));
    else if (r.changed.length) lines.push(t('relay.edited', r.system.name, r.changed.join(', ')));
    else lines.push(t('relay.unchanged', r.system.name));
    // Protected fields are ignored on update (auth included); on create only url, sid, client, env and auth are taken.
    const takenOnCreate = ['url', 'sid', 'client', 'env', ...(authTaken ? ['auth'] : [])];
    const ignored = PROTECTED_FIELDS.filter((k) => Object.hasOwn(args, k) && !(r.created && takenOnCreate.includes(k))
      && !(k === 'auth' && authNote));
    if (ignored.length) lines.push(t('relay.protectedNote'));
    if (authNote) lines.push(t('relay.authNote'));
    if (Object.hasOwn(args, 'password')) lines.push(t('relay.passwordNotTaken'));
    const n = nameInCommand(r.system.name);
    if (r.system.auth === 'cookie') {
      lines.push(t('relay.cookieHow', n, nameNote(r.system.name)));
    } else {
      lines.push(t('relay.passwordHow', n, nameNote(r.system.name)));
    }
    if (r.created || r.changed.length) log.event('system_saved', { system: r.system.name, by: 'agent', created: r.created, changed: r.changed });
    return toolResult(lines.join('\n'));
  }

  /**
   * The empty default cookie file of a cookie system just created by rapia_system_save, made as rapia system add
   * makes it. On failure the new record is removed again and the refusal text is returned; null on success.
   */
  function prepareCookieFile(system) {
    let made = false;
    try {
      fs.mkdirSync(path.dirname(system.cookieFile), { recursive: true });
      if (!fs.existsSync(system.cookieFile)) { fs.writeFileSync(system.cookieFile, '', { mode: 0o600 }); made = true; }
      return null;
    } catch (e) {
      let restored = true;
      try { removeSystemById(system.id); } catch { restored = false; }
      if (made) { try { fs.rmSync(system.cookieFile, { force: true }); } catch { /* an empty file stays */ } }
      const tail = t(restored ? 'relay.cookieFileRemoved' : 'relay.cookieFileKept');
      return t('relay.cookieFileFailed', (e && e.code) || t('relay.errorWord'), tail);
    }
  }

  /** Whether a cookie file exists and holds a login session cookie name. Only names are looked at; nothing is returned. */
  function hasSessionCookie(file) {
    try {
      if (!file || !fs.existsSync(file)) return false;
      return parseCookieText(fs.readFileSync(file, 'utf8')).some((c) => isSessionCookie(c.name));
    } catch { return false; }
  }

  /** The secret readiness of a system: password stored (saml, basic) or session cookie present (cookie). */
  function readiness(s) {
    if (s.auth === 'cookie') return t(hasSessionCookie(s.cookieFile) ? 'relay.cookiePresent' : 'relay.cookieAbsent');
    let has = false;
    try { has = hasSecret(s.id); } catch { /* shown as none */ }
    return t(has ? 'relay.passwordPresent' : 'relay.passwordAbsent');
  }

  /**
   * rapia_setup_status: what the first-run setup still needs. Read-only. Never a password, a cookie value or name, a
   * cookie file's content or path, or the login id. When no vsp version is recorded, vsp is looked up the way
   * rapia_vsp status does.
   */
  async function setupStatusTool() {
    let systems;
    try {
      systems = listSystems();
    } catch (e) {
      if (e && e.code === SYSTEMS_UNREADABLE) return toolResult(MSG.systemsUnreadable, true);
      throw e;
    }
    const lines = [];
    // Installed only when the vsp file is there (a recorded or last seen version alone is not enough).
    let vspThere = false;
    try { vspThere = fs.existsSync(env.RAPIA_VSP_PATH || managedVspPath()); } catch { /* not there */ }
    let version = vspThere ? vspTool.knownVersion() : null;
    if (vspThere && !version) {
      try {
        const r = await resolveVsp();
        if (r && !r.error && r.version) version = r.version;
      } catch { /* not installed */ }
    }
    lines.push(version ? t('relay.setupVspInstalled', version) : t('relay.setupVspMissing'));
    // Judged from this relay's own PATH: a terminal opened from the same program has the same one.
    if (pathHasDir(pathValueOf(env), shimDir(), platform)) lines.push(t('relay.setupCommandOk'));
    else {
      lines.push(t('relay.setupCommandNotOnPath', pasteCommand(terminalCommandPath(platform), '', platform).trim()));
      // The bare word rapia does not run yet, so the registration command is given ready to paste.
      lines.push(t('relay.setupPathCommand', pasteCommand(terminalCommandPath(platform), 'setup path', platform)));
    }
    if (systems.length === 0) lines.push(t('relay.setupNoSystems'));
    else {
      lines.push(t('relay.setupSystemCount', systems.length));
      systems.forEach((s, i) => lines.push(`${i + 1}. ${s.name} · ${envShown(s.env)} · ${s.auth} · ${readiness(s)}${isConfirmed(s) ? '' : t('relay.setupUnconfirmed')}`));
    }
    lines.push(t('relay.setupCurrent', mgr.current ? freshRecord(mgr.current.system).name : t('relay.none')));
    // Last: existing callers read the lines above by position.
    // Shown only once a language is chosen: an existing test pins this tool's line count with no language chosen.
    if (langSet()) lines.push(t('i18n.languageLine', lang()));
    return toolResult(lines.join('\n'));
  }

  function logTool(args) {
    const scope = args.scope ?? 'session';
    const filter = {};
    if (scope === 'session') filter.session = log.session;
    else if (scope === 'today') { const d = new Date(now()); d.setHours(0, 0, 0, 0); filter.since = d; }
    else if (scope !== 'all') return toolResult(t('relay.logScopeBad'), true);
    if (typeof args.system === 'string' && args.system !== '') filter.system = args.system;
    if (args.errorsOnly === true) filter.errorsOnly = true;
    if (args.writesOnly === true) filter.writesOnly = true;
    const n = Number(args.limit);
    filter.limit = Number.isInteger(n) && n > 0 ? Math.min(n, LOG_LIMIT_MAX) : LOG_LIMIT_DEFAULT;
    const events = readEvents(filter);
    return toolResult(events.length ? events.map(formatEvent).join('\n') : t('relay.logNone'));
  }

  /** The first line of a result's text, cut short (a failed lookup's reason). */
  const shortReason = (result) => (resultText(result).split(/\r?\n/).map((l) => l.trim()).find(Boolean) || t('relay.unknownReason')).slice(0, 200);

  /**
   * The owner and the transport target of a new transport request.
   * Owner (the SAP user id of the task): the record's sapUser; for basic systems the login user; otherwise (saml or
   * cookie without sapUser) the one distinct owner of the connection user's transports, saved as sapUser.
   * Target: the explicit one when given; none when local; else the record's transportTarget; otherwise the one
   * distinct target of those transports (empty ones and the local requests group ignored), saved as transportTarget.
   * When something has to be found, ONE ListTransports call on the main child (with target grouping) serves both. It
   * goes through the guarded forward path (block re-check, expiry, login rejection counting, tool_call event).
   * Each lookup is logged as one cts_owner_detect / cts_target_detect event; the list's content is never returned.
   * @returns {Promise<{ owner: string | null, target: string | null, targets: string[], owners: string[],
   *   failed: string | null, saved: string[] }>} target '' means local; null means unknown (targets and owners: the
   *   distinct values found then, for the refusal); failed: the short reason when the lookup itself failed;
   *   saved: the answer lines for values found and saved in this call
   */
  async function ctsLookup(conn, { explicitTarget, local }) {
    const record = freshRecord(conn.system);
    const fresh = record !== conn.system;
    let owner = record.sapUser || (conn.system.auth === 'basic' ? conn.system.user : null);
    let target = explicitTarget || (local ? '' : null);
    if (target === null && typeof record.transportTarget === 'string' && TRANSPORT_TARGET_RE.test(record.transportTarget)) {
      target = record.transportTarget;
    }
    const needOwner = !owner;
    const needTarget = target === null;
    const none = { owner, target, targets: [], owners: [], failed: null, saved: [] };
    if (!needOwner && !needTarget) return none;

    let result = null;
    let reason;
    let failed = null;
    if (conn.tools.some((t) => t && t.name === 'ListTransports')) {
      const listArgs = { request_status: 'DR', targets: true };
      result = await mgr.guardedCall(conn, {
        params: { name: 'ListTransports', arguments: listArgs },
        fields: callFields(conn.system.name, 'ListTransports', listArgs),
        write: false,
      });
      if (!result || result.isError) {
        reason = 'list_failed';
        failed = shortReason(result);
      }
    } else {
      reason = 'no_list_tool';
    }
    const extra = reason ? { reason } : {};
    const save = (field, value) => {
      if (!fresh) return false;
      try {
        upsertSystem({ name: record.name, [field]: value });
        return true;
      } catch { return false; } // used for this creation only
    };

    const saved = [];
    let owners = [];
    if (needOwner) {
      owners = ownersOf(result);
      owner = owners.length === 1 && SAP_USER_ID_RE.test(owners[0]) ? owners[0] : null;
      const ok = owner ? save('sapUser', owner) : false;
      if (ok) saved.push(ctsOwnerSaved(owner));
      log.event('cts_owner_detect', { system: conn.system.name, found: owners.length, saved: ok, ...extra });
    }
    let targets = [];
    if (needTarget) {
      targets = targetsOf(result);
      target = targets.length === 1 && TRANSPORT_TARGET_RE.test(targets[0]) ? targets[0] : null;
      const ok = target ? save('transportTarget', target) : false;
      if (ok) saved.push(ctsTargetSaved(target));
      log.event('cts_target_detect', { system: conn.system.name, found: targets.length, saved: ok, ...extra });
    }
    return { owner, target, targets, owners, failed, saved };
  }

  /**
   * Read the created request back on the main connection (GetTransport, guarded like any call) and say which target
   * SAP reports. Without a read-back the requested target is shown as not confirmed; it is never shown as confirmed.
   * @returns {Promise<string[]>} the answer lines
   */
  async function verifiedTargetLines(conn, created, requested, description) {
    const no = createdTransportOf(created, description);
    if (!no || !conn.tools.some((t) => t && t.name === 'GetTransport')) return [ctsTargetUnverified(requested)];
    const getArgs = { transport: no };
    let back = null;
    try {
      back = await mgr.guardedCall(conn, {
        params: { name: 'GetTransport', arguments: getArgs },
        fields: callFields(conn.system.name, 'GetTransport', getArgs),
        write: false,
      });
    } catch { /* not confirmed */ }
    const actual = transportTargetOf(back, no);
    log.event('cts_target_verify', { system: conn.system.name, verified: actual !== null, same: actual !== null && sameTarget(actual, requested) });
    // The read-back ended the main connection (expired or refused login): its answer says why, on one line.
    const dropped = mgr.current !== conn && back && back.isError
      ? [resultText({ content: (back.content || []).slice(0, 1) }).replace(/\s*\r?\n\s*/g, ' ').trim()].filter(Boolean)
      : [];
    if (actual === null) return [ctsTargetUnverified(requested), ...dropped];
    const lines = [ctsTargetVerified(actual)];
    if (!sameTarget(actual, requested)) {
      lines.push(ctsTargetMismatch(requested, actual));
      lines.mismatch = true; // the created request is not declared as the work's CTS
    }
    return lines;
  }

  /**
   * The only path to vsp's hidden SAP tool: create a transport request, nothing else. The call goes to a short-lived
   * child started for it alone (src/cts-create.mjs), never to the main connection's child.
   */
  async function ctsCreateTool(args) {
    await mgr.idle();
    const conn = mgr.current;
    const description = typeof args.description === 'string' ? args.description.trim() : '';
    const fields = { system: conn ? conn.system.name : undefined, tool: CTS_TOOL, object: description.slice(0, 200), write: true };
    const no = (textValue, blocked) => {
      log.event('tool_call', { ...fields, ok: false, blocked });
      return toolResult(textValue, true);
    };
    if (!conn) return no(MSG.ctsNotConnected, 'not_connected');
    if (conn.readOnly) return no(MSG.ctsReadOnly, 'read_only');
    if (!description) return no(MSG.ctsNoDescription, 'no_description');
    const pkg = typeof args.package === 'string' ? args.package.trim() : '';
    if (!pkg) return no(ctsPackageRequired(), 'no_package');
    const sap = universalToolName(conn.tools);
    if (!sap) return no(MSG.ctsUnsupported, 'no_cts_tool');
    const explicitTarget = typeof args.target === 'string' ? args.target.trim() : '';
    if (explicitTarget && !TRANSPORT_TARGET_RE.test(explicitTarget)) return no(transportTargetMessage(), 'bad_target');
    const local = args.local === true;
    const { owner, target, targets, owners, failed, saved } = await ctsLookup(conn, { explicitTarget, local });
    const withSaved = (textValue) => [textValue, ...saved].join('\n');
    // A failed lookup says so: the owner or target is not unknown, the list could not be read.
    if ((!owner || target === null) && failed) return no(withSaved(ctsLookupFailed(failed)), 'lookup_failed');
    const ownerUnknown = owners.length > 1 ? `${ctsOwnerUnknown()}\n${ctsSeveralOwners(owners)}` : ctsOwnerUnknown();
    const targetUnknown = targets.length > 1 ? `${ctsTargetUnknown()}\n${ctsSeveralTargets(targets)}` : ctsTargetUnknown();
    // Both unknown: both are said at once, so the user is asked one time.
    if (!owner) return no(withSaved(target === null ? `${ownerUnknown}\n${targetUnknown}` : ownerUnknown), 'owner_unknown');
    if (target === null) return no(withSaved(targetUnknown), 'target_unknown');
    const creation = { type: 'create_transport', description, package: pkg, ...(target ? { target } : {}) };
    const params = { name: sap, arguments: { action: 'system', params: creation } };
    const started = now();
    // The block message names the record's current name (it may have been renamed since the connect).
    const r = await cts.create({ ...conn.system, name: freshRecord(conn.system).name }, params, { ownerUser: owner });
    let result = r.result ? redactAll(r.result) : toolResult(r.text, true);
    const add = (line) => ({ ...result, content: [...(Array.isArray(result.content) ? result.content : []), { type: 'text', text: line }] });
    if (result && result.isError && isTaskOwnerRefusal(resultText(result))) result = add(ctsOwnerHint(owner));
    for (const line of saved) result = add(line);
    const createdOk = Boolean(result && !result.isError);
    const done = { ...fields, ok: createdOk, ms: now() - started };
    if (r.blocked) done.blocked = r.blocked;
    try { done.bytes = Buffer.byteLength(JSON.stringify(result ?? null)); } catch { /* unserializable */ }
    if (log.verbose) {
      try { done.result = JSON.stringify(result ?? null).slice(0, VERBOSE_MAX); } catch { /* unserializable */ }
    }
    log.event('tool_call', done);
    if (createdOk) {
      const lines = await verifiedTargetLines(conn, r.result, target, description);
      // The created number becomes the work's CTS, unless SAP reports another target than requested. Its line goes
      // before the target lines, so the target line stays next to the target system line.
      const no = lines.mismatch ? null : createdTransportOf(r.result, description);
      const declared = work.cts && work.ctsSystemId === conn.system.id ? work.cts : null;
      if (no && declared && declared !== no.toUpperCase()) {
        // An already declared, different CTS stays: switching it needs the user's word and rapia_work_cts.
        log.event('work_state', { tool: CTS_TOOL, cts: declared, auto: false, kept: true });
        result = add(WORK_MSG.ctsKept(declared, no.toUpperCase()));
      } else if (no) {
        work.cts = no.toUpperCase();
        work.ctsSystemId = conn.system.id;
        log.event('work_state', { tool: CTS_TOOL, cts: work.cts, auto: true });
        result = add(WORK_MSG.ctsAutoDeclared(work.cts));
      }
      for (const line of lines) result = add(line);
    }
    // RAPIA's lines go on lines of their own also in clients that join the text items without a separator.
    return onSeparateLines(decorateResult(result, { tool: CTS_TOOL, system: conn.system, write: true }));
  }

  /**
   * rapia_app_find, rapia_app_create, rapia_app_history: app folders under <root>/Dev (src/workspace.mjs). They never
   * touch SAP. One app_folder event per call with the folder name, never a file's content.
   */
  function appFolderTool(name, args) {
    let r;
    if (name === 'rapia_app_find') r = findApps(args);
    else if (name === 'rapia_app_create') r = createApp(args);
    else if (name === 'rapia_app_file') r = moveDataFile(args, { now: () => new Date(now()), rename: deps.renameFile });
    else r = appendHistory(args, { now: () => new Date(now()) });
    const fields = { tool: name, ok: !r.isError };
    if (r.folder) fields.folder = r.folder;
    if (typeof r.found === 'number') fields.found = r.found;
    log.event('app_folder', fields);
    // A recorded history entry for the declared folder settles the unrecorded writes.
    if (name === 'rapia_app_history' && !r.isError && work.app && work.app !== 'none' && work.pending > 0) {
      const here = checkAppFolder({ root: args.root, folder: r.folder });
      if (!here.isError && sameAppFolder(here, work.app)) work.pending = 0;
    }
    return toolResult(r.text, Boolean(r.isError));
  }

  /**
   * rapia_wiki_find: the customer's OpenWiki pages (src/wiki.mjs). Never touches SAP. The customer defaults to the
   * connected system's; another customer gets a warning line. One wiki event per call, never the query or a page.
   */
  function wikiTool(args) {
    const a = args || {};
    const connected = mgr.current && mgr.current.system ? String(mgr.current.system.customer || '').trim() : '';
    const r = findWiki(a, { connectedCustomer: connected || null });
    const given = typeof a.customer === 'string' ? a.customer.trim() : '';
    let out = r.text;
    if (!r.isError && connected && given && fold(given) !== fold(connected)) {
      out = `${t('relay.wikiOtherCustomer', connected, given)}\n${out}`;
    }
    const fields = { tool: 'rapia_wiki_find', ok: !r.isError };
    if (typeof r.found === 'number') fields.found = r.found;
    log.event('wiki', fields);
    return toolResult(out, Boolean(r.isError));
  }

  /** rapia_work_app: the app folder of this conversation, or none. */
  function workAppTool(args) {
    const hasFolder = args.folder !== undefined || args.root !== undefined;
    let r;
    if (args.none === true) {
      if (hasFolder) r = { text: WORK_MSG.appBoth, isError: true };
      else {
        work.app = 'none';
        r = { text: WORK_MSG.appNone };
      }
    } else {
      const c = checkAppFolder(args);
      if (c.isError) r = c;
      else {
        work.app = { rootReal: c.rootReal, dir: c.dir, folder: c.folder };
        r = { text: WORK_MSG.appSet(c.folder) };
      }
    }
    log.event('work_state', { tool: 'rapia_work_app', ok: !r.isError, app: work.app === 'none' ? 'none' : work.app ? work.app.folder : null });
    return toolResult(r.text, Boolean(r.isError));
  }

  /** rapia_work_cts: the CTS of this work, on a connected writable system. */
  async function workCtsTool(args) {
    await mgr.idle();
    const conn = mgr.current;
    const no = (textValue, blocked) => {
      log.event('work_state', { tool: 'rapia_work_cts', ok: false, blocked });
      return toolResult(textValue, true);
    };
    if (!conn) return no(WORK_MSG.ctsNotConnected, 'not_connected');
    if (conn.readOnly) return no(WORK_MSG.ctsReadOnly, 'read_only');
    const value = ctsValueOf(args.transport);
    if (!value) return no(WORK_MSG.ctsBad, 'bad_transport');
    work.cts = value;
    work.ctsSystemId = conn.system.id;
    log.event('work_state', { tool: 'rapia_work_cts', ok: true, system: conn.system.name, cts: value });
    return toolResult(WORK_MSG.ctsSet(value));
  }

  /** rapia_work_names: { name, type } entries added to the registered new objects (all or nothing). */
  function workNamesTool(args) {
    const r = namesOf(args.names);
    if (!r.entries) {
      log.event('work_state', { tool: 'rapia_work_names', ok: false });
      return toolResult(r.error, true);
    }
    registerNames(work, r.entries);
    log.event('work_state', { tool: 'rapia_work_names', ok: true, count: work.names.size });
    return toolResult(WORK_MSG.namesRegistered(registeredList(work).join(', ')));
  }

  /** rapia_ui_language: saves the display language; the answer is in the new language. */
  function uiLanguageTool(args) {
    let l;
    try {
      l = setLang(args.language);
    } catch (e) {
      return toolResult(e.message, true);
    }
    log.event('settings_changed', { key: 'uiLanguage', value: l });
    notifyIfChanged();
    return toolResult(tl(l, 'i18n.languageSet', l));
  }

  async function callOwnTool(name, args) {
    switch (name) {
      case 'rapia_systems': return systemsTool();
      case 'rapia_connect': return connectTool(args);
      case 'rapia_disconnect': {
        const [r] = await Promise.all([mgr.enqueue(mgr.disconnect), sec.stop('user', { wait: true })]);
        clearSystemPart(work);
        work.systemId = null;
        return withReminder(r);
      }
      case 'rapia_status': return statusTool();
      case 'rapia_system_save': return systemSaveTool(args);
      case 'rapia_log': return logTool(args);
      case 'rapia_cts_create': return ctsCreateTool(args);
      case 'rapia_read_other': return sec.readOther(args);
      case 'rapia_vsp': return vspTool.call(args);
      case 'rapia_setup_status': return setupStatusTool();
      case 'rapia_app_find':
      case 'rapia_app_create':
      case 'rapia_app_file':
      case 'rapia_app_history': return appFolderTool(name, args);
      case 'rapia_wiki_find': return wikiTool(args);
      case 'rapia_work_app': return workAppTool(args);
      case 'rapia_work_cts': return workCtsTool(args);
      case 'rapia_work_names': return workNamesTool(args);
      case 'rapia_ui_language': return uiLanguageTool(args);
      default: throw new Error(`unknown own tool ${name}`);
    }
  }

  async function callVspTool(params) {
    await mgr.idle(); // a call that arrives during a switch waits for it
    const conn = mgr.current;
    const tool = params.name;
    if (!conn) return refuse(null, tool, params.arguments, { text: t('relay.notConnected'), blocked: 'not_connected' });
    const rule = applyTransportRule(tool, params.arguments, { readOnly: conn.readOnly, tools: conn.tools });
    if (rule.text) return refuse(conn, tool, params.arguments, rule);
    const forwarded = rule.args === params.arguments ? params : { ...params, arguments: rule.args };
    const fields = callFields(conn.system.name, tool, params.arguments);
    const call = { fields, write: isWriteTool(tool), tmp: rule.tmp === true };
    // DeleteBreakpoint is write-named only by its prefix; it changes no SAP object, so the gate leaves it alone.
    const gated = (isWriteTool(tool) && !DELETE_EXCEPTIONS.some((x) => x.toLowerCase() === tool.toLowerCase()))
      || takesTransport(conn.tools, tool);
    if (gated) {
      const refusal = await workGate(conn, tool, params.arguments);
      if (refusal) return refuse(conn, tool, params.arguments, refusal);
    }
    const result = needsSoftwareComponent(tool, forwarded.arguments)
      ? await createPackageCall(conn, forwarded, call)
      : await mgr.guardedCall(conn, { params: forwarded, ...call });
    return gated ? afterWrite(result) : result;
  }

  /**
   * The work gate for a write that passed every older guard. In order: app folder declared, CTS declared (tools that
   * take a transport only), the call's transport equal to the declared CTS, and for a tool that can create an object
   * a registered or existing name.
   * @returns {Promise<{ text: string, blocked: string } | null>}
   */
  async function workGate(conn, tool, args) {
    if (work.app === null) return { text: WORK_MSG.appUndeclared, blocked: 'work_app' };
    if (takesTransport(conn.tools, tool)) {
      const declared = work.cts && work.ctsSystemId === conn.system.id ? work.cts : null;
      if (!declared) return { text: WORK_MSG.ctsUndeclared, blocked: 'work_cts' };
      const given = String(args && args.transport).trim().toUpperCase();
      if (given !== declared) return { text: WORK_MSG.ctsMismatch(given, declared), blocked: 'work_cts_mismatch' };
    }
    const { creates, name, type } = createdObjectOf(tool, args);
    if (!creates) return null;
    if (!name) {
      // A creating tool whose new name cannot be told: skipped only when it takes a transport (the CTS rules above
      // bound it); otherwise nothing would bound what it creates.
      return takesTransport(conn.tools, tool) ? null : { text: WORK_MSG.nameUnknown(tool), blocked: 'work_name_unknown' };
    }
    const key = `${type || ''}:${name}`;
    if (isRegistered(work, name, type) || work.known.has(key)) return null;
    const found = await objectExists(conn, name, type);
    if (found.error) return { text: WORK_MSG.lookupFailed(name, found.error, type), blocked: 'work_lookup_failed' };
    if (!found.exists) return { text: WORK_MSG.newName(name, type, registeredTypes(work, name)), blocked: 'work_new_name' };
    work.known.add(key);
    return null;
  }

  /**
   * Whether an object of this name exists on the connected system: one SearchObject call through the guarded path,
   * logged as an internal tool_call (internal: 'work_gate').
   * @returns {Promise<{ exists: boolean } | { error: string }>}
   */
  async function objectExists(conn, name, type) {
    if (!conn.tools.some((t) => t && t.name === 'SearchObject')) return { error: WORK_MSG.searchMissing };
    const searchArgs = { query: name, maxResults: 100 };
    let result;
    try {
      result = await mgr.guardedCall(conn, {
        params: { name: 'SearchObject', arguments: searchArgs },
        fields: { ...callFields(conn.system.name, 'SearchObject', searchArgs), internal: 'work_gate' },
        write: false,
      });
    } catch (e) {
      return { error: String((e && e.message) || t('relay.errorWord')).slice(0, 200) };
    }
    if (!result || result.isError) return { error: shortReason(result) };
    if (mgr.current !== conn) return { error: WORK_MSG.connectionLost };
    const first = (Array.isArray(result.content) ? result.content : []).find((c) => c && typeof c.text === 'string');
    const listed = searchLists(first ? first.text : '', name, type);
    if (listed === null) return { error: WORK_MSG.searchUnreadable };
    return { exists: listed };
  }

  /** After a gated call: a successful one counts as unrecorded while the app is a folder, and says so. */
  function afterWrite(result) {
    if (!result || result.isError || !work.app || work.app === 'none') return result;
    work.pending += 1;
    return withLine(result, WORK_MSG.pending(work.pending));
  }

  /**
   * CreatePackage for a transportable package, after every other rule passed. SAP needs a software component and
   * does not take it from the parent package; vsp cannot read it, so the system record remembers it.
   * Given in the call: forwarded unchanged, and learned on success when the record has none.
   * Not given, remembered: filled in, and the answer says so. Not given, not remembered: refused, nothing forwarded.
   */
  async function createPackageCall(conn, params, call) {
    const record = freshRecord(conn.system);
    const given = givenSoftwareComponent(params.arguments);
    if (given) {
      const result = await mgr.guardedCall(conn, { params, ...call });
      if (!(result && result.isError) && !record.softwareComponent && record !== conn.system) {
        let saved = false;
        try {
          upsertSystem({ name: record.name, softwareComponent: given });
          saved = true;
        } catch { /* not a valid value: nothing is remembered */ }
        log.event('software_component_saved', { system: conn.system.name, saved });
      }
      return result;
    }
    const remembered = typeof record.softwareComponent === 'string' && SOFTWARE_COMPONENT_RE.test(record.softwareComponent)
      ? record.softwareComponent : '';
    if (!remembered) return refuse(conn, params.name, params.arguments, { text: MSG.softwareComponentUnknown, blocked: 'software_component' });
    const filled = { ...params, arguments: { ...params.arguments, software_component: remembered } };
    const result = await mgr.guardedCall(conn, { params: filled, ...call });
    const content = result && Array.isArray(result.content) ? result.content : [];
    return { ...result, content: [...content, { type: 'text', text: MSG.softwareComponentFilled(remembered) }] };
  }

  /** params are validated: name is a non-empty string, arguments absent or a plain object. */
  async function onToolsCall(params) {
    const name = params.name;
    notifyIfLanguageChanged(); // the language changed since the last list (another session, the terminal)
    if (OWN_NAMES.has(name)) return callOwnTool(name, params.arguments || {});
    const refusal = refusalFor(name, unblocked()) || classIncludeGrepRefusal(name, params.arguments);
    if (refusal) return refuse(mgr.current, name, params.arguments, refusal);
    return callVspTool(params);
  }

  /** After the language changed from the one this connection started with, the first tool result says to restart (once). */
  function withRestartNote(name, result) {
    if (restartNoted || initLang === null || name === 'rapia_ui_language' || lang() === initLang) return result;
    if (!result || !Array.isArray(result.content)) return result;
    restartNoted = true;
    return { ...result, content: [...result.content, { type: 'text', text: t('i18n.restartNote') }] };
  }

  async function handleRequest(msg) {
    switch (msg.method) {
      case 'initialize': {
        const p = msg.params || {};
        logSessionStart();
        if (advertised === null) advertised = namesKey(currentTools());
        initLang = lang();
        return reply(msg.id, {
          protocolVersion: p.protocolVersion,
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'rapia', version: RAPIA_VERSION },
          instructions: instructions(),
        });
      }
      case 'ping':
        return reply(msg.id, {});
      case 'tools/list': {
        const tools = currentTools();
        advertised = namesKey(tools);
        return reply(msg.id, { tools });
      }
      case 'tools/call': {
        const bad = validateCallParams(msg.params)
          || (msg.params.name === 'rapia_read_other' ? sec.validate(msg.params.arguments || {}) : null);
        if (bad) return replyError(msg.id, -32602, bad);
        return reply(msg.id, withRestartNote(msg.params.name, await onToolsCall(msg.params)));
      }
      default:
        return replyError(msg.id, -32601, t('relay.methodUnsupported', msg.method));
    }
  }

  /** session_start with the vsp version known without running vsp (none for a user-specified vsp not yet resolved). */
  function logSessionStart() {
    let v = null;
    try { v = vspTool.knownVersion(); } catch { /* omitted */ }
    log.event('session_start', { rapiaVersion: RAPIA_VERSION, ...(v ? { vspVersion: v } : {}) });
    // The shim follows this plugin copy; a failure is logged and never fails the session.
    try {
      const shim = ensureShim();
      if (shim.error) log.event('shim_error', { reason: redact(shim.error).slice(0, 300) });
    } catch { /* ignore */ }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return; // responses are not expected
    const isRequest = msg.id !== undefined && msg.id !== null;
    if (!isRequest) return; // notifications, including notifications/initialized
    if (ended) return;
    const work = handleRequest(msg);
    inflight.add(work);
    try {
      await work;
    } catch (e) {
      log.event('relay_error', { method: msg.method, reason: redact(String(e && e.message)).slice(0, 300) });
      replyError(msg.id, -32603, t('relay.internalError'));
    } finally {
      inflight.delete(work);
    }
  }

  const reader = createLineReader(
    (msg) => { handleMessage(msg).catch(() => {}); },
    () => replyError(null, -32700, t('relay.badJson')),
  );
  input.on('data', (chunk) => { try { reader.push(chunk); } catch { /* handlers catch their own errors */ } });

  function shutdown() {
    if (ended) return;
    ended = true;
    vspTool.abort(); // a download in progress stops; a file replacement already under way finishes
    mgr.enqueue(async () => {
      await Promise.all([mgr.stop('session_end'), sec.stop('session_end'), cts.stopAll()]);
      // Stopping the child settles pending vsp calls; let every answer go out before done.
      await Promise.allSettled([...inflight]);
      log.event('session_end', { rapiaVersion: RAPIA_VERSION });
    }).then(resolveDone, resolveDone);
  }
  input.on('end', shutdown);
  input.on('close', shutdown);
  input.on('error', shutdown);

  return { done, tick: sec.tick };
}

if (isMainModule(import.meta.url)) {
  const relay = createRelay({ input: process.stdin, output: process.stdout, readUserPath: realPathSetup().readUserPath });
  // No process.exit: pending stdout writes drain and the process ends when nothing is left to do.
  relay.done.then(() => { process.exitCode = 0; });
}
