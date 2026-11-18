// A system renamed with rapia system edit still connects with its stored password; the old name no longer resolves.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { runCli } from '../src/cli.mjs';
import { harness, cleanupHarnesses, text } from '../test-support/harness.mjs';
import { ttyIo } from '../test-support/cli-io.mjs';

afterEach(cleanupHarnesses);

test('B: after a rename the system connects with its stored password under the new name only', async () => {
  const h = await harness(); await h.init();
  h.addSystem({ name: 'before rename', sid: 'abc', client: '080' }, 'Pw-Keep');
  assert.equal(await runCli(['system', 'edit', 'before rename'], ttyIo(['1', 'after rename', ''])), 0);
  const old = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'before rename' } });
  assert.equal(old.result.isError, true);
  assert.equal(h.spawnCount, 0);
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'after rename' } });
  assert.match(text(r), /after rename 연결됨 · ABC\/080 · 쓰기 가능/);
  assert.equal(h.spawnCount, 1);
});
