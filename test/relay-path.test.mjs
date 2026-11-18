// C: the relay writes the shim at session start; rapia_status names it and says whether its folder is on PATH.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { harness, cleanupHarnesses, text } from '../test-support/harness.mjs';
import { shimDir, shimCommand, pluginCommand } from '../src/shim.mjs';

afterEach(cleanupHarnesses);

test('C: session start writes the shim; rapia_status shows it and PATH not registered with the setup command', async () => {
  const h = await harness({}, { env: { PATH: '/usr/bin', Path: undefined } });
  await h.init();
  assert.ok(fs.existsSync(path.join(shimDir(), 'rapia.cmd'))); assert.ok(fs.existsSync(path.join(shimDir(), 'rapia')));
  const t = text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.ok(t.includes(`터미널 명령: ${shimCommand()}`), t);
  assert.ok(t.includes(`PATH 등록: 안 됨 (터미널에서 "${shimCommand()}" setup path)`), t);
});

test('C: rapia_status says PATH registered when the shim folder is on the relay PATH', async () => {
  const home = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'rapia-relay-path-'));
  const dir = path.join(home, 'bin');
  const h = await harness({}, { home, env: { PATH: `/usr/bin${path.delimiter}${dir}`, Path: undefined } });
  await h.init();
  const t = text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.ok(t.includes('PATH 등록: 됨'), t);
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('C: without a shim rapia_status falls back to the plugin command', async () => {
  const h = await harness({}, { env: { PATH: '/usr/bin', Path: undefined } });
  // A file where the folder should be: the shim cannot be written, and the relay still answers.
  fs.mkdirSync(h.home, { recursive: true });
  fs.writeFileSync(path.join(h.home, 'bin'), 'x');
  await h.init();
  const t = text(await h.call('tools/call', { name: 'rapia_status', arguments: {} }));
  assert.ok(t.includes(`터미널 명령: ${pluginCommand()}`), t);
  assert.ok(h.events().some((e) => e.type === 'shim_error'));
});
