// App paths: where an app lives when detection misses it (an install in an unusual folder, such as Unreal in
// E:\Games\Epic), recorded by the user's agent with `pixelriver services app-path <provider-id> <path>`. They are kept per
// user in `$PIXELRIVER_HOME/app-paths.json` as `{ "<provider id>": { "path": "<absolute file>", "at": "<ISO time>" } }`;
// nothing in a project is ever read for this, so a cloned repo cannot plant one. Detection (`pixelriver services status`) and
// `pixelriver run --app` use a recorded path only for a seed or approved card, and only while it still passes every check
// below (they are run again on each use; a path that fails is ignored and reported):
//   - absolute and local: drive-absolute on Windows, `/…` elsewhere; never a network or device path (`\\server\…`,
//     `//server/…`, `\\?\…`, `\\.\…`);
//   - an existing regular file: not a link, not a hard link (one name only), no link or junction in any folder above
//     it, and its real path must resolve; it is kept as that real path;
//   - its file name is one the card gives its program: a `detect.bins` name (on Windows also with .exe or .com), or
//     the file name of a `detect.paths` pattern for this platform (one `*` allowed) or of a
//     `detect.registry.appPaths` entry; case-insensitive on Windows;
//   - not in the OS temp folder, not inside the current project or its git work trees (`excluded`), and not inside any
//     other project or git work tree (a folder above it holding pixelriver/project.json or .git, short of the home folder):
//     places where another program or a cloned repo could plant one.
// Each refusal says why and how to fix it ("install the app in its normal place or under Program Files").
// The file is written atomically; a file that does not parse is reported (status warns, --list says so) and is copied
// aside to app-paths.json.corrupt before anything replaces it. It is never exposed through the Codex gateway.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { errorCode, isRecord } from '../guards.mts';
import { ID_RE } from './cards.mts';
import { homePaths } from './home.mts';
import { writeJsonAtomic } from './ledger.mts';
import { PLATFORM_KEYS, globRegex, isAbsoluteFor, isUncLike } from './pathutil.mts';

/** The extensions a `detect.bins` name may carry on Windows when it names none (programs, not batch files). */
const WIN_PROGRAM_EXTS = Object.freeze(['.exe', '.com']);
const MAX_PATH_CHARS = 4096;
/** A program file name a card may give: letters, digits, spaces and `._()+-`, one `*` at most (nothing that could hide). */
const PROGRAM_NAME_RE = /^[\p{L}\p{N} ._()+*-]{1,120}$/u;

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const toList = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter(isNonEmpty);
const fileName = (p: unknown) => String(p).split(/[\\/]/).pop() ?? '';
/** What PLATFORM_KEYS names for each platform, looked up by any platform text. */
const KEYS_BY_PLATFORM: Record<string, readonly string[] | undefined> = PLATFORM_KEYS;
/** One line for a message: control and format characters become spaces, clipped. */
const shown = (s: unknown, max = 200) => {
  const t = String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * The file names the card gives its program on this platform: `detect.bins` (as given), the last segment of each
 * `detect.paths` pattern, and on Windows the `detect.registry.appPaths` names. Duplicates (case-insensitively on
 * Windows) are dropped.
 */
export function programNames(card: Record<string, unknown> | undefined, platform: string = process.platform): Array<{ name: string; bin: boolean }> {
  const detect = isRecord(card?.detect) ? card.detect : {};
  const out: Array<{ name: string; bin: boolean }> = [];
  const seen = new Set<string>();
  const add = (name: string, bin: boolean) => {
    const key = platform === 'win32' ? name.toLowerCase() : name;
    if (!name || !PROGRAM_NAME_RE.test(name) || (name.match(/\*/g) ?? []).length > 1 || seen.has(key)) return;
    seen.add(key);
    out.push({ name, bin });
  };
  for (const b of toList(detect.bins)) if (!/[\\/*?:]/.test(b)) add(b, true);
  const paths = detect.paths;
  const patterns = isRecord(paths) ? (KEYS_BY_PLATFORM[platform] ?? [platform]).flatMap((k) => toList(paths[k])) : [];
  for (const p of patterns) add(fileName(p), false);
  if (platform === 'win32' && isRecord(detect.registry)) for (const exe of toList(detect.registry.appPaths)) if (!/[\\/*?:]/.test(exe)) add(exe, false);
  return out;
}

/** The names as a user would see them: a bare Windows bin gets `.exe`. */
export function programNameList(card: Record<string, unknown> | undefined, platform: string = process.platform) {
  const shown = programNames(card, platform).map(({ name, bin }) => (platform === 'win32' && bin && !path.win32.extname(name) ? `${name}.exe` : name));
  const seen = new Set<string>();
  return shown.filter((n) => {
    const key = platform === 'win32' ? n.toLowerCase() : n;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

function nameMatches(base: string, { name, bin }: { name: string; bin: boolean }, platform: string) {
  const win = platform === 'win32';
  const fold = (s: string) => (win || platform === 'darwin' ? s.toLowerCase() : s);
  if (name.includes('*')) {
    return globRegex(name, platform).test(base);
  }
  if (fold(base) === fold(name)) return true;
  if (win && bin && !path.win32.extname(name)) return WIN_PROGRAM_EXTS.some((ext) => fold(base) === fold(name + ext));
  return false;
}

/** Where an app is normally installed on this platform: the fix every location refusal gives. */
export function installFix(platform: string = process.platform) {
  if (platform === 'win32') return 'install the app in its normal place or under Program Files, then give that path';
  if (platform === 'darwin') return 'install the app in its normal place or in /Applications, then give that path';
  return 'install the app in its normal place (under /opt or /usr), then give that path';
}

/** The temp folders anything on the machine can write: os.tmpdir() and TEMP, TMP, TMPDIR when absolute. */
function defaultTempDirs(env = process.env) {
  const dirs = [os.tmpdir(), env.TEMP, env.TMP, env.TMPDIR].filter((d): d is string => isNonEmpty(d) && path.isAbsolute(d));
  return [...new Set(dirs)];
}

function defaultExists(p: string) {
  try {
    return existsSync(p);
  } catch {
    return false;
  }
}

/** `dir` is `root` or inside it (case-insensitively on Windows). */
function within(dir: string, root: string, platform: string) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const rel = P.relative(root, dir);
  return rel === '' || (!P.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${P.sep}`));
}

/**
 * Check a path for a card's program (see the module comment). On success the real path of the file.
 * `excluded(p)`: true for a path inside the current project or its git work trees. Injectable for tests: `lstat`,
 * `realpath`, `exists`, `tempDirs` (default: the OS temp folders), `userHome` (a git repository at the home folder or
 * above it is a dotfiles repo, not a project: the walk for `.git` stops below it).
 */
export function checkAppPath(card: Record<string, any>, input: unknown, opts: {
  platform?: string; excluded?: (p: string) => boolean; lstat?: typeof lstatSync; realpath?: (p: string) => string;
  exists?: (p: string) => boolean; tempDirs?: string[]; userHome?: string;
} = {}): { ok: true; path: string } | { ok: false; code: string; message: string; fix: string } {
  const {
    platform = process.platform,
    excluded = () => false,
    lstat = lstatSync,
    realpath = realpathSync.native,
    exists = defaultExists,
    tempDirs = defaultTempDirs(),
    userHome = os.homedir(),
  } = opts;
  const P = platform === 'win32' ? path.win32 : path.posix;
  const names = programNames(card, platform);
  const wanted = programNameList(card, platform);
  const example = wanted[0] ?? 'the program';
  const fix = installFix(platform);
  const bad = (code: string, message: string, why?: string): { ok: false; code: string; message: string; fix: string } => ({ ok: false, code, message, fix: why ?? fix });
  // a program built from source (an engine compiled in its git clone) lives in a work tree too
  const inTreeFix = `${fix}; for a program you built from source, put the build in a folder outside any git work tree and give that path`;
  if (names.length === 0) {
    return bad('no-program', `the card "${shown(card?.id, 64)}" names no program to look for on this system`, `pixelriver services show ${shown(card?.id, 64)} shows what it uses`);
  }
  let raw = typeof input === 'string' ? input.trim() : '';
  const quoted = /^"(.*)"$/.exec(raw);
  if (quoted) raw = quoted[1].trim();
  if (!raw || raw.length > MAX_PATH_CHARS || raw.includes('\0')) return bad('path-invalid', 'give the full path of the program file', `for example: pixelriver services app-path ${card.id} "<full path to ${example}>"`);
  if (isUncLike(raw)) {
    return bad('path-invalid', 'a network or device path (starting with \\\\ or //) is never recorded', `${fix} (on a local drive)`);
  }
  if (!isAbsoluteFor(platform, raw)) {
    return bad('path-invalid', `"${shown(raw)}" is not a full path`, `give the full path${platform === 'win32' ? ' with its drive letter' : ''}, for example "<install folder>${P.sep}${example}"`);
  }
  const resolved = P.resolve(raw);
  let st;
  try {
    st = lstat(resolved);
  } catch (err) {
    const errCode = errorCode(err);
    const code = typeof errCode === 'string' ? errCode : 'error';
    return bad('path-not-found', `${shown(resolved)} was not found (${code})`, `check the path: it must name the program file ${example} itself, not its folder or a shortcut`);
  }
  if (st.isSymbolicLink()) {
    return bad('path-invalid', `${shown(resolved)} is a link`, `${fix} (the path of the program itself, not a link to it)`);
  }
  if (!st.isFile()) {
    // a macOS .app bundle is a folder: it is no program file to give
    const files = wanted.filter((n) => !/\.app$/i.test(n));
    return bad(
      'path-invalid',
      `${shown(resolved)} is not a file (a folder?)`,
      files.length
        ? `give the program file inside it: ${files.join(' or ')}`
        : `the ${shown(card.name ?? card.id, 64)} card names only an app bundle (${wanted.join(', ')}), which pixelriver run cannot start: the user opens the app by hand`,
    );
  }
  if (typeof st.nlink === 'number' && st.nlink > 1) {
    return bad('path-invalid', `${shown(resolved)} is a hard link (the same file has ${st.nlink} names), so it may stand for a program somewhere else`);
  }
  // A link or junction anywhere above the file: the path does not say where the program really is.
  for (let dir = P.dirname(resolved); P.dirname(dir) !== dir; dir = P.dirname(dir)) {
    let dst;
    try {
      dst = lstat(dir);
    } catch {
      return bad('path-not-found', `${shown(dir)} could not be read`, 'check the path');
    }
    if (dst.isSymbolicLink()) return bad('path-invalid', `${shown(resolved)} goes through a link or junction (${shown(dir)})`, `${fix} (its real path, with no link in it)`);
  }
  let real;
  try {
    real = realpath(resolved);
  } catch (err) {
    return bad('path-invalid', `${shown(resolved)} could not be resolved to its real path (${typeof errorCode(err) === 'string' ? errorCode(err) : 'error'})`);
  }
  if (!isNonEmpty(real) || isUncLike(real) || !isAbsoluteFor(platform, real)) {
    return bad('path-invalid', `${shown(resolved)} resolves to a network or device path`, `${fix} (on a local drive)`);
  }
  // With no link on the way, the real path differs only in letter case or 8.3 short names: it names the same file.
  const base = fileName(real);
  if (!names.some((n) => nameMatches(base, n, platform))) {
    return bad('program-mismatch', `${shown(base, 120)} is not a program the ${shown(card.name ?? card.id, 64)} card looks for (${wanted.join(', ')})`, `give the path of ${wanted.join(' or ')} in its install folder`);
  }
  for (const tmp of tempDirs) {
    let forms = [tmp];
    try {
      forms = [tmp, realpath(tmp)];
    } catch {
      // the folder as given
    }
    if (forms.some((t) => within(real, t, platform) || within(resolved, t, platform))) {
      return bad('path-in-temp', `${shown(real)} is in the temporary folder (${shown(tmp)}), where any program can write`);
    }
  }
  if (excluded(real) || excluded(resolved)) {
    return bad('path-in-project', `${shown(real)} is inside the project or its git work tree, where a cloned repo could plant a program`, inTreeFix);
  }
  // Any project (a folder holding pixelriver/project.json) or git work tree above it, short of the home folder (a dotfiles
  // repository there is not a project) and the drive root.
  const home = isNonEmpty(userHome) ? P.resolve(userHome) : null;
  for (let dir = P.dirname(real); P.dirname(dir) !== dir; dir = P.dirname(dir)) {
    if (home && within(home, dir, platform)) break;
    if (exists(P.join(dir, '.git')) || exists(P.join(dir, 'pixelriver', 'project.json'))) {
      return bad('path-in-project', `${shown(real)} is inside a project or git work tree (${shown(dir)}), where a cloned repo could plant a program`, inTreeFix);
    }
  }
  return { ok: true, path: real };
}

/**
 * The app-paths file: the well-formed records, and what was wrong with it. `error`: it does not parse or is not an
 * object (`records` is then empty); `dropped`: entries that are not records. A missing file is no error.
 */
export function readAppPathsFile(home: string): { records: Record<string, { path: string; at: string | null }>; error: string | null; dropped: number } {
  const file = homePaths(home).appPathsFile;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    return { records: {}, error: errorCode(err) === 'ENOENT' ? null : `app-paths.json could not be read (${errorCode(err) ?? 'error'})`, dropped: 0 };
  }
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { records: {}, error: 'app-paths.json is not valid JSON: no recorded app path is used until it is fixed or a new one is recorded', dropped: 0 };
  }
  if (!isRecord(parsed)) return { records: {}, error: 'app-paths.json is not a JSON object: no recorded app path is used', dropped: 0 };
  const records: Record<string, { path: string; at: string | null }> = {};
  let dropped = 0;
  for (const [id, rec] of Object.entries(parsed)) {
    if (!ID_RE.test(id) || !isRecord(rec) || !isNonEmpty(rec.path) || rec.path.length > MAX_PATH_CHARS || rec.path.includes('\0')) {
      dropped += 1;
      continue;
    }
    records[id] = { path: rec.path, at: isNonEmpty(rec.at) ? rec.at : null };
  }
  return { records, error: null, dropped };
}

/** The recorded app paths that are well formed (see readAppPathsFile for what was wrong). */
export function readAppPaths(home: string) {
  return readAppPathsFile(home).records;
}

/**
 * Before a write replaces a file that does not parse, or holds entries that are not records: keep a copy of it next
 * to it (`app-paths.json.corrupt`, or a stamped name when that exists), so nothing is lost silently.
 * @returns the copy's path
 */
function keepCorrupt(home: string, state: ReturnType<typeof readAppPathsFile>): string | null {
  if (!state.error && state.dropped === 0) return null;
  const file = homePaths(home).appPathsFile;
  if (!existsSync(file)) return null;
  let copy = `${file}.corrupt`;
  if (existsSync(copy)) copy = `${file}.${isoDateTime().replace(/[:]/g, '')}.${randomBytes(2).toString('hex')}.corrupt`;
  copyFileSync(file, copy);
  return copy;
}

/**
 * Record (or replace) the path of a provider's app. The caller has checked it with `checkAppPath`. A file that did not
 * parse (or held entries that are not records) is copied aside first: `keptCopy` names the copy.
 */
export function setAppPath(home: string, id: string, file: string): { keptCopy: string | null } {
  if (!ID_RE.test(id)) throw new Error('setAppPath: a provider id is lowercase letters, digits and dashes');
  const state = readAppPathsFile(home);
  const keptCopy = keepCorrupt(home, state);
  writeJsonAtomic(homePaths(home).appPathsFile, { ...state.records, [id]: { path: file, at: isoDateTime() } });
  return { keptCopy };
}

/**
 * Remove the recorded path of a provider. `removed`: whether there was one. A file that did not parse is never
 * rewritten here (there is nothing to remove from it); one with broken entries is copied aside before the write.
 */
export function removeAppPath(home: string, id: string): { removed: boolean; keptCopy: string | null; error: string | null } {
  const state = readAppPathsFile(home);
  if (!Object.hasOwn(state.records, id)) return { removed: false, keptCopy: null, error: state.error };
  const keptCopy = keepCorrupt(home, state);
  delete state.records[id];
  writeJsonAtomic(homePaths(home).appPathsFile, state.records);
  return { removed: true, keptCopy, error: null };
}
