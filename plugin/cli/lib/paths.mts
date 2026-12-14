// Plugin-relative locations and the CLI version (from the plugin manifest), and leaf helpers the path and shell-command
// guards share: case folding (foldCase) and the heredoc pattern (stripHeredocs).
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argWord } from './output.mts';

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
 * The `next:` line for a direct command (`pixelriver image`, `pixelriver http --out`, `sprite clean|frames|scale`,
 * `model optimize`, `fl render`) that wrote into the game outside a
 * recipe run: the first of `files` inside `root` and not under `.pixelriver/` or `pixelriver/`. Such a file has only a
 * one-step receipt; an asset the game ships is made by a recipe run, or gets one drafted from it. Null when no file is
 * in the game.
 */
export function outsideRunNext(root: string, files: readonly string[]): string | null {
  const rel = files.map((f) => path.relative(root, path.resolve(root, f))).find((r) => isInsideRel(r) && !['.pixelriver', 'pixelriver'].includes(r.split(/[\\/]/)[0].toLowerCase()));
  if (rel === undefined) return null;
  const shown = toPosix(rel);
  return `next: ${shown} is in the game outside a recipe run, recorded as a one-step receipt: an asset the game ships is made by a recipe run (pixelriver recipe list; none fits: pixelriver recipe run custom), or draft one from it with pixelriver recipe capture ${argWord(shown)}`;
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
