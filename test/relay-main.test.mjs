import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Starts the relay file, writes one initialize line, ends stdin and collects stdout until the process exits. */
function initializeThrough(relayFile, home) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [relayFile], { env: { ...process.env, RAPIA_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out }));
    p.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  });
}

test('I10: the relay answers initialize when started through a directory junction or symbolic link', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-link-'));
  try {
    const link = path.join(tmp, 'rapia-link');
    try {
      fs.symlinkSync(ROOT, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (e) {
      t.skip(`this platform refused to create a directory link (${e.code})`);
      return;
    }
    const home = path.join(tmp, 'home');
    for (const file of [path.join(ROOT, 'src', 'relay.mjs'), path.join(link, 'src', 'relay.mjs')]) {
      const r = await initializeThrough(file, home);
      const first = JSON.parse(r.out.split('\n')[0]);
      assert.equal(first.id, 1, file); assert.equal(first.result.serverInfo.name, 'rapia', file);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('I10: relay.mjs and cli.mjs share one direct-run check by real path', () => {
  for (const f of ['relay.mjs', 'cli.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
    assert.match(src, /from '\.\/is-main\.mjs'/, f);
  }
});

test('M8: the relay side does not load the doctor module; keptVspVersion lives in the vsp manager', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'vsp-tool.mjs'), 'utf8');
  assert.equal(/doctor\.mjs/.test(src), false);
  assert.equal(typeof (await import('../src/vsp-manager.mjs')).keptVspVersion, 'function');
});
