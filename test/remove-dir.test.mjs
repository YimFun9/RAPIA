// removeDir: the test cleanup that waits for Windows to release a folder a process was just using.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { removeDir } from '../test-support/remove-dir.mjs';

test('removeDir removes a folder whose empty subfolder is held by a running process once it is released', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-removedir-'));
  const held = path.join(root, 'a', 'run');
  fs.mkdirSync(held, { recursive: true });
  fs.writeFileSync(path.join(root, 'a', 'file.txt'), 'x');
  // The child says when it runs: only then is the folder surely its working folder ('spawn' can come earlier).
  const holder = spawn(process.execPath, ['-e', "process.stdout.write('up'); setTimeout(() => {}, 1500)"], { cwd: held, stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => holder.stdout.once('data', r));
  if (process.platform === 'win32') {
    // The case removeDir exists for: fs.rmSync gives up at once, even with maxRetries.
    assert.throws(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }), { code: 'EBUSY' });
  }
  removeDir(root);
  assert.equal(fs.existsSync(root), false);
  await new Promise((r) => (holder.exitCode !== null ? r() : holder.once('exit', r)));
});

test('removeDir: a missing folder is fine, and other errors are not retried', () => {
  removeDir(path.join(os.tmpdir(), 'rapia-removedir-missing-0000'));
  assert.throws(() => removeDir('\0bad', { ms: 5000 }), (e) => e.code === 'ERR_INVALID_ARG_VALUE' || e.code === 'ERR_INVALID_ARG_TYPE');
});
