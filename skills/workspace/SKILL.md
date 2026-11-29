---
name: workspace
description: 특정 SAP 프로그램이나 앱에 관한 요청(질문, 분석, 수정, 신규 개발)이 오면 그 앱 폴더를 먼저 찾아 읽고, 없으면 만들고, 작업 중 나온 자료를 하위 폴더에 정리하고, 작업이 끝나면 기록하려고 사용. 사용자가 엑셀 같은 검증 데이터 파일을 건네거나 앱 폴더에 넣었다고 할 때도 파일 이름을 정하고 옮기기 전에 사용. 프로그램 구조나 로직을 묻는 질문에 답하기 전에 그 고객사의 OpenWiki 문서를 찾을 때도 사용 / Use when a request is about a specific SAP program or app (question, analysis, change or new development), to find and read its app folder first, create it if missing, file the material from the work in subfolders, and record the result when the work ends, also when the user hands over a verification data file such as Excel before naming and moving it, and before answering a question about program structure or logic by looking up the customer OpenWiki documents
---

# 앱 폴더

언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.

프로그램마다 작업 폴더의 `Dev/고객사-앱 한글명/` 폴더를 둡니다(예: `Dev/ACME-매출정산`). 새 요청이 오면 그 폴더부터 읽고 시작하고, 작업이 끝나면 README를 현행화하고 이력 파일에 무엇을 왜 바꿨는지 기록합니다. 사용자가 매번 시키지 않아도 이렇게 합니다.

앱 폴더 도구(`rapia_app_find`, `rapia_app_create`, `rapia_app_history`, 검증 데이터 파일을 옮기는 `rapia_app_file`, 작업 앱 폴더를 정하는 `rapia_work_app`)의 `root`에는 작업 폴더(Claude Code를 연 폴더)의 절대 경로를 넘깁니다. 이 도구들은 SAP 연결 없이 동작하고 SAP를 건드리지 않습니다.

## 1. 고객사와 프로그램 정하기

- 고객사는 연결된 시스템의 고객사입니다(`rapia_status`의 `고객사:` 줄). 연결이 없거나 고객사가 비어 있으면 사용자에게 묻습니다.
- 프로그램은 요청에 적힌 프로그램 ID나 이름입니다. 요청에서 알 수 없으면 묻습니다. 짐작하지 않습니다.

## 2. 앱 폴더 찾기

`rapia_app_find`를 `{ root, query }`로 부릅니다. `query`에는 프로그램 ID를 넣고, ID를 모르면 이름의 일부를 넣습니다.

폴더가 프로그램과 연결되는 것은 README 머리말의 `- 프로그램 ID:` 줄뿐입니다. 결과는 세 묶음으로 나옵니다(있는 것만).

- `앱 폴더`: 머리말로 연결된 폴더입니다. 하나이고 고객사가 작업하는 시스템의 고객사와 같으면, 다른 일보다 먼저 그 폴더의 README와 이력 파일(결과의 `이력 파일`)을 읽고 어느 폴더를 읽었는지 한 줄로 말합니다(예: `Dev/ACME-매출정산의 README와 HISTORY.md를 읽었습니다.`). 여럿이면 목록을 보여주고 어느 폴더인지 묻습니다.
- `README에 이 ID가 나오는 폴더 (연결 미확인)`: README에 그 ID가 나오기만 하는 폴더입니다(참고한 프로그램, 복사해 온 프로그램일 수 있습니다). 연결된 것으로 여기지 않고 사용자에게 보여주고 고르게 합니다.
- `프로그램을 알 수 없는 폴더`: 머리말로 연결되지 않은 나머지 폴더의 이름입니다(README에 프로그램 ID가 전혀 없거나, 찾는 것과 다른 ID 모양의 단어만 나오는 폴더). 맞아 보이는 폴더가 있으면 사용자에게 보여주고 그 폴더가 맞는지 묻습니다.

후보 폴더나 알 수 없는 폴더를 사용자가 골랐으면 README 맨 위에 아래 머리말을 넣을지 묻고, 사용자가 동의할 때만 기존 README의 맨 위에 넣습니다. README의 나머지 내용은 그대로 둡니다. README가 없는 폴더면 머리말과 빈 섹션으로 README.md를 새로 만들지 묻습니다.

에이전트가 짐작해서 폴더를 정하지 않습니다. 고객사가 작업하는 시스템의 고객사와 다른 폴더는 사용자가 그 폴더를 쓰라고 말하기 전에는 읽어 들이거나 기록하지 않습니다.

```
# <앱 한글명>

- 고객사: <고객사>
- 프로그램 ID: <ID들, 쉼표로 구분>
- 패키지: <패키지, 모르면 비움>
- 이력 파일: <그 폴더의 이력 파일 이름>
```

## 3. 없으면 만들기

찾지 못하면 그렇다고 말하고 이렇게 묻습니다: `이 프로그램의 앱 폴더가 없습니다. 만들까요? 폴더 이름에 쓸 한글 이름을 알려 주세요.`

- 사용자가 한글 이름을 알려준 뒤에만 `rapia_app_create`를 `{ root, customer, name, programIds, package }`로 부릅니다. 이름을 지어내지 않습니다. `package`는 아는 경우에만 넘깁니다.
- 신규 개발이라 아직 프로그램 ID가 없으면 `programIds`에 빈 목록 `[]`을 넘깁니다. 머리말의 `- 프로그램 ID:` 줄이 비어 있게 되며, ID가 정해지면 그 한 줄만 파일 도구로 채웁니다.
- 거절되면 이유를 그대로 전합니다. `같은 고객사의 폴더가 이미 이 프로그램에 연결돼 있습니다` 응답이면 그 폴더를 사용자에게 보여주고 그 폴더를 쓸지 묻습니다.
- 결과에 `참고: 이 ID가 나오는 다른 폴더`가 있으면 그 목록을 사용자에게 알립니다. 그 폴더들은 다른 고객사의 폴더이거나 README에 ID가 나오기만 하는 폴더이므로, 사용자가 말하기 전에는 읽거나 기록하지 않습니다.
- 폴더 없이 넘어가는 것은 기록할 필요가 없는 짧은 조회이고 사용자가 폴더 없이 하자고 말한 경우뿐입니다.

## 작업 앱 폴더 정하기

폴더를 골랐거나 만들었으면 바로 `rapia_work_app`을 `{ root, folder }`로 부릅니다(`folder`는 `rapia_app_find`나 `rapia_app_create`가 돌려준 경로). 이걸 부르기 전에는 SAP 쓰기 도구가 거절됩니다. `rapia_app_create`가 성공해도 저절로 정해지지 않습니다.

- 사용자가 폴더 없이 하라고 말한 경우에만 `{ none: true }`로 부릅니다. 에이전트가 스스로 폴더 없이 정하지 않습니다.
- 대화 중에 다른 앱으로 작업이 바뀌면 그 앱 폴더로 다시 부릅니다.
- 앱 폴더를 정한 뒤의 쓰기 결과에 `[RAPIA] 작업이 끝나면 rapia_app_history로 이력을 기록하세요` 줄이 붙으면, 작업이 끝날 때 5번대로 기록합니다.

## OpenWiki 문서 참조

고객사 소스를 OpenWiki로 문서화해 둔 위키가 `Dev/Openwiki/<고객사>/openwiki`에 있습니다(고객사마다 하나). 프로그램에 관한 질문(구조, 로직, 관계, 위치)이면 앱 폴더를 읽은 다음, SAP를 조회하기 전에 이 위키를 봅니다.

1. `rapia_wiki_find`를 `{ root, query }`로 부릅니다. `query`에는 프로그램 ID나 오브젝트 이름을 넣습니다. `customer`는 연결이 없거나 사용자가 다른 고객사를 말했을 때만 넘깁니다(비우면 연결된 시스템의 고객사).
2. 결과에 나온 페이지(많이 나오는 순)와 필요하면 시작 페이지를 평소의 파일 도구로 읽습니다.
3. 읽은 내용으로 사용자 질문에 직접 답합니다. 페이지 목록이나 경로를 사용자에게 넘기지 않습니다. 답 끝에 `<고객사> 위키 <날짜> 기준` 한 줄을 붙입니다(날짜는 결과의 `마지막 갱신`).
4. 위키가 없거나, 관련 페이지가 없거나, 내용이 부족하거나, 사용자가 지금 SAP 상태를 원하면 SAP에서 조회합니다.

- 데이터 확인(테이블 값, 현재 상태)은 위키가 아니라 SAP에서 합니다.
- SAP에 쓰기 전에는 위키가 아니라 SAP에서 소스를 다시 읽습니다. 위키는 abapGit으로 받은 시점의 소스입니다.
- 위키 내용과 SAP에서 읽은 소스가 다르면 위키가 오래됐을 수 있다고 사용자에게 알립니다.
- OpenWiki 도구(`openwiki_search`, `openwiki_read`)가 연결돼 있으면 추가로 써도 됩니다.
- 위키를 만들거나 갱신하는 것은 사용자가 직접 합니다. 에이전트는 OpenWiki를 실행하지 않고 위키 파일을 고치지 않습니다.

## 4. 작업 중 자료 정리

작업에서 나온 파일과 사용자가 준 파일은 평소의 파일 도구로 맞는 하위 폴더에 넣습니다. 앱 폴더 바로 아래에는 README와 이력 파일 말고는 두지 않습니다.

| 하위 폴더 | 넣는 것 |
| --- | --- |
| `mail` | 요청 메일, 회신 초안 |
| `spec` | 컨설턴트 스펙, 요건 자료 |
| `design` | 설계서, 개선 계획 |
| `source` | 백엔드 소스 덤프, 내보내기 |
| `frontend` | 화면 소스, 서비스 메타데이터 |
| `data` | 검증 데이터, 조회 결과 |
| `notes` | 문제 해결 기록, 가이드, 참고 자료 |

- 하위 폴더는 파일을 넣을 때만 만듭니다. 빈 폴더를 만들지 않습니다.
- 같은 용도의 다른 이름 폴더가 이미 있으면(대소문자 무시) 그 폴더를 쓰고 새로 만들지 않습니다. `Mail`은 mail, `plan`과 `refactoring`은 design, `export-raw`, `import-ready`, `src`는 source, `QA 검증데이터`는 data, `troubleshooting`, `guide`, `reference`는 notes입니다.
- 기존 폴더를 옮기거나 이름을 바꾸지 않습니다. 기존 파일을 지우거나 통째로 바꾸지 않습니다. 기존 파일을 옮기거나 이름을 바꾸는 것은 아래 "검증 데이터 파일 이름"에서 사용자가 확인한 경우뿐입니다. README는 5번대로 현행화하고, 이력 파일은 `rapia_app_history`로 덧붙이기만 합니다.
- 비번, 쿠키, 세션 값은 어떤 파일에도 넣지 않습니다.

## 검증 데이터 파일 이름

검증 데이터 파일(화면에서 내보낸 엑셀, 조회 결과 등 `data`에 넣는 파일)은 이름만 보고 어느 시스템의 어떤 데이터인지 알 수 있어야 합니다. 이름은 이 형식으로 붙입니다.

```
[고객사]-환경-내용-날짜.확장자
예: [ACME]-QA-1000 플랜트 A100 자재-2026-11-23.xlsx
```

- 고객사는 앱 폴더의 고객사, 환경은 `DEV`, `QA`, `PRD` 가운데 하나, 내용은 조회 조건이나 대상(플랜트, 자재, 기간 등), 날짜는 그 데이터를 뽑은 날(`YYYY-MM-DD`)입니다.
- 내용에는 파일 이름에 쓸 수 없는 문자(`\ / : * ? " < > |`)를 넣지 않습니다. 같은 이름이 이미 있으면 확장자 앞에 ` (2)`, ` (3)`을 붙입니다. 기존 파일을 덮어쓰지 않습니다.
- 이 규칙은 검증 데이터에만 적용합니다. 메일, 스펙, 설계서 같은 다른 파일은 받은 이름 그대로 둡니다.

사용자가 넣어 둔 파일(대화 중에 사용자가 파일 경로를 주거나 파일을 넣었다고 말한 경우도 같습니다. 그 파일을 읽어 분석하는 것은 바로 해도 되지만, `data`로 옮기는 것은 아래 순서로 이름을 확인받은 뒤에만 합니다. 원래 이름 그대로 옮기지 않습니다):

1. `rapia_app_find` 결과의 앱 폴더에 `이름 형식이 아닌 검증 데이터 파일:` 목록이 붙어 있으면 그 목록을 그대로 사용자에게 보여주고 파일마다 묻습니다. 그 밖에 폴더 바로 아래에 검증 데이터로 보이는 파일이 있어도 같습니다.
2. 파일마다 어느 환경에서 뽑은 어떤 데이터인지, 언제 뽑았는지 묻습니다. 파일 내용이나 수정 시각이나 현재 연결된 시스템으로 환경과 내용을 짐작하지 않습니다. 사용자가 날짜를 모른다고 하면 파일의 수정 날짜를 쓰겠다고 말하고 씁니다.
3. 바꿀 이름과 옮길 위치(`data`)를 `원래 이름 -> 새 이름`으로 보여주고 사용자가 확인한 뒤에만 `rapia_app_file`을 `{ root, folder, source, env, content, date }`로 불러 옮깁니다(`source`는 파일의 절대 경로, 고객사는 README 머리말에서 RAPIA가 채우며 머리말에 없을 때만 `customer`를 넘깁니다). 파일 내용은 바꾸지 않습니다. 평소의 파일 도구나 셸로 옮기거나 이름을 바꾸지 않고, 원래 이름 그대로 `data`에 넣지 않습니다. 결과의 `원래 이름 -> 새 경로` 줄을 사용자에게 알립니다.
4. 사용자가 그대로 두라고 한 파일은 건드리지 않고, 그 대화에서 다시 묻지 않습니다.

에이전트가 만드는 파일: 연결된 시스템에서 조회한 결과를 파일로 저장할 때는 같은 형식으로 이름을 붙입니다. 고객사와 환경은 `rapia_status`가 보여주는 연결된 시스템의 값을, 날짜는 오늘을 씁니다. `rapia_read_other`로 다른 시스템에서 읽은 데이터면 그 시스템의 환경을 씁니다.

## 5. 끝나면 기록

SAP에서 무엇을 바꾼 작업이나 남겨 둘 결과가 나온 작업이 끝나면 묻지 않고 작업의 일부로 합니다.

1. README의 섹션(`목적`, `오브젝트 구조`, `주요 필터와 필드`, `사용 방법`)을 지금 상태에 맞게 고칩니다. RAPIA나 사용자가 쓴 내용에 덧붙이거나 틀린 것을 바로잡는 것이며, 사용자가 쓴 섹션은 지우지 않습니다.
2. `rapia_app_history`를 `{ root, folder, title, what, why, transport, objects }`로 한 번 부릅니다. `folder`는 `rapia_app_find`나 `rapia_app_create`가 돌려준 경로입니다. `what`은 무엇을 바꿨는지, `why`는 왜 바꿨는지, `transport`는 이 작업에서 쓴 CTS 번호(없으면 넘기지 않음), `objects`는 바꾼 오브젝트 이름들입니다. 날짜는 오늘로 들어갑니다.
3. 무엇을 기록했는지 한 줄로 말합니다(예: `Dev/ACME-매출정산/HISTORY.md에 기록했습니다: 2026-11-23 청구 보류 해제 수정`).

읽기만 한 질문에는 이력을 남기지 않습니다. 이력 파일은 파일 도구로 고치지 않고 `rapia_app_history`로만 덧붙입니다.

## 쓰지 않는 경우

시스템 목록 보기나 연결(list, connect 스킬), 시스템 등록(systems, onboarding 스킬), RAPIA 자체 설정과 점검(doctor 스킬)에는 쓰지 않습니다.

## 하지 않는 것

- 앱 한글명, 고객사, 프로그램 ID를 지어내지 않습니다.
- RAPIA가 거절한 일은 사용자에게 알리고, 다른 도구나 다른 연결이나 다른 경로로 우회하지 않습니다. 앱 폴더 도구가 거절한 경로에 파일 도구로 대신 쓰지 않습니다. 쓰기 도구가 작업 관문(앱 폴더, CTS, 새 오브젝트 이름)으로 거절되면 그 문구대로 사용자에게 묻고, 사용자가 말하지 않은 폴더 없음이나 CTS나 이름을 스스로 정해 넘어가지 않습니다.
- 범용 `SAP` 도구는 사용할 수 없습니다. 개별 도구를 씁니다.
- 비번이나 쿠키를 대화에 적었더라도 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않으며, 어떤 파일에도 적지 않습니다.

## English phrases

The README header for an existing README is written by hand in the language that README is already written in (Korean labels for a Korean README). New folders are created by `rapia_app_create` in the current language. English template:

```
- Customer: <customer>
- Program ID: <IDs, comma-separated>
- Package: <package, empty if unknown>
- History file: <the folder's history file name>
```

| 한국어 | English | 종류 |
| --- | --- | --- |
| 고객사: | Customer: | 응답 |
| - 프로그램 ID: | - Program ID: | 말 |
| 앱 폴더 | app folder(s) | 응답 |
| 이력 파일 | History file: | 응답 |
| README에 이 ID가 나오는 폴더 (연결 미확인) | folder(s) whose README mentions this ID (link not confirmed) | 응답 |
| 프로그램을 알 수 없는 폴더 | folder(s) whose program is unknown | 응답 |
| 이 프로그램의 앱 폴더가 없습니다. 만들까요? 폴더 이름에 쓸 한글 이름을 알려 주세요. | There is no app folder for this program. Shall I create one? Tell me the Korean name to use in the folder name. | 말 |
| 같은 고객사의 폴더가 이미 이 프로그램에 연결돼 있습니다 | A folder of the same customer is already linked to this program | 응답 |
| 참고: 이 ID가 나오는 다른 폴더 | Note: other folders that mention this ID | 응답 |
| [RAPIA] 작업이 끝나면 rapia_app_history로 이력을 기록하세요 | [RAPIA] When the work is done, record the history with rapia_app_history | 응답 |
| <고객사> 위키 <날짜> 기준 | <customer> wiki as of <date> | 말 |
| 마지막 갱신 | Last updated | 응답 |
| QA 검증데이터 | QA verification data | 말 |
| 이름 형식이 아닌 검증 데이터 파일: | Verification data files not following the name format: | 응답 |
| 원래 이름 -> 새 이름 | original name -> new name | 말 |
| 원래 이름 -> 새 경로 | original name -> new path | 말 |
| 목적 | Purpose | 말 |
| 오브젝트 구조 | Object structure | 말 |
| 주요 필터와 필드 | Key filters and fields | 말 |
| 사용 방법 | How to use | 말 |
| 검증 데이터 파일 이름 | Verification data file names | 말 |
| Dev/ACME-매출정산의 README와 HISTORY.md를 읽었습니다. | I read the README and HISTORY.md of Dev/ACME-SalesSettlement. | 말 |
| Dev/ACME-매출정산/HISTORY.md에 기록했습니다: 2026-11-23 청구 보류 해제 수정 | Recorded in Dev/ACME-SalesSettlement/HISTORY.md: 2026-11-23 Fix for releasing the billing hold | 말 |
