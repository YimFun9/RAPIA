# RAPIA

## 무엇을 하는가

RAPIA는 SAP 개발자를 위한 Claude Code 플러그인입니다. 등록해 둔 SAP 시스템 가운데 하나를 골라 연결하면, 기존 ABAP MCP 서버인 vsp를 중계해서 Claude Code가 그 시스템을 읽고 고칠 수 있게 합니다. 시스템을 바꿀 때 Claude Code를 다시 불러올 필요가 없습니다. 비밀번호는 터미널에서만 입력하고, 쓰기에는 CTS를 반드시 지정하게 하며, 오브젝트 삭제는 막는 안전 장치가 들어 있습니다. 터미널 명령 `rapia`와 스킬 네 개(connect, systems, doctor, cts)가 함께 설치됩니다.

## 요구 사항

- Node.js 20 이상 (테스트 실행도 Node 20에서 됩니다)
- vsp v2.40.0 이상. 요청하면 RAPIA가 직접 내려받아 관리합니다.
- Claude Code

## 설치

이 저장소의 폴더를 로컬 마켓플레이스로 추가하고 `rapia` 플러그인을 설치합니다. 아래는 Claude Code 문서에 나온 명령입니다. 경로는 `.claude-plugin/marketplace.json`이 들어 있는 이 저장소 폴더입니다. 상대 경로는 `./` 또는 `../`로 시작해야 합니다. 마켓플레이스 이름과 플러그인 이름은 모두 `rapia`입니다.

터미널에서:

```
claude plugin marketplace add <이 저장소 폴더의 경로>
claude plugin install rapia@rapia
```

Claude Code 세션 안에서:

```
/plugin marketplace add <이 저장소 폴더의 경로>
/plugin install rapia@rapia
```

세션 안의 `/plugin install`은 플러그인 상세 화면을 열어 설치 범위를 고르게 합니다. 설치 뒤 `/` 를 입력했을 때 `/rapia:connect` 같은 스킬이 보이면 설치된 것입니다.

## 처음 설정

1. 터미널에서 시스템을 등록합니다.

   ```
   rapia system add
   ```

   이름, 고객사, 환경(dev, qa, prd), 주소, 클라이언트, 시스템 ID, 언어, 인증 방식(saml, basic, cookie), 아이디를 차례로 묻고 비밀번호는 가려진 입력으로 두 번 받습니다. 환경이 dev가 아니면 읽기 전용으로 등록됩니다.

   이미 vsp를 쓰고 있다면 기존 `.mcp.json`에서 가져올 수 있습니다.

   ```
   rapia system import-mcp <.mcp.json 경로>
   ```

   가져온 시스템은 읽기 전용으로 등록됩니다. 개발 시스템이면 `rapia system readonly <이름> off`로 풀어야 쓸 수 있습니다. 비밀번호는 가져오지 않으므로 `rapia system set-password <이름>`으로 따로 등록합니다.

2. vsp를 설치합니다. Claude Code에게 설치를 시키면 `rapia_vsp`로 설치하거나(내려받기 전에 동의를 묻습니다), 터미널에서 직접 합니다.

   ```
   rapia vsp install
   ```

   vsp는 GitHub의 `oisee/vibing-steampunk`에서 내려받으며, 데이터 폴더 아래에 RAPIA가 관리하는 사본으로 보관됩니다. 직접 받은 파일을 쓰려면 환경 변수 `RAPIA_VSP_PATH`로 가리킵니다.

3. 터미널 명령의 전체 경로는 Claude Code에게 `rapia_status`를 부르게 하면 알려줍니다. 에이전트는 그 경로로 명령을 안내합니다. 이 문서의 `rapia ...` 예시는 그 전체 경로로 바꿔 실행하면 됩니다.

비밀번호는 대화에 적지 않고 터미널에서만 입력합니다. 입력은 화면에 나타나지 않으며, Windows에서는 운영체제가 보호하는 저장소(DPAPI)에, 그 밖의 환경에서는 사용자 전용 권한의 파일에 보관됩니다.

## 사용

Claude Code에서 `/rapia:connect`를 실행하면 등록된 시스템 목록이 번호와 함께 나옵니다. 각 줄은 이름, 마스킹된 사용자, 읽기 전용 여부로 되어 있고, 마지막 줄에 현재 연결된 시스템이 나옵니다. 번호나 이름을 고르면 연결하고 "이름 연결됨 · SID/클라이언트 · 읽기 전용 또는 쓰기 가능" 한 줄을 보여줍니다. 새 세션은 연결 없이 시작하며 자동으로 연결되는 시스템은 없습니다.

다른 시스템으로 바꿀 때는 다시 연결하면 됩니다. 현재 연결을 끊고 새 시스템으로 바꾸며, Claude Code를 다시 불러올 필요가 없습니다.

개발 시스템에 연결한 채 QA 같은 다른 시스템을 읽으려면 `rapia_read_other`를 씁니다. 현재 연결은 그대로 두고 읽기 전용 보조 연결로 읽기 도구 하나만 부릅니다. 받는 도구는 이름이 Get, Search, Grep, List, Find, Compare, Analyze, Check, UI5Get, UI5List로 시작하는 것과 SyntaxCheck, RunQuery, GitTypes, PrettyPrint뿐입니다.

SAP에 쓰기 전에는 CTS를 정합니다.

- 에이전트가 먼저 "사용할 CTS가 있습니까?"라고 묻습니다.
- 있다고 하면 번호를 알려줍니다. 에이전트는 그 번호를 쓰기 도구의 `transport` 인자로 넘깁니다.
- 없다고 하면 새 CTS의 설명을 알려줍니다. 에이전트가 `rapia_cts_create`로 만듭니다.
- 로컬 오브젝트는 `$TMP`로 처리합니다.
- CTS 릴리즈는 사용자가 직접 합니다. 에이전트는 릴리즈, 삭제, 병합을 하지 않습니다.

쓰기 도구의 결과 마지막 줄에는 "[RAPIA] 대상 시스템: 이름 (SID/클라이언트)"가 붙습니다. 의도한 시스템인지 확인하세요.

## 안전 장치

| 장치 | 내용 |
| --- | --- |
| 읽기 전용 기본값 | 환경이 qa 또는 prd인 시스템은 기본으로 읽기 전용입니다. 풀 때는 확인을 한 번 더 받습니다. |
| 시스템 신원 고정 | 시스템 ID가 등록돼 있으면 vsp에 `--expect SID.클라이언트`를 넘겨, 등록한 값과 다른 시스템이나 클라이언트면 거절합니다. 클라이언트 불일치는 로그인 전에 거절됩니다. |
| 삭제 차단 | 오브젝트 삭제 도구는 목록에서 숨기고 호출도 거절합니다. vsp에도 삭제 금지 옵션이 항상 붙습니다. |
| CTS 없는 쓰기 거절 | `transport`를 받는 쓰기 도구를 CTS 없이 부르면 vsp로 보내기 전에 거절합니다. vsp가 CTS를 임의로 고르지 못하게 vsp에는 `--transport-choice off`를 넘깁니다. |
| 범용 도구 숨김 | vsp의 범용 `SAP` 도구는 숨기고 거절합니다. |
| CTS를 지정할 수 없는 쓰기 도구 | `SetTextElements`, `CloneObject`, `MoveObject`, `DeployZip`, `InstallZADTVSP`는 기본으로 막혀 있습니다. 상태는 `rapia tools list`, 풀기는 `rapia tools unblock <도구 이름>`, 다시 막기는 `rapia tools block <도구 이름>`입니다. |
| 로그인 실패 차단 | 로그인이 2번 연속 실패하면 그 시스템의 연결을 막아 SAP 계정 잠금을 막습니다. 터미널에서 `rapia system unblock <이름>`을 실행하거나 비밀번호를 다시 등록하면 풀립니다. |
| 주소 변경은 터미널에서만 | 기존 시스템의 주소, 인증 방식, 쿠키 파일, 읽기 전용, 추가 옵션은 대화로 바꿀 수 없습니다. 주소는 `rapia system set-url`로 바꾸며 저장된 비밀번호가 새 주소로 전송된다는 경고와 확인을 거칩니다. |
| 보호를 푸는 추가 옵션 거절 | `rapia system options`로 주소, 계정, 인증, 모드, 읽기 전용, 신원 고정, CTS 관련 옵션 등 보호를 풀 수 있는 vsp 옵션을 넣으면 거절합니다. |

## 터미널 명령

`rapia <명령>` 형태이며, 전체 경로는 `rapia_status`가 알려줍니다.

시스템

- `rapia system list`: 등록된 시스템 목록
- `rapia system add`: 시스템 등록 또는 갱신(같은 이름이면 갱신)
- `rapia system set-password <이름|번호>`: 비밀번호 등록(가려진 입력)
- `rapia system set-url <이름|번호> <https://...>`: 주소 변경
- `rapia system readonly <이름|번호> on|off`: 읽기 전용 켜기와 끄기
- `rapia system options <이름|번호> [-- <옵션...>]`: vsp 추가 옵션 보기와 저장(`--` 뒤가 비면 비움)
- `rapia system unblock <이름|번호>`: 로그인 막힘 해제
- `rapia system remove <이름|번호>`: 시스템과 비밀번호 삭제
- `rapia system export <파일>`: 시스템 목록 내보내기(비밀번호 제외)
- `rapia system import <파일>`: 내보낸 파일 가져오기
- `rapia system import-mcp <.mcp.json 경로>`: 기존 `.mcp.json`에서 시스템 후보 가져오기

권한

- `rapia permissions migrate <settings.json 경로> [--apply]`: 기존 abap-adt 권한을 플러그인 이름으로 복사
- `rapia tools list`: 쓰기 도구 차단 상태
- `rapia tools unblock <도구 이름>`: 차단된 도구 풀기
- `rapia tools block <도구 이름>`: 도구 다시 막기

vsp

- `rapia vsp status`: vsp 위치, 버전, 최신 버전
- `rapia vsp install`: vsp 내려받아 설치
- `rapia vsp update`: vsp 업데이트(이전 버전 보관)
- `rapia vsp rollback`: 보관된 이전 버전으로 되돌리기

기록과 점검

- `rapia log [--today] [--all] [--errors] [--writes] [--system <이름>] [--limit <수>]`: 로그 보기
- `rapia log verbose on|off`: 자세한 로그 켜기와 끄기
- `rapia doctor`: 환경 점검

## 로그

RAPIA는 사건을 한 줄씩 날짜별 파일로 기록합니다. 시각, 세션, 사건 종류(연결, 연결 끊김, 도구 호출, 차단, 만료, 시스템 저장 등), 시스템 이름, 도구 이름, 대상 오브젝트 이름(앞 200자), 성공 여부, 걸린 시간이 남습니다. 소스 코드, 쿼리 결과, 비밀번호는 기록하지 않습니다. 로그는 14일 동안 보관하고 그보다 오래된 날짜 파일은 지웁니다.

`rapia log`는 마지막 50줄을 보여줍니다. `--today`는 오늘 것만, `--all`은 줄 수 제한 없이 전부, `--errors`는 오류만, `--writes`는 쓰기 도구 호출만, `--system <이름>`은 그 시스템만, `--limit <수>`는 줄 수를 정합니다.

`rapia log verbose on`을 켜면 도구 호출의 인자와 응답 앞부분이 로그에 남습니다. 고객사 소스와 데이터가 포함될 수 있으니 필요할 때만 켜고 끝나면 `rapia log verbose off`로 끄세요.

## 권한 허용 목록 옮기기

예전에 vsp를 직접 등록해 썼다면 도구 허용 목록의 이름이 `mcp__abap-adt__*`였습니다. 플러그인으로 쓰면 이름이 `mcp__plugin_rapia_sap__*`로 바뀌므로, 옛 허용 목록을 그대로 두면 도구를 부를 때마다 허용 창이 뜹니다.

```
rapia permissions migrate <설정 파일>
```

이 명령은 추가될 항목을 미리 보여주기만 합니다. 내용이 맞으면 `--apply`를 붙여 실행하세요. 원본은 `.bak` 파일로 보관한 뒤 새 이름을 추가합니다(기존 항목은 그대로 둡니다). 이 명령은 사용자가 직접 실행하며 에이전트는 실행하지 않습니다.

## 데이터 위치

기본은 `~/.rapia`이며, 환경 변수 `RAPIA_HOME`으로 바꿀 수 있습니다.

| 이름 | 내용 |
| --- | --- |
| `systems.json` | 등록된 시스템 정보(비밀번호 제외) |
| `secrets/` | 시스템별 보호된 비밀번호 |
| `settings.json` | 설정(자세한 로그, 로그 보관 일수, 호출 제한 시간, 보조 연결 유휴 시간, 풀어 둔 도구 목록) |
| `logs/` | 날짜별 로그 파일 |
| `state/` | 로그인 실패 횟수 기록 |
| `cache/` | vsp 도구 목록 캐시 |
| `vsp/` | RAPIA가 관리하는 vsp 사본과 보관된 이전 버전 |
| `cookies/` | 쿠키 방식 시스템의 기본 쿠키 파일 위치 |

플러그인을 제거해도 이 폴더는 지워지지 않습니다. 비밀번호와 로그까지 없애려면 폴더를 직접 지우세요.

## 알려진 한계

- 지금까지 실제 시스템에서 확인한 것은 SAML 로그인을 쓰는 S/4HANA Cloud Public 시스템 한 곳입니다.
- `basic` 인증은 실제 시스템에서 확인하지 못했습니다.
- 쿠키 인증은 사용자가 쿠키 파일을 직접 갱신해야 합니다. 쿠키가 만료되면 연결할 때 알려줍니다.
- 세션을 오래 켜 둘 때의 유지와 만료 동작은 아직 확인하지 못했습니다.
- BAS와 Eclipse에서는 아직 확인하지 못했습니다.
- 로그인 막힘은 세션 프로세스 단위입니다. 창 두 개가 같은 시스템에 같은 순간 틀린 비밀번호로 연결하면 각각 2번씩 시도할 수 있습니다.
- `rapia_cts_create`로 CTS를 만드는 동작은 실제 시스템에서 아직 확인하지 못했습니다.
- vsp 설치와 업데이트(`rapia_vsp`)는 실제 시스템에서 아직 확인하지 못했습니다.

사전 확인의 상세 기록은 `docs/spikes/2026-11-vsp.md`에 있습니다.

## 개발

테스트는 Node 내장 러너로 실행합니다.

```
npm test
```

실행 의존성이 없습니다(`npm install`이 필요 없습니다). 테스트는 `test/`에, 테스트용 가짜 vsp와 공용 도구는 `test-support/`에 있습니다. 데이터 폴더를 건드리는 테스트는 `RAPIA_HOME`을 임시 폴더로 바꿔서 실행합니다.
