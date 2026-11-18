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

/** %NAME% references expanded from env (names matched ignoring case); unknown names are left as they are. */
export function expandVars(text, env = process.env) {
  const lookup = new Map(Object.entries(env || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k.toLowerCase(), v]));
  return String(text).replace(/%([^%;]+)%/g, (m, name) => (lookup.has(name.toLowerCase()) ? lookup.get(name.toLowerCase()) : m));
}

/** True when the entry names dir, as written or with its %NAME% references expanded. */
function entryIsDir(entry, dir, platform, env) {
  if (!String(entry).trim()) return false;
  const key = entryKey(dir, platform);
  return entryKey(entry, platform) === key || entryKey(expandVars(entry, env), platform) === key;
}

/** True when dir is one of the entries of the PATH value (raw or expanded form). */
export function pathHasDir(value, dir, platform = process.platform, env = process.env) {
  return String(value ?? '').split(separator(platform)).some((e) => entryIsDir(e, dir, platform, env));
}

/**
 * The PATH value with dir appended unless it is already there. Only the end of the string changes: every other
 * entry (and its %NAME% spelling) stays byte for byte; a trailing separator is reused instead of doubled.
 */
export function withDirAdded(value, dir, platform = process.platform, env = process.env) {
  const text = String(value ?? '');
  if (pathHasDir(text, dir, platform, env)) return { value: text, changed: false };
  const sep = separator(platform);
  if (text === '') return { value: dir, changed: true };
  return { value: text.endsWith(sep) ? text + dir : text + sep + dir, changed: true };
}

/** The PATH value without the entries that name dir; every other entry (empty ones included) stays as it was. */
export function withDirRemoved(value, dir, platform = process.platform, env = process.env) {
  const text = String(value ?? '');
  if (!pathHasDir(text, dir, platform, env)) return { value: text, changed: false };
  const sep = separator(platform);
  return { value: text.split(sep).filter((e) => !entryIsDir(e, dir, platform, env)).join(sep), changed: true };
}

// The user Path is read raw (not expanded) with its value kind and written back with the same kind through the
// registry provider. Values travel as base64 of UTF-8 on stdin, so nothing user-given is put into the script text
// and no console code page can change a character. After a write a throwaway user variable is set and removed:
// that API broadcasts the settings change so newly opened terminals see the new Path.
const PATH_KINDS = ['String', 'ExpandString'];

export function buildReadUserPathScript() {
  return "$ErrorActionPreference='Stop';" +
    "$k=Get-Item -LiteralPath 'HKCU:\\Environment';" +
    "$v=$k.GetValue('Path',$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames);" +
    "if($v -eq $null){$kind='ExpandString';$v=''}else{" +
    "if(-not ($v -is [string])){throw 'Path is not a string'};$kind=[string]$k.GetValueKind('Path')};" +
    "[Console]::Out.Write('OK:'+$kind+':'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($v)))";
}

export function buildWriteUserPathScript() {
  return "$ErrorActionPreference='Stop';" +
    '$in=[Console]::In.ReadToEnd().Trim();$i=$in.IndexOf(\':\');$kind=$in.Substring(0,$i);' +
    "if($kind -ne 'String' -and $kind -ne 'ExpandString'){throw 'bad kind'};" +
    '$v=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($in.Substring($i+1)));' +
    "Set-ItemProperty -LiteralPath 'HKCU:\\Environment' -Name Path -Value $v -Type $kind;" +
    "$r='OK';try{[Environment]::SetEnvironmentVariable('RAPIA_PATH_REFRESH','1','User');" +
    "[Environment]::SetEnvironmentVariable('RAPIA_PATH_REFRESH',$null,'User')}catch{$r='OK:NOBROADCAST'};" +
    '[Console]::Out.Write($r)';
}

/** The parsed output of the read script: { value, kind }. Throws unless it is a string value of a known kind. */
export function parseReadOutput(out) {
  const m = /^OK:(String|ExpandString):([A-Za-z0-9+/=]*)$/.exec(String(out));
  if (!m) throw new Error('사용자 PATH를 읽지 못했습니다.');
  return { value: Buffer.from(m[2], 'base64').toString('utf8'), kind: m[1] };
}

/** The stdin text of the write script. */
export function writeInput(value, kind) {
  if (!PATH_KINDS.includes(kind)) throw new Error('사용자 PATH의 값 종류가 올바르지 않습니다.');
  if (typeof value !== 'string') throw new Error('사용자 PATH 값이 올바르지 않습니다.');
  return `${kind}:${Buffer.from(value, 'utf8').toString('base64')}`;
}

/** The raw user Path and its value kind from the registry (Windows). Throws when it cannot be read. */
export function readUserPathWindows() {
  return parseReadOutput(runPowerShell(buildReadUserPathScript(), '', '사용자 PATH를 읽지 못했습니다.'));
}

/**
 * Write the user Path back with the given kind (Windows). Never setx (it cuts long values), never the machine Path.
 * @returns {{ broadcast: boolean }} broadcast false: written, but the settings change could not be announced
 */
export function writeUserPathWindows(value, kind) {
  const out = runPowerShell(buildWriteUserPathScript(), writeInput(value, kind), '사용자 PATH를 쓰지 못했습니다.');
  if (out === 'OK') return { broadcast: true };
  if (out === 'OK:NOBROADCAST') return { broadcast: false };
  throw new Error('사용자 PATH를 쓰지 못했습니다.');
}

/**
 * The real PATH access, used only by the direct-run entry of the terminal command. Tests inject their own.
 * readUserPath returns { value, kind }; writeUserPath(value, kind) returns { broadcast }. Both are null where RAPIA
 * does not change the PATH itself (not Windows). env expands %NAME% entries when looking for the folder.
 */
export function realPathSetup() {
  const win = process.platform === 'win32';
  return {
    platform: process.platform,
    processPath: pathValueOf(process.env),
    env: process.env,
    readUserPath: win ? readUserPathWindows : null,
    writeUserPath: win ? writeUserPathWindows : null,
  };
}
