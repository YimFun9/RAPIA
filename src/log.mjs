import crypto from 'node:crypto';
import fs from 'node:fs';
import { dataPath } from './paths.mjs';
import { getSetting } from './store.mjs';
import { t } from './i18n/index.mjs';

const LOG_FILE = /^(\d{4})-(\d{2})-(\d{2})\.log$/;
const ERROR_TYPES = new Set(['connect_failed', 'child_exit', 'expired', 'auth_blocked', 'auth_rejected', 'timeout']);
const OBJECT_KEYS = ['object_url', 'objectUrl', 'url', 'object_name', 'objectName', 'name', 'query', 'package', 'table'];

const pad = (n) => String(n).padStart(2, '0');

function localDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Day number of a local calendar date, immune to DST shifts. */
function dayNumber(y, m, d) {
  return Math.round(Date.UTC(y, m, d) / 86400000);
}

/** Target of a tool call. The query key is used only for Search* tools. */
export function objectOf(toolArgs, tool) {
  if (!toolArgs || typeof toolArgs !== 'object') return '';
  const isSearch = typeof tool === 'string' && tool.toLowerCase().startsWith('search');
  for (const k of OBJECT_KEYS) {
    if (k === 'query' && !isSearch) continue;
    if (typeof toolArgs[k] === 'string' && toolArgs[k] !== '') return toolArgs[k].slice(0, 200);
  }
  return '';
}

/** Delete log files older than keepDays (by local date in the file name). Returns the count deleted. */
export function pruneLogs(keepDays, now = () => new Date()) {
  let deleted = 0;
  try {
    if (keepDays === undefined) {
      try { keepDays = getSetting('logKeepDays'); } catch { keepDays = 14; }
    }
    // Below 1 would delete today's file at every start; anything that is not such a number keeps the default.
    if (typeof keepDays !== 'number' || !Number.isFinite(keepDays) || keepDays < 1) keepDays = 14;
    const n = now();
    const today = dayNumber(n.getFullYear(), n.getMonth(), n.getDate());
    for (const f of fs.readdirSync(dataPath('logs'))) {
      const m = LOG_FILE.exec(f);
      if (!m) continue;
      const age = today - dayNumber(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (age > keepDays) {
        try { fs.unlinkSync(dataPath('logs', f)); deleted++; } catch { /* keep going */ }
      }
    }
  } catch { /* no log folder or unreadable */ }
  return deleted;
}

function scrub(line, secrets) {
  const list = [];
  for (const s of secrets) {
    if (typeof s !== 'string' || s.length < 1) continue;
    list.push(s, JSON.stringify(s).slice(1, -1));
  }
  list.sort((a, b) => b.length - a.length);
  let out = line;
  for (const s of list) if (s) out = out.split(s).join('***');
  return out;
}

export function createLogger(opts = {}) {
  const session = opts.session || crypto.randomBytes(4).toString('hex');
  const now = opts.now || (() => new Date());
  const secrets = opts.secrets || (() => []);
  const env = opts.env || process.env;
  let verbose = false;
  try { verbose = Boolean(getSetting('verboseLog')) || env.RAPIA_LOG === 'debug'; } catch { verbose = env.RAPIA_LOG === 'debug'; }

  const logger = {
    session,
    verbose,
    event(type, fields = {}) {
      try {
        const d = now();
        const base = { ts: d.toISOString(), session, type };
        let line;
        try {
          const list = secrets() || [];
          line = scrub(JSON.stringify({ ...fields, ...base }), list);
        } catch {
          line = JSON.stringify({ ...base, scrubFailed: true });
        }
        fs.mkdirSync(dataPath('logs'), { recursive: true });
        fs.appendFileSync(dataPath('logs', localDate(d) + '.log'), line + '\n');
      } catch { /* logging must never break the caller */ }
    },
  };
  try { pruneLogs(undefined, now); } catch { /* never throw */ }
  return logger;
}

export function readEvents(filter = {}) {
  const limit = filter.limit ?? 200;
  let files = [];
  try { files = fs.readdirSync(dataPath('logs')).filter((f) => LOG_FILE.test(f)).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(dataPath('logs', f), 'utf8'); } catch { continue; }
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let e;
      try { e = JSON.parse(raw); } catch { continue; }
      if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
      if (filter.since && !(new Date(e.ts) >= filter.since)) continue;
      if (filter.session && e.session !== filter.session) continue;
      if (filter.system && e.system !== filter.system) continue;
      if (filter.errorsOnly && !(ERROR_TYPES.has(e.type) || (e.type === 'tool_call' && e.ok === false))) continue;
      if (filter.writesOnly && !(e.type === 'tool_call' && e.write === true)) continue;
      out.push(e);
    }
  }
  return limit > 0 ? out.slice(-limit) : out;
}

const secs = (ms) => t('log.seconds', (ms / 1000).toFixed(1));

function summary(e) {
  const p = [];
  switch (e.type) {
    case 'tool_call':
      if (e.tool) p.push(e.tool);
      if (e.object) p.push(e.object);
      if (e.write === true) p.push(t('log.write'));
      if (e.secondary) p.push(t('log.secondary'));
      if (e.blocked !== undefined) p.push(t('log.blocked'));
      if (e.ok === false) p.push(t('log.failed'));
      if (typeof e.ms === 'number') p.push(secs(e.ms));
      return p.join(' ');
    case 'connect':
      if (e.auth) p.push(String(e.auth));
      if (e.readOnly) p.push(t('log.readOnly'));
      if (e.secondary) p.push(t('log.secondary'));
      if (typeof e.ms === 'number') p.push(secs(e.ms));
      return p.join(' ');
    case 'disconnect':
      return e.secondary ? t('log.secondary') : '';
    case 'session_start':
    case 'session_end':
      if (e.rapiaVersion) p.push('rapia ' + e.rapiaVersion);
      if (e.vspVersion) p.push('vsp ' + e.vspVersion);
      return p.join(' ');
    case 'auth_blocked':
      return e.failures !== undefined ? t('log.failuresInARow', e.failures) : '';
    case 'expired':
      if (e.recovered === true) p.push(t('log.reloginOk'));
      else if (e.retried === true) p.push(t('log.reloginFailed'));
      else if (e.retried === false) p.push(t('log.noRetry'));
      return p.join(' ');
    case 'connect_failed':
      if (e.reason) p.push(String(e.reason));
      if (e.authFailure === true) p.push(t('log.loginFailed'));
      return p.join(' ');
    case 'timeout':
      if (e.tool) p.push(e.tool);
      if (typeof e.sec === 'number') p.push(t('log.timedOut', e.sec));
      return p.join(' ');
    case 'settings_changed':
      return e.key !== undefined ? t('log.settingChanged', e.key, e.value) : '';
    default:
      if (e.tool) p.push(e.tool);
      if (e.reason) p.push(String(e.reason));
      if (e.from || e.to) p.push(`${e.from ?? ''}->${e.to ?? ''}`);
      if (Array.isArray(e.changed) && e.changed.length) p.push(e.changed.join(','));
      if (e.code !== undefined && e.code !== null) p.push('code=' + e.code);
      if (e.ok === false) p.push(t('log.failed'));
      return p.join(' ');
  }
}

// Control characters (C0, DEL, C1) in free-text fields would move the terminal cursor or fake extra lines.
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;

export function formatEvent(e) {
  const d = new Date(e.ts);
  const time = Number.isNaN(d.getTime()) ? '--:--:--' : `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const head = `${time} [${String(e.session ?? '').slice(0, 4)}] ${e.type}`;
  return [head, e.system, summary(e)].filter(Boolean).join(' ').replace(CONTROL_RE, ' ');
}
