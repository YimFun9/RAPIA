// Terminal prompts. io = { input, output, now?, discardPending? }. Typed passwords are never written to the output.

const readers = new WeakMap();

export function abortError() {
  const e = new Error('취소했습니다');
  e.code = 'RAPIA_ABORT';
  return e;
}

export function isAbort(e) {
  return Boolean(e) && e.code === 'RAPIA_ABORT';
}

/**
 * One shared line buffer per input stream, so several prompts can read from the same pipe. lastInputAt is when the
 * last answer was read; busy is set by a slow step (markBusy).
 */
function readerFor(input) {
  let r = readers.get(input);
  if (!r) {
    r = { buf: '', ended: false, lastInputAt: null, busy: false };
    readers.set(input, r);
  }
  return r;
}

// Keys typed while the command was busy (no question open for longer than this) must not answer the next question.
export const BUSY_MS = 300;
const DRAIN_MS = 50;

const nowOf = (io) => (typeof io.now === 'function' ? io.now() : Date.now());

/** Mark that a slow step ran: the next question first discards pending input. */
export function markBusy(io) {
  readerFor(io.input).busy = true;
}

/**
 * Read and drop whatever a terminal has already buffered: the keys sit in the OS console buffer (or in the stream
 * while paused) until something reads them. Raw mode is switched on for the short window so even a half-typed line
 * without Enter is taken, then switched back.
 */
function drainTty(input, ms = DRAIN_MS) {
  return new Promise((resolve) => {
    let raw = false;
    const onData = () => { /* dropped */ };
    const onEnd = () => finish();
    let timer = null;
    function finish() {
      if (timer) clearTimeout(timer);
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      if (raw) { try { input.setRawMode(false); } catch { /* ignore */ } }
      if (typeof input.pause === 'function') input.pause();
      resolve();
    }
    try {
      if (typeof input.setRawMode === 'function' && !input.isRaw) { input.setRawMode(true); raw = true; }
    } catch { /* keep the mode */ }
    input.on('data', onData);
    input.on('end', onEnd);
    if (typeof input.resume === 'function') input.resume();
    timer = setTimeout(finish, ms);
  });
}

/**
 * Before a question: on a terminal input, discard pending input when the command did not read input for more than
 * BUSY_MS (or a slow step marked it busy). io.discardPending replaces the terminal drain (tests); io.now the clock.
 */
async function beforePrompt(io) {
  const input = io.input;
  if (input.isTTY !== true) return;
  const r = readerFor(input);
  const busy = r.busy || r.lastInputAt === null || nowOf(io) - r.lastInputAt > BUSY_MS;
  r.busy = false;
  if (!busy) return;
  r.buf = '';
  if (typeof io.discardPending === 'function') await io.discardPending();
  else await drainTty(input);
  r.buf = '';
}

function answered(io) {
  readerFor(io.input).lastInputAt = nowOf(io);
}

function readLine(input) {
  const r = readerFor(input);
  if (input.readableEnded || input.destroyed) r.ended = true;
  return new Promise((resolve) => {
    const finish = () => {
      const m = /\r?\n/.exec(r.buf);
      if (m) {
        const line = r.buf.slice(0, m.index);
        r.buf = r.buf.slice(m.index + m[0].length);
        return resolve(line);
      }
      if (r.ended) {
        const line = r.buf;
        r.buf = '';
        return resolve(line);
      }
      return false;
    };
    if (finish() !== false) return;
    const cleanup = () => {
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('close', onEnd);
      if (typeof input.pause === 'function') input.pause();
    };
    const onData = (chunk) => {
      r.buf += String(chunk);
      if (finish() !== false) cleanup();
    };
    const onEnd = () => {
      r.ended = true;
      cleanup();
      finish();
    };
    input.on('data', onData);
    input.on('end', onEnd);
    input.on('close', onEnd);
    if (typeof input.resume === 'function') input.resume();
  });
}

/** Visible prompt. Returns the line without the line break. */
export async function ask(question, io) {
  await beforePrompt(io);
  io.output.write(question);
  const line = await readLine(io.input);
  answered(io);
  if (!io.input.isTTY) io.output.write('\n');
  return line;
}

/** Hidden prompt: nothing typed is echoed, not even masked. Without a TTY it reads one line. */
export async function askHidden(question, io) {
  const input = io.input;
  if (!input.isTTY) return ask(question, io);
  await beforePrompt(io);
  io.output.write(question);
  return new Promise((resolve, reject) => {
    let value = '';
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      try { input.setRawMode(false); } catch { /* ignore */ }
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('close', onEnd);
      if (typeof input.pause === 'function') input.pause();
      io.output.write('\n');
      answered(io);
      if (err) reject(err); else resolve(value);
    };
    const onEnd = () => finish(abortError());
    const onData = (chunk) => {
      const text = String(chunk);
      if (text.startsWith('\u001b')) return; // arrow keys and other escape sequences
      for (const ch of text) {
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u0003') return finish(abortError());
        if (ch === '\u007f' || ch === '\b') { value = Array.from(value).slice(0, -1).join(''); continue; }
        if (ch >= ' ') value += ch;
      }
    };
    try {
      input.setRawMode(true);
      input.on('data', onData);
      input.on('end', onEnd);
      input.on('close', onEnd);
      input.resume();
    } catch (e) {
      finish(e);
    }
  });
}
