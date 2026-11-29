import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { USAGE } from '../src/cli.mjs';

const names = ['connect', 'systems', 'doctor', 'cts', 'list', 'onboarding', 'workspace', 'change'];
const read = (n) => fs.readFileSync(new URL(`../skills/${n}/SKILL.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const has = (n, ...parts) => { for (const p of parts) assert.ok(read(n).includes(p), `${n}: ${p}`); };
const desc = (n) => read(n).match(/\ndescription: (.+)/)[1];

for (const n of names) {
  test(`skill ${n} has frontmatter with name and description`, () => {
    assert.match(read(n), new RegExp(`^---\\nname: ${n}\\n`));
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
    'rapia_log', 'rapia_cts_create', 'rapia_read_other', 'rapia_vsp', 'rapia_ui_language', 'rapia_setup_status', 'rapia_app_find', 'rapia_app_create',
    'rapia_app_history', 'rapia_app_file', 'rapia_work_app', 'rapia_work_cts', 'rapia_work_names', 'rapia_wiki_find'];
  for (const n of names) for (const u of read(n).match(/rapia_[a-z_]+/g) ?? []) assert.ok(defined.includes(u), `${n}: ${u}`);
});

test('terminal commands in skills exist in the usage text', () => {
  const re = /\brapia (system|permissions|tools|vsp|log|doctor|setup)(?: ([a-z-]+))?/g;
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

test('item 1: gitattributes forces LF for text', () => {
  const g = fs.readFileSync(new URL('../.gitattributes', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(g.startsWith('* text=auto eol=lf\n'));
  assert.ok(g.includes('bin/rapia.cmd text eol=crlf'));
});

test('item 2: universal SAP tool is unusable', () => {
  for (const n of ['connect', 'cts', 'onboarding', 'workspace', 'change']) assert.match(read(n), /범용 `SAP` 도구는 사용할 수 없/, n);
});

test('item 3: refusals are reported and never worked around', () => {
  for (const n of ['connect', 'cts', 'onboarding', 'workspace', 'change']) assert.match(read(n), /RAPIA가 거절한 일은 .*우회하지 않/, n);
  has('connect', '주 연결을 그 시스템으로 바꾸지 않', '이번 세션', '`unblock`을 권하지 않');
});

test('item 4: TMP only when sure', () => {
  assert.match(read('cts'), /로컬이라고 말했거나[\s\S]*패키지를 읽어 `\$TMP`로 확인한 경우에만/);
  has('cts', '확실하지 않으면');
});

test('item 5: definition of a task', () => {
  has('cts', '사용자의 요청 하나', '다른 프로그램이나 패키지', '다른 시스템', '다시 묻습니다', '그 작업 안에서는');
});

test('item 6: cookie registration', () => {
  has('systems', 'rapia system add', '`cookie`', '쿠키 파일 위치를 출력');
});

test('item 7: the user runs terminal commands', () => {
  for (const n of ['doctor', 'systems']) has(n, '사용자가 직접 실행', '`permissions migrate`를 직접 실행하지 않');
  has('systems', '`rapia doctor`와 `rapia log`는 읽기 전용이라 에이전트가 직접 실행해도 됩니다');
});

test('item 8: no unverified task-number claim', () => {
  assert.ok(!read('cts').includes('하위 태스크'));
  has('cts', 'CTS 번호가 필요하다');
});

test('item 9: passwords never repeated', () => {
  for (const n of names) assert.match(read(n), /되풀이하지 않고[^\n]*명령줄에/, n);
});

test('item 10: rapia_system_save described per schema', () => {
  has('systems', '대화로는 이름을 바꿀 수 없', '`customer`', '`env`', '`client`', '`sid`', '`language`', '`user`',
    '`https://`', '3자리', 'dev, qa, prd', '기본 인증 방식으로 등록', '`saml`이나 `cookie`', 'basic 시스템은');
  assert.ok(!/이름[^\n]*고칩니다/.test(read('systems')));
});

test('item 11: connect arguments and read rule', () => {
  has('connect', '`system`', '목록 번호나 이름', '현재 연결(과 같은 시스템의 보조 연결)을 끝냅니다', '이미 연결된 시스템이면 거절',
    'Get, Search, Grep, List, Find, Compare, Analyze, Check, UI5Get, UI5List', 'SyntaxCheck, RunQuery, GitTypes, PrettyPrint', '`GetSource`');
});

test('item 12: cts create needs writable connection; wrong target stops', () => {
  has('cts', '읽기 전용이 아닌', '다른 시스템이면 즉시 멈추');
});

test('item 13: doctor openwiki sentence matches doctor output', () => {
  has('doctor', '주의 항목', 'npm install -g openwiki@latest', '사용자가 올리라고 할 때만');
});

test('item 14: descriptions carry trigger words', () => {
  const need = {
    cts: ['WriteSource', 'EditSource', 'CreateTable', 'CreatePackage', 'ImportFromFile', 'Activate', 'CTS 번호가 없'],
    systems: ['시스템 등록', '비번 설정', '주소 변경', '읽기 전용', '로그인 막힘 해제', '기존 설정 가져오기'],
    doctor: ['설치 점검', '연결이 안 될 때', '허용 창'],
    connect: ['연결'],
  };
  for (const [n, words] of Object.entries(need)) {
    assert.ok(!desc(n).includes(': '), `${n} colon`);
    for (const w of words) assert.ok(desc(n).includes(w), `${n}: ${w}`);
  }
});

// --- Final review: I2, I5, M10, M14 in the skills ---

test('final review: skills say terminal-only commands are refused outside a real terminal and show the new rules', () => {
  has('systems', '실제 터미널이 아니면', 'rapia system options "<이름>" -- <옵션>', '--allowed-packages <패키지>', '--block-free-sql', '--disallowed-ops <글자>',
    'rapia system export <파일>', 'rapia system import <파일>', '`sid`, `client`는 대화로 바꿀 수 없습니다', '기존 시스템의 `auth`는 대화로 바꿀 수 없습니다');
  has('doctor', '실제 터미널이 아니면 거절');
  has('cts', '아직 확인하지 못했습니다', '[RAPIA 경고]', 'CallRFC', 'Release로 시작', 'Remove, Drop, Undeploy, Purge');
  has('connect', 'SAP가 로그인을 거부했습니다', '읽기 전용으로 등록돼 있습니다');
});

test('cli usability: the systems skill documents system edit, the list shown by system add, and setup path', () => {
  has('systems', 'rapia system edit', '등록된 시스템 목록을 먼저 보여', '- 입력 시 지움', '이름 바꾸기',
    'rapia setup path', '이 폴더를 사용자 PATH에 등록할까요?', '전체 경로', 'setup path`를 직접 실행하지 않');
});

test('cli usability: the doctor skill explains the PATH line and leaves setup path to the user', () => {
  has('doctor', 'PATH 등록', 'rapia setup path', 'setup path`를 직접 실행하지 않', '전체 경로');
});

test('0.3.1: the skills write full-path commands in the PowerShell form and explain the editor restart', () => {
  for (const name of ['systems', 'doctor']) {
    const t = read(name);
    assert.ok(t.includes('& "<전체 경로>"'), name);
    assert.equal(/(?<!& )"<전체 경로>"/.test(t), false, name);
  }
  has('systems', '$env:Path += ";<폴더>"', '에디터를 완전히 종료했다가 다시 켜야', '이 프로그램을 다시 시작하면 적용');
});

test('list skill only shows the list; connect takes a number or name written in the request and otherwise asks', () => {
  has('list', '`rapia_systems`를 부릅니다', '그대로 보여줍니다', '/rapia:connect <번호>', '`rapia_connect`를 부르지 않습니다', '묻거나 권하지 않습니다');
  assert.ok(desc('list').includes('목록') && !desc('list').includes(': '));
  has('connect', '`/rapia:connect 2`', '`/rapia:list`', '목록을 보여주거나 묻지 않고 바로 3번으로', '사용자의 답을 기다립니다',
    '대상을 짐작하지 않습니다', '등록된 시스템이 하나뿐이어도 묻습니다', '사용자가 적은 그대로 넘깁니다');
});

test('onboarding skill: the flow with its binding strings, one question at a time', () => {
  const t = read('onboarding');
  assert.ok(!desc('onboarding').includes(':'));
  for (const w of ['처음', '등록된 시스템이 없을 때', '시작']) assert.ok(desc('onboarding').includes(w), w);
  has('onboarding', '질문은 하나만', '건너뜁니다', '`rapia_setup_status`', 'RAPIA 초기 설정을 시작합니다. 지금 상태를 확인했습니다.',
    '1단계. vsp를 설치할까요? (SAP에 접속하는 프로그램이며 GitHub에서 내려받습니다)', "{ action: 'install' }",
    '등록된 시스템이 있습니다. 하나 더 등록할까요?', '2단계. 연결할 SAP 시스템을 등록합니다. 몇 가지만 여쭙겠습니다.',
    '시스템 이름을 정해 주세요. (예: ACME Dev)', '고객사 이름을 알려 주세요. (비워도 됩니다)',
    '어느 환경입니까? 개발(DEV), 품질(QA), 운영(PRD) 중에서 골라 주세요.', '품질과 운영 환경은 읽기 전용으로 등록됩니다.',
    '접속 주소를 알려 주세요. (브라우저 주소창의 https://로 시작하는 부분)',
    '클라이언트 번호를 알려 주세요. (숫자 3자리, 모르면 SAP 화면 오른쪽 위 사용자 메뉴의 정보에서 볼 수 있습니다)',
    '로그인할 때 휴대폰 패스코드 같은 2단계 인증을 넣습니까?', '로그인 아이디를 알려 주세요. (이메일 형식)', '이대로 등록할까요?',
    '`rapia_system_save`', '등록했습니다. 이제 비밀번호만 남았습니다. 비밀번호는 대화에 적지 않습니다. 터미널(Cursor나 VS Code라면 아래쪽 터미널 패널)에서 이 명령을 실행하고 입력해 주세요.',
    'rapia system set-password <번호>', '끝나면 "했어"라고 말씀해 주세요.', '등록했습니다. 이제 로그인 정보(쿠키)만 남았습니다. 방법은 둘 중 하나입니다.',
    'rapia system cookie <번호>', 'rapia system login <번호>', 'rapia setup path', '연결을 시도하지 않습니다',
    '3단계. 이제 직접 연결해 보겠습니다. 먼저 /rapia:list 를 실행해 보세요.', '목록에서 번호를 확인하셨으면 /rapia:connect <번호> 를 실행해 보세요.',
    '`rapia_connect`를 부르지 않습니다', '연결을 확인해 보겠습니다.', "{ query: 'CL_ABAP_TYPEDESCR', exact: true }",
    '조회도 정상입니다. 초기 설정이 끝났습니다.', '다른 시스템을 등록하려면 /rapia:onboarding 을 다시 실행하세요.',
    '주소, 클라이언트, SID, 환경, 인증 방식, 읽기 전용 상태를 바꾸려 하지 않습니다');
  assert.ok(t.indexOf('시스템 이름을 정해') < t.indexOf('고객사 이름을') && t.indexOf('고객사 이름을') < t.indexOf('어느 환경입니까')
    && t.indexOf('어느 환경입니까') < t.indexOf('접속 주소를') && t.indexOf('접속 주소를') < t.indexOf('클라이언트 번호를')
    && t.indexOf('클라이언트 번호를') < t.indexOf('2단계 인증을 넣습니까') && t.indexOf('2단계 인증을 넣습니까') < t.indexOf('로그인 아이디를'));
});

test('onboarding: list and connect continue the flow and pass the first-time hint on', () => {
  for (const n of ['list', 'connect']) has(n, 'onboarding 스킬의 초기 설정이 진행 중이면', '/rapia:onboarding');
});

test('workspace skill: find first, ask before creating, file by-products, record at the end', () => {
  const t = read('workspace');
  const d = desc('workspace');
  assert.ok(!d.includes(':'));
  for (const w of ['프로그램', '앱 폴더', '질문', '분석', '수정', '신규 개발', '기록']) assert.ok(d.includes(w), w);
  has('workspace', '`rapia_app_find`', '`rapia_app_create`', '`rapia_app_history`', '`root`', '절대 경로', '고객사', '묻습니다',
    'README와 이력 파일', '한 줄로 말합니다', '어느 폴더인지 묻습니다', '사용자가 동의할 때만', '맨 위에',
    '이 프로그램의 앱 폴더가 없습니다. 만들까요? 폴더 이름에 쓸 한글 이름을 알려 주세요.', '한글 이름을 알려준 뒤에만', '지어내지 않습니다',
    '사용자가 폴더 없이 하자고 말한 경우', '`mail`', '`spec`', '`design`', '`source`', '`frontend`', '`data`', '`notes`',
    '`Mail`', '`plan`', '`refactoring`', '`export-raw`', '`import-ready`', '`src`', '`QA 검증데이터`', '`troubleshooting`', '`guide`', '`reference`',
    'README와 이력 파일 말고는 두지 않습니다', '빈 폴더를 만들지 않습니다', '비번, 쿠키, 세션 값은 어떤 파일에도 넣지 않습니다',
    '묻지 않고 작업의 일부로', '사용자가 쓴 섹션은 지우지 않습니다', '무엇을 기록했는지 한 줄로', '읽기만 한 질문에는 이력을 남기지 않습니다',
    '- 고객사: <고객사>', '- 프로그램 ID:', '- 패키지:', '- 이력 파일:', 'list, connect 스킬', 'systems, onboarding 스킬', 'doctor 스킬');
  assert.ok(t.indexOf('`rapia_app_find`를') < t.indexOf('`rapia_app_create`를') && t.indexOf('`rapia_app_create`를') < t.indexOf('`rapia_app_history`를'));
});

test('workspace skill: OpenWiki pages are read and answered from before SAP; data and writes go to SAP', () => {
  const d = desc('workspace');
  assert.ok(d.includes('OpenWiki'));
  has('workspace', '## OpenWiki 문서 참조', '`rapia_wiki_find`', 'Dev/Openwiki/<고객사>/openwiki', '직접 답', '페이지 목록',
    '<고객사> 위키 <날짜> 기준', '데이터', 'SAP에서 소스를 다시 읽', '오래됐을 수 있', '`openwiki_search`', '사용자가 직접');
  const t = read('workspace');
  assert.ok(t.indexOf('## 2. 앱 폴더 찾기') < t.indexOf('## OpenWiki 문서 참조') && t.indexOf('## OpenWiki 문서 참조') < t.indexOf('## 5. 끝나면 기록'));
});

test('review 5 W1, W2, W8: the workspace skill treats only the header as a link, lets the user choose, and handles a missing ID', () => {
  const t = read('workspace');
  has('workspace', '`- 프로그램 ID:` 줄뿐입니다', '`README에 이 ID가 나오는 폴더 (연결 미확인)`', '`프로그램을 알 수 없는 폴더`', '사용자에게 보여주고 고르게 합니다',
    '짐작해서 폴더를 정하지 않습니다', '고객사가 작업하는 시스템의 고객사와 다른 폴더는 사용자가 그 폴더를 쓰라고 말하기 전에는 읽어 들이거나 기록하지 않습니다',
    '`같은 고객사의 폴더가 이미 이 프로그램에 연결돼 있습니다`', '그 폴더를 쓸지 묻습니다', '`참고: 이 ID가 나오는 다른 폴더`', '빈 목록 `[]`', '그 한 줄만 파일 도구로 채웁니다');
  assert.equal(t.includes('그 폴더를 씁니다'), false);
  assert.equal(t.includes('기존 파일에는 덧붙이기만 합니다'), false);
});

test('workspace: the cts skill records finished writes and the onboarding final message names the app folder', () => {
  has('cts', '쓰기 작업이 끝나면 workspace 스킬이 말하는 대로');
  has('onboarding', '프로그램 작업은 작업 폴더의 Dev/고객사-앱 한글명 폴더에 정리되고, 작업이 끝나면 자동으로 기록됩니다.');
  const t = read('onboarding');
  assert.ok(t.indexOf('조회도 정상입니다') < t.indexOf('Dev/고객사-앱 한글명') && t.indexOf('Dev/고객사-앱 한글명') < t.indexOf('다른 시스템을 등록하려면'));
});

test('review 5 O4: onboarding refuses an existing name, keeps the port, announces the terminal yes and explains the read-only note', () => {
  has('onboarding', '같은 이름', '다른 이름을 묻습니다', '이미 있는 시스템을 고치지 않습니다', '포트', 'https://acme.example.invalid:44300',
    '`yes` 입력을 받는다고 미리 알려줍니다', '대화에서 등록했으니', '터미널에서 확인하기 전이라 읽기 전용');
  has('systems', '확인 전', '확인 여부는 대화로 정하거나 바꿀 수 없습니다');
});

test('change skill: the plan is shown and approved before any write, and a transport answer is not approval', () => {
  has('change', '이대로 진행할까요?', '진행하라고 답한 뒤에만', '근거', 'CDS 뷰', '어느 클래스의 어느 메서드', '정해야 하는 것',
    'CTS 번호나 CTS 설명을 알려준 것', '답하지 않은 질문은 승인되지 않은 것입니다', '계획에 없는 오브젝트', '승인 전에 쓰기 도구를 부르지 않습니다');
  has('cts', 'change 스킬이 말하는 대로 변경 계획과 새 오브젝트 이름', 'CTS 번호나 CTS 설명을 받은 것은 수정 승인이 아닙니다');
});

test('change skill: new object names follow existing objects, are never invented, and are confirmed first', () => {
  has('change', '이름을 지어내지 않습니다', '`GetPackage`', '근거가 된 기존 오브젝트 이름', '네이밍 규칙 문서가 있으면 그 규칙이 기존 이름보다 먼저',
    '이름을 제안하지 않고 사용자에게 묻습니다', '사용자가 이름을 확인하기 전에는 그 오브젝트를 만들지 않습니다', '다른 이름으로 만들지 않고 멈추고 묻습니다');
});

test('workspace skill: verification data files are named [customer]-env-content-date and renamed only after the user confirms', () => {
  has('workspace', '[고객사]-환경-내용-날짜.확장자', '`DEV`, `QA`, `PRD` 가운데 하나', '검증 데이터에만 적용합니다', '짐작하지 않습니다',
    '`원래 이름 -> 새 이름`으로 보여주고 사용자가 확인한 뒤에만', '기존 파일을 덮어쓰지 않습니다', '` (2)`', '`rapia_status`가 보여주는 연결된 시스템의 값');
});

test('workspace skill: a file handed over in the conversation is not moved under its original name', () => {
  has('workspace', '대화 중에 사용자가 파일 경로를 주거나', '원래 이름 그대로 옮기지 않습니다');
  assert.ok(desc('workspace').includes('검증 데이터 파일을 건네거나'));
});

test('0.7.0 work gate: the skills declare the app folder, the CTS and the confirmed names, and use rapia_app_file', () => {
  has('workspace', '`rapia_work_app`', '`{ none: true }`', '사용자가 폴더 없이 하라고 말한 경우에만', '`rapia_app_file`', '이름 형식이 아닌 검증 데이터 파일:',
    '평소의 파일 도구나 셸로 옮기거나 이름을 바꾸지 않고', '작업 관문');
  has('cts', '`rapia_work_cts`', '사용자가 바꾸라고 한 뒤에만', '이 작업의 CTS로 스스로 정하고', '작업 관문');
  has('change', '`rapia_work_names`', '확인받은 이름을 그대로 등록', '스스로 등록해 다시 시도하지 않습니다', '작업 관문');
});

test('0.7.1 typed names: the change skill registers each new object with its type', () => {
  has('change', '`{ names: [{ name, type }] }`', '이름이 같아도 종류가 다르면 따로 등록', '종류로만 등록돼 있습니다', 'DDLS', 'BDEF');
});

// --- i18n: language rule, English phrases tables, onboarding language question ---
const LANG_RULE = '언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.';
const PHRASES_HEAD = '## English phrases';
const TABLE_HEADER = '| 한국어 | English | 종류 |';
const HANGUL = /[가-힣]/;
// Spans that are commands, paths, placeholders or the user's own words, not phrases the agent says or quotes.
const NOT_A_PHRASE = [
  /^(rapia |& |\$env|set "|--|\/rapia|;|PATH=)/, /^Dev\/[^ ]*$/, /^Dev\/고객사-앱 한글명\/$/, /^<[^>]*>$/,
  /^(해|했어|진행해|반영해|확인해봐|봐줘|~하고 싶어|~해야 하는데|다시 연결해|2번에 연결해|QA에서 확인해봐|출고 금액에 고정자산 항목 추가|ZCL_X의 메서드 M에서 상수 10을 20으로 바꿔)$/,
  /^와 제어 문자/, /^QA 검증데이터$/, // an existing folder name to recognize, not text to say
];
const splitSkill = (n) => {
  const t = read(n);
  const i = t.indexOf(`\n${PHRASES_HEAD}\n`);
  return { body: i < 0 ? t : t.slice(0, i), table: i < 0 ? '' : t.slice(i) };
};
const phrasesOf = (body) => {
  const noCode = body.replace(/```[\s\S]*?```/g, '');
  const out = new Set();
  const ticks = [...noCode.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  const rest = noCode.replace(/`[^`\n]+`/g, ' ');
  const quotes = [...rest.matchAll(/"([^"\n]+)"/g)].map((m) => m[1]);
  for (const s of [...ticks, ...quotes]) if (HANGUL.test(s) && !NOT_A_PHRASE.some((r) => r.test(s))) out.add(s);
  return out;
};
const rowsOf = (table) => table.split('\n').filter((l) => l.startsWith('|')).slice(2).map((l) => {
  const c = l.replace(/^\|\s*/, '').replace(/\s*\|\s*$/, '').split(/\s\|\s/);
  return { ko: c[0], en: c[1], kind: c[2] };
});

test('every skill has the language rule and an English phrases table', () => {
  for (const n of names) {
    const t = read(n);
    assert.ok(t.includes(LANG_RULE), `${n}: language rule`);
    assert.ok(t.includes(`\n${PHRASES_HEAD}\n`), `${n}: heading`);
    assert.ok(splitSkill(n).table.includes(TABLE_HEADER), `${n}: table header`);
    const afterTitle = t.slice(t.search(/^# /m)).replace(/^[^\n]*\n/, '');
    assert.ok(afterTitle.startsWith(`\n${LANG_RULE}\n`), `${n}: the rule paragraph must follow the title line`);
    for (const r of rowsOf(splitSkill(n).table)) assert.ok(r.en && ['말', '응답'].includes(r.kind), `${n}: bad row ${r.ko}`);
  }
});

test('every fixed Korean phrase and quoted response has an English entry', () => {
  for (const n of names) {
    const { body, table } = splitSkill(n);
    const have = new Set(rowsOf(table).map((r) => r.ko));
    for (const p of phrasesOf(body)) assert.ok(have.has(p), `${n}: no English entry for ${p}`);
  }
});

test('quoted responses match the English catalog', async () => {
  const { catalogs } = await import('../src/i18n/index.mjs');
  const texts = [];
  const walk = (v) => {
    if (typeof v === 'string') texts.push(v);
    else if (typeof v === 'function') { for (const a of ['X', ['X']]) { try { const r = v(a, a, a, a, a); if (typeof r === 'string') texts.push(r); } catch { /* skip */ } } }
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(catalogs.en);
  for (const n of names) {
    for (const r of rowsOf(splitSkill(n).table).filter((x) => x.kind === '응답')) {
      const pieces = r.en.split(/<[^>]*>|\.\.\./).map((s) => s.trim()).filter((s) => s.length >= 3);
      assert.ok(pieces.length > 0, `${n}: too short ${r.en}`);
      for (const piece of pieces) assert.ok(texts.some((t) => t.includes(piece)), `${n}: not in the en catalog: ${piece}`);
    }
  }
});

test('onboarding asks the language first when it is not chosen', () => {
  const t = read('onboarding');
  const a = t.indexOf('## 언어 고르기');
  assert.ok(a > 0 && a < t.indexOf('## 상태 확인'));
  const sec = t.slice(a, t.indexOf('## 상태 확인'));
  for (const p of ['언어를 골라 주세요 / Choose a language: kor / en', '`rapia_ui_language`', '`rapia_setup_status`', '`언어:`', '`Language:`']) assert.ok(sec.includes(p), p);
});

test('skill descriptions carry English after a slash', () => {
  for (const n of names) {
    const d = desc(n);
    const m = d.match(/ \/ ([A-Z][^:]+)$/);
    assert.ok(m && /[a-z]{3,} [a-z]{3,}/.test(m[1]) && !HANGUL.test(m[1]), `${n}: ${d.slice(-80)}`);
  }
});
