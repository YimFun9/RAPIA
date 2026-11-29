// Questions of the consent hook (src/consent-hook.mjs).
export default {
  noSystem: '(시스템 없음)',
  connect: (label) => `[RAPIA] 에이전트가 SAP 시스템 "${label}"에 연결하거나 연결을 바꾸려 합니다. 이번 메시지에 /rapia:connect로 이 시스템을 지정하지 않았습니다. 허락할 때만 Yes를 누르세요.`,
  readOther: (label, tool, why) => `[RAPIA] 에이전트가 다른 SAP 시스템 "${label}"에 읽기 전용 보조 연결로 로그인해 ${tool || '(도구 없음)'}을(를) 부르려 합니다. 이유: ${why || '(에이전트가 이유를 적지 않았습니다)'}. 허락하면 이 대화에서는 이 시스템을 다시 묻지 않습니다.`,
  failed: '[RAPIA] 연결 확인 기록을 읽지 못해 확인을 요청합니다. 허락할 때만 Yes를 누르세요.',
};
