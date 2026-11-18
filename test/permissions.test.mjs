import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migratePermissions } from '../src/permissions.mjs';
import { runCli } from '../src/cli.mjs';
import { fakeIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
let setFile;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-perm-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
  setFile = path.join(tmp, 'settings.json');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

test('migratePermissions adds new names next to the old ones and does not mutate the input', () => {
  const s = { permissions: { allow: ['mcp__abap-adt__GetSource', 'Bash(ls:*)', 'mcp__abap-adt__SearchObject', 'mcp__plugin_rapia_sap__SearchObject'], deny: ['mcp__abap-adt__DeleteObject'] } };
  const r = migratePermissions(s);
  assert.deepEqual(r.added, ['mcp__plugin_rapia_sap__GetSource', 'mcp__plugin_rapia_sap__DeleteObject']);
  assert.ok(r.settings.permissions.allow.includes('mcp__abap-adt__GetSource')); assert.ok(r.settings.permissions.allow.includes('mcp__plugin_rapia_sap__GetSource'));
  assert.ok(r.settings.permissions.deny.includes('mcp__plugin_rapia_sap__DeleteObject')); assert.equal(s.permissions.allow.length, 4);
});

test('migratePermissions keeps a parenthesised suffix, handles ask, and tolerates odd shapes', () => {
  const r = migratePermissions({ permissions: { ask: ['mcp__abap-adt__GetSource(*)'], allow: 'nope', deny: [7, null] } });
  assert.deepEqual(r.added, ['mcp__plugin_rapia_sap__GetSource(*)']);
  assert.deepEqual(r.settings.permissions.ask, ['mcp__abap-adt__GetSource(*)', 'mcp__plugin_rapia_sap__GetSource(*)']);
  assert.deepEqual(migratePermissions({}).added, []); assert.deepEqual(migratePermissions(null).added, []);
  assert.deepEqual(migratePermissions({ permissions: { allow: ['mcp__abap-adt__X'] } }, 'p', 's').added, ['mcp__plugin_p_s__X']);
});

test('permissions migrate is a dry run unless --apply, and --apply keeps a .bak', async () => {
  fs.writeFileSync(setFile, JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource'] } })); const before = fs.readFileSync(setFile, 'utf8');
  const io = fakeIo([]); assert.equal(await runCli(['permissions', 'migrate', setFile], io), 0); assert.equal(fs.readFileSync(setFile, 'utf8'), before); assert.match(io.text(), /미리 보기/);
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], fakeIo([])), 0);
  assert.ok(JSON.parse(fs.readFileSync(setFile, 'utf8')).permissions.allow.includes('mcp__plugin_rapia_sap__GetSource')); assert.equal(fs.readFileSync(setFile + '.bak', 'utf8'), before);
});

test('--apply never overwrites an earlier backup and keeps the indentation style', async () => {
  const original = JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource(*)'] } }, null, 4) + '\n';
  fs.writeFileSync(setFile, original); fs.writeFileSync(setFile + '.bak', 'older');
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], fakeIo([])), 0);
  assert.equal(fs.readFileSync(setFile + '.bak', 'utf8'), 'older'); assert.equal(fs.readFileSync(setFile + '.bak2', 'utf8'), original);
  const text = fs.readFileSync(setFile, 'utf8');
  assert.match(text, /\n {4}"permissions"/); assert.ok(text.endsWith('\n'));
  assert.ok(JSON.parse(text).permissions.allow.includes('mcp__plugin_rapia_sap__GetSource(*)'));
});

test('a missing or invalid settings file prints an error, returns 1 and writes nothing', async () => {
  const missing = fakeIo([]);
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], missing), 1);
  assert.equal(fs.existsSync(setFile), false); assert.equal(fs.existsSync(setFile + '.bak'), false);
  fs.writeFileSync(setFile, '{ not json');
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], fakeIo([])), 1);
  assert.equal(fs.readFileSync(setFile, 'utf8'), '{ not json'); assert.equal(fs.existsSync(setFile + '.bak'), false);
});

test('nothing to add writes nothing even with --apply', async () => {
  fs.writeFileSync(setFile, JSON.stringify({ permissions: { allow: ['Bash(ls:*)'] } }));
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], fakeIo([])), 0);
  assert.equal(fs.existsSync(setFile + '.bak'), false);
});

const withNoLeftovers = () => fs.readdirSync(tmp).filter((f) => f.endsWith('.tmp'));

test('a BOM file migrates and keeps its BOM', async () => {
  const text = '﻿' + JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource'] } }, null, 2) + '\n';
  fs.writeFileSync(setFile, text, 'utf8');
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], fakeIo([])), 0);
  const out = fs.readFileSync(setFile, 'utf8');
  assert.equal(out.charCodeAt(0), 0xFEFF);
  assert.ok(JSON.parse(out.slice(1)).permissions.allow.includes('mcp__plugin_rapia_sap__GetSource'));
});

test('a CRLF file stays CRLF and no temp file is left behind', async () => {
  const text = JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource'] } }, null, 2).replace(/\n/g, '\r\n') + '\r\n';
  fs.writeFileSync(setFile, text, 'utf8');
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], fakeIo([])), 0);
  const out = fs.readFileSync(setFile, 'utf8');
  assert.equal(/[^\r]\n/.test(out), false); assert.ok(out.includes('\r\n'));
  assert.deepEqual(withNoLeftovers(), []);
});

test('a failing write leaves the original byte-identical and no temp file (injected deps.fs)', async () => {
  const text = JSON.stringify({ permissions: { allow: ['mcp__abap-adt__GetSource'] } }) + '\n';
  fs.writeFileSync(setFile, text, 'utf8');
  const failing = { ...fs, writeFileSync: (f, ...rest) => { if (String(f).endsWith('.tmp')) { fs.writeFileSync(f, 'partial'); throw new Error('disk full'); } return fs.writeFileSync(f, ...rest); } };
  const io = fakeIo([]);
  assert.equal(await runCli(['permissions', 'migrate', setFile, '--apply'], io, { fs: failing }), 1);
  assert.equal(fs.readFileSync(setFile, 'utf8'), text); assert.deepEqual(withNoLeftovers(), []);
});
