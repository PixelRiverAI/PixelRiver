// Is an output path the same file as an input? Commands that must never write over their input (sheet, sprite clean,
// model optimize, model mark, image --batch) ask before writing.
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * Do two paths name the same file? The same resolved path (ignoring case on Windows), or, when both exist, the same
 * file on disk: one inode (a case-insensitive disk on macOS, a hard link) or one real path (a symbolic link). A path
 * that does not exist yet is a different file unless it resolves to the other.
 */
export function sameFile(a: string, b: string) {
  const [x, y] = [path.resolve(a), path.resolve(b)];
  if (fold(x) === fold(y)) return true;
  let sx;
  let sy;
  try {
    sx = statSync(x, { bigint: true });
    sy = statSync(y, { bigint: true });
  } catch {
    return false;
  }
  // some Windows file systems report inode 0: then only the real paths can tell
  if (sx.ino !== 0n && sx.ino === sy.ino && sx.dev === sy.dev) return true;
  try {
    return fold(realpathSync.native(x)) === fold(realpathSync.native(y));
  } catch {
    return false;
  }
}
