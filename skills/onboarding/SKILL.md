---
name: onboarding
description: RAPIA를 처음 설정할 때, 아직 등록된 시스템이 없을 때, 어떻게 시작하는지나 설정하는 법이나 첫 시스템을 등록하는 법을 물을 때 사용 / Use when setting up RAPIA for the first time, when no system is registered yet, or when asked how to get started, how to set it up or how to register the first system
---

# RAPIA 초기 설정

언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.

앱의 첫 실행 설정처럼 하나씩 묻고, 연결이 되는 데까지 함께 갑니다.

## 진행 규칙

- 한 메시지에 질문은 하나만 합니다. 답을 기다린 뒤 다음으로 갑니다. 두 가지를 한꺼번에 묻지 않습니다.
- 이미 끝난 단계는 건너뜁니다. 중간에 멈췄다가 다시 시작해도 상태 확인부터 다시 하고, 남은 단계만 진행합니다.
- 아래 백틱 안의 문구는 그대로 씁니다.

## 언어 고르기

`rapia_setup_status`를 부르고, 결과에 `언어:`나 `Language:`로 시작하는 줄이 없으면 아직 언어를 고르지 않은 것입니다. 이때는 다른 말보다 먼저 정확히 `언어를 골라 주세요 / Choose a language: kor / en`이라고 묻고, 답(`kor` 또는 `en`)을 `rapia_ui_language`의 `language`로 저장한 뒤 그 언어로 계속합니다. 그 줄이 있으면 이미 정한 것이니 묻지 않습니다.

## 상태 확인

`rapia_setup_status`를 부릅니다. `RAPIA 초기 설정을 시작합니다. 지금 상태를 확인했습니다.`라고 쓰고, 그 아래에 응답의 줄을 코드 블록으로 그대로 보여줍니다.

## vsp 설치

vsp가 `설치 안 됨`일 때만 묻습니다: `1단계. vsp를 설치할까요? (SAP에 접속하는 프로그램이며 GitHub에서 내려받습니다)`

- 예라고 하면 `rapia_vsp`를 `{ action: 'install' }`로 부르고 설치된 버전을 알려줍니다.
- 아니라고 하면 vsp가 있어야 SAP에 연결할 수 있다고 말하고 설정을 멈춥니다.

## 시스템 등록

등록된 시스템이 하나 이상 있으면 먼저 `등록된 시스템이 있습니다. 하나 더 등록할까요?`라고 묻습니다. 아니라고 하면 등록된 시스템으로 "비밀번호나 쿠키는 터미널에서"로 갑니다.

등록할 때는 `2단계. 연결할 SAP 시스템을 등록합니다. 몇 가지만 여쭙겠습니다.`라고 말한 뒤 이 순서로 하나씩 묻습니다.

1. `시스템 이름을 정해 주세요. (예: ACME Dev)` 상태 확인 응답의 시스템 목록에 같은 이름(대소문자, 띄어쓰기만 다른 이름 포함)이 이미 있으면 그렇다고 말하고 다른 이름을 묻습니다. 초기 설정은 이미 있는 시스템을 고치지 않습니다.
2. `고객사 이름을 알려 주세요. (비워도 됩니다)`
3. `어느 환경입니까? 개발(DEV), 품질(QA), 운영(PRD) 중에서 골라 주세요.` 개발이나 DEV는 `dev`, 품질이나 QA는 `qa`, 운영이나 PRD는 `prd`로 넘깁니다(대소문자 구분 없음). 그 밖의 답이면 다시 묻습니다. 품질이나 운영이라고 답하면 `품질과 운영 환경은 읽기 전용으로 등록됩니다.`라고 알립니다.
4. `접속 주소를 알려 주세요. (브라우저 주소창의 https://로 시작하는 부분)` 받은 주소에서 `https://`, 호스트, 포트(있으면 `:44300`처럼)만 남기고 경로, `?` 뒤, `#` 뒤는 버립니다(예: `https://acme.example.invalid/ui#Shell-home` -> `https://acme.example.invalid`, `https://acme.example.invalid:44300/sap/bc/adt` -> `https://acme.example.invalid:44300`). 저장할 주소를 보여줍니다.
5. `클라이언트 번호를 알려 주세요. (숫자 3자리, 모르면 SAP 화면 오른쪽 위 사용자 메뉴의 정보에서 볼 수 있습니다)`
6. `로그인할 때 휴대폰 패스코드 같은 2단계 인증을 넣습니까?` 예면 `cookie` 시스템, 아니면 `saml` 시스템입니다.
7. 6번에 아니라고 답한 경우에만: `로그인 아이디를 알려 주세요. (이메일 형식)`

- 비밀번호, 패스코드, 쿠키는 묻지 않습니다. 사용자가 그런 값을 적으면 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 그 값은 터미널에서 넣는 것이라고 알려줍니다.
- 시스템 ID(SID)는 묻지 않고 비워 둡니다.

다 받으면 등록할 내용(이름, 고객사, 환경, 주소, 클라이언트, 인증 방식, saml이면 아이디)을 짧게 정리해 보여주고 `이대로 등록할까요?`라고 묻습니다. 예라고 하면 `rapia_system_save`를 부릅니다. 인자는 `name`, `customer`, `env`, `url`, `client`, `auth`(`saml` 또는 `cookie`)이고, saml이면 `user`도 넘깁니다. 거절되면 그 이유를 보여주고 문제가 된 항목만 다시 묻습니다.

## 비밀번호나 쿠키는 터미널에서

명령에는 그 시스템이 `rapia_systems` 목록에서 가진 번호를 씁니다.

대화에서 등록한 시스템은 터미널에서 확인하기 전까지 읽기 전용으로만 연결됩니다. 그래서 아래 명령은 먼저 주소와 환경을 보여주고 `yes` 입력을 받는다고 미리 알려줍니다. 대화에서 등록했으니 사용자가 주소와 환경이 맞는지 직접 확인하는 단계이며, `yes`가 아니면 아무것도 저장하지 않습니다.

- saml 시스템: `등록했습니다. 이제 비밀번호만 남았습니다. 비밀번호는 대화에 적지 않습니다. 터미널(Cursor나 VS Code라면 아래쪽 터미널 패널)에서 이 명령을 실행하고 입력해 주세요.` 다음에 코드 블록으로 `rapia system set-password <번호>`를 보여주고, `끝나면 "했어"라고 말씀해 주세요.`라고 씁니다.
- cookie 시스템: `등록했습니다. 이제 로그인 정보(쿠키)만 남았습니다. 방법은 둘 중 하나입니다.` 다음에 두 방법을 각각 명령 코드 블록과 함께 보여줍니다.
  1. 브라우저가 이미 그 시스템에 로그인돼 있으면, 쿠키 확장 프로그램(Netscape 형식)에서 Copy를 누른 뒤 `rapia system cookie <번호>`를 실행합니다.
  2. 그렇지 않으면 `rapia system login <번호>`를 실행하고, 열리는 브라우저 창에서 로그인합니다. 1회용 패스코드를 쓰는 곳이면 그 창에서 패스코드가 한 번 더 필요합니다.

  그리고 `끝나면 "했어"라고 말씀해 주세요.`라고 씁니다.
- 상태 확인 응답이 `rapia 명령: PATH에 없음`이면 `rapia` 대신 그 줄의 `전체 경로` 뒤에 적힌 형태로 명령을 적습니다(예: `& "<전체 경로>" system set-password 3`). PATH에 없는 동안에는 `rapia`로 시작하는 명령(`rapia setup path` 포함)이 터미널에서 실행되지 않으므로, 사용자에게 `rapia ...` 형태로 적어 주지 않습니다. 어디서나 `rapia`만 쓰게 등록하는 방법은 한 번만 알려주며, 상태 확인 응답의 `PATH 등록 명령:` 줄에 적힌 명령을 코드 블록으로 그대로 보여줍니다(예: `& "<전체 경로>" setup path`). 터미널 명령을 처음 실행할 때 PATH에 등록할지 묻는 질문이 나오면 `yes`라고 답해도 같은 등록이 된다는 것도 알려줍니다. 등록한 뒤에는 에디터를 완전히 종료했다가 다시 켜야 `rapia`만으로 실행됩니다.
- 이 명령들은 사용자가 터미널에서 직접 실행합니다. 에이전트가 대신 실행하지 않습니다.

사용자가 끝냈다고 하면 `rapia_setup_status`를 다시 부릅니다. 그 시스템이 아직 `비밀번호 없음`이나 `쿠키 없음`이면 그렇다고 말하고 명령을 다시 보여줍니다. 이때 연결을 시도하지 않습니다.

## 사용자가 직접 연결해 보기

`3단계. 이제 직접 연결해 보겠습니다. 먼저 /rapia:list 를 실행해 보세요.`라고 말합니다. 사용자가 실행한 뒤에는 실제 번호를 넣어 `목록에서 번호를 확인하셨으면 /rapia:connect <번호> 를 실행해 보세요.`라고 말합니다. 이 두 명령은 사용자가 직접 실행합니다. 이 단계에서 에이전트가 사용자 대신 `rapia_connect`를 부르지 않습니다. 연결 결과가 `터미널에서 확인하기 전이라 읽기 전용`으로 끝나면, 터미널 명령에서 주소와 환경 확인(`yes`)을 하지 않아 읽기 전용으로 연결됐다고 설명하고, 위 터미널 명령을 다시 실행해 `yes`로 확인하면 된다고 알려줍니다.

## 연결 확인

연결 결과가 나오면 `연결을 확인해 보겠습니다.`라고 말하고 `SearchObject`를 `{ query: 'CL_ABAP_TYPEDESCR', exact: true }`로 부릅니다(읽기만 합니다).

- 성공하면 `조회도 정상입니다. 초기 설정이 끝났습니다.`라고 말하고, 평소에 쓰는 세 가지를 한 줄씩 알려줍니다.
  - `/rapia:list`: 등록된 시스템과 번호 보기
  - `/rapia:connect <번호>`: 연결하거나 다른 시스템으로 바꾸기
  - SAP에 쓰기 전에는 에이전트가 먼저 사용할 CTS를 묻습니다.

  그다음 `프로그램 작업은 작업 폴더의 Dev/고객사-앱 한글명 폴더에 정리되고, 작업이 끝나면 자동으로 기록됩니다.`라고 한 줄 씁니다. 마지막에 `다른 시스템을 등록하려면 /rapia:onboarding 을 다시 실행하세요.`라고 씁니다.
- 연결이나 조회가 실패하면 connect 스킬의 "응답별 처리"에서 그 응답에 맞는 대로 하고, 설정 흐름 안에 머뭅니다.

## 하지 않는 것

- RAPIA가 거절한 일은 사용자에게 알리고, 다른 도구나 다른 연결이나 다른 경로로 우회하지 않습니다.
- 범용 `SAP` 도구는 사용할 수 없습니다. 개별 도구를 씁니다.
- 기존 시스템의 주소, 클라이언트, SID, 환경, 인증 방식, 읽기 전용 상태를 바꾸려 하지 않습니다. 바꿔야 하면 사용자가 터미널에서 `rapia system edit`로 하도록 안내만 합니다.
- 비번이나 쿠키를 대화에 적었더라도 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다.

## English phrases

| 한국어 | English | 종류 |
| --- | --- | --- |
| 언어를 골라 주세요 / Choose a language: kor / en | 언어를 골라 주세요 / Choose a language: kor / en | 말 |
| 언어: | Language: | 응답 |
| RAPIA 초기 설정을 시작합니다. 지금 상태를 확인했습니다. | Starting the RAPIA setup. I checked the current state. | 말 |
| 설치 안 됨 | not installed | 응답 |
| 1단계. vsp를 설치할까요? (SAP에 접속하는 프로그램이며 GitHub에서 내려받습니다) | Step 1. Install vsp? (It is the program that connects to SAP, downloaded from GitHub.) | 말 |
| 등록된 시스템이 있습니다. 하나 더 등록할까요? | A system is already registered. Register one more? | 말 |
| 2단계. 연결할 SAP 시스템을 등록합니다. 몇 가지만 여쭙겠습니다. | Step 2. Registering the SAP system to connect to. I have a few questions. | 말 |
| 시스템 이름을 정해 주세요. (예: ACME Dev) | Choose a name for the system. (for example ACME Dev) | 말 |
| 고객사 이름을 알려 주세요. (비워도 됩니다) | Tell me the customer name. (it can be empty) | 말 |
| 어느 환경입니까? 개발(DEV), 품질(QA), 운영(PRD) 중에서 골라 주세요. | Which environment is it? Choose development (DEV), quality (QA) or production (PRD). | 말 |
| 품질과 운영 환경은 읽기 전용으로 등록됩니다. | Quality and production systems are registered as read-only. | 말 |
| 접속 주소를 알려 주세요. (브라우저 주소창의 https://로 시작하는 부분) | Tell me the address. (the part of the browser address bar that starts with https://) | 말 |
| 클라이언트 번호를 알려 주세요. (숫자 3자리, 모르면 SAP 화면 오른쪽 위 사용자 메뉴의 정보에서 볼 수 있습니다) | Tell me the client number. (3 digits; if you do not know it, you can see it under the information in the user menu at the top right of the SAP screen) | 말 |
| 로그인할 때 휴대폰 패스코드 같은 2단계 인증을 넣습니까? | Do you enter a two-step verification such as a phone passcode when you log in? | 말 |
| 로그인 아이디를 알려 주세요. (이메일 형식) | Tell me the login ID. (an e-mail address) | 말 |
| 이대로 등록할까요? | Register it like this? | 말 |
| 등록했습니다. 이제 비밀번호만 남았습니다. 비밀번호는 대화에 적지 않습니다. 터미널(Cursor나 VS Code라면 아래쪽 터미널 패널)에서 이 명령을 실행하고 입력해 주세요. | Registered. Only the password is left. Do not write the password in the chat. Run this command in a terminal (the terminal panel at the bottom if you use Cursor or VS Code) and enter it there. | 말 |
| 끝나면 "했어"라고 말씀해 주세요. | Tell me "done" when you finish. | 말 |
| 등록했습니다. 이제 로그인 정보(쿠키)만 남았습니다. 방법은 둘 중 하나입니다. | Registered. Only the login information (cookies) is left. There are two ways. | 말 |
| rapia 명령: PATH에 없음 | rapia command: not on the PATH | 응답 |
| 전체 경로 | full path | 응답 |
| PATH 등록 명령: | PATH registration command: | 응답 |
| 비밀번호 없음 | no password | 응답 |
| 쿠키 없음 | no cookie | 응답 |
| 3단계. 이제 직접 연결해 보겠습니다. 먼저 /rapia:list 를 실행해 보세요. | Step 3. Now try connecting yourself. First run /rapia:list. | 말 |
| 목록에서 번호를 확인하셨으면 /rapia:connect <번호> 를 실행해 보세요. | Once you have the number from the list, run /rapia:connect <number>. | 말 |
| 터미널에서 확인하기 전이라 읽기 전용 | read-only until confirmed in a terminal | 응답 |
| 연결을 확인해 보겠습니다. | Let me check the connection. | 말 |
| 조회도 정상입니다. 초기 설정이 끝났습니다. | The lookup works too. The setup is finished. | 말 |
| 프로그램 작업은 작업 폴더의 Dev/고객사-앱 한글명 폴더에 정리되고, 작업이 끝나면 자동으로 기록됩니다. | Work on a program is filed in the Dev/customer-app name folder of the working folder, and it is recorded automatically when the work ends. | 말 |
| 다른 시스템을 등록하려면 /rapia:onboarding 을 다시 실행하세요. | To register another system, run /rapia:onboarding again. | 말 |
| 비밀번호나 쿠키는 터미널에서 | Passwords and cookies go in the terminal | 말 |
| 응답별 처리 | Handling by response | 말 |
| 등록된 시스템과 번호 보기 | See the registered systems and their numbers | 말 |
| 연결하거나 다른 시스템으로 바꾸기 | Connect or switch to another system | 말 |
| SAP에 쓰기 전에는 에이전트가 먼저 사용할 CTS를 묻습니다. | Before writing to SAP, the agent first asks which CTS to use. | 말 |
