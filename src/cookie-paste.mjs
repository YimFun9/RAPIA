// Cookies copied from a logged-in browser (Netscape cookie file text) for a cookie-auth system.
// Values are never printed or logged by this module; callers show names and counts only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runPowerShellAsync } from './secrets.mjs';
import { t } from './i18n/index.mjs';

const HTTP_ONLY_PREFIX = '#HttpOnly_';
// Names that mean the browser is logged in (the same names vsp treats as proof of a session).
const SESSION_PREFIXES = ['SAP_SESSIONID', 'MYSAPSSO2', 'JSESSIONID'];
const SESSION_ID_RE = /^SAP_SESSIONID_([A-Za-z0-9]{3})_(\d{3})$/;

/**
 * Parse Netscape cookie file text: seven tab-separated fields per line. Comment lines are skipped, except the
 * #HttpOnly_ form, which is a cookie. Lines that do not have seven fields are ignored.
 * @returns {{ domain: string, name: string, value: string, line: string }[]}
 */
export function parseCookieText(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line) continue;
    const httpOnly = line.startsWith(HTTP_ONLY_PREFIX);
    if (line.startsWith('#') && !httpOnly) continue;
    const fields = line.split('\t');
    if (fields.length !== 7) continue;
    const domain = (httpOnly ? fields[0].slice(HTTP_ONLY_PREFIX.length) : fields[0]).trim().toLowerCase();
    const name = fields[5];
    if (!domain || !name) continue;
    out.push({ domain, name, value: fields[6], line });
  }
  return out;
}

/** Host name of a system address, lower case; '' when the address cannot be read. */
export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

/** True when a cookie domain applies to the host: the host itself, or a parent domain of it. */
export function domainMatches(domain, host) {
  const d = String(domain).replace(/^\./, '');
  return Boolean(d) && Boolean(host) && (host === d || host.endsWith(`.${d}`));
}

export function isSessionCookie(name) {
  return SESSION_PREFIXES.some((p) => String(name).toUpperCase().startsWith(p));
}

/** The { sid, client } a SAP_SESSIONID_<SID>_<client> name carries, or null. */
export function sessionIdentity(name) {
  const m = SESSION_ID_RE.exec(String(name));
  return m ? { sid: m[1].toUpperCase(), client: m[2] } : null;
}

/**
 * Decide what to store for a system from copied cookie text.
 * @returns {{ ok: true, cookies: object[], sessionNames: string[], text: string } | { ok: false, reason: string, domains?: string[], found?: object }}
 *   reason: 'none' (no cookie lines), 'other_site' (none for this host), 'no_session', 'other_system'
 */
export function selectCookies(text, system) {
  const all = parseCookieText(text);
  if (all.length === 0) return { ok: false, reason: 'none' };
  const host = hostOf(system.url);
  const mine = all.filter((c) => domainMatches(c.domain, host));
  if (mine.length === 0) {
    const domains = [...new Set(all.map((c) => c.domain.replace(/^\./, '')))].slice(0, 3);
    return { ok: false, reason: 'other_site', domains };
  }
  const sessions = mine.filter((c) => isSessionCookie(c.name));
  if (sessions.length === 0) return { ok: false, reason: 'no_session' };
  // A SAP_SESSIONID_<SID>_<client> cookie names the system it belongs to. Those of another SID or client (the
  // browser logged on to two clients of one host) are dropped; the copy is refused only when such cookies exist and
  // none of them is the registered system's. Session cookies without an identity (MYSAPSSO2, ...) are kept.
  const sid = String(system.sid || '').toUpperCase();
  const isOther = (c) => {
    const found = sessionIdentity(c.name);
    return Boolean(found) && ((sid && sid !== found.sid) || Boolean(system.client && system.client !== found.client));
  };
  const withIdentity = sessions.filter((c) => sessionIdentity(c.name));
  const others = withIdentity.filter(isOther);
  if (withIdentity.length > 0 && others.length === withIdentity.length) {
    return { ok: false, reason: 'other_system', found: sessionIdentity(others[0].name) };
  }
  const kept = mine.filter((c) => !others.includes(c));
  const body = ['# Netscape HTTP Cookie File', ...kept.map((c) => c.line)].join('\n') + '\n';
  return {
    ok: true, cookies: kept, sessionNames: sessions.filter((c) => !others.includes(c)).map((c) => c.name), text: body,
    dropped: others.map((c) => c.name),
  };
}

/** Write the cookie file for the owner only, replacing it in one step. */
export function writeCookieFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** The clipboard text (Windows). Sent through base64 so no console code page changes a character. */
export async function readClipboardWindows(run = runPowerShellAsync) {
  const script = "$ErrorActionPreference='Stop';$t=Get-Clipboard -Raw;if($null -eq $t){$t=''};" +
    "[Console]::Out.Write('OK:'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t)))";
  const out = await run(script, '', t('setup.clipboardReadFailed'));
  const m = /^OK:([A-Za-z0-9+/=]*)$/.exec(String(out));
  if (!m) throw new Error(t('setup.clipboardReadFailed'));
  return Buffer.from(m[1], 'base64').toString('utf8');
}

/** Empty the clipboard (Windows). */
export async function clearClipboardWindows(run = runPowerShellAsync) {
  const script = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;" +
    "[System.Windows.Forms.Clipboard]::Clear();[Console]::Out.Write('OK')";
  const out = await run(script, '', t('setup.clipboardClearFailed'));
  if (out !== 'OK') throw new Error(t('setup.clipboardClearFailed'));
}

/** The real clipboard access, or null where RAPIA cannot read the clipboard (not Windows). */
export function realClipboard() {
  if (process.platform !== 'win32') return null;
  return { read: () => readClipboardWindows(), clear: () => clearClipboardWindows() };
}
