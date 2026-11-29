// UI text lookup: t('<area>.<name>', ...args). The language is the uiLanguage setting, read on every call.
import fs from 'node:fs';
import { dataPath } from '../paths.mjs';
import { getSetting, setSetting } from '../store.mjs';
import ko from './ko/index.mjs';
import en from './en/index.mjs';

export const LANGS = ['ko', 'en'];
export const catalogs = { ko, en };

const ALIASES = { kor: 'ko', ko: 'ko', en: 'en', eng: 'en' };

/** 'ko' or 'en' for kor, ko, en, eng (any case, trimmed); null for anything else. */
export function parseLang(value) {
  if (typeof value !== 'string') return null;
  return ALIASES[value.trim().toLowerCase()] ?? null;
}

// A failing read builds its error text with t(), which asks for the language again: the guard stops that loop.
let reading = false;
// The language last read, with the settings file's signature (mtime, size, inode) it was read at. An unchanged
// file is not read again; a file that is briefly missing or unreadable keeps the last value read.
let cache = null;
const STALE = Symbol('stale');

/** Called after settings.json is written by this process: the next lang() reads the file again. */
export function settingsWritten() {
  if (cache) cache.sig = STALE;
}

function signature(file) {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.mtimeNs}:${s.size}:${s.ino}`;
  } catch { return null; }
}

function savedLang() {
  if (reading) return null;
  reading = true;
  try {
    const file = dataPath('settings.json');
    const sig = signature(file);
    const mine = cache && cache.file === file ? cache : null;
    if (sig === null) return mine ? mine.value : null;
    if (mine && mine.sig === sig) return mine.value;
    try {
      const value = parseLang(getSetting('uiLanguage'));
      const after = signature(file);
      if (after === null) return mine ? mine.value : value; // vanished during the read: that read may be empty
      if (after === sig) cache = { file, sig, value }; // a file that changed meanwhile is read again next time
      return value;
    } catch (e) {
      // A file-system error (busy, denied) is transient: keep the last language. A file with bad content is ko.
      return e && typeof e.code === 'string' && mine ? mine.value : null;
    }
  } finally { reading = false; }
}

/** The current language; ko when the setting is missing, invalid or unreadable. */
export function lang() {
  return savedLang() ?? 'ko';
}

/** Whether a valid language has been chosen. */
export function langSet() {
  return savedLang() !== null;
}

/** Saves the language (kor, ko, en, eng) and returns 'ko' or 'en'. */
export function setLang(value) {
  const l = parseLang(value);
  if (!l) throw new Error(t('i18n.badLanguage', value));
  setSetting('uiLanguage', l);
  return l;
}

function pick(l, key) {
  const dot = key.indexOf('.');
  const area = key.slice(0, dot);
  const name = key.slice(dot + 1);
  const found = dot > 0 && Object.hasOwn(catalogs[l]?.[area] ?? {}, name) ? catalogs[l][area][name] : undefined;
  return found;
}

/** The text for a key in language l (ko when that language lacks it). */
export function tl(l, key, ...args) {
  const value = pick(l, key) ?? pick('ko', key);
  if (value === undefined) throw new Error('i18n key missing: ' + key);
  return typeof value === 'function' ? value(...args) : value;
}

export function t(key, ...args) {
  return tl(lang(), key, ...args);
}

/**
 * A read-only object over one catalog area, for constants other modules import by name (MSG, WORK_MSG): a text entry
 * reads the current language on every access, a function entry is called with its arguments. adapt maps an entry name
 * to a function that turns the caller's arguments into the catalog function's arguments. keys limits the object to
 * those entries (the area may hold helper texts that are not part of the constant); by default every entry shows.
 */
export function view(area, adapt = {}, keys = null) {
  const own = (name) => typeof name === 'string' && Object.hasOwn(catalogs.ko[area], name) && (!keys || keys.includes(name));
  const read = (name) => {
    const key = `${area}.${name}`;
    if (typeof catalogs.ko[area][name] !== 'function') return t(key);
    return (...args) => t(key, ...(adapt[name] ? adapt[name](...args) : args));
  };
  return new Proxy(Object.create(null), {
    get: (_, name) => (own(name) ? read(name) : undefined),
    has: (_, name) => own(name),
    ownKeys: () => Object.keys(catalogs.ko[area]).filter(own),
    getOwnPropertyDescriptor: (_, name) => (own(name)
      ? { enumerable: true, configurable: true, writable: false, value: read(name) } : undefined),
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  });
}
