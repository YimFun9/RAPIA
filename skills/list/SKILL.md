---
name: list
description: 등록된 SAP 시스템 목록과 번호, 현재 연결된 시스템을 보려 할 때 사용. 연결하거나 바꾸지 않고 보여주기만 함 / Use to see the registered SAP systems with their numbers and the currently connected system, which only shows them without connecting or switching
---

# 등록된 시스템 목록

언어: 언어 설정이 `en`이면(서버 안내문이 영어이거나 `rapia_status`·`rapia_setup_status`에 `Language: English (en)` 줄이 있으면) 사용자에게 영어로 말하고, 이 스킬의 정해진 말과 인용된 응답은 맨 끝 `## English phrases` 표의 영어 문구를 씁니다.

1. `rapia_systems`를 부릅니다.
2. 결과를 한 줄도 빼거나 고치지 않고 코드 블록으로 그대로 보여줍니다. 각 줄은 번호, 이름, 가려진 사용자, 읽기 전용 여부이고 마지막 줄은 현재 연결된 시스템입니다.
3. 그 아래에 이 한 줄만 붙입니다: `연결하려면 /rapia:connect <번호>를 실행하세요.`
4. 이 대화에서 onboarding 스킬의 초기 설정이 진행 중이면, 위 출력 뒤에 초기 설정의 다음 단계로 이어갑니다.

## 하지 않는 것

- 연결하거나 연결을 바꾸지 않습니다. `rapia_connect`를 부르지 않습니다.
- 어느 시스템에 연결할지 묻거나 권하지 않습니다.
- 다른 도구를 부르지 않습니다.
- 목록이 비어 있다는 응답이면 응답이 알려주는 내용(`/rapia:onboarding` 안내)만 그대로 전합니다. 등록은 onboarding 스킬이나 systems 스킬을 따릅니다.
- 비번이나 쿠키를 대화에 적었더라도 되풀이하지 않고, 어떤 도구에도 넘기지 않고, 명령줄에 넣지 않습니다.

## English phrases

| 한국어 | English | 종류 |
| --- | --- | --- |
| 연결하려면 /rapia:connect <번호>를 실행하세요. | To connect, run /rapia:connect <number>. | 말 |
