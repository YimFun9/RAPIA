// Signs in a tools/call result that the SAP session behind vsp has expired (the ADT call got the HTML login page
// back) or that SAP rejected the login. Only error results are looked at.

// Observed on vsp 2.32.0 and 2.62.1: "... expected element type <objectReferences> but have <html>".
const EXPIRED_RE = /but have <html>/i;
// Not yet observed on a real system (see README): texts that mean the credentials were refused.
const AUTH_REJECTED_RE = /\b401\b|unauthori[sz]ed|logon failed|login failed|invalid credentials|authentication failed/i;

function errorTexts(result) {
  if (!result || result.isError !== true) return [];
  const content = Array.isArray(result.content) ? result.content : [];
  return content.filter((c) => c && typeof c.text === 'string').map((c) => c.text);
}

/** True when an error result shows the expired-session signature. */
export function isExpired(result) {
  return errorTexts(result).some((t) => EXPIRED_RE.test(t));
}

/** True when an error result says SAP refused the login (401, unauthorized, logon failed, ...). */
export function isAuthRejected(result) {
  return errorTexts(result).some((t) => AUTH_REJECTED_RE.test(t));
}

/** The expired-session test for a bare text (a probe failure or a stderr line). */
export function isExpiredText(text) {
  return typeof text === 'string' && EXPIRED_RE.test(text);
}

/** The same test for a bare text (a probe failure). */
export function isAuthRejectedText(text) {
  return typeof text === 'string' && AUTH_REJECTED_RE.test(text);
}
