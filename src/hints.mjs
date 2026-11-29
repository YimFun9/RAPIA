// Guidance lines for known SAP and vsp error texts. The first matching row wins.
import { t } from './i18n/index.mjs';

const HINTS = [
  { re: /enable-transports/i, hint: () => t('relay.hintEnableTransports') },
  { re: /corrNr could not be found/i, hint: () => t('relay.hintCorrNr') },
  { re: /S_ABPLNGVS/, hint: () => t('relay.hintCloudImport') },
  { re: /EU510|is locked|locked by/i, hint: () => t('relay.hintLocked') },
  { tool: 'WriteSource', re: /does not exist/i, hint: () => t('relay.hintWriteSourceMissing') },
  { tool: 'RunQuery', re: /Only one SELECT|Unknown column name/i, hint: () => t('relay.hintRunQuery') },
  { re: /No authorization|not authorized/i, hint: () => t('relay.hintNoAuth') },
  { re: /read-only|read only/i, hint: () => t('relay.hintReadOnly') },
];

/** @returns {string | null} the guidance for this tool and error text, or null */
export function hintFor(tool, text) {
  const s = String(text ?? '');
  if (!s) return null;
  const row = HINTS.find((h) => (!h.tool || h.tool === tool) && h.re.test(s));
  return row ? row.hint() : null;
}
