// Display labels of rapia log (the log file itself keeps its event names and fields).
export default {
  seconds: (s) => `${s}s`,
  write: 'write',
  secondary: 'secondary',
  blocked: 'blocked',
  failed: 'failed',
  readOnly: 'read-only',
  failuresInARow: (n) => `${n} failures in a row`,
  reloginOk: 'relogin ok',
  reloginFailed: 'relogin failed',
  noRetry: 'no retry',
  loginFailed: 'login failed',
  settingChanged: (key, value) => `setting ${key}: ${value}`,
  timedOut: (sec) => `exceeded ${sec}s`,
};
