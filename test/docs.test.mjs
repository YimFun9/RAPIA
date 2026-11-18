import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { USAGE } from '../src/cli.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const docs = { 'README.md': read('README.md'), 'docs/spikes/2026-11-vsp.md': read('docs/spikes/2026-11-vsp.md') };

test('every rapia command in the README exists in the usage text', () => {
  const re = /\brapia (system|permissions|tools|vsp|log|doctor)(?: ([a-z][a-z-]*))?/g;
  let count = 0;
  for (const m of docs['README.md'].matchAll(re)) {
    const cmd = m[2] ? `rapia ${m[1]} ${m[2]}` : `rapia ${m[1]}`;
    assert.ok(USAGE.includes(cmd), cmd);
    count++;
  }
  assert.ok(count > 10);
});

test('the README names only tools the relay defines', () => {
  const defined = ['rapia_systems', 'rapia_connect', 'rapia_disconnect', 'rapia_status', 'rapia_system_save',
    'rapia_log', 'rapia_cts_create', 'rapia_read_other', 'rapia_vsp'];
  for (const u of docs['README.md'].match(/(?<![a-z_])rapia_[a-z_]+/g) ?? []) assert.ok(defined.includes(u), u);
});

test('the documents contain no customer host, system id or transport number', () => {
  for (const [name, text] of Object.entries(docs)) {
    for (const s of ['s4hana.cloud.sap']) assert.ok(!text.includes(s), `${name}: ${s}`);
    assert.equal(/\b[A-Z]{3}K9\d{5}\b/.test(text), false, name);
  }
});

test('no Hanja and no emoji in the documents', () => {
  for (const [name, text] of Object.entries(docs)) assert.equal(/[一-鿿\u{1F300}-\u{1FAFF}]/u.test(text), false, name);
});
