import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callTimeoutSec } from '../src/connection.mjs';
import { setSetting } from '../src/store.mjs';

test('callTimeoutSec falls back to 600 for values that are not a positive number', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-conn-'));
  const saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = home;
  try {
    assert.equal(callTimeoutSec(), 600);
    for (const bad of ['abc', 0, -1, null, true, [5]]) { setSetting('callTimeoutSec', bad); assert.equal(callTimeoutSec(), 600, String(bad)); }
    setSetting('callTimeoutSec', 5); assert.equal(callTimeoutSec(), 5);
    fs.writeFileSync(path.join(home, 'settings.json'), '{broken'); assert.equal(callTimeoutSec(), 600);
  } finally {
    if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
