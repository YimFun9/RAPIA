// Removing a test's temporary folder on Windows. A folder that a process just used (for example as its working
// folder) stays locked for a moment after that process has ended. fs.rmSync's own maxRetries does not cover this:
// it throws EBUSY from an empty locked folder at once, without retrying. This retries the whole removal instead.
import fs from 'node:fs';

const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES']);

/** Remove a folder and everything in it, retrying while Windows still holds part of it (up to `ms`). */
export function removeDir(dir, { ms = 15000, pauseMs = 100 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      if (!RETRY_CODES.has(e.code) || Date.now() >= end) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pauseMs);
    }
  }
}
