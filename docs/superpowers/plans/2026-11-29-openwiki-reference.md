# OpenWiki 참조 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 프로그램 질문이 오면 에이전트가 SAP보다 먼저 `Dev/Openwiki/<고객사>/openwiki/`의 OpenWiki 문서를 찾아 읽고 답하게 하는 `rapia_wiki_find` 도구와 안내를 넣는다.

**Architecture:** 새 모듈 `src/wiki.mjs`가 위키 폴더를 찾고 `.md` 페이지를 문자열 검색해 에이전트용 텍스트를 돌려준다(`src/workspace.mjs`의 경로 안전 함수를 재사용). 릴레이가 이 도구를 SAP 연결 없이 노출하고, 고객사가 인자로 없으면 연결된 시스템의 고객사를 쓴다. 서버 안내문(INSTRUCTIONS)과 workspace 스킬이 "프로그램 질문은 앱 폴더 → 위키 → SAP, 데이터는 SAP, 쓰기 전에는 SAP 소스"를 지시한다.

**Tech Stack:** Node.js 20+ ESM, `node:test`, 외부 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-11-29-openwiki-reference-design.md`

## Global Constraints

- 새 실행 의존성 없음. OpenWiki를 실행하거나 부르지 않는다(README: "RAPIA는 그 밖에 openwiki를 포함하거나 부르지 않습니다" 유지).
- 위키 도구는 SAP 연결 없이 동작하고 파일을 읽기만 한다. 아무것도 쓰지 않는다.
- 읽는 모든 경로는 링크를 따라간 뒤에도 `<root>/Dev` 안이어야 한다(`realInside`).
- 로그 이벤트에 파일 내용, 검색어, 일치 줄을 넣지 않는다.
- 폴더 규칙: `<root>/Dev/Openwiki/<고객사>/openwiki/`. 세 단계 모두 대소문자를 가리지 않고 찾는다.
- 사용자에게 보이는 문구와 도구 설명은 한국어.
- 버전 0.8.0 (`package.json`, `.claude-plugin/plugin.json`).

## Review Focus

- `Dev/Openwiki` 폴더가 `rapia_app_find` 결과에 앱 폴더로 섞여 나오면 안 된다 → Task 1 테스트 `findApps skips the Openwiki folder`.
- 고객사 폴더나 위키 안의 링크가 `Dev` 밖을 가리키면 그 파일을 읽지 않는다 → Task 1 테스트 `a page linking outside Dev is skipped`(링크를 만들 수 없는 환경에서는 skip).
- 아주 큰 위키에서 멈추지 않는다: 파일 2000개, 파일당 1 MiB까지만 읽는다 → Task 1 테스트 `big files are skipped`.
- 고객사 이름에 경로 문자(`..`, `/`)가 오면 거절한다 → Task 1 테스트 `a customer that is not one folder name is refused`.
- 연결된 시스템의 고객사와 다른 고객사를 넘기면 경고 줄을 붙인다 → Task 2 테스트 `a customer other than the connected one gets a warning line`.

---

### Task 1: `src/wiki.mjs` — 위키 찾기와 페이지 검색

**Files:**
- Create: `src/wiki.mjs`
- Modify: `src/workspace.mjs` (`realRoot`, `devDir`를 export; `scan()`에서 이름이 대소문자 무시로 `openwiki`인 폴더를 건너뜀)
- Test: `test/wiki.test.mjs`, `test/workspace.test.mjs`(한 개 추가)

**Interfaces:**
- Consumes: `realRoot(root) -> string`, `devDir(rootReal) -> string|null`, `realInside(p, devReal) -> string|null`, `checkSegment(name) -> string|null`, `guarded(fn)`, `fail(text)` (모두 `src/workspace.mjs`)
- Produces:
  - `export const WIKI_DIR = 'Openwiki'`
  - `export function findWiki({ root, customer, query }, { connectedCustomer = null } = {}) -> { text: string, isError?: true, found?: number }`
    - `found`: 일치 페이지 수. 위키가 없으면 0, query가 비면 0.
  - `export const NO_CUSTOMER`, `export const noWiki(customer, rel) -> string` (Task 2 테스트가 문구로 씀)

**동작(정해진 값):**
- 고객사 = `customer`(앞뒤 공백 제거) 또는 `connectedCustomer`. 둘 다 비면 `{ text: NO_CUSTOMER, isError: true }`:
  `NO_CUSTOMER = '고객사를 알 수 없습니다. 연결된 시스템에 고객사가 없으면 사용자에게 고객사를 물어 customer로 넘기세요.'`
- 고객사가 `checkSegment`에 걸리면 `fail('customer에 쓸 수 없는 값입니다: ...')`.
- `Dev`, `Openwiki`, `<고객사>`, `openwiki` 중 하나라도 없으면(대소문자 무시) `{ text: noWiki(customer, rel), found: 0 }`, isError 아님:
  `noWiki = (c, rel) => \`${c} 고객사의 위키가 없습니다(${rel}). SAP에서 조회하세요.\``, `rel`은 규칙 경로 `Dev/Openwiki/<고객사>/openwiki`.
- 페이지: `openwiki/` 아래 재귀로 `.md` 파일(확장자 대소문자 무시). 이름이 `.`으로 시작하는 파일과 폴더는 건너뜀. 최대 2000개, 1 MiB 넘는 파일은 건너뜀. 각 파일은 `realInside`를 통과해야 함(밖이면 그 파일만 건너뜀, 전체 실패 아님).
- 시작 페이지: `quickstart.md`, 없으면 `index.md`, 없으면 `없음`.
- 마지막 갱신: `.last-update.json`의 수정 시각, 없으면 `log.md`의 수정 시각, 없으면 가장 최근에 수정된 `.md`. 로컬 날짜 `YYYY-MM-DD`.
- 검색: query(앞뒤 공백 제거)를 대소문자 무시 부분 문자열로 줄마다 비교. 페이지마다 일치 줄 수와 첫 일치 줄(앞뒤 공백 제거, 120자 넘으면 120자 + `…`). 일치 줄 수 내림차순, 같으면 경로 오름차순. 최대 10개, 넘으면 `외 N개`.
- 출력 텍스트(경로는 `/` 구분, root 기준 상대):

```
위키: Dev/Openwiki/ACME/openwiki
시작 페이지: Dev/Openwiki/ACME/openwiki/quickstart.md
마지막 갱신: 2026-11-20
"ZSD0100"이(가) 나오는 페이지 2개 (많이 나오는 순):
1. Dev/Openwiki/ACME/openwiki/sales/settlement.md (5줄) — ZSD0100은 청구 금액에서 ...
2. Dev/Openwiki/ACME/openwiki/index.md (1줄) — - ZSD0100: 매출정산
이 페이지들을 읽고 사용자 질문에 직접 답하세요. 페이지 목록이나 경로를 사용자에게 넘기지 마세요. 답 끝에 "ACME 위키 2026-11-20 기준"처럼 근거를 한 줄 붙이세요. 위키에 없거나 부족하면 SAP에서 조회하세요.
```
  - 일치 없음: 네 번째 줄부터 대신 `"<q>"이(가) 나오는 페이지가 없습니다. 시작 페이지를 읽어 보고, 없으면 SAP에서 조회하세요.`
  - query가 비면 세 줄(위키, 시작 페이지, 마지막 갱신) 다음에 바로 마지막 안내 줄.

- [ ] **Step 1: 실패하는 테스트 작성** (`test/wiki.test.mjs`, `test/workspace.test.mjs`의 `work()`/`put()`과 같은 임시 폴더 방식)
  - `finds the customer wiki case-insensitively and lists matching pages by count`: `Dev/openwiki/acme/OpenWiki/`에 `quickstart.md`, `sales/settlement.md`(ZSD0100 3줄), `index.md`(zsd0100 1줄), `.claims/x.md`(ZSD0100), `notes.txt`(ZSD0100) → `customer: 'ACME', query: 'ZSD0100'`; `found === 2`; 경로는 디스크의 실제 이름을 쓴다: `1. Dev/openwiki/acme/OpenWiki/sales/settlement.md (3줄)`, `2. Dev/openwiki/acme/OpenWiki/index.md (1줄)`; `.claims`와 `.txt`는 결과에 없음.
  - `uses the connected customer when none is given`: `findWiki({ root, query: 'ZSD0100' }, { connectedCustomer: 'ACME' })` 성공.
  - `no customer anywhere is an error asking for it`: `isError === true`, 텍스트 `=== NO_CUSTOMER`.
  - `a missing wiki says so and points to SAP`: `Dev/Openwiki/BETA` 없음 → `found === 0`, `isError` 없음, 텍스트 `=== noWiki('BETA', 'Dev/Openwiki/BETA/openwiki')`.
  - `no match says so; empty query only gives the location`.
  - `start page falls back to index.md, last update from .last-update.json then log.md` (`fs.utimesSync`로 시각 고정, `2026-11-20` 확인).
  - `long first lines are cut at 120 characters; more than 10 pages ends with 외 N개` (12페이지).
  - `big files are skipped` (1 MiB + 1 바이트 파일은 결과에 없음).
  - `a customer that is not one folder name is refused`: `'../x'`, `'a/b'` → `isError`.
  - `a page linking outside Dev is skipped`: 위키 안 `.md` 심볼릭 링크가 root 밖 파일을 가리킴 → 결과에 없고 나머지는 정상. 링크 생성이 EPERM이면 `t.skip()`.
  - `findApps skips the Openwiki folder` (`test/workspace.test.mjs`): `Dev/Openwiki/ACME/openwiki/index.md`와 앱 폴더 하나 → `findApps({ root, query: '' })` 텍스트에 `Openwiki` 없음, `query: 'ZSD0100'`의 "프로그램을 알 수 없는 폴더"에도 없음.

- [ ] **Step 2: 실패 확인**
  Run: `node --test test/wiki.test.mjs test/workspace.test.mjs`
  Expected: wiki 테스트는 모듈 없음으로 실패, `findApps skips the Openwiki folder` 실패.

- [ ] **Step 3: 구현** — `src/workspace.mjs`에서 `realRoot`, `devDir` export, `scan()`의 첫 `continue` 조건에 `fold(e.name) === 'openwiki'` 추가. `src/wiki.mjs`에 위 인터페이스를 `guarded()`로 감싸 구현. 하위 폴더를 대소문자 무시로 찾는 작은 함수 `childDir(parentReal, name, devReal) -> string|null`을 모듈 안에 둔다.

- [ ] **Step 4: 통과 확인**
  Run: `node --test test/wiki.test.mjs test/workspace.test.mjs`
  Expected: 모두 PASS (링크 테스트는 환경에 따라 skip)

- [ ] **Step 5: Commit**
```bash
git add src/wiki.mjs src/workspace.mjs test/wiki.test.mjs test/workspace.test.mjs
git commit -m "feat: rapia_wiki_find core: find the customer's OpenWiki under Dev/Openwiki and rank pages by matches"
```

### Task 2: 릴레이에 `rapia_wiki_find` 노출과 안내문

**Files:**
- Modify: `src/own-tools.mjs` (`rapia_app_find` 다음에 도구 정의)
- Modify: `src/relay.mjs` (`INSTRUCTIONS`, 도구 분기, `wikiTool`)
- Modify (도구 목록 상수에 `'rapia_wiki_find'` 추가): `test/relay.test.mjs:12`, `test/docs.test.mjs:29-31`, `test/skills.test.mjs:38-40`
- Test: `test/relay-workspace.test.mjs`

**Interfaces:**
- Consumes: `findWiki`, `NO_CUSTOMER`, `noWiki` (Task 1)
- Produces: MCP 도구 `rapia_wiki_find { root: string (필수), customer?: string, query?: string }`; 로그 이벤트 `wiki` `{ tool: 'rapia_wiki_find', ok: boolean, found?: number }`

**정해진 값:**
- 도구 설명: `'작업 폴더의 Dev/Openwiki/<고객사>/openwiki에서 OpenWiki 문서를 찾고, query가 나오는 페이지를 많이 나오는 순으로 알려줍니다. 결과는 에이전트가 페이지를 읽고 답하기 위한 것입니다. customer를 비우면 연결된 시스템의 고객사를 씁니다. SAP 연결 없이 동작하며 파일을 읽기만 합니다.'`
- 고객사 불일치: 연결된 시스템 고객사가 있고 `customer`가 그것과 다르면(대소문자 무시) 결과 맨 위에 `주의: 연결된 시스템의 고객사(<연결>)와 다른 고객사(<인자>)의 위키입니다. 사용자가 이 고객사를 말한 경우에만 쓰세요.` 줄을 붙인다.
- INSTRUCTIONS에서 `'요청이 특정 SAP 프로그램이나 앱에 관한 것이면 먼저 workspace 스킬로 ... 읽으세요. '` 바로 뒤에 추가:
  `'프로그램에 관한 질문(구조, 로직, 관계, 위치)은 앱 폴더 다음으로 rapia_wiki_find로 그 고객사의 OpenWiki 문서를 찾아 읽고 답하세요. 위키에 없거나 부족하거나 사용자가 지금 SAP 상태를 원할 때만 SAP에서 조회하세요. 데이터 확인은 위키가 아니라 SAP에서 하세요. SAP에 쓰기 전에는 위키가 아니라 SAP에서 소스를 다시 읽으세요. '`

- [ ] **Step 1: 실패하는 테스트 작성** (`test/relay-workspace.test.mjs`)
  - 기존 `workspace tools: listed ...` 목록에 `['rapia_wiki_find', ['root']]` 추가.
  - `wiki tool: works without a connection, logs no content`: root에 `Dev/Openwiki/ACME/openwiki/index.md`("ZSD0100 Secret-Line-77") → `rapia_wiki_find { root, customer: 'ACME', query: 'ZSD0100' }` 텍스트에 `Dev/Openwiki/ACME/openwiki/index.md`; `h.spawnCount === 0`; 이벤트 `wiki` 하나, `ok === true`, `found === 1`; `h.rawLog()`에 `Secret-Line-77`, `ZSD0100` 없음.
  - `wiki tool: no customer and no connection is an error`: 텍스트 `=== NO_CUSTOMER`, `isError === true`.
  - `wiki tool: uses the connected system's customer` / `a customer other than the connected one gets a warning line`: `relay-workgate.test.mjs`의 `connected()`처럼 fake vsp 환경으로 `h.addSystem({ name: 'd', customer: 'ACME' }, 'pw')` 후 연결; customer 없이 호출 성공, `customer: 'BETA'`(BETA 위키도 만듦)면 첫 줄이 `주의: 연결된 시스템의 고객사(ACME)와 다른 고객사(BETA)의 위키입니다.`로 시작.
  - `initialize instructions` 테스트에 추가: `instructions.includes('rapia_wiki_find')`, `includes('데이터 확인은 위키가 아니라 SAP에서')`, `includes('SAP에 쓰기 전에는 위키가 아니라 SAP에서 소스를 다시 읽으세요')`.
  - 도구 목록 상수 세 곳에 `'rapia_wiki_find'` 추가.

- [ ] **Step 2: 실패 확인**
  Run: `node --test test/relay-workspace.test.mjs test/relay.test.mjs`
  Expected: 새 테스트와 도구 목록 테스트 FAIL

- [ ] **Step 3: 구현** — `own-tools.mjs`에 정의, `relay.mjs` 분기 `case 'rapia_wiki_find': return wikiTool(args);`, `wikiTool`은 `mgr.current?.system?.customer`를 `connectedCustomer`로 넘기고 불일치 줄을 붙이고 이벤트를 남긴 뒤 `toolResult(text, isError)`. INSTRUCTIONS 문장 추가.

- [ ] **Step 4: 통과 확인**
  Run: `node --test`
  Expected: 실패 0, 취소 0 (`docs`/`skills` 테스트가 아직 스킬에 없는 도구 때문에 실패하지 않아야 함: 목록에 이름만 추가했으므로 통과)

- [ ] **Step 5: Commit**
```bash
git add src/own-tools.mjs src/relay.mjs test/relay-workspace.test.mjs test/relay.test.mjs test/docs.test.mjs test/skills.test.mjs
git commit -m "feat: rapia_wiki_find tool and instructions: program questions read the customer's OpenWiki before SAP"
```

### Task 3: 스킬, 문서, 버전 0.8.0

**Files:**
- Modify: `skills/workspace/SKILL.md` (description과 새 절)
- Modify: `README.md` (`## 앞으로 추가할 것`에서 openwiki 줄 삭제, `## 작업 폴더`에 OpenWiki 문단, 명령 표 아래 도구 언급은 하지 않음)
- Modify: `docs/workspace.md` (규칙과 `### rapia_wiki_find { root, customer, query }` 절), `docs/commands.md:248` 근처 도구 표에 한 줄
- Modify: `package.json`, `.claude-plugin/plugin.json` → `0.8.0`
- Test: `test/docs.test.mjs`, `test/skills.test.mjs`

**Interfaces:**
- Consumes: 도구 이름 `rapia_wiki_find`, 폴더 규칙 `Dev/Openwiki/<고객사>/openwiki` (Task 1, 2)
- Produces: 없음

**정해진 값:**
- 스킬 description 끝에 추가: `프로그램 구조나 로직을 묻는 질문에 답하기 전에 그 고객사의 OpenWiki 문서를 찾을 때도 사용`
- 스킬 새 절 `## OpenWiki 문서 참조`(앱 폴더를 읽은 뒤, 기록 절 앞)에 담을 규칙: 폴더 위치; `rapia_wiki_find`를 `{ root, query }`로 부르고 customer는 연결이 없거나 사용자가 다른 고객사를 말했을 때만 넘김; 돌려받은 페이지를 읽고 **사용자 질문에 직접 답하며 페이지 목록을 넘기지 않음**; 답 끝에 `<고객사> 위키 <날짜> 기준` 한 줄; 위키에 없거나 부족하면 SAP 조회; 데이터 질문은 위키를 쓰지 않음; SAP에 쓰기 전에는 SAP 소스를 다시 읽음; 위키와 SAP 소스가 다르면 위키가 오래됐을 수 있다고 알림; OpenWiki 도구(`openwiki_search`, `openwiki_read`)가 있으면 추가로 써도 됨; 위키 생성과 갱신은 사용자가 함.
- README 새 절 `## OpenWiki 문서 참조` (`## 작업 폴더` 바로 다음). 세 소절:
  - `### 좋은 점`: 이미 만든 프로그램의 구조, 로직, 오브젝트 관계를 물으면 SAP에 연결해 소스를 하나씩 읽는 대신 정리된 문서를 읽고 바로 답한다(빠르고, 연결 없이도 답할 수 있고, SAP 호출이 줄어든다). 문서 내용은 소스 줄 근거를 갖고 있다.
  - `### 동작`: 질문 종류별 순서를 목록으로 — 프로그램 질문은 앱 폴더 → 그 고객사의 OpenWiki → (없거나 부족하거나 지금 상태가 필요할 때만) SAP; 답 끝에 `ACME 위키 2026-11-20 기준` 같은 근거 한 줄; 사용자에게 문서 목록이 아니라 답을 준다; 데이터 확인은 SAP; SAP에 쓰기 전에는 SAP에서 소스를 다시 읽는다; 위키와 SAP 소스가 다르면 위키가 오래됐을 수 있다고 알려준다; 고객사는 연결된 시스템의 고객사로 정해지고, 다른 고객사의 위키는 사용자가 말할 때만 읽는다.
  - `### 설정`: (1) OpenWiki 설치 `npm install -g openwiki` (선택 도구, `rapia doctor`가 설치와 새 버전을 확인), 저장소 링크 <https://github.com/langchain-ai/openwiki>; (2) 폴더 구조를 코드 블록 트리로 — `<작업 폴더>/Dev/` 아래 앱 폴더들과 `Openwiki/<고객사>/`(abapGit 저장소, 그 안에 OpenWiki가 만든 `openwiki/`); (3) Eclipse ADT의 abapGit으로 고객사 소스를 `Dev/Openwiki/<고객사>/`에 받는다(고객사마다 저장소 하나); (4) 그 폴더에서 OpenWiki로 문서를 만들고, 소스가 바뀌면 갱신한다(명령은 OpenWiki README 참고); (5) 고객사 폴더 이름은 `rapia system` 등록의 고객사와 같게(대소문자 무관). RAPIA는 위키를 만들거나 갱신하지 않는다.
- README `## 작업 폴더`의 폴더 설명에 `Dev/Openwiki`는 앱 폴더가 아니라 위키 자리라는 한 줄.
- README 첫 소개 문단 다음 목록이나 문장에 OpenWiki 참조를 한 줄 언급하고 새 절로 링크.

- [ ] **Step 1: 테스트 수정과 추가**
  - `test/docs.test.mjs` `README planned updates`: `'openwiki'`를 기대 목록에서 빼고 `assert.equal(sec.includes('openwiki'), false)` 추가.
  - 버전 테스트: 제목과 값 `0.8.0`.
  - 새 테스트 `openwiki: README, workspace doc and commands doc describe the wiki folder and order`: `README.md`에 `## OpenWiki 문서 참조`가 `## 작업 폴더` 다음, `## 앞으로 추가할 것` 앞에 있고 그 절에 `### 좋은 점`, `### 동작`, `### 설정`, `https://github.com/langchain-ai/openwiki`, `npm install -g openwiki`, `Dev/Openwiki/`, `abapGit`, `데이터`, `SAP에서 소스를 다시 읽`; `docs/workspace.md`에 `rapia_wiki_find { root, customer, query }`, `Dev/Openwiki/<고객사>/openwiki`; `docs/commands.md`에 `rapia_wiki_find`.
  - `test/skills.test.mjs`에 `has('workspace', '`rapia_wiki_find`', 'Dev/Openwiki/', '직접 답', '위키 <날짜> 기준', '데이터', 'SAP에서 소스를 다시 읽')` 형태의 검사 추가(기존 `has` 헬퍼 사용).

- [ ] **Step 2: 실패 확인**
  Run: `node --test test/docs.test.mjs test/skills.test.mjs`
  Expected: 위 테스트 FAIL

- [ ] **Step 3: 문서, 스킬, 버전 수정**

- [ ] **Step 4: 전체 통과 확인**
  Run: `node --test`
  Expected: 실패 0, 취소 0

- [ ] **Step 5: Commit**
```bash
git add skills/workspace/SKILL.md README.md docs/workspace.md docs/commands.md package.json .claude-plugin/plugin.json test/docs.test.mjs test/skills.test.mjs
git commit -m "docs: OpenWiki reference in the workspace skill, README and docs (0.8.0)"
```
