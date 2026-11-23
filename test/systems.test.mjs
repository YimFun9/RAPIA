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
  // M10: sid and client added; review 2 (P-1): env added; review 5 (O1): confirmed added
  assert.deepEqual(PROTECTED_FIELDS, ['url', 'readOnly', 'auth', 'cookieFile', 'extraArgs', 'sid', 'client', 'env', 'confirmed']);
  upsertSystem({ name: 'p', env: 'prd', url: 'https://p.example.invalid', client: '100', user: 'u' });
  const r = upsertSystem({ name: 'p', readOnly: false, auth: 'basic', extraArgs: ['--block-free-sql'], env: 'dev' });
  assert.equal(r.system.readOnly, true); assert.equal(r.system.auth, 'saml'); assert.deepEqual(r.system.extraArgs, []);
  assert.equal(r.system.env, 'prd'); assert.deepEqual(r.changed, []);
  assert.equal(upsertSystem({ name: 'p', readOnly: false }, { allowProtected: true }).system.readOnly, false);
  assert.equal(upsertSystem({ name: 'p', env: 'qa' }, { allowProtected: true }).system.env, 'qa');
  // A new system may still set it.
  assert.equal(upsertSystem({ name: 'n', env: 'qa', url: 'https://n.example.invalid', client: '100', user: 'u' }).system.env, 'qa');
});
test('review 2 (M-9): new names and renames refuse command characters; an existing name is left alone', async () => {
  const { nameProblems, renameSystem, nameInCommand, nameNote } = await import('../src/systems.mjs');
  const base = { url: 'https://n.example.invalid', client: '100', user: 'u' };
  for (const bad of ['QA$(x)', 'a"b', 'a`b', 'a%b', 'a;b', 'a|b', 'a&b', 'a<b', 'a>b', 'a\u0001b']) {
    assert.throws(() => upsertSystem({ name: bad, ...base }), /이름에 쓸 수 없는 문자가 있습니다: /, JSON.stringify(bad));
    assert.match(nameProblems(bad)[0], /^이름에 쓸 수 없는 문자가 있습니다: /);
  }
  assert.equal(nameProblems('a$b;c$')[0], '이름에 쓸 수 없는 문자가 있습니다: $ ;');
  assert.equal(nameProblems('a\u0001b')[0], '이름에 쓸 수 없는 문자가 있습니다: U+0001');
  assert.equal(listSystems().length, 0);
  const ok = upsertSystem({ name: 'ACME QA (100)', ...base }).system;
  assert.throws(() => renameSystem(ok.id, 'x$y'), /이름에 쓸 수 없는 문자가 있습니다/);
  // A legacy name (written before the rule) still updates, and suggested commands carry a placeholder for it.
  const file = dataPath('systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.systems[0].name = 'old$name';
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal(upsertSystem({ name: 'old$name', customer: 'c' }).system.customer, 'c');
  assert.equal(nameInCommand('old$name'), '<이름>'); assert.equal(nameNote('old$name'), ' (이름은 rapia system list에서 확인)');
  assert.equal(nameInCommand('ACME QA'), 'ACME QA'); assert.equal(nameNote('ACME QA'), '');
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
  assert.deepEqual(importSystems(data), { added: ['e'], updated: [], badNames: [] }); assert.equal(findSystem('e').readOnly, false);
  assert.deepEqual(importSystems(data), { added: [], updated: ['e'], badNames: [] }); assert.throws(() => importSystems({ systems: [] }));
});

test('a name made only of digits is invalid, and findSystemByName never reads a number as a list position', () => {
  assert.ok(validateSystem({ name: '2', env: 'dev', url: 'https://d.example.invalid', client: '100', auth: 'saml', user: 'u', readOnly: false, extraArgs: [] }).some((p) => p.includes('이름을 숫자만으로 지을 수 없습니다')));
  assert.throws(() => upsertSystem({ name: '12', url: 'https://d.example.invalid', client: '100', user: 'u' }), /숫자만으로/);
  upsertSystem({ name: 'Alpha', url: 'https://d.example.invalid', client: '100', user: 'u' });
  assert.equal(findSystemByName('1'), null);
  assert.equal(findSystemByName('  alpha ').name, 'Alpha');
});

// I8: the deny-list (forbiddenExtraArgs) became an allow-list (rejectedExtraArgs). Every spelling the old tests
// pinned as forbidden is still rejected; underscores in values stay values.
test('every spelling the old deny-list caught is rejected by the allow-list', async () => {
  const { rejectedExtraArgs } = await import('../src/systems.mjs');
  for (const bad of ['--READ-ONLY=false', '-read-only', '--Url=x', '-url', '-Saml-user', '-mode', '-u', '-p', '-s', '--read_only=false', '--allowed_ops',
    '-read_only', '--Allowed_Ops=CRUD', '--saml_user', '--enable_transports', '--call-timeout=5', '-call-timeout', '--CALL_TIMEOUT=1', '-call_timeout']) {
    assert.deepEqual(rejectedExtraArgs([bad]), [bad], bad);
  }
  assert.deepEqual(rejectedExtraArgs(['--allowed-packages', 'Z_PKG*', '--block-free-sql', '--disallowed-ops', 'CA', '--allowed_packages', 'Z*']), []);
  assert.deepEqual(rejectedExtraArgs(['--allowed-packages=_S*', '--allowed_packages', '_U_']), []);
  assert.deepEqual(rejectedExtraArgs(['--allowed-packages=--url_x']), ['--allowed-packages=--url_x']);
});

// --- Final review: I8 (allow-list) ---

test('I8: rejectedExtraArgs accepts only --allowed-packages <v>, --block-free-sql and --disallowed-ops <letters>', async () => {
  const { rejectedExtraArgs } = await import('../src/systems.mjs');
  for (const ok of [[], ['--allowed-packages', 'Z*'], ['--allowed-packages=Z_PKG*'], ['--block-free-sql'], ['--disallowed-ops', 'CA'], ['--disallowed-ops=cu'],
    ['--Allowed_Packages', '$TMP', '--BLOCK_FREE_SQL', '--disallowed_ops=X'], ['--allowed-packages', '_S*', '--disallowed-ops', 'D', '--disallowed-ops', 'A']]) {
    assert.deepEqual(rejectedExtraArgs(ok), [], ok.join(' '));
  }
  const cases = [
    [['--verbose'], ['--verbose']], [['--transport', 'http-streamable'], ['--transport', 'http-streamable']],
    [['--feature-transport', 'on'], ['--feature-transport', 'on']], [['-vs', 'x'], ['-vs', 'x']], [['search'], ['search']],
    [['--allowed-packages'], ['--allowed-packages']], [['--allowed-packages', '--block-free-sql'], ['--allowed-packages']],
    [['--allowed-packages=-x'], ['--allowed-packages=-x']], [['--allowed-packages='], ['--allowed-packages=']],
    [['--disallowed-ops', 'D1'], ['--disallowed-ops', 'D1']], [['--disallowed-ops=C!'], ['--disallowed-ops=C!']], [['--disallowed-ops'], ['--disallowed-ops']],
    [['--block-free-sql=false'], ['--block-free-sql=false']], [['-allowed-packages', 'Z'], ['-allowed-packages', 'Z']],
    [['--read-only=false'], ['--read-only=false']], [['--url', 'x'], ['--url', 'x']], [['--enable-transports'], ['--enable-transports']],
  ];
  for (const [args, bad] of cases) assert.deepEqual(rejectedExtraArgs(args), bad, args.join(' '));
});

test('I8: validateSystem uses the allow-list message', () => {
  const base = { id: 'x', name: 'n', customer: '', env: 'dev', url: 'https://n.example.invalid', client: '100', sid: '', language: '', auth: 'saml', user: 'u', cookieFile: '', readOnly: false };
  assert.deepEqual(validateSystem({ ...base, extraArgs: ['--verbose', '--block-free-sql'] }),
    ['허용되지 않는 추가 옵션입니다: --verbose. 쓸 수 있는 옵션: --allowed-packages <패키지>, --block-free-sql, --disallowed-ops <글자>']);
});

const sysBase = { name: 'o', url: 'https://o.example.invalid', client: '100', user: 'u@example.invalid' };
test('cts owner: sapUser is optional, stored upper-case, not protected and validated in shape', () => {
  const a = upsertSystem(sysBase).system;
  assert.equal('sapUser' in a, false); assert.deepEqual(validateSystem(a), []);
  const b = upsertSystem({ name: 'o', sapUser: ' cb0000000001 ' });
  assert.deepEqual(b.changed, ['sapUser']); assert.equal(b.system.sapUser, 'CB0000000001');
  assert.equal(findSystem('o').sapUser, 'CB0000000001');
  assert.equal(PROTECTED_FIELDS.includes('sapUser'), false);
  assert.equal(upsertSystem({ ...sysBase, name: 'o2', sapUser: 'dev_1' }).system.sapUser, 'DEV_1');
  for (const bad of ['a b', 'x'.repeat(13), 'u@example.invalid', '-x', 5]) {
    assert.ok(validateSystem({ ...a, sapUser: bad }).includes('SAP 사용자 ID는 비우거나 영문, 숫자, 밑줄로 된 12자 이내여야 합니다.'), String(bad));
  }
  assert.throws(() => upsertSystem({ name: 'o', sapUser: 'not valid!' }), /SAP 사용자 ID/);
  assert.equal(findSystem('o').sapUser, 'CB0000000001');
  for (const ok of ['', 'A', 'x'.repeat(12), 'Ab_9']) assert.deepEqual(validateSystem({ ...a, sapUser: ok }), [], ok);
});
test('cts owner: export and import carry sapUser', () => {
  upsertSystem({ ...sysBase, sapUser: 'CB0000000001' });
  const data = exportSystems();
  assert.equal(data.systems[0].sapUser, 'CB0000000001');
  fs.rmSync(dataPath('systems.json'));
  importSystems(JSON.parse(JSON.stringify(data)));
  assert.equal(findSystem('o').sapUser, 'CB0000000001');
});

const TARGET_MESSAGE = 'CTS 대상은 비우거나 따옴표, 꺾쇠, 제어 문자 없이 30자 이내여야 합니다.';
test('cts target: transportTarget is optional, stored trimmed as given, not protected and validated in shape', () => {
  const a = upsertSystem(sysBase).system;
  assert.equal('transportTarget' in a, false); assert.deepEqual(validateSystem(a), []);
  const b = upsertSystem({ name: 'o', transportTarget: '  /xxx_ATO/ ' });
  assert.deepEqual(b.changed, ['transportTarget']); assert.equal(b.system.transportTarget, '/xxx_ATO/');
  assert.equal(findSystem('o').transportTarget, '/xxx_ATO/');
  assert.equal(PROTECTED_FIELDS.includes('transportTarget'), false);
  assert.equal(upsertSystem({ ...sysBase, name: 'o2', transportTarget: '/YYY_ATO/' }).system.transportTarget, '/YYY_ATO/');
  for (const bad of ['x'.repeat(31), 'a"b', "a'b", 'a<b', 'a>b', 'a\nb', 'a\tb', 'a\u007fb', 5]) {
    assert.ok(validateSystem({ ...a, transportTarget: bad }).includes(TARGET_MESSAGE), JSON.stringify(bad));
  }
  assert.throws(() => upsertSystem({ name: 'o', transportTarget: '<x>' }), /CTS 대상은/);
  assert.equal(findSystem('o').transportTarget, '/xxx_ATO/');
  for (const ok of ['', 'A', 'x'.repeat(30), '/XXX_ATO/', 'ABC.100']) assert.deepEqual(validateSystem({ ...a, transportTarget: ok }), [], ok);
  // An empty value clears it.
  assert.equal(upsertSystem({ name: 'o', transportTarget: '' }).system.transportTarget, '');
});
test('cts target: export and import carry transportTarget', () => {
  upsertSystem({ ...sysBase, transportTarget: '/XXX_ATO/' });
  const data = exportSystems();
  assert.equal(data.systems[0].transportTarget, '/XXX_ATO/');
  fs.rmSync(dataPath('systems.json'));
  importSystems(JSON.parse(JSON.stringify(data)));
  assert.equal(findSystem('o').transportTarget, '/XXX_ATO/');
});

const SC_MESSAGE = '소프트웨어 컴포넌트는 비우거나 영문, 숫자, 밑줄, 슬래시로 된 30자 이내여야 합니다.';
test('software component: softwareComponent is optional, stored upper-case, not protected and validated in shape', () => {
  const a = upsertSystem(sysBase).system;
  assert.equal('softwareComponent' in a, false); assert.deepEqual(validateSystem(a), []);
  const b = upsertSystem({ name: 'o', softwareComponent: ' zcustom_development ' });
  assert.deepEqual(b.changed, ['softwareComponent']); assert.equal(b.system.softwareComponent, 'ZCUSTOM_DEVELOPMENT');
  assert.equal(findSystem('o').softwareComponent, 'ZCUSTOM_DEVELOPMENT');
  assert.equal(PROTECTED_FIELDS.includes('softwareComponent'), false);
  assert.equal(upsertSystem({ ...sysBase, name: 'o2', softwareComponent: '/abc/sc_1' }).system.softwareComponent, '/ABC/SC_1');
  for (const bad of ['x'.repeat(31), 'a b', 'a-b', 'a.b', 'a"b', 'a\nb', 5]) {
    assert.ok(validateSystem({ ...a, softwareComponent: bad }).includes(SC_MESSAGE), JSON.stringify(bad));
  }
  assert.throws(() => upsertSystem({ name: 'o', softwareComponent: 'not valid!' }), /소프트웨어 컴포넌트는/);
  assert.equal(findSystem('o').softwareComponent, 'ZCUSTOM_DEVELOPMENT');
  for (const ok of ['', 'A', 'x'.repeat(30), 'HOME', '/ABC/X_1']) assert.deepEqual(validateSystem({ ...a, softwareComponent: ok }), [], ok);
  // An empty value clears it.
  assert.equal(upsertSystem({ name: 'o', softwareComponent: '' }).system.softwareComponent, '');
});
test('software component: export and import carry softwareComponent', () => {
  upsertSystem({ ...sysBase, softwareComponent: 'ZCUSTOM_DEVELOPMENT' });
  const data = exportSystems();
  assert.equal(data.systems[0].softwareComponent, 'ZCUSTOM_DEVELOPMENT');
  fs.rmSync(dataPath('systems.json'));
  importSystems(JSON.parse(JSON.stringify(data)));
  assert.equal(findSystem('o').softwareComponent, 'ZCUSTOM_DEVELOPMENT');
});

test('review 5 O1: confirmed is protected; a record without it counts as confirmed; import shows a real change only', async () => {
  const { isConfirmed, isWritableRecord, previewImport } = await import('../src/systems.mjs');
  assert.ok(PROTECTED_FIELDS.includes('confirmed'));
  const base = { url: 'https://c.example.invalid', client: '100', user: 'u@example.invalid' };
  const t = upsertSystem({ name: 'tool', ...base, confirmed: true }).system;
  assert.equal(t.confirmed, false); assert.equal(isWritableRecord(t), false);
  assert.equal(upsertSystem({ name: 'tool', confirmed: true }).system.confirmed, false);
  const term = upsertSystem({ name: 'term', ...base }, { allowProtected: true }).system;
  assert.equal(term.confirmed, true); assert.equal(isWritableRecord(term), true);
  assert.equal(isConfirmed({ name: 'old' }), true);
  assert.deepEqual(validateSystem({ ...term, confirmed: 'yes' }).includes('확인 여부는 true 또는 false여야 합니다'), true);
  // Import: an existing unconfirmed system that the file marks confirmed is a change shown for the per-system yes.
  const items = previewImport({ rapiaExport: 1, systems: [{ ...t, confirmed: true }, { ...term, confirmed: undefined }] });
  assert.ok(items[0].changes.some((c) => c.field === 'confirmed'));
  assert.equal(items[1].changes.some((c) => c.field === 'confirmed'), false);
});

test('final round N2: lookalike names ignore format characters; new names refuse format and control characters', async () => {
  const { findSimilarSystem, nameCharProblems } = await import('../src/systems.mjs');
  upsertSystem({ name: '에이크미 운영', url: 'https://c.example.invalid', client: '100', user: 'u' }, { allowProtected: true });
  assert.equal(findSimilarSystem('에이크미​ 운영').name, '에이크미 운영');
  for (const ch of ['​', '‮', '﻿', '\u0085']) {
    assert.match(nameCharProblems(`a${ch}b`)[0] ?? '', /^이름에 쓸 수 없는 문자가 있습니다: U\+/, JSON.stringify(ch));
  }
  assert.throws(() => upsertSystem({ name: 'x​y', url: 'https://c.example.invalid', client: '100', user: 'u' }), /이름에 쓸 수 없는 문자가 있습니다: U\+200B/);
});
