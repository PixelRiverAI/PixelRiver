// How PixelRiver finds and starts git, in one place: the finder (findGit), the reduced environment of a read-only call
// (gitEnv), the argv guard (GIT_GUARD, gitArgv), the repository's own content filters (repositoryFiltersOf) and the
// synchronous read-only runner (gitSync). A repository's config can name commands git starts on a read (an fsmonitor
// hook, a signature checker, a textconv or external diff, a clean filter), and a cloned project can put a program
// named git on PATH: every module that calls git takes these from here, so none of that runs. A leaf module: Node
// built-ins and pathutil.mts.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { envGet, isAbsoluteFor } from './services/pathutil.mts';

/**
 * Options before every git subcommand, against two commands a repository's config can make git start on a read:
 * `core.fsmonitor` names one, and `log.showSignature` makes `git log` and `git show` start `gpg.program` for every
 * listed commit that carries a signature.
 */
export const GIT_GUARD = Object.freeze(['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false']);

const WIN = process.platform === 'win32';
const fold = (p: string) => (WIN ? p.toLowerCase() : p);

/** `p` resolved, and its real path when it exists (links, junctions and 8.3 short names resolved), case-folded on Windows. */
function pathForms(p: string) {
  const forms = [fold(path.resolve(p))];
  try {
    const real = fold(realpathSync.native(p));
    if (real !== forms[0]) forms.push(real);
  } catch {
    // missing or unreadable: the plain form only
  }
  return forms;
}

/** Is folder `dir` the folder `root` or inside it (both resolved and case-folded)? */
const within = (dir: string, root: string) => dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const isFsRoot = (dir: string) => path.dirname(dir) === dir;

/**
 * The other work tree a `.git` FILE ties this one to: a linked worktree's main work tree (`gitdir:
 * <main>/.git/worktrees/<n>`, whose `commondir` names the common git directory) or a submodule's superproject
 * (`gitdir: <super>/.git/modules/<n>`). Null for a `.git` folder or anything unreadable. A planted file can only add
 * a folder to skip.
 */
function linkedWorkTree(gitFile: string): string | null {
  let text;
  try {
    text = readFileSync(gitFile, 'utf8');
  } catch {
    return null; // a .git folder (EISDIR), or unreadable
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
    if (isFsRoot(dir)) return null;
  }
}

/**
 * The folders whose PATH entries never give git: the project folder itself, every git work tree that holds it and,
 * for a linked worktree or a submodule, the main repository's or the superproject's work tree: what a cloned
 * repository controls. A work tree that is the user's home folder or above it is not listed (a home folder kept in
 * git would hide every user-wide install); the project folder always is. A file-system root is never listed.
 */
export function gitUntrustedRoots(projectRoot: string, { userHome = os.homedir() }: { userHome?: string } = {}): string[] {
  const start = path.resolve(projectRoot);
  const home = typeof userHome === 'string' && userHome ? pathForms(userHome) : [];
  const aboveHome = (dir: string) => pathForms(dir).some((r) => home.some((h) => within(h, r)));
  const roots = isFsRoot(start) ? [] : [start];
  for (let dir = start; ; dir = path.dirname(dir)) {
    const dotGit = path.join(dir, '.git');
    if (existsSync(dotGit)) {
      for (const tree of [dir, linkedWorkTree(dotGit)]) {
        if (tree && !isFsRoot(tree) && !aboveHome(tree) && !roots.includes(tree)) roots.push(tree);
      }
    }
    if (isFsRoot(dir)) break;
  }
  return roots;
}

/** Lookups that found git: project folder, PATH and extra exclusions → the file (checked again on every use). */
const found = new Map();

/** A regular file, and off Windows one this user may execute (what a shell would run from PATH). */
function isProgram(file: string) {
  try {
    if (!statSync(file).isFile()) return false;
    if (!WIN) accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The absolute path of git on PATH, or null when there is none. Only PATH entries that name a folder by a local
 * absolute path are searched (never a relative entry, a drive-relative one or a UNC share), and never a folder that
 * is one of gitUntrustedRoots(projectRoot) or `exclude`, or inside one (also through links and junctions): a cloned
 * repository must not plant a git. On Windows only a `git.exe` counts (no batch file or script); elsewhere a regular
 * file named `git` that this user may execute.
 * @param projectRoot the project folder (or the folder the call runs in)
 * @param [opts] more folders whose PATH entries are skipped
 */
export function findGit(projectRoot: string, env: Record<string, string | undefined> = process.env, { exclude = [] }: { exclude?: readonly string[] } = {}): string | null {
  const pathVar = String(envGet(env, 'PATH') ?? '');
  const key = [fold(path.resolve(projectRoot)), pathVar, ...exclude].join('\0');
  const hit = found.get(key);
  if (hit && isProgram(hit)) return hit;
  const roots = [...gitUntrustedRoots(projectRoot), ...exclude].flatMap(pathForms);
  for (const entry of pathVar.split(WIN ? ';' : ':')) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!isAbsoluteFor(process.platform, dir)) continue;
    if (pathForms(dir).some((d) => roots.some((r) => within(d, r)))) continue;
    const file = path.join(dir, WIN ? 'git.exe' : 'git');
    if (isProgram(file)) {
      found.set(key, file);
      return file;
    }
  }
  found.delete(key);
  return null;
}

/** The variables a read-only git call keeps: where to find programs, the user's folders and config, and the locale. */
const KEEP_ENV_RE = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|USER|USERNAME|LANG|LC_\w+|XDG_CONFIG_HOME|GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|CONFIG_NOSYSTEM|CONFIG_GLOBAL|CONFIG_SYSTEM|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+))$/i;

/**
 * The environment of a read-only git call: no keys, no pager or prompt, and no optional lock (`git status` would
 * otherwise take index.lock to refresh the index while a commit runs). Of git's own variables only those that say
 * which repository, index and config to read are kept (a run inside a git hook sets them); credentials, askpass
 * helpers, external diff commands and any other spelling of the three set here are not.
 */
export function gitEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out = Object.fromEntries(Object.entries(env ?? {}).filter(([k, v]) => typeof v === 'string' && KEEP_ENV_RE.test(k)));
  return { ...out, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0' };
}

/**
 * The argv of a read-only git call: paths unquoted, no fsmonitor hook and no signature check (GIT_GUARD); a call that
 * reads a diff or a blob (`log`, whose `-p`, `-S` and `-G` read diffs, `show`, `diff`, `blame`) runs no textconv
 * filter or external diff command either. Each name in `filters` is a content filter (`filter.<name>.clean`, with a
 * .gitattributes line) whose commands are switched off: git would run them on work tree files it compares (`diff`,
 * `status`, `blame`). `literalPaths`: every pathspec is a literal path (`--literal-pathspecs`: a file named
 * "a[1].ts" is that file, not a glob).
 * @param args the subcommand and its arguments
 * @param [filters] the filter names to switch off (repositoryFilters)
 */
export function gitArgv(args: string[], filters: readonly string[] = [], { literalPaths = false }: { literalPaths?: boolean } = {}): string[] {
  const [sub, ...rest] = args;
  const patch = sub === 'log' || sub === 'show' || sub === 'diff';
  const guard = patch ? ['--no-ext-diff', '--no-textconv'] : sub === 'blame' ? ['--no-textconv'] : [];
  const off = filters.flatMap((name) => ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((key) => ['-c', `filter.${name}.${key}`]));
  return ['-c', 'core.quotepath=off', ...GIT_GUARD, ...off, ...(literalPaths ? ['--literal-pathspecs'] : []), sub, ...guard, ...rest];
}

/** A filter command Git LFS installs: it runs the git-lfs program found like git itself, never a file of the project. */
const LFS_FILTER_RE = /^git-lfs (?:clean|smudge|filter-process)(?: --skip)?(?: -- %f)?$/;

/**
 * The content filters to switch off, from the output of `git config --show-scope -z --get-regexp ^filter\.`
 * (`<scope>\0<key>\n<value>\0` per entry): the names whose clean, smudge or process command comes from the
 * repository's own config (.git/config, a file it includes, the work tree's config) and is not Git LFS's. The user's
 * and the system's filters stay. Null when a name cannot be written as a `-c` key (it holds "=" or a line break).
 */
export function repositoryFilters(listing: string): string[] | null {
  const cells = String(listing).split('\0');
  const names = new Set<string>();
  for (let i = 0; i + 1 < cells.length; i += 2) {
    const scope = cells[i];
    const cut = cells[i + 1].indexOf('\n');
    const key = cut < 0 ? cells[i + 1] : cells[i + 1].slice(0, cut);
    const value = cut < 0 ? '' : cells[i + 1].slice(cut + 1);
    const m = /^filter\.([\s\S]+)\.(clean|smudge|process)$/i.exec(key);
    if (!m || (scope !== 'local' && scope !== 'worktree') || LFS_FILTER_RE.test(value.trim())) continue;
    if (/[=\r\n]/.test(m[1])) return null;
    names.add(m[1]);
  }
  return [...names];
}

/**
 * One synchronous read-only git call: gitArgv (with `filters` switched off, and `literalPaths`), gitEnv, no shell, no
 * window, a timeout. The spawnSync result: `error` is set when git could not start, timed out or printed more than
 * `maxBuffer`; `status` is its exit code.
 * @param git the absolute path findGit gave
 * @param args the subcommand and its arguments
 */
export function gitSync(git: string, cwd: string, args: string[], { env = process.env, timeout = 5000, maxBuffer = 8 * 1024 * 1024, filters = [], literalPaths = false, input = undefined }: { env?: Record<string, string | undefined>; timeout?: number; maxBuffer?: number; filters?: readonly string[]; literalPaths?: boolean; input?: string } = {}) {
  return spawnSync(git, gitArgv(args, filters, { literalPaths }), { cwd, encoding: 'utf8', shell: false, windowsHide: true, timeout, maxBuffer, env: gitEnv(env), ...(input === undefined ? {} : { input }) });
}

/** Folder → the filters its repository's config names (repositoryFilters), or null when git could not list them. */
const folderFilters = new Map();

/**
 * The content filters the repository's own config names for the folder `cwd` (repositoryFilters), asked once per
 * folder and process; [] when none is configured (also outside a repository), null when git could not list them or a
 * name cannot be switched off: a caller then makes no call that compares work tree files. A git older than 2.26 has
 * no `--show-scope` (exit 129, a usage error): its repository scopes are listed one by one (scopeFilters).
 * @param [run] the runner (tests)
 */
export function repositoryFiltersOf(cwd: string, git: string, env: Record<string, string | undefined> = process.env, run: typeof gitSync = gitSync): string[] | null {
  const root = path.resolve(cwd);
  if (!folderFilters.has(root)) {
    const r = run(git, root, ['config', '--show-scope', ...FILTER_LISTING], { env });
    // exit 1 with nothing printed: no filter is configured
    const all = r.error ? null : r.status === 0 ? repositoryFilters(r.stdout) : r.status === 1 && !r.stdout ? [] : null;
    folderFilters.set(root, all === null && !r.error && r.status === 129 ? scopeFilters(root, git, env, run) : all);
  }
  return folderFilters.get(root);
}

const FILTER_LISTING = Object.freeze(['--includes', '-z', '--get-regexp', '^filter\\.']);

/**
 * repositoryFiltersOf for a git without `--show-scope`: the `--local` and the `--worktree` listing (`<key>\n<value>\0`
 * per entry), each read as that scope's. Exit 1 with nothing printed is a scope with no filter; `--local` outside a
 * repository (exit 128, git says so) is none either; a git that does not know `--worktree` (before 2.20, exit 129)
 * has no worktree scope. Anything else: null.
 */
function scopeFilters(root: string, git: string, env: Record<string, string | undefined>, run: typeof gitSync): string[] | null {
  let listing = '';
  for (const scope of ['local', 'worktree']) {
    const r = run(git, root, ['config', `--${scope}`, ...FILTER_LISTING], { env });
    if (r.error) return null;
    if (r.status === 0) listing += String(r.stdout).split('\0').filter(Boolean).map((entry) => `${scope}\0${entry}\0`).join('');
    else if (r.status === 1 && !r.stdout) continue;
    else if (scope === 'local' && r.status === 128 && /can only be used inside a git repository/i.test(String(r.stderr))) return [];
    else if (scope === 'worktree' && r.status === 129) continue;
    else return null;
  }
  return repositoryFilters(listing);
}
