import { Readable, Writable } from 'node:stream';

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
  return { input, output, env, text: () => text };
}

/** Like fakeIo, but marked as a real terminal (isTTY: true), as the direct-run entry does for a user's terminal. */
export function ttyIo(lines = [], env) {
  return { ...fakeIo(lines, env), isTTY: true };
}
