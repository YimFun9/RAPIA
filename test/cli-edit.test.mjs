// system add (shows the registry first, update mode, similar names) and system edit (field menu, rename).
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli, USAGE } from '../src/cli.mjs';
import { dataPath } from '../src/paths.mjs';
import { findSystem, findSystemByName, upsertSystem } from '../src/systems.mjs';
import { setSecret, getSecretRecord, hasSecret } from '../src/secrets.mjs';
import { recordAuthFailure, isAuthBlocked } from '../src/authguard.mjs';
import { readEvents } from '../src/log.mjs';
import { fakeIo, ttyIo } from '../test-support/cli-io.mjs';

let saved;
let tmp;
beforeEach(() => {
  saved = process.env.RAPIA_HOME;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rapia-cli-edit-'));
  process.env.RAPIA_HOME = path.join(tmp, 'home');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (saved === undefined) delete process.env.RAPIA_HOME; else process.env.RAPIA_HOME = saved;
});

const OLDURL = 'https://old.example.invalid';
const NEWURL = 'https://new.example.invalid';
const RECONNECT = '이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.';
const seed = (name, extra = {}) => upsertSystem({ name, url: OLDURL, client: '100', user: 'user1@example.invalid', ...extra }, { allowProtected: true }).system;
const bind = (s, pw = 'Pw-Old') => setSecret(s.id, pw, { url: s.url, user: s.user });

// ---------- A: system add ----------

test('A: system add prints the registered systems (masked, like system list) before the first question', async () => {
  seed('alpha'); seed('beta', { env: 'qa' });
  const io = ttyIo(['']);
  assert.equal(await runCli(['system', 'add'], io), 1);
  const t = io.text();
  const head = t.slice(0, t.indexOf('이름: '));
  const rows = head.split('\n');
  assert.equal(rows[0], '등록된 시스템:');
  assert.match(rows[1], /^번호  이름 +고객사 +환경  시스템 +인증 +사용자 +쓰기 +상태$/);
  assert.match(rows[2], /^-+(  -+){8}$/);
  assert.match(rows[3], /^1 +alpha +- +DEV +100 +saml +user\*\*\*@\.\.\. +쓰기 가능$/);
  assert.match(rows[4], /^2 +beta +- +QA +100 +saml +user\*\*\*@\.\.\. +읽기 전용$/);
  for (const r of rows.slice(1, 5)) assert.equal(r, r.trimEnd());
  assert.equal(t.includes('user1@example.invalid'), false);
});

test('A: system add on an empty registry says there are none before the first question', async () => {
  const io = ttyIo(['']);
  await runCli(['system', 'add'], io);
  assert.ok(io.text().startsWith('등록된 시스템이 없습니다.\n'), io.text());
});

test('A: updating shows every current value as the default, the login id masked; empty keeps every value', async () => {
  const s = seed('full', { customer: 'cust', sid: 'ABC', language: 'EN', sapUser: 'CB01', transportTarget: '/XXX_ATO/', softwareComponent: 'ZSC' });
  bind(s);
  const io = ttyIo(['full', '', '', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  const t = io.text();
  assert.ok(t.includes('기존 시스템 "full"을(를) 갱신합니다. 항목을 비워 두면 현재 값을 유지합니다.'));
  for (const p of ['고객사 (비우면 유지, - 입력 시 지움) [cust]: ', '[DEV]: ', `[${OLDURL}]: `, '[100]: ', '[ABC]: ', '[EN]: ', '[saml]: ', '아이디 [user***@…]: ',
    '(비우면 유지, - 입력 시 지움) [CB01]: ', '(비우면 유지, - 입력 시 지움) [/XXX_ATO/]: ']) {
    assert.ok(t.includes(p), p);
  }
  const after = findSystem('full');
  for (const k of ['customer', 'env', 'url', 'client', 'sid', 'language', 'auth', 'user', 'sapUser', 'transportTarget', 'softwareComponent', 'readOnly']) {
    assert.deepEqual(after[k], s[k], k);
  }
  assert.equal(t.includes('소프트웨어 컴포넌트'), false);
  assert.equal(getSecretRecord(s.id).password, 'Pw-Old');
});

test('A: updating with a single - clears the SAP user id and the CTS target and leaves the software component alone', async () => {
  const s = seed('clr', { sapUser: 'CB01', transportTarget: '/XXX_ATO/', softwareComponent: 'ZSC' });
  bind(s);
  assert.equal(await runCli(['system', 'add'], ttyIo(['clr', '', '', '', '', '', '', '', '', '-', '-', '', ''])), 0);
  const after = findSystem('clr');
  assert.ok(!after.sapUser); assert.ok(!after.transportTarget); assert.equal(after.softwareComponent, 'ZSC');
  assert.equal(after.user, 'user1@example.invalid');
});

test('A: a new system keeps the plain prompts for the optional fields', async () => {
  const io = ttyIo(['n1', '', '', 'https://n.example.invalid', '100', '', '', '', 'u@example.invalid', '', '', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.equal(io.text().includes('- 입력 시 지움'), false);
});

const SIMILAR = '비슷한 이름의 시스템 "Acme Dev"이(가) 있습니다. 새로 등록할까요? (yes 입력, 아니면 기존 시스템을 갱신하려면 그 이름을 그대로 입력) ';

test('A: a name differing only by case or inner whitespace asks; the existing name continues as an update', async () => {
  const s = seed('Acme Dev', { customer: 'c1' }); bind(s);
  const io = ttyIo(['acme  dev', 'Acme Dev', 'c2', '', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.ok(io.text().includes(SIMILAR), io.text());
  assert.ok(io.text().includes('기존 시스템 "Acme Dev"을(를) 갱신합니다.'));
  assert.equal(findSystem('Acme Dev').customer, 'c2'); assert.equal(findSystem('Acme Dev').id, s.id);
});

test('A: answering yes to the similar-name question registers a new system', async () => {
  seed('Acme Dev');
  const io = ttyIo(['acme  dev', 'yes', '', '', NEWURL, '100', '', '', '', 'u@example.invalid', '', '', 'Pw-1', 'Pw-1']);
  assert.equal(await runCli(['system', 'add'], io), 0);
  assert.ok(findSystemByName('acme  dev')); assert.ok(findSystemByName('Acme Dev'));
  assert.notEqual(findSystemByName('acme  dev').id, findSystemByName('Acme Dev').id);
});

test('A: anything else to the similar-name question stops with nothing saved', async () => {
  seed('Acme Dev');
  const before = fs.readFileSync(dataPath('systems.json'), 'utf8');
  for (const answer of ['', 'no', 'acme dev2']) {
    const io = ttyIo(['ACME DEV ', answer, '', '', NEWURL, '100']);
    assert.equal(await runCli(['system', 'add'], io), 1, answer);
    assert.ok(io.text().trim().endsWith('취소했습니다.'), io.text());
  }
  assert.equal(fs.readFileSync(dataPath('systems.json'), 'utf8'), before);
});

test('A: yes to a name equal to an existing one ignoring case is refused (names are unique ignoring case)', async () => {
  seed('Acme Dev');
  const io = ttyIo(['ACME DEV', 'yes', '', '', NEWURL]);
  assert.equal(await runCli(['system', 'add'], io), 1);
  assert.match(io.text(), /같은 이름의 시스템이 이미 있습니다/);
  assert.equal(JSON.parse(fs.readFileSync(dataPath('systems.json'), 'utf8')).systems.length, 1);
});

// ---------- B: system edit ----------

const MENU = ['1. 이름', '2. 고객사', '3. 환경', '4. 주소', '5. 클라이언트', '6. 시스템 ID', '7. 언어', '8. 아이디', '9. 비밀번호',
  '10. SAP 사용자 ID', '11. CTS 대상', '12. 소프트웨어 컴포넌트', '13. 읽기 전용'];

test('B: system edit is terminal-only and listed in the usage text', async () => {
  seed('e');
  const io = fakeIo(['2', 'x', '']);
  assert.equal(await runCli(['system', 'edit', 'e'], io), 1);
  assert.equal(io.text().trim(), '이 명령은 사용자가 터미널에서 직접 실행해야 합니다.');
  assert.ok(USAGE.includes('rapia system edit'));
  const u = ttyIo([]);
  assert.equal(await runCli(['nope'], u), 2); assert.ok(u.text().includes('system edit'));
});

test('B: without an argument it lists the systems and asks; an empty answer cancels', async () => {
  seed('e1'); seed('e2');
  const io = ttyIo(['']);
  assert.equal(await runCli(['system', 'edit'], io), 1);
  const lines = io.text().split('\n');
  assert.match(lines.find((l) => l.startsWith('번호')), /^번호  이름 +고객사 +환경  시스템 +인증 +사용자 +쓰기 +상태$/);
  assert.ok(lines.some((l) => /^1 +e1 /.test(l)) && lines.some((l) => /^2 +e2 /.test(l)));
  assert.ok(io.text().includes('수정할 시스템 번호 또는 이름: '));
  assert.ok(io.text().trim().endsWith('취소했습니다.'));
});

test('B: the menu shows every field with current values, the login id masked and the password state', async () => {
  const s = seed('m', { customer: 'cust', sid: 'ABC', language: 'KO', sapUser: 'CB01' });
  const io = ttyIo(['', '']);
  assert.equal(await runCli(['system', 'edit', '2'], io), 1); // no such number
  const ok = ttyIo(['']);
  assert.equal(await runCli(['system', 'edit', 'm'], ok), 0);
  const t = ok.text();
  for (const m of MENU) assert.ok(t.includes(m), m);
  for (const v of ['이름: m', '고객사: cust', '환경: DEV', `주소: ${OLDURL}`, '클라이언트: 100', '시스템 ID: ABC', '언어: KO', '아이디: user***@…',
    '비밀번호: (없음)', 'SAP 사용자 ID: CB01', 'CTS 대상: (없음)', '읽기 전용: 끔', '인증 방식: saml', '인증 방식을 바꾸려면 rapia system add로 다시 등록하세요.',
    '바꿀 항목 번호 (끝내려면 Enter): ']) assert.ok(t.includes(v), v);
  assert.equal(t.includes('user1@example.invalid'), false);
  assert.equal(t.includes(RECONNECT), false); // nothing changed
  bind(s);
  const again = ttyIo(['']);
  await runCli(['system', 'edit', 'm'], again);
  assert.ok(again.text().includes('비밀번호: (저장됨)'));
});

test('B: a plain field is saved at once, confirmed old -> new, logged, and ends with the reconnect note', async () => {
  const s = seed('p', { customer: 'oldc' });
  const io = ttyIo(['2', 'newc', '7', 'en', '']);
  assert.equal(await runCli(['system', 'edit', 'p'], io), 0);
  assert.equal(findSystem('p').customer, 'newc'); assert.equal(findSystem('p').language, 'EN'); assert.equal(findSystem('p').id, s.id);
  assert.ok(io.text().includes('고객사: oldc -> newc')); assert.ok(io.text().includes('언어: (없음) -> EN'));
  assert.ok(io.text().trim().endsWith(RECONNECT));
  assert.ok(readEvents({}).some((e) => e.type === 'system_saved' && e.changed.includes('customer')));
});

test('B: a bad value shows the validator message and the loop goes on', async () => {
  seed('v');
  const io = ttyIo(['5', 'ab', '11', '<x>', '99', '']);
  assert.equal(await runCli(['system', 'edit', 'v'], io), 0);
  assert.match(io.text(), /클라이언트는 숫자 3자리여야 합니다/);
  assert.match(io.text(), /CTS 대상은 비우거나/);
  assert.match(io.text(), /1부터 13까지의 번호를 입력하세요/);
  assert.equal(findSystem('v').client, '100');
});

test('B: client, system id and read-only need a typed yes after showing old -> new', async () => {
  seed('c');
  const no = ttyIo(['5', '200', 'no', '6', 'XYZ', '', '']);
  assert.equal(await runCli(['system', 'edit', 'c'], no), 0);
  assert.equal(findSystem('c').client, '100'); assert.equal(findSystem('c').sid, '');
  assert.ok(no.text().includes('현재 값: 100') && no.text().includes('새 값: 200'));
  const yes = ttyIo(['5', '200', 'yes', '6', 'XYZ', 'yes', '13', 'on', 'yes', '']);
  assert.equal(await runCli(['system', 'edit', 'c'], yes), 0);
  const c = findSystem('c');
  assert.equal(c.client, '200'); assert.equal(c.sid, 'XYZ'); assert.equal(c.readOnly, true);
  assert.ok(yes.text().includes('클라이언트: 100 -> 200')); assert.ok(yes.text().includes('읽기 전용: 끔 -> 켬'));
});

test('B: turning read-only off shows the address and environment and needs a typed yes', async () => {
  seed('r', { env: 'qa' });
  const no = ttyIo(['13', 'off', 'n', '']);
  assert.equal(await runCli(['system', 'edit', 'r'], no), 0);
  assert.equal(findSystem('r').readOnly, true);
  const before = no.text().split('(yes 입력)')[0];
  assert.ok(before.includes(`주소: ${OLDURL}`) && before.includes('환경: QA'));
  assert.equal(await runCli(['system', 'edit', 'r'], ttyIo(['13', 'off', 'yes', ''])), 0);
  assert.equal(findSystem('r').readOnly, false);
  assert.match((await (async () => { const io = ttyIo(['13', 'maybe', '']); await runCli(['system', 'edit', 'r'], io); return io.text(); })()), /on 또는 off/);
});

test('B: changing the address needs yes and the password in the same step; an empty password keeps the old address', async () => {
  const s = seed('u'); bind(s);
  const empty = ttyIo(['4', NEWURL, 'yes', '', '', '']);
  assert.equal(await runCli(['system', 'edit', 'u'], empty), 0);
  assert.equal(findSystem('u').url, OLDURL); assert.equal(getSecretRecord(s.id).url, OLDURL);
  assert.match(empty.text(), /비밀번호가 비어 있습니다/);
  const declined = ttyIo(['4', NEWURL, 'no', '']);
  assert.equal(await runCli(['system', 'edit', 'u'], declined), 0);
  assert.equal(findSystem('u').url, OLDURL); assert.equal(declined.text().includes('비밀번호 다시 입력'), false);
  const io = ttyIo(['4', NEWURL + '/', 'yes', 'Pw-N', 'Pw-N', '']);
  assert.equal(await runCli(['system', 'edit', 'u'], io), 0);
  assert.equal(findSystem('u').url, NEWURL);
  assert.deepEqual(getSecretRecord(s.id), { password: 'Pw-N', url: NEWURL, user: 'user1@example.invalid' });
  assert.ok(io.text().includes(`주소: ${OLDURL} -> ${NEWURL}`)); assert.equal(io.text().includes('Pw-N'), false);
});

test('B: changing the login id asks for the password in the same step, shows ids masked, and binds the new id', async () => {
  const s = seed('id'); bind(s);
  const mismatch = ttyIo(['8', 'other@example.invalid', 'a', 'b', '']);
  assert.equal(await runCli(['system', 'edit', 'id'], mismatch), 0);
  assert.equal(findSystem('id').user, 'user1@example.invalid');
  const io = ttyIo(['8', 'other@example.invalid', 'Pw-I', 'Pw-I', '']);
  assert.equal(await runCli(['system', 'edit', 'id'], io), 0);
  assert.equal(findSystem('id').user, 'other@example.invalid');
  assert.deepEqual(getSecretRecord(s.id), { password: 'Pw-I', url: OLDURL, user: 'other@example.invalid' });
  assert.ok(io.text().includes('아이디: user***@… -> othe***@…'));
  assert.equal(io.text().includes('other@example.invalid'), false);
});

test('B: the password item stores a new password bound to the current address and id, and clears a login block', async () => {
  const s = seed('pw'); recordAuthFailure(s.id); recordAuthFailure(s.id);
  const io = ttyIo(['9', 'Pw-2', 'Pw-2', '']);
  assert.equal(await runCli(['system', 'edit', 'pw'], io), 0);
  assert.ok(io.text().includes('비밀번호를 바꿨습니다.'));
  assert.deepEqual(getSecretRecord(s.id), { password: 'Pw-2', url: OLDURL, user: 'user1@example.invalid' });
  assert.equal(isAuthBlocked(s.id), false);
  assert.equal(io.text().includes('Pw-2'), false);
});

test('B: environment from dev turns read-only on and says so; to dev stays read-only and says how to allow writes', async () => {
  seed('env', { readOnly: false });
  const io = ttyIo(['3', 'qa', '']);
  assert.equal(await runCli(['system', 'edit', 'env'], io), 0);
  assert.equal(findSystem('env').env, 'qa'); assert.equal(findSystem('env').readOnly, true);
  assert.match(io.text(), /읽기 전용으로 바꿨습니다/);
  const back = ttyIo(['3', 'dev', '']);
  assert.equal(await runCli(['system', 'edit', 'env'], back), 0);
  assert.equal(findSystem('env').env, 'dev'); assert.equal(findSystem('env').readOnly, true);
  assert.ok(back.text().includes('쓰기를 허용하려면 13번 읽기 전용에서 off로 바꾸세요.'));
  const bad = ttyIo(['3', 'test', '']);
  await runCli(['system', 'edit', 'env'], bad);
  assert.ok(bad.text().includes('환경은 개발(DEV), 품질(QA), 운영(PRD) 중 하나여야 합니다.'));
});

test('onboarding: item 3 takes the Korean words for the environments', async () => {
  seed('kenv', { readOnly: false });
  for (const [word, env] of [['품질', 'qa'], ['운영', 'prd'], ['개발', 'dev']]) {
    const io = ttyIo(['3', word, '']);
    assert.equal(await runCli(['system', 'edit', 'kenv'], io), 0);
    assert.equal(findSystem('kenv').env, env, word);
  }
  assert.equal(findSystem('kenv').readOnly, true);
});

test('B: - clears the three optional fields; values are stored as system add stores them', async () => {
  seed('o', { sapUser: 'CB01', transportTarget: '/XXX_ATO/' });
  const io = ttyIo(['10', '-', '11', '-', '12', 'zsc', '']);
  assert.equal(await runCli(['system', 'edit', 'o'], io), 0);
  const o = findSystem('o');
  assert.ok(!o.sapUser); assert.ok(!o.transportTarget); assert.equal(o.softwareComponent, 'ZSC');
  assert.ok(io.text().includes('SAP 사용자 ID: CB01 -> (없음)'));
});

test('B: a cookie system shows the cookie file instead of id and password and does not edit it here', async () => {
  const s = seed('ck', { auth: 'cookie', user: '', cookieFile: path.join(tmp, 'c.txt') });
  const io = ttyIo(['8', '9', '']);
  assert.equal(await runCli(['system', 'edit', 'ck'], io), 0);
  const t = io.text();
  assert.ok(t.includes(`쿠키 파일: ${path.join(tmp, 'c.txt')}`));
  assert.equal(t.includes('8. 아이디'), false); assert.equal(t.includes('9. 비밀번호'), false);
  assert.match(t, /쿠키 파일은 여기서 바꿀 수 없습니다/);
  assert.equal(findSystem('ck').cookieFile, s.cookieFile); assert.equal(t.includes(RECONNECT), false);
});

test('B: rename keeps the id, the password and its binding, and the login-failure state; the old name no longer resolves', async () => {
  const s = seed('old name'); bind(s); recordAuthFailure(s.id);
  const io = ttyIo(['1', 'New Name', '']);
  assert.equal(await runCli(['system', 'edit', 'old name'], io), 0);
  assert.ok(io.text().includes('이름: old name -> New Name'));
  assert.equal(findSystemByName('old name'), null);
  const n = findSystemByName('New Name');
  assert.equal(n.id, s.id); assert.equal(n.url, OLDURL);
  assert.deepEqual(getSecretRecord(s.id), { password: 'Pw-Old', url: OLDURL, user: 'user1@example.invalid' });
  assert.equal(hasSecret(s.id), true);
  assert.equal(isAuthBlocked(s.id), false); recordAuthFailure(s.id); assert.equal(isAuthBlocked(s.id), true); // count carried over
  assert.ok(readEvents({}).some((e) => e.type === 'system_saved' && e.system === 'New Name' && e.changed.includes('name')));
});

test('B: rename follows the name rules and allows changing only the letter case of the own name', async () => {
  seed('first'); seed('second');
  const io = ttyIo(['1', 'SECOND', '1', '123', '1', '', '1', 'First', '']);
  assert.equal(await runCli(['system', 'edit', 'first'], io), 0);
  assert.match(io.text(), /같은 이름의 시스템이 이미 있습니다: second/);
  assert.match(io.text(), /이름을 숫자만으로 지을 수 없습니다/);
  assert.ok(findSystemByName('second')); assert.equal(findSystem('2').name, 'second');
  assert.equal(findSystem('1').name, 'First');
});

// ---------- review 2 ----------

const failingSecret = { setSecret: async () => { throw new Error('made-up store failure'); } };
const rawRecord = (name) => JSON.parse(fs.readFileSync(dataPath('systems.json'), 'utf8')).systems.find((x) => x.name === name);

test('R8: system add (update) puts every field back when the password cannot be stored', async () => {
  const s = seed('rb', { customer: 'old' }); bind(s);
  const before = rawRecord('rb');
  // customer, env, url, client, sid, language, auth, user kept; new SAP user id and CTS target; new password.
  const io = ttyIo(['rb', '', '', '', '', '', '', '', '', 'NEWU', '/T/', 'Pw-N', 'Pw-N']);
  assert.equal(await runCli(['system', 'add'], io, failingSecret), 1);
  assert.ok(io.text().includes('아무것도 저장하지 않았습니다.'));
  assert.deepEqual(rawRecord('rb'), before);
  // A system created by the failing run is removed.
  const io2 = ttyIo(['nw', '', '', 'https://nw.example.invalid', '100', '', '', 'saml', 'u', '', '', 'Pw', 'Pw']);
  assert.equal(await runCli(['system', 'add'], io2, failingSecret), 1);
  assert.equal(findSystemByName('nw'), null);
});

/**
 * A password store that fails after something else in the record changed as well (here: the customer and the
 * SAP user id). Only a restore of the whole record puts both back; restoring the edited field alone would not.
 */
const failingAfterChange = (name) => ({ setSecret: async () => {
  const file = dataPath('systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rec = data.systems.find((x) => x.name === name);
  rec.customer = 'changed meanwhile'; rec.sapUser = 'CHANGED';
  fs.writeFileSync(file, JSON.stringify(data));
  throw new Error('made-up store failure');
} });

/** A password store whose failure also leaves the registry unreadable: the rollback itself cannot work. */
const failingAndBroken = { setSecret: async () => {
  const file = dataPath('systems.json');
  fs.rmSync(file, { force: true }); fs.mkdirSync(file); // a folder where the registry file should be
  throw new Error('made-up store failure');
} };
const unbreak = () => fs.rmSync(dataPath('systems.json'), { recursive: true, force: true });
const ROLLBACK_FAILED = (name) => `되돌리지 못했습니다. 저장된 값이 일부 바뀌었을 수 있으니 rapia system edit "${name}"으로 확인하세요.`;

test('R8: system set-url puts every field back when the password cannot be stored', async () => {
  const s = seed('su', { customer: 'acme' }); bind(s);
  const before = rawRecord('su');
  const io = ttyIo(['yes', 'Pw-N', 'Pw-N']);
  assert.equal(await runCli(['system', 'set-url', 'su', NEWURL], io, failingAfterChange('su')), 1);
  assert.ok(io.text().includes('아무것도 저장하지 않았습니다.'));
  assert.deepEqual(rawRecord('su'), before);
});

test('R8: system edit puts every field back when the password cannot be stored', async () => {
  const s = seed('ed', { env: 'dev', readOnly: false, customer: 'acme' }); bind(s);
  const before = rawRecord('ed');
  const io = ttyIo(['4', NEWURL, 'yes', 'Pw-N', 'Pw-N', '']);
  assert.equal(await runCli(['system', 'edit', 'ed'], io, failingAfterChange('ed')), 0);
  assert.ok(io.text().includes('바꾸지 않았습니다.'));
  assert.deepEqual(rawRecord('ed'), before);
});

test('R8 (review 3): a rollback that itself fails is said and never reported as nothing saved (add, set-url, edit)', async () => {
  const cases = [
    ['add', ['system', 'add'], ['ra', '', '', '', '', '', '', '', '', '', '', 'Pw-N', 'Pw-N']],
    ['set-url', ['system', 'set-url', 'ra', NEWURL], ['yes', 'Pw-N', 'Pw-N']],
    ['edit', ['system', 'edit', 'ra'], ['4', NEWURL, 'yes', 'Pw-N', 'Pw-N', '']],
  ];
  for (const [label, argv, lines] of cases) {
    const s = seed('ra'); bind(s);
    const io = ttyIo(lines);
    assert.equal(await runCli(argv, io, failingAndBroken), 1, label);
    assert.ok(io.text().includes(ROLLBACK_FAILED('ra')), `${label}: ${io.text()}`);
    assert.equal(io.text().includes('아무것도 저장하지 않았습니다.'), false, label);
    assert.equal(io.text().includes('바꾸지 않았습니다.'), false, label);
    unbreak();
  }
});

test('R2: a writable system moved to QA or PRD turns read-only in system add and system edit, also from QA to PRD', async () => {
  const q = seed('wq', { env: 'qa', readOnly: false }); bind(q);
  const io = ttyIo(['wq', '', 'PRD', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0, io.text());
  assert.equal(findSystemByName('wq').readOnly, true);
  assert.ok(io.text().includes('환경이 PRD로 바뀌어 읽기 전용으로 설정했습니다.'));
  seed('we', { env: 'qa', readOnly: false });
  const io2 = ttyIo(['3', 'prd', '']);
  assert.equal(await runCli(['system', 'edit', 'we'], io2), 0);
  assert.equal(findSystemByName('we').readOnly, true); assert.equal(findSystemByName('we').env, 'prd');
  assert.ok(io2.text().includes('환경이 PRD로 바뀌어 읽기 전용으로 바꿨습니다.'));
});

test('M-8: a changed address of a cookie system empties its cookie file (set-url, edit, add)', async () => {
  const cookieFile = path.join(tmp, 'c.txt');
  const MSG8 = '주소가 바뀌어 저장된 쿠키를 지웠습니다. rapia system cookie 또는 rapia system login으로 다시 받으세요.';
  const fill = () => fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\nold.example.invalid\tFALSE\t/\tTRUE\t0\tSAP_SESSIONID_ABC_100\tmade-up\n');
  seed('ck', { auth: 'cookie', cookieFile, user: '' });
  fill();
  const a = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'set-url', 'ck', NEWURL], a), 0);
  assert.equal(fs.readFileSync(cookieFile, 'utf8'), '# Netscape HTTP Cookie File\n'); assert.ok(a.text().includes(MSG8));
  fill();
  const b = ttyIo(['4', 'https://third.example.invalid', 'yes', '']);
  assert.equal(await runCli(['system', 'edit', 'ck'], b), 0);
  assert.equal(fs.readFileSync(cookieFile, 'utf8'), '# Netscape HTTP Cookie File\n'); assert.ok(b.text().includes(MSG8));
  fill();
  const c = ttyIo(['ck', '', '', 'https://fourth.example.invalid', '', '', '', '', '', '', '', 'yes']);
  assert.equal(await runCli(['system', 'add'], c), 0, c.text());
  assert.equal(fs.readFileSync(cookieFile, 'utf8'), '# Netscape HTTP Cookie File\n'); assert.ok(c.text().includes(MSG8));
});

test('review 2: system add checks the name and the auth method when typed; auth in any case is stored lower case', async () => {
  const io = ttyIo(['2', 'a$b', 'good', '', '', 'https://g.example.invalid', '100', '', '', 'BASIC', 'u', '', '', 'Pw', 'Pw']);
  assert.equal(await runCli(['system', 'add'], io, { setSecret: async () => {} }), 0, io.text());
  const t = io.text();
  assert.ok(t.includes('이름을 숫자만으로 지을 수 없습니다')); assert.ok(t.includes('이름에 쓸 수 없는 문자가 있습니다: $'));
  assert.equal(findSystemByName('good').auth, 'basic'); assert.equal(findSystemByName('good').user, 'u');
  const io2 = ttyIo(['bad', '', '', 'https://b.example.invalid', '100', '', '', 'ldap', 'saml', 'u', '', '', 'Pw', 'Pw']);
  assert.equal(await runCli(['system', 'add'], io2, { setSecret: async () => {} }), 0, io2.text());
  assert.ok(io2.text().includes('인증 방식은 saml, basic, cookie 중 하나여야 합니다.'));
  assert.equal(findSystemByName('bad').auth, 'saml');
});

test('review 2: a single - clears customer (add and edit) and sid (edit, with yes); - is never stored', async () => {
  const s = seed('cl', { customer: 'acme', sid: 'ABC' }); bind(s);
  const io = ttyIo(['cl', '-', '', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0, io.text());
  assert.equal(findSystemByName('cl').customer, '');
  assert.ok(io.text().includes('고객사 (비우면 유지, - 입력 시 지움) [acme]: '));
  upsertSystem({ name: 'cl', customer: 'acme' }, { allowProtected: true });
  const e = ttyIo(['2', '-', '6', '-', 'yes', '7', '-', '']);
  assert.equal(await runCli(['system', 'edit', 'cl'], e), 0);
  const r = findSystemByName('cl');
  assert.equal(r.customer, ''); assert.equal(r.sid, ''); assert.notEqual(r.language, '-');
  assert.ok(e.text().includes('이 항목은 지울 수 없습니다.'));
  // A new system: - for the customer is no customer.
  const n = ttyIo(['nc', '-', '', 'https://nc.example.invalid', '100', '', '', 'saml', 'u', '', '', 'Pw', 'Pw']);
  assert.equal(await runCli(['system', 'add'], n, { setSecret: async () => {} }), 0);
  assert.equal(findSystemByName('nc').customer, '');
});

test('review 2: changing the auth method in system add removes what belonged to the old one', async () => {
  const s = seed('am'); bind(s);
  const cookieFile = path.join(tmp, 'am.txt'); fs.writeFileSync(cookieFile, '');
  const io = ttyIo(['am', '', '', '', '', '', '', 'cookie', cookieFile, '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0, io.text());
  assert.equal(hasSecret(s.id), false); assert.ok(io.text().includes('인증 방식이 바뀌어 저장된 비밀번호를 지웠습니다.'));
  const back = ttyIo(['am', '', '', '', '', '', '', 'saml', 'u2', '', '', 'Pw', 'Pw']);
  assert.equal(await runCli(['system', 'add'], back, { setSecret: async () => {} }), 0, back.text());
  assert.equal(findSystemByName('am').cookieFile, '');
  assert.ok(back.text().includes(`쿠키 파일은 지우지 않았습니다: ${cookieFile}`)); assert.ok(fs.existsSync(cookieFile));
});

test('review 2: unblocking CreatePackage asks whether vsp was fixed; other tools keep their question', async () => {
  const io = ttyIo(['no']);
  assert.equal(await runCli(['tools', 'unblock', 'createpackage'], io), 1);
  assert.ok(io.text().includes('패키지 생성은 vsp가 전송 계층을 보내지 못해 막아 둔 도구입니다. vsp가 고쳐진 것을 확인했습니까? (yes 입력)'));
  const io2 = ttyIo(['no']);
  assert.equal(await runCli(['tools', 'unblock', 'CloneObject'], io2), 1);
  assert.ok(io2.text().includes('이 도구는 CTS를 지정할 수 없는 쓰기 도구입니다. 정말 풉니까? (yes 입력)'));
});

test('M-9: suggested commands carry a placeholder for an older name with command characters', async () => {
  const s = seed('ok'); bind(s);
  const file = dataPath('systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.systems[0].name = 'old$name'; data.systems[0].readOnly = false;
  fs.writeFileSync(file, JSON.stringify(data));
  const io = ttyIo(['old$name', '', 'qa', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0, io.text());
  assert.ok(io.text().includes('rapia system readonly "<이름>" off를 실행하세요. (이름은 rapia system list에서 확인)'), io.text());
  assert.equal(io.text().includes('readonly "old$name"'), false);
});

// ---------- review 3 ----------

test('review 3: import and import-mcp skip a new item whose name has a refused character and import the rest', async () => {
  const file = path.join(tmp, 'export.json');
  const item = (name) => ({ name, env: 'dev', url: 'https://i.example.invalid', client: '100', auth: 'saml', user: 'u', readOnly: true, extraArgs: [] });
  fs.writeFileSync(file, JSON.stringify({ rapiaExport: 1, systems: [item('bad$one'), item('good one')] }));
  const io = ttyIo([]);
  assert.equal(await runCli(['system', 'import', file], io), 0, io.text());
  assert.ok(io.text().includes('bad$one: 이름에 쓸 수 없는 문자가 있어 건너뜁니다.'));
  assert.ok(findSystemByName('good one')); assert.equal(findSystemByName('bad$one'), null);
  const mcp = path.join(tmp, '.mcp.json');
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: {
    'a&b': { env: { SAP_URL: 'https://m.example.invalid', SAP_CLIENT: '100', SAP_USER: 'u' } },
    ok: { env: { SAP_URL: 'https://n.example.invalid', SAP_CLIENT: '100', SAP_USER: 'u' } },
  } }));
  const io2 = ttyIo(['y']);
  assert.equal(await runCli(['system', 'import-mcp', mcp], io2), 0, io2.text());
  assert.ok(io2.text().includes('a&b (m): 이름에 쓸 수 없는 문자가 있어 건너뜁니다.'), io2.text());
  assert.ok(findSystemByName('ok (n)'));
});

test('review 3: an older name with a refused character typed in another case still reaches the update question', async () => {
  const s = seed('ok'); bind(s);
  const file = dataPath('systems.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.systems[0].name = 'Old$Name';
  fs.writeFileSync(file, JSON.stringify(data));
  const io = ttyIo(['old$name', 'Old$Name', 'cust', '', '', '', '', '', '', '', '', '', '', '']);
  assert.equal(await runCli(['system', 'add'], io), 0, io.text());
  assert.ok(io.text().includes('비슷한 이름의 시스템 "Old$Name"'));
  assert.equal(findSystemByName('Old$Name').customer, 'cust');
  // Renaming to an allowed name works.
  assert.equal(await runCli(['system', 'edit', '1'], ttyIo(['1', 'new name', ''])), 0);
  assert.ok(findSystemByName('new name'));
});

test('review 3: emptying a shared cookie file names the other systems that use it', async () => {
  const cookieFile = path.join(tmp, 'shared.txt');
  fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\nx\tFALSE\t/\tTRUE\t0\tn\tv\n');
  seed('c1', { auth: 'cookie', cookieFile, user: '' }); seed('c2', { auth: 'cookie', cookieFile, user: '' });
  const io = ttyIo(['yes']);
  assert.equal(await runCli(['system', 'set-url', 'c1', NEWURL], io), 0);
  assert.ok(io.text().includes('같은 쿠키 파일을 쓰는 다른 시스템(c2)의 쿠키도 지워졌습니다.'), io.text());
});
