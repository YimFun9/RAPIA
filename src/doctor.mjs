import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { dataPath } from './paths.mjs';
import { getSetting } from './store.mjs';
import { listSystems } from './systems.mjs';
import { hasSecret, secretSelfTestAsync, secretBackend } from './secrets.mjs';
import { isAuthBlocked } from './authguard.mjs';
import { resolveVsp, checkUpdate, keptVspVersion } from './vsp-manager.mjs';
import { t, lang, langSet } from './i18n/index.mjs';
import { shimDir, pathHasDir, pathValueOf, terminalCommandPath, registryHasShimDir, pasteCommand } from './shim.mjs';

/**
 * Working folder for the shell commands: the Windows system folder (cmd looks in the current folder first, and
 * nobody but an administrator writes there) or the file-system root elsewhere.
 */
export function neutralCwd() {
  return process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : '/';
}

function shellOut(command, timeout) {
  // Fixed command strings only. On Windows these are .cmd shims, so they need the shell. Not blocking, so the
  // terminal can show progress meanwhile.
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, { shell: true, windowsHide: true, timeout, cwd: neutralCwd(), stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; });
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      if (code !== 0) { resolve(null); return; }
      const m = /\d+\.\d+\.\d+\S*/.exec(out);
      resolve(m ? m[0] : null);
    });
  });
}

function defaultRunOpenwiki() {
  return shellOut('openwiki --version', 10_000);
}

function defaultLatestOpenwiki() {
  return shellOut('npm view openwiki version', 15_000);
}

const errText = (e) => String(e?.message ?? e);

export async function doctorReport(deps = {}) {
  const lines = [];
  let ok = true;
  const add = (tag, text) => lines.push(`[${tag}] ${text}`);
  const check = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      add(t('doctor.tagWarn'), t('doctor.checkFailed', label, errText(e)));
    }
  };

  await check('Node', () => {
    const version = deps.nodeVersion ?? process.versions.node;
    const major = parseInt(String(version).split('.')[0], 10);
    if (major >= 20) add('OK', `Node v${version}`);
    else { ok = false; add(t('doctor.tagFail'), t('doctor.nodeTooOld', version)); }
  });

  await check(t('doctor.labelLanguage'), () => {
    if (langSet()) add('OK', t('i18n.languageLine', lang()));
  });

  await check('vsp', async () => {
    const r = await (deps.resolveVsp ?? resolveVsp)(deps.vspDeps);
    if (r.error) {
      add(t('doctor.tagWarn'), t('doctor.vspError', r.error));
      return;
    }
    add('OK', t('doctor.vspLine', r.version, r.managed ? t('doctor.vspManaged') : t('doctor.vspCustom'), r.path));
    if (r.managed) {
      const u = await (deps.checkUpdate ?? checkUpdate)(deps.vspDeps);
      if (u?.updateAvailable) add(t('doctor.tagWarn'), t('doctor.vspUpdate', u.latest, u.current));
      else if (u) add('OK', t('doctor.vspLatest', u.latest));
    }
    const kept = keptVspVersion();
    if (kept) add('OK', t('doctor.vspKept', kept === 'unknown' ? t('doctor.versionUnknown') : 'v' + kept));
  });

  let systems = [];
  await check(t('doctor.labelSystems'), () => {
    systems = listSystems();
    add('OK', t('doctor.systemsCount', systems.length));
  });

  await check(t('doctor.labelPasswords'), () => {
    // Existence only: no system's password is decrypted here.
    const missing = [];
    const unreadable = [];
    for (const s of systems) {
      if (s.auth !== 'saml' && s.auth !== 'basic') continue;
      try {
        if (!hasSecret(s.id)) missing.push(s.name);
      } catch {
        unreadable.push(s.name);
      }
    }
    if (missing.length) add(t('doctor.tagWarn'), t('doctor.passwordsMissing', missing.join(', ')));
    if (unreadable.length) add(t('doctor.tagWarn'), t('doctor.passwordsUnreadable', unreadable.join(', ')));
  });

  await check(t('doctor.labelCookies'), () => {
    const missing = systems.filter((s) => s.auth === 'cookie' && !fs.existsSync(s.cookieFile)).map((s) => s.name);
    if (missing.length) add(t('doctor.tagWarn'), t('doctor.cookiesMissing', missing.join(', ')));
  });

  await check(t('doctor.labelLock'), () => {
    const blocked = systems.filter((s) => isAuthBlocked(s.id)).map((s) => s.name);
    if (blocked.length) add(t('doctor.tagWarn'), t('doctor.lockBlocked', blocked.join(', ')));
  });

  await check(t('doctor.labelStore'), async () => {
    const backend = secretBackend() === 'dpapi' ? t('doctor.backendDpapi') : t('doctor.backendFile');
    // A round trip that stores no system's password and touches no login-failure state.
    let good = false;
    let why = '';
    try {
      good = (await secretSelfTestAsync()) === true;
    } catch (e) {
      why = errText(e);
    }
    if (good) add('OK', t('doctor.storeOk', backend));
    else { ok = false; add(t('doctor.tagFail'), t('doctor.storeFail', backend, why)); }
  });

  await check(t('doctor.labelLog'), () => {
    let count = 0;
    try { count = fs.readdirSync(dataPath('logs')).filter((f) => /^\d{4}-\d{2}-\d{2}\.log$/.test(f)).length; } catch { /* no folder yet */ }
    let verbose = false;
    try { verbose = Boolean(getSetting('verboseLog')); } catch { /* default off */ }
    add('OK', t('doctor.logFolder', dataPath('logs'), count, verbose ? t('doctor.verboseOn') : t('doctor.verboseOff')));
  });

  await check(t('doctor.labelUnblocked'), () => {
    const list = getSetting('unblockedTools');
    if (Array.isArray(list) && list.length) add(t('doctor.tagWarn'), t('doctor.unblocked', list.join(', ')));
  });

  await check(t('doctor.labelPath'), async () => {
    // A hint, never a failure: the full path always works. Without the folder on this process's PATH the user Path
    // in the registry (deps.readUserPath, given only by the terminal command) tells whether a restart is all it takes.
    const platform = deps.platform ?? process.platform;
    const current = deps.processPath ?? pathValueOf(process.env);
    if (pathHasDir(current, shimDir(), platform)) add('OK', t('doctor.pathOk', shimDir()));
    else if (await registryHasShimDir(deps.readUserPath, platform, deps.env ?? process.env)) add('OK', t('doctor.pathOkRestart'));
    else add(t('doctor.tagWarn'), t('doctor.pathNo', pasteCommand(terminalCommandPath(platform), 'setup path', platform)));
  });

  await check('openwiki', async () => {
    let current = null;
    try { current = await (deps.runOpenwiki ?? defaultRunOpenwiki)(); } catch { current = null; }
    if (!current) {
      add('OK', t('doctor.openwikiNone'));
      return;
    }
    add('OK', `openwiki ${current}`);
    let latest = null;
    try { latest = await (deps.latestOpenwiki ?? defaultLatestOpenwiki)(); } catch { latest = null; }
    if (latest && latest !== current) {
      add(t('doctor.tagWarn'), t('doctor.openwikiNew', latest, current));
    }
  });

  return { lines, ok };
}
