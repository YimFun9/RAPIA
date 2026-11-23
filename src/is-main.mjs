// Whether a module is the file node was started with. Compared by real path, so a start through a directory
// junction or symbolic link (Node resolves the entry file to its real path) still counts.
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** @param {string} metaUrl import.meta.url of the module asking */
export function isMainModule(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    try { return pathToFileURL(entry).href === metaUrl; } catch { return false; }
  }
}
