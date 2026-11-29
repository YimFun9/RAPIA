// Display labels of rapia log (the log file itself keeps its event names and fields).
export default {
  seconds: (s) => `${s}초`,
  write: '쓰기',
  secondary: '보조',
  blocked: '차단',
  failed: '실패',
  readOnly: '읽기 전용',
  failuresInARow: (n) => `연속 실패 ${n}회`,
  reloginOk: '재로그인 성공',
  reloginFailed: '재로그인 실패',
  noRetry: '재시도 안 함',
  loginFailed: '로그인 실패',
  settingChanged: (key, value) => `설정 ${key}: ${value}`,
  timedOut: (sec) => `${sec}초 초과`,
};
