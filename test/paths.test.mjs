import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { rapiaHome, dataPath } from '../src/paths.mjs';

test('rapiaHome uses RAPIA_HOME when set', () => {
  assert.equal(rapiaHome({ RAPIA_HOME: '/tmp/x' }), '/tmp/x');
});

test('rapiaHome defaults to ~/.rapia', () => {
  assert.equal(rapiaHome({}), path.join(os.homedir(), '.rapia'));
});

test('dataPath resolves RAPIA_HOME at call time', () => {
  const prev = process.env.RAPIA_HOME;
  try {
    process.env.RAPIA_HOME = path.join(os.tmpdir(), 'rapia-a');
    assert.equal(dataPath('x', 'y.json'), path.join(os.tmpdir(), 'rapia-a', 'x', 'y.json'));
    process.env.RAPIA_HOME = path.join(os.tmpdir(), 'rapia-b');
    assert.equal(dataPath('z'), path.join(os.tmpdir(), 'rapia-b', 'z'));
  } finally {
    if (prev === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = prev;
  }
});
