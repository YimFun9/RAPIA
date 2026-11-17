import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataPath } from './paths.mjs';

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
    throw new Error(`${file} 파일의 형식이 올바르지 않습니다.`);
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

export function getSetting(key) {
  const saved = readJson(settingsFile(), {});
  return Object.hasOwn(saved, key) ? saved[key] : DEFAULT_SETTINGS[key];
}

export function setSetting(key, value) {
  const saved = readJson(settingsFile(), {});
  saved[key] = value;
  writeJsonAtomic(settingsFile(), saved);
}
