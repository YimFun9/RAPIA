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

// I12: generic patterns only; the test itself must not name a real customer, host or system id.
const REAL_LOOKING = [/my\d{5,}\.s4hana/i, /\.cloud\.sap\b/i, /\b[A-Z]{3}K9\d{5}\b/];

test('the documents contain no customer host, system id or transport number', () => {
  const skills = Object.fromEntries(['connect', 'systems', 'doctor', 'cts'].map((n) => [`skills/${n}`, read(`skills/${n}/SKILL.md`)]));
  for (const [name, text] of Object.entries({ ...docs, ...skills })) {
    for (const re of REAL_LOOKING) assert.equal(re.test(text), false, `${name}: ${re}`);
  }
});

test('no Hanja and no emoji in the documents', () => {
  for (const [name, text] of Object.entries(docs)) assert.equal(/[一-鿿\u{1F300}-\u{1FAFF}]/u.test(text), false, name);
});

test('final review: the README states the limits, the protection table and the corrected behaviour (I13, I5, I9, M14)', () => {
  const t = docs['README.md'];
  for (const s of ['알려진 한계', '$TMP` 통로', '--read-only`와 `--disallowed-ops D`', '틀린 비밀번호의 실제 오류 문구', 'SAML 세션 만료의 실제 신호',
    '`.env` 파일을 읽는지 확인하지 못했습니다', '공급망', 'DPAPI와 600 파일은', '데이터 파일을 고칠 수 있는 에이전트에게 남는 보호',
    '부르는 즉시 내려받습니다', '응답 앞부분이 각각 2000자까지', '비번, 로그인 기록은 바꾸지 않습니다', 'rapia tools show-before-connect on|off',
    '와일드카드', '터미널에서 직접 실행해야 합니다']) {
    assert.ok(t.includes(s), s);
  }
  assert.equal(t.includes('내려받기 전에 동의를 묻습니다'), false);
});

test('follow-up K: the README and the cts skill name every default-blocked tool and state the real limits', async () => {
  const { BLOCKED_TOOLS } = await import('../src/guards.mjs');
  const cts = read('skills/cts/SKILL.md');
  for (const b of BLOCKED_TOOLS) { assert.ok(docs['README.md'].includes(`\`${b}\``), b); assert.ok(cts.includes(`\`${b}\``), `cts: ${b}`); }
  const t = docs['README.md'];
  for (const s of ['파이프나 자동 입력으로 답을 흘려 넣는 것만 막습니다', '새 콘솔 창을 띄워', '`RunUnitTests`와 `TraceExecution`은', 'mintty', '드문 경합']) assert.ok(t.includes(s), s);
  assert.equal(t.includes('임의 프로그램 실행은 막는'), false);
  assert.equal(t.includes('셸로만 실행하는 에이전트에게는 남음'), false);
});

test('cts create: README and the cts skill describe the separate short login and the remaining limit', () => {
  const t = docs['README.md'];
  const cts = read('skills/cts/SKILL.md');
  for (const [name, text] of [['README.md', t], ['skills/cts', cts]]) {
    for (const s of ['따로 짧게 로그인', '약 2초', 'CTS를 바꾸거나 릴리즈하는 기능', '아직 확인해야 합니다']) assert.ok(text.includes(s), `${name}: ${s}`);
    assert.equal(text.includes('꺼져 있습니다'), false, name);
  }
  assert.ok(t.includes('CTS를 바꿀 수 있는 vsp 프로세스'));
  assert.ok(t.includes('RAPIA 자신의 코드만 닿으며'));
  assert.equal(t.includes('`rapia_cts_create`로 CTS를 만드는 동작과'), false);
});

test('cli usability release: plugin.json and package.json carry the same version 0.4.1', () => {
  const pkg = JSON.parse(read('package.json'));
  const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(pkg.version, '0.4.1'); assert.equal(plugin.version, pkg.version);
});

test('cts target: README and the skills say the target is found from existing requests, asked otherwise, local only on request', () => {
  const t = docs['README.md'];
  const cts = read('skills/cts/SKILL.md');
  const systems = read('skills/systems/SKILL.md');
  for (const [name, text] of [['README.md', t], ['skills/cts', cts]]) {
    for (const s of ['CTS 대상', '기존 CTS에서', '기억합니다', '사용자에게 CTS 대상을 묻습니다', '사용자가 로컬 요청을 원할 때만']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  for (const [name, text] of [['README.md', t], ['skills/systems', systems]]) {
    for (const s of ['`transportTarget`', '`sapUser`', 'CTS 대상']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  assert.ok(t.includes('CTS 대상 (예: /XXX_ATO/, 모르면 비워 둠)'));
});

test('cts owner: README and the skills describe the package lookup and sapUser', () => {
  const t = docs['README.md'];
  const cts = read('skills/cts/SKILL.md');
  const systems = read('skills/systems/SKILL.md');
  for (const [name, text] of [['README.md', t], ['skills/cts', cts]]) {
    for (const s of ['사용할 CTS가 있습니까?', '설명만', 'SearchObject', '패키지를 묻지 않습니다']) assert.ok(text.includes(s), `${name}: ${s}`);
    assert.equal(/패키지 \(선택\)|패키지는 선택/.test(text), false, `${name}: package optional`);
    assert.equal(text.includes('사용자가 패키지를 말했으면'), false, name);
  }
  for (const [name, text] of [['README.md', t], ['skills/systems', systems]]) {
    for (const s of ['`sapUser`', 'SAP 사용자 ID', '로그인에는 쓰지 않습니다', '스스로 찾아', '`rapia_system_save`']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  assert.ok(t.includes('SAP 사용자 ID (CTS 소유자, 모르면 비워 둠)'));
});

test('software component: README and the skills say RAPIA fills the remembered value, asks once when unknown, never invents it', () => {
  const t = docs['README.md'];
  const cts = read('skills/cts/SKILL.md');
  const systems = read('skills/systems/SKILL.md');
  for (const [name, text] of [['README.md', t], ['skills/cts', cts], ['skills/systems', systems]]) {
    for (const s of ['소프트웨어 컴포넌트', '`softwareComponent`', '채워', '한 번만', '지어내지 않습니다']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  for (const [name, text] of [['README.md', t], ['skills/systems', systems]]) {
    for (const s of ['`sapUser`', '`transportTarget`', '`softwareComponent`']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  // system add no longer asks for it: the question text is gone and the docs say so.
  assert.equal(t.includes('소프트웨어 컴포넌트 (패키지 생성용'), false);
  assert.ok(t.includes('더 이상 묻지 않습니다'));
  assert.ok(systems.includes('묻지 않습니다'));
});

test('cli usability: README documents system edit, the list shown by system add, setup path and its consent question', () => {
  const t = docs['README.md'];
  for (const s of ['rapia system edit', '등록된 시스템 목록을 먼저 보여', '- 입력 시 지움', 'rapia setup path', '이 폴더를 사용자 PATH에 등록할까요?',
    'rapia를 어디서나 쓸 수 있게 PATH에 등록할까요?', '`bin/`', 'pathOffer', 'setx', 'PATH 등록']) assert.ok(t.includes(s), s);
});

test('0.3.1: README gives the PowerShell form of full-path commands, the editor-aware PATH guidance and the progress line', () => {
  const t = docs['README.md'];
  for (const s of ['& "<전체 경로>" setup path', '$env:Path += ";<폴더>"', 'set "PATH=%PATH%;<폴더>"', '에디터를 완전히 종료했다가 다시 켜야',
    'PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)', '뺐습니다. 이미 열려 있는 터미널에는 남아 있습니다.', '점이 움직이는 진행 표시']) assert.ok(t.includes(s), s);
  assert.equal(/(?<!& )"<전체 경로>"/.test(t), false);
  assert.equal(t.includes('`등록했습니다. 터미널을 새로 열면'), false);
});

test('review 2: README states the shim node, what binds only relay calls, the read-back target line and the unverified limits', () => {
  const t = docs['README.md'];
  const cts = read('skills/cts/SKILL.md');
  for (const s of ['RAPIA를 마지막으로 실행한 Node의 전체 경로', '다음에 플러그인(중계 서버)이나 `rapia` 명령을 실행할 때 다시 써집니다',
    'RAPIA 중계 서버를 거치는 호출에만 걸립니다', 'vsp 실행 파일을 자기 옵션으로 직접 실행', '저장된 비밀번호를 꺼내거나', 'RAPIA는 이것을 막지 못합니다',
    '프로그램을 실행할 수 있는 에이전트에게는 표의 어느 보호도 남지 않습니다',
    '`대상: <값> (SAP에서 확인)`', '`대상: <요청한 값> (SAP에서 확인하지 못함)`', '[RAPIA 경고] 요청한 대상(<요청>)과 실제 대상(<실제>)이 다릅니다.',
    '시스템 한 곳에서만 확인했습니다', '다른 사용자의 CTS까지 돌려줄 수 있는지는 확인하지 못했습니다', '만료 시각이 없습니다(세션 쿠키)',
    '두 터미널에서 동시에 실행하는 경우는 검토에서 살펴보지 않았습니다']) assert.ok(t.includes(s), s);
  for (const s of ['실제로 남는 장벽은', 'PATH의 `node`로']) assert.equal(t.includes(s), false, s);
  for (const s of ['(SAP에서 확인)', '(SAP에서 확인하지 못함)', '[RAPIA 경고] 요청한 대상']) assert.ok(cts.includes(s), `cts: ${s}`);
  const systems = read('skills/systems/SKILL.md');
  assert.equal(systems.includes('사용자가 그 파일에 브라우저에서 받은 쿠키를 직접 저장합니다'), false);
  assert.ok(systems.includes('기존 시스템의 환경(`env`), 주소, `sid`, `client`는 대화로 바꿀 수 없습니다'));
});

test('review 3: README names the remaining limits and the systems skill follows the code', () => {
  const t = docs['README.md'];
  for (const s of ['예전 코드 페이지(예: 949)', '플러그인 폴더 안의 `bin/rapia.cmd`는 여전히 `node`를 이름으로 부릅니다',
    '두 터미널에서 동시에 시스템을 바꾸면', '그 글자 그대로 저장됩니다', '되돌리지 못했습니다.', '이름에 쓸 수 없는 문자가 있어 건너뜁니다.',
    '같은 쿠키 파일을 쓰는 다른 시스템(<이름들>)의 쿠키도 지워졌습니다.', '맨 위 수준의 `number`']) assert.ok(t.includes(s), s);
  const systems = read('skills/systems/SKILL.md');
  assert.equal(systems.includes('환경을 dev에서 다른 값으로 바꾸면'), false);
  assert.ok(systems.includes('고객사, SAP 사용자 ID, CTS 대상은 질문에'));
});
