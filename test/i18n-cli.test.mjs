import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli, USAGE } from '../src/cli.mjs';
import { setSetting } from '../src/store.mjs';
import { findSystem, upsertSystem, normalizeEnv } from '../src/systems.mjs';
import { createLogger } from '../src/log.mjs';
import { tl } from '../src/i18n/index.mjs';
import { fakeIo, ttyIo } from '../test-support/cli-io.mjs';

const HANGUL = /[가-힣]/;

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-i18n-cli-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
  setSetting('uiLanguage', 'en');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

// `vsp status` runs against this stub, never the binary a developer's RAPIA_VSP_PATH points at.
const STUB_VSP = { env: { RAPIA_VSP_PATH: process.execPath }, runVersion: async () => '2.62.1' };

const add = (name) => upsertSystem({ name, url: 'https://e.example.invalid', client: '100', env: 'dev', auth: 'cookie', cookieFile: path.join(tmp, 'c.txt'), readOnly: true }, { allowProtected: true });

test('en: system add asks and confirms in English', async () => {
  const io = ttyIo(['acme', 'cust', 'qa', 'https://a.example.invalid', '080', 'abc', '', 'basic', 'u@example.invalid', '', '', 'Pw-1!', 'Pw-1!']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.doesNotMatch(io.text(), HANGUL);
  assert.match(io.text(), /Name/);
  assert.equal(findSystem('acme').env, 'qa');
  // Existing system: the update asks for a confirmation in English too.
  const again = ttyIo(['acme', '', '', 'https://b.example.invalid', '', '', '', '', '', '', '', 'yes', 'Pw-2!', 'Pw-2!']);
  assert.equal(await runCli(['system', 'add'], again), 0);
  assert.doesNotMatch(again.text(), HANGUL);
});

test('en: system list, edit menu, doctor, log and usage have no Hangul', async () => {
  add('acme');
  const list = ttyIo();
  assert.equal(await runCli(['system', 'list'], list), 0);
  assert.doesNotMatch(list.text(), HANGUL);

  const edit = ttyIo(['']);
  assert.equal(await runCli(['system', 'edit', '1'], edit), 0);
  assert.doesNotMatch(edit.text(), HANGUL);

  const doc = ttyIo();
  const deps = { doctor: { resolveVsp: async () => ({ error: 'none' }), runOpenwiki: async () => null } };
  await runCli(['doctor'], doc, deps);
  assert.doesNotMatch(doc.text(), HANGUL);
  assert.match(doc.text(), /\[OK\]/);

  const log = createLogger({ session: 'abcd1234', now: () => new Date(2026, 10, 17, 9, 5, 0) });
  log.event('tool_call', { system: 'acme', tool: 'WriteSource', write: true, secondary: true, blocked: true, ok: false, ms: 1200 });
  log.event('connect', { system: 'acme', auth: 'saml', readOnly: true, secondary: true });
  log.event('disconnect', { system: 'acme', secondary: true });
  log.event('auth_blocked', { system: 'acme', failures: 3 });
  log.event('expired', { system: 'acme', retried: true });
  log.event('connect_failed', { system: 'acme', authFailure: true });
  log.event('timeout', { system: 'acme', tool: 'GetSource', sec: 60 });
  log.event('vsp_update', { from: '1', to: '2', ok: false });
  const out = fakeIo();
  assert.equal(await runCli(['log', '--all'], out), 0);
  assert.doesNotMatch(out.text(), HANGUL);
  assert.match(out.text(), /write/);

  const bad = fakeIo();
  assert.equal(await runCli(['bogus'], bad), 2);
  assert.doesNotMatch(bad.text(), HANGUL);
  assert.equal(bad.text().trim(), tl('en', 'cli.usage'));
  assert.match(USAGE, HANGUL);
});

test('en: errors name the problem in English', async () => {
  const io = ttyIo();
  assert.equal(await runCli(['system', 'edit', 'nope'], io), 1);
  assert.match(io.text(), /System not found: nope/);
  assert.doesNotMatch(io.text(), HANGUL);

  const readonly = ttyIo();
  assert.equal(await runCli(['system', 'set-url', 'nope', 'https://x.example.invalid'], readonly), 1);
  assert.doesNotMatch(readonly.text(), HANGUL);

  const notTty = fakeIo();
  assert.equal(await runCli(['system', 'add'], notTty), 1);
  assert.doesNotMatch(notTty.text(), HANGUL);
});

test('en: the Korean environment words are still accepted', async () => {
  const io = ttyIo(['k1', '', '품질', 'https://k.example.invalid', '100', '', '', 'cookie', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(findSystem('k1').env, 'qa');
});

test('en: the other commands print no Hangul either', async () => {
  add('acme');
  const file = path.join(tmp, 'export.json');
  const runs = [
    [['system', 'readonly', '1', 'on'], []],
    [['system', 'options', '1'], []],
    [['system', 'options', '1', '--', '--bad'], []],
    [['system', 'options', '1', '--', '--block-free-sql'], ['yes']],
    [['system', 'unblock', '1'], ['yes']],
    [['system', 'set-url', '1', 'https://f.example.invalid'], ['yes']],
    [['system', 'cookie', '1'], ['yes', 'yes']],
    [['system', 'edit', '1'], ['3', 'qa', '13', 'on', '99', '']],
    [['system', 'export', file], []],
    [['system', 'import', file], []],
    [['system', 'import', path.join(tmp, 'missing.json')], []],
    [['tools', 'list'], []],
    [['tools', 'show-before-connect', 'on'], []],
    [['tools', 'unblock', 'Nope'], []],
    [['log', 'verbose', 'on'], []],
    [['log', 'verbose', 'off'], []],
    [['log'], []],
    [['vsp', 'status'], []],
    [['setup', 'language'], []],
    [['permissions', 'migrate', path.join(tmp, 'missing.json')], []],
    [['system', 'remove', '1'], ['yes']],
  ];
  for (const [argv, answers] of runs) {
    const io = ttyIo(answers);
    await runCli(argv, io, { clipboard: { read: async () => '', clear: async () => {} }, vsp: STUB_VSP });
    assert.doesNotMatch(io.text(), HANGUL, argv.join(' ') + '\n' + io.text());
  }
});

test('the English environment words shown in the prompt are accepted', async () => {
  assert.equal(normalizeEnv('development'), 'dev');
  assert.equal(normalizeEnv('Quality'), 'qa');
  assert.equal(normalizeEnv(' PRODUCTION '), 'prd');
  assert.equal(normalizeEnv('품질'), 'qa');
  assert.equal(normalizeEnv('DEV'), 'dev');
  const io = ttyIo(['e1', '', 'development', 'https://e.example.invalid', '100', '', '', 'cookie', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(findSystem('e1').env, 'dev');
});

test('en: system add defaults the SAP logon language to EN and labels the prompt clearly', async () => {
  const io = ttyIo(['acme', 'cust', 'qa', 'https://a.example.invalid', '080', 'abc', '', 'basic', 'u@example.invalid', '', '', 'Pw-1!', 'Pw-1!']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.match(io.text(), /SAP logon language \[EN\]:/);
  assert.equal(findSystem('acme').language, 'EN');
});

test('ko: system add still defaults the SAP logon language to KO', async () => {
  setSetting('uiLanguage', 'ko');
  const io = ttyIo(['acme', 'cust', 'qa', 'https://a.example.invalid', '080', 'abc', '', 'basic', 'u@example.invalid', '', '', 'Pw-1!', 'Pw-1!']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(findSystem('acme').language, 'KO');
});
