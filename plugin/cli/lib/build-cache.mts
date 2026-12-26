// Builds that parallel runs cannot clobber, and reuse of an unchanged build.
//
// Every production build (`pixelriver playtest .`) and playtest-mode build (`--preview`) is served from its own folder:
// .pixelriver/prod-build/<hash>/ (a copy of dist/ made under a project build lock, so a second run never copies or serves
// a half-written dist/) and .pixelriver/preview-build/<hash>/ (vite builds straight into a fresh folder). <hash> covers the
// build inputs: src/, public/, the files at the project root (index.html, package.json, vite/ts config, .env*, a root
// stylesheet) and the code in any other folder of the game (js/, lib/).
// `--reuse-build` serves an existing folder for the same inputs without building; otherwise every run builds, as
// before. A folder another run may still be serving is never emptied or deleted while it is recent.
// A build can read files the hash does not cover (a data folder, an installed package, the environment). So every fresh
// build made beside a kept build of the same inputs (a run without `--reuse-build`, a forced `pixelriver play` build) is
// compared with it; when they differ the kept build is outdated: it is marked (<hash>.stale) and never reused again,
// and the next fresh build replaces it once no run has served it for 30 minutes (a run serving a kept build keeps its
// folder time fresh until it stops). A build whose inputs changed while it waited or ran is of another key: it is served
// from its own folder, compared with nothing and not kept.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode, isInt, isRecord } from './guards.mts';
import { linkBelowScratch } from './paths.mts';

export const PROD_BUILD_DIR = path.join('.pixelriver', 'prod-build');
export const PREVIEW_BUILD_DIR = path.join('.pixelriver', 'preview-build');
const LOCK_DIR = path.join('.pixelriver', 'locks', 'build');
/** Build folders kept per kind (newest first); older ones are removed once they are this old. */
const KEEP = 3;
const PRUNE_AFTER_MS = 30 * 60_000;
/**
 * The holder refreshes its lock file every LOCK_BEAT_MS; a lock not refreshed for LOCK_STALE_MS belongs to a run that
 * was killed (a Bash tool timeout, a closed terminal: `finally` never ran), even when Windows has given its pid to
 * another process. Kept far below a waiter's timeout, so a waiter takes it over instead of timing out.
 */
export const LOCK_BEAT_MS = 5_000;
export const LOCK_STALE_MS = 60_000;
/** A run serving a kept build sets that folder's time to now this often, far below PRUNE_AFTER_MS. */
export const USE_BEAT_MS = 5 * 60_000;
/** Folders never read as build inputs, at any depth under src/ and public/ (a game's own src/build/ is an input). */
const SKIP_DIRS = new Set(['node_modules', '.git', '.pixelriver']);
const INPUT_DIRS = ['src', 'public'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Windows: a folder of fresh files can refuse a rename for a moment (antivirus, the indexer). */
const RENAME_BUSY: ReadonlySet<unknown> = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * renameSync with retries on Windows' transient EPERM/EACCES/EBUSY (up to about 8 s), then a copy and a delete.
 */
export async function renameRetry(from: string, to: string, { retryMs = 8_000, rename = renameSync }: { retryMs?: number; rename?: typeof renameSync } = {}) {
  const started = Date.now();
  for (let wait = 50; ; wait = Math.min(wait * 2, 1_000)) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (!RENAME_BUSY.has(errorCode(err))) throw err;
      if (Date.now() - started >= retryMs) break;
      await sleep(wait);
    }
  }
  cpSync(from, to, { recursive: true });
  rmSync(from, { recursive: true, force: true });
}

/** Make sure <dir>/.pixelriver exists and is git-ignored. */
export function ensureLocalDir(dir: string) {
  const local = path.join(dir, '.pixelriver');
  mkdirSync(local, { recursive: true });
  if (!existsSync(path.join(local, '.gitignore'))) writeFileSync(path.join(local, '.gitignore'), '*\n');
  return local;
}

function walkFiles(root: string, rel: string, out: string[]) {
  let entries;
  try {
    entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walkFiles(root, r, out);
    } else if (e.isFile()) out.push(r);
  }
}

/**
 * Root files that can change a build: pages, package and lock files, JS/TS config, .env files, and only the JSON that
 * configures a build (package.json, package-lock.json, tsconfig*.json, jsconfig*.json, *.config.json, *rc.json). A
 * steps file or scenario left in the root (behaviour.json, shots.json) is no build input.
 */
const ROOT_INPUT = /^(?:.+\.(?:html?|[cm]?[jt]s|ya?ml|lock)|\.env.*|\.browserslistrc|\.babelrc|\.swcrc|package(?:-lock)?\.json|npm-shrinkwrap\.json|[jt]sconfig(?:\.[\w.-]+)?\.json|.+\.config\.json|\.[\w-]*rc\.json)$/i;
/** Files tools write during a build (Vite's config timestamp file, tsc's build info, logs): never inputs. */
const BUILD_SCRATCH = /\.timestamp-[^/]*$|\.tsbuildinfo$|\.log$/i;

/**
 * The files whose content decides a build: everything under src/ and public/, plus the root files that can change
 * it (index.html, package.json, lock files, vite/ts config, .env*), in a stable order.
 */
export function buildInputFiles(dir: string) {
  const files: string[] = [];
  for (const d of INPUT_DIRS) walkFiles(dir, d, files);
  for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile() && ROOT_INPUT.test(e.name)) files.push(e.name);
  return files.filter((f) => !BUILD_SCRATCH.test(f)).sort();
}

/** Folders at the game folder's top that hold no build input: the build output, test reports and PixelRiver's own files. */
const KEY_SKIP_TOP = new Set(['pixelriver', 'dist', 'build', 'out', 'coverage', 'test-results', 'playwright-report']);
/** The code and style files a build can take from a folder other than src/ and public/; art and audio there are not read. */
const KEY_CODE_FILE = /\.(?:[cm]?[jt]sx?|css|s[ac]ss|less|html?|json|vue|svelte|glsl|wgsl|vert|frag)$/i;
/** A stylesheet at the game folder's top (a page links it). */
const KEY_ROOT_STYLE = /\.(?:css|s[ac]ss|less)$/i;

/**
 * The files a build's cache key covers: the build inputs (buildInputFiles) plus the game's code wherever else it
 * lives: a stylesheet at the top, and the code and style files of every other top folder (js/, lib/), except dot
 * folders, node_modules, the build output, test reports and pixelriver/. In a stable order.
 */
export function buildKeyFiles(dir: string) {
  const files = new Set(buildInputFiles(dir));
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && KEY_ROOT_STYLE.test(e.name)) files.add(e.name);
    if (!e.isDirectory() || e.name.startsWith('.') || INPUT_DIRS.includes(e.name) || SKIP_DIRS.has(e.name) || KEY_SKIP_TOP.has(e.name)) continue;
    const found: string[] = [];
    walkFiles(dir, e.name, found);
    for (const f of found) if (KEY_CODE_FILE.test(f) && !BUILD_SCRATCH.test(f) && !/(?:^|\/)\./.test(f)) files.add(f);
  }
  return [...files].sort();
}

/**
 * sha256 over the files of the build's cache key (buildKeyFiles: path and content of each), plus `salt` (the build
 * kind). The first 16 hex characters name the build folder.
 */
export function hashBuildInputs(dir: string, salt = ''): { hash: string; files: number; bytes: number } {
  const h = createHash('sha256').update(`pixelriver-build-v1\0${salt}\0`);
  let bytes = 0;
  const files = buildKeyFiles(dir);
  for (const rel of files) {
    let buf;
    try {
      buf = readFileSync(path.join(dir, rel));
    } catch {
      continue;
    }
    bytes += buf.length;
    h.update(rel).update('\0').update(String(buf.length)).update('\0').update(buf);
  }
  return { hash: h.digest('hex').slice(0, 16), files: files.length, bytes };
}

const isBuilt = (folder: string) => existsSync(path.join(folder, 'index.html'));

/** Every file under `root` (relative, `/` separators), sorted; folders are walked whatever their name. */
function listTree(root: string) {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out.push(r);
    }
  };
  walk('');
  return out.sort();
}

const COMPARE_CHUNK = 1 << 20;

/** Do two files hold the same bytes? Read a chunk at a time, so a large asset is never held in memory whole. */
function sameFile(a: string, b: string) {
  if (statSync(a).size !== statSync(b).size) return false;
  const fa = openSync(a, 'r');
  try {
    const fb = openSync(b, 'r');
    try {
      const ba = Buffer.allocUnsafe(COMPARE_CHUNK);
      const bb = Buffer.allocUnsafe(COMPARE_CHUNK);
      for (;;) {
        const na = readSync(fa, ba, 0, COMPARE_CHUNK, null);
        const nb = readSync(fb, bb, 0, COMPARE_CHUNK, null);
        if (na !== nb) return false;
        if (na === 0) return true;
        if (ba.compare(bb, 0, nb, 0, na) !== 0) return false;
      }
    } finally {
      closeSync(fb);
    }
  } finally {
    closeSync(fa);
  }
}

/**
 * Do two build folders hold the same files with the same bytes? False too when either cannot be read (a kept build
 * that cannot be read is not known to be this build).
 */
export function sameBuild(a: string, b: string) {
  try {
    const files = listTree(a);
    const other = listTree(b);
    if (files.length !== other.length || files.some((f, i) => f !== other[i])) return false;
    return files.every((f) => sameFile(path.join(a, f), path.join(b, f)));
  } catch {
    return false;
  }
}

/** Is a process with this id alive (a signal-0 probe: it kills nothing)? */
export function pidAlive(pid: unknown) {
  if (!isInt(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errorCode(err) === 'EPERM';
  }
}

function readOwner(lock: string) {
  try {
    const o: unknown = JSON.parse(readFileSync(path.join(lock, 'owner.json'), 'utf8'));
    return isRecord(o) ? o : null;
  } catch {
    return null; // being written, or left half-written by a crash: judged by its age
  }
}

/** How long a build waits for another run's build lock of the same project, unless told otherwise. */
export const BUILD_LOCK_WAIT_MS = 10 * 60_000;

/** Milliseconds since the lock was last refreshed (owner.json's mtime, else the folder's); null when it is gone. */
function lockAge(lock: string, now: number) {
  for (const p of [path.join(lock, 'owner.json'), lock]) {
    try {
      return now - statSync(p).mtimeMs;
    } catch {
      // try the folder next
    }
  }
  return null;
}

/**
 * Hold the project's build lock (<dir>/.pixelriver/locks/build, a folder made atomically) while `fn` runs. The holder writes
 * a random token into owner.json and refreshes the file every `beatMs`; a lock not refreshed for `staleMs`, or whose
 * process is gone, is taken over (moved aside atomically, so of several waiters one takes it). On release the folder is
 * removed only while it still holds this run's token. Waits up to `timeoutMs` (BUILD_LOCK_WAIT_MS).
 */
export async function withBuildLock<T>(dir: string, fn: () => T, { timeoutMs = BUILD_LOCK_WAIT_MS, what = 'build', staleMs = LOCK_STALE_MS, beatMs = LOCK_BEAT_MS } = {}): Promise<{ value: Awaited<T>; waitedMs: number; waitedFor: Record<string, unknown> | null }> {
  ensureLocalDir(dir);
  const lock = path.join(dir, LOCK_DIR);
  mkdirSync(path.dirname(lock), { recursive: true });
  const token = randomBytes(8).toString('hex');
  const ownerFile = path.join(lock, 'owner.json');
  const started = Date.now();
  let waitedFor: Record<string, unknown> | null = null;
  for (;;) {
    try {
      mkdirSync(lock);
      writeFileSync(ownerFile, JSON.stringify({ token, pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString(), what }));
      break;
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err;
      const owner = readOwner(lock);
      const age = lockAge(lock, Date.now());
      if (age === null) continue; // released meanwhile
      const sameHost = !owner?.host || owner.host === os.hostname();
      const stale = age > staleMs || (owner && sameHost && owner.pid !== process.pid && !pidAlive(owner.pid)) || (!owner && age > Math.min(30_000, staleMs));
      if (stale) {
        const aside = `${lock}.stale-${token}`;
        try {
          renameSync(lock, aside);
          rmSync(aside, { recursive: true, force: true });
        } catch {
          // another waiter took it over, or the holder released it: the next pass tells
        }
        continue;
      }
      waitedFor = owner ?? waitedFor;
      if (Date.now() - started > timeoutMs) {
        throw new Error(`another pixelriver ${owner?.what ?? 'build'} (pid ${owner?.pid ?? '?'}) is still building this project and refreshed its build lock ${Math.round(age / 1000)} s ago (${lock}); waited ${Math.round((Date.now() - started) / 1000)} s`);
      }
      await sleep(250);
    }
  }
  const beat = setInterval(() => {
    try {
      if (readOwner(lock)?.token !== token) return; // taken over: never refresh another run's lock
      const t = new Date();
      utimesSync(ownerFile, t, t);
    } catch {
      // removed: the release below checks the token
    }
  }, beatMs);
  beat.unref?.();
  const waitedMs = Date.now() - started;
  try {
    return { value: await fn(), waitedMs, waitedFor: waitedMs > 300 ? waitedFor : null };
  } finally {
    clearInterval(beat);
    if (readOwner(lock)?.token === token) rmSync(lock, { recursive: true, force: true });
  }
}

/** Remove old build folders of a kind: keep the newest KEEP, and never one younger than PRUNE_AFTER_MS. */
export function pruneBuilds(parent: string, { keep = KEEP, now = Date.now() } = {}) {
  if (linkBelowScratch(parent)) return []; // a linked build folder: never delete through it
  let entries;
  try {
    entries = readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return [];
  }
  const dirs = entries
    .map((e) => {
      const full = path.join(parent, e.name);
      let mtime = 0;
      try {
        mtime = statSync(full).mtimeMs;
      } catch {
        // gone
      }
      return { name: e.name, full, mtime, scratch: /\.(tmp|run)-/.test(e.name) };
    })
    .sort((a, b) => b.mtime - a.mtime);
  const removed = [];
  let kept = 0;
  for (const d of dirs) {
    if (!d.scratch && kept < keep) {
      kept += 1;
      continue;
    }
    if (now - d.mtime < (d.scratch ? 2 * 60 * 60_000 : PRUNE_AFTER_MS)) continue;
    if (!removeQuietly(d.full)) continue;
    removeQuietly(`${d.full}.json`);
    removeQuietly(`${d.full}.stale`);
    removed.push(d.name);
  }
  return removed;
}

/**
 * Remove a folder or file; false when it cannot be removed now (on Windows a folder another process has open, such as
 * a terminal or a server started inside it, is busy): it is left for the next prune, and the build that called it
 * stands.
 */
function removeQuietly(p: string) {
  try {
    rmSync(p, { recursive: true, force: true, maxRetries: 3 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Get a served folder for a build: reuse `<parent>/<hash>` when asked and it is complete and not outdated; else make a
 * fresh one with `make(tmpFolder)` under the build lock. A fresh build becomes `<hash>` (kept for reuse) unless that
 * folder already exists (another run may be serving it): then this run gets its own `<hash>.run-<stamp>` folder,
 * removed by `release()`. While a run serves `<hash>` itself (reused, or the fresh build that became it), the folder's
 * time is set to now every `useBeatMs` until `release()`, so "last served" is never older than that while it is served.
 *
 * A fresh build made beside a kept one is compared with it (sameBuild). When they differ, the kept one is older than
 * the game (the build read something the hash does not cover): it is marked outdated (`<hash>.stale`) and never
 * reused, by any caller; when no run has served it for PRUNE_AFTER_MS it is removed instead, and the fresh build takes
 * its place. A fresh build that equals a marked one clears the mark.
 * The inputs are hashed again once the build is made. When a keyed file changed while the run waited for the lock or
 * built, the build is not of this key: it is served from its own `<hash>.run-<stamp>` folder, compared with no kept
 * build (none is marked or replaced) and not kept.
 * `outdated` in the answer: 'skipped' (reuse was asked, the kept build was marked and this run's build still differs
 * from it), 'found' (this run's build differs from a kept one that was not marked yet) or 'moved' (the inputs changed
 * while this build waited or ran).
 * `lockTimeoutMs`: how long to wait for another run's build lock (withBuildLock; a run's --max-seconds time left);
 * left out, withBuildLock's own 10 min.
 */
export async function snapshotBuild({ dir, parent, kind, reuse = false, useBeatMs = USE_BEAT_MS, lockTimeoutMs, make }: { dir: string; parent: string; kind: string; reuse?: boolean; useBeatMs?: number; lockTimeoutMs?: number; make: (tmp: string) => Promise<object | void> }): Promise<{ servedDir: string; key: string; reused: boolean; outdated?: 'skipped' | 'found' | 'moved'; waitedMs: number; waitedFor: Record<string, unknown> | null; inputs: { files: number; bytes: number }; made?: object | void; release: () => void }> {
  ensureLocalDir(dir);
  const absParent = path.join(dir, parent);
  mkdirSync(absParent, { recursive: true });
  const inputs = hashBuildInputs(dir, kind);
  const final = path.join(absParent, inputs.hash);
  const base = { key: `${kind}-${inputs.hash}`, inputs: { files: inputs.files, bytes: inputs.bytes } };
  // What made a kept build (recipe, source folder) sits next to it, so a reuse can still say.
  const meta = `${final}.json`;
  const readMeta = () => {
    try {
      return JSON.parse(readFileSync(meta, 'utf8')).made ?? null;
    } catch {
      return null;
    }
  };
  // The mark of a kept build a later build of the same inputs differed from: a file, so it is there or it is not.
  const staleMark = `${final}.stale`;
  const isStale = () => existsSync(staleMark);
  // a kept build's folder time is when a run last served it, which pruneBuilds and unused() age it by
  const used = () => {
    try {
      const t = new Date();
      utimesSync(final, t, t);
    } catch {
      // gone meanwhile: the next build makes it again
    }
  };
  // The run serves the kept folder from now on: its time is now, and again every useBeatMs until release(). The
  // interval never keeps the process alive.
  const serveKept = () => {
    used();
    const beat = setInterval(used, useBeatMs);
    beat.unref?.();
    return () => clearInterval(beat);
  };
  // no run has served the kept build for as long as pruneBuilds waits before it deletes one
  const unused = () => {
    try {
      return Date.now() - statSync(final).mtimeMs >= PRUNE_AFTER_MS;
    } catch {
      return false;
    }
  };
  const reusable = () => reuse && isBuilt(final) && !isStale();
  if (reusable()) return { ...base, servedDir: final, reused: true, made: readMeta(), waitedMs: 0, waitedFor: null, release: serveKept() };
  const locked = await withBuildLock(
    dir,
    async () => {
      if (reusable()) return { servedDir: final, reused: true, made: readMeta(), release: serveKept() };
      const stamp = `${Date.now().toString(36)}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
      const tmp = path.join(absParent, `${inputs.hash}.tmp-${stamp}`);
      let made;
      let outdated: 'skipped' | 'found' | 'moved' | undefined;
      try {
        made = await make(tmp);
        if (!isBuilt(tmp)) throw new Error(`the build left no index.html in ${tmp}`);
        // a keyed file saved since this run hashed them (while it waited for the lock, or during the build)
        if (hashBuildInputs(dir, kind).hash !== inputs.hash) outdated = 'moved';
        else if (existsSync(final)) {
          const marked = isStale();
          const differs = !sameBuild(tmp, final);
          if (marked && reuse && differs) outdated = 'skipped';
          else if (differs && !marked) outdated = 'found';
          // the same build again: the kept one is current. Else it goes when no run has served it for 30 minutes, or is
          // marked; a mark that cannot be written fails the run (a later --reuse-build would serve the older build)
          if (!differs) removeQuietly(staleMark);
          else if (unused() && removeQuietly(final)) removeQuietly(meta);
          else if (!marked) writeFileSync(staleMark, `${new Date().toISOString()}\n`);
        }
      } catch (err) {
        rmSync(tmp, { recursive: true, force: true });
        throw err;
      }
      if (outdated !== 'moved' && !existsSync(final)) {
        await renameRetry(tmp, final);
        // a mark left by the build this one replaces would keep this one from being reused
        removeQuietly(staleMark);
        try {
          writeFileSync(meta, JSON.stringify({ made: made ?? null, builtAt: new Date().toISOString() }) + '\n');
        } catch {
          // the note is best effort
        }
        pruneBuilds(absParent);
        return { servedDir: final, reused: false, made, ...(outdated ? { outdated } : {}), release: serveKept() };
      }
      const own = path.join(absParent, `${inputs.hash}.run-${stamp}`);
      await renameRetry(tmp, own);
      pruneBuilds(absParent);
      // a busy folder is left for a later prune (scratch folders older than two hours go)
      return { servedDir: own, reused: false, made, ...(outdated ? { outdated } : {}), release: () => void removeQuietly(own) };
    },
    { what: `${kind} build`, ...(lockTimeoutMs === undefined ? {} : { timeoutMs: lockTimeoutMs }) },
  );
  return { ...base, ...locked.value, waitedMs: locked.waitedMs, waitedFor: locked.waitedFor };
}

/**
 * A short note for a build: reused, the kept build found or known outdated, the inputs changed while it was made, or
 * how long another run's build was waited for.
 */
export function buildNote(b: Awaited<ReturnType<typeof snapshotBuild>>, label: string) {
  const rel = (p: string) => p.split(path.sep).join('/');
  if (b.reused) return `${label}: reused ${rel(path.join(path.basename(path.dirname(b.servedDir)), path.basename(b.servedDir)))} (src/, public/, the root config files and the game's other code are unchanged since it was built)`;
  const waited = b.waitedFor ? `${label}: waited ${Math.round(b.waitedMs / 1000)} s for another pixelriver build of this project (pid ${b.waitedFor.pid ?? '?'}) first` : null;
  const outdated =
    b.outdated === 'skipped'
      ? `${label}: built again, not reused: a later build of the same inputs differed from the kept one, and so does this one (the build reads something outside src/, public/, the root config files and the game's other code, or does not come out the same twice)`
      : b.outdated === 'found'
        ? `${label}: this build differs from the kept build of the same inputs (the build reads something outside src/, public/, the root config files and the game's other code, or does not come out the same twice), so --reuse-build will not serve that older build`
        : b.outdated === 'moved'
          ? `${label}: a source file changed while this build waited or ran, so it was not kept for reuse`
          : null;
  return [outdated, waited].filter(Boolean).join('; ') || null;
}
