// File-format names (README headers, history lines) and other non-screen text that is read in both languages.
// The Korean environment words a terminal answer may use for dev, qa and prd (accepted in both languages).
// The words of both prompts: Korean (개발, 품질, 운영) and English (development, quality, production), matched in lower case.
export const ENV_ALIASES = { '개발': 'dev', '품질': 'qa', '운영': 'prd', development: 'dev', quality: 'qa', production: 'prd' };
// SAP's own wording that is compared with (never shown): the refusal of a transport task on a Korean logon.
export const SAP_TEXT = { conditionCheckFailed: '조건 점검 실패' };

// The header labels of an app folder README, [ko, en]: written in the chosen language, read in both.
export const README_LABELS = {
  customer: ['고객사', 'Customer'],
  programIds: ['프로그램 ID', 'Program ID'],
  package: ['패키지', 'Package'],
  history: ['이력 파일', 'History file'],
};
/** The header label of an app folder README in language l ('ko' or 'en'); throws for an unknown key. */
export function label(key, l) {
  if (!Object.hasOwn(README_LABELS, key)) throw new Error('README label missing: ' + key);
  return README_LABELS[key][l === 'en' ? 1 : 0];
}
export const README_SECTIONS = {
  ko: ['## 목적', '## 오브젝트 구조', '## 주요 필터와 필드', '## 사용 방법'],
  en: ['## Purpose', '## Object structure', '## Key filters and fields', '## How to use'],
};
// The history file head and the labels of an entry (`- <what>: ...`).
export const HISTORY = {
  ko: { title: '# 변경 이력', guide: '기록 형식: `## 날짜 한 줄 제목` 아래에 무엇을, 왜, CTS, 오브젝트를 적습니다. 새 기록은 맨 아래에 추가합니다.', what: '무엇을', why: '왜', cts: 'CTS', objects: '오브젝트', none: '없음' },
  en: { title: '# Change history', guide: 'Format: under `## date one-line title`, write what, why, CTS and objects. New entries go at the bottom.', what: 'What', why: 'Why', cts: 'CTS', objects: 'Objects', none: 'none' },
};

/** The language a history file is written in: its first title line or `- <what>:` line decides; null when neither is there. */
export function historyLangOf(text) {
  for (const raw of String(text ?? '').replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    for (const l of ['ko', 'en']) {
      if (line === HISTORY[l].title || line.startsWith(`- ${HISTORY[l].what}:`)) return l;
    }
  }
  return null;
}

/** File names a history may already have, in the order they are looked for. */
export const HISTORY_FILE_NAMES = ['HISTORY.md', '변경이력.md', 'CHANGELOG.md'];
