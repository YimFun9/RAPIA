// Line-delimited JSON-RPC framing: one JSON message per line, UTF-8, "\n" terminated.

const LF = 0x0a;

/**
 * Collects byte chunks, splits on the LF byte, decodes each line as UTF-8
 * and passes the parsed JSON value to onMessage. Splitting happens on bytes
 * so a multibyte character cut at a chunk boundary is never decoded early.
 * @param {(msg: object) => void} onMessage
 * @param {(line: string) => void} [onBadLine]
 * @returns {{ push(chunk: Buffer): void }}
 */
export function createLineReader(onMessage, onBadLine) {
  let pending = []; // chunks of the current unfinished line

  function emit(lineBuf) {
    let line = lineBuf.toString('utf8');
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (line.trim() === '') return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      if (onBadLine) onBadLine(line);
      return;
    }
    onMessage(msg);
  }

  return {
    push(chunk) {
      let start = 0;
      let idx;
      let failed = false;
      let firstError;
      // Scan only the new chunk, so a huge line is not re-scanned per push.
      while ((idx = chunk.indexOf(LF, start)) !== -1) {
        pending.push(chunk.subarray(start, idx));
        const lineBuf = pending.length === 1 ? pending[0] : Buffer.concat(pending);
        pending = [];
        start = idx + 1;
        // Framing state is already advanced; a throwing callback must not corrupt it.
        try {
          emit(lineBuf);
        } catch (err) {
          if (!failed) {
            failed = true;
            firstError = err;
          }
        }
      }
      if (start < chunk.length) pending.push(chunk.subarray(start));
      if (failed) throw firstError;
    },
  };
}

/**
 * @param {{ write(data: string): unknown }} stream
 * @param {object} msg
 */
export function writeMessage(stream, msg) {
  stream.write(JSON.stringify(msg) + '\n');
}
