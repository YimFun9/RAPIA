// Terminal prompts. io = { input, output }. Typed passwords are never written to the output.

const readers = new WeakMap();

export function abortError() {
  const e = new Error('취소했습니다');
  e.code = 'RAPIA_ABORT';
  return e;
}

export function isAbort(e) {
  return Boolean(e) && e.code === 'RAPIA_ABORT';
}

/** One shared line buffer per input stream, so several prompts can read from the same pipe. */
function readerFor(input) {
  let r = readers.get(input);
  if (!r) {
    r = { buf: '', ended: false };
    readers.set(input, r);
  }
  return r;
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
  io.output.write(question);
  const line = await readLine(io.input);
  if (!io.input.isTTY) io.output.write('\n');
  return line;
}

/** Hidden prompt: nothing typed is echoed, not even masked. Without a TTY it reads one line. */
export async function askHidden(question, io) {
  const input = io.input;
  if (!input.isTTY) return ask(question, io);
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
