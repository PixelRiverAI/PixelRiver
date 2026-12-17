// The stable launcher `$PIXELRIVER_HOME/bin/pixelriver.mjs`: a tiny shim that imports the CLI from an absolute
// path, so host configs (keyed MCP servers registered as `node ~/.pixelriver/bin/pixelriver.mjs run --with <cred> -- …`)
// survive plugin updates. Every pixelriver command calls ensureLauncher (best effort, silent): it rewrites the file only
// when it is missing, unreadable, written by an older PixelRiver (semver), or points at a CLI that no longer exists or cannot
// load. An installed plugin copy always takes it from a dev checkout or worktree; a dev checkout or worktree never
// takes it from an installed copy that loads, whatever its version, unless PIXELRIVER_DEV_LAUNCHER=1 (which pins it there).
// In the user's default home (~/.pixelriver) a copy under a temp folder, in a plugin cache under a CODEX_HOME,
// CLAUDE_CONFIG_DIR or COPILOT_HOME pointed elsewhere (a test or unattended install run without its own PIXELRIVER_HOME), or in
// a git checkout or worktree (unless PIXELRIVER_DEV_LAUNCHER=1) only repairs a missing or broken launcher, never counts
// as installed, and any other copy takes a launcher pointing at one back: such a copy would otherwise take the launcher
// from the user's real install.
// Writes are atomic (temp file + rename). `pixelriver.cmd` and `pixelriver` (sh) next to it let users run it by name; they are
// rewritten when missing or different, unless a newer PixelRiver wrote them.
// bareCli tells which CLI a bare `pixelriver` runs in a shell (a PATH lookup in Node), so a session can be told when that
// is another copy than its own plugin.
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { which } from '../which.mts';
import { writeFileAtomic } from './fsutil.mts';
import { homePaths } from './home.mts';

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** The first line's stable part (later versions keep it, so any version can tell which PixelRiver wrote the file). */
const HEADER_RE = /^\/\/ PixelRiver stable launcher \(written by pixelriver ([^\s)]+)\)/;
const TARGET_RE = /^const cli = (".*");$/m;
/** The line a launcher written with PIXELRIVER_DEV_LAUNCHER=1 carries: installed copies leave it alone while it loads. */
const PINNED_LINE = '// Pinned to a dev checkout (PIXELRIVER_DEV_LAUNCHER=1): installed copies leave it while it loads.';
// Both start with the version that wrote them (`@rem pixelriver <v>`, `# pixelriver <v>` after the shebang; later versions keep that
// line) so a version never writes its text over a newer one's. cmd.exe looks a bare `node` up in the current folder
// before PATH on default Windows: the variable stops that (setlocal keeps it out of the calling session). Arguments,
// the exit code and %~dp0 are as with a bare `@node` line.
const cmdText = (version: string) => `@rem pixelriver ${version}\r\n@setlocal\r\n@set NoDefaultCurrentDirectoryInExePath=1\r\n@node "%~dp0pixelriver.mjs" %*\r\n`;
// `$(dirname "$0")` is the folder of the name it was started by: a symlink to this file elsewhere breaks it (rare).
// sh looks `node` up on PATH only (the current folder only through an empty or "." PATH entry, the user's own choice).
// Under Git Bash or Cygwin (cygpath on PATH) node is handed a Windows path: with MSYS_NO_PATHCONV=1 Git Bash no longer
// rewrites `/c/…` arguments, and node would read one as a folder on the current drive.
const shText = (version: string) =>
  `#!/usr/bin/env sh\n# pixelriver ${version}\ndir=$(dirname "$0")\nif command -v cygpath >/dev/null 2>&1; then dir=$(cygpath -m "$dir") || exit 1; fi\nexec node "$dir/pixelriver.mjs" "$@"\n`;
/** The version line of a file cmdText or shText wrote (older launchers carry no version line). */
const SHIM_VERSION_RE = /^(?:#![^\r\n]*\n)?(?:@rem|#) pixelriver (\S+)\r?\n/;

/**
 * Compare two semantic versions (semver 2.0 precedence; build metadata ignored).
 * @returns null when either is not a semver version
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const x = SEMVER_RE.exec(String(a ?? ''));
  const y = SEMVER_RE.exec(String(b ?? ''));
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d) return d > 0 ? 1 : -1;
  }
  if (!x[4] || !y[4]) return x[4] === y[4] ? 0 : x[4] ? -1 : 1; // a prerelease sorts before its release
  const p = x[4].split('.');
  const q = y[4].split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1;
    if (q[i] === undefined) return 1;
    const pn = /^\d+$/.test(p[i]);
    const qn = /^\d+$/.test(q[i]);
    if (pn && qn) {
      const d = Number(p[i]) - Number(q[i]);
      if (d) return d > 0 ? 1 : -1;
    } else if (pn !== qn) {
      return pn ? -1 : 1; // numeric identifiers sort before alphanumeric ones
    } else if (p[i] !== q[i]) {
      return p[i] < q[i] ? -1 : 1;
    }
  }
  return 0;
}

/** A JS string literal for `s` (JSON, with the two line separators escaped so the literal stays on one line). */
const jsString = (s: unknown) => JSON.stringify(s).replace(/[\u2028\u2029]/g, (c: string) => `\\u${c.charCodeAt(0).toString(16)}`);

/**
 * The launcher's source. The first line is fixed (ensureLauncher reads the version from it). A CLI that cannot load
 * gets the repair advice, except when its error carries an `owner:` fix of its own (a Node too old for the CLI, from
 * oldNodeImportError in pixelriver.mjs), which no repair helps.
 * @param cliPath absolute path of the CLI entry (plugin/cli/pixelriver.mjs)
 * @param version the PixelRiver version writing it
 */
export function launcherSource(cliPath: string, version: string, { pinned = false } = {}) {
  return [
    `// PixelRiver stable launcher (written by pixelriver ${version}); points at the newest installed CLI.`,
    '// Host configs run `node <this file> …`; any pixelriver command rewrites this file when a newer PixelRiver is installed.',
    ...(pinned ? [PINNED_LINE] : []),
    "import { existsSync } from 'node:fs';",
    "import { pathToFileURL } from 'node:url';",
    '',
    `const cli = ${jsString(cliPath)};`,
    "const repair = 'run any pixelriver command from the installed plugin to repair it';",
    'if (!existsSync(cli)) {',
    '  process.stderr.write(`pixelriver launcher: the PixelRiver CLI it points at is gone (${cli}); ${repair}\\n`);',
    '  process.exitCode = 1;',
    '} else {',
    '  let cliModule;',
    '  try {',
    '    cliModule = await import(pathToFileURL(cli).href);',
    '  } catch (err) {',
    "    const why = String(err?.message ?? err).replace(/\\s+/g, ' ').trim();",
    "    const tail = /^pixelriver: .*; owner: /.test(why) ? '' : `; ${repair}`;",
    '    process.stderr.write(`pixelriver launcher: the PixelRiver CLI it points at cannot load (${cli}): ${why}${tail}\\n`);',
    '    process.exitCode = 1;',
    '  }',
    '  if (cliModule) process.exitCode = await cliModule.main(process.argv.slice(2));',
    '}',
    '',
  ].join('\n');
}

/**
 * The version and CLI path a launcher file records; null when it is missing or not a launcher this code wrote.
 */
export function readLauncher(file: string): { version: string; cliPath: string } | null {
  const parsed = parseLauncher(file);
  return parsed?.version && parsed.cliPath ? { version: parsed.version, cliPath: parsed.cliPath } : null;
}

/**
 * The newer installed CLI this copy should hand a command to, or null. A host loads a plugin once per session, so a
 * session keeps running the PixelRiver it started with after a newer one is installed (its fixes would only reach the
 * game after a restart, which only the user can ask for). The stable launcher already points at the newest
 * installed CLI; an installed or extracted copy whose launcher records a newer version that loads hands its commands to
 * it. A copy in a git checkout or worktree never does (development runs the code it is), nor does a run that has
 * already been handed off (`PIXELRIVER_HANDED_OFF`), `PIXELRIVER_NO_HANDOFF=1`, or a target that is this file, gone or broken.
 * @param home the PixelRiver home
 * @param cliPath absolute path of this CLI's entry (pixelriver.mjs)
 * @param version this CLI's version
 * @param [o] gitCheckout: tests
 */
export function handoffTarget(home: string, cliPath: string, version: string, { env = process.env, gitCheckout = inGitCheckout }: { env?: Record<string, string | undefined>; gitCheckout?: (cli: string) => boolean } = {}): { cliPath: string; version: string } | null {
  if (env?.PIXELRIVER_HANDED_OFF || env?.PIXELRIVER_NO_HANDOFF === '1') return null;
  if (gitCheckout(cliPath)) return null;
  const current = parseLauncher(homePaths(home).launcher);
  if (!current?.version || !current.cliPath || compareSemver(current.version, version) !== 1) return null;
  if (pathKey(current.cliPath) === pathKey(cliPath) || !existsSync(current.cliPath) || !cliLoads(current.cliPath)) return null;
  return { cliPath: current.cliPath, version: current.version };
}

/** `{ version, cliPath }` with whichever parts can be read (null when the file cannot be read at all). */
function parseLauncher(file: string) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const version = HEADER_RE.exec(text)?.[1] ?? null;
  const pinned = text.split('\n').slice(0, 4).some((l) => l.trim() === PINNED_LINE);
  let cliPath = null;
  try {
    const target = TARGET_RE.exec(text);
    const value = target ? JSON.parse(target[1]) : null;
    if (typeof value === 'string' && value) cliPath = value;
  } catch {
    cliPath = null;
  }
  return { version, cliPath, pinned };
}

/** A relative module specifier of a static `import … from`, `export … from` or `import '…'` that starts a line. */
const STATIC_IMPORT_RE = /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])(\.\.?\/[^'"\r\n]+)\1|^\s*import\s*(['"])(\.\.?\/[^'"\r\n]+)\3/gm;
/** A relative module specifier of an `await import('…')` with a literal: followed in the entry file only (see cliLoads). */
const AWAITED_IMPORT_RE = /\bawait\s+import\(\s*(['"])(\.\.?\/[^'"\r\n]+)\1\s*\)/g;
const MAX_GRAPH_FILES = 200;

/**
 * Whether the CLI at `cliPath` can load: every relative module in its static import graph exists (a leftover
 * worktree whose `cli/lib` is empty cannot). The entry itself loads the CLI with `await import('./main.mts')` once it
 * has checked the Node version, so in the entry file an awaited literal `import()` counts as a static import too; lazy
 * `import()` calls (a command loaded when it runs) are never followed. A line scan, not a parser: comments are not followed, but a line
 * inside a multi-line string that reads like an import would count, so keep such text out of the CLI's static graph.
 * A graph larger than MAX_GRAPH_FILES is taken as loadable.
 */
function cliLoads(cliPath: string) {
  const seen = new Set([cliPath]);
  const queue = [cliPath];
  while (queue.length && seen.size <= MAX_GRAPH_FILES) {
    const file = queue.pop()!; // the loop condition proves the queue is not empty
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return false;
    }
    const specs = [...text.matchAll(STATIC_IMPORT_RE)].map((m) => m[2] ?? m[4]);
    if (file === cliPath) specs.push(...[...text.matchAll(AWAITED_IMPORT_RE)].map((m) => m[2]));
    for (const spec of specs) {
      const dep = path.resolve(path.dirname(file), spec);
      if (seen.has(dep)) continue;
      if (!existsSync(dep)) return false;
      seen.add(dep);
      queue.push(dep);
    }
  }
  return true;
}

/**
 * A host plugin cache copy (`<host home>/plugins/cache/<marketplace>/<plugin>/<version>/cli/pixelriver.mjs`, Claude Code
 * and Codex) rather than a dev checkout or a worktree, by its shape alone.
 */
function isCacheCopy(cliPath: string) {
  const segs = cliPath.toLowerCase().split(/[\\/]+/);
  return segs.length >= 8 && segs.at(-2) === 'cli' && segs.at(-6) === 'cache' && segs.at(-7) === 'plugins';
}

/** The host config folders whose plugin caches hold the user's own installs (their default places). */
const DEFAULT_HOST_HOMES = Object.freeze(['.claude', '.codex', '.copilot', '.cursor']);

/**
 * A copy inside a git checkout or worktree: a `.git` folder (or a worktree's `.git` file) in its plugin folder or the
 * folder above it (a source checkout keeps plugin/ at its top; a released package has no .git), or a path under
 * `.claude/worktrees/`.
 * Only these two levels are looked at, so a home folder kept in git (dotfiles) does not make every copy in it one.
 * @param cliPath `<plugin>/cli/pixelriver.mjs`
 */
function inGitCheckout(cliPath: string) {
  if (/[\\/]\.claude[\\/]worktrees[\\/]/i.test(cliPath)) return true;
  const pluginRoot = path.resolve(cliPath, '..', '..');
  return [pluginRoot, path.dirname(pluginRoot)].some((d) => existsSync(path.join(d, '.git')));
}

/** `p` as a comparison key: resolved, with Windows and macOS case folded. */
const pathKey = (p: string) => {
  const r = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin' ? r.toLowerCase() : r;
};
/** Is `child` `parent` itself or inside it? */
const within = (child: string, parent: string) => {
  const c = pathKey(child);
  const p = pathKey(parent);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : `${p}${path.sep}`);
};

/**
 * Where a CLI copy stands for the launcher in `home`: 'installed' (a plugin cache install), 'dev' (any other copy: a
 * dev checkout, a worktree, an extracted package loaded with --plugin-dir), or, for the user's default home (~/.pixelriver,
 * the one every real session's launcher is in), 'foreign': a copy under a temp folder, a plugin cache under a host home
 * other than the user's default ones (a CODEX_HOME, CLAUDE_CONFIG_DIR or COPILOT_HOME pointed elsewhere, such as a test
 * or unattended install run without its own PIXELRIVER_HOME), or a copy in a git checkout or worktree (inGitCheckout)
 * unless `devOptIn` (PIXELRIVER_DEV_LAUNCHER=1). A foreign copy only repairs the default home's launcher (missing,
 * unreadable, or its target gone or broken); it never takes a working one, and any other copy takes a launcher pointing
 * at one back. Two extracted packages keep the newer-wins rule. A custom PIXELRIVER_HOME (tests, unattended runs) keeps
 * the shape rule alone.
 * @param home the PixelRiver home whose launcher is being written
 */
export function launcherStanding(cliPath: string, home: string, { userHome = os.homedir(), tempDirs = defaultTempDirs(), devOptIn = false }: { userHome?: string; tempDirs?: string[]; devOptIn?: boolean } = {}): 'installed' | 'dev' | 'foreign' {
  const cache = isCacheCopy(cliPath);
  if (pathKey(home) !== pathKey(path.join(userHome, '.pixelriver'))) return cache ? 'installed' : 'dev';
  if (tempDirs.some((d) => d && within(cliPath, d))) return 'foreign';
  if (!cache) return devOptIn || !inGitCheckout(cliPath) ? 'dev' : 'foreign';
  const hostHome = path.resolve(cliPath, '..', '..', '..', '..', '..', '..', '..'); // above plugins/cache/<m>/<p>/<v>/cli
  const hostKeys = new Set([pathKey(hostHome), pathKey(realPath(hostHome))]);
  return DEFAULT_HOST_HOMES.some((d) => hostKeys.has(pathKey(realPath(path.join(userHome, d))))) ? 'installed' : 'foreign';
}

/** `p` with links resolved (a symlinked ~/.claude, macOS /var -> /private/var), or resolved as given when it does not exist. */
function realPath(p: string) {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * The machine's temp folders (os.tmpdir() and the TEMP, TMP and TMPDIR variables), each as given and with links resolved:
 * the CLI's own path is a real path (macOS: /private/var/folders/… for a TMPDIR of /var/folders/…).
 */
function defaultTempDirs(env = process.env) {
  const dirs = [os.tmpdir(), env.TEMP, env.TMP, env.TMPDIR].filter((d) => typeof d === 'string' && d.trim() && path.isAbsolute(d.trim())).flatMap((d) => [path.resolve(d!.trim()), realPath(d!.trim())]); // the filter proves each d a string
  return [...new Set(dirs)];
}

/** The version a plugin copy's manifest records (.claude-plugin/plugin.json, then .codex-plugin/plugin.json), or null. */
export function pluginVersion(pluginRoot: string): string | null {
  for (const manifest of ['.claude-plugin', '.codex-plugin']) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path.join(pluginRoot, manifest, 'plugin.json'), 'utf8'));
      const version: unknown = typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'version') : null;
      if (typeof version === 'string' && SEMVER_RE.test(version)) return version;
    } catch {
      // no manifest there, or not JSON: the next one
    }
  }
  return null;
}

/** A PATH lookup as which.mts does it (tests pass their own). */
type Lookup = (name: string, o: { env?: Record<string, string | undefined>; platform?: string }) => string | null;

/**
 * The CLI a bare `pixelriver` runs in a shell whose PATH is `env`'s: the first `pixelriver` on it (which.mts: a lookup
 * in Node, no shell spawned), its links followed; in the launcher folder ($PIXELRIVER_HOME/bin) the CLI the launcher
 * points at, in a plugin's bin folder that plugin's cli/pixelriver.mjs; then the newer installed CLI that copy hands its
 * commands to (handoffTarget). `cliPath` is null for a file of another shape (a wrapper of the user's own). Null when
 * PATH holds no pixelriver. On Windows only the extensions a launcher there has (.exe, .cmd, .bat) are tried: with a
 * PATHEXT of 13 the session-start lookup took about 150 ms over 86 PATH folders, with these three about 20 ms.
 */
export function bareCli({ env = process.env, platform = process.platform, home, lookup = which }: { env?: Record<string, string | undefined>; platform?: string; home: string; lookup?: Lookup }): { file: string; cliPath: string | null } | null {
  const file = lookup('pixelriver', { env: platform === 'win32' ? { ...env, PATHEXT: '.EXE;.CMD;.BAT' } : env, platform });
  if (!file) return null;
  const dir = path.dirname(realPath(file));
  const { binDir, launcher } = homePaths(home);
  let cliPath: string | null = null;
  if (pathKey(dir) === pathKey(binDir) || pathKey(dir) === pathKey(realPath(binDir))) cliPath = readLauncher(launcher)?.cliPath ?? null;
  else if (existsSync(path.join(dir, '..', 'cli', 'pixelriver.mjs'))) cliPath = path.resolve(dir, '..', 'cli', 'pixelriver.mjs');
  if (!cliPath) return { file, cliPath: null };
  const version = pluginVersion(path.resolve(cliPath, '..', '..'));
  // the shell's own run is not a handed-off one, whatever this process is
  const target = version ? handoffTarget(home, cliPath, version, { env: { ...env, PIXELRIVER_HANDED_OFF: undefined } }) : null;
  return { file, cliPath: target?.cliPath ?? cliPath };
}

/**
 * What a bare `pixelriver` runs (bareCli) when it is not one of `own` (the CLI files that count as the session's own),
 * else null: also null when PATH holds no pixelriver. Compared with links resolved and, on Windows and macOS, case folded.
 */
export function otherBareCli(own: string[], o: Parameters<typeof bareCli>[0]): { file: string; cliPath: string | null } | null {
  const bare = bareCli(o);
  if (!bare) return null;
  const cli = bare.cliPath;
  if (cli && own.some((c) => pathKey(realPath(c)) === pathKey(realPath(cli)))) return null;
  return bare;
}

/** What kind of copy a CLI is: a host's plugin cache install, a git checkout or worktree, or another folder (a package). */
export function copyKind(cliPath: string): 'cache' | 'checkout' | 'other' {
  return isCacheCopy(cliPath) ? 'cache' : inGitCheckout(cliPath) ? 'checkout' : 'other';
}

/**
 * Another PixelRiver copy the machine runs besides the session's own: its plugin folder, its CLI, its manifest's version
 * (null when unreadable), whether the stable launcher runs it (and is pinned there by PIXELRIVER_DEV_LAUNCHER=1), and
 * the bare `pixelriver` that runs it (bareCli's file), if one does.
 */
export type OtherCopy = { root: string; cli: string; version: string | null; launcher: boolean; pinned: boolean; bare: string | null };

/**
 * The copies the stable launcher and a bare `pixelriver` run (bareCli) that are not one of `own` (the CLI files that
 * count as the session's own), each once: compared with links resolved and, on Windows and macOS, case folded. A
 * launcher whose copy is gone runs nothing and is left out.
 */
export function otherCopies(own: string[], o: Parameters<typeof bareCli>[0]): OtherCopy[] {
  const mine = new Set(own.map((c) => pathKey(realPath(c))));
  const found = new Map<string, OtherCopy>();
  const add = (cli: string, part: Partial<OtherCopy>) => {
    const key = pathKey(realPath(cli));
    if (mine.has(key)) return;
    const root = path.resolve(cli, '..', '..');
    const had = found.get(key) ?? { root, cli, version: pluginVersion(root), launcher: false, pinned: false, bare: null };
    found.set(key, { ...had, ...part });
  };
  const run = parseLauncher(homePaths(o.home).launcher);
  if (run?.cliPath && existsSync(run.cliPath)) add(run.cliPath, { launcher: true, pinned: run.pinned });
  const bare = bareCli(o);
  if (bare?.cliPath) add(bare.cliPath, { bare: bare.file });
  return [...found.values()];
}

/**
 * Why the launcher must be (re)written to point at `cliPath`, or null when it is current. Only the first line's
 * version is relied on across versions: a newer launcher whose body this version cannot read is left alone. A target
 * that is gone or cannot load is always replaced. Otherwise an installed plugin copy wins over a dev checkout or
 * worktree whatever the versions (unless a developer pinned it with PIXELRIVER_DEV_LAUNCHER=1), a dev checkout or worktree
 * never takes it from an installed copy (unless PIXELRIVER_DEV_LAUNCHER=1), and between two of a kind the newer version wins
 * while a tie keeps the file (so two installs never flip it back and forth). A foreign copy (launcherStanding: a temp,
 * scoped-host-home or git-checkout copy writing the user's default home) stops after the repairs: it never takes a
 * working launcher (it only refreshes one already pointing at itself to its newer version), and any other copy takes
 * back an unpinned launcher pointing at one ('prefer-installed' for an installed copy, else 'replace-foreign').
 */
function staleReason(file: string, cliPath: string, version: string, devOptIn: boolean, standing: (cli: string) => 'installed' | 'dev' | 'foreign') {
  if (!existsSync(file)) return 'missing';
  const current = parseLauncher(file);
  const cmp = current?.version ? compareSemver(version, current.version) : null;
  if (cmp === null) return 'unreadable'; // cmp is null when current is
  if (!current!.cliPath) return cmp >= 0 ? (cmp > 0 ? 'older' : 'unreadable') : null;
  if (!existsSync(current!.cliPath)) return 'target-missing';
  if (!cliLoads(current!.cliPath)) return 'target-broken';
  const mine = standing(cliPath);
  // a temp, scoped or git-checkout copy never takes a working launcher; one already pointing at it may get the newer text
  if (mine === 'foreign') return cmp > 0 && pathKey(current!.cliPath) === pathKey(cliPath) ? 'older' : null;
  const here = mine === 'installed';
  const theirs = standing(current!.cliPath);
  const there = theirs === 'installed';
  if (!here && devOptIn) return current!.cliPath === cliPath && current!.pinned ? null : 'dev-opt-in';
  if (current!.pinned) return null;
  if (theirs === 'foreign') return here ? 'prefer-installed' : 'replace-foreign';
  if (!here && there) return null; // a dev checkout or worktree never takes it from an installed copy
  if (here && !there) return 'prefer-installed';
  return cmp > 0 ? 'older' : null;
}

/**
 * Write a launcher shim (`text`, written by `version`) when it is missing or differs, unless a newer PixelRiver wrote the one
 * there (its first line says so): two installed versions never flip it back and forth from the newer side. An older
 * copy that checks no version (older launchers carry no version line) still writes its own text back while it is
 * installed. `repairOnly` (a foreign copy writing the default home: a git checkout, worktree or temp copy) writes it
 * only when it is missing or unreadable: a newer worktree CLI run without PIXELRIVER_HOME would otherwise stamp its
 * version on the real shims, and the installed older copy would never write them back.
 */
function ensureShim(file: string, text: string, version: string, mode: number, { repairOnly = false } = {}) {
  let current: string | null = null;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    // missing or unreadable: write it
  }
  if (current === text || (repairOnly && current !== null)) return;
  const theirs = current === null ? null : SHIM_VERSION_RE.exec(current)?.[1];
  if (theirs && compareSemver(version, theirs) === -1) return;
  writeFileAtomic(file, text, { mode });
}

/**
 * Make `$PIXELRIVER_HOME/bin/pixelriver.mjs` point at the newest installed CLI. It is rewritten only when it is missing,
 * unreadable, or points at a CLI that is gone or cannot load; or when an installed plugin copy finds it pointing at a
 * dev checkout or worktree; or, between two installed copies (or two dev checkouts), when it was written by an older
 * version (semver). A dev checkout or worktree never takes it from an installed copy that loads, whatever the
 * versions, unless `PIXELRIVER_DEV_LAUNCHER=1` is set, which pins it there (installed copies then leave it while it loads).
 * In the default home a foreign copy (launcherStanding: temp, scoped host home, git checkout) only repairs a missing or
 * broken launcher, and any other copy takes one pointing at a foreign copy back. `pixelriver.cmd` and `pixelriver` (sh) are kept
 * next to it (rewritten when missing or different, unless a newer PixelRiver wrote them; a foreign copy writes them only when
 * missing or unreadable). Throws on a file system error;
 * callers on the command path wrap it (it must never fail a command).
 * @param home the PixelRiver home
 * @param cliPath absolute path of this CLI's entry (pixelriver.mjs)
 * @param version this CLI's version
 * @param [opts] env: where
 *   PIXELRIVER_DEV_LAUNCHER and the temp-folder variables are read (default process.env); userHome (default os.homedir())
 *   and tempDirs (default the machine's temp folders): what launcherStanding compares against (tests)
 */
export function ensureLauncher(home: string, cliPath: string, version: string, { env = process.env, userHome = os.homedir(), tempDirs = defaultTempDirs(env) }: { env?: Record<string, string | undefined>; userHome?: string; tempDirs?: string[] } = {}): { path: string; written: boolean; reason: string } {
  const { binDir, launcher } = homePaths(home);
  if (typeof cliPath !== 'string' || !path.isAbsolute(cliPath)) throw new TypeError('ensureLauncher needs the absolute path of the CLI');
  if (!SEMVER_RE.test(String(version ?? '')) || /[\r\n]/.test(version)) return { path: launcher, written: false, reason: 'invalid-version' };
  const devOptIn = env?.PIXELRIVER_DEV_LAUNCHER === '1';
  const standing = (cli: string) => launcherStanding(cli, home, { userHome, tempDirs, devOptIn });
  const reason = staleReason(launcher, cliPath, version, devOptIn, standing);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(binDir, { recursive: true });
  if (reason) writeFileAtomic(launcher, launcherSource(cliPath, version, { pinned: devOptIn && standing(cliPath) === 'dev' }), { mode: 0o644 });
  // a foreign copy only repairs the shims too (missing or unreadable): it never stamps its version on working ones
  const repairOnly = standing(cliPath) === 'foreign';
  ensureShim(path.join(binDir, 'pixelriver.cmd'), cmdText(version), version, 0o644, { repairOnly });
  ensureShim(path.join(binDir, 'pixelriver'), shText(version), version, 0o755, { repairOnly });
  return { path: launcher, written: reason !== null, reason: reason ?? 'current' };
}
