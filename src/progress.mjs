// Progress indicator for slow steps of the terminal command (never used by the relay: its stdout is JSON-RPC).
// io = { output, timers? }. On a terminal output (output.isTTY) a step still running after DELAY_MS shows
// "<label>" with 0..3 animated dots on one line, redrawn in place; the line is cleared when the step ends. On any
// other output the label is printed once as a plain line, without control characters. Fast steps show nothing.
import { markBusy } from './prompt.mjs';

export const DELAY_MS = 300;
export const FRAME_MS = 300;

const realTimers = { setTimeout, clearTimeout, setInterval, clearInterval };

// The ranges shown two columns wide (Hangul Jamo, CJK and Hangul syllables, compatibility forms, full-width forms).
// Everything else, punctuation such as an en dash, an arrow or an ellipsis included, takes one column.
const WIDE = [[0x1100, 0x115F], [0x2E80, 0xA4CF], [0xAC00, 0xD7A3], [0xF900, 0xFAFF], [0xFE30, 0xFE4F], [0xFF00, 0xFF60], [0xFFE0, 0xFFE6]];

/** Display width of a text: wide (Hangul, CJK) characters take two columns. */
export function width(text) {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    n += WIDE.some(([lo, hi]) => c >= lo && c <= hi) ? 2 : 1;
  }
  return n;
}

const unref = (h) => { try { if (h && typeof h.unref === 'function') h.unref(); } catch { /* ignore */ } return h; };

/**
 * Run fn (sync or async) and show progress while it takes long. The result or exception of fn is passed through;
 * the timers are always cleared and an animated line is always erased.
 */
export async function withProgress(io, label, fn) {
  const t = io.timers ?? realTimers;
  const out = io.output;
  const tty = out?.isTTY === true;
  const blank = '\r' + ' '.repeat(width(label) + 3) + '\r';
  let started = false;
  let drawn = false;
  let interval = null;
  let frame = 0;
  const write = (s) => { try { out.write(s); } catch { /* output gone */ } };
  const draw = () => {
    const dots = frame % 4;
    write(`\r${label}${'.'.repeat(dots)}${' '.repeat(3 - dots)}`);
    drawn = true;
    frame++;
  };
  const timeout = unref(t.setTimeout(() => {
    started = true;
    if (tty) {
      draw();
      interval = unref(t.setInterval(draw, FRAME_MS));
    } else {
      write(`${label}\n`);
    }
  }, DELAY_MS));
  try {
    return await fn();
  } finally {
    t.clearTimeout(timeout);
    if (interval) t.clearInterval(interval);
    if (drawn) write(blank);
    // Keys typed while the step ran must not answer the next question.
    if (started && io.input) markBusy(io);
  }
}
