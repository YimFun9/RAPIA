---
name: systems
description: 시스템 등록, 항목 고치기와 이름 바꾸기, 비번 설정, 주소 변경, 읽기 전용 켜기와 끄기, 로그인 막힘 해제, 시스템 삭제, 기존 설정 가져오기와 내보내기, rapia 명령을 PATH에 등록하기처럼 SAP 시스템을 등록하거나 고치거나 지우려 할 때 사용 / Use to register, edit, rename or delete a SAP system, set a password, change an address, turn read-only on or off, release a login block, import or export settings, or put the rapia command on the PATH
---

# SAP 시스템 등록과 관리

언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.

## 절대 하지 않는 것

- 비번과 쿠키 내용을 대화로 받지 않습니다.
- 사용자가 대화에 비번이나 쿠키를 적었으면 저장하지 않고, 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다. 그 비번을 바꾸기를 권합니다.
- 시스템 이름은 숫자만으로 지을 수 없습니다. 숫자는 목록의 순번으로 시스템을 고르는 데 쓰입니다.
- RAPIA가 거절한 일은 사용자에게 알리고, 다른 도구나 경로로 우회하지 않습니다.

## 대화로 하는 것: rapia_system_save

- `name`은 필수이며 시스템을 가리키는 값입니다. 대화로는 이름을 바꿀 수 없습니다. 이름 바꾸기는 사용자가 터미널에서 `rapia system edit "<이름>"`의 1번 항목으로 합니다.
- 기존 시스템에는 `customer`, `language`, `user`를 넘겨 고칩니다. 기존 시스템의 환경(`env`), 주소, `sid`, `client`는 대화로 바꿀 수 없습니다(신원 고정과 읽기 전용 보호가 걸려 있습니다). 환경은 새 시스템을 만들 때만 정하고, 기존 시스템의 환경은 사용자가 터미널에서 `rapia system edit`로 바꿉니다. 이름에는 `"` `` ` `` `$` `%` `;` `|` `&` `<` `>`와 제어 문자를 쓸 수 없습니다. 아이디(`user`)를 바꾸면 저장된 비번이 더는 맞지 않으므로 사용자가 터미널에서 비번을 다시 등록해야 연결됩니다.
- 새 시스템은 `https://`로 시작하는 `url`, 3자리 `client`, `env`(dev, qa, prd 중 하나)가 필요하고, 영숫자 3자 `sid`는 선택입니다. 인증 방식(`auth`)은 새 시스템에만 `saml`이나 `cookie`로 정할 수 있고, 넘기지 않으면 saml, 즉 기본 인증 방식으로 등록됩니다. 로그인에 휴대폰 패스코드 같은 2단계 인증이 있으면 `cookie`입니다. cookie 시스템에는 `user`가 필요 없고, 쿠키 파일은 RAPIA가 정한 기본 위치(`rapia system add`에서 비워 둘 때와 같은 곳)에 빈 파일로 만들어지며 쿠키 파일 위치는 대화로 정할 수 없습니다. basic 시스템은 아래처럼 터미널에서 등록합니다. 기존 시스템의 `auth`는 대화로 바꿀 수 없습니다(saml에서 cookie로도, cookie에서 saml로도).
- 대화로 만든 시스템은 "확인 전"이라, 사용자가 터미널에서 `rapia system set-password`, `rapia system cookie`, `rapia system login`, `rapia system edit` 가운데 하나를 실행해 주소와 환경을 보고 yes로 확인하기 전까지 읽기 전용으로만 연결됩니다. 확인 여부는 대화로 정하거나 바꿀 수 없습니다. 이미 있는 이름과 대소문자나 띄어쓰기만 다른 새 이름은 거절되니 다른 이름을 묻습니다.
- 새 saml 시스템의 비번은 등록 뒤 터미널에서 `rapia system set-password`로, 새 cookie 시스템의 쿠키는 터미널에서 `rapia system cookie`나 `rapia system login`으로 넣습니다. 처음 설정하는 사용자는 onboarding 스킬(`/rapia:onboarding`)을 따릅니다.
- `sapUser`는 SAP 사용자 ID입니다. RAPIA가 만드는 CTS의 작업(task) 소유자로만 쓰고 로그인에는 쓰지 않습니다. SAML 로그인 아이디(이메일 주소)와 다른 값입니다(영문, 숫자, 밑줄 12자 이내). 보통은 RAPIA가 사용자의 기존 CTS에서 스스로 찾아 저장하므로 묻지 않습니다. `rapia_cts_create`가 "CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다"라고 답할 때만 사용자에게 SAP 사용자 ID(예: ADT의 Transport Organizer에 보이는 소유자)를 물어 `rapia_system_save`의 `sapUser`로 저장합니다. 지어내지 않습니다.
- `transportTarget`은 CTS 대상(RAPIA가 만드는 CTS가 놓이는 이관 대상, 예: `/XXX_ATO/`, 30자 이내)입니다. `sapUser`처럼 보통은 RAPIA가 사용자의 기존 CTS에서 스스로 찾아 저장하므로 묻지 않습니다. `rapia_cts_create`가 "CTS 대상을 알 수 없습니다"라고 답할 때만 사용자에게 CTS 대상(ADT의 Transport Organizer에서 요청이 놓이는 폴더 이름)을 물어 `rapia_system_save`의 `transportTarget`으로 저장합니다. 빈 값을 넘기면 지웁니다. 지어내지 않습니다.
- `softwareComponent`는 소프트웨어 컴포넌트(이관용 패키지를 만들 때 SAP가 요구하는 값, 예: `ZCUSTOM_DEVELOPMENT`, 영문, 숫자, 밑줄, 슬래시 30자 이내)입니다. `sapUser`, `transportTarget`과 같은 종류의 값입니다. 패키지 생성(`CreatePackage`)은 기본으로 막혀 있어, 사용자가 막음을 푼 뒤에만 쓰는 값입니다. 그래서 `rapia system add`는 이 값을 묻지 않고, `rapia system edit`의 12번이나 `rapia_system_save`로 정하거나 패키지 생성이 성공했을 때 기억됩니다. 패키지를 만들 때 RAPIA가 기억한 값을 채워 보냅니다. `CreatePackage`가 "소프트웨어 컴포넌트를 모릅니다"라고 답할 때만 사용자에게 한 번만 물어(ADT에서 같은 상위 패키지 아래의 패키지를 열면 Transport Properties에 보입니다) `rapia_system_save`의 `softwareComponent`로 저장합니다. 빈 값을 넘기면 지웁니다. 지어내지 않습니다.

## 터미널에서만 하는 것

아래 명령은 모두 사용자가 직접 실행합니다. 에이전트는 `rapia_status`가 알려주는 명령 경로를 써서 한 줄 명령을 안내만 합니다. `rapia_status`가 `PATH 등록: 안 됨`이라고 하면 명령을 그 전체 경로로 적어 안내하고(Windows PowerShell 예: `& "<전체 경로>" system edit`. PowerShell은 따옴표로 감싼 경로 앞에 `& `가 없으면 구문 오류를 냅니다. cmd에서는 앞의 `& `를 빼고, macOS와 Linux 셸에서는 `& ` 없이 적습니다), `PATH 등록: 됨`이면 `rapia`만 적어도 됩니다. `PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)`이면 등록은 됐지만 지금 터미널과 에디터에는 아직 반영되지 않은 것이니, 다시 시작하기 전까지는 전체 경로로 안내합니다. 이 명령들은 입력이 실제 터미널이 아니면(에이전트의 Bash 도구 포함) 아무것도 하지 않고 거절합니다. 이 확인은 파이프로 답을 흘려 넣는 것만 막으며 에이전트를 막는 장벽이 아닙니다. 에이전트는 이 명령을 대신 실행하지 않고, 입력을 흘려 넣거나, 새 콘솔 창을 띄우거나, 데이터 파일(`systems.json`, `settings.json`, `state/` 등)을 직접 고쳐 같은 결과를 내려 하지도 않습니다. 예외로 `rapia doctor`와 `rapia log`는 읽기 전용이라 에이전트가 직접 실행해도 됩니다. `rapia system list`, `rapia system export <파일>`, `rapia tools list`, `rapia vsp status`도 아무것도 바꾸지 않습니다.

- 비번과 함께 시스템 등록: `rapia system add` (등록된 시스템 목록을 먼저 보여준 뒤 이름을 묻습니다. 목록은 번호, 이름, 고객사, 환경, 시스템, 인증, 사용자, 쓰기, 상태 열의 표입니다. 같은 이름이면 갱신하며, 각 질문에 현재 값이 대괄호로 나오고 비워 두면 유지됩니다. 고객사, SAP 사용자 ID, CTS 대상은 질문에 "(비우면 유지, - 입력 시 지움)"이 붙습니다. 이름과 인증 방식도 입력한 자리에서 검사합니다. 쓰기 가능한 시스템의 환경을 QA나 PRD로 바꾸면 읽기 전용이 켜집니다. 대소문자나 띄어쓰기만 다른 이름이면 새로 등록할지 묻습니다. 주소나 아이디가 바뀌면 비번을 다시 받습니다. 소프트웨어 컴포넌트는 묻지 않습니다. 새 시스템은 빈 값이고 갱신할 때는 있던 값을 그대로 둡니다)
- 항목 하나씩 고치기: `rapia system edit "<이름>"` (번호 없이 실행하면 표로 된 목록에서 고릅니다. 번호 메뉴에서 이름 바꾸기, 고객사, 환경, 주소, 클라이언트, 시스템 ID, 언어, 아이디, 비밀번호, SAP 사용자 ID, CTS 대상, 소프트웨어 컴포넌트, 읽기 전용을 고를 수 있고 바꾼 값은 바로 저장됩니다. 주소나 아이디를 바꾸면 같은 단계에서 비번을 다시 받고, 주소, 클라이언트, 시스템 ID, 읽기 전용은 이전 값과 새 값을 보여준 뒤 yes를 받습니다. 쓰기 가능한 시스템의 환경을 QA나 PRD로 바꾸면 읽기 전용이 켜집니다. 고객사와 시스템 ID(yes 확인), SAP 사용자 ID, CTS 대상, 소프트웨어 컴포넌트는 `-`로 지웁니다. 비밀번호를 저장하지 못해 되돌리지도 못하면 "되돌리지 못했습니다"라고 알리니, 그때는 사용자가 `rapia system edit`로 값을 확인하게 안내합니다. 인증 방식과 쿠키 파일은 여기서 바꾸지 않습니다. 이름을 바꿔도 저장된 비번과 로그인 기록은 그대로 따라갑니다)
- 쿠키 방식 시스템 등록: 대화에서는 위처럼 `rapia_system_save`의 `auth: 'cookie'`로 새로 등록할 수 있고, 터미널에서는 `rapia system add`에서 인증 방식 `cookie`를 고릅니다. 터미널이 쿠키 파일 위치를 출력합니다. 쿠키는 아래 "쿠키 방식 시스템의 쿠키 갱신"처럼 사용자가 `rapia system cookie` 또는 `rapia system login`으로 넣습니다. 쿠키를 넣은 뒤 "다시 연결해"라고 말하면 됩니다.
- 비번 설정: `rapia system set-password "<이름>"` (비번을 받기 전에 주소, 환경, 인증 방식, 쓰기 가능 여부를 보여주므로 사용자가 확인합니다)
- 주소 변경: `rapia system set-url "<이름>" <주소>` (같은 실행에서 비번을 다시 받습니다. 주소가 맞는지 사용자가 확인합니다)
- 읽기 전용 켜기와 끄기: `rapia system readonly "<이름>" on` 또는 `off`
- 추가 옵션 보기: `rapia system options "<이름>"`
- 연결할 때 "등록 정보가 올바르지 않아"라는 응답을 받으면 응답에 나온 명령(`rapia system readonly "<이름>" on` 또는 `off`, `rapia system options "<이름>" --`, `rapia system add`)을 그대로 안내합니다.
- 추가 옵션 저장: `rapia system options "<이름>" -- <옵션>` (쓸 수 있는 옵션은 `--allowed-packages <패키지>`, `--block-free-sql`, `--disallowed-ops <글자>`뿐이고, 현재 값과 새 값을 보여준 뒤 yes를 받습니다. `--` 뒤를 비우면 비웁니다)
- 로그인 막힘 해제: `rapia system unblock "<이름>"`
- 시스템 삭제: `rapia system remove "<이름>"`
- 다른 PC로 옮기기: `rapia system export <파일>`로 내보내고(비번 제외), 받는 쪽에서 `rapia system import <파일>`로 가져옵니다. 이미 있는 시스템의 주소, 읽기 전용, 인증 방식, 쿠키 파일, 추가 옵션, 아이디, SID, 클라이언트, 환경이 바뀌면 항목별로 보여주고 시스템마다 yes를 받습니다.
- 기존 `.mcp.json`에서 가져오기: `rapia system import-mcp <경로>` (가져온 시스템은 읽기 전용으로 등록됩니다)
- 기본으로 막힌 도구 풀기: `rapia tools unblock <도구>`
- 연결 전에도 도구 목록 보이기: `rapia tools show-before-connect on` (연결 뒤 도구 목록이 갱신되지 않는 클라이언트용)
- 기존 허용 권한을 새 도구 이름으로 옮기기: `rapia permissions migrate <설정 파일>`은 미리 보기이고, 쓰려면 `--apply`를 붙입니다. 에이전트는 `permissions migrate`를 직접 실행하지 않고, 미리 보기 명령과 (사용자가 원하면) `--apply` 명령을 안내만 합니다.

읽기 전용과 추가 옵션을 바꾸면 이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다. `rapia system edit`로 바꾼 것도 같습니다.

## rapia를 어디서나 쓰기: rapia setup path

- RAPIA는 데이터 폴더 아래 `bin` 폴더에 `rapia` 명령 파일을 두고, 플러그인이 바뀌거나 옮겨져도 따라가게 매번 맞춰 둡니다. `rapia_status`의 `터미널 명령`이 그 전체 경로입니다.
- 사용자가 터미널에서 `& "<전체 경로>" setup path`(PowerShell 기준)를 실행하면 폴더를 보여주고 `이 폴더를 사용자 PATH에 등록할까요? (yes 입력)`라고 묻습니다. yes면 Windows에서는 사용자 PATH에만 추가하고(시스템 전체 PATH는 건드리지 않습니다), 그 밖의 환경에서는 셸 설정 파일에 넣을 한 줄을 보여줍니다. 빼려면 `setup path --remove`입니다.
- Windows에서 등록이 끝나면 `등록했습니다.` 다음에 두 줄을 보여줍니다. 지금 터미널에서 바로 쓰려면 `$env:Path += ";<폴더>"`(cmd에서는 `set "PATH=%PATH%;<폴더>"`)를 실행하고, 그 밖에는 터미널 프로그램을 새로 열면 됩니다. 에디터(Cursor, VS Code) 안의 터미널은 새 탭도 에디터의 환경을 물려받으므로 에디터를 완전히 종료했다가 다시 켜야 적용됩니다. 등록 직후 `실행 중인 프로그램에 알리는 중` 단계가 20초쯤 걸리며, 이것이 실패했다는 줄이 나왔거나 에디터를 다시 켠 뒤에도 `rapia`를 못 찾으면 Windows에서 로그아웃했다가 다시 로그인하라고 안내합니다. 사용자가 등록 뒤에도 `rapia`를 못 찾는다고 하면 이 내용을 그대로 전합니다.
- 레지스트리를 쓰는 동안 점이 움직이는 진행 표시가 나오고, 그 사이 누른 키는 다음 질문의 답으로 쓰이지 않습니다.
- 터미널 전용 명령을 처음 실행할 때 폴더가 PATH에 없으면 `rapia를 어디서나 쓸 수 있게 PATH에 등록할까요? (yes 입력, 다시 묻지 않으려면 no)`라고 한 번 묻습니다.
- 등록이 끝나기 전까지(`rapia_status`가 `PATH 등록: 안 됨`) 에이전트는 명령을 전체 경로로 안내합니다. 에이전트는 `setup path`를 직접 실행하지 않습니다. PATH를 바꾸는 일은 사용자가 터미널에서 직접 합니다.

## 순서

1. 사용자가 무엇을 하려는지 확인합니다.
2. 대화로 되는 일이면 `rapia_system_save`를 부르고, 결과를 그대로 전합니다.
3. 터미널로만 되는 일이면 위 명령을 한 줄로 안내하고, 실행은 사용자에게 맡깁니다.

## 쿠키 방식 시스템의 쿠키 갱신

2단계 인증처럼 아이디와 비번만으로 로그인할 수 없는 시스템은 인증 방식 `cookie`로 등록하고, 브라우저에서 로그인한 세션의 쿠키를 가져와 씁니다.

- 사용자가 브라우저에서 그 시스템 화면을 연 채로 쿠키 확장 프로그램(Netscape 형식으로 복사하는 것)의 Copy를 누른 뒤, 터미널에서 `rapia system cookie "<이름>"`을 직접 실행합니다. 내보낸 파일이 있으면 `rapia system cookie "<이름>" <파일>`로도 됩니다.
- 이 명령은 그 시스템 주소의 쿠키만 남기고, 로그인 세션 쿠키(`SAP_SESSIONID_...`)가 있는지 확인하며 시스템 ID나 클라이언트가 등록 정보와 다른 세션 쿠키는 뺀 뒤 쿠키 파일에 저장합니다. 클립보드에서 쿠키를 읽었으면 저장하지 않을 때도 클립보드를 비웁니다. 같은 쿠키 파일을 쓰는 다른 시스템이 있으면 그 이름을 보여주고 yes를 받습니다. 화면에는 쿠키 이름과 개수만 나옵니다.
- 쿠키 방식 시스템의 주소를 바꾸면(`set-url`, `edit`, `add`) 쿠키 파일이 비워지므로 쿠키를 다시 받아야 합니다.
- 실제 터미널이 아니면 거절합니다. 에이전트는 이 명령을 대신 실행하지 않고, 쿠키 내용을 대화로 받지 않으며, 쿠키 파일을 읽거나 출력하지 않습니다.
- 브라우저에 로그인해 두지 않았으면 `rapia system login "<이름>"`을 사용자가 터미널에서 직접 실행합니다. 브라우저 창이 열리고, 사용자가 그 창에서 로그인하면(2단계 인증 포함, 최대 10분) 그 세션이 같은 쿠키 파일에 저장됩니다. 시스템은 그대로 쿠키 방식이며 `rapia system cookie`와 번갈아 쓸 수 있습니다. 1회용 패스코드를 쓰는 곳에서는 이 창에서 패스코드가 한 번 더 필요하다는 점을 알려줍니다.
- 에이전트는 `rapia system login`을 대신 실행하지 않습니다(실제 터미널이 아니면 거절). 패스코드나 비번을 대화로 받지 않습니다.
- `지우지 못한 파일이 있습니다. 직접 지우세요: <경로>`가 나오면 그 파일에 로그인 세션이 들어 있으니 사용자가 직접 지우도록 그 경로를 그대로 전합니다. 에이전트가 그 파일을 읽지 않습니다.
- 저장한 뒤 이미 연결된 세션은 다시 연결해야 새 쿠키를 씁니다.
- 비번이나 쿠키를 대화에 적었더라도 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다.

## English phrases

| 한국어 | English | 종류 |
| --- | --- | --- |
| PATH 등록: 안 됨 | PATH registration: not done | 응답 |
| PATH 등록: 됨 | PATH registered: yes | 응답 |
| PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용) | PATH registration: done (takes effect after this program restarts) | 응답 |
| 터미널 명령 | Terminal command | 응답 |
| 이 폴더를 사용자 PATH에 등록할까요? (yes 입력) | Add this folder to the user PATH? (type yes) | 응답 |
| 등록했습니다. | Added. | 응답 |
| 실행 중인 프로그램에 알리는 중 | Telling running programs | 응답 |
| rapia를 어디서나 쓸 수 있게 PATH에 등록할까요? (yes 입력, 다시 묻지 않으려면 no) | Add rapia to the PATH so you can use it anywhere? (type yes, or no to not be asked again) | 응답 |
| 지우지 못한 파일이 있습니다. 직접 지우세요: <경로> | A file could not be deleted. Delete it yourself: <path> | 응답 |
| 확인 전 | unconfirmed | 응답 |
| CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다 | The SAP user ID to use as the CTS owner is unknown | 응답 |
| CTS 대상을 알 수 없습니다 | The CTS target is unknown | 응답 |
| 소프트웨어 컴포넌트를 모릅니다 | The software component is unknown | 응답 |
| (비우면 유지, - 입력 시 지움) | (empty keeps it, - clears it) | 응답 |
| 되돌리지 못했습니다 | Could not roll back | 응답 |
| 쿠키 방식 시스템의 쿠키 갱신 | Renewing the cookies of a cookie-based system | 말 |
| 등록 정보가 올바르지 않아 | The registration is not valid | 응답 |
