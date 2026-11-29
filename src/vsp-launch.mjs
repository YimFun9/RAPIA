// How the vsp child process is launched for a registered SAP system.
import fs from 'node:fs';
import { callTimeoutSec } from './store.mjs';
import { t } from './i18n/index.mjs';
import { rejectedExtraArgs, extraArgsMessage, optionName, canonicalExtraArgs, SAP_USER_ID_RE, sapUserIdMessage, isWritableRecord,
} from './systems.mjs';

/** An error whose text is RAPIA's own (rapia: true): its text is never searched for hints, which come from SAP and vsp text only. */
const ownError = (message, props = {}) => Object.assign(new Error(message), { rapia: true }, props);

/** The code of the error buildLaunch throws for a saml or basic system without a stored password. */
export const NO_PASSWORD = 'no_password';

// Confirmed on the real system: --expect SID.client works with SAML and a wrong pin is refused before logon.
export const EXPECT_ENABLED = true;
// Check still pending: no keepalive option is passed until a value is confirmed.
export const KEEPALIVE = '';
// Confirmed on the real system: without the option vsp picks a transport by itself (forbidden); 'off' is the value to pass.
export const TRANSPORT_CHOICE = 'off';
// Confirmed read-only lookup used by the relay to verify a fresh connection.
export const PROBE = { name: 'SearchObject', arguments: { query: 'CL_ABAP_TYPEDESCR', maxResults: 1 } };

const OPT = '--disallowed-ops';

/** env without the SAP_* and VSP_* variables (any case): the one filter for every vsp process RAPIA runs. */
export function vspEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^(sap|vsp)_/i.test(k)));
}

/**
 * Splits extraArgs (already checked against the allow-list) into the remaining args and the merged
 * disallowed-ops letters. Every spelling of the option (--x LETTERS, --x=LETTERS, any case, _ for -) is consumed.
 * D always comes first; other letters are upper-cased, ASCII only, first-seen order, no duplicates.
 */
function splitDisallowedOps(extraArgs) {
  const rest = [];
  const letters = ['D'];
  const add = (text) => {
    for (const ch of text.toUpperCase()) if (/^[A-Z]$/.test(ch) && !letters.includes(ch)) letters.push(ch);
  };
  for (let i = 0; i < extraArgs.length; i++) {
    const a = extraArgs[i];
    if (!a.startsWith('--') || optionName(a) !== OPT) {
      rest.push(a);
      continue;
    }
    if (a.includes('=')) {
      add(a.slice(a.indexOf('=') + 1));
    } else if (i + 1 < extraArgs.length && !extraArgs[i + 1].startsWith('-')) {
      add(extraArgs[i + 1]);
      i++; // the value belongs to the option
    }
  }
  return { rest, value: letters.join('') };
}

/**
 * @param {object} system registered system (read only)
 * @param {{
 *   vspPath: string, secret: string | null, baseEnv?: object, forceReadOnly?: boolean, transportsForCreate?: boolean,
 *   ownerUser?: string,
 * }} opts
 *   transportsForCreate: the launch of the short-lived child of rapia_cts_create (src/cts-create.mjs is its only
 *   caller): adds --enable-transports and leaves SAP_ENABLE_TRANSPORTS unset. Writable systems only. Every other
 *   launch (main and secondary connections) never has the flag and sets SAP_ENABLE_TRANSPORTS=false.
 *   ownerUser: the SAP user id that owns the new transport's task. Used only with transportsForCreate and only for
 *   saml and cookie systems, as --user <id> (vsp then has a user name but no password, so no basic login is tried).
 *   A basic launch carries the user already. Every other launch ignores it and never has --user.
 * @returns {{ command: string, args: string[], env: object }}
 */
export function buildLaunch(system, opts) {
  const { vspPath, secret, baseEnv = process.env, forceReadOnly = false, transportsForCreate = false, ownerUser = '' } = opts;
  // Writable only when the record says exactly false and the system is confirmed (a system registered from the
  // conversation stays read-only until the user confirms it in a terminal).
  const readOnly = !isWritableRecord(system) || forceReadOnly;
  if (transportsForCreate && readOnly) throw ownError(t('relay.launchReadOnlyCts'));

  if (!['saml', 'basic', 'cookie'].includes(system.auth)) throw ownError(t('relay.launchAuthBad'));
  const extra = system.extraArgs;
  if (extra != null && !(Array.isArray(extra) && extra.every((x) => typeof x === 'string'))) {
    throw ownError(t('relay.launchExtraFormat'));
  }
  // Checked on every launch, not only when a system is saved: systems.json can be edited by hand.
  const rejected = rejectedExtraArgs(extra || []);
  if (rejected.length > 0) throw ownError(extraArgsMessage(rejected));
  if ((system.auth === 'saml' || system.auth === 'basic') && (secret == null || secret === '')) {
    throw ownError(t('relay.launchNoPassword'), { code: NO_PASSWORD });
  }
  if (system.auth === 'cookie' && !fs.existsSync(system.cookieFile)) {
    throw ownError(t('relay.launchCookieMissing', system.cookieFile));
  }

  const args = ['--mode', 'focused'];
  if (system.auth === 'saml') args.push('--saml-auth');
  if (readOnly) args.push('--read-only');
  else args.push('--allow-transportable-edits');
  if (TRANSPORT_CHOICE && !readOnly) args.push('--transport-choice', TRANSPORT_CHOICE);
  if (system.sid && EXPECT_ENABLED) args.push('--expect', `${String(system.sid).toUpperCase()}.${system.client}`);
  if (system.language) args.push('--language', String(system.language).toUpperCase());
  if (KEEPALIVE) args.push('--keepalive', KEEPALIVE);
  args.push('--call-timeout', String(callTimeoutSec()));
  if (transportsForCreate) args.push('--enable-transports');
  if (transportsForCreate && ownerUser && (system.auth === 'saml' || system.auth === 'cookie')) {
    if (typeof ownerUser !== 'string' || !SAP_USER_ID_RE.test(ownerUser)) throw ownError(sapUserIdMessage());
    args.push('--user', ownerUser.toUpperCase());
  }
  // Passed in canonical spelling whatever the record says (vsp may not accept --BLOCK_FREE_SQL).
  const { rest, value } = splitDisallowedOps(canonicalExtraArgs(extra || []));
  args.push(OPT, value, ...rest);

  const env = vspEnv(baseEnv);
  // Set explicitly: an environment variable wins over a .env file vsp might read from its working folder.
  env.SAP_INSECURE = 'false';
  if (!transportsForCreate) env.SAP_ENABLE_TRANSPORTS = 'false';
  env.SAP_URL = system.url;
  env.SAP_CLIENT = system.client;
  if (system.auth === 'saml') {
    env.SAP_SAML_USER = system.user;
    env.SAP_SAML_PASSWORD = secret;
  } else if (system.auth === 'basic') {
    env.SAP_USER = system.user;
    env.SAP_PASSWORD = secret;
  } else if (system.auth === 'cookie') {
    env.SAP_COOKIE_FILE = system.cookieFile;
  }

  return { command: vspPath, args, env };
}
