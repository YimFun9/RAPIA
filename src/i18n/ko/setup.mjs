// Texts of the helper modules: prompts, settings file, PATH shim, clipboard and password storage.
export default {
  aborted: '취소했습니다',
  badFile: (file) => `${file} 파일의 형식이 올바르지 않습니다.`,
  badSettings: (file) => `설정 파일(settings.json)의 형식이 올바르지 않습니다. 파일을 확인하세요: ${file}`,
  broadcastFailed: '변경을 알리지 못했습니다.',
  pathReadFailed: '사용자 PATH를 읽지 못했습니다.',
  pathKindBad: '사용자 PATH의 값 종류가 올바르지 않습니다.',
  pathValueBad: '사용자 PATH 값이 올바르지 않습니다.',
  pathWriteFailed: '사용자 PATH를 쓰지 못했습니다.',
  clipboardReadFailed: '클립보드를 읽지 못했습니다.',
  clipboardClearFailed: '클립보드를 비우지 못했습니다.',
  encryptFailed: '비밀번호를 암호화하지 못했습니다.',
  decryptFailed: '저장된 비밀번호를 복호화하지 못했습니다.',
  secretBad: '비밀번호 값이 올바르지 않습니다.',
  roundTripDiffers: '꺼낸 값이 다릅니다',
};
