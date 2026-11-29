// UI text lookup: t('<area>.<name>', ...args). The language is the uiLanguage setting, read on every call.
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
function savedLang() {
  if (reading) return null;
  reading = true;
  try { return parseLang(getSetting('uiLanguage')); } catch { return null; } finally { reading = false; }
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
 * to a function that turns the caller's arguments into the catalog function's arguments.
 */
export function view(area, adapt = {}) {
  const names = () => Object.keys(catalogs.ko[area]);
  return new Proxy(Object.create(null), {
    get(_, name) {
      if (typeof name !== 'string' || !Object.hasOwn(catalogs.ko[area], name)) return undefined;
      const key = `${area}.${name}`;
      if (typeof catalogs.ko[area][name] !== 'function') return t(key);
      return (...args) => t(key, ...(adapt[name] ? adapt[name](...args) : args));
    },
    has: (_, name) => typeof name === 'string' && Object.hasOwn(catalogs.ko[area], name),
    ownKeys: () => names(),
    getOwnPropertyDescriptor: (_, name) => (typeof name === 'string' && Object.hasOwn(catalogs.ko[area], name)
      ? { enumerable: true, configurable: true, writable: false, value: undefined } : undefined),
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  });
}
