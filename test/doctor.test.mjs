import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { doctorReport } from '../src/doctor.mjs';
import { runCli } from '../src/cli.mjs';
import { upsertSystem } from '../src/systems.mjs';
import { recordAuthFailure } from '../src/authguard.mjs';
import { setSetting } from '../src/store.mjs';
import { fakeIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-doc-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

test('doctor lists a saml system that has no password and a blocked system', async () => {
  upsertSystem({ name: 'nopw', url: 'https://n.example.invalid', client: '100', user: 'u' });
  const b = upsertSystem({ name: 'blk', url: 'https://k.example.invalid', client: '100', user: 'u' }).system; recordAuthFailure(b.id); recordAuthFailure(b.id);
  const r = await doctorReport({ resolveVsp: async () => ({ error: 'vsp가 설치돼 있지 않습니다.' }), runOpenwiki: () => null, latestOpenwiki: () => null });
  assert.ok(r.lines.some((l) => l.includes('nopw'))); assert.ok(r.lines.some((l) => l.includes('blk'))); assert.ok(r.lines.some((l) => l.includes('설치 안 됨(선택 기능)'))); assert.equal(r.ok, true);
});

test('doctor reports an available openwiki update', async () => {
  const r = await doctorReport({ resolveVsp: async () => ({ path: 'v', version: '2.62.1', managed: true }), runOpenwiki: () => '0.8.0', latestOpenwiki: () => '0.9.0' });
  assert.ok(r.lines.some((l) => l.includes('npm install -g openwiki@latest')));
});

test('doctor reports missing cookie files, unblocked tools and the secret round trip, and leaves no test secret behind', async () => {
  upsertSystem({ name: 'ck', auth: 'cookie', cookieFile: path.join(tmp, 'none.txt'), url: 'https://c.example.invalid', client: '100' }, { allowProtected: true });
  setSetting('unblockedTools', ['CloneObject']);
  const r = await doctorReport({ resolveVsp: async () => ({ error: 'x' }), runOpenwiki: () => null, latestOpenwiki: () => null });
  assert.ok(r.lines.some((l) => l.includes('쿠키 파일이 없는') && l.includes('ck')));
  assert.ok(r.lines.some((l) => l.includes('CloneObject')));
  assert.ok(r.lines.some((l) => l.includes('왕복 시험 통과')));
  const secrets = path.join(process.env.RAPIA_HOME, 'secrets');
  assert.deepEqual(fs.existsSync(secrets) ? fs.readdirSync(secrets) : [], []);
});

test('doctor never throws: a failing sub-check becomes a line, a bad Node version fails ok', async () => {
  const r = await doctorReport({
    nodeVersion: '18.0.0',
    resolveVsp: async () => { throw new Error('boom'); },
    runOpenwiki: () => { throw new Error('nope'); },
    latestOpenwiki: () => null,
  });
  assert.ok(r.lines.some((l) => l.includes('vsp') && l.includes('boom')));
  assert.ok(r.lines.some((l) => l.includes('설치 안 됨(선택 기능)')));
  assert.equal(r.ok, false);
});

test('rapia doctor prints the lines and returns 1 when not ok', async () => {
  const io = fakeIo([]);
  assert.equal(await runCli(['doctor'], io, { doctor: { nodeVersion: '18.0.0', resolveVsp: async () => ({ error: 'x' }), runOpenwiki: () => null, latestOpenwiki: () => null } }), 1);
  assert.match(io.text(), /Node v18\.0\.0/);
  const ok = fakeIo([]);
  assert.equal(await runCli(['doctor'], ok, { doctor: { resolveVsp: async () => ({ error: 'x' }), runOpenwiki: () => null, latestOpenwiki: () => null } }), 0);
});
