// Short look waves (2-4 items each, so each can be checked and reverted on its own, and a full scene
// review every few waves). `pixelriver wave start "<items>"` records a wave in .pixelriver/waves/waves.json: its 2-4 items, the scene, the base
// commit, the start time, a copy of the scene's newest capture (the base the wave is checked against) and a copy of
// every file already changed when it started (so a revert puts them back as they were, never as HEAD had them).
// `wave check` runs the scene's regression check against that base (scene-regress.mts regressScene, as
// `pixelriver scene regions --since` does) and keeps the region closeness before and after; `wave keep` commits through the
// normal scenario gate (`pixelriver scenario run --all --commit --wave <n>`: commands/scenario.mts calls waveForGate and
// waveGateLines) and prints the one-line owner report and the scene-review cadence; `wave revert` puts back the files
// the wave changed, and only those (git restore --source=<base> per path, or the saved copy; never git reset --hard),
// with a copy of each reverted file kept under the wave's folder. The project's records written during the wave (the
// wiki, pixelriver/targets/: the cadence, accepted changes, rounds, a log line or a "tried" entry on why the wave failed) are
// left alone unless named with --files, and the index of a file already changed at the start goes back to the start's
// (the index tree saved by git write-tree), so nothing the wave staged is committed by the next plain --commit.
//
// The cadence lives in the committed scenes.json (scene.review = { every, why, at }, default every 3 waves): waves kept
// since the scene's latest recorded round reaching it makes keep print "scene review due".
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GIT_GUARD, findGit, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { CliError, count, usage } from './output.mts';
import { toPosix } from './paths.mts';
import { runProcess } from './proc.mts';
import { targetArtDir } from './game-targets.mts';
import { measureScene, loadScenes, rendererOfCapture, sceneTarget, updateScenes } from './scene-store.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { errorMessage, field, isRecord } from './guards.mts';
import type { regressScene } from './scene-regress.mts';

type Env = Record<string, string | undefined>;
type Scene = ReturnType<typeof loadScenes>['scenes'][string];
/** How the wave found each file that was already changed when it started. */
type StartEntry =
  | { path: string; status: string; absent: true; unsaved?: undefined; folder?: undefined; saved?: undefined; untracked?: undefined; size?: undefined; mtimeMs?: undefined }
  | { path: string; status: string; unsaved: true; folder?: true; absent?: undefined; saved?: undefined; untracked?: undefined; size?: undefined; mtimeMs?: undefined }
  | { path: string; status: string; saved: string; untracked: boolean; size: number; mtimeMs: number; absent?: undefined; unsaved?: undefined; folder?: undefined };
type Deltas = Record<string, number[]>;
type Outcome = { at: string; committed: boolean; gate: string; sha?: string; reason?: unknown };
type CheckResult = ReturnType<typeof regressScene>;
type Check = ReturnType<typeof recordCheck>;
type Wave = {
  n: number;
  items: string[];
  scene: string;
  state: string;
  startedAt: string;
  base: { commit: string; index?: string; capture: string; shot: string | null; from: string; picked: string | null; renderer: string | null };
  start: StartEntry[];
  checks: Check[];
  keep?: Outcome;
  attempts?: Outcome[];
  partialReverts?: Array<{ at: string; files: string[]; why?: string }>;
  revert?: { at: string; files: string[]; kept: string; leftAlone?: string[]; why?: string };
};
type WavesData = { version: 1; waves: Wave[] };

export const WAVES_DIR = path.join('.pixelriver', 'waves');
export const WAVES_FILE = path.join(WAVES_DIR, 'waves.json');
export const MIN_ITEMS = 2;
export const MAX_ITEMS = 4;
/** Waves kept between full scene reviews unless the scene sets its own (pixelriver wave cadence <n>). */
export const DEFAULT_REVIEW_EVERY = 3;
/** The time aim of a short wave, minutes. */
export const WAVE_AIM = Object.freeze([20, 30]);
const MAX_ITEM_CHARS = 160;
const MAX_SAVED_BYTES = 20 * 1024 * 1024;
const MAX_START_BYTES = 200 * 1024 * 1024;
const MAX_START_FILES = 2000;
const GIT_MS = 60_000;
/** The most output one read-only git call of a wave may print (a status or diff of many thousand paths). */
const READ_MAX_BYTES = 256 * 1024 * 1024;
const BOM_RE = new RegExp(`^${String.fromCharCode(0xfeff)}`);

const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const clip = (s: unknown, n: number) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};
const rel = (root: string, abs: string) => toPosix(path.relative(root, abs)) || toPosix(abs);
const minutesSince = (at: string, now: Date) => Math.max(0, Math.round((now.getTime() - Date.parse(at)) / 60000));
const isDir = (abs: string) => {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
};

/**
 * The project's records: the wiki, pixelriver/targets/ (scenes.json with its cadence, accepted changes and rounds,
 * game-targets.json), the sources and the project file. Written during a wave on purpose, never the wave's look work:
 * a revert leaves them alone unless named, and a change to one after the capture does not make a check stale.
 */
export const isRecordPath = (p: string) => /^pixelriver\/(wiki|targets|sources)\//.test(p) || p === 'pixelriver/project.json';

// ---------------------------------------------------------------------------------------------------- the store

/** The store, or an empty one. A file that does not parse is refused (never overwritten). */
export function readWaves(root: string): WavesData {
  const file = path.join(root, WAVES_FILE);
  if (!existsSync(file)) return { version: 1, waves: [] };
  let d;
  try {
    d = JSON.parse(readFileSync(file, 'utf8').replace(BOM_RE, ''));
  } catch (err) {
    throw fail(`${toPosix(WAVES_FILE)} is not valid JSON (${errorMessage(err)})`, 'waves-invalid', 'fix or move the file; pixelriver wave start then begins a new one');
  }
  if (!isRecord(d) || d.version !== 1 || !Array.isArray(d.waves)) throw fail(`${toPosix(WAVES_FILE)} is not a waves store ({ version: 1, waves: [...] })`, 'waves-invalid');
  // the store's own shape is checked above (version, waves is a list); each wave inside is not validated
  return d as WavesData;
}

export function saveWaves(root: string, data: WavesData) {
  writeJsonAtomic(path.join(root, WAVES_FILE), data);
}

export const openWave = (data: WavesData) => data.waves.find((w) => w.state === 'open') ?? null;

/** A wave by "4", "w4" or "latest" (the newest); null when there is none. */
export function findWave(data: WavesData, spec: unknown = 'latest') {
  if (spec === 'latest' || spec === undefined || spec === null || spec === true) return data.waves.at(-1) ?? null;
  const m = /^w?(\d{1,5})$/i.exec(String(spec).trim());
  if (!m) throw fail(`a wave is named by its number (4 or w4), got "${clip(spec, 30)}"`, 'wave-unknown');
  return data.waves.find((w) => w.n === Number(m[1])) ?? null;
}

/** Items from the arguments: each argument, split at ";" or a line break; 2-4 of them. */
export function parseItems(args: unknown[]) {
  const items = args.flatMap((a) => String(a).split(/[;\r\n]+/)).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (items.length < MIN_ITEMS || items.length > MAX_ITEMS) {
    throw fail(`a short look wave holds ${MIN_ITEMS}-${MAX_ITEMS} items, so each one can be checked and reverted on its own (a full scene review follows every few kept waves); got ${items.length}`, 'wave-items', 'pixelriver wave start "<item>; <item>[; <item>]" (the top gaps: pixelriver scene gaps <scene> --min 7)');
  }
  const long = items.find((s) => s.length > MAX_ITEM_CHARS);
  if (long) throw fail(`an item is longer than ${MAX_ITEM_CHARS} characters: "${clip(long, 60)}": name it in a few words`, 'wave-items');
  return items;
}

// ------------------------------------------------------------------------------------------------------ git

/**
 * A git call of a wave that writes (add, restore, rm, write-tree) in the project folder, with the caller's whole
 * environment; paths are literal (a file named "a[1].ts" is that file, not a glob); no fsmonitor hook runs
 * (GIT_GUARD). The wave's reads go through gitRead.
 */
export async function git(root: string, args: string[], { env = process.env, bin = findGit(root, env) }: { env?: Env; bin?: string | null } = {}) {
  if (!bin) throw fail('pixelriver wave needs git on PATH (none found outside the project)', 'wave-git');
  return runProcess({ cmd: bin, args: [...GIT_GUARD, ...args], cwd: root, env: { ...env, GIT_LITERAL_PATHSPECS: '1' }, timeoutMs: GIT_MS });
}

/**
 * A read-only git call of a wave (status, diff, ls-files, cat-file, rev-parse) in the project folder, through
 * git-exec.mts gitSync: the reduced environment, literal paths, and no fsmonitor, textconv or external diff command
 * and no content filter of the repository's own config (a changed file is compared as its raw bytes). Refused when
 * those filters cannot be listed or switched off. `{ code, stdout, stderr, error }`: `code` is null when git could not
 * start, timed out or printed more than READ_MAX_BYTES.
 */
export function gitRead(root: string, args: string[], { env = process.env, bin = findGit(root, env) }: { env?: Env; bin?: string | null } = {}) {
  if (!bin) throw fail('pixelriver wave needs git on PATH (none found outside the project)', 'wave-git');
  const filters = repositoryFiltersOf(root, bin, env);
  if (filters === null) throw fail(`git could not list the content filters of the repository in ${toPosix(root)} (git config --get-regexp filter), or one has a name that cannot be switched off, so the wave does not compare its files`, 'wave-git');
  const r = gitSync(bin, root, args, { env, timeout: GIT_MS, maxBuffer: READ_MAX_BYTES, filters, literalPaths: true });
  return { code: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ? `${field(r.error, 'code') ?? ''} ${r.error.message ?? ''}`.trim() : null };
}

/** The index as a tree (git write-tree: every staged entry), or null when it cannot be written (unmerged paths). */
export async function indexTree(root: string, env: Env = process.env) {
  const r = await git(root, ['write-tree'], { env });
  const tree = r.code === 0 ? r.stdout.trim() : '';
  return /^[0-9a-f]{40,64}$/.test(tree) ? tree : null;
}

/**
 * Put the index entries of `paths` back as `tree` holds them (a path not in it leaves the index); the working tree is
 * not touched. Returns the paths git refused (a path in neither the tree nor the index matches nothing: not one).
 */
export async function restoreIndex(root: string, tree: string | null, paths: string[], env: Env = process.env) {
  if (!tree || !paths.length) return [];
  const all = await git(root, ['restore', `--source=${tree}`, '--staged', '--', ...paths], { env });
  if (all.code === 0) return [];
  const failed: string[] = [];
  for (const p of paths) {
    const one = await git(root, ['restore', `--source=${tree}`, '--staged', '--', p], { env });
    if (one.code !== 0 && !/did not match any file/i.test(one.stderr)) failed.push(p);
  }
  return failed;
}

/** HEAD, the repository top and the project's prefix in it; refused outside a repository or before the first commit. */
async function repoOf(root: string, env: Env) {
  const r = gitRead(root, ['rev-parse', '--show-toplevel', '--show-prefix', 'HEAD'], { env });
  if (r.code !== 0) throw fail(`${toPosix(root)} is not a git repository with a commit (${clip(r.stderr || r.error, 120)})`, 'wave-git', 'git init and commit first: a wave starts from a commit');
  // the prefix is git's own name for the project folder in the repository ("" at the top, else "games/g1/"): it holds
  // when the project path goes through a symlink or junction and the top is the resolved path
  const [top, prefix, head] = r.stdout.split(/\r?\n/).map((l) => l.trim());
  // a repository above the project (a home folder under git) that tracks none of its files is not the project's
  if (prefix) {
    const tracked = gitRead(root, ['ls-files', '-z', '--', '.'], { env });
    if (tracked.code !== 0 || !tracked.stdout) throw fail(`${toPosix(root)} is not a git repository with a commit: ${toPosix(top)} is above it and tracks none of its files`, 'wave-git', 'git init and commit in the game folder first: a wave starts from a commit');
  }
  return { top, prefix, head };
}

/**
 * A path git status names from the repository's top, as project-relative posix (a folder without its trailing slash);
 * null when it is outside `prefix`.
 */
const inProject = (p: string, prefix: string) => (p && p.startsWith(prefix) && p.length > prefix.length ? p.slice(prefix.length).replace(/\/+$/, '') || null : null);

/**
 * The project's changed paths now (tracked changes and untracked files, project-relative posix), from git status;
 * .pixelriver/ is never one.
 */
async function changedNow(root: string, prefix: string, env: Env) {
  const r = gitRead(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'], { env });
  if (r.code !== 0) throw fail(`git status failed: ${clip(r.stderr || r.error, 160)}`, 'wave-git');
  const parts = r.stdout.split('\0');
  const out = new Map<string, { status: string; untracked?: boolean }>();
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    const xy = e.slice(0, 2);
    const p = inProject(e.slice(3), prefix);
    // a rename or copy carries its old path next
    if (xy[0] === 'R' || xy[0] === 'C') {
      const o = inProject(parts[++i], prefix);
      if (o && !o.startsWith('.pixelriver/')) out.set(o, { status: 'D ' });
    }
    if (!p || p.startsWith('.pixelriver/')) continue;
    out.set(p, { status: xy, untracked: xy === '??' });
  }
  return out;
}

/** Tracked paths that differ from `base` in the working tree now (project-relative). */
async function diffSince(root: string, base: string, env: Env) {
  const r = gitRead(root, ['diff', '--name-only', '-z', '--relative', base, '--', '.'], { env });
  if (r.code !== 0) throw fail(`git diff against ${base.slice(0, 7)} failed: ${clip(r.stderr || r.error, 160)}`, 'wave-git');
  return r.stdout.split('\0').filter(Boolean).map(toPosix).filter((p) => !p.startsWith('.pixelriver/'));
}

/**
 * Is `p` (project-relative) in commit `base`? "<rev>:<path>" reads the path from the repository's top, so a project
 * inside a parent repository names it from here: "<rev>:./<path>".
 */
async function inCommit(root: string, base: string, p: string, env: Env) {
  const r = gitRead(root, ['cat-file', '-e', `${base}:./${p}`], { env });
  return r.code === 0;
}

// --------------------------------------------------------------------------------------------- start and files

const waveDir = (root: string, n: number) => path.join(root, WAVES_DIR, `w${n}`);

/**
 * The next wave's number: past every wave in the store and every w<k> folder (a store moved aside after it broke
 * leaves its folders, whose reverted/ copies may be the only copy of reverted work: never reused).
 */
function nextWaveNumber(root: string, data: WavesData) {
  let n = data.waves.reduce((m, w) => Math.max(m, Number.isInteger(w.n) ? w.n : 0), 0);
  try {
    for (const e of readdirSync(path.join(root, WAVES_DIR), { withFileTypes: true })) {
      const m = /^w(\d{1,5})$/.exec(e.name);
      if (m && e.isDirectory()) n = Math.max(n, Number(m[1]));
    }
  } catch {
    // no waves folder yet
  }
  return n + 1;
}

/** The scene a wave is about: --scene, else the only scene there is (else the only one with a locked lead). */
export function waveScene(root: string, sceneId: string | null = null) {
  const data = loadScenes(root);
  const ids = Object.keys(data.scenes);
  if (sceneId) {
    if (!data.scenes[sceneId]) throw fail(`no scene "${clip(sceneId, 40)}"${ids.length ? ` (scenes: ${ids.join(', ')})` : ' (none yet)'}`, 'wave-scene', `pixelriver scene set ${sceneId} --script <file.json> --shot <name>`);
    return { id: sceneId, scene: data.scenes[sceneId] };
  }
  if (ids.length === 1) return { id: ids[0], scene: data.scenes[ids[0]] };
  // scoped passes (pixelriver scene open) add scenes with no lead yet (a feature, an effect): a wave is checked against a lead
  const led = ids.filter((id) => sceneTarget(root, data.scenes[id]));
  if (led.length === 1) return { id: led[0], scene: data.scenes[led[0]] };
  if (!ids.length) throw fail('no scene to check the wave against: a look wave is checked against a scene\'s lead', 'wave-scene', `pixelriver scene set <scene> --script <file.json> --shot <name> (its lead: ${targetArtDir(root)}/<scene>.png)`);
  throw fail(`which scene is the wave about? --scene ${ids.join(' | --scene ')}`, 'wave-scene');
}

/** The newest playtest run of the scene's recipe that holds its shot: { dir, file, mtimeMs }, or null. */
function newestRecipeRun(root: string, scene: Scene) {
  const script = scene.capture?.script;
  const shot = scene.capture?.shot;
  if (!script || !shot) return null;
  const hits: Array<{ dir: string; file: string; mtimeMs: number; failed: unknown[] | null }> = [];
  const visit = (dir: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === 'report.json')) {
      const png = path.join(dir, `${shot}.png`);
      if (existsSync(png)) {
        try {
          const rep = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8').replace(BOM_RE, ''));
          if (toPosix(String(rep.script ?? '')) === script) hits.push({ dir, file: png, mtimeMs: statSync(png).mtimeMs, failed: rep.ok === false ? (rep.failedSteps ?? []) : null });
        } catch {
          // unreadable report
        }
      }
    }
    if (depth >= 5) return;
    for (const e of entries) if (e.isDirectory() && !['node_modules', 'scene', 'waves', 'retired', 'cache', 'preview-build', 'prod-build'].includes(e.name)) visit(path.join(dir, e.name), depth + 1);
  };
  visit(path.join(root, '.pixelriver'), 0);
  hits.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return hits[0] ?? null;
}

/** Copy the base capture into the wave's folder, file times kept (the regression check orders captures by them). */
function keepBase(root: string, n: number, spec: string, cwd: string, scene: Scene) {
  const dest = path.join(waveDir(root, n), 'base');
  mkdirSync(dest, { recursive: true });
  const abs = path.resolve(cwd, spec);
  let st;
  try {
    st = statSync(abs);
  } catch {
    throw fail(`--base ${toPosix(spec)}: no such file or folder`, 'wave-base', 'a PNG of the scene at its lead\'s framing, or the playtest run folder that holds it');
  }
  const copy = (from: string, to: string) => {
    copyFileSync(from, to);
    const t = statSync(from);
    utimesSync(to, t.atime, t.mtime);
  };
  if (st.isFile()) {
    if (!/\.png$/i.test(abs)) throw fail(`--base ${toPosix(spec)} is not a PNG`, 'wave-base');
    const name = scene.capture?.shot ? `${scene.capture.shot}.png` : path.basename(abs);
    copy(abs, path.join(dest, name));
    const rep = path.join(path.dirname(abs), 'report.json');
    if (existsSync(rep)) copy(rep, path.join(dest, 'report.json'));
    return { dir: dest, from: abs, file: path.join(dest, name) };
  }
  const pngs = readdirSync(abs).filter((f) => /\.png$/i.test(f) && statSync(path.join(abs, f)).isFile());
  if (!pngs.length) throw fail(`--base ${toPosix(spec)} holds no PNG`, 'wave-base');
  for (const f of [...pngs, ...(existsSync(path.join(abs, 'report.json')) ? ['report.json'] : [])]) copy(path.join(abs, f), path.join(dest, f));
  const shot = scene.capture?.shot && pngs.includes(`${scene.capture.shot}.png`) ? `${scene.capture.shot}.png` : pngs.length === 1 ? pngs[0] : null;
  return { dir: dest, from: abs, file: shot ? path.join(dest, shot) : null };
}

/**
 * Start a wave. Refused while another is open, outside git, with 1 or 5+ items, or with no base capture.
 */
export async function startWave(root: string, { items, scene: sceneId = null, base = null, cwd, now = new Date(), env = process.env }: { items: string[]; scene?: string | null; base?: string | null; cwd: string; now?: Date; env?: Env }) {
  const list = parseItems(items);
  const data = readWaves(root);
  const open = openWave(data);
  if (open) throw fail(`wave ${open.n} is open (started ${minutesSince(open.startedAt, now)} min ago: ${open.items.join('; ')}): keep it or revert it first`, 'wave-open', `pixelriver wave keep (commits it through the gate) or pixelriver wave revert`);
  const { id, scene } = waveScene(root, sceneId);
  if (!sceneTarget(root, scene)) throw fail(`the lead of ${id} is missing`, 'wave-scene');
  const n = nextWaveNumber(root, data);
  // the base capture: --base, else the newest run of the scene's recipe
  let from = base;
  let picked = null;
  let baseNote = null;
  if (!from) {
    const run = newestRecipeRun(root, scene);
    if (!run) {
      throw fail(`no capture of ${id} to keep as the wave's base`, 'wave-base', scene.capture?.script ? `capture it first: pixelriver playtest script ${scene.capture.script}, then pixelriver wave start again (or --base <png|run folder>)` : `pixelriver scene set ${id} --script <file.json> --shot <name>, capture it with pixelriver playtest script, then pixelriver wave start again (or --base <png|run folder>)`);
    }
    from = run.dir;
    // newestRecipeRun finds a run only for a scene with a capture recipe
    picked = `the newest run of ${scene.capture!.script}`;
    if (run.failed) baseNote = `the base run ${rel(root, run.dir)} did not pass (failed step${run.failed.length === 1 ? '' : 's'} ${run.failed.join(', ') || '?'}): its shots are used as they were taken`;
  }
  const repo = await repoOf(root, env);
  const dirty = await changedNow(root, repo.prefix, env);
  // the index as the wave starts: a revert puts back the index entries of the files already changed, not only their bytes
  const index = await indexTree(root, env);
  if (!index) throw fail('git could not write the index as a tree (unmerged paths: a merge, rebase or cherry-pick is in progress)', 'wave-git', 'finish or abort it, then pixelriver wave start again');
  const dir = waveDir(root, n);
  // a fresh folder (nextWaveNumber is past every existing one); removed again when the start fails
  mkdirSync(dir, { recursive: true });
  const start: StartEntry[] = [];
  const notes = baseNote ? [baseNote] : [];
  let kept;
  try {
    kept = keepBase(root, n, from, cwd, scene);
    // every file already changed: its bytes now, so a revert restores the wave's start and not HEAD
    let savedBytes = 0;
    const unsaved = [];
    const folders = [];
    for (const [p, info] of dirty) {
      const abs = path.join(root, p);
      if (!existsSync(abs)) {
        start.push({ path: p, status: info.status, absent: true });
        continue;
      }
      // a nested repository or a submodule shows as its folder: never copied, staged or reverted by a wave
      if (isDir(abs)) {
        start.push({ path: p, status: info.status, unsaved: true, folder: true });
        folders.push(p);
        continue;
      }
      const size = statSync(abs).size;
      // copies stay small: a huge file, or past the total, is left alone by a revert (and named)
      if (size > MAX_SAVED_BYTES || savedBytes + size > MAX_START_BYTES || start.length >= MAX_START_FILES) {
        start.push({ path: p, status: info.status, unsaved: true });
        unsaved.push(p);
        continue;
      }
      savedBytes += size;
      const copy = path.join(dir, 'start', ...p.split('/'));
      mkdirSync(path.dirname(copy), { recursive: true });
      copyFileSync(abs, copy);
      start.push({ path: p, status: info.status, untracked: Boolean(info.untracked), saved: rel(root, copy), size, mtimeMs: statSync(abs).mtimeMs });
    }
    if (unsaved.length) notes.push(`${count(unsaved.length, 'file')} already changed ${unsaved.length === 1 ? 'was' : 'were'} not copied (too large, or past ${MAX_START_FILES} files / ${MAX_START_BYTES / 1048576} MB): ${unsaved.slice(0, 3).join(', ')}${unsaved.length > 3 ? ', …' : ''}; a revert leaves ${unsaved.length === 1 ? 'it' : 'them'} alone`);
    if (folders.length) notes.push(`${count(folders.length, 'changed folder')} ${folders.length === 1 ? 'is' : 'are'} a nested repository or a submodule (${folders.slice(0, 3).join(', ')}${folders.length > 3 ? ', …' : ''}): a wave never copies, stages or reverts them`);
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    if (err instanceof CliError) throw err;
    throw fail(`wave ${n} not started: copying the files already changed failed (${clip(errorMessage(err) ?? err, 200)}); nothing was recorded`, 'wave-start');
  }
  // a base older than a change already made does not show the tree the wave starts from
  const baseTime = kept.file ? statSync(kept.file).mtimeMs : 0;
  const newer = start.filter((s) => s.mtimeMs && s.mtimeMs > baseTime + 1000).map((s) => s.path);
  if (newer.length) notes.push(`the base capture is older than ${newer.slice(0, 3).join(', ')}${newer.length > 3 ? ` and ${newer.length - 3} more` : ''}: it may not show the tree this wave starts from; capture again and start with --base <run folder> for a fair check`);
  // a capture taken before the last wave was kept or reverted shows that wave's tree, not this one's
  const last = data.waves.filter((w) => w.keep?.at || w.revert?.at).at(-1);
  // the filter above keeps only waves with a keep or revert time
  const ended = last ? Date.parse((last.keep?.at ?? last.revert?.at)!) : 0;
  // ended is 0 without a last wave, so a later end means there is one
  if (baseTime && ended > baseTime + 1000) notes.push(`the base capture was taken before wave ${last!.n} was ${last!.state} (${last!.state === 'kept' ? 'committed' : 'put back'}): capture again (pixelriver playtest script ${scene.capture?.script ?? '<recipe>'}) and start again on it: pixelriver wave revert closes this wave while it has changed nothing`);
  const renderer = kept.file ? rendererOfCapture(root, kept.file)?.renderer.label ?? null : null;
  const wave = {
    n,
    items: list,
    scene: id,
    state: 'open',
    startedAt: iso(now),
    base: { commit: repo.head, index, capture: rel(root, kept.dir), shot: kept.file ? rel(root, kept.file) : null, from: rel(root, kept.from), picked, renderer },
    start,
    checks: [],
  };
  data.waves.push(wave);
  saveWaves(root, data);
  return { wave, notes, cadence: cadenceOf(root, id, data, now) };
}

/**
 * The files this wave changed: tracked files that differ from the base commit and were clean when it started, new
 * untracked files, and files already changed at the start whose bytes changed since. Each with how a revert puts it
 * back: from the base commit (git restore), from the start copy, or removed (new in the wave). `skipped`: changed paths
 * a wave never touches (a nested repository or submodule folder, a file too large to copy at the start).
 */
export async function waveFiles(root: string, wave: Wave, { env = process.env }: { env?: Env } = {}) {
  const repo = await repoOf(root, env);
  const startOf = new Map(wave.start.map((s) => [s.path, s]));
  const now = await changedNow(root, repo.prefix, env);
  const differ = new Set(await diffSince(root, wave.base.commit, env));
  const out: Array<{ path: string; how: 'remove' | 'start-copy' | 'base'; start?: true; why: string }> = [];
  const skipped: Array<{ path: string; why: string }> = [];
  const seen = new Set<string>();
  const consider = async (p: string) => {
    if (seen.has(p) || p.startsWith('.pixelriver/')) return;
    seen.add(p);
    const s = startOf.get(p);
    const abs = path.join(root, p);
    const exists = existsSync(abs);
    if (exists && isDir(abs)) {
      skipped.push({ path: p, why: 'a nested repository or a submodule' });
      return;
    }
    if (s) {
      if (s.unsaved) {
        skipped.push({ path: p, why: s.folder ? 'a nested repository or a submodule' : 'already changed at the start and too large to copy' });
        return;
      }
      if (s.absent) {
        if (exists) out.push({ path: p, how: 'remove', start: true, why: 'deleted when the wave started, back now' });
        return;
      }
      const savedAbs = path.join(root, s.saved);
      if (!existsSync(savedAbs)) throw fail(`the start copy of ${p} (${toPosix(s.saved)}) is missing, so the wave cannot tell what to put back`, 'wave-start-copy', `restore ${toPosix(s.saved)} from a backup, or put ${p} back by hand and run pixelriver wave revert --files <the other files>`);
      const was = readFileSync(savedAbs);
      if (!exists) out.push({ path: p, how: 'start-copy', why: 'deleted during the wave' });
      else if (!was.equals(readFileSync(abs))) out.push({ path: p, how: 'start-copy', why: 'changed again during the wave' });
      return;
    }
    const info = now.get(p);
    if (info?.untracked) out.push({ path: p, how: 'remove', why: 'new in the wave' });
    else if (differ.has(p) || info) out.push({ path: p, how: (await inCommit(root, wave.base.commit, p, env)) ? 'base' : 'remove', why: exists ? 'changed in the wave' : 'deleted in the wave' });
  };
  for (const p of [...differ, ...now.keys(), ...startOf.keys()]) await consider(p);
  return { files: out.sort((a, b) => a.path.localeCompare(b.path)), head: repo.head, skipped: skipped.sort((a, b) => a.path.localeCompare(b.path)) };
}

// ------------------------------------------------------------------------------------------------------ check

/** Closeness per region (named, else the thirds) of a capture on the scene; null when it cannot be measured. */
function regionCloseness(root: string, id: string, scene: Scene, file: string) {
  try {
    const m = measureScene(root, id, scene, file);
    return Object.fromEntries(m.regions.filter((r) => !r.empty).map((r) => [r.name, r.closeness]));
  } catch {
    return null;
  }
}

/** The region closeness before (the base) and now: { name: [before, now] } for the regions both measure. */
export function regionDeltas(before: Record<string, number> | null, now: Record<string, number> | null) {
  if (!before || !now) return null;
  return Object.fromEntries(Object.keys(now).filter((k) => typeof before[k] === 'number').map((k) => [k, [before[k], now[k]]]));
}

export const deltasText = (d: Deltas | null | undefined, max = 8) => {
  if (!d || !Object.keys(d).length) return 'no region measured';
  const rows = Object.entries(d).sort((a, b) => Math.abs(b[1][1] - b[1][0]) - Math.abs(a[1][1] - a[1][0]));
  const moved = rows.filter(([, [a, b]]) => a !== b);
  const same = rows.length - moved.length;
  if (!moved.length) return `unchanged (${rows.slice(0, 3).map(([k, [a]]) => `${k} ${a}`).join(', ')}${rows.length > 3 ? ', …' : ''})`;
  const shown = moved.slice(0, max).map(([k, [a, b]]) => `${k} ${a}->${b} (${b > a ? '+' : ''}${b - a})`);
  const rest = moved.length - shown.length;
  return `${shown.join(', ')}${rest ? `, ${rest} more moved less` : ''}${same ? `, ${same} unchanged` : ''}`;
};

/** The newest file time of the capture's shots the check compared (ms), or null. */
export function captureTime(root: string, result: CheckResult) {
  let t = null;
  for (const s of result.shots ?? []) {
    try {
      const m = statSync(path.join(root, s.now)).mtimeMs;
      if (t === null || m > t) t = m;
    } catch {
      // a shot that is gone
    }
  }
  return t;
}

/**
 * The new capture's playtest run did not pass (its report.json beside the lead's shot says ok false): `{ run, steps }`
 * (its folder and failed step numbers), or null (it passed, or no report). Its shots may not be the recipe's framing
 * (a setup that failed, a state the script never reached), so the check says so and keep refuses it (otherwise a
 * capture "NOT ok: failed step 4" could be checked clean and kept).
 */
export function failedCaptureRun(root: string, result: CheckResult) {
  const lead = result.shots?.find((s) => s.lead) ?? result.shots?.[0];
  if (!lead?.now) return null;
  const dir = path.dirname(path.join(root, lead.now));
  try {
    const rep = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8').replace(BOM_RE, ''));
    return rep.ok === false ? { run: rel(root, dir), steps: Array.isArray(rep.failedSteps) ? rep.failedSteps : [] } : null;
  } catch {
    return null;
  }
}

/**
 * Record a check of the open wave: the regression check result (from regressScene), the region closeness of the
 * lead's shot before and now, the capture's time and `stale` (a wave file changed after the capture: the check did not
 * see it). Returns the recorded check.
 */
export function recordCheck(root: string, wave: Wave, result: CheckResult, { now = new Date(), stale = null }: { now?: Date; stale?: unknown } = {}) {
  const data = readWaves(root);
  // the caller's wave, read from waves.json (this module's own file, from which no command removes a wave): not
  // looked up again here; a missing one throws a TypeError below, as before
  const w = data.waves.find((x) => x.n === wave.n)!;
  const { scene } = waveScene(root, w.scene);
  const lead = result.shots.find((s) => s.lead) ?? result.shots[0];
  const before = lead ? regionCloseness(root, w.scene, scene, path.join(root, lead.prev)) : null;
  const after = lead ? regionCloseness(root, w.scene, scene, path.join(root, lead.now)) : null;
  const mixed = result.rendererChanged[0] ?? null;
  const shotAt = captureTime(root, result);
  const check = {
    at: iso(now),
    capture: result.capture,
    captureMtimeMs: shotAt,
    leadShot: lead ? lead.now : null,
    open: result.open.map((o) => ({ shot: o.shot, cell: o.cell, flags: o.flags.map((f) => f.text) })),
    rendererChanged: result.rendererChanged.length > 0,
    ...(mixed ? { renderers: { prev: mixed.prev ?? null, now: mixed.now ?? null } } : {}),
    stale,
    failedRun: failedCaptureRun(root, result),
    exitCode: result.exitCode,
    regions: regionDeltas(before, after),
    sheet: result.sheet,
  };
  w.checks.push(check);
  saveWaves(root, data);
  return check;
}

const isSoftware = (label: unknown) => /swiftshader|software/i.test(String(label ?? ''));

/** How to capture again on the base's renderer. */
function rendererFix(wave: Wave, check: Check) {
  const want = check.renderers?.prev ?? wave.base.renderer ?? null;
  if (!want) return 'capture again on the renderer the base ran on, then pixelriver wave check';
  return `capture again on ${want} like the base (${isSoftware(want) ? 'without PIXELRIVER_PLAYTEST_GPU=1: the default SwiftShader' : 'PIXELRIVER_PLAYTEST_GPU=1 runs the capture on the GPU'}), then pixelriver wave check`;
}

/** The check failed only because the base and the new capture ran on different renderers. */
const rendererOnly = (check: Check) => check.exitCode !== 0 && !check.open.length && check.rendererChanged;

/** The wave's check lines: per region the closeness change, the cells that regressed, what to do next. */
export function checkLines(wave: Wave, check: Check) {
  const lines = [];
  const regions = check.open.filter((o) => !/^g\d\d$/.test(o.cell));
  const cells = check.open.filter((o) => /^g\d\d$/.test(o.cell));
  const head = check.exitCode === 0 ? 'clean' : check.open.length ? `${check.open.length} regression${check.open.length === 1 ? '' : 's'}` : 'not like for like';
  const renderers = check.renderers ? ` (base on ${check.renderers.prev ?? '?'}, new on ${check.renderers.now ?? '?'})` : '';
  lines.push(`wave ${wave.n} check: ${head}${check.open.length ? ` (${regions.length} named region${regions.length === 1 ? '' : 's'}${regions.length ? `: ${regions.map((o) => `${o.cell} ${o.flags.join(', ')}`).join('; ')}` : ''}${cells.length ? `; ${cells.length} grid cell${cells.length === 1 ? '' : 's'}: ${cells.map((o) => o.cell).join(', ')}` : ''})` : ''}${check.rendererChanged ? `; the base and the new capture ran on different renderers${renderers}` : ''}`);
  lines.push(`regions against the lead (closeness, base -> now): ${deltasText(check.regions)}`);
  if (check.failedRun) lines.push(`warning: the new capture's run ${check.failedRun.run} did not pass (failed step${check.failedRun.steps.length === 1 ? '' : 's'} ${check.failedRun.steps.join(', ') || '?'}): its shots may not be the recipe's framing, so keep refuses this check`);
  if (check.stale) {
    lines.push(`warning: ${check.stale} changed after this capture (${check.capture}), so the check compared a tree without that change and keep refuses it`);
    lines.push(`next: capture the scene again (after the last edit), then pixelriver wave check`);
  } else if (check.failedRun) lines.push(`next: fix the failed step, capture ${wave.scene} again with a run that passes (pixelriver playtest script <its recipe>), then pixelriver wave check`);
  else if (check.exitCode === 0) lines.push('next: pixelriver wave keep (commits the wave through the gate and prints the owner line)');
  else if (rendererOnly(check)) lines.push(`next: ${rendererFix(wave, check)} (--accept cannot accept a renderer difference)`);
  else lines.push(`next: fix them, accept an intended change (pixelriver wave check --accept <cell>="<why>"), or pixelriver wave revert${check.rendererChanged ? `; and ${rendererFix(wave, check)}` : ''}`);
  return lines;
}

// ---------------------------------------------------------------------------------------------------- the gate

/** The commit message of a wave, built from its items and its last check. */
export function waveMessage(wave: Wave) {
  const check = wave.checks.at(-1);
  return [
    `Wave ${wave.n} (${wave.scene} look): ${wave.items.join('; ')}`,
    '',
    ...(check?.regions ? [`Regions against the lead (closeness, base -> now): ${deltasText(check.regions, 12)}.`] : []),
    ...(check ? [`Regression check against ${wave.base.capture}: ${check.exitCode === 0 ? 'clean' : `${count(check.open.length, 'flag')} open`}.`] : []),
  ].join('\n');
}

/**
 * `pixelriver scenario run --wave <n>`: the open wave the gate commits, refused before the run when it has no clean check or
 * files changed after its last check. `message` fills -m when the caller gave none.
 */
export function waveForGate(root: string, spec: unknown, flags: { commit?: unknown } = {}): { n: number; scene: string; message: string } {
  if (flags.commit !== true) usage('--wave goes with --commit: pixelriver scenario run --all --commit --wave <n> (pixelriver wave keep runs it)');
  const data = readWaves(root);
  const w = findWave(data, spec);
  if (!w) throw fail(`no wave ${clip(spec, 20)} (waves: ${data.waves.map((x) => x.n).join(', ') || 'none'})`, 'wave-unknown', 'pixelriver wave start "<items>"');
  if (w.state !== 'open') throw fail(`wave ${w.n} is ${w.state}${w.keep?.sha ? ` (${w.keep.sha.slice(0, 7)})` : ''}: only an open wave is committed`, 'wave-closed');
  const check = w.checks.at(-1);
  if (!check) throw fail(`NOT committed: wave ${w.n} has no check: run pixelriver wave check first (the regression check against its base); the gate was not run`, 'wave-unchecked');
  if (check.stale) throw fail(`NOT committed: ${check.stale} changed after the capture wave ${w.n}'s last check compared (${check.capture}): capture the scene again and run pixelriver wave check; the gate was not run`, 'wave-stale');
  if (check.failedRun) throw fail(`NOT committed: the capture wave ${w.n}'s last check compared came from a run that did not pass (${check.failedRun.run}, failed step${check.failedRun.steps.length === 1 ? '' : 's'} ${check.failedRun.steps.join(', ') || '?'}): capture the scene again with a run that passes and run pixelriver wave check; the gate was not run`, 'wave-failed-run');
  if (rendererOnly(check)) throw fail(`NOT committed: wave ${w.n}'s last check compared captures from different renderers (base on ${check.renderers?.prev ?? '?'}, new on ${check.renderers?.now ?? '?'}): ${rendererFix(w, check)}; the gate was not run`, 'wave-renderer');
  if (check.exitCode !== 0) throw fail(`NOT committed: wave ${w.n}'s last check found ${check.open.length ? count(check.open.length, 'problem') : 'renderer problems'} (${check.open.map((o) => o.cell).join(', ') || 'different renderers'}): fix and check again, accept intended changes (pixelriver wave check --accept <cell>="<why>"), or pixelriver wave revert; the gate was not run`, 'wave-regressed');
  return { n: w.n, scene: w.scene, message: waveMessage(w) };
}

/** A path under the project changed (mtime) more than a second after `t` (ms), or null. */
function changedAfter(root: string, paths: string[], t: number) {
  for (const p of paths) {
    try {
      if (statSync(path.join(root, p)).mtimeMs > t + 1000) return p;
    } catch {
      // deleted: git sees it
    }
  }
  return null;
}

/**
 * A wave file (not a record: isRecordPath) changed after the capture a check compared, or after the check itself:
 * `{ path, after: 'capture' | 'check' }`, or null. `captureMs` is the capture's newest shot time (captureTime).
 */
export async function staleAgainst(root: string, wave: Wave, { at, captureMs = null, env = process.env }: { at: string; captureMs?: number | null; env?: Env }) {
  const { files } = await waveFiles(root, wave, { env });
  const paths = files.map((f) => f.path).filter((p) => !isRecordPath(p));
  const checked = Date.parse(at);
  const shot = Number.isFinite(captureMs) ? captureMs : null;
  const ref = shot !== null && shot < checked ? shot : checked;
  const p = changedAfter(root, paths, ref);
  return p ? { path: p, after: ref === shot ? 'capture' : 'check' } : null;
}

/** Files changed after the capture the wave's last check compared, or after the check (it no longer shows them). */
export async function staleCheck(root: string, wave: Wave, { env = process.env }: { env?: Env } = {}) {
  const check = wave.checks.at(-1);
  if (!check) return null;
  return staleAgainst(root, wave, { at: check.at, captureMs: check.captureMtimeMs ?? null, env });
}

/** One line for the owner: the items, kept or reverted, the region deltas, the gate, one capture path. */
export function ownerLine(wave: Wave, { now = new Date() }: { now?: Date } = {}) {
  const check = wave.checks.at(-1);
  const mins = minutesSince(wave.startedAt, wave.keep?.at || wave.revert?.at ? new Date((wave.keep?.at ?? wave.revert?.at)!) : now);
  const head = `Wave ${wave.n} (${wave.scene}, ${wave.items.length} items, ${mins} min)`;
  // a reverted wave has its revert: revertWave sets both (waves.json, this module's own file, is not checked for it)
  if (wave.state === 'reverted') return `${head}: reverted ${wave.items.join('; ')}: ${count(wave.revert!.files.length, 'file')} back to ${wave.base.commit.slice(0, 7)}; capture ${wave.base.shot ?? wave.base.capture}`;
  // a committed outcome carries its sha (waveGateLines writes both; not checked here)
  const gate = wave.keep?.committed ? `${wave.keep.gate === 'green' ? 'gate green' : 'gate not proven in full (scenarios ran out of time)'}, committed ${wave.keep.sha!.slice(0, 7)}` : `gate ${wave.keep?.gate ?? 'not run'}, NOT committed`;
  return `${head}: kept ${wave.items.join('; ')}; regions ${deltasText(check?.regions, 4)}; ${gate}; capture ${check?.leadShot ?? wave.base.shot ?? wave.base.capture}`;
}

/**
 * After the gate of `scenario run --wave`: record the outcome on the wave (kept with its sha when committed; still
 * open when not) and return the lines to print: the owner line and the cadence once kept, else what to do.
 */
export function waveGateLines(root: string, gate: ReturnType<typeof waveForGate>, report: { ok?: unknown; commit?: { committed?: unknown; sha?: string; reason?: unknown; error?: unknown } }, { now = new Date() }: { now?: Date } = {}) {
  const data = readWaves(root);
  const w = data.waves.find((x) => x.n === gate.n);
  if (!w) return [];
  const committed = Boolean(report?.commit?.committed);
  const outcome: Outcome = { at: iso(now), committed, gate: report?.ok ? 'green' : committed ? 'not proven' : 'red', ...(committed ? { sha: report.commit!.sha } : { reason: report?.commit?.reason ?? report?.commit?.error ?? null }) };
  if (!committed) {
    w.attempts = [...(w.attempts ?? []), outcome];
    saveWaves(root, data);
    return [`wave ${w.n}: NOT kept (${outcome.reason ?? `the gate is ${outcome.gate}`}): fix it and run pixelriver wave keep again, or pixelriver wave revert`];
  }
  w.state = 'kept';
  w.keep = outcome;
  saveWaves(root, data);
  const c = cadenceOf(root, w.scene, data, now);
  return [`tell the owner: ${ownerLine(w, { now })}`, cadenceText(c)];
}

// ---------------------------------------------------------------------------------------------------- cadence

/** The scene's review cadence and the waves kept since its latest recorded round. */
export function cadenceOf(root: string, sceneId: string, data: WavesData = readWaves(root), now: Date = new Date()) {
  let scene = null;
  try {
    scene = loadScenes(root).scenes[sceneId] ?? null;
  } catch {
    scene = null;
  }
  // the integer test on the review's every proves the scene and its review there (scene-store keeps review unknown)
  const every = Number.isInteger(field(scene?.review, 'every')) && (scene!.review as { every: number }).every >= 1 ? (scene!.review as { every: number }).every : DEFAULT_REVIEW_EVERY;
  const last = [...(scene?.rounds ?? [])].sort((a, b) => b.n - a.n)[0] ?? null;
  // a round's at as scene record writes it: validateScenes does not check it is text
  const since = last?.at ? Date.parse(last.at as string) : 0;
  // a kept wave has its keep (waveGateLines sets state and keep together, waves.mts:719-720); the 0 is never reached
  const kept = data.waves.filter((w) => w.scene === sceneId && w.state === 'kept' && Date.parse((w.keep?.at ?? 0) as string) > since);
  return { scene: sceneId, every, own: Boolean(field(scene?.review, 'every')), why: field(scene?.review, 'why') ?? null, round: last?.n ?? null, kept: kept.length, due: kept.length >= every, at: iso(now) };
}

export function cadenceText(c: ReturnType<typeof cadenceOf>) {
  const since = c.round ? `since r${c.round}` : 'with no round recorded yet';
  if (c.due) return `scene review due: ${c.kept} wave${c.kept === 1 ? '' : 's'} kept ${since} (a full review every ${c.every}): run the full scene review round now: pixelriver scene packet ${c.scene}, run its workflow.js, then pixelriver scene record ${c.scene} <packet folder>`;
  return `scene review: ${c.kept} of ${c.every} wave${c.every === 1 ? '' : 's'} kept ${since} (the next full review after ${c.every - c.kept} more)`;
}

/** Set the scene's cadence: every n waves (1-6), with the words that set it. */
export function setCadence(root: string, sceneId: string, every: number, { why = null, now = new Date() }: { why?: string | null; now?: Date } = {}) {
  if (!Number.isInteger(every) || every < 1 || every > 6) throw fail(`the cadence is a whole number of waves from 1 to 6 (default ${DEFAULT_REVIEW_EVERY}: a full scene review every ${DEFAULT_REVIEW_EVERY} kept waves)`, 'wave-cadence');
  return updateScenes(root, (data) => {
    const s = data.scenes[sceneId];
    if (!s) throw fail(`no scene "${clip(sceneId, 40)}"`, 'wave-scene');
    s.review = { every, ...(why ? { why: clip(why, 400) } : {}), at: iso(now) };
    // the cadence this module writes, assigned on the line above (scene-store keeps the field unknown)
    return s.review as { every: number; why?: string; at: string };
  });
}

// ----------------------------------------------------------------------------------------------------- revert

/**
 * Put back the files the open wave changed (or only `only`): tracked files from the base commit (git restore
 * --source=<base> --staged --worktree, one call for them all), files already changed at the start from their start
 * copy with their index entries as the start had them (the index tree saved at the start), new files removed. Each
 * file's current bytes are kept first under .pixelriver/waves/w<n>/reverted/. The project's records (isRecordPath) written
 * during the wave are left alone unless named. Refused when HEAD moved since the start (a commit landed: its files are
 * not the wave's) unless the files are named.
 */
export async function revertWave(root: string, { only = null, dryRun = false, why = null, now = new Date(), env = process.env }: { only?: string[] | null; dryRun?: boolean; why?: string | null; now?: Date; env?: Env } = {}) {
  const data = readWaves(root);
  const w = openWave(data);
  if (!w) {
    const last = data.waves.at(-1);
    // a kept wave's keep is its committed outcome, with its sha (waveGateLines writes them; waves.json is not checked for it)
    if (last?.state === 'kept') throw fail(`wave ${last.n} was kept as ${last.keep!.sha!.slice(0, 7)}: undo it as a new commit with git revert ${last.keep!.sha!.slice(0, 7)}`, 'wave-closed');
    throw fail('no open wave to revert', 'wave-none', 'pixelriver wave start "<items>"');
  }
  const { files, head, skipped } = await waveFiles(root, w, { env });
  // the wave's work; the records written meanwhile stay unless named
  const work = files.filter((f) => !isRecordPath(f.path));
  const records = files.filter((f) => isRecordPath(f.path));
  let pick = work;
  if (only?.length) {
    const unknown = only.filter((p) => !files.some((f) => f.path === toPosix(p)));
    if (unknown.length) throw fail(`--files: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not changed by wave ${w.n} (it changed ${files.map((f) => f.path).join(', ') || 'nothing'})`, 'wave-files');
    pick = files.filter((f) => only.map(toPosix).includes(f.path));
  } else if (head !== w.base.commit) {
    throw fail(`HEAD moved since wave ${w.n} started (${w.base.commit.slice(0, 7)} -> ${head.slice(0, 7)}): a commit landed meanwhile, so the files that differ from the base are not all the wave's. Name the wave's files: pixelriver wave revert --files <a,b> (it changed ${work.map((f) => f.path).join(', ') || 'nothing but records'})`, 'wave-moved');
  }
  const leftAlone = records.filter((f) => !pick.includes(f));
  if (dryRun) return { wave: w, files: pick, leftAlone, skipped, dryRun: true as const };
  const keepDir = path.join(waveDir(root, w.n), 'reverted', iso(now).replace(/[-:]/g, ''));
  for (const f of pick) {
    const abs = path.join(root, f.path);
    if (existsSync(abs)) {
      const to = path.join(keepDir, ...f.path.split('/'));
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(abs, to);
    }
  }
  const fromBase = pick.filter((f) => f.how === 'base').map((f) => f.path);
  if (fromBase.length) {
    const r = await git(root, ['restore', `--source=${w.base.commit}`, '--staged', '--worktree', '--', ...fromBase], { env });
    if (r.code !== 0) throw fail(`git restore failed: ${clip(r.stderr || r.error, 200)} (nothing else was changed; the wave's files are kept under ${rel(root, keepDir)})`, 'wave-git');
  }
  const startOf = new Map(w.start.map((s) => [s.path, s]));
  for (const f of pick.filter((x) => x.how === 'start-copy')) {
    // waveFiles marks a file start-copy only when this wave's start saved a copy of it
    const s = startOf.get(f.path)!;
    const abs = path.join(root, f.path);
    mkdirSync(path.dirname(abs), { recursive: true });
    copyFileSync(path.join(root, s.saved!), abs);
  }
  const removed = pick.filter((x) => x.how === 'remove').map((x) => x.path);
  if (removed.length) {
    // a new file the wave staged leaves the index too (git rm --cached), then the working tree; a file that was
    // already deleted at the start gets its start index entry back below
    const added = pick.filter((x) => x.how === 'remove' && !x.start).map((x) => x.path);
    const staged = added.length ? gitRead(root, ['ls-files', '-z', '--', ...added], { env }) : { code: 1, stdout: '' };
    const tracked = staged.code === 0 ? staged.stdout.split('\0').filter(Boolean) : [];
    if (tracked.length) await git(root, ['rm', '--cached', '-q', '--', ...tracked], { env });
    for (const p of removed) rmSync(path.join(root, p), { force: true });
  }
  // files already changed at the start: their index entries as the start had them (anything the wave staged leaves)
  const fromStart = pick.filter((x) => x.how === 'start-copy' || (x.how === 'remove' && x.start)).map((x) => x.path);
  const notes = [];
  if (fromStart.length) {
    if (w.base.index) {
      const refused = await restoreIndex(root, w.base.index, fromStart, env);
      if (refused.length) notes.push(`git could not put back the index entries of ${refused.join(', ')}: check git status before the next commit`);
    } else notes.push(`this wave started before its index was saved: the index entries of ${fromStart.join(', ')} are as the wave left them (git restore --staged <file> unstages one)`);
  }
  const fresh = readWaves(root);
  // the open wave read above, from waves.json (this module's own file, from which no command removes a wave): not
  // looked up again here; a missing one throws a TypeError below, as before
  const fw = fresh.waves.find((x) => x.n === w.n)!;
  const partial = Boolean(only?.length) && work.some((f) => !pick.includes(f));
  if (partial) {
    fw.partialReverts = [...(fw.partialReverts ?? []), { at: iso(now), files: pick.map((f) => f.path), ...(why ? { why: clip(why, 300) } : {}) }];
  } else {
    fw.state = 'reverted';
    fw.revert = { at: iso(now), files: pick.map((f) => f.path), kept: rel(root, keepDir), ...(leftAlone.length ? { leftAlone: leftAlone.map((f) => f.path) } : {}), ...(why ? { why: clip(why, 300) } : {}) };
  }
  saveWaves(root, fresh);
  return { wave: fw, files: pick, kept: rel(root, keepDir), partial, left: work.filter((f) => !pick.includes(f)), leftAlone, skipped, notes };
}

// ----------------------------------------------------------------------------------------------------- status

/** The open wave (or the latest) as lines: items, minutes against the aim, base, checks, cadence. */
export function statusLines(root: string, data: WavesData, { now = new Date() }: { now?: Date } = {}) {
  const w = openWave(data) ?? data.waves.at(-1);
  if (!w) return ['no wave yet: pixelriver wave start "<item>; <item>[; <item>]" [--scene <s>] (2-4 items: a short look wave)'];
  const lines = [];
  if (w.state === 'open') {
    const mins = minutesSince(w.startedAt, now);
    lines.push(`wave ${w.n} open ${mins} min (aim ${WAVE_AIM[0]}-${WAVE_AIM[1]}${mins > WAVE_AIM[1] ? ': over, decide and commit it' : ''}), scene ${w.scene}, base ${w.base.commit.slice(0, 7)}`);
    w.items.forEach((it, i) => lines.push(`  w${w.n}.${i + 1} ${it}`));
    const c = w.checks.at(-1);
    lines.push(c ? `last check ${minutesSince(c.at, now)} min ago: ${c.exitCode === 0 ? 'clean' : `${count(c.open.length, 'regression')}`}; regions ${deltasText(c.regions, 4)}` : 'not checked yet: pixelriver wave check (after capturing the scene)');
  } else lines.push(ownerLine(w, { now }));
  lines.push(cadenceText(cadenceOf(root, w.scene, data, now)));
  return lines;
}
