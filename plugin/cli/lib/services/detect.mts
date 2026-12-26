// `pixelriver services status`: one row per capability the agent can reach, with its state right now. All product
// knowledge (binaries, install folders, registry names, ports, probes, MCP match strings) comes from cards;
// this module only knows mechanisms:
//   - credentials: metadata and env-var presence (never values: no key store reads);
//   - MCP servers already registered in Claude Code, Codex, Copilot CLI, Cursor or VS Code (hostconfig.mts), matched
//     by `mcp.match`; with a known session host, only that host's registration makes a row ready;
//   - CLIs and apps: PATH, card `detect.paths` (one `*` segment), the Windows App Paths registry key, and
//     with --deep a version command and a login command;
//   - local servers: a loopback GET probe identified by response shape;
//   - host-native tools: an env var the host sets.
// Trust: commands (registry queries, version and login commands) run only for seed or approved cards, only on
// absolute paths found by detection, from the program's own directory and with a reduced env (no keys). PATH
// directories inside the project (or its git work tree) are skipped, so a planted program is never found or run.
// Unreviewed cards get a PATH lookup and credential-metadata reads only (no probe, no MCP matching, no path
// globbing) and every row of theirs reads `unreviewed`. Globbing is bounded (entries per listing, candidates
// per pattern, patterns per card), the session hook included; the hook runs no probe, registry query or command.
// Everything runs in parallel, each probe and
// command under its own timeout, so a hanging probe never stalls the status.
import { accessSync, constants, existsSync, opendirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { errorMessage, field, isRecord } from '../guards.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from '../project.mts';
import { commandFor, windowsSystemRoot } from '../proc.mts';
import { checkAppPath, readAppPathsFile } from './apppaths.mts';
import { COST_TIERS, SURFACES, isLoopbackUrl, isSignInRoute } from './cards.mts';
import type { CardCapability, LoadedCard } from './cards.mts';
import { readCredentials } from './credentials.mts';
import { pixelriverHome } from './home.mts';
import { claudeConfigPath, codexConfigPath, readClaudeMcp, readCodexMcp, readOtherHostMcp } from './hostconfig.mts';
import type { ReadError } from './hostconfig.mts';
import { ID_RE, PLATFORM_KEYS, envGet, globRegex, isAbsoluteFor, isUncLike, keyAddCommand } from './pathutil.mts';
import { licenseFor } from './http.mts';
import { defaultRun } from './keystore.mts';
import { visibleText } from './pages.mts';
import { extractPath } from './card-requests.mts';
import { readStale, refreshAdvice, staleMarkFor } from './stale.mts';

/** Per-probe and per-registry-query budget. */
export const DEFAULT_TIMEOUT_MS = 1500;
/** Budget of each --deep version or login command. */
export const DEEP_TIMEOUT_MS = 10_000;

/**
 * Row states, best first (rows sort in this order). The values are what each state means.
 * `needs-login` and `not-running` refine the basic states for hosted MCP servers and local servers.
 */
export const STATES = Object.freeze({
  ready: 'usable now: key valid, logged in, installed, running or connected',
  free: 'usable now: nothing to set up',
  unverified: 'probably usable: a key is present but unchecked, or a login or local server was not checked',
  'needs-key': 'no usable key: run `pixelriver keys add <name>` (the user pastes the key on the page it opens; under Codex call `keys_add`: on Windows, for an approved card, it opens the page itself, else relay the command it gives)',
  'needs-login': 'a hosted MCP server not connected in any of your hosts (`pixelriver services connect <id>` for Claude Code or Codex; by hand elsewhere)',
  'not-running': 'a local server that is not answering',
  'logged-out': 'the CLI is installed but not logged in',
  'invalid-key': 'the provider rejected the stored key',
  'not-installed': 'not found on this machine (or not registered with the host)',
  unreviewed: 'a user or project card the user has not approved (run `pixelriver services approve <id>`: the user approves it on the page; under Codex, relay the command `services_status` gives)',
  stale: 'the card no longer matches the provider (`pixelriver services check` found it): refresh it from the vendor\'s docs, then `pixelriver services add`',
});
const STATE_ORDER = Object.keys(STATES);
/** States the agent may use without asking the user for anything. */
export const USABLE_STATES: readonly unknown[] = Object.freeze(['ready', 'free', 'unverified']);
const USABLE = new Set(USABLE_STATES);

const PROBE_MAX_BODY = 64 * 1024;
const PROBE_MAX_REDIRECTS = 3;
const VERSION_SCAN_CHARS = 4096;
/**
 * Globbing is synchronous, so it is bounded: entries read per directory listing, candidates stat'ed per pattern, patterns per card.
 * Known limitations: MAX_PATTERNS counts per field (install paths, App Paths), not per card; a broad `*` segment may
 * miss a folder past the 32-candidate cap. A missed app reads not-installed (status may miss it; nothing unsafe).
 */
export const MAX_DIR_ENTRIES = 2000;
export const MAX_GLOB_MATCHES = 32;
export const MAX_PATTERNS = 8;
/**
 * The only env vars a detection command (registry query, version, login check) sees: enough to run and find its
 * own config, never API keys or PIXELRIVER_/OPENAI_/… variables.
 */
const COMMAND_ENV = Object.freeze({
  // Windows launchers and login checks (Unity Hub, Blender, vendor CLIs) look up install roots, the shell, the CPU and the user
  win32: ['PATH', 'PATHEXT', 'SystemRoot', 'windir', 'SystemDrive', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'ProgramFiles', 'ProgramData', 'ComSpec', 'PROCESSOR_ARCHITECTURE', 'USERNAME'],
  posix: ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME'],
  // keyring-backed login checks (secret-service over D-Bus) need the session bus and the runtime directory
  linux: ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR'],
});
/** `mcp.match` strings shorter than this would match nearly anything. */
const MIN_MATCH_LEN = 3;
/** Env vars a card path may use: install roots only (never arbitrary variables, which may hold secrets). */
const PATH_VARS = new Set(['programfiles', 'programfiles(x86)', 'programw6432', 'programdata', 'localappdata', 'appdata', 'userprofile', 'systemroot']);
const APP_PATHS_KEYS = Object.freeze([
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths',
]);
const EXE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,120}\.exe$/i;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const METHOD_RE = /^[A-Z]{3,10}$/;
const REQUEST_PATH_RE = /^\/[\x21-\x7e]{0,120}$/;
const SURFACE_SET: ReadonlySet<unknown> = new Set(SURFACES);

/** The options of servicesStatus; the injectable ones are test seams. */
type StatusOptions = {
  cards?: unknown; env?: Env; home?: string; projectRoot?: string | null; platform?: string; userHome?: string;
  exists?: (p: string) => boolean; isDir?: (p: string) => boolean; listDir?: (dir: string, limit?: number) => string[]; exclude?: string[];
  which?: (name: string) => string | null; probeHttp?: (probe: unknown, o: { timeoutMs: number }) => Promise<unknown>;
  probeTcp?: (port: number, o: { timeoutMs: number }) => Promise<boolean>;
  run?: (o: RunOpts) => Promise<unknown>; runVersion?: (o: RunOpts) => Promise<unknown>;
  deep?: boolean; need?: unknown; timeoutMs?: number; deepTimeoutMs?: number; hook?: boolean; host?: unknown;
  appPathOpts?: Parameters<typeof checkAppPath>[2]; appPaths?: ReturnType<typeof readAppPathsFile>['records'];
  readClaude?: () => unknown; readCodex?: () => unknown; readOther?: () => unknown;
};

type Env = Record<string, string | undefined>;
/** What a detection command is run with (cwd and env: the reduced ones from commandCwd and commandEnv). */
type RunOpts = { cmd: string; args: string[]; timeoutMs: number; cwd: string; env: Record<string, string> };
/** What resolving a path pattern needs; `globbing` is 'all', 'literal' or 'none'. */
type GlobCtx = { env: Env; platform: string; userHome: string; exists: (p: string) => boolean; listDir: (dir: string, limit?: number) => string[]; globbing: string };

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const toList = (v: unknown) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).filter(isNonEmpty);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Card or config text made safe for a terminal and an agent's context: one line, invisible characters escaped. */
const vis = (value: unknown, max = 200) => clip(visibleText(String(value ?? '').replace(/[\r\n\t ]+/g, ' ').trim()), max);
const baseName = (p: unknown) => String(p).split(/[\\/]/).pop() || String(p);

const isSet = (env: Env, name: string) => {
  const v = envGet(env, name);
  return typeof v === 'string' && v.trim() !== '';
};

/** Drive-absolute on win32 (never UNC or relative), `/…` elsewhere (pathutil.mts; other modules import it from here). */
export { isAbsoluteFor };

function defaultExists(p: string) {
  try {
    return existsSync(p);
  } catch {
    return false;
  }
}
/** Directory entry names, at most `limit` of them (read incrementally, so a huge directory costs no more). */
function defaultListDir(dir: string, limit = Infinity) {
  if (!Number.isFinite(limit)) {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  }
  let handle = null;
  const names = [];
  try {
    handle = opendirSync(dir);
    for (let entry = handle.readSync(); entry && names.length < limit; entry = handle.readSync()) names.push(entry.name);
  } catch {
    // unreadable: whatever was read
  } finally {
    try {
      handle?.closeSync();
    } catch {
      // ignore
    }
  }
  return names;
}

/**
 * The environment of a detection command: only the variables in COMMAND_ENV (case-insensitive on Windows),
 * so a version or login check never sees an API key, a PIXELRIVER_* variable or anything else the agent's shell holds.
 */
export function commandEnv(env: Record<string, string | undefined>, platform: string): Record<string, string> {
  const out: Record<string, string> = {};
  const win = platform === 'win32';
  for (const name of COMMAND_ENV[win ? 'win32' : platform === 'linux' ? 'linux' : 'posix']) {
    const key = win ? Object.keys(env ?? {}).find((k) => k.toUpperCase() === name.toUpperCase()) : name;
    if (key !== undefined && typeof env[key] === 'string' && !(win && Object.keys(out).some((k) => k.toUpperCase() === name.toUpperCase()))) out[key] = env[key];
  }
  return out;
}

/** A detection command's working directory: the program's own directory, else the temp directory (never the project). */
function commandCwd(file: unknown) {
  const dir = path.dirname(String(file));
  try {
    if (path.isAbsolute(dir) && !isUncLike(dir) && statSync(dir).isDirectory()) return dir;
  } catch {
    // fall through
  }
  return os.tmpdir();
}
function defaultIsDir(p: string) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function defaultIsFile(p: string) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}
/** May this user execute the file? (Asked off Windows only, where the execute bit decides what a shell would run.) */
function defaultCanExecute(p: string) {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve to `task()`'s value, or to `fallback` when it throws, rejects or takes longer than `ms`. The timer is
 * cleared as soon as the task settles.
 */
function withTimeout(task: () => unknown, ms: number, fallback: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (v: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => settle(fallback), Math.max(1, ms));
    let p;
    try {
      p = Promise.resolve(task());
    } catch {
      p = Promise.resolve(fallback);
    }
    p.then(settle, () => settle(fallback));
  });
}

/** Memoize a zero-argument (async) function. */
function once<T>(fn: () => T): () => T {
  let p: T | undefined;
  return () => (p ??= fn());
}

/** `p` and, on this machine, its real path (symlinks, junctions and 8.3 names resolved), for containment checks. */
function pathForms(p: string, platform: string) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const forms = [P.resolve(p)];
  if (platform === process.platform) {
    try {
      forms.push(realpathSync.native(p));
    } catch {
      // missing or unreadable: the plain form only
    }
  }
  return forms;
}

/**
 * A test for "is this directory one of `roots` or inside one" (case-insensitively on Windows, also through real
 * paths). The roots' forms are computed once, so testing every PATH entry costs one realpath per entry.
 */
export function insideAnyOf(roots: string[], platform: string = process.platform): (dir: string) => boolean {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const rootForms = toList(roots).flatMap((r) => pathForms(r, platform));
  if (rootForms.length === 0) return () => false;
  return (dir) => {
    if (!isNonEmpty(dir)) return false;
    const dirForms = pathForms(dir, platform);
    return rootForms.some((r) =>
      dirForms.some((d) => {
        const rel = P.relative(r, d);
        return rel === '' || (!P.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${P.sep}`));
      }),
    );
  };
}

/**
 * The other work tree a `.git` FILE ties this one to: for a linked worktree (`gitdir: <main>/.git/worktrees/<n>`,
 * whose `commondir` names the common git directory) the main repository's work tree; for a submodule
 * (`gitdir: <super>/.git/modules/<n>`) the superproject's. Null for a `.git` directory or anything unreadable.
 * The file's content is trusted; a planted one can only ADD a folder to skip on PATH (fails safe).
 */
function linkedWorkTree(gitFile: string): string | null {
  let text;
  try {
    text = readFileSync(gitFile, 'utf8');
  } catch {
    return null; // a .git directory (EISDIR), or unreadable
  }
  const m = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(text);
  if (!m) return null;
  let gitDir = path.resolve(path.dirname(gitFile), m[1]);
  try {
    const common = readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
    if (common) gitDir = path.resolve(gitDir, common);
  } catch {
    // a submodule's git directory has no commondir
  }
  for (let dir = gitDir; ; dir = path.dirname(dir)) {
    if (path.basename(dir).toLowerCase() === '.git') return path.dirname(dir);
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * The directories whose programs are never taken from PATH to be run (`pixelriver run`, detection commands): what a
 * cloned repo controls, so a planted `node_modules/.bin/<name>` or `bin/<name>` cannot stand in for a real CLI.
 * That is the PixelRiver project root (or `start` when there is none), every enclosing git work tree, and, for a
 * linked worktree or a submodule (a `.git` file), the main repository's or superproject's work tree. A directory
 * that is the user's home, an ancestor of it or a filesystem root is never listed: that would hide every
 * user-wide install (npm globals, ~/.local/bin, …).
 * @param start the working directory
 */
export function untrustedRoots(start: string, { userHome = os.homedir(), exists = defaultExists }: { userHome?: string; exists?: (p: string) => boolean } = {}): string[] {
  const begin = path.resolve(start);
  const roots = [findProjectRoot(begin)];
  for (let dir = begin; ; dir = path.dirname(dir)) {
    const git = path.join(dir, '.git');
    if (exists(git)) {
      roots.push(dir);
      const linked = linkedWorkTree(git);
      if (linked) roots.push(linked);
    }
    if (path.dirname(dir) === dir) break;
  }
  const inHome = isNonEmpty(userHome) ? path.resolve(userHome) : null;
  const seen = new Set();
  return roots.filter((d) => {
    const key = process.platform === 'win32' ? d.toLowerCase() : d;
    if (seen.has(key) || path.dirname(d) === d || (inHome && insideAnyOf([d])(inHome))) return false;
    seen.add(key);
    return true;
  });
}

/**
 * A `which(name)` over PATH that lists each PATH directory once (so hundreds of lookups stay fast). Like
 * which.mts it tries PATHEXT on Windows, but it skips relative and UNC PATH entries, so every hit is an
 * absolute local path, and it never accepts a name with a path separator or a wildcard. A hit is a regular file and,
 * off Windows, one this user may execute (as which.mts): a file of that name without the execute bit earlier on PATH
 * is passed over, as a shell passes it over, instead of being returned and failing with EACCES when started. `exclude`
 * lists directories (see untrustedRoots) whose PATH entries, and those inside them, are skipped.
 */
export function pathLookup({ env = process.env, platform = process.platform, listDir = defaultListDir, isFile = defaultIsFile, canExecute = defaultCanExecute, exclude = [] }: { env?: Record<string, string | undefined>; platform?: string; listDir?: (dir: string) => string[]; isFile?: (p: string) => boolean; canExecute?: (p: string) => boolean; exclude?: string[] } = {}): (name: string) => string | null {
  const win = platform === 'win32';
  const excluded = insideAnyOf(exclude, platform);
  const dirs = String(envGet(env, 'PATH') ?? '')
    .split(win ? ';' : ':')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter((d) => isAbsoluteFor(platform, d) && !excluded(d));
  const exts = win ? String(envGet(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const listings = new Map();
  const listing = (dir: string) => {
    if (!listings.has(dir)) {
      const names = new Map();
      for (const n of listDir(dir)) {
        if (typeof n !== 'string') continue;
        const k = win ? n.toLowerCase() : n;
        if (!names.has(k)) names.set(k, n);
      }
      listings.set(dir, names);
    }
    return listings.get(dir);
  };
  return (name) => {
    if (!isNonEmpty(name) || /[\\/*?]/.test(name) || (win && name.includes(':'))) return null;
    const candidates = win && !path.extname(name) ? exts.map((e) => name + e) : [name];
    for (const dir of dirs) {
      const names = listing(dir);
      for (const c of candidates) {
        const actual = names.get(win ? c.toLowerCase() : c);
        if (actual === undefined) continue;
        const p = path.join(dir, actual);
        if (isFile(p) && (win || canExecute(p))) return p;
      }
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------- path patterns

/** Expand allowed `%VAR%`s (absolute values only); null when any variable is not allowed or unusable. */
function expandVars(p: string, env: Env, platform: string): string | null {
  let ok = true;
  const out = p.replace(/%([^%\\/]+)%/g, (m, name) => {
    const raw = PATH_VARS.has(name.toLowerCase()) ? envGet(env, name) : undefined;
    let v = typeof raw === 'string' ? raw.trim() : '';
    if (v.length > 3) v = v.replace(/[\\/]+$/, '');
    if (!isAbsoluteFor(platform, v)) {
      ok = false;
      return m;
    }
    return v;
  });
  return ok ? out : null;
}

/**
 * A card path pattern to `{ root, segs }`: `~` and allowed `%VAR%`s expanded, at most one segment holding `*`
 * (no `**`), absolute and local (never UNC). Null for anything else.
 */
function parsePattern(pattern: unknown, { env, platform, userHome }: { env: Env; platform: string; userHome: string }) {
  if (!isNonEmpty(pattern)) return null;
  let s: string | null = pattern.trim();
  if (s === '~' || /^~[\\/]/.test(s)) {
    if (!isAbsoluteFor(platform, userHome)) return null;
    s = userHome + s.slice(1);
  }
  s = expandVars(s, env, platform);
  if (s === null || !isAbsoluteFor(platform, s) || s.includes('**')) return null;
  const parts = s.split(/[\\/]+/);
  let root;
  if (platform === 'win32') {
    root = `${parts.shift()}${path.sep}`;
  } else {
    parts.shift();
    root = path.sep;
  }
  const segs = parts.filter((x) => x !== '');
  if (segs.filter((x) => x.includes('*')).length > 1) return null;
  return { root, segs };
}

const versionNumbers = (name: unknown) => (String(name).match(/\d+/g) ?? []).map(Number);
function compareVersionNames(a: string, b: string) {
  const x = versionNumbers(a);
  const y = versionNumbers(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
const versionHint = (name: unknown) => /\d+(?:\.\d+)*/.exec(String(name))?.[0];
/**
 * The version a PATH copy's folder name states ("Blender 4.2", "blender-4.2.1-linux-x64"): at least major.minor,
 * standing apart from letters, digits, `~` and dots, so neither Unreal's "Win64" nor an 8.3 short name ("BLENDE~1.1")
 * reads as one.
 */
const folderVersion = (name: string) => /(?<![\p{L}\p{N}~.])\d+(?:\.\d+)+(?![\p{L}\p{N}.])/u.exec(name)?.[0];

/** `p` as a "same file" key: links and 8.3 short names resolved (on this machine's own platform), case folded on Windows and macOS. */
function fileKey(p: string, platform: string) {
  let r = (platform === 'win32' ? path.win32 : path.posix).resolve(p);
  if (platform === process.platform) {
    try {
      r = realpathSync.native(p);
    } catch {
      // gone or unreadable: compared as written
    }
  }
  return platform === 'win32' || platform === 'darwin' ? r.toLowerCase() : r;
}

/**
 * The existing files a pattern names, best first. A `*` segment is matched by listing its parent directory
 * (`ctx.globbing === 'all'` only; `'literal'` checks patterns without `*`, `'none'` nothing). Bounded: at most
 * MAX_DIR_ENTRIES names are read and, highest version first (numerically), at most MAX_GLOB_MATCHES candidates
 * are checked. A version hint comes from the matched name (`Blender 5.1` → `5.1`).
 */
function resolvePattern(pattern: unknown, ctx: GlobCtx): Array<{ path: string; version?: string }> {
  if (ctx.globbing === 'none') return [];
  const parsed = parsePattern(pattern, ctx);
  if (!parsed) return [];
  const { root, segs } = parsed;
  const wild = segs.findIndex((x) => x.includes('*'));
  if (wild < 0) {
    const p = path.join(root, ...segs);
    return ctx.exists(p) ? [{ path: p }] : [];
  }
  if (ctx.globbing !== 'all') return [];
  const parent = path.join(root, ...segs.slice(0, wild));
  const re = globRegex(segs[wild], ctx.platform);
  const listed = ctx.listDir(parent, MAX_DIR_ENTRIES);
  const names = (Array.isArray(listed) ? listed.slice(0, MAX_DIR_ENTRIES) : []).filter((n) => typeof n === 'string' && re.test(n));
  names.sort((a, b) => compareVersionNames(b, a));
  const found = [];
  for (const name of names.slice(0, MAX_GLOB_MATCHES)) {
    const p = path.join(parent, name, ...segs.slice(wild + 1));
    if (!ctx.exists(p)) continue;
    const v = versionHint(name);
    found.push(v ? { path: p, version: v } : { path: p });
  }
  return found;
}

/** At most MAX_PATTERNS patterns; the rest are ignored with a warning. */
function capPatterns(list: string[], what: string, warnings: string[] | undefined) {
  if (list.length <= MAX_PATTERNS) return list;
  warnings?.push(`${what} lists ${list.length} patterns; only the first ${MAX_PATTERNS} are used`);
  return list.slice(0, MAX_PATTERNS);
}

// ------------------------------------------------------------------------------------------ detectApp

const binsOf = (detect: Record<string, unknown>) => toList(detect.bins);
function pathsOf(detect: Record<string, unknown>, platform: string) {
  if (!isRecord(detect.paths)) return [];
  return (PLATFORM_KEYS[platform] ?? [platform]).flatMap((k) => toList((detect.paths as Record<string, unknown>)[k])); // the isRecord test above
}

/** The default value of a `reg query … /ve` answer: an absolute local path, or null. */
function registryDefault(res: unknown, env: Env) {
  if (!isRecord(res) || res.code !== 0 || typeof res.stdout !== 'string') return null;
  for (const line of res.stdout.split(/\r?\n/)) {
    const m = /\s(REG_SZ|REG_EXPAND_SZ)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    let value: string | null = m[2];
    const quoted = /^"([^"]*)"/.exec(value);
    if (quoted) value = quoted[1];
    if (m[1] === 'REG_EXPAND_SZ') value = expandVars(value, env, 'win32');
    return value && isAbsoluteFor('win32', value) ? value : null;
  }
  return null;
}

/** App Paths lookups (HKLM, then HKCU) through `<SystemRoot>\System32\reg.exe`: read-only, all in parallel. */
async function fromRegistry(detect: Record<string, unknown>, { env, run, exists, timeoutMs, warnings }: { env: Env; run: (o: RunOpts) => Promise<unknown>; exists: (p: string) => boolean; timeoutMs: number; warnings: string[] | undefined }) {
  const all = toList(isRecord(detect.registry) ? detect.registry.appPaths : undefined).filter((n) => EXE_RE.test(n));
  const names = capPatterns(all, 'detect.registry.appPaths', warnings);
  if (names.length === 0) return null;
  const regExe = path.win32.join(windowsSystemRoot(env), 'System32', 'reg.exe');
  const queries = names.flatMap((exe) => APP_PATHS_KEYS.map((key) => ['query', `${key}\\${exe}`, '/ve']));
  const cwd = commandCwd(regExe);
  const childEnv = commandEnv(env, 'win32');
  const answers = await Promise.all(queries.map((args) => withTimeout(() => run({ cmd: regExe, args, timeoutMs, cwd, env: childEnv }), timeoutMs + 50, null)));
  for (const res of answers) {
    const value = registryDefault(res, env);
    if (value && exists(value)) return value;
  }
  return null;
}

/**
 * `{ cmd, args }` to run an absolute executable without a shell (proc.mts commandFor: a script and an npm shim run
 * under this Node); null when it may not run (a relative path, or a batch file that is not an npm shim).
 */
function runnable(file: string, platform: string) {
  if (!isAbsoluteFor(platform, file)) return null;
  try {
    return commandFor(file);
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'batch-refused') return null;
    throw err;
  }
}

/** --deep: run `versionArgs` on the found file and apply `versionRegex` to its output. */
async function versionOf(detect: Record<string, unknown>, file: string, { platform, env, runVersion, timeoutMs }: { platform: string; env: Env; runVersion: (o: RunOpts) => Promise<unknown>; timeoutMs: number }) {
  const args = Array.isArray(detect.versionArgs) ? detect.versionArgs : null;
  const source = isNonEmpty(detect.versionRegex) ? detect.versionRegex : null;
  if (!args || !args.every((a) => typeof a === 'string') || !source) return undefined;
  let re;
  try {
    re = new RegExp(source, 'm');
  } catch {
    return undefined;
  }
  const cmd = runnable(file, platform);
  if (!cmd) return undefined;
  const res = await withTimeout(() => runVersion({ cmd: cmd.cmd, args: [...cmd.args, ...args], timeoutMs, cwd: commandCwd(file), env: commandEnv(env, platform) }), timeoutMs + 50, null);
  if (!isRecord(res)) return undefined;
  const m = re.exec(`${res.stdout ?? ''}\n${res.stderr ?? ''}`.slice(0, VERSION_SCAN_CHARS));
  if (!m) return undefined;
  const groups = m.slice(1).filter(isNonEmpty);
  const v = vis(groups.length ? groups.join('.') : m[0], 64);
  return v || undefined;
}

/**
 * Find a card's app or CLI. Order: the path the user recorded with `pixelriver services app-path` (`userPath`, checked
 * again with checkAppPath: a local, non-link file named like the card's program and outside `exclude`; used only
 * when `globbing` is not `'none'`, so never for an unreviewed card, and only on this machine's own platform; a path
 * that fails is skipped with a warning); `detect.bins` on PATH; `detect.paths[platform]` (keys `win32`, `darwin`,
 * `linux`; `win`/`mac` accepted) with `~`, allowed `%VAR%`s and one `*` segment; on win32
 * `detect.registry.appPaths` through `reg query "<HKLM|HKCU>\…\App Paths\<exe>" /ve`. With `deep`, the found
 * file runs `detect.versionArgs` and `detect.versionRegex` picks the version. `allowCommands: false` (an
 * unreviewed card, or the session hook) skips the registry and the version command. `globbing`: `'all'`
 * (default; also the hook), `'literal'` (only paths without `*`) or `'none'` (PATH only: an unreviewed card). At
 * most MAX_PATTERNS paths and App Paths names are used; `warnings` collects what was cut. Commands run with
 * `cwd` = the program's own directory and a reduced env (`commandEnv`). A hit that is a folder (a macOS `.app` bundle a
 * card names) is installed but cannot be started as a program: it comes back with `bundle: true` and no version.
 * A program on PATH gives way to a newer one in the card's install paths (with `globbing: 'all'`): an old Blender
 * left on PATH after a new one was installed. The PATH copy's version is what its real folder's name states (links and
 * 8.3 names followed first: a link named "current" to an older install gives way; folderVersion), never what `deep`
 * hears it say, so `pixelriver run --app` (which runs no version command) runs the copy status names; one whose folder
 * states no version stays, and so does one that is the newest install's own file. The copy passed over comes back as
 * `over`.
 * @param [opts]  `appPathOpts`: test seams for checkAppPath
 */
export async function detectApp(card: Record<string, any>, opts: {
  platform?: string; which?: (name: string) => string | null; exists?: (p: string) => boolean;
  listDir?: (dir: string, limit?: number) => string[]; env?: Record<string, string | undefined>; userHome?: string;
  run?: (o: { cmd: string; args: string[]; timeoutMs: number; cwd: string; env: Record<string, string> }) => Promise<any>;
  runVersion?: (o: { cmd: string; args: string[]; timeoutMs: number; cwd: string; env: Record<string, string> }) => Promise<any>;
  isDir?: (p: string) => boolean; deep?: boolean; allowCommands?: boolean; globbing?: 'all' | 'literal' | 'none'; warnings?: string[]; timeoutMs?: number; deepTimeoutMs?: number;
  userPath?: string | null; exclude?: string[]; appPathOpts?: Record<string, any>;
} = {}): Promise<{ found: boolean; path?: string; version?: string; via?: 'user-path' | 'path' | 'paths' | 'registry'; bundle?: true; over?: { path: string; version: string } }> {
  const {
    platform = process.platform,
    env = process.env,
    userHome = os.homedir(),
    exists = defaultExists,
    isDir = defaultIsDir,
    listDir = defaultListDir,
    which = pathLookup({ env, platform, listDir }),
    run = defaultRunner(env, platform),
    runVersion = run,
    deep = false,
    allowCommands = true,
    globbing = 'all',
    warnings,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    deepTimeoutMs = DEEP_TIMEOUT_MS,
    userPath = null,
    exclude = [],
    appPathOpts = {},
  } = opts;
  const detect = isRecord(card?.detect) ? card.detect : null;
  if (!detect) return { found: false };

  let hit: { path: string; via: 'user-path' | 'path' | 'paths' | 'registry'; version?: string; over?: { path: string; version: string } } | null = null;
  if (isNonEmpty(userPath) && globbing !== 'none' && platform === process.platform) {
    const checked = checkAppPath(card, userPath, { ...appPathOpts, platform, excluded: insideAnyOf(exclude, platform) });
    if (checked.ok) hit = { path: checked.path, via: 'user-path' };
    else warnings?.push(`the path recorded with pixelriver services app-path is not used: ${checked.message} (${checked.fix})`);
  }
  for (const bin of hit ? [] : binsOf(detect)) {
    let p = null;
    try {
      p = which(bin);
    } catch {
      p = null;
    }
    if (isAbsoluteFor(platform, p)) {
      hit = { path: p!, via: 'path' }; // isAbsoluteFor(platform, p) above: a string
      break;
    }
  }
  if (hit?.via === 'path' && globbing === 'all') {
    const ctx = { env, platform, userHome, exists, listDir, globbing };
    const P = platform === 'win32' ? path.win32 : path.posix;
    const newest = capPatterns(pathsOf(detect, platform), `detect.paths.${platform}`, undefined)
      .flatMap((pattern) => resolvePattern(pattern, ctx))
      .filter((c): c is { path: string; version: string } => typeof c.version === 'string' && !isDir(c.path))
      .sort((a, b) => compareVersionNames(b.version, a.version))[0];
    // the PATH copy's folder as it really is: an 8.3 short name (BLENDE~1.2) or a link names no version of its own
    let real = hit.path;
    if (platform === process.platform) {
      try {
        real = realpathSync.native(hit.path);
      } catch {
        // gone or unreadable: read as written
      }
    }
    const onPath = folderVersion(P.basename(P.dirname(real)));
    if (newest && onPath && compareVersionNames(newest.version, onPath) > 0 && fileKey(newest.path, platform) !== fileKey(hit.path, platform)) hit = { ...newest, via: 'paths', over: { path: hit.path, version: onPath } };
  }
  if (!hit && globbing !== 'none') {
    const ctx = { env, platform, userHome, exists, listDir, globbing };
    for (const pattern of capPatterns(pathsOf(detect, platform), `detect.paths.${platform}`, warnings)) {
      const best = resolvePattern(pattern, ctx)[0];
      if (best) {
        hit = { ...best, via: 'paths' };
        break;
      }
    }
  }
  if (!hit && platform === 'win32' && allowCommands) {
    const p = await fromRegistry(detect, { env, run, exists, timeoutMs, warnings });
    if (p) hit = { path: p, via: 'registry' };
  }
  if (!hit) return { found: false };
  if ((hit.via === 'paths' || hit.via === 'registry') && isDir(hit.path)) return { found: true, path: hit.path, via: hit.via, bundle: true };
  if (deep && allowCommands) {
    const v = await versionOf(detect, hit.path, { platform, env, runVersion, timeoutMs: deepTimeoutMs });
    if (v) hit.version = v;
  }
  return { found: true, path: hit.path, ...(hit.version ? { version: hit.version } : {}), via: hit.via, ...(hit.over ? { over: hit.over } : {}) };
}

/**
 * keystore's spawn helper (shell:false, killed through its handle on timeout), failures as null. The child gets
 * the caller's `cwd` and `env`, else the temp directory and a reduced env: never this process's.
 */
function defaultRunner(env: Env, platform: string) {
  return async ({ cmd, args, timeoutMs, cwd, env: childEnv }: { cmd: string; args: string[]; timeoutMs: number; cwd?: string; env?: Record<string, string> }) => {
    try {
      return await defaultRun({ cmd, args, timeoutMs, env: childEnv ?? commandEnv(env, platform), platform, cwd: cwd ?? os.tmpdir() });
    } catch {
      return null;
    }
  };
}

// --------------------------------------------------------------------------------------- loopback probe

/**
 * Does something listen on loopback `port` (127.0.0.1, then ::1)? A TCP connect closed at once, nothing sent: a
 * desktop app's MCP add-on takes it as a client that left.
 */
export function defaultProbeTcp(port: number, { timeoutMs = DEFAULT_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<boolean> {
  const one = (host: string) => new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
  return one('127.0.0.1').then((ok) => ok || one('::1'));
}

const probeUrlOf = (probe: unknown) => (typeof probe === 'string' ? probe : isRecord(probe) && typeof probe.url === 'string' ? probe.url : null);

type LookupCallback = (err: null, address: string | Array<{ address: string; family: number }>, family?: number) => void;
type LookupOpts = { all?: boolean; family?: unknown };

export function loopbackLookup(hostname: string, callback: LookupCallback): void;
export function loopbackLookup(hostname: string, options: LookupOpts | null, callback: LookupCallback): void;
/**
 * A `lookup` for probes that never asks DNS: whatever the name (only `localhost` reaches it; IP literals skip
 * lookups), the answer is 127.0.0.1 and ::1. A hosts-file or DNS entry cannot point a probe off the machine.
 * Accepts both call shapes Node uses: `(host, cb)` and `(host, { all?, family? }, cb)`.
 */
export function loopbackLookup(hostname: string, options: LookupOpts | LookupCallback | null, callback?: LookupCallback) {
  const cb = typeof options === 'function' ? options : callback;
  const opts = typeof options === 'object' && options !== null ? options : {};
  const v4 = { address: '127.0.0.1', family: 4 };
  const v6 = { address: '::1', family: 6 };
  // both call shapes (the overloads) pass a callback
  if (opts.all) return void cb!(null, opts.family === 6 ? [v6] : opts.family === 4 ? [v4] : [v4, v6]);
  const one = opts.family === 6 ? v6 : v4;
  cb!(null, one.address, one.family);
}

/**
 * GET a card's `detect.probe` URL: loopback hosts only (anything else gives null without a request), no auth
 * or cookies, no connection reuse, redirects followed only within the same loopback origin (at most 3), the
 * body capped at 64 KiB, and one budget for the whole probe.
 * @returns null when nothing answered in time
 */
export function defaultProbeHttp(probe: unknown, { timeoutMs = DEFAULT_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<{ status: number; contentType: string; body: string } | null> {
  const first = probeUrlOf(probe);
  if (!isLoopbackUrl(first)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    let req: http.ClientRequest | null = null;
    const finish = (value: { status: number; contentType: string; body: string } | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        req?.destroy();
      } catch {
        // ignore
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), Math.max(1, timeoutMs));
    const get = (url: URL, hops: number) => {
      let current: http.ClientRequest | undefined;
      try {
        const mod = url.protocol === 'https:' ? https : http;
        current = mod.get(url, { agent: false, lookup: loopbackLookup, headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.5' } }, (res) => {
          if (current !== req) return void res.resume();
          const status = res.statusCode ?? 0;
          const contentType = String(res.headers['content-type'] ?? '');
          const location = res.headers.location;
          if (status >= 300 && status < 400 && typeof location === 'string' && hops < PROBE_MAX_REDIRECTS) {
            let next = null;
            try {
              next = new URL(location, url);
            } catch {
              next = null;
            }
            if (next && next.origin === url.origin && isLoopbackUrl(next.href)) {
              res.resume();
              current.destroy();
              get(next, hops + 1);
              return;
            }
          }
          const chunks: Buffer[] = [];
          let size = 0;
          const body = () => Buffer.concat(chunks).subarray(0, PROBE_MAX_BODY).toString('utf8');
          res.on('data', (chunk) => {
            if (current !== req) return;
            chunks.push(chunk);
            size += chunk.length;
            if (size >= PROBE_MAX_BODY) finish({ status, contentType, body: body() });
          });
          res.on('end', () => current === req && finish({ status, contentType, body: body() }));
          res.on('error', () => current === req && finish({ status, contentType, body: body() }));
        });
        req = current;
        current.on('error', () => current === req && finish(null));
      } catch {
        finish(null);
      }
    };
    get(new URL(first!), 0); // isLoopbackUrl(first) above is false for null
  });
}

/**
 * Did the probe find the card's server? `match` (status in `expect.status`, default 2xx, and the body has the
 * `expect.json` dot paths: `true` = present, else equal; and contains `expect.text`), `answered` (a 2xx, but the
 * card has no `expect`, so nothing says it is this server), `auth` (401/403: something there wants a key),
 * `other` (an answer that is not this server: a shared port) or `none`.
 */
function probeVerdict(probe: unknown, res: unknown) {
  if (!isRecord(res) || typeof res.status !== 'number') return 'none';
  const hasExpect = isRecord(probe) && isRecord(probe.expect) && (Array.isArray(probe.expect.status) || isRecord(probe.expect.json) || isNonEmpty(probe.expect.text));
  if (!hasExpect) {
    if (res.status === 401 || res.status === 403) return 'auth';
    return res.status >= 200 && res.status < 300 ? 'answered' : 'other';
  }
  const expect = probe.expect as Record<string, unknown>;
  const statusOk = Array.isArray(expect.status) ? expect.status.includes(res.status) : res.status >= 200 && res.status < 300;
  if (!statusOk) return res.status === 401 || res.status === 403 ? 'auth' : 'other';
  const body = typeof res.body === 'string' ? res.body : '';
  if (isRecord(expect.json)) {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return 'other';
    }
    for (const [dotPath, want] of Object.entries(expect.json)) {
      const got = extractPath(parsed, dotPath);
      if (want === true ? got === undefined : got !== want) return 'other';
    }
  }
  if (isNonEmpty(expect.text) && !body.includes(expect.text)) return 'other';
  return 'match';
}

function hostPort(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return 'the probe address';
  }
}

// --------------------------------------------------------------------------------------- MCP matching

/**
 * The host a URL names, lower-cased: its host name, or for a loopback URL `host:port` (every local server shares the
 * host name, so only the port tells them apart; a default port is left out, as the URL parser does).
 */
function hostOf(value: string) {
  try {
    const u = new URL(value);
    return (isLoopbackUrl(u.href) ? u.host : u.hostname).toLowerCase();
  } catch {
    return null;
  }
}

/** A card's MCP match data: hosts (from URL-looking `mcp.match` entries and `mcp.url`) and substrings. */
function mcpPatterns(card: LoadedCard) {
  const mcp = isRecord(card.mcp) ? card.mcp : {};
  const hosts = new Set<string>();
  const subs: string[] = [];
  for (const p of toList(mcp.match).map((x) => x.trim().toLowerCase())) {
    if (p.length < MIN_MATCH_LEN) continue;
    const h = /^[a-z][a-z0-9+.-]*:\/\//.test(p) ? hostOf(p) : null;
    if (h) hosts.add(h);
    else subs.push(p);
  }
  const own = isNonEmpty(mcp.url) ? hostOf(mcp.url) : null;
  if (own) hosts.add(own);
  return { hosts, subs };
}

/** A configured server matches by URL host, or by a match string inside its command line. */
function serverMatches({ hosts, subs }: { hosts: Set<string>; subs: string[] }, server: HostServer) {
  const host = isNonEmpty(server.url) ? hostOf(server.url) : null;
  if (host && (hosts.has(host) || subs.includes(host))) return true;
  const line = [server.command, ...(Array.isArray(server.args) ? server.args : [])].filter(isNonEmpty).join(' ').toLowerCase();
  if (!line) return false;
  return subs.some((p) => line.includes(p)) || [...hosts].some((h) => line.includes(h));
}

/** The servers of every host: Claude Code's and Codex's tagged here, the other hosts' tagged by their reader. */
async function loadHostServers(ctx: StatusCtx): Promise<HostServer[]> {
  const [claude, codex, other] = await Promise.all([withTimeout(ctx.readClaude, ctx.timeoutMs, []), withTimeout(ctx.readCodex, ctx.timeoutMs, []), withTimeout(ctx.readOther, ctx.timeoutMs, [])]);
  const named = (list: unknown) => (Array.isArray(list) ? list : []).filter((s) => isRecord(s) && isNonEmpty(s.name));
  const tag = (list: unknown, host: string) => named(list).map((s) => ({ ...s, host }));
  return [...tag(claude, 'claude'), ...tag(codex, 'codex'), ...named(other).filter((s) => isNonEmpty(s.host)).map((s) => ({ ...s, host: vis(s.host, 16) }))];
}

// ------------------------------------------------------------------------------------------ row states

const authKind = (card: LoadedCard) => (isRecord(card.auth) && isNonEmpty(card.auth.kind) ? card.auth.kind : 'none');
const showHow = (card: LoadedCard) => `pixelriver services show ${card.id}`;
const connectHow = (card: LoadedCard) => `pixelriver services connect ${card.id}`;

/**
 * A request path as the full URL `pixelriver http` should be given: `https://<apiHosts[0]><path>` (http for a loopback
 * host). A bare `/path` would be rewritten into a Windows path by Git Bash (`url-path-rewritten`).
 */
function apiUrl(card: LoadedCard, p: string) {
  const host = isRecord(card.auth) && Array.isArray(card.auth.apiHosts) ? card.auth.apiHosts.find(isNonEmpty) : undefined;
  if (!host) return `https://<api host>${p}`;
  return `${isLoopbackUrl(`http://${host}/`) ? 'http' : 'https'}://${host}${p}`;
}

/** The `pixelriver http` command of a capability's own request (or, with `models`, of the card's model list); one that ends in … names no request. */
export function requestHow(card: LoadedCard, capability: Record<string, unknown>, { models = false }: { models?: boolean } = {}) {
  const candidates = [capability.request, models && isRecord(card.docs) ? card.docs.models : undefined];
  for (const r of candidates) {
    if (isRecord(r) && isNonEmpty(r.method) && METHOD_RE.test(r.method.toUpperCase()) && isNonEmpty(r.path) && REQUEST_PATH_RE.test(r.path)) {
      return `pixelriver http ${card.id} ${r.method.toUpperCase()} ${apiUrl(card, r.path)}`;
    }
  }
  return `pixelriver http ${card.id} …`;
}

function creditsOf(extract: unknown) {
  if (!isRecord(extract)) return {};
  const c = extract.credits;
  if (typeof c === 'number' && Number.isFinite(c)) return { credits: c };
  if (isNonEmpty(c)) return { credits: vis(c, 40) };
  return {};
}

/** A provider's credential state from metadata and env presence; no value is ever read. */
function keyState(card: LoadedCard, ctx: StatusCtx) {
  const choice = ctx.choices?.get(card.id);
  const name = choice ?? card.id;
  const conflict = (detail: string) => ({ state: 'needs-key', keyIssue: 'account' as const, detail });
  if (!ctx.choices) return { state: 'needs-key', keyIssue: 'project' as const };
  if (choice === null) return conflict('invalid account name');
  if (!ctx.creds) return { state: 'needs-key', keyIssue: 'records' as const };
  const base = { credential: name };
  const fields: Array<Record<string, unknown>> = Array.isArray(card.auth?.fields) ? card.auth.fields.filter(isRecord) : [];
  const meta = Object.hasOwn(ctx.creds, name) && isRecord(ctx.creds[name]) ? ctx.creds[name] : null;
  if (meta) {
    const owner = isNonEmpty(meta.provider) ? meta.provider : name;
    if (owner !== card.id) return conflict(`account "${name}" belongs to "${vis(owner, 64)}"`);
    const recorded = isRecord(meta.fields) ? Object.entries(meta.fields) : [];
    if (recorded.length === 0) return { ...base, state: 'needs-key', detail: 'the credential records no fields' };
    for (const [field, rec] of recorded) {
      if (!isRecord(rec) || rec.backend !== 'env') continue;
      const varName = isNonEmpty(rec.envVar) ? rec.envVar : fields.find((f) => f.name === field)?.env;
      if (!isNonEmpty(varName) || !ENV_NAME_RE.test(varName)) return { ...base, state: 'needs-key', detail: 'its env source names no variable' };
      if (!isSet(ctx.env, varName)) return { ...base, state: 'needs-key', detail: `${varName} is not set` };
    }
    const extras = { ...(isNonEmpty(meta.plan) ? { plan: meta.plan } : {}), ...creditsOf(meta.extract) };
    if (meta.state === 'valid') return { ...base, ...extras, state: 'ready' };
    if (meta.state === 'invalid') return { ...base, ...extras, state: 'invalid-key', detail: 'the provider rejected this key' };
    if (meta.state === 'non-discriminating') return { ...base, ...extras, state: 'unverified', detail: "the provider's check also passes without a key, so it proves nothing" };
    return { ...base, ...extras, state: 'unverified', detail: 'stored, not checked yet' };
  }
  // implicit env credential (credentials.mts resolveImplicit): only under the provider's own name, every field set
  const envFields = fields.filter((f) => isNonEmpty(f.env) && ENV_NAME_RE.test(f.env)) as Array<Record<string, unknown> & { env: string }>; // the filter keeps the fields whose env is a non-empty string
  if (name === card.id && envFields.length > 0 && envFields.every((f) => isSet(ctx.env, f.env))) {
    return { ...base, state: 'unverified', detail: `from ${envFields.map((f) => f.env).join(', ')}; not checked yet` };
  }
  return { ...base, state: 'needs-key' };
}
// A direct HTTP request addresses the provider itself. Add and run resolve a card name before an alias.
function keyRoute(card: LoadedCard, ctx: StatusCtx, direct = false) {
  const k = keyState(card, ctx);
  if (k.keyIssue || (direct && USABLE.has(k.state))) return k;
  if (k.credential !== card.id && ctx.providers.has(k.credential)) {
    return { state: 'needs-key', keyIssue: 'account' as const, detail: `"${k.credential}" is also a provider id` };
  }
  return k;
}

function keyRemedy(card: LoadedCard, k: ReturnType<typeof keyRoute>) {
  switch (k.keyIssue) {
    case 'project': return 'repair pixelriver/project.json before connecting';
    case 'records': return 'check keys.json before connecting';
    case 'account': return `choose a ${card.id} account in pixelriver/project.json (services.${card.id}.credential)`;
    default: return keyAddCommand(k.credential, card.id);
  }
}

function handleHttp(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  const kind = authKind(card);
  if (kind === 'oauth-mcp') return handleMcp(card, capability, shared, ctx);
  if (kind === 'api-key') {
    const k = keyRoute(card, ctx, true);
    return { ...k, how: USABLE.has(k.state) ? requestHow(card, capability) : keyRemedy(card, k) };
  }
  return { state: 'free', how: requestHow(card, capability) };
}

function handleFreeSurface(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  const kind = authKind(card);
  if (kind === 'api-key' || kind === 'oauth-mcp') return handleHttp(card, capability, shared, ctx);
  return { state: 'free', how: showHow(card) };
}

const NOT_REGISTERED = 'not registered with Claude Code, Codex, Copilot CLI, Cursor or VS Code';
/** The MCP config hosts (hostconfig.mts) a session of each host family can use; a family not listed has no config read. */
const SESSION_MCP_HOSTS: Readonly<Record<string, string[]>> = Object.freeze({ claude: ['claude'], codex: ['codex'], copilot: ['copilot', 'vscode'], cursor: ['cursor'] });
const MCP_HOST_NAMES: Readonly<Record<string, string>> = Object.freeze({ claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot CLI', cursor: 'Cursor', vscode: 'VS Code' });
export const mcpHostName = (host: string) => MCP_HOST_NAMES[host] ?? vis(host, 16);

async function handleMcp(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  // An unreviewed card's match strings are never run against the user's MCP configs.
  if (!shared.trusted) {
    return { state: 'unverified', untrustedHow: `not checked (unreviewed card) — pixelriver services approve ${card.id}`, detail: 'an unreviewed card is not matched against your MCP servers' };
  }
  // A server registered in the host this session runs in is the one its tools come from. When the session's host is
  // known and the server is only in another host, the session cannot call it: the row stays not connected and says
  // where it is registered. With no known session host (a plain terminal), any host's registration counts.
  const hits = (await ctx.hostServers()).filter((s) => serverMatches(shared.mcp, s));
  const mine = ctx.host ? SESSION_MCP_HOSTS[ctx.host] : undefined;
  const hit = mine ? hits.find((s) => mine.includes(s.host)) : hits[0];
  if (hit) {
    const name = vis(hit.name, 64);
    const where = mine || hit.host === 'claude' || hit.host === 'codex' ? null : `registered in ${mcpHostName(hit.host)}${ctx.host ? ` (the MCP config of this session's host, ${vis(ctx.host, 16)}, is not read)` : ''}`;
    const mcp = { host: hit.host, ...(isNonEmpty(hit.scope) ? { scope: hit.scope } : {}), name };
    // a server that relays to a desktop app works only while the app is open and listening on its port
    const port = isRecord(card.mcp) && Number.isInteger(card.mcp.appPort) ? Number(card.mcp.appPort) : null;
    if (port !== null) {
      const app = vis(card.name ?? card.id, 64);
      if (ctx.hook) return { state: 'unverified', how: `MCP mcp__${name}__*`, mcp, detail: `registered; whether ${app} is open is not checked (--hook): if its tools do not answer, ask the user to open ${app} and start its MCP add-on${where ? `; ${where}` : ''}` };
      if (!(await withTimeout(() => ctx.probeTcp(port, { timeoutMs: ctx.timeoutMs }), ctx.timeoutMs + 50, false))) {
        return { state: 'not-running', how: `ask the user to open ${app} and start its MCP add-on (${showHow(card)})`, mcp, detail: `registered, but nothing listens on localhost:${port}: ${app} is not open, or its add-on is not started${where ? `; ${where}` : ''}` };
      }
      // a connect tells only that something listens there (another program may use the same port), not that it is the app
      return { state: 'ready', how: `MCP mcp__${name}__*`, mcp, detail: `something listens on localhost:${port}, the port of ${app}'s MCP add-on${where ? `; ${where}` : ''}` };
    }
    return { state: 'ready', how: `MCP mcp__${name}__*`, mcp, ...(where ? { detail: where } : {}) };
  }
  const elsewhere = hits.length ? `registered in ${[...new Set(hits.map((s) => mcpHostName(s.host)))].join(' and ')} as "${vis(hits[0].name, 64)}", not in ${mcpHostName(mine![0])} (this session's host)` : null; // hits without mine would have returned hits[0] above
  const kind = authKind(card);
  // a key card's sign-in route (its hosted server signs in with the vendor account) needs a login, never the key
  if (kind === 'api-key' && !isSignInRoute(card, capability)) {
    const k = keyRoute(card, ctx);
    if (!USABLE.has(k.state)) return { ...k, how: keyRemedy(card, k) };
    return { ...k, state: 'not-installed', how: connectHow(card), detail: elsewhere ?? NOT_REGISTERED };
  }
  if (kind === 'oauth-mcp' || kind === 'api-key') return { state: 'needs-login', how: connectHow(card), detail: elsewhere ?? 'not connected in Claude Code, Codex, Copilot CLI, Cursor or VS Code' };
  return { state: 'not-installed', how: connectHow(card), detail: elsewhere ?? NOT_REGISTERED };
}

/**
 * The CLI login state: `{ file: [...] }` (exists; trusted cards only, bounded globbing) or, with
 * --deep and a trusted card, `{ command: argv }` (exit 0).
 */
async function loginState(card: LoadedCard, trusted: boolean, ctx: StatusCtx, warnings: string[]) {
  const spec = isRecord(card.detect) && isRecord(card.detect.loggedIn) ? card.detect.loggedIn : null;
  if (!spec) return { state: 'none' };
  if (!trusted) return { state: 'unverified', detail: 'login not checked (unreviewed card)' };
  const files = capPatterns(toList(spec.file ?? spec.files), 'detect.loggedIn.file', warnings);
  const hasCommand = Array.isArray(spec.command) && spec.command.length > 0;
  if (files.length > 0) {
    const fileCtx = { ...ctx, globbing: 'all' };
    if (files.some((f) => resolvePattern(f, fileCtx).length > 0)) return { state: 'ready' };
    if (!hasCommand) return { state: 'logged-out', detail: 'no login file found' };
  }
  if (!hasCommand) return { state: 'none' };
  if (!ctx.deep) return { state: 'unverified', detail: 'installed; login not checked (--deep checks it)' };
  const argv = spec.command as unknown[]; // hasCommand above: Array.isArray(spec.command)
  if (!argv.every(isNonEmpty)) return { state: 'unverified', detail: 'the login check is malformed' };
  let file = argv[0];
  if (!isAbsoluteFor(ctx.platform, file)) {
    if (/[\\/:]/.test(file)) return { state: 'unverified', detail: 'the login check names a relative path' };
    let p = null;
    try {
      p = ctx.which(file);
    } catch {
      p = null;
    }
    if (!isAbsoluteFor(ctx.platform, p)) return { state: 'unverified', detail: 'the login check command is not on PATH' };
    file = p!; // isAbsoluteFor on the line above: a string
  }
  const cmd = runnable(file, ctx.platform);
  if (!cmd) return { state: 'unverified', detail: 'the login check cannot run without a shell' };
  const run = () => ctx.run({ cmd: cmd.cmd, args: [...cmd.args, ...argv.slice(1)], timeoutMs: ctx.deepTimeoutMs, cwd: commandCwd(file), env: commandEnv(ctx.env, ctx.platform) });
  const res = await withTimeout(run, ctx.deepTimeoutMs + 50, null);
  if (!isRecord(res) || typeof res.code !== 'number') return { state: 'unverified', detail: 'the login check did not finish' };
  return res.code === 0 ? { state: 'ready' } : { state: 'logged-out', detail: 'the login check failed' };
}

/**
 * Why an app or CLI was not found. An unreviewed card is looked up on PATH only; the hook skips the registry: the
 * detail says so when that was a hint.
 */
function notFoundDetail(card: LoadedCard, ctx: StatusCtx, trusted = true) {
  if (!trusted) return 'not found on PATH (an unreviewed card is looked up on PATH only)';
  const hints = installHints(isRecord(card.detect) ? card.detect : {}, ctx.platform);
  const base = `not found on PATH or in the known install folders${hints.registry && !ctx.hook ? ' or the registry' : ''}`;
  if (!ctx.hook) return base;
  return hints.registry ? `${base}; --hook does not check the registry` : base;
}

/**
 * An app or CLI that detection did not find. The session hook globs install paths (bounded) but never queries the
 * registry, so for a card with App Paths hints "not found" proves nothing there: `unverified` with `hookSkipped`
 * (the brief counts these), to be checked by a full `pixelriver services status`. Everywhere else it is `not-installed`.
 */
function missingProgram(card: LoadedCard, shared: Shared, ctx: StatusCtx) {
  if (shared.trusted && ctx.hook) {
    const hints = installHints(isRecord(card.detect) ? card.detect : {}, ctx.platform);
    if (hints.registry) return { state: 'unverified', how: 'run pixelriver services status to check', detail: notFoundDetail(card, ctx), hookSkipped: true };
  }
  return { state: 'not-installed', how: showHow(card), detail: notFoundDetail(card, ctx, shared.trusted) };
}

async function handleCli(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  const det = await shared.app();
  if (!det.found) return missingProgram(card, shared, ctx);
  const found = { path: det.path, ...(det.version ? { version: det.version } : {}), ...userPathMark(det), ...bundleMark(det), ...overMark(card, det) };
  const bin = vis(baseName(det.path), 64);
  // Found on PATH: its name runs it. Found elsewhere (a recorded path, an install folder, the registry): `pixelriver run
  // --app`, which finds it again, re-checks a recorded path on every use and keeps every run rule, in any shell (the
  // absolute path stays in `path`).
  const offPath = det.via !== 'path';
  const runAs = (credential: string | null) => (det.bundle ? openByHand(card) : offPath ? `pixelriver run --app ${card.id}${credential ? ` --with ${credential}` : ''} -- …` : credential ? `pixelriver run --with ${credential} -- ${bin} …` : `${bin} …`);
  if (authKind(card) === 'api-key') {
    const k = keyRoute(card, ctx);
    if (!k.keyIssue && USABLE.has(k.state)) return { ...found, ...k, how: runAs(k.credential) };
    const login = await shared.login();
    if (login.state === 'ready') return { ...found, state: 'ready', how: runAs(null), detail: 'logged in' };
    return { ...found, ...k, how: keyRemedy(card, k) };
  }
  const login = await shared.login();
  if (login.state === 'none' || login.state === 'ready') return { ...found, state: 'ready', how: runAs(null) };
  const how = login.state === 'logged-out' ? `log in with ${bin} (${showHow(card)})` : runAs(null);
  return { ...found, state: login.state, how, ...(login.detail ? { detail: login.detail } : {}) };
}

/** A program found at the path the user recorded (`pixelriver services app-path`): the row says so. */
const userPathMark = (det: AppFound) => (det.via === 'user-path' ? { userPath: true, detail: 'user path (recorded with pixelriver services app-path)' } : {});
/** A newer install taken over an older copy first on PATH: the row names the one passed over and how to choose it. */
const overMark = (card: LoadedCard, det: AppFound) => (det.over ? { over: det.over, detail: `the newest installed, not the older ${det.over.version} first on PATH (${det.over.path}); pixelriver services app-path ${card.id} <path> chooses another` } : {});
/** An app found as a folder (a macOS .app bundle): installed, but `pixelriver run --app` cannot start a folder. */
const bundleMark = (det: AppFound) => (det.bundle ? { bundle: true, detail: 'an app bundle (a folder): pixelriver run --app cannot start it' } : {});
const openByHand = (card: LoadedCard) => `installed; the user opens it by hand (${showHow(card)})`;

async function handleApp(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  const det = await shared.app();
  if (!det.found) return missingProgram(card, shared, ctx);
  return { state: 'ready', how: det.bundle ? openByHand(card) : `pixelriver run --app ${card.id} -- …`, path: det.path, ...(det.version ? { version: det.version } : {}), ...userPathMark(det), ...bundleMark(det), ...overMark(card, det) };
}

/** Where this platform's install hints point: PATH bins or card paths, App Paths registry names. */
function installHints(detect: Record<string, unknown>, platform: string) {
  const paths = pathsOf(detect, platform);
  return {
    files: binsOf(detect).length > 0 || paths.length > 0,
    registry: platform === 'win32' && isRecord(detect.registry) && toList(detect.registry.appPaths).length > 0,
  };
}

async function handleLocalServer(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  // An unreviewed card's probe URL is never fetched.
  if (!shared.trusted) {
    return { state: 'unverified', untrustedHow: `not probed (unreviewed card) — pixelriver services approve ${card.id}`, detail: 'an unreviewed card is never probed' };
  }
  const how = requestHow(card, capability, { models: true });
  const name = vis(card.name ?? card.id, 64);
  const detect = isRecord(card.detect) ? card.detect : {};
  const url = probeUrlOf(detect.probe);
  const hints = installHints(detect, ctx.platform);
  const det = hints.files || hints.registry ? shared.app() : Promise.resolve(null);
  if (ctx.hook) {
    // no probe and no registry query: "not found" is certain only without a registry hint
    const d = await det;
    if (d && !d.found && !hints.registry) return { state: 'not-installed', how: showHow(card), detail: notFoundDetail(card, ctx) };
    return { state: 'unverified', how, detail: 'not probed (--hook); `pixelriver services status` checks it', ...(d?.found ? { path: d.path } : { hookSkipped: true }) };
  }
  if (!isLoopbackUrl(url)) {
    const d = await det;
    if (d && !d.found) return { state: 'not-installed', how: showHow(card), detail: 'not found on PATH or in the known install folders' };
    return { state: d?.found ? 'unverified' : 'not-running', how, detail: 'the card has no loopback probe', ...(d?.found ? { path: d.path } : {}) };
  }
  const [res, d] = await Promise.all([shared.probe(), det]);
  const where = hostPort(url!); // isLoopbackUrl(url) above: a string
  const verdict = probeVerdict(detect.probe, res);
  const found = d?.found ? { path: d.path } : {};
  if (verdict === 'match') return { state: 'ready', how, detail: `answering at ${where}`, ...found };
  if (verdict === 'answered') return { state: 'unverified', how, detail: `something answers at ${where}, but the card does not say how to recognize ${name}`, ...found };
  if (verdict === 'auth') {
    const detail = `answering at ${where}, but it asks for a key`;
    if (authKind(card) !== 'api-key') return { state: 'needs-key', how: showHow(card), keyIssue: 'server' as const, detail, ...found };
    const k = keyRoute(card, ctx);
    // The loopback probe never sends a key. A challenge says nothing about the saved account.
    if (!k.keyIssue && USABLE.has(k.state)) {
      return { ...found, ...k, state: 'needs-key', keyIssue: 'server' as const,
        detail: `${where} requires authentication. The probe did not use account "${k.credential}".`,
        how: `check the authentication settings for ${name}` };
    }
    return { ...found, ...k, state: 'needs-key', detail: k.keyIssue === 'account' ? k.detail : detail, how: keyRemedy(card, k) };
  }
  const why = verdict === 'other' ? `${where} answered, but it did not look like ${name} (a shared port?)` : `no answer at ${where}`;
  if (d && !d.found) return { state: 'not-installed', how: showHow(card), detail: `${notFoundDetail(card, ctx)}; ${why}` };
  return { state: 'not-running', how: `start ${name} (${showHow(card)})`, detail: why, ...found };
}

const HANDLERS: Record<string, Handler> = {
  http: handleHttp,
  library: handleFreeSurface,
  download: handleFreeSurface,
  'mcp-remote': handleMcp,
  'mcp-stdio': handleMcp,
  cli: handleCli,
  app: handleApp,
  'local-server': handleLocalServer,
};

function handleByAuth(card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) {
  switch (authKind(card)) {
    case 'api-key':
      return handleHttp(card, capability, shared, ctx);
    case 'oauth-mcp':
      return handleMcp(card, capability, shared, ctx);
    case 'cli-login':
      return handleCli(card, capability, shared, ctx);
    default:
      return { state: 'free', how: showHow(card) };
  }
}

// -------------------------------------------------------------------------------------------- rows

/** `userPath`: the app or CLI was found at the path the user recorded (`pixelriver services app-path`). `over`: a newer install was taken over this older copy first on PATH. `hookSkipped`: the session hook did not look for this app, CLI or local server (registry, probe). */
type KeyIssue = 'project' | 'records' | 'account' | 'server';
export type Row = { provider: string, capability: string, kind: string, surface: string, state: string, detected?: string,
  plan?: string, credits?: number|string, how: string,
  license: { commercial: boolean|'conditional'|null, summary: string, plan?: string, source?: string, checked?: string, obligations?: string[] },
  origin: string|null, review: 'approved'|'unreviewed', name: string, provides: string[], traits: string[], fallbackFor?: string[], cost?: string,
  costTier?: 'free'|'free-tier'|'paid'|'subscription',
  credential?: string, keyIssue?: KeyIssue, path?: string, version?: string, mcp?: { host: string, scope?: string, name: string }, detail?: string,
  userPath?: true, bundle?: true, hookSkipped?: true, over?: { path: string, version: string } };

/** What a surface handler found for one capability, before buildRow turns it into a Row. */
type Result = { state: string; how?: string; untrustedHow?: string; detail?: string; plan?: string; credits?: number | string; credential?: string; keyIssue?: KeyIssue; path?: string; version?: string;
  mcp?: { host: string; scope?: string; name: string }; userPath?: boolean; bundle?: boolean; hookSkipped?: boolean; over?: { path: string; version: string } };
type Handler = (card: LoadedCard, capability: Record<string, unknown>, shared: Shared, ctx: StatusCtx) => Result | Promise<Result>;
type AppFound = Awaited<ReturnType<typeof detectApp>>;
/** A configured MCP server of any host, tagged with the host's name. */
type HostServer = { name: string; host: string; scope?: unknown; url?: unknown; command?: unknown; args?: unknown };
/** What the handlers of one card share, so each probe, lookup and login check runs once. */
type Shared = { trusted: boolean; mcp: { hosts: Set<string>; subs: string[] }; app: () => Promise<AppFound>; login: () => Promise<{ state: string; detail?: string }>; probe: () => Promise<unknown> };
/** What one status run passes to the handlers. */
type StatusCtx = { probeTcp: (port: number, o: { timeoutMs: number }) => Promise<boolean>; env: Env; platform: string; userHome: string; exists: (p: string) => boolean; listDir: (dir: string, limit?: number) => string[];
  which: (name: string) => string | null; run: (o: RunOpts) => Promise<unknown>; deep: boolean; hook: boolean; host: string | null; timeoutMs: number; deepTimeoutMs: number;
  creds: Record<string, unknown> | null; choices: Map<string, string | null> | null; providers: Set<string>; readClaude: () => unknown; readCodex: () => unknown; readOther: () => unknown; hostServers: () => Promise<HostServer[]> };

const stringList = (v: unknown) => (Array.isArray(v) ? v.filter(isNonEmpty).slice(0, 32).map((s) => vis(s, 64)) : []);

/**
 * The optional license fields a row carries beyond commercial and summary: the plan the terms are for (not `*`),
 * where to check them (https only), when they were checked and the credit lines they require.
 */
function licenseExtras({ plan, source, checked, obligations }: { plan?: string; source?: string | null; checked?: string | null; obligations?: string[] }) {
  const out: { plan?: string; source?: string; checked?: string; obligations?: string[] } = {};
  if (isNonEmpty(plan) && plan !== '*') out.plan = vis(plan, 64);
  if (isNonEmpty(source) && /^https:\/\/\S+$/.test(source)) out.source = vis(source, 200);
  if (isNonEmpty(checked) && /^\d{4}-\d{2}-\d{2}$/.test(checked)) out.checked = checked;
  const credit = stringList(obligations);
  if (credit.length) out.obligations = credit;
  return out;
}

/**
 * A capability's license as a row carries it, for `plan` (else `*`; with no plan, the most restrictive entry,
 * and the summary says so).
 */
export function rowLicense(capability: CardCapability, plan: string | undefined): { commercial: boolean | 'conditional' | null; summary: string; plan?: string; source?: string; checked?: string; obligations?: string[] } {
  const l = licenseFor(capability, plan ?? undefined);
  if (!l) return { commercial: null, summary: 'no license terms on the card' };
  const commercial = l.commercial === true || l.commercial === false || l.commercial === 'conditional' ? l.commercial : null;
  let summary = vis(l.summary ?? 'no summary on the card', 200);
  if (!l.planKnown) summary += ' (plan unknown: most restrictive terms)';
  return { commercial, summary, ...licenseExtras(l) };
}

/** Seed cards, and user/project cards the user approved (review is computed by loadCards, never read from a file). */
const isTrusted = (card: LoadedCard) => card.layer === 'seed' || card.review === 'approved';

/**
 * The stale mark that applies to a trusted card, or null. `pixelriver services check` keeps its findings in
 * `$PIXELRIVER_HOME/stale.json` keyed by id and tied to the card's content hash (a card file's own `notes` are never
 * read for this), so an edit to the card or a plugin update to a seed card ends the mark by itself. Text goes
 * through the same one-line, visible-escape filter as other card text.
 */
function staleFor(records: ReturnType<typeof readStale>, card: LoadedCard) {
  const mark = staleMarkFor(records, card);
  if (!mark) return null;
  return { reason: vis(mark.reason, 160), at: /^\d{4}-\d{2}-\d{2}/.test(mark.at) ? mark.at.slice(0, 10) : null };
}

function buildRow(card: LoadedCard, capability: CardCapability, surface: string, r: Result, trusted: boolean, stale: ReturnType<typeof staleFor> = null) {
  // A stale mark only changes the state of a trusted card: an unreviewed card is `unreviewed` first.
  const row: Pick<Row, 'provider' | 'capability' | 'kind' | 'surface' | 'state'> & Partial<Row> = {
    provider: card.id,
    capability: capability.id,
    kind: isNonEmpty(capability.kind) ? capability.kind : 'unknown',
    surface,
    state: !trusted ? 'unreviewed' : stale ? 'stale' : r.state,
  };
  if (!trusted || stale) row.detected = r.state;
  if (isNonEmpty(r.plan)) row.plan = vis(r.plan, 64);
  if (r.credits !== undefined) row.credits = r.credits;
  row.license = rowLicense(capability, r.plan);
  row.how = !trusted
    ? (r.untrustedHow ?? `pixelriver services approve ${card.id}`)
    : stale
      ? `out of date${stale.at ? ` since ${stale.at}` : ''}: ${stale.reason}; ${refreshAdvice(card)}`
      : r.how;
  row.origin = isNonEmpty(card.origin) ? vis(card.origin, 16) : null;
  row.review = trusted ? 'approved' : 'unreviewed';
  row.name = vis(card.name ?? card.id, 80);
  row.provides = stringList(capability.provides);
  row.traits = stringList(capability.traits);
  const standsInFor = stringList(capability.fallbackFor);
  if (standsInFor.length) row.fallbackFor = standsInFor;
  if (isRecord(capability.cost) && isNonEmpty(capability.cost.note)) row.cost = vis(capability.cost.note, 120);
  if (isRecord(capability.cost) && COST_TIERS.includes(capability.cost.tier)) row.costTier = capability.cost.tier as Row['costTier']; // one of COST_TIERS, tested on this line
  if (isNonEmpty(r.credential)) row.credential = r.credential;
  if (r.keyIssue && trusted && !stale) row.keyIssue = r.keyIssue;
  if (isNonEmpty(r.path)) row.path = r.path;
  if (isNonEmpty(r.version)) row.version = r.version;
  if (isRecord(r.mcp)) row.mcp = r.mcp;
  if (isNonEmpty(r.detail)) row.detail = r.detail;
  if (r.userPath === true) row.userPath = true;
  if (r.bundle === true) row.bundle = true;
  if (r.hookSkipped === true) row.hookSkipped = true;
  if (r.over) row.over = r.over;
  // as Row: every field Row requires is set above; `how` is a string because an unreviewed row's falls back to the
  // approve hint, a stale row's is built above, and every trusted result of the handlers (detect.mts:907-1122) and
  // hostNative (detect.mts:1420) carries how
  return row as Row;
}

function compareRows(a: Pick<Row, 'state' | 'provider' | 'capability'>, b: Pick<Row, 'state' | 'provider' | 'capability'>) {
  const d = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (d) return d;
  if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
  return a.capability < b.capability ? -1 : a.capability > b.capability ? 1 : 0;
}

function normalizeCards(cards: unknown): { list: LoadedCard[]; loadErrors: ReadError[] } {
  if (cards instanceof Map) return { list: [...cards.values()], loadErrors: [] };
  if (Array.isArray(cards)) return { list: cards, loadErrors: [] };
  if (isRecord(cards) && cards.providers instanceof Map) {
    const loadErrors = (Array.isArray(cards.errors) ? cards.errors : [])
      .filter(isRecord)
      .map((e) => ({ source: String(e.file ?? 'cards'), message: vis((Array.isArray(e.errors) ? e.errors : []).join('; ') || 'invalid card', 300) }));
    return { list: [...cards.providers.values()], loadErrors };
  }
  return { list: [], loadErrors: [] };
}

/** Keep an invalid selection distinct from the default. Never include malformed project text in a command. */
function projectChoices(projectRoot: string | null, errors: ReadError[]) {
  const out = new Map<string, string | null>();
  if (!isNonEmpty(projectRoot) || !existsSync(path.join(projectRoot, PROJECT_FILE))) return out;
  let project;
  try {
    project = readProject(projectRoot);
  } catch {
    errors.push({ source: PROJECT_FILE.replace(/\\/g, '/'), message: 'is not valid JSON; cannot check the selected accounts' });
    return null;
  }
  const services = isRecord(project) && isRecord(project.services) ? project.services : {};
  for (const [id, entry] of Object.entries(services)) {
    if (isRecord(entry) && isNonEmpty(entry.credential)) out.set(id, ID_RE.test(entry.credential) ? entry.credential : null);
  }
  return out;
}

function parseNeeds(need: unknown) {
  if (!isNonEmpty(need)) return null;
  const list = need.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? new Set(list) : null;
}
const matchesNeed = (capability: Record<string, unknown>, needs: ReadonlySet<unknown>) => needs.has(capability.kind) || (Array.isArray(capability.provides) && capability.provides.some((p) => needs.has(p)));

/**
 * One row per capability, best state first.
 *
 * `cards`: a loadCards() result (its file errors are reported), a provider Map or an array. `home`: the PixelRiver home
 * (keys.json). `projectRoot`: picks the project's credential per provider and the Claude local/project MCP
 * scopes. `exclude` (default: untrustedRoots(projectRoot)): PATH directories inside these are skipped by the default
 * `which`, so a program planted in the project is never reported, version-checked or login-checked.
 * Injectable for tests: `which`, `exists`, `isDir`, `listDir`, `probeHttp(probe, { timeoutMs })`, `probeTcp(port, { timeoutMs })`
 * (an MCP card's `appPort`: does the app listen?), `run` (registry and
 * login commands), `runVersion`, `readClaude()`, `readCodex()` and `readOther()` (server lists; readOther's entries carry
 * their own `host`: copilot, cursor or vscode). `deep` adds version and login
 * commands; `hook` (the session-start hook) does no network and spawns nothing. `host`: the family of the host this
 * session runs in (claude, codex, copilot, cursor, …) when known: its own tools are ready, and an MCP server counts
 * as connected only when that host has it. `timeoutMs` bounds each probe and
 * registry query, `deepTimeoutMs` each --deep command. `need` filters by kind or `provides` (comma-separated).
 * `appPaths` (default: the user's `pixelriver services app-path` records in `$PIXELRIVER_HOME/app-paths.json`, never read from the
 * project; a file that does not parse is reported in `errors`): where a trusted card's app was recorded; such a row
 * reads `userPath: true`. `appPathOpts`: test seams for checkAppPath (temp folders, file system).
 */
export async function servicesStatus(opts: StatusOptions = {}): Promise<{ rows: Row[]; errors: Array<{ source: string; message: string }> }> {
  const {
    cards,
    env = process.env,
    home = pixelriverHome(env),
    projectRoot = null,
    platform = process.platform,
    userHome = os.homedir(),
    exists = defaultExists,
    isDir = defaultIsDir,
    listDir = defaultListDir,
    exclude = isNonEmpty(projectRoot) ? untrustedRoots(projectRoot, { userHome }) : [],
    which = pathLookup({ env, platform, listDir, exclude }),
    probeHttp = defaultProbeHttp,
    probeTcp = defaultProbeTcp,
    run = defaultRunner(env, platform),
    runVersion = run,
    deep = false,
    need,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    deepTimeoutMs = DEEP_TIMEOUT_MS,
    hook = false,
    host = null,
    appPathOpts = {},
  } = opts;
  const errors: ReadError[] = [];
  let appPaths = opts.appPaths;
  if (appPaths === undefined) {
    const read = readAppPathsFile(home);
    appPaths = read.records;
    if (read.error) errors.push({ source: 'app-paths.json', message: read.error });
    else if (read.dropped) errors.push({ source: 'app-paths.json', message: `${read.dropped} entr${read.dropped === 1 ? 'y is' : 'ies are'} not app paths and ${read.dropped === 1 ? 'is' : 'are'} ignored` });
  }
  const { list, loadErrors } = normalizeCards(cards);
  errors.push(...loadErrors);

  let creds: unknown;
  try {
    creds = readCredentials(home);
  } catch (err) {
    errors.push({ source: 'keys.json', message: vis(errorMessage(err) ?? 'could not be read', 300) });
  }

  const readClaude = opts.readClaude ?? (() => readClaudeMcp({ claudeJson: claudeConfigPath({ env, userHome }), projectRoot, platform, errors }));
  const readCodex = opts.readCodex ?? (() => readCodexMcp({ configToml: codexConfigPath({ env, userHome }), errors }));
  const readOther = opts.readOther ?? (() => readOtherHostMcp({ env, userHome, projectRoot, errors }));
  const ctx: StatusCtx = {
    probeTcp,
    env,
    platform,
    userHome,
    exists,
    listDir,
    which,
    run,
    deep: deep && !hook,
    hook,
    host: isNonEmpty(host) ? String(host).toLowerCase() : null,
    timeoutMs,
    deepTimeoutMs,
    creds: isRecord(creds) ? creds : null,
    providers: new Set(list.filter((c) => isRecord(c) && isNonEmpty(c.id)).map((c) => c.id)),
    choices: projectChoices(projectRoot, errors),
    readClaude,
    readCodex,
    readOther,
    hostServers: once(() => loadHostServers(ctx)),
  };
  const needs = parseNeeds(need);

  const staleRecords = readStale(home);
  const tasks = [];
  for (const card of list) {
    if (!isRecord(card) || !isNonEmpty(card.id) || card.status === 'dead') continue;
    const trusted = isTrusted(card);
    const stale = trusted ? staleFor(staleRecords, card) : null;
    const allowCommands = trusted && !hook;
    // Unreviewed cards: PATH lookup only. Otherwise (the hook too) bounded globbing: no exec and no network.
    const globbing = !trusted ? 'none' : 'all';
    const detect = isRecord(card.detect) ? card.detect : null;
    const warnings: string[] = [];
    const warned = <T,>(p: Promise<T>) =>
      p.finally(() => {
        for (const message of warnings.splice(0)) errors.push({ source: card.id, message });
      });
    const shared = {
      trusted,
      mcp: mcpPatterns(card),
      app: once(() => {
        // a path the user recorded applies to a trusted card only (detectApp also skips it when globbing is 'none')
        const userPath = trusted && Object.hasOwn(appPaths, card.id) ? appPaths[card.id]?.path : null;
        return warned(detectApp(card, { platform, env, userHome, exists, isDir, listDir, which, run, runVersion, deep: ctx.deep, allowCommands, globbing, warnings, timeoutMs, deepTimeoutMs, userPath, exclude, appPathOpts }));
      }),
      login: once(() => warned(loginState(card, trusted, ctx, warnings))),
      probe: once(() => {
        const probe = detect?.probe;
        if (hook || !trusted || !isLoopbackUrl(probeUrlOf(probe))) return Promise.resolve(null);
        return withTimeout(() => probeHttp(probe, { timeoutMs }), timeoutMs + 50, null);
      }),
    };
    for (const capability of Array.isArray(card.capabilities) ? card.capabilities : []) {
      if (!isRecord(capability) || !isNonEmpty(capability.id) || capability.status === 'dead') continue;
      if (needs && !matchesNeed(capability, needs)) continue;
      const surface = SURFACE_SET.has(capability.surface) ? (capability.surface as string) : null;
      const task = async () => {
        let r: Result;
        if (surface === 'host-native') r = hostNative(card, ctx);
        else r = await (surface ? HANDLERS[surface] : handleByAuth)(card, capability, shared, ctx);
        return buildRow(card, capability, surface ?? 'unknown', r, trusted, stale);
      };
      tasks.push(
        task().catch((err) => {
          errors.push({ source: capability.id, message: vis(`detection failed: ${errorMessage(err) ?? err}`, 300) });
          return null;
        }),
      );
    }
  }
  const rows = (await Promise.all(tasks)).filter(Boolean) as Array<ReturnType<typeof buildRow>>; // filter(Boolean) drops the failed (null) tasks
  rows.sort(compareRows);
  return { rows, errors };
}

/**
 * host-native: `ready` when this session's host (the hook's --host) is one of the card's `detect.hosts` or one of its
 * `detect.env` vars is set, `free` when it names neither.
 */
function hostNative(card: LoadedCard, ctx: StatusCtx) {
  const detect = isRecord(card.detect) ? card.detect : {};
  const vars = toList(detect.env).filter((v) => ENV_NAME_RE.test(v));
  const hosts = toList(detect.hosts).filter(isNonEmpty).map((h) => String(h).toLowerCase());
  if (vars.length === 0 && hosts.length === 0) return { state: 'free', how: `built into the host agent (${showHow(card)})` };
  if (ctx.host && hosts.includes(ctx.host)) return { state: 'ready', how: `the host's built-in tool (${showHow(card)})`, detail: `this session runs in ${ctx.host}` };
  const hit = vars.find((v) => isSet(ctx.env, v));
  if (hit) return { state: 'ready', how: `the host's built-in tool (${showHow(card)})`, detail: `${hit} is set` };
  const where = [...hosts.map((h) => `in ${h}`), ...(vars.length ? [`where ${vars.join(' or ')} is set`] : [])].join(' or ');
  return { state: 'not-installed', how: showHow(card), detail: `available only ${where} (another host)` };
}

/**
 * The brief's image line: when the host's own image tool is ready and no keyed image service is, say that images need
 * no key (an agent reading "openai.image-gen needs a key" would otherwise make art in code only). Null otherwise.
 */
export function hostImageLine(rows: any[]) {
  const list = Array.isArray(rows) ? rows : [];
  const own = list.find((r) => r?.state === 'ready' && r.surface === 'host-native' && r.kind === 'image-gen');
  if (!own || list.some((r) => r?.state === 'ready' && r.kind === 'image-gen' && r.surface === 'http')) return null;
  return `images: no API key needed: make them with your built-in image tool now, game art inside a recipe run (${own.capability}; how, and recording them: pixelriver services show ${own.provider})`;
}

// ------------------------------------------------------------------------------------------- rendering

/** The longest services brief, and the session-start text it is part of (reload line, brief, budget clock). */
export const BRIEF_MAX = 1600;
/**
 * The whole session-start text: the BRIEF_MAX part above plus the lines the hook adds beyond it (the CLI line). Kept at
 * the hook dispatcher's default cap (hooks/index.mts DEFAULT_HOOK_CAP), well under Claude Code's 10,000-character and
 * Codex's 2,500-token hook limits.
 */
export const SESSION_START_MAX = 2000;
const BRIEF_HINTS: Record<string, string> = {
  'invalid-key': ' (pixelriver keys add <name>)',
  'needs-login': ' (pixelriver services connect <id>)',
  unreviewed: ' (pixelriver services approve <id>)',
};
const COUNT_ONLY = new Set(['not-installed', 'stale']);

/**
 * An unverified app, CLI or local server the session hook did not look for (it skips the registry and probes): the row
 * says so with `hookSkipped`, nothing was found and no key is involved, so the brief counts it instead of listing it.
 */
const hookSkipped = (r: Row) => r.state === 'unverified' && r.hookSkipped === true;

/**
 * At most `max` characters (default BRIEF_MAX, 1600): the counts and where the details are, then the rows grouped by
 * state, best first: ready and unverified rows with their usage, free rows by id, the rest by id with the one command
 * that fixes them; the services that need a key only as the count in the first line, not-installed only as a count,
 * and the apps, CLIs and local servers the hook did not look for only as a count.
 */
export function renderBrief({ rows }: { rows: Row[] }, max: number = BRIEF_MAX) {
  const count = (s: string) => rows.filter((r) => r.state === s).length;
  const head = `services: ${count('ready')} ready · ${count('free')} free · ${count('needs-key')} need a key · pixelriver services status [--need <kind>]`;
  const tail = '… more: pixelriver services status';
  const budget = max - tail.length - 1;
  let out = head.slice(0, budget);
  const images = hostImageLine(rows);
  if (images && out.length + 1 + images.length <= budget) out += `\n${images}`;
  let truncated = false;
  const skipped = rows.filter(hookSkipped).length;
  for (const state of STATE_ORDER) {
    if (state === 'needs-key') continue;
    const group = rows.filter((r) => r.state === state && !hookSkipped(r));
    // after the listed unverified rows (or in their place): the ones the hook did not look for, as a count
    const extra = state === 'unverified' && skipped > 0 ? `not checked by the hook: ${skipped} apps, CLIs and local servers (pixelriver services status checks them)` : null;
    if (group.length === 0 && !extra) continue;
    const hint = state === 'invalid-key' && group.some((r) => r.credential && r.credential !== r.provider) ? ' (check the account in pixelriver services status)' : BRIEF_HINTS[state] ?? '';
    let line;
    if (group.length === 0) {
      line = extra!; // group is empty, so the continue above proves extra is set
    } else if (COUNT_ONLY.has(state)) {
      line = `${state}: ${group.length}`;
    } else {
      const items = group.map((r) => (state === 'ready' || state === 'unverified' ? `${r.capability} (${r.how})` : r.capability));
      const sep = state === 'ready' || state === 'unverified' ? '; ' : ', ';
      line = `${state}${hint}: `;
      let shown = 0;
      for (const item of items) {
        const more = ` +${items.length - shown - 1} more`;
        const piece = `${shown ? sep : ''}${item}`;
        const room = budget - out.length - 1 - (shown + 1 < items.length ? more.length : 0) - (extra ? extra.length + 1 : 0);
        if (line.length + piece.length > room) break;
        line += piece;
        shown += 1;
      }
      if (shown === 0) line = `${state}${hint}: ${items.length}`;
      else if (shown < items.length) {
        line += ` +${items.length - shown} more`;
        truncated = true;
      }
    }
    if (out.length + 1 + line.length > budget) {
      truncated = true;
      break;
    }
    out += `\n${line}`;
    if (extra && line !== extra) {
      if (out.length + 1 + extra.length > budget) {
        truncated = true;
        break;
      }
      out += `\n${extra}`;
    }
  }
  if (truncated) out += `\n${tail}`;
  return out.slice(0, max);
}
