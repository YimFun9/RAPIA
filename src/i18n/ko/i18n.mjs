const name = (l) => (l === 'en' ? '영어(en)' : '한국어(ko)');
const nameShort = (l) => (l === 'en' ? '영어 (en)' : '한국어 (ko)');

export default {
  badLanguage: (v) => `언어는 kor 또는 en이어야 합니다: ${v}`,
  languageLine: (l) => `언어: ${nameShort(l)}`,
  languageUnset: '언어: 정하지 않음 (기본 한국어)',
  languageSet: (l) => `언어를 ${name(l)}로 정했습니다. 도구 설명은 지금 바뀌고, 서버 안내문은 Claude Code를 다시 시작하면 바뀝니다.`,
  restartNote: '[RAPIA] 화면 언어가 바뀌었습니다. Claude Code를 다시 시작하면 서버 안내문도 바뀝니다.',
  languageSaved: (l) => `화면 언어를 ${name(l)}로 정했습니다.`,
};
