import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataPath } from './paths.mjs';
import { t, settingsWritten } from './i18n/index.mjs';

const DEFAULT_SETTINGS = {
  verboseLog: false,
  logKeepDays: 14,
  showToolsBeforeConnect: false,
  callTimeoutSec: 600,
  secondaryIdleMin: 10,
};

/** Read a JSON file. Returns fallback when missing; throws a Korean error when not valid JSON. */
export function readJson(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(t('setup.badFile', file));
  }
}

/** Write JSON through a temp file in the same folder, then rename. */
export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function settingsFile() {
  return dataPath('settings.json');
}

/** settings.json as an object; anything else (an array, a number, null) is a readable error. */
function readSettings() {
  const saved = readJson(settingsFile(), {});
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) {
    throw new Error(t('setup.badSettings', settingsFile()));
  }
  return saved;
}

export function getSetting(key) {
  const saved = readSettings();
  return Object.hasOwn(saved, key) ? saved[key] : DEFAULT_SETTINGS[key];
}

function positiveSetting(key) {
  let n;
  try { n = getSetting(key); } catch { n = undefined; }
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * The call timeout in whole seconds, 1..3600; anything that is not a positive number (or an unreadable file) is 600.
 * Used for the relay's own timer and for vsp's --call-timeout, so both always agree.
 */
export function callTimeoutSec() {
  const n = positiveSetting('callTimeoutSec');
  return n === null ? DEFAULT_SETTINGS.callTimeoutSec : Math.min(3600, Math.max(1, Math.round(n)));
}

/** Minutes without use after which the secondary connection is stopped; anything but a positive number is 10. */
export function secondaryIdleMin() {
  return positiveSetting('secondaryIdleMin') ?? DEFAULT_SETTINGS.secondaryIdleMin;
}

export function setSetting(key, value) {
  const saved = readSettings();
  saved[key] = value;
  writeJsonAtomic(settingsFile(), saved);
  settingsWritten();
}
