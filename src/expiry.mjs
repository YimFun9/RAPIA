// Signs that the SAP session behind vsp has expired (the ADT call got the HTML login page back).

// Observed on vsp 2.32.0 and 2.62.1: "... expected element type <objectReferences> but have <html>".
const EXPIRED_RE = /but have <html>/i;

/** True when any text item of a tools/call result shows the expired-session signature. */
export function isExpired(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content.some((c) => c && typeof c.text === 'string' && EXPIRED_RE.test(c.text));
}
