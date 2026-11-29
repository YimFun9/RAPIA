const name = (l) => (l === 'ko' ? 'Korean (ko)' : 'English (en)');

export default {
  badLanguage: (v) => `The language must be kor or en: ${v}`,
  languageLine: (l) => `Language: ${name(l)}`,
  languageUnset: 'Language: not chosen (Korean by default)',
  languageSet: (l) => `Language set to ${name(l)}. Tool descriptions change now; the server instructions change after Claude Code restarts.`,
  restartNote: '[RAPIA] The display language changed. Restart Claude Code to switch the server instructions too.',
  languageSaved: (l) => `Display language set to ${name(l)}.`,
};
