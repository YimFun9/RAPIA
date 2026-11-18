// The stable command folder <RAPIA_HOME>/bin: rapia.cmd and rapia, which run the current plugin's src/cli.mjs.
// It is rewritten (only when different) at every relay session start and every rapia command run, so it follows
// plugin updates and moves. Also the PATH helpers for rapia setup path, rapia_status and rapia doctor.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dataPath } from './paths.mjs';
import { runPowerShell } from './secrets.mjs';

/** The terminal command of this plugin copy. */
export const CLI_PATH = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const PLUGIN_ROOT = path.dirname(path.dirname(CLI_PATH));

export function shimDir() {
  return dataPath('bin');
}

const commandName = (platform) => (platform === 'win32' ? 'rapia.cmd' : 'rapia');

/** The shim for the platform. */
export function shimCommand(platform = process.platform) {
  return path.join(shimDir(), commandName(platform));
}

/** The plugin's own bin entry for the platform (moves with the plugin). */
export function pluginCommand(platform = process.platform) {
  return path.join(PLUGIN_ROOT, 'bin', commandName(platform));
}

/** The command to show the user: the shim when it exists, otherwise the plugin's own entry. */
export function terminalCommandPath(platform = process.platform) {
  const shim = shimCommand(platform);
  try {
    if (fs.existsSync(shim)) return shim;
  } catch { /* fall back */ }
  return pluginCommand(platform);
}

/** The text of both shim files for a cli path. */
export function shimTexts(cliPath = CLI_PATH) {
  const sh = `'${cliPath.replace(/'/g, "'\\''")}'`;
  return {
    'rapia.cmd': `@node "${cliPath.replace(/%/g, '%%')}" %*\r\n`,
    rapia: `#!/bin/sh\nexec node ${sh} "$@"\n`,
  };
}

/**
 * Write the shim files that differ from what they should be. Never throws.
 * @returns {{ written: string[], error?: string }}
 */
export function ensureShim(cliPath = CLI_PATH) {
  const written = [];
  try {
    const dir = shimDir();
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(shimTexts(cliPath))) {
      const file = path.join(dir, name);
      let current = null;
      try { current = fs.readFileSync(file, 'utf8'); } catch { /* missing */ }
      if (current === text) continue;
      const mode = name === 'rapia' ? 0o755 : 0o644;
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      try {
        fs.writeFileSync(tmp, text, { encoding: 'utf8', mode });
        fs.chmodSync(tmp, mode);
        fs.renameSync(tmp, file);
      } catch (e) {
        try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
        throw e;
      }
      written.push(name);
    }
    return { written };
  } catch (e) {
    return { written, error: String(e && e.message ? e.message : e) };
  }
}

// ---------- PATH ----------

/** The PATH value of an environment object, whatever the spelling of the key (Path on Windows). */
export function pathValueOf(env) {
  for (const [k, v] of Object.entries(env || {})) {
    if (k.toLowerCase() === 'path' && typeof v === 'string') return v;
  }
  return '';
}

const separator = (platform) => (platform === 'win32' ? ';' : ':');

/** One PATH entry for comparison: no quotes or trailing separators; on Windows backslashes and lower case. */
function entryKey(entry, platform) {
  let e = String(entry).trim().replace(/^"(.*)"$/, '$1').trim();
  if (platform === 'win32') e = e.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  else e = e.replace(/\/+$/, '');
  return e;
}

/** True when dir is one of the entries of the PATH value. */
export function pathHasDir(value, dir, platform = process.platform) {
  const key = entryKey(dir, platform);
  return String(value ?? '').split(separator(platform)).some((e) => e.trim() && entryKey(e, platform) === key);
}

/** The PATH value with dir appended, unless it is already there. */
export function withDirAdded(value, dir, platform = process.platform) {
  const text = String(value ?? '');
  if (pathHasDir(text, dir, platform)) return { value: text, changed: false };
  const sep = separator(platform);
  const base = text.replace(new RegExp(`${sep === ';' ? ';' : ':'}+$`), '');
  return { value: base ? `${base}${sep}${dir}` : dir, changed: true };
}

/** The PATH value without any entry equal to dir. */
export function withDirRemoved(value, dir, platform = process.platform) {
  const text = String(value ?? '');
  if (!pathHasDir(text, dir, platform)) return { value: text, changed: false };
  const key = entryKey(dir, platform);
  const sep = separator(platform);
  const kept = text.split(sep).filter((e) => !(e.trim() && entryKey(e, platform) === key));
  return { value: kept.join(sep), changed: true };
}

// The user (not machine) Path through .NET, as base64 of UTF-8 so no console code page can change a character.
const PS_READ_USER_PATH = "$ErrorActionPreference='Stop';" +
  "$v=[Environment]::GetEnvironmentVariable('Path','User');if($v -eq $null){$v=''};" +
  "[Console]::Out.Write('OK:'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($v)))";
const PS_WRITE_USER_PATH = "$ErrorActionPreference='Stop';" +
  '$v=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()));' +
  "[Environment]::SetEnvironmentVariable('Path',$v,'User');[Console]::Out.Write('OK')";

/** The user Path from the registry (Windows). Throws when it cannot be read. */
export function readUserPathWindows() {
  const out = runPowerShell(PS_READ_USER_PATH, '', '사용자 PATH를 읽지 못했습니다.');
  if (!out.startsWith('OK:')) throw new Error('사용자 PATH를 읽지 못했습니다.');
  return Buffer.from(out.slice(3), 'base64').toString('utf8');
}

/** Replace the user Path in the registry (Windows). Never setx (it cuts long values). */
export function writeUserPathWindows(value) {
  const out = runPowerShell(PS_WRITE_USER_PATH, Buffer.from(String(value), 'utf8').toString('base64'), '사용자 PATH를 쓰지 못했습니다.');
  if (out !== 'OK') throw new Error('사용자 PATH를 쓰지 못했습니다.');
}

/**
 * The real PATH access, used only by the direct-run entry of the terminal command. Tests inject their own.
 * readUserPath and writeUserPath are null where RAPIA does not change the PATH itself (not Windows).
 */
export function realPathSetup() {
  const win = process.platform === 'win32';
  return {
    platform: process.platform,
    processPath: pathValueOf(process.env),
    readUserPath: win ? readUserPathWindows : null,
    writeUserPath: win ? writeUserPathWindows : null,
  };
}
