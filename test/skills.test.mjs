import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { USAGE } from '../src/cli.mjs';

const names = ['connect', 'systems', 'doctor', 'cts'];
const read = (n) => fs.readFileSync(new URL(`../skills/${n}/SKILL.md`, import.meta.url), 'utf8');

for (const n of names) {
  test(`skill ${n} has frontmatter with name and description`, () => {
    assert.match(read(n), new RegExp(`^---\nname: ${n}\n`));
    assert.match(read(n), /\ndescription: .+/);
  });
}

test('systems skill forbids taking passwords in chat and names the terminal commands', () => {
  assert.match(read('systems'), /대화로 받지 않/);
  for (const c of ['system add', 'system set-password', 'system set-url', 'system import-mcp', 'system unblock']) {
    assert.ok(read('systems').includes(c), c);
  }
});

test('connect skill covers the secondary read and the login block', () => {
  assert.ok(read('connect').includes('rapia_read_other'));
  assert.match(read('connect'), /다시 시도하지/);
});

test('cts skill asks the fixed question and leaves release to the user', () => {
  const t = read('cts');
  assert.ok(t.includes('사용할 CTS가 있습니까?'));
  assert.ok(t.includes('rapia_cts_create'));
  assert.ok(t.includes('$TMP'));
  assert.match(t, /릴리즈는 사용자가 직접/);
});

test('skills reference only tools the relay defines', () => {
  const defined = ['rapia_systems', 'rapia_connect', 'rapia_disconnect', 'rapia_status', 'rapia_system_save',
    'rapia_log', 'rapia_cts_create', 'rapia_read_other', 'rapia_vsp'];
  for (const n of names) for (const u of read(n).match(/rapia_[a-z_]+/g) ?? []) assert.ok(defined.includes(u), `${n}: ${u}`);
});

test('terminal commands in skills exist in the usage text', () => {
  const re = /\brapia (system|permissions|tools|vsp|log|doctor)(?: ([a-z-]+))?/g;
  for (const n of names) {
    for (const m of read(n).matchAll(re)) {
      const cmd = m[2] ? `rapia ${m[1]} ${m[2]}` : `rapia ${m[1]}`;
      assert.ok(USAGE.includes(cmd), `${n}: ${cmd}`);
    }
  }
});

test('no Hanja and no emoji in skills', () => {
  for (const n of names) assert.equal(/[一-鿿\u{1F300}-\u{1FAFF}]/u.test(read(n)), false, n);
});
