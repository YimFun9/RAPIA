import crypto from 'node:crypto';
import fs from 'node:fs';
import { dataPath } from './paths.mjs';
import { getSetting } from './store.mjs';

const LOG_FILE = /^(\d{4})-(\d{2})-(\d{2})\.log$/;
const ERROR_TYPES = new Set(['connect_failed', 'child_exit', 'expired', 'auth_blocked', 'timeout']);
const OBJECT_KEYS = ['object_url', 'objectUrl', 'url', 'object_name', 'objectName', 'name', 'query', 'package', 'table'];
const WRITE_PREFIXES = [
  'Edit', 'Write', 'Create', 'Delete', 'Activate', 'Import', 'Deploy', 'Clone', 'Move',
  'Lock', 'Unlock', 'SetTextElements', 'Install', 'CallRFC', 'RunReport', 'Execute',
];

/** Tools starting with Delete that do not delete SAP objects. */
export const DELETE_EXCEPTIONS = ['DeleteBreakpoint'];

const pad = (n) => String(n).padStart(2, '0');

function localDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Day number of a local calendar date, immune to DST shifts. */
function dayNumber(y, m, d) {
  return Math.round(Date.UTC(y, m, d) / 86400000);
}

export function isWriteTool(name) {
  if (typeof name !== 'string') return false;
  return name === 'SAP' || WRITE_PREFIXES.some((p) => name.startsWith(p));
}

export function isDeleteTool(name) {
  return typeof name === 'string' && name.startsWith('Delete') && !DELETE_EXCEPTIONS.includes(name);
}

export function objectOf(toolArgs) {
  if (!toolArgs || typeof toolArgs !== 'object') return '';
  for (const k of OBJECT_KEYS) {
    if (typeof toolArgs[k] === 'string') return toolArgs[k].slice(0, 200);
  }
  return '';
}

/** Delete log files older than keepDays (by local date in the file name). Returns the count deleted. */
export function pruneLogs(keepDays = getSetting('logKeepDays'), now = () => new Date()) {
  let deleted = 0;
  try {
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
        let line = JSON.stringify({ ts: d.toISOString(), session, type, ...fields });
        let list = [];
        try { list = secrets() || []; } catch { /* scrub what we can */ }
        line = scrub(line, list);
        fs.mkdirSync(dataPath('logs'), { recursive: true });
        fs.appendFileSync(dataPath('logs', localDate(d) + '.log'), line + '\n');
      } catch { /* logging must never break the caller */ }
    },
  };
  pruneLogs(undefined, now);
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
      if (!e || typeof e !== 'object') continue;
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

function summary(e) {
  const parts = [];
  if (e.type === 'tool_call') {
    if (e.tool) parts.push(e.tool);
    if (e.object) parts.push(e.object);
    if (e.write === true) parts.push('쓰기');
    if (e.ok === false) parts.push('실패');
    if (typeof e.ms === 'number') parts.push((e.ms / 1000).toFixed(1) + '초');
    return parts.join(' ');
  }
  if (e.tool) parts.push(e.tool);
  if (e.reason) parts.push(String(e.reason));
  if (e.from || e.to) parts.push(`${e.from ?? ''}->${e.to ?? ''}`);
  if (Array.isArray(e.changed) && e.changed.length) parts.push(e.changed.join(','));
  if (e.code !== undefined && e.code !== null) parts.push('code=' + e.code);
  if (typeof e.sec === 'number') parts.push(e.sec + '초');
  if (e.ok === false) parts.push('실패');
  return parts.join(' ');
}

export function formatEvent(e) {
  const d = new Date(e.ts);
  const time = Number.isNaN(d.getTime()) ? '--:--:--' : `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const head = `${time} [${String(e.session ?? '').slice(0, 4)}] ${e.type}`;
  return [head, e.system, summary(e)].filter(Boolean).join(' ');
}
