---
name: doctor
description: RAPIA 설치 점검을 하거나, 연결이 안 될 때 이유를 찾거나, 도구를 부를 때마다 허용 창이 뜰 때 사용 / Use to check the RAPIA installation, to find out why a connection fails, or when a permission prompt appears on every tool call
---

# RAPIA 점검

언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.

1. 터미널 명령 `rapia doctor`를 Bash 도구로 실행하고, 결과를 그대로 보여줍니다. 명령 경로는 `rapia_status`가 알려주는 것을 씁니다. 이 명령은 시스템 등록, 비번, 로그인 기록을 바꾸지 않고 비번을 꺼내지도 않아 에이전트가 직접 실행해도 됩니다(vsp 새 버전 확인 시각과 vsp 파일 해시만 기록할 수 있습니다).
2. 연결 문제라면 `rapia_log`를 `errorsOnly: true`로 불러 최근 실패 원인을 함께 보여줍니다.
3. 문제 항목마다 해결 명령을 한 줄로 안내합니다.

## PATH 등록

- 결과의 `PATH 등록: 안 됨` 항목은 실패가 아니라 안내입니다. `rapia`만 입력해 쓰고 싶으면 사용자가 터미널에서 결과에 나온 `& "<전체 경로>" setup path`(PowerShell 기준이며 cmd에서는 앞의 `& `를 뺍니다. PATH 등록 뒤에는 `rapia setup path`)를 실행하면 된다고 전합니다. `PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용)`은 등록은 됐고 터미널이나 에디터를 다시 시작하면 된다는 뜻입니다. 이 명령은 폴더를 보여주고 `이 폴더를 사용자 PATH에 등록할까요? (yes 입력)`라고 물은 뒤에만 사용자 PATH를 바꿉니다.
- 등록되기 전까지 에이전트는 명령을 `rapia_status`가 알려주는 전체 경로로 안내합니다. 에이전트는 `setup path`를 직접 실행하지 않습니다.

## 지킬 것

- 설치와 변경은 사용자가 지시할 때만 합니다.
- 결과에 openwiki 새 버전을 알리는 주의 항목이 있으면 그대로 전합니다. 사용자가 올리라고 할 때만 `npm install -g openwiki@latest`를 실행합니다.
- vsp가 없거나 새 버전이 있으면 알리기만 합니다. 사용자가 지시하면 `rapia_vsp`를 `install` 또는 `update`로 부릅니다.
- 도구를 부를 때마다 허용 창이 뜬다고 하면 `rapia permissions migrate <설정 파일>`을 미리 보기로 안내합니다. 미리 보기 명령과 (사용자가 원하면) `--apply` 명령 모두 사용자가 직접 실행합니다. 에이전트는 `permissions migrate`를 직접 실행하지 않습니다.
- 그 밖의 터미널 명령은 사용자가 직접 실행하며, 읽기 전용인 `rapia doctor`와 `rapia log`만 예외입니다. 보호를 풀거나 비번과 설정을 바꾸는 명령은 실제 터미널이 아니면 거절됩니다. 에이전트는 이 명령을 대신 실행하지 않고, 새 콘솔 창을 띄우거나 데이터 파일을 직접 고쳐 같은 결과를 내려 하지도 않습니다.
- "시스템 목록 파일을 읽지 못했습니다"라는 응답이면 `rapia doctor` 결과를 보여주고, 파일을 고치는 일은 사용자에게 맡깁니다.
- vsp 파일이 설치된 것과 다르다는 결과나 vsp 설치 기록을 읽지 못했다는 결과가 나오면 다시 실행하지 말고 사용자에게 알립니다. 사용자가 터미널에서 `rapia vsp install`로 다시 설치합니다.
- 비번이나 쿠키를 대화에 적었더라도 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다.
- RAPIA가 거절한 일은 사용자에게 알리고 우회하지 않습니다.

## English phrases

| 한국어 | English | 종류 |
| --- | --- | --- |
| PATH 등록: 안 됨 | PATH registration: not done | 응답 |
| PATH 등록: 됨 (이 프로그램을 다시 시작하면 적용) | PATH registration: done (takes effect after this program restarts) | 응답 |
| 이 폴더를 사용자 PATH에 등록할까요? (yes 입력) | Add this folder to the user PATH? (type yes) | 응답 |
| 시스템 목록 파일을 읽지 못했습니다 | The system list file could not be read | 응답 |
