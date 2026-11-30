// Find an executable on PATH without spawning a shell.
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import { envGet, isAbsoluteFor } from './services/pathutil.mts';

/** A regular file, and off Windows one this user may execute. */
function isExecutable(p: string, win: boolean) {
  try {
    if (!statSync(p).isFile()) return false;
    if (!win) accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Only PATH entries that name a folder by absolute path are searched: drive-absolute on Windows (never a drive-relative
 * `C:x` or a UNC share), `/…` elsewhere. A relative entry (`.`, `node_modules/.bin`) would resolve against the current
 * folder, which may be a cloned game project.
 * @param name command name (e.g. "codex")
 * @returns absolute path or null
 */
export function which(name: string, { env = process.env, platform = process.platform }: { env?: Record<string, string | undefined>; platform?: string } = {}): string | null {
  const PATH = envGet(env, 'PATH') ?? '';
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const delimiter = win ? ';' : ':';
  const pathExt = (envGet(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  // On Windows a name that ends in one of PATHEXT is looked up as written; any other dotted name (`tool.mjs`,
  // `python3.11`) as written first and then with each of PATHEXT, as cmd.exe does; a plain name with PATHEXT only.
  const ext = P.extname(name).toUpperCase();
  const exts = !win || (ext && pathExt.some((e) => e.toUpperCase() === ext)) ? [''] : ext ? ['', ...pathExt] : pathExt;
  for (const rawDir of PATH.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, '$1');
    if (!isAbsoluteFor(platform, dir)) continue;
    for (const e of exts) {
      for (const candidate of e ? [e.toLowerCase(), e.toUpperCase()] : [e]) {
        const p = P.join(dir, name + candidate);
        if (isExecutable(p, win)) return p;
      }
    }
  }
  return null;
}
