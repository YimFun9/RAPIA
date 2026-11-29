// rapia_cts_create: one transport request created through a short-lived, separate vsp child.
// vsp ties creating, releasing and deleting transports to the single flag --enable-transports. The main and the
// secondary connection never get it. This module is the only caller of the launch variant that adds it: the child is
// started for one creation call, receives exactly one tools/call after initialize (the creation, with the arguments
// RAPIA built) and is stopped in a finally, also on timeout and on errors. Its login goes through the same per-system
// lock and reserve / release / clear accounting as every other login.
import { prepareConnection, callTimeoutSec } from './connection.mjs';
import { clearAuthFailures } from './authguard.mjs';
import { isAuthRejectedText } from './expiry.mjs';
import { failureText } from './primary.mjs';
import { MSG, resultText } from './guards.mjs';
import { t, view } from './i18n/index.mjs';
import { SAP_TEXT } from './i18n/formats.mjs';

export const CTS_TOOL = 'rapia_cts_create';

/**
 * Fixed texts of the creation, read in the current language on every access: timeoutNote is added to the timeout text
 * (the request may exist although no answer came), packageRequired refuses a creation without a package (vsp requires
 * one), ownerUnknown refuses when the SAP user id for the task owner is neither registered nor found, targetUnknown
 * when the transport target is neither given, registered nor found.
 */
export const CTS_MSG = view('cts', {}, ['timeoutNote', 'packageRequired', 'ownerUnknown', 'targetUnknown']);

/** Added when SAP still refused the task (empty or wrong owner). */
export const ctsOwnerHint = (id) => t('cts.ownerHint', id);

/** Whether a creation answer is SAP's refusal of the task part (the owner). SAP's text is Korean on a Korean logon. */
export function isTaskOwnerRefusal(textValue) {
  return typeof textValue === 'string' && (textValue.includes(SAP_TEXT.conditionCheckFailed) || textValue.includes('tm:task'));
}

/** Added to the target refusal when the user's requests showed more than one target. */
export const ctsSeveralTargets = (list) => t('cts.severalTargets', list.join(', '));

/** Added to the owner refusal when the user's requests showed more than one owner (nothing is guessed). */
export const ctsSeveralOwners = (list) => t('cts.severalOwners', list.join(', '));

/** The refusal when the ListTransports lookup itself failed (reason: its short answer or error code). */
export const ctsLookupFailed = (reason) => t('cts.lookupFailed', reason);

/** Lines added when this call found and saved a value from the user's existing requests. */
export const ctsOwnerSaved = (id) => t('cts.ownerSaved', id);
export const ctsTargetSaved = (value) => t('cts.targetSaved', value);

const targetShown = (target) => target || t('cts.noTarget');

/** The answer line naming the target SAP reports for the created request (read back with GetTransport). */
export const ctsTargetVerified = (actual) => t('cts.targetVerified', targetShown(actual));

/** The answer line when the created request could not be read back: the requested target, marked as such. */
export const ctsTargetUnverified = (requested) => t('cts.targetUnverified', targetShown(requested));

/** Added when SAP reports another target than the one requested (a local request included). */
export const ctsTargetMismatch = (requested, actual) => t('cts.targetMismatch', targetShown(requested), targetShown(actual));

/** True when two targets name the same thing (trimmed, any case; empty means local). */
export function sameTarget(a, b) {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();
}

const TRANSPORT_NO_RE = /\b[A-Z0-9]{3}K\d{6}\b/;
export const TRANSPORT_NO_EXACT_RE = /^[A-Z0-9]{3}K\d{6}$/i;
// Top-level fields of a JSON creation answer that carry the new request number (vsp names it "transport" in its
// write answers; "number" is the field of a request in its transport lists).
const CREATED_NUMBER_FIELDS = ['transport', 'number', 'request', 'transportrequest', 'transport_request'];

/** The plain objects among a result's JSON text items and its structuredContent; null when no item is JSON. */
function jsonObjects(result) {
  let sawJson = false;
  const out = [];
  for (const c of Array.isArray(result.content) ? result.content : []) {
    if (!c || c.type !== 'text' || typeof c.text !== 'string') continue;
    let v;
    try { v = JSON.parse(c.text); } catch { continue; }
    sawJson = true;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) out.push(v);
  }
  const sc = result.structuredContent;
  if (sc !== null && typeof sc === 'object' && !Array.isArray(sc)) { sawJson = true; out.push(sc); }
  return sawJson ? out : null;
}

/** The value of a top-level key of obj, the key matched ignoring case. */
function topLevel(obj, name) {
  const key = Object.keys(obj).find((k) => k.toLowerCase() === name);
  return key === undefined ? undefined : obj[key];
}

/**
 * The request number a successful creation answer names.
 * A JSON answer: only a top-level number field (CREATED_NUMBER_FIELDS) counts. A plain text answer: the first
 * number-like text after the description the caller passed is removed (vsp may echo it, and it may name another
 * request). null when none is found.
 */
export function createdTransportOf(result, description = '') {
  if (!result || result.isError) return null;
  const objects = jsonObjects(result);
  if (objects) {
    for (const o of objects) {
      for (const field of CREATED_NUMBER_FIELDS) {
        const v = topLevel(o, field);
        if (typeof v === 'string' && TRANSPORT_NO_EXACT_RE.test(v.trim())) return v.trim().toUpperCase();
      }
    }
    return null;
  }
  let t = resultText(result);
  const d = String(description ?? '');
  // As given and as it appears inside echoed JSON (quotes and backslashes escaped).
  if (d) for (const form of [JSON.stringify(d).slice(1, -1), d]) t = t.split(form).join(' ');
  const m = TRANSPORT_NO_RE.exec(t);
  return m ? m[0] : null;
}

/**
 * The target of a GetTransport answer for the request number: the answer must be a JSON object whose top-level
 * "number" is that number (any case); its top-level "target" is the target (the local requests group and an empty
 * value mean local ''). null for anything else (error, not JSON, another request, no top-level target).
 */
export function transportTargetOf(result, number) {
  if (!result || result.isError || !number) return null;
  for (const o of jsonObjects(result) ?? []) {
    const n = topLevel(o, 'number');
    if (typeof n !== 'string' || n.trim().toUpperCase() !== String(number).toUpperCase()) continue;
    const target = topLevel(o, 'target');
    if (typeof target !== 'string') return null;
    const v = target.trim();
    return v.toLowerCase() === LOCAL_GROUP ? '' : v;
  }
  return null;
}

/**
 * The result with a line break at the start of every text item that follows another text item (unless one is
 * there already), so that a client that joins the items without a separator still shows each on its own line.
 * Used for rapia_cts_create only; other tools keep their items unchanged.
 */
export function onSeparateLines(result) {
  if (!result || !Array.isArray(result.content)) return result;
  let prev = null; // the previous text item's text
  const content = result.content.map((c) => {
    if (!c || c.type !== 'text' || typeof c.text !== 'string') return c;
    const needs = prev !== null && !prev.endsWith('\n') && !c.text.startsWith('\n');
    prev = c.text;
    return needs ? { ...c, text: `\n${c.text}` } : c;
  });
  return { ...result, content };
}

/** What a ListTransports row shows as target for a local request (target grouping on). */
const LOCAL_GROUP = 'local change requests';

/**
 * The distinct trimmed string values of every key named key (any case, any depth) of the JSON texts and of
 * structuredContent of a result. Error results and text that is not JSON give none.
 */
function valuesOf(result, key) {
  const found = new Set();
  const walk = (v, depth) => {
    if (depth > 20 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    for (const [k, x] of Object.entries(v)) {
      if (k.toLowerCase() === key && typeof x === 'string') { if (x.trim()) found.add(x.trim()); } else walk(x, depth + 1);
    }
  };
  if (!result || result.isError) return [];
  for (const c of Array.isArray(result.content) ? result.content : []) {
    if (!c || c.type !== 'text' || typeof c.text !== 'string') continue;
    try { walk(JSON.parse(c.text), 0); } catch { /* not JSON */ }
  }
  walk(result.structuredContent, 0);
  return [...found];
}

/** The distinct non-empty owner values (upper-case) of a ListTransports result ("owner" keys, see valuesOf). */
export function ownersOf(result) {
  return [...new Set(valuesOf(result, 'owner').map((x) => x.toUpperCase()))];
}

/**
 * The distinct transport targets of a ListTransports result ("target" keys, see valuesOf), without the local
 * requests group (Local Change Requests, any case). Empty targets are ignored.
 */
export function targetsOf(result) {
  return valuesOf(result, 'target').filter((x) => x.toLowerCase() !== LOCAL_GROUP);
}

/**
 * @param {{
 *   log: object, env: object, resolveVsp: Function, spawnLaunch: Function, secrets: Set<string>,
 *   redact: (t: string) => string, guard: ReturnType<typeof import('./primary.mjs').createLoginGuard>,
 *   isEnded: () => boolean,
 * }} deps
 */
export function createCtsCreator(deps) {
  const { log, env, resolveVsp, spawnLaunch, secrets, redact, guard, isEnded } = deps;
  const extra = { cts: true };
  const active = new Set(); // short-lived children still running (stopped at session end)

  const reasonOf = (e) => redact(e && e.message ? e.message : String(e));

  /**
   * A failed attempt: a rejected login keeps the reservation as the failure, anything else gives it back (the same
   * classification as a connect). Returns the extra lines for the answer.
   */
  function settle(system, e, reserved) {
    const counted = reserved ? guard.settleFailedAttempt(system, e, extra) : null;
    const lines = [];
    if (counted && isAuthRejectedText(failureText(e))) lines.push(MSG.authRejected);
    if (counted && counted.blocked) lines.push(guard.blockMessage(system));
    return { counted, lines };
  }

  function cleared(system) {
    try {
      clearAuthFailures(system.id);
    } catch (e) {
      log.event('relay_error', { system: system.name, method: 'clearAuthFailures', reason: reasonOf(e).slice(0, 300), ...extra });
    }
  }

  /**
   * Create one transport request on system (the writable system of the main connection) with params, the creation
   * call. Two calls for one system run one after the other (the login lock is held until the child is stopped).
   * ownerUser: the SAP user id for the task owner, given to saml and cookie launches as --user (see buildLaunch).
   * @returns {Promise<{ result: object } | { own: true, text: string, blocked?: string } | { text: string }>} own: the text is RAPIA's own wording (no hint is derived from it); a failure carrying vsp output has no own flag; result: the child's answer, with
   *   the login lines added when it was a rejected login
   */
  function create(system, params, { ownerUser = '' } = {}) {
    return guard.withLogin(system.id, async () => {
      if (isEnded()) return { own: true, text: MSG.childGone };
      try {
        const blocked = guard.blockedText(system, extra);
        if (blocked) return { own: true, text: blocked, blocked: 'auth_blocked' };
      } catch {
        return { own: true, text: MSG.authStateUnreadable, blocked: 'state_error' };
      }
      let prepared;
      try {
        prepared = await prepareConnection({ system, resolveVsp, baseEnv: env, onSecret: (s) => secrets.add(s), transportsForCreate: true, ownerUser });
      } catch (e) {
        const reason = reasonOf(e);
        log.event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500), ...extra });
        return { own: true, text: reason };
      }
      const reservation = guard.reserve(system, extra);
      if (!reservation.ok) return { own: true, text: reservation.text, blocked: reservation.kind === 'blocked' ? 'auth_blocked' : 'state_error' };

      let child = null;
      try {
        try {
          child = await spawnLaunch(prepared.launch, { redact: prepared.redact });
        } catch (e) {
          const { counted, lines } = settle(system, e, reservation.reserved);
          const reason = reasonOf(e);
          log.event('connect_failed', { system: system.name, auth: system.auth, reason: reason.slice(0, 500), authFailure: Boolean(counted), ...extra });
          return { text: [reason, ...lines].join('\n') }; // vsp's failure text stays hint material
        }
        active.add(child);
        if (isEnded()) {
          // The session ended while the child started (stopAll has run already): nothing is sent.
          settle(system, { message: 'session ended' }, reservation.reserved);
          return { own: true, text: MSG.childGone };
        }
        const sec = callTimeoutSec();
        let result;
        try {
          result = await child.request('tools/call', params, sec * 1000);
        } catch (e) {
          if (isEnded()) {
            // Stopped by stopAll at session end: not a login failure, the attempt is given back.
            settle(system, { message: 'session ended' }, reservation.reserved);
            return { own: true, text: MSG.childGone };
          }
          if (e && typeof e === 'object' && e.stderrTail === undefined) e.stderrTail = child.stderrTail();
          const { lines } = settle(system, e, reservation.reserved);
          if (e && e.code === 'timeout') {
            log.event('timeout', { system: system.name, tool: CTS_TOOL, sec, ...extra });
            return { own: true, text: [MSG.timeout(CTS_TOOL, sec), CTS_MSG.timeoutNote, ...lines].join('\n') };
          }
          return { text: [reasonOf(e), ...lines].join('\n') }; // vsp's failure text stays hint material
        }
        if (!result || !result.isError) {
          if (reservation.reserved) cleared(system);
          return { result };
        }
        const { lines } = settle(system, { probeText: resultText(result) }, reservation.reserved);
        if (!lines.length) return { result };
        const content = Array.isArray(result.content) ? result.content : [];
        return { result: { ...result, content: [...content, ...lines.map((t) => ({ type: 'text', text: t }))] } };
      } finally {
        if (child) {
          await child.stop();
          active.delete(child);
        }
      }
    });
  }

  /** Stop every short-lived child still running (session end). Their calls end with an error. */
  async function stopAll() {
    await Promise.all([...active].map((c) => c.stop()));
  }

  return { create, stopAll };
}
