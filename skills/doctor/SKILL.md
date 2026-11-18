---
name: doctor
description: RAPIA 설치 상태를 점검하거나, 연결이 안 되는 이유를 찾을 때 사용
---

# RAPIA 점검

1. 터미널 명령 `rapia doctor`를 Bash 도구로 실행하고, 결과를 그대로 보여줍니다. 명령 경로는 `rapia_status`가 알려주는 것을 씁니다.
2. 연결 문제라면 `rapia_log`를 `errorsOnly: true`로 불러 최근 실패 원인을 함께 보여줍니다.
3. 문제 항목마다 해결 명령을 한 줄로 안내합니다.

## 지킬 것

- 설치와 변경은 사용자가 지시할 때만 합니다.
- openwiki 새 버전 안내가 있고 사용자가 올리라고 하면 `npm install -g openwiki@latest`를 실행합니다.
- vsp가 없거나 새 버전이 있으면 알리기만 합니다. 사용자가 지시하면 `rapia_vsp`를 `install` 또는 `update`로 부릅니다.
- 도구를 부를 때마다 허용 창이 뜬다고 하면 `rapia permissions migrate <설정 파일>`을 미리 보기로 안내합니다. 적용(`--apply`)은 사용자가 확인한 뒤에 합니다.
- 비번이나 쿠키 내용을 대화로 받지 않습니다.
