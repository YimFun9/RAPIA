import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLaunch, EXPECT_ENABLED, TRANSPORT_CHOICE } from '../src/vsp-launch.mjs';

const base = { id: '0a1b2c3d', name: 's', customer: '', env: 'dev', url: 'https://s.example.invalid', client: '080', sid: 'abc', language: 'ko', auth: 'saml', user: 'u@example.invalid', cookieFile: '', readOnly: false, extraArgs: [] };
test('saml launch on a writable system: flags, env, and no password in args', () => {
  const l = buildLaunch(base, { vspPath: '/x/vsp', secret: 'pw!', baseEnv: { PATH: '/bin', SAP_COOKIE_FILE: '/old', VSP_X: '1' } });
  assert.equal(l.command, '/x/vsp'); assert.deepEqual(l.args.slice(0, 3), ['--mode', 'focused', '--saml-auth']);
  assert.ok(l.args.includes('--allow-transportable-edits')); assert.equal(l.args.includes('--read-only'), false);
  assert.equal(l.args[l.args.indexOf('--language') + 1], 'KO'); assert.equal(l.args[l.args.indexOf('--call-timeout') + 1], '600');
  assert.equal(l.args.join(' ').includes('pw!'), false);
  assert.equal(l.env.SAP_SAML_USER, 'u@example.invalid'); assert.equal(l.env.SAP_SAML_PASSWORD, 'pw!');
  assert.equal(l.env.SAP_URL, 'https://s.example.invalid'); assert.equal(l.env.SAP_CLIENT, '080');
  assert.equal(l.env.PATH, '/bin'); assert.equal('SAP_COOKIE_FILE' in l.env, false); assert.equal('VSP_X' in l.env, false);
});
test('transport choice is passed on writable systems when configured', { skip: !TRANSPORT_CHOICE }, () => {
  const a = buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {} }).args; assert.equal(a[a.indexOf('--transport-choice') + 1], TRANSPORT_CHOICE);
});
test('expect flag uses upper-case SID and client when enabled', { skip: !EXPECT_ENABLED }, () => {
  const a = buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {} }).args; assert.equal(a[a.indexOf('--expect') + 1], 'ABC.080');
});
test('read-only system and forceReadOnly both add --read-only and drop the write flags', () => {
  for (const l of [buildLaunch({ ...base, readOnly: true }, { vspPath: 'v', secret: 'p', baseEnv: {} }), buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {}, forceReadOnly: true })]) {
    assert.ok(l.args.includes('--read-only')); assert.equal(l.args.includes('--allow-transportable-edits'), false); assert.equal(l.args.includes('--transport-choice'), false);
  }
});
test('extraArgs are appended last', () => {
  const a = buildLaunch({ ...base, extraArgs: ['--allowed-packages', 'Z*', '--block-free-sql'] }, { vspPath: 'v', secret: 'p', baseEnv: {} }).args;
  assert.deepEqual(a.slice(-3), ['--allowed-packages', 'Z*', '--block-free-sql']);
});
test('delete is always disallowed, exactly once, on writable, read-only and secondary launches', () => {
  const ops = (l) => l.args.filter((x) => x === '--disallowed-ops').length === 1 ? l.args[l.args.indexOf('--disallowed-ops') + 1] : null;
  assert.equal(ops(buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {} })), 'D');
  assert.equal(ops(buildLaunch({ ...base, readOnly: true }, { vspPath: 'v', secret: 'p', baseEnv: {} })), 'D');
  assert.equal(ops(buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {}, forceReadOnly: true })), 'D');
});
test('a user-supplied --disallowed-ops is merged with D and cannot remove it', () => {
  const l = buildLaunch({ ...base, extraArgs: ['--disallowed-ops', 'CA', '--block-free-sql'] }, { vspPath: 'v', secret: 'p', baseEnv: {} });
  assert.equal(l.args.filter((x) => x === '--disallowed-ops').length, 1); assert.equal(l.args[l.args.indexOf('--disallowed-ops') + 1], 'DCA');
  assert.deepEqual(l.args.slice(-1), ['--block-free-sql']);
});
// I8: inputs outside the allow-list (an unknown --x, a bare trailing option) are now refused, so the merge cases use allowed ones.
test('multiple and duplicate --disallowed-ops are merged; inputs are not mutated', () => {
  const extraArgs = ['--disallowed-ops', 'CDA', '--block-free-sql', '--disallowed-ops', 'AU'];
  const sys = { ...base, extraArgs };
  const l = buildLaunch(sys, { vspPath: 'v', secret: 'p', baseEnv: {} });
  assert.equal(l.args.filter((x) => x === '--disallowed-ops').length, 1);
  assert.equal(l.args[l.args.indexOf('--disallowed-ops') + 1], 'DCAU');
  assert.deepEqual(l.args.slice(-1), ['--block-free-sql']);
  assert.deepEqual(extraArgs, ['--disallowed-ops', 'CDA', '--block-free-sql', '--disallowed-ops', 'AU']);
  assert.deepEqual(sys.extraArgs, extraArgs);
});
test('parent SAP_ and VSP_ variables are dropped case-insensitively', () => {
  const l = buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: { Sap_User: 'x', vsp_y: '1', PATH: '/bin' } });
  assert.equal('Sap_User' in l.env, false); assert.equal('vsp_y' in l.env, false); assert.equal(l.env.PATH, '/bin');
});
test('basic uses SAP_USER and SAP_PASSWORD and no --saml-auth', () => {
  const l = buildLaunch({ ...base, auth: 'basic' }, { vspPath: 'v', secret: 'p', baseEnv: {} });
  assert.equal(l.env.SAP_USER, 'u@example.invalid'); assert.equal(l.env.SAP_PASSWORD, 'p'); assert.equal(l.args.includes('--saml-auth'), false);
});
test('cookie uses SAP_COOKIE_FILE and needs no secret', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'r-')), 'c.txt'); fs.writeFileSync(f, '# Netscape HTTP Cookie File\n');
  assert.equal(buildLaunch({ ...base, auth: 'cookie', user: '', cookieFile: f }, { vspPath: 'v', secret: null, baseEnv: {} }).env.SAP_COOKIE_FILE, f);
});
test('missing secret and missing cookie file are readable errors', () => {
  assert.throws(() => buildLaunch(base, { vspPath: 'v', secret: null, baseEnv: {} }), /비번이 등록되지 않았습니다/);
  assert.throws(() => buildLaunch({ ...base, auth: 'cookie', cookieFile: '/no/such.txt' }, { vspPath: 'v', secret: null, baseEnv: {} }), /\/no\/such\.txt/);
});

const L = (extraArgs) => buildLaunch({ ...base, extraArgs }, { vspPath: 'v', secret: 'p', baseEnv: {} }).args;
const opsOf = (a) => a[a.indexOf('--disallowed-ops') + 1];
const onlyOnePair = (a) => assert.equal(a.filter((x) => /disallowed-ops/i.test(x)).length, 1);
test('every spelling of --disallowed-ops is merged into the single emitted option', () => {
  const cases = [
    [['--disallowed-ops=CA'], 'DCA'],
    [['--disallowed-ops', 'u'], 'DU'],
    [['--DISALLOWED-OPS=x'], 'DX'],
    [['--disallowed-ops=c', '--Disallowed-Ops', 'ab', '--disallowed-ops', 'C'], 'DCAB'],
  ];
  for (const [extra, want] of cases) {
    const a = L(extra);
    assert.equal(opsOf(a), want); onlyOnePair(a);
  }
});
test('a bare --disallowed-ops followed by a flag is refused (I8: an option missing its value), never read as a value', () => {
  assert.throws(() => L(['--disallowed-ops', '--block-free-sql']), /허용되지 않는 추가 옵션입니다: --disallowed-ops./);
});
test('malformed extraArgs, empty secret and unknown auth are rejected', () => {
  for (const bad of ['--read-only', { a: 1 }, ['--x', 5]]) assert.throws(() => L(bad), /추가 옵션 형식이 올바르지 않습니다/);
  assert.doesNotThrow(() => L(undefined)); assert.doesNotThrow(() => L(null));
  assert.throws(() => buildLaunch(base, { vspPath: 'v', secret: '', baseEnv: {} }), /비번이 등록되지 않았습니다/);
  assert.throws(() => buildLaunch({ ...base, auth: 'oauth' }, { vspPath: 'v', secret: 'p', baseEnv: {} }), /인증 방식이 올바르지 않습니다/);
});

test('buildLaunch refuses forbidden extra options on every launch, read-only or not', () => {
  for (const sys of [{ ...base, extraArgs: ['--read-only=false'] }, { ...base, readOnly: true, extraArgs: ['--read-only=false'] }]) {
    for (const forceReadOnly of [false, true]) {
      assert.throws(() => buildLaunch(sys, { vspPath: 'v', secret: 'p', baseEnv: {}, forceReadOnly }), { message: '허용되지 않는 추가 옵션입니다: --read-only=false. 쓸 수 있는 옵션: --allowed-packages <패키지>, --block-free-sql, --disallowed-ops <글자>' });
    }
  }
  assert.throws(() => buildLaunch({ ...base, extraArgs: ['x', '--URL=https://other.example.invalid'] }, { vspPath: 'v', secret: 'p', baseEnv: {} }), /--URL=https:\/\/other\.example\.invalid/);
  const a = buildLaunch({ ...base, extraArgs: ['--allowed-packages', 'Z*', '--block-free-sql', '--disallowed-ops', 'CA'] }, { vspPath: 'v', secret: 'p', baseEnv: {}, forceReadOnly: true }).args;
  assert.ok(a.includes('--allowed-packages') && a.includes('Z*') && a.includes('--block-free-sql'));
});

test('underscore spellings of --disallowed-ops are merged like the hyphen ones', () => {
  const cases = [
    [['--disallowed_ops', 'ca'], 'DCA'],
    [['--disallowed_ops=X'], 'DX'],
    [['--DISALLOWED_ops', 'u'], 'DU'],
    [['--Disallowed_Ops=b', '--disallowed-ops', 'c'], 'DBC'],
  ];
  for (const [extra, want] of cases) {
    const a = L(extra);
    assert.equal(opsOf(a), want, extra.join(' '));
    assert.equal(a.filter((x) => /disallowed[-_]ops/i.test(x)).length, 1, extra.join(' '));
    assert.equal(a.filter((x) => x === '--disallowed-ops').length, 1);
    assert.ok(opsOf(a).startsWith('D'));
  }
});

test('I3: only readOnly exactly false launches writable', () => {
  for (const readOnly of [undefined, 'false', 0, null, true]) {
    const a = buildLaunch({ ...base, readOnly }, { vspPath: 'v', secret: 'p', baseEnv: {} }).args;
    assert.ok(a.includes('--read-only'), String(readOnly)); assert.equal(a.includes('--allow-transportable-edits'), false);
  }
  assert.equal(buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {} }).args.includes('--read-only'), false);
});

test('I8: buildLaunch refuses anything outside the allow-list, with the same message', () => {
  for (const extra of [['--verbose'], ['search'], ['-vs', 'x'], ['--allowed-packages']]) {
    assert.throws(() => L(extra), (e) => e.message.startsWith('허용되지 않는 추가 옵션입니다: ') && e.message.endsWith('쓸 수 있는 옵션: --allowed-packages <패키지>, --block-free-sql, --disallowed-ops <글자>'), extra.join(' '));
  }
});

test('I9: the child gets SAP_INSECURE=false and SAP_ENABLE_TRANSPORTS=false, whatever the parent had', () => {
  for (const sys of [base, { ...base, readOnly: true }]) {
    const l = buildLaunch(sys, { vspPath: 'v', secret: 'p', baseEnv: { SAP_INSECURE: 'true', SAP_ENABLE_TRANSPORTS: 'true', PATH: '/bin' } });
    assert.equal(l.env.SAP_INSECURE, 'false'); assert.equal(l.env.SAP_ENABLE_TRANSPORTS, 'false');
  }
});

test('M8: one SAP_/VSP_ environment filter, shared with the vsp manager', async () => {
  const launchMod = await import('../src/vsp-launch.mjs');
  const managerMod = await import('../src/vsp-manager.mjs');
  assert.equal(typeof launchMod.vspEnv, 'function'); assert.equal(managerMod.vspEnv, launchMod.vspEnv);
});

test('C: extra options are passed to vsp in canonical spelling; values keep their spelling', () => {
  const extraArgs = ['--BLOCK_FREE_SQL', '--Allowed_Packages=Z_Mixed*', '--ALLOWED-PACKAGES', 'ZAbc', '--Disallowed_Ops', 'u'];
  const a = buildLaunch({ ...base, extraArgs }, { vspPath: 'v', secret: 'p', baseEnv: {} }).args;
  assert.deepEqual(a.slice(a.indexOf('--disallowed-ops')), ['--disallowed-ops', 'DU', '--block-free-sql', '--allowed-packages=Z_Mixed*', '--allowed-packages', 'ZAbc']);
  assert.equal(a.some((x) => x.startsWith('--') && /[A-Z_]/.test(x.split('=')[0])), false);
});

// --- rapia_cts_create: the short-lived creation child is the only launch with --enable-transports ---

const hasEnable = (a) => a.some((x) => /enable[-_]transports/i.test(x));
test('cts create: the normal launch never has --enable-transports and always sets SAP_ENABLE_TRANSPORTS=false', () => {
  const parent = { SAP_ENABLE_TRANSPORTS: 'true', VSP_ENABLE_TRANSPORTS: 'true', PATH: '/bin' };
  for (const sys of [base, { ...base, readOnly: true }, { ...base, auth: 'basic' }]) {
    for (const forceReadOnly of [false, true]) {
      const l = buildLaunch(sys, { vspPath: 'v', secret: 'p', baseEnv: parent, forceReadOnly });
      assert.equal(hasEnable(l.args), false); assert.equal(l.env.SAP_ENABLE_TRANSPORTS, 'false');
      assert.equal('VSP_ENABLE_TRANSPORTS' in l.env, false);
    }
  }
});
test('cts create: transportsForCreate adds --enable-transports once and leaves SAP_ENABLE_TRANSPORTS unset', () => {
  const l = buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: { SAP_ENABLE_TRANSPORTS: 'false', PATH: '/bin' }, transportsForCreate: true });
  assert.equal(l.args.filter((x) => x === '--enable-transports').length, 1);
  assert.equal('SAP_ENABLE_TRANSPORTS' in l.env, false);
  // Everything else of the launch is the ordinary writable one.
  const normal = buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: { PATH: '/bin' } });
  assert.deepEqual(l.args.filter((x) => x !== '--enable-transports'), normal.args);
  assert.equal(l.args[l.args.indexOf('--disallowed-ops') + 1], 'D'); assert.equal(l.args[l.args.indexOf('--expect') + 1], 'ABC.080');
  assert.deepEqual(l.args.slice(0, 2), ['--mode', 'focused']);
});
test('cts create: transportsForCreate is refused for a read-only system or a forced read-only launch', () => {
  assert.throws(() => buildLaunch({ ...base, readOnly: true }, { vspPath: 'v', secret: 'p', baseEnv: {}, transportsForCreate: true }), /읽기 전용/);
  assert.throws(() => buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {}, forceReadOnly: true, transportsForCreate: true }), /읽기 전용/);
});
test('cts create: a record cannot bring --enable-transports in through its extra options, in any spelling', () => {
  for (const extra of [['--enable-transports'], ['--ENABLE_TRANSPORTS'], ['--enable-transports=true'], ['--block-free-sql', '--Enable-Transports']]) {
    for (const transportsForCreate of [false, true]) {
      assert.throws(() => buildLaunch({ ...base, extraArgs: extra }, { vspPath: 'v', secret: 'p', baseEnv: {}, transportsForCreate }), /허용되지 않는 추가 옵션입니다/, extra.join(' '));
    }
  }
});

const userArg = (a) => (a.includes('--user') ? a[a.indexOf('--user') + 1] : null);
test('cts owner: the creation launch of saml and cookie systems carries --user with the SAP user id, never a password', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-launch-owner-'));
  try {
    const cookieFile = path.join(dir, 'c.txt'); fs.writeFileSync(cookieFile, '');
    for (const [sys, secret] of [[base, 'p'], [{ ...base, auth: 'cookie', user: '', cookieFile }, null]]) {
      const l = buildLaunch(sys, { vspPath: 'v', secret, baseEnv: { PATH: '/bin' }, transportsForCreate: true, ownerUser: 'cb0000000001' });
      assert.equal(l.args.filter((x) => x === '--user').length, 1); assert.equal(userArg(l.args), 'CB0000000001');
      assert.equal('SAP_PASSWORD' in l.env, false); assert.equal('SAP_USER' in l.env, false);
      assert.equal(l.args.some((x) => /password/i.test(x)), false);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('cts owner: a basic creation launch adds no --user (the launch carries the user already)', () => {
  const l = buildLaunch({ ...base, auth: 'basic', user: 'DEVUSER' }, { vspPath: 'v', secret: 'p', baseEnv: {}, transportsForCreate: true, ownerUser: 'DEVUSER' });
  assert.equal(l.args.includes('--user'), false); assert.equal(l.env.SAP_USER, 'DEVUSER');
});
test('cts owner: main and secondary launches of saml and cookie systems never carry --user, even with an owner given', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-launch-owner-'));
  try {
    const cookieFile = path.join(dir, 'c.txt'); fs.writeFileSync(cookieFile, '');
    for (const sys of [base, { ...base, sapUser: 'CB0000000001' }, { ...base, auth: 'cookie', user: '', cookieFile, sapUser: 'CB0000000001' }]) {
      for (const forceReadOnly of [false, true]) {
        const l = buildLaunch(sys, { vspPath: 'v', secret: 'p', baseEnv: {}, forceReadOnly, ownerUser: 'CB0000000001' });
        assert.equal(l.args.includes('--user'), false);
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('cts owner: an owner that is not a SAP user id is refused for the creation launch', () => {
  for (const bad of ['a b', 'x'.repeat(13), '--read-only', 'u@example.invalid']) {
    assert.throws(() => buildLaunch(base, { vspPath: 'v', secret: 'p', baseEnv: {}, transportsForCreate: true, ownerUser: bad }), /SAP 사용자 ID/, bad);
  }
});
