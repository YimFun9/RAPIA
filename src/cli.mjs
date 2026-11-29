import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isMainModule } from './is-main.mjs';
import { t, tl, lang, langSet, setLang } from './i18n/index.mjs';
import { dataPath } from './paths.mjs';
import { getSetting, setSetting } from './store.mjs';
import {
  listSystems, findSystem, upsertSystem, removeSystem, validateSystem, maskUser,
  exportSystems, importSystems, previewImport, rejectedExtraArgs, extraArgsMessage,
  canonicalExtraArgs, findSimilarSystem, nameProblems, renameSystem, envShown, restoreSystem, removeSystemById,
  nameInCommand, nameNote, nameCharProblems, normalizeEnv, defaultCookieFile, isConfirmed, confirmedInvalid,
} from './systems.mjs';
import { setSecretAsync, deleteSecret, secretBackend, hasSecret } from './secrets.mjs';
import { clearAuthFailures, isAuthBlocked } from './authguard.mjs';
import { createLogger, readEvents, formatEvent } from './log.mjs';
import { BLOCKED_TOOLS } from './guards.mjs';
import { resolveVsp, checkUpdate, installVsp, updateVsp, rollbackVsp, keptVspVersion } from './vsp-manager.mjs';
import { migratePermissions, detectIndent } from './permissions.mjs';
import { doctorReport } from './doctor.mjs';
import { ask, askHidden, isAbort, markBusy } from './prompt.mjs';
import { withProgress, width } from './progress.mjs';
import { selectCookies, writeCookieFile, hostOf, realClipboard, sessionIdentity } from './cookie-paste.mjs';
import { browserLogin, hasLoggedIn, pruneProfiles } from './browser-login.mjs';
import {
  ensureShim, shimDir, pathHasDir, withDirAdded, withDirRemoved, realPathSetup, registryHasShimDir,
} from './shim.mjs';

export const USAGE = tl('ko', 'cli.usage');
const usageText = () => t('cli.usage');

const COOKIE_HEADER = '# Netscape HTTP Cookie File\n';
/** A suggested command with the system's name in it (a placeholder for an older name with command characters). */
const quoted = (name) => `"${nameInCommand(name)}"`;

/**
 * Commands that lift a protection or change secrets. They run only when the input is a real terminal (io.isTTY),
 * so an agent's shell, which is not one, cannot run them even by piping answers in.
 */
function needsTerminal(argv) {
  const [cmd, sub, ...rest] = argv;
  switch (cmd) {
    case 'system':
      return ['add', 'edit', 'set-password', 'cookie', 'login', 'set-url', 'readonly', 'unblock', 'remove', 'import', 'import-mcp'].includes(sub)
        || (sub === 'options' && rest.includes('--'));
    case 'tools': return sub === 'unblock';
    case 'vsp': return ['install', 'update', 'rollback'].includes(sub);
    case 'permissions': return sub === 'migrate' && rest.includes('--apply');
    case 'log': return sub === 'verbose' && String(rest[0] ?? '').toLowerCase() === 'on';
    case 'setup': return sub === 'path';
    default: return false;
  }
}

class Usage extends Error {}
const usage = () => new Usage('usage');

function makeCtx(io, deps) {
  const secrets = [];
  const vspDeps = { ...(io.env ? { env: io.env } : {}), ...(deps.vsp ?? {}) };
  let logger = null;
  return {
    io,
    deps,
    vspDeps,
    secrets,
    out: (text = '') => io.output.write(text + '\n'),
    log: (type, fields) => {
      if (!logger) logger = createLogger({ secrets: () => secrets });
      logger.event(type, { by: 'cli', ...fields });
    },
    async yes(question) {
      return (await ask(question + ' ', io)).trim().toLowerCase() === 'yes';
    },
    /** Store a password (PowerShell on Windows: slow) with the progress indicator. deps.setSecret replaces it in tests. */
    saveSecret(id, value, binding) {
      return withProgress(io, t('cli.savingPassword'), () => (deps.setSecret ?? setSecretAsync)(id, value, binding));
    },
  };
}

function needSystem(ctx, ref) {
  if (!ref) throw usage();
  const s = findSystem(ref);
  if (!s) ctx.out(t('cli.systemNotFound', ref));
  return s;
}

function secretNotice(ctx) {
  if (secretBackend() === 'file') {
    ctx.out(t('cli.secretFileNotice', dataPath('secrets')));
  }
}

async function askPasswordTwice(ctx) {
  const a = await askHidden(t('cli.passwordPrompt'), ctx.io);
  const b = await askHidden(t('cli.passwordAgain'), ctx.io);
  if (a !== b) return { mismatch: true };
  if (a) ctx.secrets.push(a);
  return { value: a };
}

// ---------- system ----------

/** The numbered one-line descriptions of the registered systems (login ids masked), as system list prints them. */
const listHead = () => t('cli.listHead');

/** One table row per system, as cell texts. The number is the one rapia_systems and /rapia:connect use. */
function listRows(systems) {
  return systems.map((s, i) => {
    let blocked = false;
    try { blocked = isAuthBlocked(s.id); } catch { /* ignore */ }
    const sid = String(s.sid || '').toUpperCase();
    return [
      String(i + 1),
      s.name,
      s.customer || '-',
      envShown(s.env) || '-',
      sid ? `${sid}/${s.client}` : String(s.client || '-'),
      s.auth || '-',
      // The mask ends in an ellipsis whose width differs between terminals: three dots keep the columns straight.
      s.auth === 'cookie' ? '-' : ((maskUser(s.user) || '-').replace(/…/g, '...')),
      s.readOnly === false ? t('cli.writable') : t('cli.readOnly'),
      [blocked ? t('cli.loginBlocked') : '', isConfirmed(s) ? '' : t('cli.unconfirmed')].filter(Boolean).join(', '),
    ];
  });
}

/**
 * The registered systems as a table: a header, a rule and one line per system, columns padded to the widest cell
 * (Hangul counts two columns). Line ends carry no padding.
 */
function listLines(systems) {
  const head = listHead();
  const rows = [head, ...listRows(systems)];
  const widths = head.map((_, c) => Math.max(...rows.map((r) => width(r[c]))));
  const line = (cells) => cells.map((cell, c) => cell + ' '.repeat(widths[c] - width(cell))).join('  ').replace(/\s+$/, '');
  const rule = widths.map((w) => '-'.repeat(w)).join('  ');
  return [line(rows[0]), rule, ...rows.slice(1).map(line)];
}

function systemList(ctx) {
  const systems = listSystems();
  if (systems.length === 0) {
    ctx.out(t('cli.noSystems'));
    return 0;
  }
  for (const line of listLines(systems)) ctx.out(line);
  return 0;
}


// A record that passes validateSystem: one field at a time is put into it to check an answer right when it is typed.
const VALID_SAMPLE = Object.freeze({ name: 'x', url: 'https://x', client: '000', env: 'dev', auth: 'cookie', cookieFile: 'x', user: 'x', readOnly: true });
const fieldProblems = (key, value) => validateSystem({ ...VALID_SAMPLE, [key]: value });
// A wrong answer is asked again this many times at most; after that the final check refuses the whole record.
const FIELD_TRIES = 3;

/** Empty a cookie file to its header line: the address changed, so its cookies belong to the old address (M-8). */
function clearCookieFile(ctx, system) {
  const file = system.cookieFile;
  try {
    writeCookieFile(file, COOKIE_HEADER);
    ctx.out(t('cli.cookiesCleared'));
    const others = cookieFileSharers(system);
    if (others.length) ctx.out(t('cli.cookiesClearedShared', others.map((o) => o.name).join(', ')));
  } catch (err) {
    ctx.out(t('cli.cookieFileClearFailed', file, err?.code ?? t('cli.errorWord')));
  }
}

/** The line for a rollback that itself failed: nothing may be claimed as unchanged (review 3, I-2). */
const rollbackFailed = (name) => t('cli.rollbackFailed', quoted(name), nameNote(name));

/** Remove the browser profiles no registered system maps to (after a remove or a customer change). Never throws. */
function prune() {
  try { pruneProfiles(listSystems()); } catch { /* the folder stays; README says where it is */ }
}

const pathKey = (p) => {
  const r = path.resolve(String(p));
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/**
 * Before cookies are written to s.cookieFile: when other registered cookie systems use the same file, they are named
 * and a typed yes is needed. Returns true when writing may go on.
 */
/** The other registered cookie systems that use the same cookie file as s ([] when the registry cannot be read). */
function cookieFileSharers(s) {
  try {
    return listSystems().filter((o) => o.id !== s.id && o.auth === 'cookie' && o.cookieFile && pathKey(o.cookieFile) === pathKey(s.cookieFile));
  } catch {
    return [];
  }
}

async function confirmSharedCookieFile(ctx, s) {
  const others = cookieFileSharers(s);
  if (others.length === 0) return true;
  ctx.out(t('cli.cookieFileShared', others.map((o) => o.name).join(', ')));
  if (await ctx.yes(t('cli.overwriteQuestion'))) return true;
  ctx.out(t('cli.notSaved'));
  return false;
}

async function systemAdd(ctx) {
  const io = ctx.io;
  const field = async (label, current, fallback = '', shownAs) => {
    const shown = current || fallback;
    const label2 = shown ? ` [${shownAs ?? shown}]` : '';
    const answer = (await ask(`${label}${label2}: `, io)).trim();
    return answer || shown;
  };
  // Like field, but a value that fails the check for its key is reported and asked again at once.
  // normalize: how the answer is stored. shownAs: how the current value appears in the prompt.
  const checked = async (key, label, current, fallback = '', normalize = (v) => v, shownAs = (v) => v) => {
    let value = '';
    for (let i = 0; i < FIELD_TRIES; i += 1) {
      value = normalize(await field(label, current, fallback, shownAs(current || fallback)));
      const problems = fieldProblems(key, value);
      if (problems.length === 0) break;
      ctx.out(problems.join('\n'));
    }
    return value;
  };
  // The user sees what is registered before choosing a name.
  const registered = listSystems();
  if (registered.length === 0) ctx.out(t('cli.noneRegistered'));
  else {
    ctx.out(t('cli.registeredHeader'));
    for (const line of listLines(registered)) ctx.out(line);
  }
  // The name is checked when typed: an existing name (even an older one with command characters) updates that
  // system; a new one must not be digits only or contain command characters, and is asked again otherwise.
  let name = '';
  let existing = null;
  for (let i = 0; ; i += 1) {
    name = (await ask(t('cli.promptName'), io)).trim();
    if (!name) { ctx.out(t('systems.nameEmpty')); return 1; }
    existing = registered.find((s) => s.name === name) ?? null;
    if (existing) break;
    // An existing name typed with another case or spacing (an older name included) goes to the question below.
    if (findSimilarSystem(name)) break;
    const problems = nameProblems(name).filter((p) => !p.startsWith(t('systems.nameTaken', '')));
    if (problems.length === 0) break;
    ctx.out(problems.join('\n'));
    if (i + 1 >= FIELD_TRIES) { ctx.out(t('cli.nothingSaved')); return 1; }
  }
  if (!existing) {
    // A name that differs only by letter case or whitespace is most likely a typo for an existing system.
    const similar = findSimilarSystem(name);
    if (similar) {
      const answer = (await ask(t('cli.similarName', similar.name), io)).trim();
      if (answer === similar.name) {
        existing = similar;
        name = similar.name;
      } else if (answer.toLowerCase() === 'yes') {
        const problems = nameProblems(name);
        if (problems.length > 0) { ctx.out(problems.join('\n')); ctx.out(t('cli.nothingSaved')); return 1; }
      } else {
        ctx.out(t('cli.cancelled'));
        return 1;
      }
    }
  }
  if (existing) ctx.out(t('cli.updatingExisting', existing.name));
  // Updating does not confirm a system registered from the conversation (the credential commands do).
  if (existing && !isConfirmed(existing)) ctx.out(t('cli.notConfirmedYet'));
  // The optional fields: empty keeps the current value, a single - clears it (and is never stored).
  const optional = async (labelNew, labelExisting, current) => {
    const label = existing ? `${labelExisting} ${t('cli.keepOrClear')}` : labelNew;
    const answer = (await ask(`${label}${current ? ` [${current}]` : ''}: `, io)).trim();
    if (answer === '-') return '';
    return answer || current || '';
  };
  const e = existing ?? {};
  const customer = await optional(t('cli.promptCustomer'), t('cli.promptCustomer'), e.customer);
  const env = await checked('env', t('cli.promptEnv'), e.env, 'dev', normalizeEnv, envShown);
  const url = await checked('url', t('cli.promptUrl'), e.url);
  const client = await checked('client', t('cli.promptClient'), e.client);
  const sid = await checked('sid', t('cli.promptSid'), e.sid);
  const language = (await checked('language', t('cli.promptLanguage'), e.language, lang() === 'en' ? 'EN' : 'KO')).toUpperCase();
  // Accepted in any case, stored lower case, checked when typed.
  const auth = await checked('auth', t('cli.promptAuth'), e.auth, 'saml', (v) => v.toLowerCase());

  let user = existing?.user ?? '';
  let cookieFile = existing?.auth === 'cookie' ? existing.cookieFile : '';
  const passwordNeeded = auth === 'saml' || auth === 'basic';
  if (passwordNeeded) {
    user = await field(t('cli.promptUser'), user, '', maskUser(user));
  } else if (auth === 'cookie') {
    cookieFile = await field(t('cli.promptCookieFile'), cookieFile);
  }
  // The SAP user id that owns the tasks of transports RAPIA creates (not the login id).
  const sapUser = (await optional(t('cli.promptSapUserNew'), t('cli.promptSapUserExisting'), existing?.sapUser)).toUpperCase();
  // The transport target new transports are created for (stored as given).
  const transportTarget = await optional(t('cli.promptTargetNew'), t('cli.promptTargetExisting'), existing?.transportTarget);
  // Not asked: package creation is blocked by default, so the software component is only kept when it is already
  // there (system edit and rapia_system_save can still set it).
  const softwareComponent = existing?.softwareComponent ?? '';

  // A writable system whose environment becomes QA or PRD turns read-only (R2).
  const envLocked = Boolean(existing) && env !== existing.env && (env === 'qa' || env === 'prd') && existing.readOnly === false;
  // Validate before asking for the password, so a typo does not cost two password entries.
  const cand = {
    name, customer, env, url, client, sid, language, auth, user, cookieFile: cookieFile || 'pending', sapUser, transportTarget,
    softwareComponent,
    readOnly: existing ? existing.readOnly || envLocked : env !== 'dev',
    extraArgs: existing ? existing.extraArgs : [],
  };
  const problems = validateSystem(cand);
  if (problems.length > 0) {
    ctx.out(problems.join('\n'));
    ctx.out(t('cli.nothingSaved'));
    return 1;
  }
  const urlChanged = Boolean(existing) && cand.url.replace(/\/+$/, '') !== existing.url;
  if (urlChanged) {
    ctx.out(t('cli.urlChange', existing.url, cand.url.replace(/\/+$/, '')));
    if (!(await ctx.yes(t('cli.warnUrl')))) { ctx.out(t('cli.cancelledNothing')); return 1; }
  }

  // The stored password is bound to the address and user: when either changes it must be entered again.
  const rebind = Boolean(existing) && passwordNeeded
    && (cand.url.replace(/\/+$/, '') !== existing.url || user !== existing.user);
  let password = '';
  if (passwordNeeded) {
    if (rebind) ctx.out(t('cli.retypePassword'));
    else if (existing) ctx.out(t('cli.keepPasswordHint'));
    const pw = await askPasswordTwice(ctx);
    if (pw.mismatch) { ctx.out(t('cli.pwMismatchNothing')); return 1; }
    password = pw.value;
    if (!password && (!existing || rebind)) { ctx.out(t('cli.pwEmptyNothing')); return 1; }
  }

  const input = { name, customer, env, url, client, sid, language, auth };
  if (passwordNeeded) input.user = user;
  if (auth === 'cookie') input.cookieFile = cookieFile || dataPath('cookies', 'pending.txt');
  // Leaving cookie auth: the record no longer names the cookie file (the file itself stays and is named below).
  else if (existing?.auth === 'cookie') input.cookieFile = '';
  // An existing value cleared with - is saved as empty.
  if (sapUser || existing?.sapUser) input.sapUser = sapUser;
  if (transportTarget || existing?.transportTarget) input.transportTarget = transportTarget;
  if (softwareComponent || existing?.softwareComponent) input.softwareComponent = softwareComponent;
  if (envLocked) input.readOnly = true;
  const r = upsertSystem(input, { allowProtected: true });
  let system = r.system;
  const changed = [...r.changed];
  let createdCookieFile = null;

  // All-or-nothing from here on: any failure puts the registry back exactly as it was (R8). Returns false when the
  // registry could not be put back.
  const rollback = () => {
    let ok = true;
    try {
      if (r.created) removeSystemById(system.id);
      else restoreSystem(existing);
    } catch { ok = false; }
    if (createdCookieFile) { try { fs.rmSync(createdCookieFile, { force: true }); } catch { /* an empty file stays */ } }
    return ok;
  };
  try {
    if (auth === 'cookie' && !cookieFile) {
      const file = defaultCookieFile(system.id);
      fs.mkdirSync(dataPath('cookies'), { recursive: true });
      if (!fs.existsSync(file)) { fs.writeFileSync(file, '', { mode: 0o600 }); createdCookieFile = file; }
      system = upsertSystem({ name: system.name, cookieFile: file }, { allowProtected: true }).system;
      if (!changed.includes('cookieFile')) changed.push('cookieFile');
    }
  } catch (err) {
    const restored = rollback();
    ctx.out(t('cli.cookieFilePrepareFailed', err.message));
    ctx.out(restored ? t('cli.nothingSaved') : rollbackFailed(name));
    return 1;
  }

  if (password) {
    try {
      await ctx.saveSecret(system.id, password, { url: system.url, user: system.user });
      changed.push('password');
    } catch (err) {
      const restored = rollback();
      ctx.out(t('cli.passwordSaveFailed', err.message));
      ctx.out(restored ? t('cli.nothingSaved') : rollbackFailed(name));
      return 1;
    }
  }
  if (r.created || changed.length > 0) {
    ctx.log('system_saved', { system: system.name, created: r.created, changed });
  }
  ctx.out(t(r.created ? 'cli.registered' : 'cli.updated', system.name, Boolean(system.readOnly)));
  if (envLocked) ctx.out(t('cli.envLocked', envShown(env), quoted(system.name), nameNote(system.name)));
  // The auth method changed: what belonged to the old one is not left as if it were still used.
  if (existing && existing.auth !== auth) {
    if ((existing.auth === 'saml' || existing.auth === 'basic') && auth === 'cookie') {
      try { deleteSecret(system.id); ctx.out(t('cli.passwordDeletedAuthChanged')); } catch { ctx.out(t('cli.passwordDeleteFailed')); }
    }
    if (existing.auth === 'cookie' && existing.cookieFile) ctx.out(t('cli.cookieFileKept', existing.cookieFile));
  }
  if (urlChanged && existing.auth === 'cookie' && auth === 'cookie') clearCookieFile(ctx, system);
  if (existing && (existing.customer || '') !== (system.customer || '')) prune();
  if (auth === 'cookie') ctx.out(t('cli.cookieFileLocation', system.cookieFile));
  if (auth === 'cookie') ctx.out(t('cli.cookieHowTo', quoted(system.name), nameNote(system.name)));
  if (password) secretNotice(ctx);
  return 0;
}


/**
 * What a credential command (set-password, cookie, login) shows before it takes anything: the system may have been
 * made by the agent. The writable state is the one the system has once it is confirmed.
 */
function showTarget(ctx, s, cookieSid = '') {
  ctx.out(t('cli.targetSystem', s.name));
  ctx.out(t('cli.targetUrl', s.url));
  ctx.out(t('cli.targetClient', s.client || t('cli.none')));
  // A SID read from the cookies (no SID registered) is shown as such, so the user sees whose session it is.
  if (cookieSid) ctx.out(t('cli.targetSidFromCookies', cookieSid));
  else ctx.out(t('cli.targetSid', s.sid ? String(s.sid).toUpperCase() : t('cli.none')));
  ctx.out(t('cli.targetEnv', envShown(s.env)));
  ctx.out(t('cli.targetAuth', s.auth));
  ctx.out(s.readOnly === false ? t('cli.writable') : t('cli.readOnly'));
}

/** True when s is confirmed, or the user typed yes to the confirmation question (s itself is not changed here). */
async function confirmedByUser(ctx, s) {
  if (isConfirmed(s)) return true;
  return ctx.yes(t('cli.confirmQuestion'));
}

/**
 * Save what a credential command learned besides the credential: confirmed (when the user just confirmed) and, for
 * cookies, the SID a session cookie carries when none is registered (O2). Never throws; a failure is said.
 * @param {{ sid?: string }} [extra]
 */
function saveConfirmation(ctx, s, extra = {}) {
  const input = { name: s.name };
  if (!isConfirmed(s)) input.confirmed = true;
  if (extra.sid) input.sid = extra.sid;
  if (Object.keys(input).length === 1) return;
  try {
    upsertSystem(input, { allowProtected: true });
  } catch (err) {
    ctx.out(t('cli.updateRecordFailed', err.message));
    return;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: Object.keys(input).filter((k) => k !== 'name') });
  if (extra.sid) ctx.out(t('cli.sidSaved', extra.sid));
  if (input.confirmed) ctx.out(t('cli.systemConfirmedAs', s.readOnly === false ? t('cli.writable') : t('cli.readOnly')));
}

/**
 * The confirmation of an unconfirmed cookie system without a registered SID, asked after its cookies were read: the
 * screen again, now with the SID the session cookies carry. False (and `취소했습니다.`) unless the user typed yes.
 */
async function confirmAfterCookies(ctx, s, picked) {
  showTarget(ctx, s, sidFromCookies(s, picked.sessionNames));
  if (await ctx.yes(t('cli.confirmQuestion'))) return true;
  ctx.out(t('cli.cancelled'));
  return false;
}

/** The one SID the stored session cookies carry for this client, when the system has none registered; else ''. */
function sidFromCookies(s, sessionNames) {
  if (s.sid) return '';
  const sids = new Set();
  for (const n of sessionNames || []) {
    const found = sessionIdentity(n);
    if (found && (!s.client || found.client === s.client)) sids.add(found.sid);
  }
  return sids.size === 1 ? [...sids][0] : '';
}

async function systemSetPassword(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  // The user sees where the password will be sent before typing it (the system may have been made by the agent).
  showTarget(ctx, s);
  if (!(await confirmedByUser(ctx, s))) { ctx.out(t('cli.cancelled')); return 1; }
  const pw = await askPasswordTwice(ctx);
  if (pw.mismatch) { ctx.out(t('cli.pwMismatchNotSaved')); return 1; }
  try {
    await ctx.saveSecret(s.id, pw.value, { url: s.url, user: s.user });
  } catch (err) {
    ctx.out(t('cli.passwordSaveFailed', err.message));
    return 1;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['password'] });
  ctx.out(t('cli.passwordSaved', s.name));
  saveConfirmation(ctx, s);
  secretNotice(ctx);
  return 0;
}


/**
 * Store cookies copied from a logged-in browser for a cookie-auth system: from the clipboard, or from a file the
 * user exported. Only the cookies of this system are kept, a login session cookie must be among them, and session
 * cookies that name another system or client are dropped (the copy is refused when no session of this system is
 * left). Values are never printed or logged. Once cookie lines were read from the clipboard it is emptied, also when
 * nothing is stored. deps.clipboard = { read, clear } replaces the real clipboard (tests).
 */
async function systemCookie(ctx, args) {
  if (args.length > 2) throw usage();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (s.auth !== 'cookie') {
    ctx.out(t('cli.notCookieSystem', s.name, s.auth));
    return 1;
  }
  showTarget(ctx, s);
  // Unconfirmed and no SID registered: the question waits until the cookies are read, so the screen can show the SID
  // the session really belongs to. Nothing is stored before the yes.
  const askLater = !isConfirmed(s) && !s.sid;
  if (!askLater && !(await confirmedByUser(ctx, s))) { ctx.out(t('cli.cancelled')); return 1; }
  if (!(await confirmSharedCookieFile(ctx, s))) return 1;
  const file = args[1];
  const clipboard = file ? null : (ctx.deps.clipboard === undefined ? realClipboard() : ctx.deps.clipboard);
  let text;
  if (file) {
    try { text = fs.readFileSync(file, 'utf8'); } catch { ctx.out(t('cli.fileReadFailed', file)); return 1; }
  } else {
    if (!clipboard) {
      ctx.out(t('cli.clipboardUnavailable', quoted(s.name), nameNote(s.name)));
      return 1;
    }
    try { text = await withProgress(ctx.io, t('cli.readingClipboard'), async () => clipboard.read()); }
    catch (err) { ctx.out(err?.message ?? String(err)); return 1; }
  }
  const emptyClipboard = async () => {
    if (!clipboard) return;
    try {
      await withProgress(ctx.io, t('cli.clearingClipboard'), async () => clipboard.clear());
      ctx.out(t('cli.clipboardCleared'));
    } catch {
      ctx.out(t('cli.clipboardClearNote'));
    }
  };
  const picked = selectCookies(text, s);
  if (!picked.ok) {
    const where = file ? t('cli.whereFile') : t('cli.whereClipboard');
    if (picked.reason === 'none') ctx.out(t('cli.cookiesNone', where, t('cli.cookieHow')));
    else if (picked.reason === 'other_site') ctx.out(t('cli.cookiesOtherSite', where, hostOf(s.url), picked.domains.join(', '), t('cli.cookieHow')));
    else if (picked.reason === 'no_session') ctx.out(t('cli.cookiesNoSession'));
    else ctx.out(t('cli.cookiesOtherSystem', `${picked.found.sid}/${picked.found.client}`, `${String(s.sid || '-').toUpperCase()}/${s.client}`));
    ctx.out(t('cli.notSaved'));
    // Cookie lines were read (only "none" had none): they do not stay in the clipboard.
    if (picked.reason !== 'none') await emptyClipboard();
    return 1;
  }
  // The values must never reach a log line.
  for (const c of picked.cookies) if (c.value) ctx.secrets.push(c.value);
  if (askLater && !(await confirmAfterCookies(ctx, s, picked))) { await emptyClipboard(); return 1; }
  try {
    writeCookieFile(s.cookieFile, picked.text);
  } catch (err) {
    ctx.out(t('cli.cookieWriteFailed', s.cookieFile, err?.code ?? t('cli.errorWord')));
    await emptyClipboard();
    return 1;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['cookie'] });
  ctx.out(t('cli.cookiesSaved', picked.cookies.length, picked.sessionNames.join(', ')));
  if (picked.dropped && picked.dropped.length) ctx.out(t('cli.cookiesDropped', picked.dropped.join(', ')));
  ctx.out(t('cli.cookieFileLine', s.cookieFile));
  saveConfirmation(ctx, s, { sid: sidFromCookies(s, picked.sessionNames) });
  await emptyClipboard();
  ctx.out(t('cli.reconnectNote'));
  return 0;
}

/** The lines naming files a browser login could not remove (the session cache holds a session). */
function leftoverLines(ctx, r) {
  for (const p of Array.isArray(r && r.leftovers) ? r.leftovers : []) ctx.out(t('cli.leftoverFile', p));
}

/**
 * Sign in through a browser window vsp opens (second factor included) and store the captured session as the
 * system's cookie file. Cookie systems only: the system keeps connecting as a cookie system afterwards.
 * deps.browserLogin replaces the real run (tests).
 */
async function systemLogin(ctx, args) {
  if (args.length !== 1) throw usage();
  // Profiles of systems that are gone (or whose customer changed) are removed first.
  prune();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (s.auth !== 'cookie') {
    ctx.out(t('cli.notCookieSystemLogin', s.name, s.auth));
    return 1;
  }
  showTarget(ctx, s);
  // Unconfirmed and no SID registered: the question waits until the cookies are read, so the screen can show the SID
  // the session really belongs to. Nothing is stored before the yes.
  const askLater = !isConfirmed(s) && !s.sid;
  if (!askLater && !(await confirmedByUser(ctx, s))) { ctx.out(t('cli.cancelled')); return 1; }
  if (!(await confirmSharedCookieFile(ctx, s))) return 1;
  const vsp = await withProgress(ctx.io, t('cli.checkingVsp'), () => resolveVsp(ctx.vspDeps));
  if (vsp.error) { ctx.out(vsp.error); return 1; }
  ctx.out(t('cli.loginOpen'));
  let usedBefore = false;
  try { usedBefore = hasLoggedIn(s); } catch { /* a fresh login */ }
  if (usedBefore) ctx.out(t('cli.loginReuse'));
  const run = ctx.deps.browserLogin ?? browserLogin;
  const r = await withProgress(ctx.io, t('cli.waitingLogin'), async () => run(s, { vspPath: vsp.path }));
  if (!r.ok) {
    if (r.reason === 'busy') { ctx.out(t('cli.loginBusy')); return 1; }
    if (r.reason === 'host') {
      ctx.out(t('cli.loginHostMismatch'));
      leftoverLines(ctx, r);
      return 1;
    }
    if (r.reason === 'timeout') ctx.out(t('cli.loginTimeout'));
    else if (r.reason === 'start') ctx.out(t('cli.loginStartFailed', r.detail));
    else if (r.reason === 'no_session') ctx.out(t('cli.loginNoSession'));
    else ctx.out(t('cli.loginFailed', r.detail));
    ctx.out(t('cli.notSaved'));
    leftoverLines(ctx, r);
    return 1;
  }
  leftoverLines(ctx, r);
  const picked = selectCookies(r.text, s);
  if (!picked.ok) {
    if (picked.reason === 'other_system') ctx.out(t('cli.loginOtherSystem', `${picked.found.sid}/${picked.found.client}`, `${String(s.sid || '-').toUpperCase()}/${s.client}`));
    else ctx.out(t('cli.loginNoSessionCookie'));
    ctx.out(t('cli.notSaved'));
    return 1;
  }
  // The values must never reach a log line.
  for (const c of picked.cookies) if (c.value) ctx.secrets.push(c.value);
  if (askLater && !(await confirmAfterCookies(ctx, s, picked))) return 1;
  try {
    writeCookieFile(s.cookieFile, picked.text);
  } catch (err) {
    ctx.out(t('cli.cookieWriteFailed', s.cookieFile, err?.code ?? t('cli.errorWord')));
    return 1;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['cookie'], by_login: true });
  ctx.out(t('cli.loggedIn', picked.cookies.length, picked.sessionNames.join(', ')));
  ctx.out(t('cli.cookieFileLine', s.cookieFile));
  saveConfirmation(ctx, s, { sid: sidFromCookies(s, picked.sessionNames) });
  ctx.out(t('cli.reconnectNote'));
  return 0;
}

async function systemSetUrl(ctx, args) {
  if (!args[0] || !args[1]) throw usage();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  const next = args[1].trim().replace(/\/+$/, '');
  if (next === s.url) { ctx.out(t('cli.urlSame')); return 0; }
  const problems = validateSystem({ ...s, url: next });
  if (problems.length > 0) { ctx.out(problems.join('\n')); return 1; }
  ctx.out(t('cli.currentUrl', s.url));
  ctx.out(t('cli.newUrl', next));
  if (!(await ctx.yes(t('cli.warnUrl')))) { ctx.out(t('cli.cancelled')); return 1; }
  // The stored password is bound to the old address: it is entered again in the same run.
  let password = '';
  if (s.auth === 'saml' || s.auth === 'basic') {
    ctx.out(t('cli.retypePasswordUrl'));
    const pw = await askPasswordTwice(ctx);
    if (pw.mismatch) { ctx.out(t('cli.pwMismatchNothing')); return 1; }
    if (!pw.value) { ctx.out(t('cli.pwEmptyNothing')); return 1; }
    password = pw.value;
  }
  upsertSystem({ name: s.name, url: next }, { allowProtected: true });
  const changed = ['url'];
  if (password) {
    try {
      await ctx.saveSecret(s.id, password, { url: next, user: s.user });
      changed.push('password');
    } catch (err) {
      // The record goes back exactly as it was before this command (R8).
      let restored = true;
      try { restoreSystem(s); } catch { restored = false; }
      ctx.out(t('cli.passwordSaveFailed', err.message));
      ctx.out(restored ? t('cli.nothingSaved') : rollbackFailed(s.name));
      return 1;
    }
  }
  ctx.log('system_saved', { system: s.name, created: false, changed });
  ctx.out(t('cli.urlChanged'));
  if (s.auth === 'cookie') clearCookieFile(ctx, s);
  if (password) secretNotice(ctx);
  return 0;
}

// ---------- system edit ----------

// guarded: the identity fields whose change needs a typed yes after old -> new is shown.
// optional: a single - clears the value (it is never stored as -).
const EDIT_FIELDS = [
  { n: 1, key: 'name' },
  { n: 2, key: 'customer', optional: true },
  { n: 3, key: 'env' },
  { n: 4, key: 'url', guarded: true },
  { n: 5, key: 'client', guarded: true },
  { n: 6, key: 'sid', guarded: true, optional: true },
  { n: 7, key: 'language' },
  { n: 8, key: 'user' },
  { n: 9, key: 'password' },
  { n: 10, key: 'sapUser', optional: true },
  { n: 11, key: 'transportTarget', optional: true },
  { n: 12, key: 'softwareComponent', optional: true },
  { n: 13, key: 'readOnly', guarded: true },
];

/** The label of an edit field in the current language. */
const labelOf = (f) => t('cli.field' + f.key[0].toUpperCase() + f.key.slice(1));

// Stored as system add stores them.
const EDIT_NORMALIZE = {
  url: (v) => v.replace(/\/+$/, ''),
  env: normalizeEnv,
  language: (v) => v.toUpperCase(),
  sapUser: (v) => v.toUpperCase(),
  softwareComponent: (v) => v.toUpperCase(),
};

/** A field's value as the edit menu shows it: login id masked, read-only as on/off (writable only when exactly false). */
function fieldShown(s, key) {
  if (key === 'user') return s.user ? maskUser(s.user) : t('cli.noneParen');
  if (key === 'readOnly') return s.readOnly === false ? t('cli.switchOff') : t('cli.switchOn');
  if (key === 'env') return shown(envShown(s.env));
  return shown(s[key]);
}

function printEditMenu(ctx, s) {
  const cookie = s.auth === 'cookie';
  ctx.out(t('cli.targetSystem', s.name));
  for (const f of EDIT_FIELDS) {
    const n = String(f.n).padStart(2);
    if (cookie && f.key === 'user') { ctx.out(t('cli.menuCookieFile', n, s.cookieFile || t('cli.noneParen'))); continue; }
    if (cookie && f.key === 'password') continue;
    let value;
    if (f.key === 'password') {
      let has = false;
      try { has = hasSecret(s.id); } catch { /* shown as none */ }
      value = has ? t('cli.stored') : t('cli.noneParen');
    } else {
      value = fieldShown(s, f.key);
    }
    ctx.out(`${n}. ${labelOf(f)}: ${value}`);
  }
  ctx.out(t('cli.menuAuth', s.auth));
  ctx.out(t('cli.menuAuthHint'));
}

async function editPassword(ctx, s) {
  const pw = await askPasswordTwice(ctx);
  if (pw.mismatch) { ctx.out(t('cli.pwMismatchNotChanged')); return false; }
  if (!pw.value) { ctx.out(t('cli.pwEmptyNotChanged')); return false; }
  try {
    await ctx.saveSecret(s.id, pw.value, { url: s.url, user: s.user });
  } catch (err) {
    ctx.out(t('cli.passwordSaveFailed', err.message));
    return false;
  }
  ctx.log('system_saved', { system: s.name, created: false, changed: ['password'] });
  ctx.out(t('cli.passwordChanged'));
  secretNotice(ctx);
  return true;
}

function editName(ctx, s, next) {
  if (next === s.name) { ctx.out(t('cli.sameValue')); return false; }
  // Password, login failures and the default cookie file are keyed by the id: only the name changes.
  try {
    renameSystem(s.id, next);
  } catch (err) {
    ctx.out(err.message);
    return false;
  }
  ctx.log('system_saved', { system: next, created: false, changed: ['name'] });
  ctx.out(t('cli.nameChanged', s.name, next));
  return true;
}

// What editField returns when a failed step could not be put back: the command ends with code 1.
const ROLLBACK_FAILED = 'rollback_failed';

/** Ask for and save one field of s. Returns true when something was saved, ROLLBACK_FAILED as said above. */
async function editField(ctx, s, f) {
  const passwordAuth = s.auth === 'saml' || s.auth === 'basic';
  if (s.auth === 'cookie' && (f.key === 'user' || f.key === 'password')) {
    ctx.out(t('cli.cookieFileNotEditable', s.cookieFile));
    return false;
  }
  if (f.key === 'password') return editPassword(ctx, s);
  const raw = (await ask(t('cli.promptNewValue'), ctx.io)).trim();
  if (!raw) { ctx.out(t('cli.notChanged')); return false; }
  let next;
  if (f.key === 'readOnly') {
    const mode = raw.toLowerCase();
    if (mode !== 'on' && mode !== 'off') { ctx.out(t('cli.onOrOff')); return false; }
    next = mode === 'on';
  } else if (f.optional && raw === '-') {
    next = '';
  } else if (raw === '-') {
    ctx.out(t('cli.cannotClear'));
    return false;
  } else {
    next = EDIT_NORMALIZE[f.key] ? EDIT_NORMALIZE[f.key](raw) : raw;
  }
  if (f.key === 'name') return editName(ctx, s, next);

  const old = s[f.key];
  if (f.key === 'readOnly' ? old === next : String(old ?? '') === next) { ctx.out(t('cli.sameValue')); return false; }
  const cand = { ...s, [f.key]: next };
  // A writable system whose environment becomes QA or PRD is never writable by this change (R2).
  const envLocked = f.key === 'env' && (next === 'qa' || next === 'prd') && s.readOnly === false;
  if (envLocked) cand.readOnly = true;
  const problems = validateSystem(cand);
  if (problems.length > 0) { ctx.out(problems.join('\n')); return false; }

  if (f.key === 'readOnly' && next === false) {
    ctx.out(t('cli.targetUrl', s.url));
    ctx.out(t('cli.targetEnv', envShown(s.env)));
  }
  if (f.guarded) {
    ctx.out(t('cli.currentValue', fieldShown(s, f.key)));
    ctx.out(t('cli.newValue', fieldShown(cand, f.key)));
    let question = t('cli.changeQuestion', labelOf(f));
    if (f.key === 'url') question = t('cli.warnUrl');
    else if (f.key === 'readOnly' && next === false) question = t('cli.allowWriteQuestion');
    if (!(await ctx.yes(question))) { ctx.out(t('cli.notChanged')); return false; }
  }
  // The stored password is bound to the address and login id: it is entered again in the same step.
  let password = '';
  if ((f.key === 'url' || f.key === 'user') && passwordAuth) {
    ctx.out(t('cli.retypePasswordWillChange'));
    const pw = await askPasswordTwice(ctx);
    if (pw.mismatch) { ctx.out(t('cli.pwMismatchNotChanged')); return false; }
    if (!pw.value) { ctx.out(t('cli.pwEmptyNotChanged')); return false; }
    password = pw.value;
  }

  const input = { name: s.name, [f.key]: next };
  if (cand.readOnly !== s.readOnly) input.readOnly = cand.readOnly;
  let r;
  try {
    r = upsertSystem(input, { allowProtected: true });
  } catch (err) {
    ctx.out(err.message);
    return false;
  }
  const changed = [...r.changed];
  if (password) {
    try {
      await ctx.saveSecret(s.id, password, { url: r.system.url, user: r.system.user });
      changed.push('password');
    } catch (err) {
      // The record goes back exactly as it was before this step (R8).
      let restored = true;
      try { restoreSystem(s); } catch { restored = false; }
      ctx.out(t('cli.passwordSaveFailed', err.message));
      if (restored) { ctx.out(t('cli.notChanged')); return false; }
      ctx.out(rollbackFailed(s.name));
      return ROLLBACK_FAILED;
    }
  }
  ctx.log('system_saved', { system: s.name, created: false, changed });
  ctx.out(t('cli.fieldChanged', labelOf(f), fieldShown(s, f.key), fieldShown(r.system, f.key)));
  if (envLocked) ctx.out(t('cli.envToReadOnly', envShown(next)));
  if (f.key === 'url' && s.auth === 'cookie') clearCookieFile(ctx, s);
  if (f.key === 'customer') prune();
  if (f.key === 'env' && next === 'dev' && r.system.readOnly !== false) ctx.out(t('cli.allowWriteHint'));
  if (password) secretNotice(ctx);
  return true;
}

async function systemEdit(ctx, args) {
  let s;
  if (args[0] !== undefined) {
    s = needSystem(ctx, args[0]);
    if (!s) return 1;
  } else {
    const systems = listSystems();
    if (systems.length === 0) { ctx.out(t('cli.noSystems')); return 1; }
    for (const line of listLines(systems)) ctx.out(line);
    const ref = (await ask(t('cli.promptSystemRef'), ctx.io)).trim();
    if (!ref) { ctx.out(t('cli.cancelled')); return 1; }
    s = findSystem(ref);
    if (!s) { ctx.out(t('cli.systemNotFound', ref)); return 1; }
  }
  // A system registered from the conversation: shown and confirmed here on a typed yes, like the credential commands.
  // A confirmed value that is not a boolean (hand-edited) is repaired the same way: yes sets true, anything else false.
  if (confirmedInvalid(s)) {
    showTarget(ctx, s);
    const yes = await ctx.yes(t('cli.confirmQuestion'));
    try {
      upsertSystem({ name: s.name, confirmed: yes }, { allowProtected: true });
      ctx.log('system_saved', { system: s.name, created: false, changed: ['confirmed'] });
      ctx.out(yes ? t('cli.confirmedNow') : t('cli.confirmedRevert'));
    } catch (err) {
      ctx.out(t('cli.updateRecordFailed', err.message));
    }
  } else if (!isConfirmed(s)) {
    showTarget(ctx, s);
    if (await ctx.yes(t('cli.confirmQuestion'))) saveConfirmation(ctx, s);
    else ctx.out(t('cli.notConfirmedNote'));
  }
  const id = s.id;
  let changedAny = false;
  for (;;) {
    s = listSystems().find((x) => x.id === id);
    if (!s) { ctx.out(t('systems.notFound')); return 1; }
    ctx.out('');
    printEditMenu(ctx, s);
    const answer = (await ask(t('cli.promptEditItem'), ctx.io)).trim();
    if (!answer) break;
    const f = /^\d+$/.test(answer) ? EDIT_FIELDS.find((x) => x.n === Number(answer)) : undefined;
    if (!f) { ctx.out(t('cli.rangeHint')); continue; }
    const done = await editField(ctx, s, f);
    if (done === ROLLBACK_FAILED) return 1;
    if (done) changedAny = true;
  }
  if (changedAny) ctx.out(t('cli.reconnectNote'));
  return 0;
}

async function systemReadonly(ctx, args) {
  const mode = (args[1] ?? '').toLowerCase();
  if (!args[0] || (mode !== 'on' && mode !== 'off')) throw usage();
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  const readOnly = mode === 'on';
  if (!readOnly && (s.env === 'qa' || s.env === 'prd')) {
    ctx.out(t('cli.envSystem', s.name, envShown(s.env)));
    if (!(await ctx.yes(t('cli.reallyAllowWrite')))) { ctx.out(t('cli.cancelled')); return 1; }
  }
  const r = upsertSystem({ name: s.name, readOnly }, { allowProtected: true });
  if (r.changed.length > 0) ctx.log('system_saved', { system: s.name, created: false, changed: r.changed });
  ctx.out(t('cli.readOnlyState', s.name, readOnly ? t('cli.switchOn') : t('cli.switchOff')));
  ctx.out(t('cli.reconnectNote'));
  return 0;
}

async function systemOptions(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  const current = Array.isArray(s.extraArgs) ? s.extraArgs : [];
  const dash = args.indexOf('--');
  if (dash < 0) {
    ctx.out(current.length ? t('cli.optionsShown', current.join(' ')) : t('cli.noOptions'));
    return 0;
  }
  const given = args.slice(dash + 1);
  const rejected = rejectedExtraArgs(given);
  if (rejected.length > 0) { ctx.out(extraArgsMessage(rejected)); ctx.out(t('cli.nothingSaved')); return 1; }
  const extraArgs = canonicalExtraArgs(given); // stored as vsp spells them
  ctx.out(t('cli.currentOptions', current.length ? current.join(' ') : t('cli.noneParen')));
  ctx.out(t('cli.newValue', extraArgs.length ? extraArgs.join(' ') : t('cli.noneParen')));
  if (!(await ctx.yes(t('cli.changeOptionsQuestion')))) { ctx.out(t('cli.cancelled')); return 1; }
  const r = upsertSystem({ name: s.name, extraArgs }, { allowProtected: true });
  if (r.changed.length > 0) ctx.log('system_saved', { system: s.name, created: false, changed: r.changed });
  ctx.out(extraArgs.length ? t('cli.optionsSaved', extraArgs.join(' ')) : t('cli.optionsCleared'));
  ctx.out(t('cli.reconnectNote'));
  return 0;
}

async function systemUnblock(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (!(await ctx.yes(t('cli.passwordCheckedQuestion')))) { ctx.out(t('cli.cancelled')); return 1; }
  clearAuthFailures(s.id);
  ctx.log('system_saved', { system: s.name, created: false, changed: ['authBlock'] });
  ctx.out(t('cli.unblockedLogin', s.name));
  return 0;
}

async function systemRemove(ctx, args) {
  const s = needSystem(ctx, args[0]);
  if (!s) return 1;
  if (!(await ctx.yes(t('cli.removeQuestion', s.name)))) {
    ctx.out(t('cli.cancelled'));
    return 1;
  }
  removeSystem(s.name);
  deleteSecret(s.id);
  clearAuthFailures(s.id);
  // The browser profile of a browser login holds a signed-in identity: it goes with the last system that used it.
  prune();
  ctx.log('system_removed', { system: s.name });
  ctx.out(t('cli.removed', s.name));
  return 0;
}

function systemExport(ctx, args) {
  if (!args[0]) throw usage();
  fs.writeFileSync(args[0], JSON.stringify(exportSystems(), null, 2) + '\n', 'utf8');
  ctx.out(t('cli.exported', args[0]));
  ctx.out(t('cli.exportNote'));
  return 0;
}

function readJsonFile(ctx, file, label) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    ctx.out(t('cli.fileUnreadable', label, file, e.code ?? e.message));
    return undefined;
  }
  try {
    return { text, data: JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text) };
  } catch {
    ctx.out(t('cli.fileNotJson', label, file));
    return undefined;
  }
}

/** A field value as shown in an old -> new line. */
function shown(v) {
  if (Array.isArray(v)) return v.length ? v.join(' ') : t('cli.noneParen');
  if (v === undefined || v === null || v === '') return t('cli.noneParen');
  return String(v);
}

async function systemImport(ctx, args) {
  if (!args[0]) throw usage();
  const f = readJsonFile(ctx, args[0], t('cli.labelImport'));
  if (!f) return 1;
  // Validates every item first; an existing system whose protected fields change needs a yes, field by field.
  const plan = previewImport(f.data);
  const skip = [];
  const rebound = [];
  for (const it of plan) {
    if (it.created || it.changes.length === 0) continue;
    ctx.out(t('cli.importChanges', it.name));
    for (const c of it.changes) ctx.out(`  ${c.field}: ${shown(c.from)} -> ${shown(c.to)}`);
    if (await ctx.yes(t('cli.importChangeQuestion', it.name))) {
      if (it.changes.some((c) => c.field === 'url' || c.field === 'user')) rebound.push(it.name);
    } else {
      ctx.out(t('cli.importSkipped', it.name));
      skip.push(it.name);
    }
  }
  const { added, updated, badNames } = importSystems(f.data, { skip });
  for (const name of badNames) ctx.out(t('cli.badNameSkipped', name));
  for (const name of added) ctx.log('system_saved', { system: name, created: true, changed: [], via: 'import' });
  for (const name of updated) ctx.log('system_saved', { system: name, created: false, changed: [], via: 'import' });
  ctx.out(t('cli.importAdded', added.length ? added.join(', ') : t('cli.none')));
  if (added.length) ctx.out(t('cli.importedNewNote'));
  ctx.out(t('cli.importUpdated', updated.length ? updated.join(', ') : t('cli.none')));
  ctx.out(t('cli.importPasswordNote'));
  for (const name of rebound) ctx.out(t('cli.importRebound', name, quoted(name), nameNote(name)));
  if (updated.length) prune();
  return 0;
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** Turn the servers of an existing .mcp.json into system candidates. Passwords and cookie strings are never read. */
export function importFromMcpJson(mcp) {
  const servers = mcp && typeof mcp === 'object' && mcp.mcpServers && typeof mcp.mcpServers === 'object' ? mcp.mcpServers : {};
  const out = [];
  for (const [key, srv] of Object.entries(servers)) {
    const env = srv && typeof srv === 'object' ? srv.env : null;
    if (!env || typeof env !== 'object' || !str(env.SAP_URL)) continue;
    const url = str(env.SAP_URL);
    const host = url.replace(/^[a-z]+:\/\//i, '').replace(/^[^/?#]*@/, '').split(/[./:?#]/)[0];
    const cand = { name: `${key} (${host})`, url };
    if (str(env.SAP_CLIENT)) cand.client = str(env.SAP_CLIENT);
    if (str(env.SAP_COOKIE_FILE)) {
      cand.auth = 'cookie';
      cand.cookieFile = str(env.SAP_COOKIE_FILE);
    } else if (str(env.SAP_SAML_USER)) {
      cand.auth = 'saml';
      cand.user = str(env.SAP_SAML_USER);
    } else if (str(env.SAP_USER)) {
      cand.auth = 'basic';
      cand.user = str(env.SAP_USER);
    }
    out.push(cand);
  }
  return out;
}

async function systemImportMcp(ctx, args) {
  if (!args[0]) throw usage();
  const f = readJsonFile(ctx, args[0], '.mcp.json');
  if (!f) return 1;
  const candidates = importFromMcpJson(f.data);
  if (candidates.length === 0) { ctx.out(t('cli.mcpNothing')); return 0; }
  let failed = 0;
  let registered = 0;
  let createdNew = 0;
  for (const c of candidates) {
    if (!/^https:\/\//i.test(c.url)) {
      ctx.out(t('cli.mcpSkipNotHttps', c.name));
      continue;
    }
    if (/^https:\/\/[^/?#]*@/i.test(c.url)) {
      ctx.out(t('cli.mcpSkipCredentials', c.name));
      continue;
    }
    if (!c.auth) {
      ctx.out(t('cli.mcpSkipNoAuth', c.name));
      continue;
    }
    // A new candidate whose name has a character new names may not have is skipped; the others go on.
    if (!findSystem(c.name) && nameCharProblems(c.name).length) {
      ctx.out(t('cli.badNameSkipped', c.name));
      continue;
    }
    const parts = [t('cli.mcpPartUrl', c.url), t('cli.mcpPartClient', c.client ?? t('cli.none')), t('cli.mcpPartAuth', c.auth ?? t('cli.undecided'))];
    if (c.user) parts.push(t('cli.mcpPartUser', maskUser(c.user)));
    if (c.cookieFile) parts.push(t('cli.mcpPartCookie', c.cookieFile));
    ctx.out(`- ${c.name}${findSystem(c.name) ? t('cli.mcpExists') : ''}`);
    ctx.out(`    ${parts.join(', ')}`);
    if (c.cookieFile && !fs.existsSync(c.cookieFile)) ctx.out(t('cli.mcpCookieMissing'));
    const answer = (await ask(t('cli.askRegister'), ctx.io)).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') { ctx.out(t('cli.skippedItem')); continue; }
    try {
      // A NEW system from the file is unconfirmed: the user confirms it when registering its password or cookies.
      const isNew = !findSystem(c.name);
      const r = upsertSystem({ ...c, readOnly: true, ...(isNew ? { confirmed: false } : {}) }, { allowProtected: true });
      registered++;
      if (r.created) createdNew++;
      ctx.log('system_saved', { system: r.system.name, created: r.created, changed: r.changed, via: 'import-mcp' });
      ctx.out(t(r.created ? 'cli.mcpRegistered' : 'cli.mcpUpdated', r.system.name, envShown(r.system.env)));
      if (!r.created && r.changed.includes('readOnly')) ctx.out(t('cli.mcpMadeReadOnly', r.system.name));
      if (r.system.auth !== 'cookie') ctx.out(t('cli.mcpSetPassword', quoted(r.system.name), nameNote(r.system.name)));
    } catch (e) {
      failed++;
      ctx.out(t('cli.mcpRegisterFailed', c.name, e.message));
    }
  }
  if (registered > 0) ctx.out(t('cli.mcpReadOnlyNote'));
  if (createdNew > 0) ctx.out(t('cli.importedNewNote'));
  return failed > 0 ? 1 : 0;
}

async function systemCommand(ctx, args) {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'list': return systemList(ctx);
    case 'add': return systemAdd(ctx);
    case 'set-password': return systemSetPassword(ctx, rest);
    case 'cookie': return systemCookie(ctx, rest);
    case 'login': return systemLogin(ctx, rest);
    case 'set-url': return systemSetUrl(ctx, rest);
    case 'edit': return systemEdit(ctx, rest);
    case 'readonly': return systemReadonly(ctx, rest);
    case 'options': return systemOptions(ctx, rest);
    case 'unblock': return systemUnblock(ctx, rest);
    case 'remove': return systemRemove(ctx, rest);
    case 'export': return systemExport(ctx, rest);
    case 'import': return systemImport(ctx, rest);
    case 'import-mcp': return systemImportMcp(ctx, rest);
    default: throw usage();
  }
}

// ---------- permissions ----------

function backupName(file) {
  let candidate = `${file}.bak`;
  for (let n = 2; fs.existsSync(candidate); n++) candidate = `${file}.bak${n}`;
  return candidate;
}

function permissionsCommand(ctx, args) {
  if (args[0] !== 'migrate') throw usage();
  const apply = args.includes('--apply');
  const file = args.slice(1).find((a) => a !== '--apply');
  if (!file) throw usage();
  const f = readJsonFile(ctx, file, t('cli.labelSettings'));
  if (!f) return 1;
  const { settings, added } = migratePermissions(f.data);
  if (added.length === 0) { ctx.out(t('cli.permsNothing')); return 0; }
  ctx.out(t('cli.permsToAdd'));
  for (const a of added) ctx.out(`  ${a}`);
  if (!apply) {
    ctx.out(t('cli.permsPreview'));
    return 0;
  }
  const F = ctx.deps.fs ?? fs;
  const backup = backupName(file);
  F.copyFileSync(file, backup);
  const hasBom = f.text.charCodeAt(0) === 0xFEFF;
  const raw = hasBom ? f.text.slice(1) : f.text;
  let text = JSON.stringify(settings, null, detectIndent(raw)) + (raw.endsWith('\n') ? '\n' : '');
  if (raw.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
  if (hasBom) text = '﻿' + text;
  // Write next to the target, then rename over it, so a failure never leaves a truncated settings file.
  const tmpFile = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    F.writeFileSync(tmpFile, text, 'utf8');
    F.renameSync(tmpFile, file);
  } catch (e) {
    try { F.rmSync(tmpFile, { force: true }); } catch { /* ignore */ }
    throw e;
  }
  ctx.out(t('cli.permsApplied', backup));
  return 0;
}

// ---------- tools ----------

function unblockedList() {
  const v = getSetting('unblockedTools');
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

function canonicalTool(name) {
  const n = String(name ?? '').toLowerCase();
  return BLOCKED_TOOLS.find((b) => b.toLowerCase() === n) ?? null;
}

async function toolsCommand(ctx, args) {
  const [sub, name] = args;
  if (sub === 'list') {
    const open = unblockedList().map((x) => x.toLowerCase());
    for (const b of BLOCKED_TOOLS) ctx.out(`${b}  ${open.includes(b.toLowerCase()) ? t('cli.toolOpen') : t('cli.toolBlocked')}`);
    return 0;
  }
  if (sub === 'show-before-connect') {
    // Only changes what is listed before a connect; it lifts no protection, so no terminal is needed.
    const mode = String(name ?? '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') throw usage();
    setSetting('showToolsBeforeConnect', mode === 'on');
    ctx.out(mode === 'on' ? t('cli.showBeforeOn') : t('cli.showBeforeOff'));
    return 0;
  }
  if (sub !== 'unblock' && sub !== 'block') throw usage();
  if (!name) throw usage();
  const tool = canonicalTool(name);
  if (!tool) { ctx.out(t('cli.notBlockable', name)); return 1; }
  const list = unblockedList();
  const isOpen = list.some((x) => x.toLowerCase() === tool.toLowerCase());
  if (sub === 'unblock') {
    if (isOpen) { ctx.out(t('cli.alreadyOpen', tool)); return 0; }
    if (!(await ctx.yes(tool === 'CreatePackage' ? t('cli.warnUnblockPackage') : t('cli.warnUnblockTool')))) { ctx.out(t('cli.cancelled')); return 1; }
    setSetting('unblockedTools', [...list, tool]);
    ctx.log('tool_block_changed', { tool, blocked: false });
    ctx.out(t('cli.toolUnblocked', tool));
    return 0;
  }
  if (!isOpen) { ctx.out(t('cli.alreadyBlocked', tool)); return 0; }
  setSetting('unblockedTools', list.filter((x) => x.toLowerCase() !== tool.toLowerCase()));
  ctx.log('tool_block_changed', { tool, blocked: true });
  ctx.out(t('cli.toolBlockedNow', tool));
  return 0;
}

// ---------- vsp ----------

async function vspCommand(ctx, args) {
  const sub = args[0];
  const d = ctx.vspDeps;
  if (sub === 'status') {
    const r = await withProgress(ctx.io, t('cli.checkingVsp'), () => resolveVsp(d));
    if (r.error) {
      ctx.out(r.error);
    } else {
      ctx.out(t('cli.vspLocation', r.path));
      ctx.out(t('cli.vspVersion', r.version));
      ctx.out(t('cli.vspKind', r.managed ? t('cli.vspKindManaged') : t('cli.vspKindCustom')));
      if (r.managed) {
        const u = await withProgress(ctx.io, t('cli.checkingLatest'), () => checkUpdate(d));
        ctx.out(u ? t('cli.latestLine', u.latest, Boolean(u.updateAvailable)) : t('cli.latestUnknown'));
      }
    }
    const kept = keptVspVersion();
    ctx.out(kept ? t('cli.keptVersion', kept === 'unknown' ? t('cli.versionUnknown') : 'v' + kept) : t('cli.keptNone'));
    return 0;
  }
  if (sub !== 'install' && sub !== 'update' && sub !== 'rollback') throw usage();
  if (sub !== 'rollback' && !(await ctx.yes(t('cli.warnVspDownload')))) { ctx.out(t('cli.vspDownloadCancelled')); return 1; }
  const type = `vsp_${sub}`;
  const label = sub === 'rollback' ? t('cli.rollingBack') : t('cli.downloading');
  let from = null;
  try { from = (await withProgress(ctx.io, t('cli.checkingVsp'), () => resolveVsp(d))).version ?? null; } catch { /* unknown */ }
  try {
    if (sub === 'install') {
      const r = await withProgress(ctx.io, label, () => installVsp(d));
      ctx.log(type, { from, to: r.version, ok: true });
      ctx.out(t('cli.vspInstalled', r.version));
    } else if (sub === 'update') {
      const r = await withProgress(ctx.io, label, () => updateVsp(d));
      ctx.log(type, { from: r.from, to: r.to, ok: true });
      ctx.out(t('cli.vspUpdated', r.from ? 'v' + r.from : '?', r.to));
    } else {
      const r = await withProgress(ctx.io, label, () => rollbackVsp(d));
      ctx.log(type, { from: r.from, to: r.to, ok: true });
      ctx.out(t('cli.vspRolledBack', r.from ? 'v' + r.from : '?', r.to ? 'v' + r.to : '?'));
    }
    return 0;
  } catch (e) {
    ctx.log(type, { from, to: null, ok: false, reason: String(e.message).slice(0, 300) });
    ctx.out(e.message);
    return 1;
  }
}

// ---------- log and doctor ----------

function logCommand(ctx, args) {
  if (args[0] === 'verbose') {
    const mode = (args[1] ?? '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') throw usage();
    setSetting('verboseLog', mode === 'on');
    ctx.out(t(mode === 'on' ? 'cli.verboseOn' : 'cli.verboseOff'));
    if (mode === 'on') ctx.out(t('cli.verboseWarning'));
    return 0;
  }
  const filter = { limit: 50 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--today') {
      const d = new Date();
      filter.since = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    } else if (a === '--all') {
      filter.limit = 0;
    } else if (a === '--errors') {
      filter.errorsOnly = true;
    } else if (a === '--writes') {
      filter.writesOnly = true;
    } else if (a === '--system') {
      if (!args[i + 1]) throw usage();
      filter.system = args[++i];
    } else if (a === '--limit') {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n < 1) throw usage();
      filter.limit = n;
    } else {
      throw usage();
    }
  }
  if (filter.system) filter.system = findSystem(filter.system)?.name ?? filter.system;
  const events = readEvents(filter);
  if (events.length === 0) { ctx.out(t('cli.noEvents')); return 0; }
  for (const e of events) ctx.out(formatEvent(e));
  return 0;
}

async function doctorCommand(ctx) {
  const ps = ctx.io.pathSetup;
  const fromIo = ps ? { processPath: ps.processPath ?? '', platform: ps.platform, readUserPath: ps.readUserPath, env: ps.env } : {};
  const r = await withProgress(ctx.io, t('cli.checking'), () => doctorReport({ vspDeps: ctx.vspDeps, ...fromIo, ...(ctx.deps.doctor ?? {}) }));
  for (const line of r.lines) ctx.out(line);
  return r.ok ? 0 : 1;
}

// ---------- setup path ----------


/** The user's PATH access from io.pathSetup (the real one only from the direct-run entry), or null. */
function pathAccess(ctx) {
  const ps = ctx.io.pathSetup;
  return ps && typeof ps === 'object' ? ps : null;
}

/**
 * Put the shim folder on the user Path (Windows) or print the line to add (elsewhere).
 * @returns {boolean} true when it is registered, or the line was given
 */
async function registerPath(ctx, remove = false) {
  try {
    return await registerPathSteps(ctx, remove);
  } finally {
    // Keys pressed while the registry step ran must not answer the next question.
    if (ctx.io.input) markBusy(ctx.io);
  }
}

async function registerPathSteps(ctx, remove) {
  const ps = pathAccess(ctx);
  const dir = shimDir();
  if (!ps) { ctx.out(t('cli.pathCannotCheck')); return false; }
  if (ps.platform !== 'win32') {
    // No shell profile is edited: the user adds (or removes) the line.
    if (remove) ctx.out(t('cli.pathRemoveLine', dir));
    else {
      ctx.out(t('cli.pathShellNote'));
      ctx.out(`export PATH="${dir}:$PATH"`);
      ctx.out(t('cli.pathShellAfter'));
    }
    return true;
  }
  if (typeof ps.readUserPath !== 'function' || typeof ps.writeUserPath !== 'function') {
    ctx.out(t('cli.pathCannotChange'));
    return false;
  }
  if (!remove && !fs.existsSync(path.join(dir, 'rapia.cmd'))) {
    ctx.out(t('cli.shimMissing', dir));
    return false;
  }
  const env = ps.env ?? process.env;
  // Read and write in one progress step: each starts PowerShell. The raw (unexpanded) value and its registry kind;
  // anything else means "could not read" and nothing is written.
  const step = await withProgress(ctx.io, remove ? t('cli.removingFromPath') : t('cli.addingToPath'), async () => {
    let current;
    try { current = await ps.readUserPath(); } catch { current = null; }
    if (!current || typeof current.value !== 'string' || !['String', 'ExpandString'].includes(current.kind)) {
      return { error: t('cli.pathReadFailedNothing') };
    }
    const next = remove ? withDirRemoved(current.value, dir, 'win32', env) : withDirAdded(current.value, dir, 'win32', env);
    if (next.changed) {
      try {
        await ps.writeUserPath(next.value, current.kind);
      } catch (e) {
        return { error: t('cli.pathWriteFailed', e?.message ?? e) };
      }
    }
    return { changed: next.changed };
  });
  if (step.error) { ctx.out(step.error); return false; }
  let announced = !step.changed;
  if (step.changed) {
    // The settings-change broadcast: waited for, because running programs (the shell that starts editors) only
    // hand the new Path on after it arrived. Its failure does not undo the registration.
    if (typeof ps.broadcast === 'function') {
      try {
        await withProgress(ctx.io, t('cli.announcing'), async () => ps.broadcast());
        announced = true;
      } catch { /* told below */ }
    }
    ctx.log('path_changed', { added: !remove, removed: remove, broadcast: announced });
  }
  if (remove) {
    ctx.out(step.changed ? t('cli.pathRemoved') : t('cli.pathNotThere'));
  } else {
    ctx.out(t('cli.pathAdded'));
    ctx.out(t('cli.pathNowHint', dir));
    ctx.out(t('cli.pathReopenHint'));
  }
  if (!announced) ctx.out(t('cli.pathNotAnnounced'));
  return true;
}

async function setupCommand(ctx, args) {
  const [sub, ...rest] = args;
  if (sub === 'language') {
    if (rest.length > 1) throw usage();
    if (rest.length === 0) {
      ctx.out(langSet() ? t('i18n.languageLine', lang()) : t('i18n.languageUnset'));
      return 0;
    }
    const l = setLang(rest[0]);
    ctx.log('settings_changed', { key: 'uiLanguage', value: l });
    ctx.out(tl(l, 'i18n.languageSaved', l));
    return 0;
  }
  if (sub !== 'path' || rest.some((a) => a !== '--remove')) throw usage();
  const remove = rest.includes('--remove');
  ctx.out(t('cli.shimFolder', shimDir()));
  const question = remove ? t('cli.askRemovePath') : t('cli.askRegisterPath');
  if (!(await ctx.yes(question))) { ctx.out(t('cli.cancelled')); return 1; }
  if (!(await registerPath(ctx, remove))) return 1;
  try { setSetting('pathOffer', remove ? 'declined' : 'done'); } catch { /* asked again next time */ }
  return 0;
}

/** Once, before a terminal-only command on a real terminal: offer to put the shim folder on PATH. */
async function offerPath(ctx) {
  const ps = pathAccess(ctx);
  if (!ps) return;
  let state;
  try { state = getSetting('pathOffer'); } catch { return; }
  if (state === 'declined' || state === 'done') return;
  if (pathHasDir(ps.processPath ?? '', shimDir(), ps.platform)) return;
  // Registered earlier (this terminal only started before): record done and do not ask.
  if (await withProgress(ctx.io, t('cli.checkingPath'), () => registryHasShimDir(ps.readUserPath, ps.platform, ps.env ?? process.env))) {
    try { setSetting('pathOffer', 'done'); } catch { /* asked again next time */ }
    return;
  }
  const answer = (await ask(t('cli.pathOffer') + ' ', ctx.io)).trim().toLowerCase();
  try {
    if (answer === 'yes') {
      if (await registerPath(ctx)) setSetting('pathOffer', 'done');
    } else if (answer === 'no') {
      setSetting('pathOffer', 'declined');
    }
  } catch { /* the command still runs */ }
}

// ---------- entry ----------

/**
 * Run one command. Never throws and never exits the process; returns the exit code.
 * io: { input, output, env?, isTTY?, pathSetup?, timers?, now?, discardPending? } where pathSetup = { platform,
 * processPath, env, readUserPath, writeUserPath, broadcast } is the user's PATH access (the real one only from
 * the direct-run entry; without it nothing touches the PATH). timers drive the progress indicator, now and
 * discardPending the discarding of keys typed while the command was busy (src/progress.mjs, src/prompt.mjs).
 */
export async function runCli(argv, io, deps = {}) {
  const ctx = makeCtx(io, deps);
  // The shim follows this plugin copy; a failure never stops the command.
  try {
    const shim = ensureShim();
    if (shim.error) ctx.log('shim_error', { reason: shim.error.slice(0, 300) });
  } catch { /* ignore */ }
  const terminalOnly = needsTerminal(argv);
  if (terminalOnly && io.isTTY !== true) {
    try { ctx.out(t('cli.ttyOnly')); } catch { /* output gone */ }
    return 1;
  }
  try {
    if (terminalOnly && argv[0] !== 'setup') await offerPath(ctx);
    const [cmd, ...rest] = argv;
    switch (cmd) {
      case 'setup': return await setupCommand(ctx, rest);
      case 'system': return await systemCommand(ctx, rest);
      case 'permissions': return await permissionsCommand(ctx, rest);
      case 'tools': return await toolsCommand(ctx, rest);
      case 'vsp': return await vspCommand(ctx, rest);
      case 'log': return await logCommand(ctx, rest);
      case 'doctor': return await doctorCommand(ctx);
      default: throw usage();
    }
  } catch (e) {
    try {
      if (e instanceof Usage) {
        ctx.out(usageText());
        return 2;
      }
      if (isAbort(e)) {
        ctx.out(t('cli.cancelled'));
        return 130;
      }
      ctx.out(t('cli.errorLine', e?.message ?? e));
      return 1;
    } catch {
      return 1;
    }
  }
}

if (isMainModule(import.meta.url)) {
  process.exitCode = await runCli(process.argv.slice(2), {
    input: process.stdin, output: process.stdout, env: process.env, isTTY: process.stdin.isTTY === true,
    pathSetup: realPathSetup(),
  });
}
