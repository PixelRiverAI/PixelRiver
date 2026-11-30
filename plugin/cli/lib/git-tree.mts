// Git plumbing for the staged-snapshot gate (tracks): the gate builds and tests the staged tree in a snapshot, and
// commits that exact tree through a private index on top of whatever HEAD is at commit time. So another track's
// unstaged edits never reach the gate, a commit never takes another track's staged work by accident, and a commit that
// landed while the gate ran is never undone.
//   indexState   the real index as a tree (git write-tree on a copy of it), HEAD, and what is staged against HEAD;
//   buildTree    a tree from a base tree plus changes, in a private index (GIT_INDEX_FILE), never the user's;
//   materialize  a tree's files checked out under .pixelriver/snapshots/<tree16>/ (reused by tree; KEEP_SNAPSHOTS kept);
//   commitTree   under .pixelriver/locks/gate-commit, the tree's changes since the gate's HEAD applied to the HEAD now, and
//                `git commit -F -` with the private index, so the user's pre-commit and commit-msg hooks still run.
// Every git call runs without a shell (proc.mts runProcess), in the repository's top folder, git found by
// git-exec.mts findGit (never a git inside the project), and with GIT_GUARD: the fsmonitor command a repository's
// config names is never started. A call whose stdout is read (git) may print up to GIT_MAX_CAPTURE and fails past it;
// `git commit` (gitCommit) is judged by its exit code alone, whatever its hooks print.
import type { Dirent } from 'node:fs';
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { errorCode, errorMessage } from './guards.mts';
import { runProcess } from './proc.mts';
import { GIT_GUARD } from './git-exec.mts';
import { indexSignature } from './git-index.mts';
import { linkBelowScratch } from './paths.mts';
import { ensureLocalDir } from './build-cache.mts';
import { processState } from './serve.mts';

export const SNAPSHOT_DIR = path.join('.pixelriver', 'snapshots');
/** Written last into a finished snapshot: one without it is half-written and is checked out again. */
export const SNAPSHOT_MARK = '.pixelriver-snapshot.json';
/** Snapshots kept (the newest), and the age under which none is pruned. */
export const KEEP_SNAPSHOTS = 3;
const SNAPSHOT_PRUNE_MS = 30 * 60_000;
export const COMMIT_LOCK = path.join('.pixelriver', 'locks', 'gate-commit');
/** A commit lock older than this is a crashed run's (a pre-commit hook may run the whole gate: 10 min). */
export const COMMIT_LOCK_STALE_MS = 15 * 60_000;
const GIT_TIMEOUT_MS = 10 * 60_000;
/**
 * The most stdout (characters) one git call whose output is read may give (an index of many thousand paths, a long
 * diff): past it the call fails.
 */
export const GIT_MAX_CAPTURE = 256 * 1024 * 1024;

/**
 * One git call whose stdout the caller reads, with GIT_GUARD before the subcommand (no fsmonitor command of the
 * repository's config starts). `index`: a private index file (GIT_INDEX_FILE) instead of the user's. `maxCapture`:
 * the most stdout it may give (completeOutput).
 */
export async function git(bin: string, args: string[], { cwd, env = process.env, input, index = null, timeoutMs = GIT_TIMEOUT_MS, maxCapture = GIT_MAX_CAPTURE }: { cwd: string; env?: Record<string, string | undefined>; input?: string; index?: string | null; timeoutMs?: number; maxCapture?: number }) {
  const e = index ? { ...env, GIT_INDEX_FILE: index } : env;
  return completeOutput(await runProcess({ cmd: bin, args: [...GIT_GUARD, ...args], cwd, env: e, input, timeoutMs, maxCapture }), maxCapture);
}

/**
 * `git commit` with the message on stdin, judged by its exit code alone: its output is never parsed, so what the
 * hooks print (kept up to runProcess's default limit, for the failure text) never turns a commit that landed into a
 * failure. The repository's hooks run; its fsmonitor command does not (GIT_GUARD).
 * @param args  what follows `commit -F -`
 */
export function gitCommit(bin: string, args: string[], { cwd, env = process.env, input, index = null, timeoutMs = GIT_TIMEOUT_MS }: { cwd: string; env?: Record<string, string | undefined>; input: string; index?: string | null; timeoutMs?: number }) {
  const e = index ? { ...env, GIT_INDEX_FILE: index } : env;
  return runProcess({ cmd: bin, args: [...GIT_GUARD, 'commit', '-F', '-', ...args], cwd, env: e, input, timeoutMs });
}

/** A capture limit in words: "256 MB", "64 KB", "100 characters". */
const capText = (n: number) => (n >= 1024 * 1024 ? `${Math.round(n / 1024 / 1024)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} characters`);

/**
 * A git result whose stdout was cut at `maxCapture` (runProcess `truncated`, with stdout filled to the limit) as a
 * failure: a cut list of paths or a cut diff is never read as the whole. A run whose stderr alone was cut stays as it
 * is: its stdout is whole.
 */
export function completeOutput<R extends { code: number | null; stdout: string; stderr: string; truncated?: boolean }>(r: R, maxCapture: number = GIT_MAX_CAPTURE): R {
  if (!r.truncated || r.stdout.length < maxCapture) return r;
  return { ...r, code: r.code === 0 || r.code === null ? 1 : r.code, stderr: `its output passed ${capText(maxCapture)} and was cut, so it is not read${r.stderr ? ` | ${r.stderr.slice(0, 2000)}` : ''}` };
}

/** The first lines of git's complaint, as one line. */
export function gitSays(r: { code: number | null; stdout: string; stderr: string; error?: string | null }) {
  const lines = String(r.stderr || r.stdout || r.error || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.slice(0, 3).join(' | ') || `exit ${r.code}`;
}

class GitError extends Error {}

async function must(bin: string, args: string[], o: Parameters<typeof git>[2]) {
  const r = await git(bin, args, o);
  if (r.code !== 0) throw new GitError(`git ${args[0]} failed: ${gitSays(r)}`);
  return r.stdout;
}

const emptyTrees = new Map<string, string>();
/**
 * The empty tree's id in the repository at `cwd`, by its object format (sha1 or sha256), asked once per folder.
 */
export async function emptyTreeOf({ bin, cwd, env = process.env }: { bin: string; cwd: string; env?: Record<string, string | undefined> }) {
  const key = path.resolve(cwd);
  if (!emptyTrees.has(key)) {
    const id = (await must(bin, ['hash-object', '-t', 'tree', '--stdin'], { cwd, env, input: '' })).trim();
    if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(id)) throw new GitError(`git hash-object gave no object id for the empty tree (${id.slice(0, 80)})`);
    emptyTrees.set(key, id);
  }
  return emptyTrees.get(key) as string;
}

/** A fresh private index file name under .pixelriver/gate/ of `root`. */
export function privateIndex(root: string) {
  ensureLocalDir(root); // .pixelriver/ stays git-ignored: a snapshot or a private index there is never staged by `git add -A`
  const dir = path.join(root, '.pixelriver', 'gate');
  mkdirSync(dir, { recursive: true });
  return path.join(dir, `index-${process.pid}-${randomBytes(4).toString('hex')}`);
}

const dropFile = (f: string) => {
  for (const x of [f, `${f}.lock`]) {
    try {
      unlinkSync(x);
    } catch {
      // not there
    }
  }
};

/**
 * Where the repository is: its top folder, the project's prefix in it ('' or 'games/x/'), and the real index file.
 */
export async function repoOf({ bin, root, env = process.env }: { bin: string; root: string; env?: Record<string, string | undefined> }) {
  const out = await must(bin, ['rev-parse', '--show-toplevel', '--show-prefix', '--git-path', 'index'], { cwd: root, env });
  const [top = '', prefix = '', index = ''] = out.split(/\r?\n/).map((l) => l.trim());
  return { top: path.resolve(top), prefix, indexFile: path.resolve(root, index) };
}

/** HEAD's commit id, or null on an unborn branch. */
export async function headOf({ bin, cwd, env = process.env }: { bin: string; cwd: string; env?: Record<string, string | undefined> }) {
  const r = await git(bin, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], { cwd, env });
  const sha = r.stdout.trim();
  return r.code === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
}

/** A commit's tree id. */
const treeOfCommit = async (bin: string, cwd: string, env: Record<string, string | undefined>, commit: string | null) => (commit ? (await must(bin, ['rev-parse', `${commit}^{tree}`], { cwd, env })).trim() : emptyTreeOf({ bin, cwd, env }));

/**
 * The entries that differ between two trees (or commits), repository-relative: { path, status: 'A'|'M'|'D'|'T',
 * mode, sha } with the `to` side's mode and blob (a deletion: mode '000000'). No rename detection: a rename is a
 * deletion and an addition, which is what an index takes.
 */
export async function treeChanges({ bin, cwd, env = process.env, from, to, paths = [] }: { bin: string; cwd: string; env?: Record<string, string | undefined>; from: string | null; to: string; paths?: string[] }) {
  const out = await must(bin, ['diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', from ?? (await emptyTreeOf({ bin, cwd, env })), to, ...(paths.length ? ['--', ...paths] : [])], { cwd, env });
  const parts = out.split('\0');
  const changes = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(parts[i]);
    if (!m) continue;
    changes.push({ path: parts[i + 1], status: m[5], mode: m[2], sha: m[4], fromMode: m[1], fromSha: m[3] });
  }
  return changes;
}

/**
 * A tree: `base` (a tree or commit, null for empty) with `changes` applied ({ path, mode, sha }; mode '000000' removes
 * the path), built in a private index that is deleted after.
 */
export async function buildTree({ bin, root, cwd, env = process.env, base, changes }: { bin: string; root: string; cwd: string; env?: Record<string, string | undefined>; base: string | null; changes: Array<{ path: string; mode: string; sha: string }> }) {
  const index = privateIndex(root);
  try {
    const empty = await emptyTreeOf({ bin, cwd, env });
    await must(bin, ['read-tree', base ?? empty], { cwd, env, index });
    if (changes.length) {
      const nullId = '0'.repeat(empty.length);
      const info = changes.map((c) => (c.mode === '000000' ? `0 ${nullId}\t${c.path}` : `${c.mode} ${c.sha}\t${c.path}`)).join('\0');
      await must(bin, ['update-index', '-z', '--index-info'], { cwd, env, index, input: `${info}\0` });
    }
    return (await must(bin, ['write-tree'], { cwd, env, index })).trim();
  } finally {
    dropFile(index);
  }
}

/**
 * The real index now: its tree, HEAD, and the staged entries against HEAD (repository-relative), plus how many tracked
 * files have unstaged edits. git write-tree takes the index's lock and rewrites its cache-tree, so it runs on a private
 * copy of the index: another git command holding index.lock never fails it, and the user's index is never written.
 */
export async function indexState({ bin, root, env = process.env }: { bin: string; root: string; env?: Record<string, string | undefined> }) {
  const repo = await repoOf({ bin, root, env });
  const cwd = repo.top;
  const head = await headOf({ bin, cwd, env });
  // the staged state's signature around the copy: the same both times, it is the tree's (else unknown)
  const sigBefore = indexSignature(repo.indexFile);
  const tree = await writeIndexTree({ bin, root, cwd, env, indexFile: repo.indexFile });
  const sigAfter = indexSignature(repo.indexFile);
  const staged = await treeChanges({ bin, cwd, env, from: head, to: tree });
  const unstagedOut = await git(bin, ['diff', '--name-only', '-z', '--no-relative'], { cwd, env });
  const unstaged = unstagedOut.code === 0 ? unstagedOut.stdout.split('\0').filter(Boolean) : [];
  // a new file the staged code imports but nobody staged: the snapshot has no such file (the gate says so)
  const untrackedOut = await git(bin, ['ls-files', '--others', '--exclude-standard', '-z', '--full-name', '--', repo.prefix ? `:/${repo.prefix}` : ':/'], { cwd, env });
  const untracked = untrackedOut.code === 0 ? untrackedOut.stdout.split('\0').filter(Boolean).slice(0, 5000) : [];
  let indexMtimeMs = null;
  try {
    indexMtimeMs = statSync(repo.indexFile).mtimeMs;
  } catch {
    indexMtimeMs = null;
  }
  return { ...repo, head, tree, staged, unstaged, untracked, indexMtimeMs, indexSig: sigBefore && sigBefore === sigAfter ? sigBefore : null };
}

/** The real index as a tree, written from a private copy of it (the user's index is never locked or written). */
async function writeIndexTree({ bin, root, cwd, env, indexFile }: { bin: string; root: string; cwd: string; env: Record<string, string | undefined>; indexFile: string }) {
  const copy = privateIndex(root);
  try {
    try {
      copyFileSync(indexFile, copy);
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') throw err; // no index yet (nothing ever staged): write-tree gives the empty tree
    }
    return (await must(bin, ['write-tree'], { cwd, env, index: copy })).trim();
  } finally {
    dropFile(copy);
  }
}

/**
 * What is staged now, cheaply: the real index as a tree and HEAD (no lists of staged, unstaged or untracked paths).
 * The working-tree gate takes it when it starts, so its commit holds what was staged then (scenario.mts).
 */
export async function indexTree({ bin, root, env = process.env }: { bin: string; root: string; env?: Record<string, string | undefined> }) {
  const repo = await repoOf({ bin, root, env });
  const head = await headOf({ bin, cwd: repo.top, env });
  const tree = await writeIndexTree({ bin, root, cwd: repo.top, env, indexFile: repo.indexFile });
  return { top: repo.top, prefix: repo.prefix, head, tree };
}

/** The total size (bytes) and count of the files under `dir`. */
function treeSize(dir: string) {
  let bytes = 0;
  let files = 0;
  const walk = (d: string): void => {
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile()) {
        files += 1;
        try {
          bytes += statSync(abs).size;
        } catch {
          // gone
        }
      }
    }
  };
  walk(dir);
  return { bytes, files };
}

/**
 * A tree's files checked out under <root>/.pixelriver/snapshots/<tree16>/ (its project part only, when the project is a
 * folder of a larger repository: `prefix`). Reused when that tree's snapshot is complete. git checkout-index applies the
 * repository's attributes (line ends, filters) as a checkout does.
 */
export async function materialize({ bin, root, cwd, env = process.env, tree, prefix = '', now = new Date() }: { bin: string; root: string; cwd: string; env?: Record<string, string | undefined>; tree: string; prefix?: string; now?: Date }): Promise<{ dir: string; projectDir: string; reused: boolean; files: number; bytes: number; ms: number }> {
  const dir = path.join(root, SNAPSHOT_DIR, tree.slice(0, 16));
  const projectDir = prefix ? path.join(dir, prefix.replace(/[\\/]+$/, '')) : dir;
  const mark = path.join(dir, SNAPSHOT_MARK);
  const t0 = Date.now();
  if (existsSync(mark)) {
    try {
      const m = JSON.parse(readFileSync(mark, 'utf8'));
      if (m?.tree === tree) {
        writeFileSync(mark, JSON.stringify({ ...m, usedAt: now.toISOString() }));
        return { dir, projectDir, reused: true, files: m.files ?? 0, bytes: m.bytes ?? 0, ms: Date.now() - t0 };
      }
    } catch {
      // a damaged mark: check it out again
    }
  }
  ensureLocalDir(root); // .pixelriver/ stays git-ignored: a snapshot or a private index there is never staged by `git add -A`
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  mkdirSync(dir, { recursive: true });
  const index = privateIndex(root);
  try {
    await must(bin, ['read-tree', tree], { cwd, env, index });
    const target = `${dir}${path.sep}`;
    if (prefix) {
      const list = await must(bin, ['ls-files', '-z', '--', prefix], { cwd, env, index });
      await must(bin, ['checkout-index', '-f', '-z', '--stdin', `--prefix=${target}`], { cwd, env, index, input: list });
    } else {
      await must(bin, ['checkout-index', '-a', '-f', `--prefix=${target}`], { cwd, env, index });
    }
  } finally {
    dropFile(index);
  }
  const { bytes, files } = treeSize(dir);
  writeFileSync(mark, JSON.stringify({ tree, at: now.toISOString(), usedAt: now.toISOString(), files, bytes, ...(prefix ? { prefix } : {}) }));
  return { dir, projectDir, reused: false, files, bytes, ms: Date.now() - t0 };
}

/**
 * Remove old snapshots: keep the newest `keep` (by last use) and every one used within SNAPSHOT_PRUNE_MS, and never
 * `except`. A snapshot holds only checked-out files and the gate's own .pixelriver and node_modules/.vite (no links), so a
 * recursive remove stays inside it. `beforeRemove(dir)` runs first on each one removed (and on its project folder): the
 * staged gate stops a dev server a killed run left serving from it, which on Windows keeps the folder in use.
 * @returns the folders removed
 */
export function pruneSnapshots(root: string, { keep = KEEP_SNAPSHOTS, now = Date.now(), except = [], beforeRemove = null }: { keep?: number; now?: number; except?: string[]; beforeRemove?: ((dir: string) => void) | null } = {}): string[] {
  const base = path.join(root, SNAPSHOT_DIR);
  if (linkBelowScratch(base)) return []; // a linked snapshots folder: never delete through it
  let names: string[] = [];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name);
  } catch {
    return [];
  }
  const used = (name: string) => {
    try {
      const m = JSON.parse(readFileSync(path.join(base, name, SNAPSHOT_MARK), 'utf8'));
      return Date.parse(m.usedAt ?? m.at) || 0;
    } catch {
      try {
        return statSync(path.join(base, name)).mtimeMs;
      } catch {
        return 0;
      }
    }
  };
  const keepSet = new Set(except.map((d) => path.basename(d)));
  const sorted = names.map((n) => ({ n, t: used(n) })).sort((a, b) => b.t - a.t);
  const removed: string[] = [];
  sorted.forEach(({ n, t }, i) => {
    if (i < keep || keepSet.has(n) || now - t < SNAPSHOT_PRUNE_MS) return;
    if (beforeRemove) {
      let prefix = '';
      try {
        prefix = String(JSON.parse(readFileSync(path.join(base, n, SNAPSHOT_MARK), 'utf8'))?.prefix ?? '');
      } catch {
        prefix = '';
      }
      const dirs = [path.join(base, n), ...(prefix ? [path.join(base, n, prefix.replace(/[\\/]+$/, ''))] : [])];
      for (const dir of dirs) {
        try {
          beforeRemove(dir);
        } catch {
          // best effort
        }
      }
    }
    try {
      rmSync(path.join(base, n), { recursive: true, force: true, maxRetries: 3 });
      removed.push(n);
    } catch {
      // in use (Windows): the next prune
    }
  });
  return removed;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The token in a commit lock file, or null (none, unreadable, or a lock without one). */
const lockToken = (file: string) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))?.token ?? null;
  } catch {
    return null;
  }
};

/**
 * Take over a stale commit lock whose token was `seen`: it is moved aside (atomic, so of several waiters one moves it)
 * and removed. When what was moved is not that lock (another waiter took it over and made its own lock meanwhile), it
 * is put back, never over a lock that is there again: by a hard link, or where the file system has none (exFAT, FAT32,
 * some network shares) by writing its content exclusively; the copy moved aside is removed only once the lock is back
 * or another lock is in its place. `fsx` (tests): the fs calls.
 * @returns true when a lock file was moved away (the next pass may create the lock), false when it could not
 *   be moved (released meanwhile, or a folder or file this user cannot change)
 */
export function takeOverLock(file: string, seen: string | null, token: string, fsx = { renameSync, linkSync, readFileSync, writeFileSync, unlinkSync }): boolean {
  const aside = `${file}.stale-${token}`;
  try {
    fsx.renameSync(file, aside);
  } catch {
    return false;
  }
  if (lockToken(aside) !== seen) {
    try {
      fsx.linkSync(aside, file);
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') {
        try {
          fsx.writeFileSync(file, fsx.readFileSync(aside), { flag: 'wx' });
        } catch (again) {
          if (errorCode(again) !== 'EEXIST') return true; // not put back: its content stays in the aside file
        }
      }
    }
  }
  try {
    fsx.unlinkSync(aside);
  } catch {
    // gone
  }
  return true;
}

/** The `code` of a thrown fs error (EEXIST, ENOENT …), or undefined. */
const errCode = (err: unknown) => (typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined);

/** What a commit lock file says about its holder: the token, and the pid with its process start time when recorded. */
function lockHolder(file: string): { token: string | null; pid: number | null; startedAt: number | null } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { token: null, pid: null, startedAt: null };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { token: null, pid: null, startedAt: null };
  const v = raw as Record<string, unknown>;
  return {
    token: typeof v.token === 'string' ? v.token : null,
    pid: typeof v.pid === 'number' && Number.isInteger(v.pid) && v.pid > 0 ? v.pid : null,
    startedAt: typeof v.startedAt === 'number' && Number.isFinite(v.startedAt) ? v.startedAt : null,
  };
}

/** How long the wait goes before it first says so, and then how often it says so again. */
export const COMMIT_WAIT_NOTICE_MS = 3000;
export const COMMIT_WAIT_REPEAT_MS = 15_000;
/** How often a waiter asks again whether the holder's process is still there (one ps or PowerShell call). */
const HOLDER_RECHECK_MS = 5000;

/**
 * Run `fn` holding the gate-commit lock (a file created exclusively, with a random token, this process's pid, its
 * process start time and the time). A lock whose holder is provably gone (its pid now names no process, or a later one:
 * processState compares the recorded start time, never a bare pid) is taken over at once; one older than
 * COMMIT_LOCK_STALE_MS (a crashed run's, or one from before the start time was recorded) too (takeOverLock). On release
 * the lock is removed only while it still holds this run's token. Waits up to `waitMs` for another gate's commit, and
 * for a stale lock that cannot be moved away, and says so on `stderr` after COMMIT_WAIT_NOTICE_MS and then every
 * COMMIT_WAIT_REPEAT_MS, so a wait never reads as a hang. `takeOver`, `holderState` and `stderr` (tests): takeOverLock,
 * processState (serve.mts) and process.stderr.
 * @template T
 */
export async function withCommitLock<T>(root: string, fn: () => Promise<T>, { waitMs = COMMIT_LOCK_STALE_MS, takeOver = takeOverLock, holderState = (pid, startedAt) => processState(pid, startedAt, {}), stderr = process.stderr }: { waitMs?: number; takeOver?: typeof takeOverLock; holderState?: (pid: number, startedAt: number) => 'same' | 'gone' | 'unknown'; stderr?: { write(s: string): unknown } } = {}): Promise<T> {
  const file = path.join(root, COMMIT_LOCK);
  mkdirSync(path.dirname(file), { recursive: true });
  const token = randomBytes(8).toString('hex');
  const t0 = Date.now();
  const until = t0 + waitMs;
  let nextNotice = t0 + COMMIT_WAIT_NOTICE_MS;
  // the holder last checked (its token) and when: a live holder is asked again only every HOLDER_RECHECK_MS
  let checked: { token: string | null; at: number } | null = null;
  for (;;) {
    try {
      writeFileSync(file, JSON.stringify({ token, pid: process.pid, startedAt: performance.timeOrigin, at: new Date().toISOString() }), { flag: 'wx' });
      break;
    } catch (err) {
      if (errCode(err) !== 'EEXIST') throw err;
      let age = 0;
      const holder = lockHolder(file);
      const seen = holder.token;
      try {
        age = Date.now() - statSync(file).mtimeMs;
      } catch {
        continue; // released meanwhile
      }
      // a stale lock that cannot be moved away (a read-only folder, another user's file) is waited for like a live one
      if (age > COMMIT_LOCK_STALE_MS && takeOver(file, seen, token)) continue;
      // a holder that is provably gone (killed during its commit) is not waited for
      if (holder.pid !== null && holder.startedAt !== null && (!checked || checked.token !== seen || Date.now() - checked.at >= HOLDER_RECHECK_MS)) {
        checked = { token: seen, at: Date.now() };
        if (holderState(holder.pid, holder.startedAt) === 'gone' && takeOver(file, seen, token)) continue;
      }
      if (Date.now() >= nextNotice) {
        stderr.write(`waiting for another gate's commit (${holder.pid !== null ? `pid ${holder.pid}, ` : ''}${Math.round(age / 1000)} s)\n`);
        nextNotice = Date.now() + COMMIT_WAIT_REPEAT_MS;
      }
      if (Date.now() > until) throw new GitError(`another gate's commit holds ${COMMIT_LOCK.replace(/\\/g, '/')} (for ${Math.round(age / 1000)} s)`);
      await sleep(250);
    }
  }
  try {
    return await fn();
  } finally {
    if (lockToken(file) === token) {
      try {
        unlinkSync(file);
      } catch {
        // gone
      }
    }
  }
}

/**
 * Commit `tree` (a gate's staged tree, taken when HEAD was `baseHead`) on the HEAD there is now, through a private
 * index, so the user's index and its other staged work are untouched. When HEAD moved meanwhile, the tree's changes
 * since baseHead are applied to the new HEAD (the commits that landed are kept, `combinedWith`); a path both changed
 * differently is a conflict and nothing is committed. If HEAD moves after it is read here and before git commit reads
 * it (git commit then takes the newer HEAD as the parent, with this tree), the commit is redone on that HEAD (git
 * commit-tree + a checked update-ref), so it never undoes that commit either.
 */
export async function commitTree({ bin, root, env = process.env, tree, baseHead, message, waitMs }: {
    bin: string; root: string; env?: Record<string, string | undefined>; tree: string; baseHead: string | null;
    message: string; waitMs?: number;
  }): Promise<{ committed: true; sha: string; parent: string | null; combinedWith: Array<{ sha: string; subject: string }>; redone?: boolean } |
{ committed: false; error: string; conflicts?: string[]; combinedWith?: Array<{ sha: string; subject: string }> }> {
  const { top: cwd } = await repoOf({ bin, root, env });
  const body = message.endsWith('\n') ? message : `${message}\n`;
  try {
    return await withCommitLock(root, async () => {
      const cur = await headOf({ bin, cwd, env });
      const onto = await rebaseChanges({ bin, root, cwd, env, tree, baseHead, cur });
      if (!onto.ok) return { committed: false, error: onto.error, conflicts: onto.conflicts, combinedWith: onto.combinedWith };
      if (cur && onto.tree === (await treeOfCommit(bin, cwd, env, cur))) return { committed: false, error: 'nothing to commit: the staged tree is already in HEAD', combinedWith: onto.combinedWith };
      const index = privateIndex(root);
      try {
        await must(bin, ['read-tree', onto.tree], { cwd, env, index });
        const r = await gitCommit(bin, [], { cwd, env, index, input: body });
        if (r.code !== 0) return { committed: false, error: `git commit failed: ${gitSays(r)}`, combinedWith: onto.combinedWith };
      } finally {
        dropFile(index);
      }
      const sha = await headOf({ bin, cwd, env });
      const parent = sha ? (await git(bin, ['rev-parse', '-q', '--verify', `${sha}^1`], { cwd, env })).stdout.trim() || null : null;
      if (!sha) return { committed: false, error: 'git commit ran, but HEAD cannot be read' };
      if (parent === cur) return { committed: true, sha, parent, combinedWith: onto.combinedWith };
      // a commit landed between reading HEAD and git commit reading it: our commit's tree is cur's plus ours, so redo it on that
      const again = await rebaseChanges({ bin, root, cwd, env, tree: onto.tree, baseHead: cur, cur: parent });
      if (!again.ok) return { committed: true, sha, parent, combinedWith: onto.combinedWith, warning: `a commit (${String(parent).slice(0, 7)}) landed while git commit ran and touches the same files: check ${sha.slice(0, 7)} does not undo it` };
      const msg = await must(bin, ['log', '-1', '--format=%B', sha], { cwd, env });
      const redo = (await must(bin, ['commit-tree', again.tree, ...(parent ? ['-p', parent] : []), '-F', '-'], { cwd, env, input: msg })).trim();
      await must(bin, ['update-ref', '-m', 'pixelriver gate: keep the commit that landed during the commit', 'HEAD', redo, sha], { cwd, env });
      return { committed: true, sha: redo, parent, combinedWith: [...onto.combinedWith, ...again.combinedWith], redone: true };
    }, { waitMs });
  } catch (err) {
    return { committed: false, error: err instanceof GitError ? err.message : `the commit failed: ${errorMessage(err) ?? err}` };
  }
}

/**
 * `tree`'s changes since `baseHead` applied to `cur` (the HEAD now). Same HEAD: the tree as it is. A path both sides
 * changed to different contents is a conflict.
 */
async function rebaseChanges({ bin, root, cwd, env, tree, baseHead, cur }: { bin: string; root: string; cwd: string; env: Record<string, string | undefined>; tree: string; baseHead: string | null; cur: string | null }): Promise<{ ok: true; tree: string; combinedWith: Array<{ sha: string; subject: string }> } | { ok: false; conflicts: string[]; combinedWith: Array<{ sha: string; subject: string }>; error: string }> {
  if (cur === baseHead) return { ok: true, tree, combinedWith: [] };
  const log = cur ? await git(bin, ['log', '--format=%H%x09%s', ...(baseHead ? [`${baseHead}..${cur}`] : [cur])], { cwd, env }) : { code: 0, stdout: '' };
  const combinedWith = log.code === 0 ? log.stdout.split(/\r?\n/).filter(Boolean).map((l) => ({ sha: l.slice(0, l.indexOf('\t')), subject: l.slice(l.indexOf('\t') + 1) })) : [];
  const ours = await treeChanges({ bin, cwd, env, from: baseHead ? await treeOfCommit(bin, cwd, env, baseHead) : null, to: tree });
  const theirs = new Map((await treeChanges({ bin, cwd, env, from: baseHead ? await treeOfCommit(bin, cwd, env, baseHead) : null, to: await treeOfCommit(bin, cwd, env, cur) })).map((c) => [c.path, c]));
  const conflicts = ours.filter((c) => theirs.has(c.path) && (theirs.get(c.path)!.sha !== c.sha || theirs.get(c.path)!.mode !== c.mode)).map((c) => c.path);
  if (conflicts.length) {
    const who = combinedWith.map((c) => `${c.sha.slice(0, 7)} "${c.subject.slice(0, 50)}"`).join(', ');
    return { ok: false, conflicts, combinedWith, error: `${conflicts.slice(0, 3).join(', ')}${conflicts.length > 3 ? ` and ${conflicts.length - 3} more` : ''} changed both in the staged tree and in ${who || 'a commit'} that landed while the gate ran: committing would undo that change. Stage the merged ${conflicts.length === 1 ? 'file' : 'files'} and run the gate again` };
  }
  const onto = await buildTree({ bin, root, cwd, env, base: cur, changes: ours.filter((c) => !theirs.has(c.path)) });
  return { ok: true, tree: onto, combinedWith };
}
