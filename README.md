**한국어** | [English](README.en.md)

# RAPIA

RAPIA는 SAP 개발자를 위한 Claude Code 플러그인입니다. 등록해 둔 SAP 시스템 가운데 하나를 골라 연결하면, 기존 ABAP MCP 서버인 vsp를 중계해서 Claude Code가 그 시스템을 읽고 고칠 수 있게 합니다. 시스템을 바꿀 때 Claude Code를 다시 불러올 필요가 없고, 비밀번호는 터미널에서만 입력하며, 쓰기에는 CTS를 반드시 지정해야 합니다.

고객사 소스를 OpenWiki로 문서화해 두면, 이미 만든 프로그램에 대한 질문에는 SAP보다 먼저 그 문서를 읽고 답합니다([OpenWiki 문서 참조](#openwiki-문서-참조)).

## 요구 사항

- Node.js 20 이상
- vsp v2.40.0 이상. 요청하면 RAPIA가 직접 내려받아 관리합니다.
- Claude Code

## 설치

```
claude plugin marketplace add YimFun9/RAPIA
claude plugin install rapia@rapia
```

설치한 뒤 Claude Code를 다시 시작합니다(에디터라면 창을 다시 불러옵니다). `/` 를 입력했을 때 `/rapia:connect`가 보이면 설치된 것입니다.

업데이트는 다음과 같이 하며, 적용하려면 다시 시작해야 합니다.

```
claude plugin marketplace update rapia
claude plugin update rapia@rapia
```

GitHub에 접속할 수 없고 npm만 쓸 수 있는 곳에서는 npm 패키지 `@rapia/rapia`로 설치합니다. npm은 파일을 내려받기만 하므로, 내려받은 폴더를 Claude Code에 등록하는 명령이 이어집니다(PowerShell 기준이며 macOS와 Linux에서는 경로의 `\`를 `/`로 씁니다).

```
npm install -g @rapia/rapia
claude plugin marketplace add "$(npm root -g)\@rapia\rapia"
claude plugin install rapia@rapia
```

이렇게 설치하면 플러그인은 npm 폴더의 파일을 그대로 읽습니다. 업데이트는 `npm install -g @rapia/rapia@latest`로 새 버전을 받은 뒤 위의 업데이트 명령 두 줄을 실행하고 다시 시작합니다.

마지막으로 vsp를 설치합니다. 터미널에서 직접 하면 내려받기 전에 yes 확인을 받습니다.

```
rapia vsp install
```

Claude Code에게 시킬 수도 있습니다. 이때 에이전트가 부르는 `rapia_vsp`의 `install`은 부르는 즉시 내려받습니다.

터미널 명령 `rapia`와 스킬 여덟 개(onboarding, list, connect, systems, doctor, cts, workspace, change)가 함께 설치됩니다. `rapia`를 PATH에 등록하기 전에는 Claude Code에게 `rapia_status`를 부르게 해서 전체 경로를 알아내 실행합니다. 등록 방법(`rapia setup path`)과 개발자용 로컬 폴더 설치는 [docs/commands.md](docs/commands.md)에 있습니다.

RAPIA의 메시지는 기본이 한국어입니다. 영어로 쓰려면 온보딩 첫 질문에서 고르거나, 터미널에서 `rapia setup language kor|en`을 실행하거나, Claude Code에게 `rapia_ui_language`를 부르게 하세요. 바꾸면 이후 RAPIA의 화면 문구와 앱 폴더에 새로 만드는 README·HISTORY가 그 언어로 나옵니다.

## 시스템 등록과 연결

처음이면 Claude Code에서 `/rapia:onboarding`을 실행합니다.
vsp 설치부터 시스템 등록, 비밀번호나 쿠키 넣기, 첫 연결 확인까지 하나씩 물어 가며 함께 진행합니다.

### 직접 등록하기

등록 명령은 사용자가 PowerShell이나 Windows Terminal에서 직접 실행합니다. 비밀번호는 대화에 적지 않고 터미널에서만 입력합니다.

#### 비밀번호 방식 (saml, basic)

1. 터미널에서 `rapia system add`를 실행하고 이름, 환경, 주소, 클라이언트, 인증 방식, 아이디 같은 질문에 답합니다.
2. 비밀번호는 가려진 입력으로 두 번 받습니다. 환경이 DEV가 아니면 읽기 전용으로 등록됩니다.
3. Claude Code에서 `/rapia:list`를 실행해 시스템 번호를 확인합니다.
4. `/rapia:connect <번호>`로 연결합니다. "이름 연결됨 · SID/클라이언트 · 읽기 전용 또는 쓰기 가능" 한 줄이 나오면 연결된 것입니다.

#### 쿠키 방식 (2단계 인증 시스템)

1. 터미널에서 `rapia system add`를 실행하고 인증 방식에 `cookie`를 넣습니다.
2. 쿠키를 넣습니다. 방법은 둘 가운데 하나입니다.
   - 브라우저에서 그 시스템에 로그인한 채로 쿠키 확장 프로그램의 Copy를 누른 뒤 `rapia system cookie 3`처럼 목록 번호로 실행합니다.
   - 또는 `rapia system login 3`을 실행하고, 열린 브라우저 창에서 로그인합니다(2단계 인증 포함, 최대 10분).
3. Claude Code에서 `/rapia:list`로 번호를 확인하고 `/rapia:connect <번호>`로 연결합니다.

쿠키가 만료되면 연결하거나 도구를 부를 때 알려줍니다. 그때 2번을 다시 합니다.

새 세션은 연결 없이 시작합니다. 다른 시스템으로 바꿀 때는 `/rapia:connect`로 다시 연결하면 됩니다.

## 자주 쓰는 명령

| 명령 | 어디서 | 하는 일 |
| --- | --- | --- |
| `/rapia:onboarding` | Claude Code | 처음 설정(하나씩 물어 등록부터 첫 연결까지) |
| `/rapia:list` | Claude Code | 등록된 시스템 목록과 번호(연결하지 않음) |
| `/rapia:connect <번호\|이름>` | Claude Code | 연결 또는 다른 시스템으로 바꾸기 |
| `/rapia:workspace` | Claude Code | 앱 폴더 찾기와 만들기, 작업 기록(보통은 묻지 않아도 자동) |
| `/rapia:change` | Claude Code | SAP에 쓰기 전에 변경 계획과 새 오브젝트 이름을 보여주고 승인받기(보통은 묻지 않아도 자동) |
| `rapia system list` | 터미널 | 등록된 시스템 표 |
| `rapia system add` | 터미널 | 시스템 등록 또는 갱신(같은 이름이면 갱신) |
| `rapia system edit [번호\|이름]` | 터미널 | 항목을 골라 하나씩 고치기 |
| `rapia system set-password <번호\|이름>` | 터미널 | 비밀번호 다시 등록 |
| `rapia system cookie <번호\|이름>` | 터미널 | 브라우저에서 Copy한 쿠키 저장 |
| `rapia system login <번호\|이름>` | 터미널 | 브라우저 창으로 로그인해 쿠키 저장 |
| `rapia system readonly <번호\|이름> on\|off` | 터미널 | 읽기 전용 켜기와 끄기 |
| `rapia system unblock <번호\|이름>` | 터미널 | 로그인 막힘 해제 |
| `rapia doctor` | 터미널 | 환경 점검 |
| `rapia log` | 터미널 | 최근 로그 50줄 |

전체 명령과 자세한 동작은 [docs/commands.md](docs/commands.md)에 있습니다.

## 쓰기와 CTS

- SAP에 쓰기 전에 에이전트가 "사용할 CTS가 있습니까?"라고 묻습니다. 있으면 번호를 알려줍니다.
- 없으면 에이전트가 새 CTS의 설명만 묻고 `rapia_cts_create`로 만듭니다. 패키지는 에이전트가 오브젝트를 조회해 알아냅니다.
- 만든 결과에는 SAP에서 다시 읽은 대상이 `대상: <값> (SAP에서 확인)` 줄로 붙습니다.
- 쓰기 결과 마지막 줄에는 "[RAPIA] 대상 시스템: 이름 (SID/클라이언트)"가 붙습니다. 의도한 시스템인지 확인하세요.
- CTS 릴리즈는 사용자가 직접 합니다.
- 패키지 생성은 막혀 있습니다. vsp가 패키지의 전송 계층을 항상 빈 값으로 보내 SAP가 거절하기 때문이며, 패키지는 ADT에서 직접 만듭니다.

소유자(`sapUser`), 대상(`transportTarget`), `$TMP`는 [docs/cts.md](docs/cts.md)에 있습니다.

## 쓰기 전 변경 계획

에이전트는 SAP에 쓰기 전에 변경 계획을 보여주고 승인을 받습니다(change 스킬). 계획에는 스펙이나 요청의 근거, 오브젝트별로 무엇을 어떻게 바꾸는지, 새로 만드는 오브젝트의 이름과 그 근거가 된 기존 오브젝트 이름이 들어갑니다. CTS를 알려준 것은 수정 승인이 아니며, 계획에 없던 오브젝트를 건드려야 하면 멈추고 다시 묻습니다. 계획의 승인 자체는 스킬 문구이며 서버가 확인하지 못합니다.

서버는 작업 관문으로 다음을 강제합니다. 쓰기 전에 이 대화의 앱 폴더(`rapia_work_app`, 사용자가 말했을 때만 폴더 없이)와 CTS(`rapia_work_cts`, `rapia_cts_create`로 만든 CTS는 자동)를 정해야 하고, 정한 것과 다른 CTS로는 쓰지 못하며, SAP에 아직 없는 오브젝트는 사용자가 확인한 이름과 종류를 `rapia_work_names`로 등록해야 만들 수 있습니다(같은 이름이라도 종류가 다르면 따로 등록). 앱 폴더를 정한 뒤의 쓰기 결과에는 이력 기록을 잊지 않도록 알림 줄이 붙습니다. 자세한 내용과 한계는 [docs/safety.md](docs/safety.md)에 있습니다.

## 작업 폴더

프로그램 작업은 작업 폴더(Claude Code를 연 폴더)의 `Dev` 아래에 앱마다 폴더를 두고 정리합니다. 규칙은 네 가지입니다.

1. 프로그램마다 `Dev/고객사-앱 한글명/` 폴더를 둔다.
2. 새 요청이 오면 그 폴더부터 읽고 시작한다. 없으면 폴더와 README, HISTORY 뼈대를 만든다.
3. 부산물은 정해진 하위 폴더로 분류한다 (`mail`, `spec`, `design`, `source`, `frontend`, `data`, `notes`).
4. 작업이 끝나면 README를 현행화하고 HISTORY에 무엇을 왜 바꿨는지 기록한다.

예: `Dev/ACME-매출정산/README.md`, `Dev/ACME-매출정산/HISTORY.md`, `Dev/ACME-매출정산/spec/`

`Dev/Openwiki`는 앱 폴더가 아니라 고객사별 OpenWiki 문서를 두는 자리입니다([OpenWiki 문서 참조](#openwiki-문서-참조)).

검증 데이터 파일(화면에서 내보낸 엑셀, 조회 결과)은 `data`에 `[고객사]-환경-내용-날짜.확장자` 이름으로 둡니다(예: `[ACME]-QA-1000 플랜트 A100 자재-2026-11-23.xlsx`). 사용자가 넣어 둔 파일은 에이전트가 어느 환경의 어떤 데이터인지 묻고, 바꿀 이름을 확인받은 뒤에만 `rapia_app_file`로 옮기며 이름을 붙입니다(파일 내용은 바꾸지 않고 덮어쓰지 않습니다). `rapia_app_find`는 이 형식이 아닌 검증 데이터 파일을 따로 알려줍니다.

매번 시키지 않아도 에이전트가 workspace 스킬에 따라 이렇게 하며, 기존 폴더는 옮기거나 이름을 바꾸지 않습니다. 앱 폴더 도구 세 개는 기존 내용을 바꾸거나 줄이지 않습니다(새 파일을 만들고 이력에 기록을 덧붙이기만 합니다). 앱 폴더의 README는 에이전트가 평소의 파일 도구로 현행화하며, 적힌 내용을 바로잡을 수는 있지만 사용자가 쓴 섹션은 지우지 않습니다. 자세한 내용은 [docs/workspace.md](docs/workspace.md)에 있습니다.

## OpenWiki 문서 참조

고객사 소스를 [OpenWiki](https://github.com/langchain-ai/openwiki)로 문서화해 두면, 이미 만든 프로그램에 대한 질문에 에이전트가 SAP보다 먼저 그 문서를 읽고 답합니다.

### 좋은 점

- 프로그램의 구조, 로직, 오브젝트 관계를 물을 때 SAP에 연결해 소스를 하나씩 읽지 않고, 정리된 문서를 읽고 바로 답합니다. 더 빠르고, SAP 연결 없이도 답할 수 있고, SAP 호출이 줄어듭니다.
- OpenWiki 문서는 내용마다 근거가 된 소스 위치를 갖고 있어서, 필요하면 그 소스를 따라가 확인할 수 있습니다.

### 동작

- 프로그램에 관한 질문(구조, 로직, 관계, 위치)은 이 순서로 봅니다: 앱 폴더의 README와 이력 → 그 고객사의 OpenWiki 문서 → (문서에 없거나 부족하거나 지금 SAP 상태가 필요할 때만) SAP.
- 에이전트는 문서 목록이나 경로를 넘기지 않고, 문서를 읽은 내용으로 질문에 직접 답합니다. 답 끝에는 `ACME 위키 2026-11-20 기준`처럼 근거가 된 위키와 날짜가 한 줄 붙습니다.
- 데이터 확인(테이블 값, 현재 상태)은 문서가 아니라 SAP에서 합니다.
- SAP에 쓰기 전에는 문서가 아니라 SAP에서 소스를 다시 읽습니다. 문서는 abapGit으로 받은 시점의 소스라서 SAP와 다를 수 있기 때문입니다. 둘이 다르면 위키가 오래됐을 수 있다고 알려줍니다.
- 고객사는 연결된 시스템의 고객사로 정해집니다. 다른 고객사의 문서는 사용자가 그 고객사를 말했을 때만 읽습니다.
- 에이전트는 RAPIA의 `rapia_wiki_find`로 문서 위치와 관련 페이지를 찾습니다. SAP 연결 없이 파일을 읽기만 합니다.

### 설정

1. OpenWiki를 설치합니다(선택 기능입니다. `rapia doctor`가 설치 여부와 새 버전을 알려줍니다).

   ```
   npm install -g openwiki
   ```

   사용법은 OpenWiki 저장소 <https://github.com/langchain-ai/openwiki>의 README를 봅니다.

2. 작업 폴더의 `Dev` 아래에 `Openwiki` 폴더를 두고, 고객사마다 폴더를 하나씩 만듭니다. 고객사 폴더 이름은 등록한 시스템의 고객사(`customer`)와 같게 합니다(대소문자는 가리지 않습니다). 이름이 다르면 에이전트가 있는 고객사 폴더 목록을 보고 알려줍니다.

   ```
   <작업 폴더>/
   └─ Dev/
      ├─ ACME-매출정산/          앱 폴더
      ├─ ACME-재고조회/          앱 폴더
      └─ Openwiki/
         ├─ ACME/                ACME 소스(abapGit 저장소 하나)
         │  ├─ src/ ...
         │  └─ openwiki/         OpenWiki가 만든 문서 (quickstart.md 등)
         └─ BETA/
            └─ openwiki/
   ```

3. Eclipse ADT의 abapGit으로 그 고객사의 소스를 `Dev/Openwiki/<고객사>/`에 받습니다. 저장소는 이 폴더에 실제로 두어야 합니다. 다른 곳에 둔 저장소를 링크로 연결하면 읽지 않습니다(다른 고객사의 위키를 잘못 읽지 않게 하려는 것입니다).
4. 그 폴더에서 OpenWiki로 문서를 만듭니다. 소스가 바뀌면 문서도 갱신합니다.

RAPIA는 OpenWiki를 실행하거나 문서를 만들거나 갱신하지 않습니다. 문서를 만들고 최신으로 유지하는 것은 사용자가 직접 합니다.

## 안전 장치

| 장치 | 내용 |
| --- | --- |
| 읽기 전용 기본값 | QA와 PRD 시스템은 기본으로 읽기 전용입니다. |
| 등록 정보 검증 | 등록 정보가 올바르지 않으면 연결하지 않습니다. |
| 대화로 등록한 시스템 확인 | 대화로 등록한 시스템은 사용자가 터미널에서 주소와 환경을 확인(yes)하기 전까지 읽기 전용으로만 연결됩니다. |
| 시스템 신원 고정 | 등록한 SID와 클라이언트가 아니면 거절합니다. |
| 삭제 차단 | 삭제 도구는 숨기고 거절하며, 어떤 설정으로도 풀 수 없습니다. |
| 실행 도구 차단 | `CallRFC`, `RunReport*`, `Execute*`는 거절합니다. 단위 테스트 실행은 열어 둡니다. |
| CTS 변경 도구 차단 | CTS 릴리즈와 변경 도구는 거절합니다. |
| CTS 없는 쓰기 거절 | CTS 없이 쓰기 도구를 부르면 거절합니다. |
| 작업 관문 | 앱 폴더와 CTS를 정하기 전의 쓰기, 정한 것과 다른 CTS, 등록하지 않은 새 오브젝트 이름은 거절합니다. |
| 기본 차단 도구 | CTS를 지정할 수 없는 쓰기 도구와 패키지 생성은 기본으로 막혀 있습니다. |
| 로그인 실패 차단 | 2번 실패하면 그 시스템의 연결을 막아 SAP 계정 잠금을 막습니다. |
| 비번은 등록한 곳으로만 | 비밀번호는 등록할 때의 주소와 아이디로만 보냅니다. |
| 터미널 전용 명령 | 보호를 풀거나 비번과 설정을 바꾸는 명령은 실제 터미널에서만 실행됩니다. |
| vsp 확인 | 허용한 추가 옵션만 넘기고, 실행 전에 vsp 파일의 SHA-256을 대조합니다. |

이 보호는 RAPIA 중계 서버를 거치는 호출에만 걸리며, 프로그램을 실행할 수 있는 에이전트가 vsp 실행 파일을 직접 실행하거나 저장된 비밀번호를 꺼내거나 RAPIA의 파일을 고치는 것은 RAPIA가 막지 못합니다.

전체 내용은 [docs/safety.md](docs/safety.md)에 있습니다.

## 꼭 알아야 할 한계

- 실제 시스템에서 확인한 것은 S/4HANA Cloud Public 시스템 두 곳(SAML 로그인 한 곳, 2단계 인증이 있는 쿠키 방식 한 곳)과 Windows뿐입니다. `basic` 인증, BAS, Eclipse, macOS와 Linux, GitHub에서 받아 설치하는 경로는 확인하지 못했습니다.
- `rapia_cts_create`는 한 시스템에서 CTS 생성과 대상 확인까지 됐습니다. 다른 시스템에서 안 되면 ADT에서 만든 뒤 번호를 알려줍니다.
- 쿠키 방식은 쿠키를 사용자가 직접 갱신해야 합니다. 1회용 패스코드를 쓰는 곳에서는 브라우저에 이미 로그인했어도 `rapia system login` 창에서 한 번 더 넣어야 합니다.
- 클립보드에서 쿠키를 읽는 것은 Windows에서만 됩니다. 다른 환경에서는 쿠키 파일을 인자로 줍니다.
- Git Bash의 mintty처럼 표준 입력을 파이프로 주는 터미널에서는 터미널 전용 명령이 거절됩니다. PowerShell이나 Windows Terminal을 쓰세요.
- 터미널에서 읽기 전용이나 추가 옵션을 바꾸면 다시 연결한 뒤에 적용됩니다.
- 작업 폴더가 네트워크 공유 폴더(`\\서버\공유`처럼 시작하는 경로)이면 앱 폴더 도구가 거절합니다. 작업 폴더는 이 PC의 디스크에 둡니다.

전체 목록은 [docs/limits.md](docs/limits.md)에 있습니다.

## 앞으로 추가할 것

아래는 계획이며 아직 들어 있지 않습니다.

- 오브젝트 네이밍 규칙: 오브젝트 이름을 정하는 규칙을 제공해서, 에이전트가 새 오브젝트를 만들 때 그 규칙을 따르게 할 예정입니다.
- 소스 개발 템플릿: 자주 만드는 개발 유형의 소스 템플릿을 제공할 예정입니다.

## 문서

- [docs/commands.md](docs/commands.md): 터미널 명령 전체, PATH 등록, 로그, 권한 옮기기, 데이터 위치
- [docs/cts.md](docs/cts.md): CTS 만들기, 소유자, 대상, `$TMP`, 패키지 생성
- [docs/safety.md](docs/safety.md): 안전 장치 전체와 막지 못하는 것
- [docs/limits.md](docs/limits.md): 알려진 한계 전체
- [docs/workspace.md](docs/workspace.md): 앱 폴더의 위치, README 머리말, 이력 파일, 하위 폴더, 앱 폴더 도구, OpenWiki 문서

## 개발

테스트는 Node 내장 러너로 실행하며, Node 20에서도 됩니다. 실행 의존성이 없어 `npm install`이 필요 없습니다.

```
npm test
```

테스트는 `test/`에, 테스트용 가짜 vsp와 공용 도구는 `test-support/`에 있습니다. 데이터 폴더를 건드리는 테스트는 `RAPIA_HOME`을 임시 폴더로 바꿔서 실행합니다.

## 라이선스

- RAPIA는 MIT 라이선스입니다(`LICENSE` 참고).
- RAPIA에는 vsp가 들어 있지 않습니다. 사용자가 설치를 실행하면 vsp 실행 파일을 만든 사람의 GitHub 릴리스(<https://github.com/oisee/vibing-steampunk>)에서 내려받습니다. vsp는 MIT 라이선스이며, 저작권은 Alice Vinogradova와 기여자에게 있습니다.
- RAPIA에는 다른 실행 의존성이 없습니다. `rapia doctor`는 선택 도구인 openwiki(MIT, LangChain)가 설치되어 있는지와 새 버전이 있는지만 확인하며, RAPIA는 그 밖에 openwiki를 포함하거나 부르지 않습니다.
