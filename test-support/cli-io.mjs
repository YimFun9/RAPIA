import { Readable, Writable } from 'node:stream';

/** Fake terminal: input emits the prepared lines, output collects text. */
export function fakeIo(lines = [], env) {
  const input = Readable.from(lines.map((l) => l + '\n'), { objectMode: false });
  let text = '';
  const output = new Writable({
    write(chunk, _enc, cb) { text += chunk.toString(); cb(); },
  });
  return { input, output, env, text: () => text };
}
