// Copies permission entries of the old standalone ABAP MCP server to the plugin's tool names.

const OLD_PREFIX = 'mcp__abap-adt__';
const LISTS = ['allow', 'deny', 'ask'];

/**
 * For each old-prefix entry in permissions.allow/deny/ask, add the new-prefix entry when missing.
 * Existing entries are kept. A parenthesised suffix such as (*) is carried over. The input is not changed.
 */
export function migratePermissions(settings, plugin = 'rapia', server = 'sap') {
  const copy = structuredClone(settings ?? {});
  const added = [];
  const perms = copy && typeof copy === 'object' ? copy.permissions : null;
  if (!perms || typeof perms !== 'object') return { settings: copy, added };
  const newPrefix = `mcp__plugin_${plugin}_${server}__`;
  for (const key of LISTS) {
    const list = perms[key];
    if (!Array.isArray(list)) continue;
    for (const entry of [...list]) {
      if (typeof entry !== 'string' || !entry.startsWith(OLD_PREFIX) || entry.length === OLD_PREFIX.length) continue;
      const migrated = newPrefix + entry.slice(OLD_PREFIX.length);
      if (list.includes(migrated)) continue;
      list.push(migrated);
      if (!added.includes(migrated)) added.push(migrated);
    }
  }
  return { settings: copy, added };
}

/** Indentation of a JSON text: a tab, or the first run of spaces before a key. Defaults to 2 spaces. */
export function detectIndent(text) {
  const m = /\n([ \t]+)"/.exec(text);
  if (!m) return 2;
  return m[1].includes('\t') ? '\t' : m[1].length;
}
