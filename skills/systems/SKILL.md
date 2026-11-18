---
name: systems
description: 시스템 등록, 비번 설정, 주소 변경, 읽기 전용 켜기와 끄기, 로그인 막힘 해제, 시스템 삭제, 기존 설정 가져오기와 내보내기처럼 SAP 시스템을 등록하거나 고치거나 지우려 할 때 사용
---

# SAP 시스템 등록과 관리

## 절대 하지 않는 것

- 비번과 쿠키 내용을 대화로 받지 않습니다.
- 사용자가 대화에 비번이나 쿠키를 적었으면 저장하지 않고, 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다. 그 비번을 바꾸기를 권합니다.
- 시스템 이름은 숫자만으로 지을 수 없습니다. 숫자는 목록의 순번으로 시스템을 고르는 데 쓰입니다.
- RAPIA가 거절한 일은 사용자에게 알리고, 다른 도구나 경로로 우회하지 않습니다.

## 대화로 하는 것: rapia_system_save

- `name`은 필수이며 시스템을 가리키는 값입니다. 이름은 시스템을 가리키는 값이라 바꿀 수 없습니다.
- 기존 시스템에는 `customer`, `env`, `language`, `user`를 넘겨 고칩니다. 기존 시스템의 주소, `sid`, `client`는 대화로 바꿀 수 없습니다(신원 고정이 걸려 있습니다). 아이디(`user`)를 바꾸면 저장된 비번이 더는 맞지 않으므로 사용자가 터미널에서 비번을 다시 등록해야 연결됩니다.
- 새 시스템은 `https://`로 시작하는 `url`, 3자리 `client`, `env`(dev, qa, prd 중 하나)가 필요하고, 영숫자 3자 `sid`는 선택입니다. 인증 방식은 대화로 정할 수 없어 항상 saml, 즉 기본 인증 방식으로 등록됩니다. basic이나 cookie 시스템은 아래처럼 터미널에서 등록합니다.
- 새 시스템의 비번은 등록 뒤 터미널에서 설정합니다.
- `sapUser`는 SAP 사용자 ID입니다. RAPIA가 만드는 CTS의 작업(task) 소유자로만 쓰고 로그인에는 쓰지 않습니다. SAML 로그인 아이디(이메일 주소)와 다른 값입니다(영문, 숫자, 밑줄 12자 이내). 보통은 RAPIA가 사용자의 기존 CTS에서 스스로 찾아 저장하므로 묻지 않습니다. `rapia_cts_create`가 "CTS 소유자로 쓸 SAP 사용자 ID를 알 수 없습니다"라고 답할 때만 사용자에게 SAP 사용자 ID(예: ADT의 Transport Organizer에 보이는 소유자)를 물어 `rapia_system_save`의 `sapUser`로 저장합니다. 지어내지 않습니다.
- `transportTarget`은 CTS 대상(RAPIA가 만드는 CTS가 놓이는 이관 대상, 예: `/XXX_ATO/`, 30자 이내)입니다. `sapUser`처럼 보통은 RAPIA가 사용자의 기존 CTS에서 스스로 찾아 저장하므로 묻지 않습니다. `rapia_cts_create`가 "CTS 대상을 알 수 없습니다"라고 답할 때만 사용자에게 CTS 대상(ADT의 Transport Organizer에서 요청이 놓이는 폴더 이름)을 물어 `rapia_system_save`의 `transportTarget`으로 저장합니다. 빈 값을 넘기면 지웁니다. 지어내지 않습니다.
- `softwareComponent`는 소프트웨어 컴포넌트(이관용 패키지를 만들 때 SAP가 요구하는 값, 예: `ZCUSTOM_DEVELOPMENT`, 영문, 숫자, 밑줄, 슬래시 30자 이내)입니다. `sapUser`, `transportTarget`과 같은 종류의 값입니다. 패키지를 만들 때 RAPIA가 기억한 값을 채워 보냅니다. `CreatePackage`가 "소프트웨어 컴포넌트를 모릅니다"라고 답할 때만 사용자에게 한 번만 물어(ADT에서 같은 상위 패키지 아래의 패키지를 열면 Transport Properties에 보입니다) `rapia_system_save`의 `softwareComponent`로 저장합니다. 빈 값을 넘기면 지웁니다. 지어내지 않습니다.

## 터미널에서만 하는 것

아래 명령은 모두 사용자가 직접 실행합니다. 에이전트는 `rapia_status`가 알려주는 명령 경로를 써서 한 줄 명령을 안내만 합니다. 이 명령들은 입력이 실제 터미널이 아니면(에이전트의 Bash 도구 포함) 아무것도 하지 않고 거절합니다. 이 확인은 파이프로 답을 흘려 넣는 것만 막으며 에이전트를 막는 장벽이 아닙니다. 에이전트는 이 명령을 대신 실행하지 않고, 입력을 흘려 넣거나, 새 콘솔 창을 띄우거나, 데이터 파일(`systems.json`, `settings.json`, `state/` 등)을 직접 고쳐 같은 결과를 내려 하지도 않습니다. 예외로 `rapia doctor`와 `rapia log`는 읽기 전용이라 에이전트가 직접 실행해도 됩니다. `rapia system list`, `rapia system export <파일>`, `rapia tools list`, `rapia vsp status`도 아무것도 바꾸지 않습니다.

- 비번과 함께 시스템 등록: `rapia system add` (같은 이름이면 갱신하며, 주소나 아이디가 바뀌면 비번을 다시 받습니다)
- 쿠키 방식 시스템 등록: `rapia system add`에서 인증 방식 `cookie`를 고릅니다. 터미널이 쿠키 파일 위치를 출력하며, 사용자가 그 파일에 브라우저에서 받은 쿠키를 직접 저장합니다. 쿠키를 갱신한 뒤 "다시 연결해"라고 말하면 됩니다.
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

읽기 전용과 추가 옵션을 바꾸면 이미 연결된 세션에는 다시 연결한 뒤에 적용됩니다.

## 순서

1. 사용자가 무엇을 하려는지 확인합니다.
2. 대화로 되는 일이면 `rapia_system_save`를 부르고, 결과를 그대로 전합니다.
3. 터미널로만 되는 일이면 위 명령을 한 줄로 안내하고, 실행은 사용자에게 맡깁니다.
