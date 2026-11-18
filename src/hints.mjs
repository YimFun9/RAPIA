// Guidance lines for known SAP and vsp error texts. The first matching row wins.

const HINTS = [
  { re: /enable-transports/i, hint: 'CTS 생성이 이 vsp 버전에서 지원되지 않습니다. ADT에서 직접 만든 뒤 번호를 알려 달라고 사용자에게 요청하세요.' },
  { re: /corrNr could not be found/i, hint: 'CTS 번호가 필요합니다. 임의로 고르지 말고 사용자에게 어느 CTS에 작업할지 물으세요. 요청 번호가 아니라 하위 태스크 번호가 필요할 수 있습니다.' },
  { re: /S_ABPLNGVS/, hint: 'Cloud에서는 ImportFromFile 대신 WriteSource(mode: create)로 생성하세요.' },
  { re: /EU510|is locked|locked by/i, hint: '다른 사용자나 다른 세션이 이 오브젝트를 잠그고 있습니다. 잠금이 풀린 뒤 다시 시도하세요.' },
  { tool: 'WriteSource', re: /does not exist/i, hint: '실제로 있는 오브젝트라면 WriteSource(mode: update) 대신 EditSource를 쓰세요.' },
  { tool: 'RunQuery', re: /Only one SELECT|Unknown column name/i, hint: 'SQL을 컬럼과 조건마다 줄바꿈하고, 긴 IN 목록은 범위 조건으로 바꾸세요.' },
  { re: /No authorization|not authorized/i, hint: '접속 계정에 권한이 없습니다. 다른 방법을 지어내지 말고 사용자에게 알리세요.' },
  { re: /read-only|read only/i, hint: '이 시스템은 읽기 전용으로 등록돼 있습니다. 쓰기는 개발 시스템에서 하세요.' },
];

/** @returns {string | null} the guidance for this tool and error text, or null */
export function hintFor(tool, text) {
  const t = String(text ?? '');
  if (!t) return null;
  const row = HINTS.find((h) => (!h.tool || h.tool === tool) && h.re.test(t));
  return row ? row.hint : null;
}
