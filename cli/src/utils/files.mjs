/** File writing helpers. */

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';

/** Writes via a temporary file and rename, so an interrupted write never leaves a half-written file. */
export function writeFileAtomic(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temp, content, 'utf8');
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Repository-relative path with forward slashes, for display and JSON. */
export function displayPath(root, path) {
  return relative(root, path).split(sep).join('/');
}
