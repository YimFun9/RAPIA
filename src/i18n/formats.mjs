// File-format names (README headers, history lines) that are read in both languages. Filled in a later task.
// The Korean environment words a terminal answer may use for dev, qa and prd (accepted in both languages).
// The words of both prompts: Korean (개발, 품질, 운영) and English (development, quality, production), matched in lower case.
export const ENV_ALIASES = { '개발': 'dev', '품질': 'qa', '운영': 'prd', development: 'dev', quality: 'qa', production: 'prd' };
// SAP's own wording that is compared with (never shown): the refusal of a transport task on a Korean logon.
export const SAP_TEXT = { conditionCheckFailed: '조건 점검 실패' };
