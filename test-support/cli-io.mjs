import { Readable, Writable, PassThrough } from 'node:stream';

/**
 * Timers that fire only when the test calls tick(): every pending timer runs once (a repeating one stays pending).
 * The progress indicator uses io.timers, so a test decides whether a step was "slow" with no real waiting.
 */
export function manualTimers() {
  let next = 0;
  const pending = new Map();
  const add = (fn, ms, repeat) => {
    const h = { id: ++next, fn, ms, repeat, unrefd: false, unref() { h.unrefd = true; return h; } };
    pending.set(h.id, h);
    t.created.push(h);
    return h;
  };
  const clear = (h) => { if (h) pending.delete(h.id); };
  const t = {
    created: [],
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clearTimeout: clear,
    clearInterval: clear,
    tick() {
      for (const h of [...pending.values()]) {
        if (!h.repeat) pending.delete(h.id);
        h.fn();
      }
    },
    pending: () => pending.size,
  };
  return t;
}

/**
 * Fake terminal: input emits the prepared lines, output collects text. It is NOT a terminal (isTTY absent), like
 * the agent's shell: commands that lift a protection refuse it. Use ttyIo for a user at a real terminal.
 */
export function fakeIo(lines = [], env) {
  const input = Readable.from(lines.map((l) => l + '\n'), { objectMode: false });
  let text = '';
  const output = new Writable({
    write(chunk, _enc, cb) { text += chunk.toString(); cb(); },
  });
  return { input, output, env, timers: manualTimers(), text: () => text };
}

/** Like fakeIo, but marked as a real terminal (isTTY: true), as the direct-run entry does for a user's terminal. */
export function ttyIo(lines = [], env) {
  return { ...fakeIo(lines, env), isTTY: true };
}

/**
 * A user at a real terminal who types each answer only after its question is shown. The input stream is marked as
 * a TTY (so the prompt layer discards pending input before a question, as on a real terminal). Every output write
 * that does not end with a line break is a question: the next answer is typed shortly after it. type(text) puts
 * keys into the input at any moment, e.g. an extra Enter pressed while the command is busy.
 */
export function scriptedTty(answers = [], env) {
  const queue = [...answers];
  const input = new PassThrough();
  input.isTTY = true;
  let text = '';
  const output = new Writable({
    write(chunk, _enc, cb) {
      const s = chunk.toString();
      text += s;
      if (!s.endsWith('\n')) {
        const next = queue.shift();
        if (next === undefined) setImmediate(() => input.end());
        else setImmediate(() => input.write(next + '\n'));
      }
      cb();
    },
  });
  return { input, output, env, isTTY: true, timers: manualTimers(), text: () => text, type: (keys) => input.write(keys), left: () => queue.length };
}
