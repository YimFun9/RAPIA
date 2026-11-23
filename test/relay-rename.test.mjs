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

test('review 2: a rename while connected shows the current name in status, the list and the cookie expiry message', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { tempDir } = await import('../test-support/harness.mjs');
  const cookieFile = path.join(tempDir('rapia-rename-'), 'c.txt');
  fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n');
  const h = await harness({ FAKE_VSP_MODE: 'expired-after-probe' }); await h.init();
  h.addSystem({ name: 'old name', auth: 'cookie', cookieFile, readOnly: false }, null);
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'old name' } })), /old name 연결됨/);
  assert.equal(await runCli(['system', 'edit', 'old name'], ttyIo(['1', 'new name', ''])), 0);
  assert.ok(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })).split('\n').includes('현재 시스템: new name'));
  assert.ok(text(await h.call('tools/call', { name: 'rapia_systems', arguments: {} })).split('\n').includes('현재: new name'));
  const r = await h.call('tools/call', { name: 'GetSource', arguments: {} });
  assert.ok(text(r).includes('rapia system cookie "new name"'), text(r));
});

test('review 2 (R7): connecting a cookie system with expired or missing cookies tells how to get new ones and counts nothing', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { tempDir } = await import('../test-support/harness.mjs');
  const dir = tempDir('rapia-r7-');
  const cookieFile = path.join(dir, 'c.txt');
  fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n');
  const h = await harness({ FAKE_VSP_MODE: 'probe-fail' }); await h.init();
  h.addSystem({ name: 'c', auth: 'cookie', cookieFile, readOnly: false }, null);
  const r = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'c' } });
  assert.equal(r.result.isError, true);
  assert.equal(text(r), `쿠키가 만료됐습니다. 브라우저에서 이 시스템에 로그인하고 쿠키 확장 프로그램의 Copy를 누른 뒤, 터미널에서 rapia system cookie "c"을 실행하고 다시 연결하세요. 브라우저에 로그인해 두지 않았다면 rapia system login "c"으로 로그인해도 됩니다. (쿠키 파일: ${cookieFile})`);
  h.childEnv.FAKE_VSP_PROBE_TEXT = 'search failed: 401 Unauthorized';
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'c' } })), /^쿠키가 만료됐습니다/);
  // Not counted: cookie systems never are.
  assert.equal(h.events().some((e) => e.type === 'connect_failed' && e.authFailure === true), false);
  fs.rmSync(cookieFile);
  const spawned = h.spawnCount;
  const m = await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'c' } });
  assert.equal(text(m), '쿠키 파일이 없습니다. 브라우저에서 이 시스템에 로그인하고 쿠키 확장 프로그램의 Copy를 누른 뒤 터미널에서 rapia system cookie "c"을 실행하거나, rapia system login "c"으로 로그인한 뒤 다시 연결하세요.');
  assert.equal(h.spawnCount, spawned);
  // Another failure text stays as vsp gave it.
  fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n');
  h.childEnv.FAKE_VSP_PROBE_TEXT = 'search failed: connection reset';
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'c' } })), /연결 확인 조회가 실패했습니다: search failed: connection reset/);
});

test('review 3: after a rename while connected, the write result line and the secondary lines use the current name', async () => {
  const h = await harness(); await h.init();
  h.addSystem({ name: 'main old', sid: 'abc', readOnly: false }, 'Pw-1');
  h.addSystem({ name: 'other old', url: 'https://o.example.invalid' }, 'Pw-2');
  assert.match(text(await h.call('tools/call', { name: 'rapia_connect', arguments: { system: 'main old' } })), /main old 연결됨/);
  await h.declareWork();
  assert.match(text(await h.call('tools/call', { name: 'rapia_read_other', arguments: { system: 'other old', tool: 'GetSource', arguments: {} } })), /other old/);
  assert.equal(await runCli(['system', 'edit', 'main old'], ttyIo(['1', 'main new', ''])), 0);
  assert.equal(await runCli(['system', 'edit', 'other old'], ttyIo(['1', 'other new', ''])), 0);
  const w = await h.call('tools/call', { name: 'EditSource', arguments: { name: 'ZCL_A' } });
  assert.equal(w.result.content.at(-1).text, '[RAPIA] 대상 시스템: main new (ABC/100)');
  assert.ok(text(await h.call('tools/call', { name: 'rapia_status', arguments: {} })).split('\n').includes('보조 연결: other new (100)'));
  const { secondaryLine } = await import('../src/guards.mjs');
  assert.equal(secondaryLine({ ...h.system('other new'), name: 'other old' }), '[RAPIA] 조회 시스템: other new (100) · 읽기 전용 보조 연결');
});
