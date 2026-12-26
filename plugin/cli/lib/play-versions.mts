// The game's playable versions for Play latest: finished milestones, the finished game, and in-between versions that
// passed the agent's playtests. Each is a commit or a git tree (a snapshot of the working tree, taken right after a
// green run, whose new objects stay in the version's own objects/ folder: nothing is written into the game's .git,
// which Codex's sandbox keeps read-only), recorded under .pixelriver/play/versions/<id>/version.json and built in the
// background, apart from the working tree, into <id>/build/ (a playtest-mode build, as the Play window serves). The
// owner plays them from Home, in every build, hands-off ones too, while the agent keeps working (commands/play.mts
// --latest).
//
// What records a version: the end of a green `pixelriver scenario run` (commands/scenario.mts, recordVersions). A
// milestone closed in plan.md becomes one with its commit; the commit that finds the stage done becomes "The finished
// game"; any other green run an in-between version, at most one every BETWEEN_SPACING_MS (a newer green run replaces
// one not yet built). What builds them: `pixelriver play versions --build` (buildVersions), a detached job at low
// priority, one at a time under a lock of its own (never the project's build lock, which the agent's own builds take).
// Every milestone and the finished game are kept, and the newest KEEP_BETWEEN in-between versions.

import { spawn as nodeSpawn } from 'node:child_process';
import type { SpawnOptions } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PREVIEW_BUILD_DIR, hashBuildInputs, pidAlive, renameRetry, withBuildLock } from './build-cache.mts';
import type { snapshotBuild } from './build-cache.mts';
import { isoDateTime } from './dates.mts';
import { messageMilestones } from './gate-commit.mts';
import { findGit, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { hhmm } from './gate-run.mts';
import { errorMessage, isRecord } from './guards.mts';
import { isViteProject } from './kit-driver.mts';
import { underTest } from './machine-record.mts';
import { CLI_ROOT } from './paths.mts';
import { PLAY_DIR, buildForPlay, writeJsonAtomic } from './play.mts';
import type { BuildVersion } from './play.mts';
import { viteCommand } from './playtest.mts';
import { runProcess, scriptRunEnv } from './proc.mts';
import { planOutline } from './progress.mts';
import { readProject } from './project.mts';
import { backgroundEndsWithRun, unattendedReason } from './unattended.mts';
import { readWikiPage, wikiRootFor } from './wiki.mts';

type Env = Record<string, string | undefined>;

export const VERSIONS_DIR = path.join(PLAY_DIR, 'versions');
/** In-between versions are at least this far apart. */
export const BETWEEN_SPACING_MS = 10 * 60_000;
/** The in-between versions kept (every milestone and the finished game are kept too). */
export const KEEP_BETWEEN = 3;
/** The longest a version's build may take. */
export const VERSION_BUILD_MS = 10 * 60_000;
/**
 * How long the job's lock holds without its heartbeat while its process lives: an export or a copy runs synchronously
 * and stops the heartbeat, so the build lock's usual minute would let a second job in. A job whose process is gone
 * gives the lock up at once.
 */
export const JOB_STALE_MS = 30 * 60_000;

export type VersionKind = 'milestone' | 'done' | 'between';
export type VersionState = 'waiting' | 'building' | 'ready' | 'failed';
/**
 * A recorded version. `rev` is what is built: the commit, or for an in-between version that passed without a commit a
 * git tree of the working tree as it ran. `after`: the newest milestone closed when it was recorded, `during` the one in
 * work then (an in-between version's place, "In milestone 3 · 14:05"; none once every milestone is closed).
 */
export type PlayVersion = {
  id: string; kind: VersionKind; n?: number; title?: string; commit: string | null; rev: string; at: string; after?: number; during?: number;
  state: VersionState; error?: string; builtAt?: string; inputs?: string;
};

const ID_RE = /^(?:m\d{1,2}|done|b-\d{8}T\d{6}Z)$/;
const REV_RE = /^[0-9a-f]{40,64}$/;

export const versionDir = (root: string, id: string) => path.join(root, VERSIONS_DIR, id);
const versionFile = (root: string, id: string) => path.join(versionDir(root, id), 'version.json');
/** Where an in-between version's snapshot keeps the git objects the game's own store does not hold. */
const versionObjects = (root: string, id: string) => path.join(versionDir(root, id), 'objects');
/** Git reading a version's files: the version's own objects as well as the game's. */
const readEnv = (root: string, id: string, env: Env): Env => (existsSync(versionObjects(root, id)) ? { ...env, GIT_ALTERNATE_OBJECT_DIRECTORIES: versionObjects(root, id) } : env);
/** The folder a ready version's game is served from. */
export const versionBuildDir = (root: string, id: string) => path.join(versionDir(root, id), 'build');

/** A version.json as written here, or null for anything else. */
function asVersion(v: unknown): PlayVersion | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !ID_RE.test(v.id) || typeof v.rev !== 'string' || !REV_RE.test(v.rev) || typeof v.at !== 'string' || !Number.isFinite(Date.parse(v.at))) return null;
  if (v.kind !== 'milestone' && v.kind !== 'done' && v.kind !== 'between') return null;
  if (v.state !== 'waiting' && v.state !== 'building' && v.state !== 'ready' && v.state !== 'failed') return null;
  const out: PlayVersion = { id: v.id, kind: v.kind, commit: typeof v.commit === 'string' && REV_RE.test(v.commit) ? v.commit : null, rev: v.rev, at: v.at, state: v.state };
  if (Number.isSafeInteger(v.n)) out.n = Number(v.n);
  if (typeof v.title === 'string') out.title = v.title.slice(0, 120);
  if (Number.isSafeInteger(v.after)) out.after = Number(v.after);
  if (Number.isSafeInteger(v.during)) out.during = Number(v.during);
  if (typeof v.error === 'string') out.error = v.error.slice(-1500);
  if (typeof v.builtAt === 'string') out.builtAt = v.builtAt;
  if (typeof v.inputs === 'string') out.inputs = v.inputs;
  return out;
}

/** Every recorded version, newest first. Never throws. */
export function readVersions(root: string): PlayVersion[] {
  let names: string[] = [];
  try {
    names = readdirSync(path.join(root, VERSIONS_DIR)).filter((n) => ID_RE.test(n));
  } catch {
    return [];
  }
  const out: PlayVersion[] = [];
  for (const id of names) {
    try {
      const v = asVersion(JSON.parse(readFileSync(versionFile(root, id), 'utf8')));
      if (v && v.id === id) out.push(v);
    } catch {
      // a version being written or damaged: not listed
    }
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** A ready version whose build is there. */
export const isPlayable = (root: string, v: PlayVersion) => v.state === 'ready' && existsSync(path.join(versionBuildDir(root, v.id), 'index.html'));

/** The newest version the owner can play now, or null. */
export const newestPlayable = (root: string, versions = readVersions(root)) => versions.find((v) => isPlayable(root, v)) ?? null;

/** "M2 · Shelves and lights", "The finished game", "In milestone 3 · 14:05", "After milestone 4 · 16:20" (every one closed). */
export function versionLabel(v: Pick<PlayVersion, 'kind' | 'n' | 'title' | 'at' | 'after' | 'during'>) {
  if (v.kind === 'milestone') return `M${v.n ?? '?'}${v.title ? ` · ${v.title}` : ''}`;
  if (v.kind === 'done') return 'The finished game';
  return `${v.during ? `In milestone ${v.during}` : v.after ? `After milestone ${v.after}` : 'In milestone 1'} · ${hhmm(v.at)}`;
}

function writeVersion(root: string, v: PlayVersion) {
  mkdirSync(versionDir(root, v.id), { recursive: true });
  writeJsonAtomic(versionFile(root, v.id), v);
}

function setState(root: string, id: string, patch: Partial<PlayVersion>) {
  const now = readVersions(root).find((v) => v.id === id);
  if (now) writeVersion(root, { ...now, ...patch });
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

// ------------------------------------------------------------------------------------------------------- recording

/** Git for the version calls: the binary and the repository's own content filters to switch off, or null. */
function gitOf(root: string, env: Env) {
  const bin = findGit(root, env);
  if (!bin) return null;
  const filters = repositoryFiltersOf(root, bin, env);
  return filters === null ? null : { bin, filters };
}

type Git = NonNullable<ReturnType<typeof gitOf>>;

function gitOut(g: Git, root: string, args: string[], { env, index, timeout = 60_000 }: { env: Env; index?: string; timeout?: number }) {
  const r = gitSync(g.bin, root, args, { env: index ? { ...env, GIT_INDEX_FILE: index } : env, filters: g.filters, timeout, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed: ${String(r.stderr || r.error?.message || '').trim().slice(-400)}`);
  return String(r.stdout);
}

/** The newest commit whose subject starts with M<n> (its id and time), or null. */
function commitNaming(g: Git, root: string, n: number, env: Env) {
  try {
    // the newest commit whose subject names the milestone as the gate reads one ("M2: …", "M3-M5: …"); --grep matches
    // any line of a message, so it only narrows the list
    const out = gitOut(g, root, ['log', '-n', '500', '--format=%H%x09%cI%x09%s', '-E', '--grep=^M[0-9]', 'HEAD'], { env });
    for (const line of out.split('\n')) {
      const [sha, at, ...subject] = line.split('\t');
      if (sha && REV_RE.test(sha) && Number.isFinite(Date.parse(at)) && messageMilestones(subject.join('\t')).includes(n)) return { sha, at: new Date(at) };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The working tree as a git tree object (tracked and new files, git-ignored ones left out), written through a private
 * copy of the index: the owner's index is never written. The objects the game's store does not hold yet go into
 * `objects` (the version's own folder), the store itself only read: nothing is written into the game's .git, which
 * Codex's sandbox keeps read-only (there a write fails: "insufficient permission for adding an object to repository
 * database"). Null when git cannot.
 */
function workingTree(g: Git, root: string, env: Env, objects: string) {
  const index = `${objects}.index`;
  try {
    mkdirSync(objects, { recursive: true });
    const real = path.resolve(root, gitOut(g, root, ['rev-parse', '--git-path', 'index'], { env }).trim());
    const store = path.resolve(root, gitOut(g, root, ['rev-parse', '--git-path', 'objects'], { env }).trim());
    try {
      copyFileSync(real, index);
    } catch {
      // no index yet: the tree holds what add finds
    }
    const own = { ...env, GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: store };
    gitOut(g, root, ['add', '-A', '--', '.'], { env: own, index, timeout: 120_000 });
    const tree = gitOut(g, root, ['write-tree'], { env: own, index }).trim();
    return REV_RE.test(tree) ? tree : null;
  } catch {
    return null;
  } finally {
    for (const f of [index, `${index}.lock`]) {
      try {
        unlinkSync(f);
      } catch {
        // not there
      }
    }
  }
}

/** A green `pixelriver scenario run` as recordVersions reads it. */
export type GreenRun = {
  /** The run tested an address it did not start (--url): what it tested is no version of these files. */
  outside?: boolean;
  /** Every scenario that ran passed (a pre-empted run never gets here). */
  ok: boolean;
  /** The commit the run made, or null. */
  committed: string | null;
  /** The commit message, when it committed. */
  message: string | null;
  /** The run tested the staged files, not the working tree (`--staged`). */
  staged: boolean;
  /** Game files saved while it ran (scenarios.mts changedDuringRun). */
  changedDuringRun: readonly string[];
};

/**
 * Record what a green run makes playable (the module comment says what), and drop what is no longer kept. Returns the
 * versions it recorded. Never throws: a game that is no Vite game, or no git repository, records none.
 */
export function recordVersions(root: string, run: GreenRun, { env = process.env, now = new Date() }: { env?: Env; now?: Date } = {}): PlayVersion[] {
  try {
    if (!run.ok || !isViteProject(root)) return [];
    const g = gitOf(root, env);
    if (!g) return [];
    const have = readVersions(root);
    const project = readProject(root);
    const outline = planOutline(readWikiPage(wikiRootFor(root, project), 'plan.md'));
    const closed = outline.milestones.filter((m) => m.total > 0 && m.open === 0);
    const after = Math.max(0, ...closed.map((m) => m.n));
    const made: PlayVersion[] = [];
    const named = run.committed && run.message ? messageMilestones(run.message) : [];
    for (const m of closed) {
      if (have.some((v) => v.id === `m${m.n}`)) continue;
      const found = run.committed && named.includes(m.n) ? { sha: run.committed, at: now } : commitNaming(g, root, m.n, env);
      if (!found) continue;
      made.push({ id: `m${m.n}`, kind: 'milestone', n: m.n, ...(m.title ? { title: m.title.slice(0, 120) } : {}), commit: found.sha, rev: found.sha, at: isoDateTime(found.at), state: 'waiting' });
    }
    if (project?.stage === 'done' && run.committed && !have.some((v) => v.kind === 'done')) {
      made.push({ id: 'done', kind: 'done', commit: run.committed, rev: run.committed, at: isoDateTime(now), state: 'waiting' });
    }
    if (!made.length) {
      const during = outline.milestones.find((m) => !closed.includes(m))?.n;
      const between = betweenVersion(root, g, run, have, { env, now, after, during });
      if (between) made.push(between);
    }
    for (const v of made) writeVersion(root, v);
    pruneVersions(root);
    return made;
  } catch {
    return [];
  }
}

/** The in-between version a green run makes, or null (spacing, a staged run, files saved during it, nothing new). */
function betweenVersion(root: string, g: Git, run: GreenRun, have: PlayVersion[], { env, now, after, during }: { env: Env; now: Date; after: number; during?: number }): PlayVersion | null {
  if (run.outside) return null;
  if (!run.committed && (run.staged || run.changedDuringRun.length)) return null;
  const last = have.find((v) => v.kind === 'between');
  if (last && now.getTime() - Date.parse(last.at) < BETWEEN_SPACING_MS) {
    // the newest wins while the last one waits to be built; one built or building stays
    if (last.state !== 'waiting') return null;
  }
  const id = `b-${stamp(now)}`;
  if (have.some((v) => v.id === id)) return null;
  const rev = run.committed ?? workingTree(g, root, env, versionObjects(root, id));
  if (!rev || have.some((v) => v.rev === rev && v.state !== 'failed')) {
    // a snapshot nothing keeps: its objects go
    rmSync(versionDir(root, id), { recursive: true, force: true, maxRetries: 2 });
    return null;
  }
  if (last && last.state === 'waiting' && now.getTime() - Date.parse(last.at) < BETWEEN_SPACING_MS) rmSync(versionDir(root, last.id), { recursive: true, force: true, maxRetries: 2 });
  return { id, kind: 'between', commit: run.committed, rev, at: isoDateTime(now), ...(after ? { after } : {}), ...(during ? { during } : {}), state: 'waiting' };
}

/** Drop in-between versions past the newest KEEP_BETWEEN (never one being built). */
export function pruneVersions(root: string) {
  const all = readVersions(root);
  const newest = newestPlayable(root, all);
  const between = all.filter((v) => v.kind === 'between');
  // the newest KEEP_BETWEEN that did not fail: failed ones never push a playable one out
  const kept = new Set(between.filter((v) => v.state !== 'failed').slice(0, KEEP_BETWEEN));
  for (const v of between) {
    if (kept.has(v) || v.state === 'building') continue;
    // a failed one stays while it is newer than every playable version: Home says it did not build, and why
    if (v.state === 'failed' && (!newest || Date.parse(v.at) > Date.parse(newest.at))) continue;
    rmSync(versionDir(root, v.id), { recursive: true, force: true, maxRetries: 2 });
  }
}

// ------------------------------------------------------------------------------------------------------ Play latest

/** What a Play build records of the version it plays. */
export const buildVersionOf = (v: PlayVersion): BuildVersion => ({ id: v.id, label: versionLabel(v), commit: v.commit, at: v.at });

/**
 * A stand-in for the build cache (buildForPlay's `snapshot`) that serves a ready version's build: Play copies it into
 * its session as it copies a cached build, and nothing is built from the working tree.
 */
export function versionSnapshot(root: string, v: PlayVersion): typeof snapshotBuild {
  return async () => ({ key: `version-${v.id}`, inputs: { files: 0, bytes: 0 }, servedDir: versionBuildDir(root, v.id), reused: true, waitedMs: 0, waitedFor: null, release: () => {} });
}

/**
 * The build a Play latest session reloads onto (its "Reload" and a switch to a newer version): the newest playable
 * version, never the working tree. A version whose files are the build's already keeps that build (buildForPlay).
 */
export const latestBuild = (async (root, id, opts = {}) => {
  // a restore of an earlier build of the session needs no version: it copies that build back
  if (opts.restore) return buildForPlay(root, id, { ...opts, history: false });
  const v = newestPlayable(root);
  if (!v) throw new Error('No version is ready to play yet.');
  return buildForPlay(root, id, { ...opts, history: false, reuse: true, snapshot: versionSnapshot(root, v), version: buildVersionOf(v) });
}) satisfies typeof buildForPlay;

// --------------------------------------------------------------------------------------------------------- building

/**
 * Does a build job run now? Its lock (withBuildLock in the versions folder) was refreshed within a minute, or its
 * process on this computer still lives and the lock is younger than JOB_STALE_MS.
 */
export function versionJobRunning(root: string, now = Date.now()) {
  const file = path.join(root, VERSIONS_DIR, '.pixelriver', 'locks', 'build', 'owner.json');
  try {
    const age = now - statSync(file).mtimeMs;
    if (age < 60_000) return true;
    if (age >= JOB_STALE_MS) return false;
    const owner: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(owner) && owner.host === os.hostname() && pidAlive(owner.pid);
  } catch {
    return false;
  }
}

/** Why no job may start here, or null: a test run (unless it injects the spawn), an unattended or print run. */
export function noJobReason(env: Env, { injected = false } = {}) {
  if (underTest(env) && !injected) return 'a test run';
  return unattendedReason(env) ?? (backgroundEndsWithRun(env) ? 'a print run' : null);
}

/**
 * Start the build job (`pixelriver play versions --build`) detached, when a version waits. True when it started one;
 * a job already running takes the new version on its next pass.
 */
/** What starts the job: node:child_process spawn, or a test's stand-in. */
export type SpawnJob = (cmd: string, args: string[], opts: SpawnOptions) => { on?: (event: 'error', fn: () => void) => unknown; unref?: () => void };

export function startVersionJob(root: string, { env = process.env, spawn }: { env?: Env; spawn?: SpawnJob } = {}) {
  if (noJobReason(env, { injected: Boolean(spawn) })) return false;
  if (!readVersions(root).some((v) => v.state === 'waiting' || v.state === 'building') || versionJobRunning(root)) return false;
  try {
    const run: SpawnJob = spawn ?? nodeSpawn;
    const child = run(process.execPath, [path.join(CLI_ROOT, 'pixelriver.mjs'), 'play', 'versions', '--build', '--cwd', root], { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: true, shell: false });
    child.on?.('error', () => {});
    child.unref?.();
    return true;
  } catch {
    return false;
  }
}

/** The files of `rev` (the project's part, without pixelriver/) checked out under `dest`, through a private index. */
async function exportRev(g: Git, root: string, rev: string, dest: string, env: Env) {
  const index = `${dest}.index`;
  try {
    const prefix = gitOut(g, root, ['rev-parse', '--show-prefix'], { env }).trim();
    const top = path.resolve(root, gitOut(g, root, ['rev-parse', '--show-cdup'], { env }).trim() || '.');
    gitOut(g, top, ['read-tree', rev], { env, index });
    const files = gitOut(g, top, ['ls-files', '-z', '--', ...(prefix ? [prefix] : [])], { env, index }).split('\0').filter(Boolean).filter((f) => !f.slice(prefix.length).startsWith('pixelriver/'));
    if (!files.length) throw new Error('the version holds no files');
    const staging = `${dest}.out`;
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    const r = gitSync(g.bin, top, ['checkout-index', '-f', '-z', '--stdin', `--prefix=${staging}${path.sep}`], { env: { ...env, GIT_INDEX_FILE: index }, filters: g.filters, timeout: 600_000, input: `${files.join('\0')}\0` });
    if (r.error || r.status !== 0) throw new Error(`git checkout-index failed: ${String(r.stderr || r.error?.message || '').trim().slice(-400)}`);
    rmSync(dest, { recursive: true, force: true });
    await renameRetry(prefix ? path.join(staging, prefix) : staging, dest);
    rmSync(staging, { recursive: true, force: true });
  } finally {
    rmSync(index, { force: true });
    rmSync(`${index}.lock`, { force: true });
  }
}

/** The game's .env files (git-ignored as a rule, so no export holds them) copied beside the exported files. */
function copyEnvFiles(root: string, dest: string) {
  for (const name of readdirSync(root)) {
    if (/^\.env(?:\.[\w.-]+)?$/.test(name) && !existsSync(path.join(dest, name))) {
      try {
        copyFileSync(path.join(root, name), path.join(dest, name));
      } catch {
        // a folder or unreadable: the build goes on without it
      }
    }
  }
}

/** How a version's game is built: the playtest-mode Vite build of `src` into `out` (tests pass their own). */
export type MakeBuild = (o: { root: string; src: string; out: string; env: Env }) => Promise<void>;

const viteBuild: MakeBuild = async ({ root, src, out, env }) => {
  const vite = viteCommand(root, env);
  const r = await runProcess({ cmd: vite.cmd, args: [...vite.args, 'build', '--mode', 'playtest', '--outDir', out, '--emptyOutDir'], cwd: src, env: scriptRunEnv(env), timeoutMs: VERSION_BUILD_MS });
  if (r.code !== 0 || r.timedOut) throw new Error(`the playtest-mode build failed (${vite.label} build --mode playtest, exit ${r.code}${r.timedOut ? ', timed out' : ''}):\n${`${r.stderr || r.stdout}`.trim().slice(-1200)}`);
};

/** Build one version: export, a build (the preview build cache's when it holds these inputs), ready or failed. */
async function buildOne(root: string, g: Git, v: PlayVersion, { env, make }: { env: Env; make: MakeBuild }) {
  const dir = versionDir(root, v.id);
  const src = path.join(dir, 'src');
  const tmp = path.join(dir, 'build.tmp');
  setState(root, v.id, { state: 'building' });
  // a newer green run may replace this version while it builds (recordVersions): its folder then holds no record
  const gone = () => !existsSync(path.join(dir, 'version.json'));
  try {
    await exportRev(g, root, v.rev, src, readEnv(root, v.id, env));
    copyEnvFiles(root, src);
    const inputs = hashBuildInputs(src, 'preview').hash;
    const cached = path.join(root, PREVIEW_BUILD_DIR, inputs);
    rmSync(tmp, { recursive: true, force: true });
    if (existsSync(path.join(cached, 'index.html')) && !existsSync(`${cached}.stale`)) cpSync(cached, tmp, { recursive: true });
    else await make({ root, src, out: tmp, env });
    if (!existsSync(path.join(tmp, 'index.html'))) throw new Error('the build left no index.html');
    if (gone()) return;
    rmSync(versionBuildDir(root, v.id), { recursive: true, force: true });
    await renameRetry(tmp, versionBuildDir(root, v.id));
    setState(root, v.id, { state: 'ready', builtAt: isoDateTime(), inputs, error: undefined });
  } catch (err) {
    setState(root, v.id, { state: 'failed', error: String(errorMessage(err) ?? err).slice(-1500) });
  } finally {
    rmSync(src, { recursive: true, force: true, maxRetries: 2 });
    rmSync(tmp, { recursive: true, force: true, maxRetries: 2 });
    if (gone()) rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
  }
}

/**
 * The build job: under the versions folder's lock (another job running: it returns `busy`), build each waiting
 * version, newest first, until none waits; a version left `building` by a job that ended counts as waiting. Runs at
 * below-normal priority (its builds inherit it). Returns the ids built and failed.
 */
export async function buildVersions(root: string, { env = process.env, make = viteBuild, lowPriority = true }: { env?: Env; make?: MakeBuild; lowPriority?: boolean } = {}): Promise<{ busy: boolean; built: string[]; failed: string[] }> {
  const built: string[] = [];
  const failed: string[] = [];
  const g = gitOf(root, env);
  if (!g) return { busy: false, built, failed };
  if (lowPriority) {
    try {
      os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // not allowed here: it builds at the usual priority
    }
  }
  const lockDir = path.join(root, VERSIONS_DIR);
  mkdirSync(lockDir, { recursive: true });
  try {
    await withBuildLock(lockDir, async () => {
      const tried = new Set<string>();
      for (;;) {
        const next = readVersions(root).find((v) => (v.state === 'waiting' || v.state === 'building') && !tried.has(v.id));
        if (!next) break;
        tried.add(next.id);
        await buildOne(root, g, next, { env, make });
        const after = readVersions(root).find((v) => v.id === next.id);
        (after?.state === 'ready' ? built : failed).push(next.id);
      }
      pruneVersions(root);
    }, { timeoutMs: 0, what: 'play versions build', staleMs: JOB_STALE_MS });
  } catch {
    return { busy: true, built, failed };
  }
  return { busy: false, built, failed };
}
