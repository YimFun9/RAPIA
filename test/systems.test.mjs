import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataPath } from '../src/paths.mjs';
import {
  PROTECTED_FIELDS, listSystems, findSystem, upsertSystem, removeSystem,
  validateSystem, maskUser, describeSystem, exportSystems, importSystems, findSystemByName,
} from '../src/systems.mjs';

let saved;
test.beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  process.env.RAPIA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-sys-'));
});
test.afterEach(() => {
  fs.rmSync(process.env.RAPIA_HOME, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

test('upsert creates with defaults: prd is read-only, dev is not', () => {
  const a = upsertSystem({ name: 'acme (prd)', env: 'prd', url: 'https://a.example.invalid/', client: '100', user: 'u@example.invalid' });
  assert.equal(a.created, true); assert.equal(a.system.readOnly, true); assert.equal(a.system.url, 'https://a.example.invalid');
  assert.equal(a.system.auth, 'saml'); assert.match(a.system.id, /^[0-9a-f]{8}$/); assert.deepEqual(a.system.extraArgs, []);
  assert.equal(upsertSystem({ name: 'acme (dev)', url: 'https://d.example.invalid', client: '080', user: 'u' }).system.readOnly, false);
});
test('upsert by same name (case and spaces ignored) updates in place, keeps id, reports changed fields', () => {
  const a = upsertSystem({ name: 'Acme (dev)', url: 'https://d.example.invalid', client: '080', user: 'u1' });
  const b = upsertSystem({ name: '  acme (DEV) ', user: 'u2', client: '080' });
  assert.equal(b.created, false); assert.equal(b.system.id, a.system.id); assert.deepEqual(b.changed, ['user']); assert.equal(listSystems().length, 1);
});
test('protected fields cannot be changed on update without allowProtected', () => {
  assert.deepEqual(PROTECTED_FIELDS, ['url', 'readOnly', 'auth', 'cookieFile', 'extraArgs', 'sid', 'client']); // M10: sid and client added
  upsertSystem({ name: 'p', env: 'prd', url: 'https://p.example.invalid', client: '100', user: 'u' });
  const r = upsertSystem({ name: 'p', readOnly: false, auth: 'basic', extraArgs: ['--block-free-sql'] });
  assert.equal(r.system.readOnly, true); assert.equal(r.system.auth, 'saml'); assert.deepEqual(r.system.extraArgs, []);
  assert.equal(upsertSystem({ name: 'p', readOnly: false }, { allowProtected: true }).system.readOnly, false);
});
test('create ignores readOnly, extraArgs, cookieFile; cookie create needs allowProtected', () => {
  const input = { name: 'c', url: 'https://c.example.invalid', client: '100', auth: 'cookie', cookieFile: '/tmp/c.txt', env: 'qa' };
  assert.throws(() => upsertSystem(input), /쿠키 방식 시스템은 터미널에서만 등록할 수 있습니다/);
  assert.equal(listSystems().length, 0);
  const r = upsertSystem(input, { allowProtected: true });
  assert.equal(r.system.auth, 'cookie'); assert.equal(r.system.cookieFile, '/tmp/c.txt'); assert.equal(r.system.readOnly, true);
  const d = upsertSystem({ name: 'd', url: 'https://d.example.invalid', client: '100', user: 'u', cookieFile: '/x', readOnly: false, extraArgs: ['--block-free-sql'] });
  assert.equal(d.system.cookieFile, ''); assert.equal(d.system.readOnly, false); assert.deepEqual(d.system.extraArgs, []);
});
test('url is protected on update; allowProtected changes it and reports it', () => {
  upsertSystem({ name: 'u', url: 'https://u.example.invalid', client: '100', user: 'u' });
  const a = upsertSystem({ name: 'u', url: 'https://evil.example.invalid' });
  assert.equal(a.system.url, 'https://u.example.invalid'); assert.deepEqual(a.changed, []);
  const b = upsertSystem({ name: 'u', url: 'https://new.example.invalid/' }, { allowProtected: true });
  assert.equal(b.system.url, 'https://new.example.invalid'); assert.deepEqual(b.changed, ['url']);
});
test('url with userinfo is rejected', () => {
  const base = { id: 'x', name: 'n', customer: '', env: 'dev', client: '100', sid: '', language: '', auth: 'saml', user: 'u', cookieFile: '', readOnly: false, extraArgs: [] };
  assert.equal(validateSystem({ ...base, url: 'https://me:pw@h.example.invalid' }).length, 1);
  assert.equal(validateSystem({ ...base, url: 'https://h.example.invalid/a@b' }).length, 0);
});
test('non-boolean readOnly and null extraArgs are invalid; import stores nothing', () => {
  for (const bad of ['true', 1, null]) {
    const data = { rapiaExport: 1, systems: [{ name: 'ro', url: 'https://r.example.invalid', client: '100', user: 'u', readOnly: bad }] };
    assert.throws(() => importSystems(data), /^Error: ro: /, String(bad));
    assert.equal(listSystems().length, 0);
  }
  const base = { id: 'x', name: 'n', customer: '', env: 'dev', url: 'https://n.example.invalid', client: '100', sid: '', language: '', auth: 'saml', user: 'u', cookieFile: '', readOnly: false };
  assert.equal(validateSystem({ ...base, extraArgs: null }).length, 1);
});
test('stray keys in systems.json are dropped on any save', () => {
  upsertSystem({ name: 'a', url: 'https://a.example.invalid', client: '100', user: 'u' });
  const f = dataPath('systems.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.systems[0].password = 'hunter2'; fs.writeFileSync(f, JSON.stringify(j));
  upsertSystem({ name: 'b', url: 'https://b.example.invalid', client: '100', user: 'u' });
  assert.equal(fs.readFileSync(f, 'utf8').includes('hunter2'), false);
});
test('import is atomic and the error names the failing item', () => {
  const ok = { name: 'ok', url: 'https://o.example.invalid', client: '100', user: 'u' };
  assert.throws(() => importSystems({ rapiaExport: 1, systems: [ok, { name: 'broken', url: 'http://x', client: '100', user: 'u' }] }), /^Error: broken: /);
  assert.equal(listSystems().length, 0);
  assert.throws(() => importSystems({ rapiaExport: 1, systems: [ok, { url: 'http://x' }] }), /^Error: #2: /);
});
test('findSystem by number and by name; out of range is null', () => {
  upsertSystem({ name: '가나 (dev)', url: 'https://g.example.invalid', client: '080', user: 'u' });
  assert.equal(findSystem('1').name, '가나 (dev)'); assert.equal(findSystem('가나 (DEV)').name, '가나 (dev)');
  assert.equal(findSystem('2'), null); assert.equal(findSystem('0'), null);
});
test('validateSystem reports each problem', () => {
  const p = validateSystem({ id: 'x', name: '', customer: '', env: 'dev', url: 'http://x', client: '80', sid: 'TOOLONG', language: 'KOR', auth: 'saml', user: '', cookieFile: '', readOnly: false, extraArgs: [] });
  assert.equal(p.length, 6);
});
test('extraArgs that override address, credentials, auth, mode or read-only are rejected', () => {
  const base = { id: 'x', name: 'n', customer: '', env: 'dev', url: 'https://n.example.invalid', client: '100', sid: '', language: '', auth: 'saml', user: 'u', cookieFile: '', readOnly: false };
  for (const bad of ['--url', '--password', '-p', '--saml-user', '--cookie-file', '--mode', '--read-only', '--expect', '--transport-cmd', '--allowed-ops', '--enable-transports', '--transport-choice'])
    assert.equal(validateSystem({ ...base, extraArgs: [bad, 'x'] }).length, 1, bad);
  assert.deepEqual(validateSystem({ ...base, extraArgs: ['--allowed-packages', 'Z*', '--disallowed-ops', 'D', '--block-free-sql'] }), []);
});
test('cookie auth requires cookieFile, not user', () => {
  assert.deepEqual(validateSystem({ id: 'x', name: 'c', customer: '', env: 'dev', url: 'https://c.example.invalid', client: '100', sid: '', language: '', auth: 'cookie', user: '', cookieFile: '/tmp/c.txt', readOnly: false, extraArgs: [] }), []);
});
test('upsert throws a newline-joined error and saves nothing when invalid', () => {
  assert.throws(() => upsertSystem({ name: 'bad', url: 'http://x', client: '1', user: 'u' }), /\n/);
  assert.equal(listSystems().length, 0);
});
test('maskUser', () => {
  assert.equal(maskUser('user.name@example.invalid'), 'user***@…'); assert.equal(maskUser('DEVELOPER'), 'DEVE***'); assert.equal(maskUser('abc'), 'a***');
});
test('describeSystem', () => {
  const base = { name: 'n', user: 'DEVELOPER', auth: 'saml', readOnly: true };
  assert.equal(describeSystem(base), 'n  DEVE***  읽기 전용');
  assert.equal(describeSystem({ ...base, auth: 'cookie', readOnly: false }), 'n  쿠키');
});
test('removeSystem removes and returns it', () => {
  upsertSystem({ name: 'r', url: 'https://r.example.invalid', client: '100', user: 'u' });
  assert.equal(removeSystem('r').name, 'r'); assert.equal(listSystems().length, 0);
});
test('systems.json never contains a password field', () => {
  upsertSystem({ name: 's', url: 'https://s.example.invalid', client: '100', user: 'u', password: 'secret' });
  assert.equal(fs.readFileSync(dataPath('systems.json'), 'utf8').includes('secret'), false);
});
test('export drops ids; import upserts by name including protected fields', () => {
  upsertSystem({ name: 'e', env: 'qa', url: 'https://e.example.invalid', client: '100', user: 'u' });
  const data = exportSystems(); assert.equal(data.rapiaExport, 1); assert.equal('id' in data.systems[0], false);
  removeSystem('e'); data.systems[0].readOnly = false;
  assert.deepEqual(importSystems(data), { added: ['e'], updated: [] }); assert.equal(findSystem('e').readOnly, false);
  assert.deepEqual(importSystems(data), { added: [], updated: ['e'] }); assert.throws(() => importSystems({ systems: [] }));
});

test('a name made only of digits is invalid, and findSystemByName never reads a number as a list position', () => {
  assert.ok(validateSystem({ name: '2', env: 'dev', url: 'https://d.example.invalid', client: '100', auth: 'saml', user: 'u', readOnly: false, extraArgs: [] }).some((p) => p.includes('이름을 숫자만으로 지을 수 없습니다')));
  assert.throws(() => upsertSystem({ name: '12', url: 'https://d.example.invalid', client: '100', user: 'u' }), /숫자만으로/);
  upsertSystem({ name: 'Alpha', url: 'https://d.example.invalid', client: '100', user: 'u' });
  assert.equal(findSystemByName('1'), null);
  assert.equal(findSystemByName('  alpha ').name, 'Alpha');
});

test('forbidden extra options are matched ignoring case and in their single-dash long form', async () => {
  const { forbiddenExtraArgs } = await import('../src/systems.mjs');
  const base = { id: 'x', name: 'n', customer: '', env: 'dev', url: 'https://n.example.invalid', client: '100', sid: '', language: '', auth: 'saml', user: 'u', cookieFile: '', readOnly: false };
  for (const bad of ['--READ-ONLY=false', '-read-only', '--Url=x', '-url', '-Saml-user', '-mode', '-u', '-p', '-s'])
    assert.equal(validateSystem({ ...base, extraArgs: [bad] }).length, 1, bad);
  assert.deepEqual(forbiddenExtraArgs(['--allowed-packages', 'Z*', '--READ-ONLY=false', '--block-free-sql', '-url']), ['--READ-ONLY=false', '-url']);
  assert.deepEqual(forbiddenExtraArgs(['--allowed-packages', 'Z*', '--block-free-sql', '--disallowed-ops', 'CA']), []);
  assert.deepEqual(validateSystem({ ...base, extraArgs: ['--allowed-packages', 'Z*', '--block-free-sql', '--disallowed-ops', 'CA'] }), []);
});

test('forbidden extra options are matched with _ and - as the same character', async () => {
  const { forbiddenExtraArgs } = await import('../src/systems.mjs');
  const bad = ['--read_only=false', '--allowed_ops', '-read_only', '--Allowed_Ops=CRUD', '--saml_user', '--enable_transports'];
  assert.deepEqual(forbiddenExtraArgs(bad), bad);
  assert.deepEqual(forbiddenExtraArgs(['--allowed-packages', 'Z_PKG*', '--block-free-sql', '--disallowed-ops', 'CA', '--allowed_packages', 'Z*']), []);
});

test('_ is normalised only in option names, not in values', async () => {
  const { forbiddenExtraArgs } = await import('../src/systems.mjs');
  assert.deepEqual(forbiddenExtraArgs(['--allowed-packages', '_S*']), []);
  assert.deepEqual(forbiddenExtraArgs(['--allowed-packages=_S*', '--allowed_packages', '_U_']), []);
  assert.deepEqual(forbiddenExtraArgs(['--read_only=false', '--allowed_ops']), ['--read_only=false', '--allowed_ops']);
  assert.deepEqual(forbiddenExtraArgs(['--allowed-packages=--url_x']), []);
});

test('--call-timeout is a forbidden extra option in every spelling', async () => {
  const { forbiddenExtraArgs } = await import('../src/systems.mjs');
  const bad = ['--call-timeout', '--call-timeout=5', '-call-timeout', '--CALL_TIMEOUT=1', '-call_timeout'];
  assert.deepEqual(forbiddenExtraArgs(bad), bad);
});
