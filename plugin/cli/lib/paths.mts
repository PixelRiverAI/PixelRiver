// Plugin-relative locations and the CLI version (from the plugin manifest), and leaf helpers the path and shell-command
// guards share: case folding (foldCase) and the heredoc pattern (stripHeredocs).
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGIN_ROOT = path.resolve(CLI_ROOT, '..');
export const TEMPLATES_ROOT = path.join(PLUGIN_ROOT, 'templates');

/** Used only when plugin/.claude-plugin/plugin.json is missing or unreadable. */
const FALLBACK_VERSION = '0.0.0';

let cachedVersion: string | undefined;

/** @returns */
export function getVersion(): string {
  if (cachedVersion) return cachedVersion;
  for (const manifest of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json']) {
    try {
      const v = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, manifest), 'utf8')).version;
      if (typeof v === 'string' && v) return (cachedVersion = v);
    } catch {
      // try next
    }
  }
  return (cachedVersion = FALLBACK_VERSION);
}

/** `pixelriver-cli/<version>` — the `generated.by` value for CLI-written pages. */
export function generatedBy() {
  return `pixelriver-cli/${getVersion()}`;
}

/** Bundle-style path: forward slashes. */
export function toPosix(p: string) {
  return p.split(path.sep).join('/');
}

/**
 * Is `rel` (a `path.relative(base, file)` result) a path inside `base`? A name that merely starts with two
 * dots (`..foo`, `..art.png`) is inside; only `..` itself, `..<sep>…` and an absolute result (another drive)
 * are outside, and an empty result is `base` itself, not something inside it.
 * @param [api] path implementation (tests pass `path.win32`)
 */
export function isInsideRel(rel: string, api: typeof path.posix = path) {
  // a drive or UNC root is outside with either api: path.posix calls `E:/x` (a toPosix'd path.relative across drives) relative
  if (/^[A-Za-z]:[\\/]/.test(rel) || /^[\\/]{2}/.test(rel)) return false;
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${api.sep}`) && !api.isAbsolute(rel);
}

/** Whether file names differing only in case are one file on `platform`'s usual file systems: Windows and macOS. */
export function foldsCase(platform: string = process.platform) {
  return platform === 'win32' || platform === 'darwin';
}

/** The folders and files of a game whose changes the wiki owners and the owner hook look at (wiki-owners.mts). */
export const WATCHED: readonly string[] = Object.freeze(['src', 'public', 'index.html']);

/** A project-relative posix path for `file` (absolute, or relative to `base`); null when it is outside the project. */
export function projectRel(projectRoot: string, file: string, base: string = projectRoot) {
  const abs = path.resolve(base, String(file));
  const rel = path.relative(projectRoot, abs);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return toPosix(rel);
}

/**
 * A path or file name as the file system tells names apart: lower-cased where case is ignored (foldsCase: Windows and
 * macOS), unchanged elsewhere. For comparing two paths, never for showing or opening one.
 */
export function foldCase(p: string, platform: string = process.platform) {
  return foldsCase(platform) ? String(p).toLowerCase() : String(p);
}

/**
 * A shell heredoc with its body: `<<WORD`, `<<-WORD`, `<<'WORD'` or `<<"WORD"`, the rest of that line, and every line
 * up to the one that holds only WORD. The body is data, not commands.
 */
const HEREDOC_RE = /<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\r?\n|$)/g;

/**
 * `command` with each heredoc (HEREDOC_RE: its opening word and its body) replaced by `put`. The one pattern the
 * command guards share (link-guard.mts inert, hooks/pre-tool.mts stripInert, agent-auto.mts commandOutputs). It slows
 * down on thousands of unclosed `<<` words, so each caller bounds the text it passes (pre-tool.mts MAX_GUARDED_CHARS).
 * @param [put] the literal text left in each heredoc's place
 */
export function stripHeredocs(command: unknown, put: string = '') {
  return String(command ?? '').replace(HEREDOC_RE, () => put);
}

/**
 * Whether `dir` is inside a git work tree: it or a folder above it holds `.git` (a folder, or the file a worktree has),
 * so a game in a subfolder of a larger repository counts.
 */
export function inGitWorkTree(dir: string) {
  let d = path.resolve(dir);
  for (;;) {
    if (existsSync(path.join(d, '.git'))) return true;
    const parent = path.dirname(d);
    if (parent === d) return false;
    d = parent;
  }
}

/**
 * The first part of `rel` ("/"-separated, below `root`) that is a symbolic link or junction, as "/"-separated path from
 * `root`, or null: the file itself or any folder between it and `root`. A part that does not exist ends the walk (nothing
 * below it exists to follow). A write into a cloned or unpacked folder checks this first: a planted link would carry
 * it out of the folder (a .gitignore linked to ~/.ssh/config, a dangling README.md linked to a shell startup file).
 */
export function linkOnTheWay(root: string, rel: string): string | null {
  const parts = rel.split('/').filter((p) => p && p !== '.');
  for (let i = 1; i <= parts.length; i++) {
    let link: boolean;
    try {
      link = lstatSync(path.join(root, ...parts.slice(0, i))).isSymbolicLink();
    } catch {
      return null;
    }
    if (link) return parts.slice(0, i).join('/');
  }
  return null;
}

/**
 * Whether a path inside a project's `.pixelriver` folder, or a folder between it and `.pixelriver`, is a symbolic link
 * or junction. Pruning and scratch writes never go through one: a cloned repository or a sandboxed agent could plant
 * `.pixelriver/prod-build -> ../..` or a file link to the user's config. `.pixelriver` itself may be a link (some
 * setups keep it on another drive). A path with no `.pixelriver` component is never a hit.
 */
export function linkBelowScratch(p: string) {
  const parts = path.resolve(p).split(path.sep);
  const at = parts.lastIndexOf('.pixelriver');
  if (at < 0) return false;
  for (let i = parts.length; i > at + 1; i--) {
    try {
      if (lstatSync(parts.slice(0, i).join(path.sep) || path.sep).isSymbolicLink()) return true;
    } catch {
      // missing: nothing to follow
    }
  }
  return false;
}

/** The folders of `.pixelriver/` that hold quick pictures (`pixelriver look`, `pixelriver playtest step`, the warm browser behind both). */
export const QUICK_DIRS: readonly string[] = Object.freeze(['look', 'step', 'warm']);
const QUICK_PATH_RE = new RegExp(String.raw`[^\s\`'"()<>,;]*\.pixelriver[\\/]+(?:${QUICK_DIRS.join('|')})[\\/][^\s\`'"()<>,;]*`, 'i');
/**
 * The first path of a text that names a quick picture, as written (slashes either way, absolute or not), or null. Such a
 * picture is no evidence: it proves nothing about a clean run, and its folder goes as newer ones are made.
 */
export const quickPictureIn = (text: string): string | null => QUICK_PATH_RE.exec(text)?.[0] ?? null;
/** What to cite instead of a quick picture. */
export const QUICK_PICTURE_FIX = 'a quick picture that is deleted as newer ones are made, so no evidence: take it with pixelriver playtest script or a scenario screenshot and cite that';
