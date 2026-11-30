import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { USAGE } from '../src/cli.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// The README is the short guide; the details live in five doc files under docs/.
const DOC_FILES = ['docs/commands.md', 'docs/cts.md', 'docs/safety.md', 'docs/limits.md', 'docs/workspace.md'];
// Each doc file has an English version next to it (docs/x.md -> docs/x.en.md).
const EN_DOC_FILES = DOC_FILES.map((p) => p.replace(/\.md$/, '.en.md'));
const docs = Object.fromEntries(['README.md', 'README.en.md', ...DOC_FILES, ...EN_DOC_FILES, 'docs/spikes/2026-11-vsp.md'].map((p) => [p, read(p)]));
// "The documentation says X somewhere" (and negative checks): the README and the four doc files together.
const guide = ['README.md', ...DOC_FILES].map((p) => docs[p]).join('\n');
// The command and tool checks also cover the English README and the English doc files.
const named = [guide, docs['README.en.md'], ...EN_DOC_FILES.map((p) => docs[p])].join('\n');
// Each key is the file where the text now belongs; each string must appear in that file.
const expectIn = (where) => {
  for (const [name, list] of Object.entries(where)) for (const s of list) assert.ok(docs[name].includes(s), `${name}: ${s}`);
};

test('every rapia command in the README and the doc files exists in the usage text', () => {
  // An English word after the command ("rapia doctor in a terminal") is prose, not a subcommand.
  const re = /\brapia (system|permissions|tools|vsp|log|doctor)(?: (?!(?:in|to|and|or|with|from|for|on|is|as|at)\b)([a-z][a-z-]*))?/g;
  let count = 0;
  for (const m of named.matchAll(re)) {
    const cmd = m[2] ? `rapia ${m[1]} ${m[2]}` : `rapia ${m[1]}`;
    assert.ok(USAGE.includes(cmd), cmd);
    count++;
  }
  assert.ok(count > 10);
});

test('the README and the doc files name only tools the relay defines', () => {
  const defined = ['rapia_systems', 'rapia_connect', 'rapia_disconnect', 'rapia_status', 'rapia_system_save',
    'rapia_log', 'rapia_cts_create', 'rapia_read_other', 'rapia_vsp', 'rapia_ui_language', 'rapia_setup_status', 'rapia_app_find', 'rapia_app_create',
    'rapia_app_history', 'rapia_app_file', 'rapia_work_app', 'rapia_work_cts', 'rapia_work_names', 'rapia_wiki_find'];
  for (const u of named.match(/(?<![a-z_])rapia_[a-z_]+/g) ?? []) assert.ok(defined.includes(u), u);
});

// I12: generic patterns only; the test itself must not name a real customer, host or system id.
const REAL_LOOKING = [/my\d{5,}\.s4hana/i, /\.cloud\.sap\b/i, /\b[A-Z]{3}K9\d{5}\b/];

test('the documents contain no customer host, system id or transport number', () => {
  const skills = Object.fromEntries(['connect', 'systems', 'doctor', 'cts', 'list', 'onboarding', 'workspace', 'change'].map((n) => [`skills/${n}`, read(`skills/${n}/SKILL.md`)]));
  for (const [name, text] of Object.entries({ ...docs, ...skills })) {
    for (const re of REAL_LOOKING) assert.equal(re.test(text), false, `${name}: ${re}`);
  }
});

test('no Hanja and no emoji in the documents', () => {
  for (const [name, text] of Object.entries(docs)) assert.equal(/[一-鿿\u{1F300}-\u{1FAFF}]/u.test(text), false, name);
});

test('doc split: the README is short, links to the five doc files, and each exists and is non-empty', () => {
  const t = docs['README.md'];
  assert.ok(t.length <= 14000, `README.md is ${t.length} characters`);
  for (const p of DOC_FILES) {
    assert.ok(t.includes(`](${p})`), `README links to ${p}`);
    assert.ok(fs.existsSync(new URL(`../${p}`, import.meta.url)), `${p} exists`);
    assert.ok(docs[p].trim().length > 0, `${p} is non-empty`);
  }
});

test('README install: from the public GitHub repository, with the update commands, and a license section', () => {
  const t = docs['README.md'];
  // The npm route: both READMEs install the published package by its package.json name, then register its folder.
  const pkgName = JSON.parse(read('package.json')).name;
  assert.equal(pkgName, '@rapia/rapia');
  for (const r of [t, docs['README.en.md']]) {
    for (const s of [`npm install -g ${pkgName}`, 'claude plugin marketplace add "$(npm root -g)\\@rapia\\rapia"', `npm install -g ${pkgName}@latest`]) assert.ok(r.includes(s), s);
  }
  // The repository is public: no README may tell installers they need access to it.
  assert.equal(/비공개|접근 권한이 있어야/.test(t), false, 'README.md: private-repository note');
  assert.equal(/repository is private|needs access to/i.test(docs['README.en.md']), false, 'README.en.md: private-repository note');
  for (const s of ['claude plugin marketplace add YimFun9/RAPIA', 'claude plugin install rapia@rapia',
    'claude plugin marketplace update rapia', 'claude plugin update rapia@rapia', 'rapia vsp install']) assert.ok(t.includes(s), s);
  assert.equal(t.includes('<이 저장소 폴더의 경로>'), false, 'local-folder install is in docs/commands.md');
  assert.ok(docs['docs/commands.md'].includes('claude plugin marketplace add <이 저장소 폴더의 경로>'));
  const license = t.slice(t.indexOf('## 라이선스'));
  assert.ok(t.includes('## 라이선스'));
  for (const s of ['vsp', 'https://github.com/oisee/vibing-steampunk', 'MIT']) assert.ok(license.includes(s), `license: ${s}`);
});

test('README safety: the one sentence on what binds only relay calls', () => {
  const t = docs['README.md'];
  for (const s of ['RAPIA 중계 서버를 거치는 호출에만 걸리며', '프로그램을 실행할 수 있는 에이전트', 'RAPIA가 막지 못합니다']) assert.ok(t.includes(s), s);
});

test('final review: the docs state the limits, the protection table and the corrected behaviour (I13, I5, I9, M14)', () => {
  expectIn({
    'docs/limits.md': ['알려진 한계', '$TMP` 통로', '--read-only`와 `--disallowed-ops D`', '틀린 비밀번호의 실제 오류 문구', 'SAML 세션 만료의 실제 신호',
      '`.env` 파일을 읽는지 확인하지 못했습니다'],
    'docs/safety.md': ['공급망', 'DPAPI와 600 파일은', '데이터 파일을 고칠 수 있는 에이전트에게 남는 보호'],
    'docs/commands.md': ['부르는 즉시 내려받습니다', '응답 앞부분이 각각 2000자까지', '비번, 로그인 기록은 바꾸지 않습니다', 'rapia tools show-before-connect on|off',
      '와일드카드', '터미널에서 직접 실행해야 합니다'],
  });
  assert.equal(guide.includes('내려받기 전에 동의를 묻습니다'), false);
});

test('follow-up K: the safety doc and the cts skill name every default-blocked tool and the docs state the real limits', async () => {
  const { BLOCKED_TOOLS } = await import('../src/guards.mjs');
  const cts = read('skills/cts/SKILL.md');
  for (const b of BLOCKED_TOOLS) { assert.ok(docs['docs/safety.md'].includes(`\`${b}\``), b); assert.ok(cts.includes(`\`${b}\``), `cts: ${b}`); }
  expectIn({
    'docs/commands.md': ['파이프나 자동 입력으로 답을 흘려 넣는 것만 막습니다'],
    'docs/safety.md': ['새 콘솔 창을 띄워'],
    'docs/limits.md': ['`RunUnitTests`와 `TraceExecution`은', 'mintty', '드문 경합'],
  });
  assert.equal(guide.includes('임의 프로그램 실행은 막는'), false);
  assert.equal(guide.includes('셸로만 실행하는 에이전트에게는 남음'), false);
});

test('cts create: the cts doc and the cts skill describe the separate short login and the remaining limit', () => {
  const t = docs['docs/cts.md'];
  const cts = read('skills/cts/SKILL.md');
  for (const [name, text] of [['docs/cts.md', t], ['skills/cts', cts]]) {
    for (const s of ['따로 짧게 로그인', '약 2초', 'CTS를 바꾸거나 릴리즈하는 기능', '아직 확인해야 합니다']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  for (const [name, text] of [['docs', guide], ['skills/cts', cts]]) assert.equal(text.includes('꺼져 있습니다'), false, name);
  expectIn({ 'docs/limits.md': ['CTS를 바꿀 수 있는 vsp 프로세스', 'RAPIA 자신의 코드만 닿으며'] });
  assert.equal(guide.includes('`rapia_cts_create`로 CTS를 만드는 동작과'), false);
});

test('plugin.json and package.json carry the same version 0.9.0', () => {
  const pkg = JSON.parse(read('package.json'));
  const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(pkg.version, '0.9.0'); assert.equal(plugin.version, pkg.version);
});

test('cts target: the cts doc and the skills say the target is found from existing requests, asked otherwise, local only on request', () => {
  const t = docs['docs/cts.md'];
  const cts = read('skills/cts/SKILL.md');
  const systems = read('skills/systems/SKILL.md');
  for (const [name, text] of [['docs/cts.md', t], ['skills/cts', cts]]) {
    for (const s of ['CTS 대상', '기존 CTS에서', '기억합니다', '사용자에게 CTS 대상을 묻습니다', '사용자가 로컬 요청을 원할 때만']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  for (const [name, text] of [['docs/cts.md', t], ['skills/systems', systems]]) {
    for (const s of ['`transportTarget`', '`sapUser`', 'CTS 대상']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  expectIn({ 'docs/commands.md': ['CTS 대상 (예: /XXX_ATO/, 모르면 비워 둠)'] });
});

test('cts owner: the cts doc and the skills describe the package lookup and sapUser', () => {
  const t = docs['docs/cts.md'];
  const cts = read('skills/cts/SKILL.md');
  const systems = read('skills/systems/SKILL.md');
  for (const [name, text] of [['docs/cts.md', t], ['skills/cts', cts]]) {
    for (const s of ['사용할 CTS가 있습니까?', '설명만', 'SearchObject', '패키지를 묻지 않습니다']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  for (const [name, text] of [['docs', guide], ['skills/cts', cts]]) {
    assert.equal(/패키지 \(선택\)|패키지는 선택/.test(text), false, `${name}: package optional`);
    assert.equal(text.includes('사용자가 패키지를 말했으면'), false, name);
  }
  for (const [name, text] of [['docs/cts.md', t], ['skills/systems', systems]]) {
    for (const s of ['`sapUser`', 'SAP 사용자 ID', '로그인에는 쓰지 않습니다', '스스로 찾아', '`rapia_system_save`']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  expectIn({ 'docs/commands.md': ['SAP 사용자 ID (CTS 소유자, 모르면 비워 둠)'] });
});

test('software component: the cts doc and the skills say RAPIA fills the remembered value, asks once when unknown, never invents it', () => {
  const t = docs['docs/cts.md'];
  const cts = read('skills/cts/SKILL.md');
  const systems = read('skills/systems/SKILL.md');
  for (const [name, text] of [['docs/cts.md', t], ['skills/cts', cts], ['skills/systems', systems]]) {
    for (const s of ['소프트웨어 컴포넌트', '`softwareComponent`', '채워', '한 번만', '지어내지 않습니다']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  for (const [name, text] of [['docs/cts.md', t], ['skills/systems', systems]]) {
    for (const s of ['`sapUser`', '`transportTarget`', '`softwareComponent`']) assert.ok(text.includes(s), `${name}: ${s}`);
  }
  // system add no longer asks for it: the question text is gone and the docs say so.
  assert.equal(guide.includes('소프트웨어 컴포넌트 (패키지 생성용'), false);
  assert.ok(t.includes('더 이상 묻지 않습니다'));
  assert.ok(systems.includes('묻지 않습니다'));
});

test('cli usability: the commands doc documents system edit, the list shown by system add, setup path and its consent question', () => {
  expectIn({
    'docs/commands.md': ['rapia system edit', '등록된 시스템 목록을 먼저 보여', '- 입력 시 지움', 'rapia setup path', '이 폴더를 사용자 PATH에 등록할까요?',
      'rapia를 어디서나 쓸 수 있게 PATH에 등록할까요?', '`bin/`', 'pathOffer', 'setx', 'PATH 등록'],
  });
});

test('0.3.1: the commands doc gives the PowerShell form of full-path commands, the editor-aware PATH guidance and the progress line', () => {
  expectIn({
    'docs/commands.md': ['& "<전체 경로>" setup path', '$env:Path += ";<폴더>"', 'set "PATH=%PATH%;<폴더>"', '에디터를 완전히 종료했다가 다시 켜야',
      'PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)', '뺐습니다. 이미 열려 있는 터미널에는 남아 있습니다.', '점이 움직이는 진행 표시'],
  });
  assert.equal(/(?<!& )"<전체 경로>"/.test(guide), false);
  assert.equal(guide.includes('`등록했습니다. 터미널을 새로 열면'), false);
});

test('review 2: the docs state the shim node, what binds only relay calls, the read-back target line and the unverified limits', () => {
  const cts = read('skills/cts/SKILL.md');
  expectIn({
    'docs/limits.md': ['RAPIA를 마지막으로 실행한 Node의 전체 경로', '다음에 플러그인(중계 서버)이나 `rapia` 명령을 실행할 때 다시 써집니다',
      '시스템 한 곳에서만 확인했습니다', '다른 사용자의 CTS까지 돌려줄 수 있는지는 확인하지 못했습니다', '만료 시각이 없습니다(세션 쿠키)',
      '두 터미널에서 동시에 실행하는 경우는 검토에서 살펴보지 않았습니다'],
    'docs/safety.md': ['RAPIA 중계 서버를 거치는 호출에만 걸립니다', 'vsp 실행 파일을 자기 옵션으로 직접 실행', '저장된 비밀번호를 꺼내거나', 'RAPIA는 이것을 막지 못합니다',
      '프로그램을 실행할 수 있는 에이전트에게는 표의 어느 보호도 남지 않습니다'],
    'docs/cts.md': ['`대상: <값> (SAP에서 확인)`', '`대상: <요청한 값> (SAP에서 확인하지 못함)`', '[RAPIA 경고] 요청한 대상(<요청>)과 실제 대상(<실제>)이 다릅니다.'],
  });
  for (const s of ['실제로 남는 장벽은', 'PATH의 `node`로']) assert.equal(guide.includes(s), false, s);
  for (const s of ['(SAP에서 확인)', '(SAP에서 확인하지 못함)', '[RAPIA 경고] 요청한 대상']) assert.ok(cts.includes(s), `cts: ${s}`);
  const systems = read('skills/systems/SKILL.md');
  assert.equal(systems.includes('사용자가 그 파일에 브라우저에서 받은 쿠키를 직접 저장합니다'), false);
  assert.ok(systems.includes('기존 시스템의 환경(`env`), 주소, `sid`, `client`는 대화로 바꿀 수 없습니다'));
});

test('review 3: the docs name the remaining limits and the systems skill follows the code', () => {
  expectIn({
    'docs/limits.md': ['예전 코드 페이지(예: 949)', '플러그인 폴더 안의 `bin/rapia.cmd`는 여전히 `node`를 이름으로 부릅니다',
      '두 터미널에서 동시에 시스템을 바꾸면', '그 글자 그대로 저장됩니다'],
    'docs/commands.md': ['되돌리지 못했습니다.', '이름에 쓸 수 없는 문자가 있어 건너뜁니다.', '같은 쿠키 파일을 쓰는 다른 시스템(<이름들>)의 쿠키도 지워졌습니다.'],
    'docs/cts.md': ['맨 위 수준의 `number`'],
  });
  const systems = read('skills/systems/SKILL.md');
  assert.equal(systems.includes('환경을 dev에서 다른 값으로 바꾸면'), false);
  assert.ok(systems.includes('고객사, SAP 사용자 ID, CTS 대상은 질문에'));
});

test('onboarding: the README starts registration with /rapia:onboarding, lists it, counts seven skills, and writes the number first', () => {
  const t = docs['README.md'];
  const sec = t.slice(t.indexOf('## 시스템 등록과 연결'), t.indexOf('## 자주 쓰는 명령'));
  assert.ok(sec.indexOf('/rapia:onboarding') >= 0 && sec.indexOf('/rapia:onboarding') < sec.indexOf('### 직접 등록하기'));
  assert.ok(t.includes('| `/rapia:onboarding` | Claude Code |'));
  assert.ok(t.includes('스킬 여덟 개'));
  assert.ok(t.includes('rapia system cookie 3'));
  assert.equal(/이름\\?\|번호/.test(guide), false);
  expectIn({ 'docs/commands.md': ['rapia_setup_status', '/rapia:onboarding', '환경 (개발 DEV / 품질 QA / 운영 PRD)',
    '환경은 개발(DEV), 품질(QA), 운영(PRD) 중 하나여야 합니다.', '등록된 시스템이 없습니다. 처음이면 /rapia:onboarding 을 실행하세요.'] });
});

test('README planned updates: a section after the limits and before the docs, marked as not available yet', () => {
  const t = docs['README.md'];
  const start = t.indexOf('## 앞으로 추가할 것');
  assert.ok(start > t.indexOf('## 꼭 알아야 할 한계') && start < t.indexOf('## 문서'));
  const sec = t.slice(start, t.indexOf('## 문서'));
  for (const s of ['아직 들어 있지 않습니다', '네이밍 규칙', '템플릿']) assert.ok(sec.includes(s), s);
  assert.equal(sec.toLowerCase().includes('openwiki'), false);
  assert.equal(sec.includes('앱 폴더'), false);
});

test('workspace: the README section with the four rules, the example and the automatic note; the command row; the details doc', () => {
  const t = docs['README.md'];
  const sec = t.slice(t.indexOf('## 작업 폴더'), t.indexOf('\n## ', t.indexOf('## 작업 폴더') + 1));
  for (const s of ['프로그램마다 `Dev/고객사-앱 한글명/` 폴더를 둔다.', '새 요청이 오면 그 폴더부터 읽고 시작한다. 없으면 폴더와 README, HISTORY 뼈대를 만든다.',
    '부산물은 정해진 하위 폴더로 분류한다 (`mail`, `spec`, `design`, `source`, `frontend`, `data`, `notes`).',
    '작업이 끝나면 README를 현행화하고 HISTORY에 무엇을 왜 바꿨는지 기록한다.', 'Dev/ACME-매출정산', '매번 시키지 않아도', '](docs/workspace.md)']) {
    assert.ok(sec.includes(s), s);
  }
  assert.ok(t.includes('| `/rapia:workspace` | Claude Code |'));
  assert.ok(t.includes('스킬 여덟 개(onboarding, list, connect, systems, doctor, cts, workspace, change)'));
  expectIn({
    'docs/workspace.md': ['<root>/Dev', '- 고객사: <고객사>', '- 프로그램 ID: <ID들>', '- 패키지: <패키지>', '- 이력 파일: HISTORY.md', '## 목적', '## 오브젝트 구조',
      '## 주요 필터와 필드', '## 사용 방법', '앞 40줄', '`HISTORY.md`, `변경이력.md`, `CHANGELOG.md`', '# 변경 이력', '- 무엇을: <바꾼 것>', '- 왜: <이유>',
      '- CTS: <번호 또는 없음>', '- 오브젝트: <이름들>', '`QA 검증데이터`', '`refactoring`', '`import-ready`', '`troubleshooting`', '`rapia_app_find { root, query }`',
      '`rapia_app_create { root, customer, name, programIds, package? }`', '`rapia_app_history { root, folder, date?, title, what, why, transport?, objects? }`',
      '프로그램을 알 수 없는 폴더', '앱 폴더가 아직 없습니다.', '예약 이름', '드라이브 문자', '파일 내용과 기록 내용은 남기지 않습니다'],
  });
});

test('review 5 W9: README and the workspace doc say what the tools and the agent may change; no append-only claim about the README', () => {
  const t = docs['README.md'];
  const sec = t.slice(t.indexOf('## 작업 폴더'), t.indexOf('\n## ', t.indexOf('## 작업 폴더') + 1));
  const ws = docs['docs/workspace.md'];
  for (const [name, text] of [['README', sec], ['docs/workspace.md', ws]]) {
    for (const s of ['앱 폴더 도구 세 개는 기존 내용을 바꾸거나 줄이지 않습니다(새 파일을 만들고 이력에 기록을 덧붙이기만 합니다).',
      '앱 폴더의 README는 에이전트가 평소의 파일 도구로 현행화하며, 적힌 내용을 바로잡을 수는 있지만 사용자가 쓴 섹션은 지우지 않습니다.']) {
      assert.ok(text.includes(s), `${name}: ${s}`);
    }
    assert.equal(text.includes('덮어쓰지 않습니다(덧붙이기만 합니다)'), false, name);
    assert.equal(text.includes('기존 파일은 덮어쓰지 않고 덧붙이기만 합니다'), false, name);
  }
});

test('review 5 W1, W3, W4, W7, W8: the workspace doc and the README limits state the new rules', () => {
  expectIn({
    'docs/workspace.md': ['네트워크 공유 폴더는 작업 폴더로 쓸 수 없습니다.', '`- 프로그램 ID:` 줄뿐입니다', '연결 미확인', 'README에 이 ID가 나오는 폴더 (연결 미확인)',
      '`외 <n>개`', '같은 고객사의 폴더가 이미 이 프로그램에 연결돼 있습니다: <폴더>', '참고: 이 ID가 나오는 다른 폴더', '빈 목록',
      '이력 파일이 UTF-8이 아니어서 추가하지 않았습니다: <파일>. UTF-8로 저장한 뒤 다시 시도하세요.',
      '이력 파일이 다른 위치와 하드 링크로 이어져 있어 쓰지 않았습니다: <파일>', '서식 문자', '배타적 생성'],
  });
  const limits = docs['README.md'].slice(docs['README.md'].indexOf('## 꼭 알아야 할 한계'), docs['README.md'].indexOf('## 앞으로 추가할 것'));
  assert.ok(limits.includes('네트워크 공유 폴더'));
  assert.equal(docs['docs/workspace.md'].includes('임시 파일에 쓴 뒤'), false);
});

test('review 5 O6: the docs describe the unconfirmed state, name the cookie files, and the README has the row', () => {
  expectIn({
    'docs/safety.md': ['대화로 등록한 시스템 확인', '항상 읽기 전용으로 연결됩니다', '`cookies/<id>.txt`', '같은 사용자의 어느 프로그램이나 쓸 수 있습니다',
      '터미널에서 확인하기 전인 시스템은 읽기 전용으로만 연결됩니다', '시스템 ID를 쿠키에서 확인해 저장했습니다'],
    'docs/commands.md': ['이 시스템은 대화에서 등록됐습니다. 주소와 환경이 맞습니까? (yes 입력)', '터미널에서 확인하기 전이라 읽기 전용',
      '비슷한 이름의 시스템이 이미 있습니다'],
    'README.md': ['| 대화로 등록한 시스템 확인 |'],
  });
});

test('review 5 final round N9: the docs say where rapia_status, setup status and the list show an unconfirmed system', () => {
  for (const p of ['docs/commands.md', 'docs/safety.md']) {
    for (const s of ['`터미널 확인: 확인 전 (대화에서 등록한 시스템이라 읽기 전용)`', '` · 확인 전`', '상태 열에 `확인 전`']) assert.ok(docs[p].includes(s), `${p}: ${s}`);
    assert.equal(docs[p].includes('`rapia_status`와 `rapia_setup_status`와 `rapia system list`의 상태 열'), false, p);
  }
  expectIn({ 'docs/commands.md': ['`시스템 ID: <SID> (쿠키에서 확인)`', '가져온 새 시스템은', '이 시스템은 아직 확인 전입니다'] });
});

test('0.7.0 work gate: the docs list the new tools and describe the gate with its limits', () => {
  for (const t of ['rapia_app_file', 'rapia_work_app', 'rapia_work_cts', 'rapia_work_names']) assert.ok(docs['docs/commands.md'].includes(`\`${t}`), t);
  const safety = docs['docs/safety.md'];
  for (const s of ['## 작업 관문', '사용자에게 실제로 물었는지 확인하지 못합니다', '평소의 파일 명령이나 셸로', 'internal: work_gate', '끄는 설정이나 숨은 인자는 없습니다']) {
    assert.ok(safety.includes(s), s);
  }
  for (const s of ['`rapia_work_cts`', '자동으로 이 작업의 CTS로 정해지고']) assert.ok(docs['docs/cts.md'].includes(s), s);
  for (const s of ['`rapia_app_file { root, folder, source, env, content, date?, customer? }`', '`rapia_work_app { root, folder }`', '이름 형식이 아닌 검증 데이터 파일:']) {
    assert.ok(docs['docs/workspace.md'].includes(s), s);
  }
  assert.ok(docs['README.md'].includes('| 작업 관문 |'));
});

test('0.7.1 typed names: the docs say a new object is registered with its name and its type', () => {
  assert.ok(docs['docs/commands.md'].includes('`rapia_work_names { names: [{ name, type }] }`'));
  const safety = docs['docs/safety.md'];
  for (const s of ['이름과 종류가 모두 등록한 것과 같으면 통과', '종류를 알 수 없는 호출은 그 이름이 어느 종류로든 등록돼 있으면 통과', '같은 이름의 CDS 뷰를 등록했어도 동작 정의(BDEF)는 따로 등록']) {
    assert.ok(safety.includes(s), s);
  }
  assert.ok(docs['README.md'].includes('이름과 종류를 `rapia_work_names`로 등록'));
});

test('0.7.0 fix round 1: the docs state the type-aware name check, CloneObject, the kept CTS and the narrower data file rules', () => {
  const safety = docs['docs/safety.md'];
  for (const s of ['`CloneObject`는 `target_name`', 'FUGR/FF', '`mode`나 `method`와 관계없이 항상 확인', '`DeployZip`', '맨 위 목록의 항목만']) assert.ok(safety.includes(s), s);
  assert.ok(docs['docs/cts.md'].includes('이미 다른 CTS가 정해져 있으면 바꾸지 않고'));
  const ws = docs['docs/workspace.md'];
  for (const s of ['`.xlsx .xls .xlsm .csv .tsv`', '`~/.vsp`', '`RAPIA_HOME`', '원래 파일을 지우지 못했습니다']) assert.ok(ws.includes(s), s);
  assert.equal(guide.includes('.tsv .txt'), false);
});

test('openwiki: README, workspace doc and commands doc describe the wiki folder and order', () => {
  const t = docs['README.md'];
  const start = t.indexOf('## OpenWiki 문서 참조');
  assert.ok(start > t.indexOf('## 작업 폴더') && start < t.indexOf('## 앞으로 추가할 것'), 'section order');
  const sec = t.slice(start, t.indexOf('\n## ', start + 1));
  for (const s of ['### 좋은 점', '### 동작', '### 설정', 'https://github.com/langchain-ai/openwiki', 'npm install -g openwiki',
    'Dev/Openwiki/', 'abapGit', '데이터', 'SAP에서 소스를 다시 읽']) assert.ok(sec.includes(s), s);
  const intro = t.slice(0, t.indexOf('## 요구 사항'));
  assert.ok(intro.includes('OpenWiki') && intro.includes('(#openwiki-문서-참조)'), 'intro mentions it');
  const ws = read('docs/workspace.md');
  for (const s of ['`rapia_wiki_find { root, customer, query }`', 'Dev/Openwiki/<고객사>/openwiki']) assert.ok(ws.includes(s), s);
  assert.ok(read('docs/commands.md').includes('`rapia_wiki_find`'));
});

test('openwiki: the setup says the wiki is a real folder in Dev and names every way a customer is registered', () => {
  const t = docs['README.md'];
  const start = t.indexOf('### 설정', t.indexOf('## OpenWiki 문서 참조'));
  const sec = t.slice(start, t.indexOf('\n## ', start));
  assert.ok(sec.includes('링크로 연결하면 읽지 않습니다'), 'link refused');
  assert.ok(sec.includes('고객사(`customer`)'), 'customer field');
  assert.equal(sec.includes('`rapia system add`로 등록한'), false);
  const ws = read('docs/workspace.md');
  assert.ok(ws.includes('Dev 밖을 가리키는 링크라서 읽지 않았습니다'));
  assert.ok(ws.includes('다른 위치를 가리키는 링크라서 읽지 않았습니다'));
  assert.ok(ws.includes('끊어진 링크입니다'));
  assert.ok(ws.includes('항목 수 한도와 관계없이'));
  assert.ok(ws.includes('위키 폴더 밖을 가리키는 파일과 폴더는 건너뜁니다'));
  for (const s of ['있는 고객사 폴더', '1 MiB를 넘어 검색하지 않은 페이지', '앞 2000개 항목만', '읽은 양이 많아']) assert.ok(ws.includes(s), s);
  assert.ok(ws.includes('Dev/Openwiki는 OpenWiki 문서 자리라서 앱 폴더로 쓸 수 없습니다.'));
});

test('README languages: each README links the other on its first line, and the English one keeps the same sections', () => {
  const ko = docs['README.md'];
  const en = docs['README.en.md'];
  assert.equal(ko.split('\n')[0], '**한국어** | [English](README.en.md)');
  assert.equal(en.split('\n')[0], '[한국어](README.md) | **English**');
  const heads = (t) => t.split('\n').filter((l) => /^#{2,4} /.test(l)).map((l) => l.match(/^#+/)[0].length);
  assert.deepEqual(heads(en), heads(ko), 'same heading levels in the same order');
  // Every relative link of either README points to a file that exists, and every in-page anchor to a heading
  // (GitHub's slug: lower case, punctuation dropped, spaces to dashes).
  const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-');
  for (const [name, t] of [['README.md', ko], ['README.en.md', en]]) {
    const anchors = new Set(t.split('\n').filter((l) => /^#+ /.test(l)).map((l) => slug(l.replace(/^#+ /, ''))));
    for (const [, target] of t.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(target)) continue;
      if (target.startsWith('#')) assert.ok(anchors.has(target.slice(1)), `${name}: ${target}`);
      else assert.ok(fs.existsSync(new URL(`../${target}`, import.meta.url)), `${name}: ${target}`);
    }
  }
  for (const s of ['https://github.com/langchain-ai/openwiki', 'npm install -g openwiki', 'Dev/Openwiki/', 'rapia_wiki_find']) assert.ok(en.includes(s), s);
});

// Markdown without fenced code blocks; headings inside a block are file examples, not headings of the doc.
const outsideFences = (t) => t.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '');
const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-');

test('doc languages: each doc file and its English version link each other on the first line and keep the same headings', () => {
  const heads = (t) => outsideFences(t).split('\n').filter((l) => /^#{1,4} /.test(l)).map((l) => l.match(/^#+/)[0].length);
  for (const [i, ko] of DOC_FILES.entries()) {
    const en = EN_DOC_FILES[i];
    const base = (p) => p.slice('docs/'.length);
    assert.equal(docs[ko].split('\n')[0], `**한국어** | [English](${base(en)})`, ko);
    assert.equal(docs[en].split('\n')[0], `[한국어](${base(ko)}) | **English**`, en);
    assert.deepEqual(heads(docs[en]), heads(docs[ko]), `${en}: same heading levels in the same order`);
    // Tables keep their rows.
    const rows = (t) => outsideFences(t).split('\n').filter((l) => l.startsWith('|')).length;
    assert.equal(rows(docs[en]), rows(docs[ko]), `${en}: same number of table rows`);
  }
});

test('doc languages: the English docs link English docs, every link resolves, and Hangul appears only in code', () => {
  for (const p of EN_DOC_FILES) {
    const t = docs[p];
    const anchors = new Set(outsideFences(t).split('\n').filter((l) => /^#+ /.test(l)).map((l) => slug(l.replace(/^#+ /, ''))));
    for (const [, target] of t.split('\n').slice(1).join('\n').matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(target)) continue;
      const [file, anchor] = target.split('#');
      if (!file) { assert.ok(anchors.has(anchor), `${p}: ${target}`); continue; }
      assert.ok(fs.existsSync(new URL(`../docs/${file}`, import.meta.url)), `${p}: ${target}`);
      // Another doc or the README: the English one. The vsp spike note exists only in Korean.
      if (!file.startsWith('spikes/')) assert.match(file, /\.en\.md$/, `${p}: ${target}`);
    }
    const prose = outsideFences(t).split('\n').slice(1).join('\n').replace(/`[^`\n]*`/g, '');
    assert.equal(/[가-힣ㄱ-ㆎ]/.test(prose), false, `${p}: Hangul outside code: ${prose.match(/.*[가-힣ㄱ-ㆎ].*/)?.[0]}`);
  }
  // The English README points to the English docs.
  for (const p of EN_DOC_FILES) assert.ok(docs['README.en.md'].includes(`](${p})`), `README.en.md links to ${p}`);
  for (const p of DOC_FILES) assert.equal(docs['README.en.md'].includes(`](${p})`), false, `README.en.md still links to ${p}`);
});
