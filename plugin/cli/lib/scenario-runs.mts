// What `pixelriver scenario run` remembers between runs: per scenario its last timing, whether it
// passed, the source files its last green run exercised (with their hashes) and the design pages as they were then.
// From that: `--changed` runs only the scenarios whose files changed plus a smoke set, a run prints its expected
// duration before it starts, and a failure is filed as a game bug, an intended design change, or an
// environment/capture problem.
//
// Which files a scenario exercised: Chromium's function-level coverage of the page (kit-driver startCoverage) plus the
// files it fetched. A dev server (Vite) serves each source module at its own URL, so a script URL names a source file;
// a module counts when one of its own functions ran in the run, or when it has no functions besides its top level (a
// data or constants file: its top level ran when it loaded). Other fetched files (index.html, CSS, JSON, images,
// audio) count when fetched. Why not the served module list alone: every module of a single-page game loads at boot,
// so "loaded" would select every scenario every time; executed functions are what tells the boss scenario from the
// title scenario. A module the run loaded but ran none of the own functions of (`export const JUMP = BASE * 2; export
// function debugDump() {}`) is kept apart (`loaded`, loadedFiles): a change there selects the scenario only when its
// top-level code, a value or the names of its functions changed (its recorded shape tells; with none, or one from
// before the names were kept, any change does), never for a change inside a function that never ran. The names count
// because the scanner cuts a function out of the rest with its name, and a module binds them when it loads: renaming
// `debugDump` breaks every importer of it, and renaming a handler a top-level value names (`HANDLERS = { jump: onJump }`)
// throws at load. A record from before `loaded` misses such a change, as it did (the smoke set and the full run at
// Finishing catch it), and so does one that loaded more than LOADED_CAP modules. A preview build is one bundle, so its
// runs record no files and always run; so does a run whose URLs name no code file (a bundling dev server, a base it
// cannot read).
//
// What the quick check selects by (quick-select.mts): per exercised code or JSON file (and loaded module) of a green
// run, its `shapes` entry, the source scan (fn-scan.mts) of the file as it was then, cut to the functions the run
// executed (V8 reports each by name, kit-driver coverageScripts; none for a loaded module), every top-level value, the
// rest and the names of all its functions. A file the scanner cannot read, or one saved during the run, has no entry,
// and the quick check takes it at file level.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { eolNormalized } from './eol.mts';
import { FN_SCAN_VERSION, scanJson, scanSource } from './fn-scan.mts';
import type { SourceShape } from './fn-scan.mts';
import { toPosix } from './paths.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { writeJsonAtomic } from './services/ledger.mts';

/** The per-scenario record (git-ignored, like every .pixelriver file). */
export const RUNS_FILE = path.join('.pixelriver', 'scenarios', 'runs.json');
const RUNS_SCHEMA = 1;
/** Source files that are code: they count by executed functions, not by being fetched. */
export const CODE_EXT = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;
/** A list of exercised files that names at least one code file (else it recorded nothing `--changed` can trust). */
const hasCode = (list: unknown) => Array.isArray(list) && list.some((rel: unknown) => CODE_EXT.test(String(rel)));
/** Dev-server URLs that are no source file of the game. */
const NOT_SOURCE = /^\/(?:@vite|@id|@react-refresh|node_modules)\/|\/node_modules\/|^\/\.vite\//;
/** A JSON value with fields (an object, as runs.json's records and the coverage are): checked before a field is read. */
const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** A runs record's `gpu` ({ at, status, from?, was? }) when it has one. */
export const gpuOf = (rec: unknown): Record<string, unknown> | null => (isFields(rec) && isFields(rec.gpu) ? rec.gpu : null);

/**
 * A picture the graphics card drew that no software frame decided on: its label ("title logo"), the size it was
 * taken at, its file (project-relative), whether it looks blank by itself, and what somebody who looked at it said it
 * shows (`pixelriver scenario meant`).
 */
export type OpenPicture = { label: string; size: string; file: string; flat?: true; meant?: string };
/**
 * What a run's GPU check leaves on a scenario's record beside its status: the sizes compared on these files, the size a
 * failed check failed at (none: the first), the pictures nothing was compared with, and when a software take of it last
 * ended with no picture.
 */
export type GpuMarks = { compared?: string[]; size?: string; pictures?: OpenPicture[]; tried?: string };

/** The pictures a scenario's GPU record holds (GpuMarks), read from a file anyone may have edited. */
export function picturesOf(gpu: unknown): OpenPicture[] {
  const list: unknown = isFields(gpu) ? gpu.pictures : null;
  return (Array.isArray(list) ? list : []).flatMap((p: unknown): OpenPicture[] => (isFields(p) && typeof p.label === 'string' && typeof p.file === 'string'
    ? [{ label: p.label, size: typeof p.size === 'string' ? p.size : '', file: p.file, ...(p.flat === true ? { flat: true } : {}), ...(typeof p.meant === 'string' && p.meant ? { meant: p.meant } : {}) }]
    : []));
}

/** Whether somebody looked at every picture a pending GPU record still holds and said it is meant: nothing is owed for it. */
function lookedAt(gpu: unknown): boolean {
  const pictures = picturesOf(gpu);
  return pictures.length > 0 && pictures.every((p) => p.meant);
}
// eolNormalized lives in the import-free eol.mts (the receipts' content hash uses it too); re-exported for its importers
export { eolNormalized };

/** A file's content hash (12 hex), text with LF line ends; null when it cannot be read. */
export function fileHash(file: string) {
  let buf;
  try {
    buf = readFileSync(file);
  } catch {
    return null;
  }
  return createHash('sha256').update(eolNormalized(buf, file)).digest('hex').slice(0, 12);
}

/** Hashes of project-relative files: `{ rel: hash|null }`. */
export function hashFiles(root: string, rels: string[]) {
  const out: Record<string, string | null> = {};
  for (const rel of rels) out[rel] = fileHash(path.join(root, rel));
  return out;
}

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * The project-relative file a URL of the game's server names, or null (another origin, a dev-server internal, a
 * dependency, or no such file). `/` is index.html; a path not found at the root is looked up under public/ (Vite
 * serves public/ at the root); `/@fs/<abs>` is an absolute path inside the project. `base` (a Vite `base` such as
 * `/game/`, viteBase) is stripped first.
 */
export function urlToFile(url: string, { origin, gameDir, root, base = null }: { origin: string; gameDir: string; root: string; base?: string | null }) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.origin !== origin) return null;
  let p;
  try {
    p = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  const b = typeof base === 'string' && base.replace(/^\/+|\/+$/g, '') ? `/${base.replace(/^\/+|\/+$/g, '')}/` : null;
  if (b && (p === b.slice(0, -1) || p.startsWith(b))) p = `/${p.slice(b.length)}`;
  if (NOT_SOURCE.test(p)) return null;
  const inRoot = (abs: string) => {
    const rel = path.relative(root, abs);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) && isFile(abs) ? toPosix(rel) : null;
  };
  if (p.startsWith('/@fs/')) return inRoot(path.resolve(p.slice(4).replace(/^\/([A-Za-z]:)/, '$1')));
  const rel = p === '/' || p.endsWith('/') ? `${p.slice(1)}index.html` : p.slice(1);
  return inRoot(path.resolve(gameDir, rel)) ?? inRoot(path.resolve(gameDir, 'public', rel));
}

/**
 * A Vite config's literal `base` (`base: '/game/'`) in the game folder, or null (none, `/`, or not a plain string
 * literal: URLs under such a base resolve to no file, so the run records none and always runs).
 */
export function viteBase(gameDir: string) {
  for (const f of ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cts', 'vite.config.cjs']) {
    let text;
    try {
      text = readFileSync(path.join(gameDir, f), 'utf8');
    } catch {
      continue;
    }
    const m = /\bbase\s*:\s*(['"`])(\/[^'"`$]*)\1/.exec(text);
    return m && m[2] !== '/' ? m[2] : null;
  }
  return null;
}

/**
 * The files one run exercised, from its coverage (`{ scripts: [{ url, functions, ran }], requests: [url] }`): code
 * whose own functions ran (or that has none), and every other game file it fetched. null without coverage, and null
 * when no code file resolved (a bundling server that serves only index.html and bundles, a base it could not read):
 * an empty or code-free list would read as "touches nothing" and `--changed` would skip the scenario forever.
 */
export function touchedFiles(coverage: unknown, where: Parameters<typeof urlToFile>[1]): string[] | null {
  if (!isFields(coverage) || !Array.isArray(coverage.scripts)) return null;
  const out = new Set<string>();
  const scripts: unknown[] = coverage.scripts;
  for (const s of scripts) {
    if (!isFields(s)) continue;
    const rel = urlToFile(String(s.url), where);
    if (rel && (Number(s.ran) > 0 || s.functions === 0)) out.add(rel);
  }
  const requests: unknown[] = Array.isArray(coverage.requests) ? coverage.requests : [];
  for (const url of requests) {
    const rel = urlToFile(String(url), where);
    if (rel && !CODE_EXT.test(rel)) out.add(rel);
  }
  return hasCode([...out]) ? [...out].sort() : null;
}

/**
 * The code files one run loaded but ran none of the own functions of (`export const JUMP = BASE * 2; export function
 * debugDump() {}`: its top level ran when it loaded), from its coverage: no touched file (touchedFiles), so a green
 * record keeps them apart, as `loaded` (recordRuns), and a change to their top-level code or values still selects the
 * scenario (affectedScenarios). A file another of whose URLs ran a function of is touched, never loaded. null without
 * coverage.
 */
export function loadedFiles(coverage: unknown, where: Parameters<typeof urlToFile>[1]): string[] | null {
  if (!isFields(coverage) || !Array.isArray(coverage.scripts)) return null;
  const loaded = new Set<string>();
  // the files a URL of which ran a function, or did not say how many ran
  const others = new Set<string>();
  const scripts: unknown[] = coverage.scripts;
  for (const s of scripts) {
    if (!isFields(s)) continue;
    const rel = urlToFile(String(s.url), where);
    if (!rel || !CODE_EXT.test(rel)) continue;
    if (typeof s.functions === 'number' && s.functions > 0 && s.ran === 0) loaded.add(rel);
    else others.add(rel);
  }
  return [...loaded].filter((rel) => !others.has(rel)).sort();
}

/** More loaded modules than this in one green run, and its record keeps none (`loaded`): runs.json stays bounded. */
export const LOADED_CAP = 2000;

/**
 * One exercised file of a green run as the quick check compares it (a runs record's `shapes[rel]`): the source scan's
 * version, the hashes of the functions the run executed (keys as fn-scan keys them), every top-level value's hash, the
 * hash of the rest and the hash of the names of all its functions (`fnNames`, fnNamesHash; absent in a shape recorded
 * before it was kept), from the file on disk when the run ended.
 */
export type ScenarioShape = { v: number; ran: Record<string, string>; tops: Record<string, string>; rest: string; fnNames?: string };

/**
 * The hash of a scan's function keys, sorted: the names its functions are declared or assigned by. fn-scan cuts each
 * keyed function out of `rest` whole, its name included, so a function renamed (or one of two of a name removed) leaves
 * rest and tops as they were; yet the names are bound when the module loads (an importer links to them, top-level code
 * refers to them), so a change here may reach every run that loaded the file, whether any of its functions ran or not.
 */
export function fnNamesHash(shape: Pick<SourceShape, 'fns'>): string {
  return createHash('sha256').update(JSON.stringify(Object.keys(shape.fns).sort())).digest('hex').slice(0, 16);
}

/** More ran functions or values in one file than this, and the file has no shape (file level): runs.json stays bounded. */
const SHAPE_CAP = 2000;

const JSON_EXT = /\.json$/i;
/** A record of strings (a shape's ran or tops), checked. */
const isStrings = (v: unknown): v is Record<string, string> => isFields(v) && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string');

/** A shape read back from runs.json, or null when it is not one (a hand edit, an older record). */
export function asShape(v: unknown): ScenarioShape | null {
  if (!isFields(v) || typeof v.v !== 'number' || typeof v.rest !== 'string' || !isStrings(v.ran) || !isStrings(v.tops)) return null;
  if (v.fnNames !== undefined && typeof v.fnNames !== 'string') return null;
  return { v: v.v, ran: v.ran, tops: v.tops, rest: v.rest, ...(typeof v.fnNames === 'string' ? { fnNames: v.fnNames } : {}) };
}

/** The source scan of a project file as it is on disk now: JSON by scanJson, code by scanSource; null when unreadable or unscannable. */
export function scanFile(root: string, rel: string): SourceShape | null {
  let text;
  try {
    text = readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return null;
  }
  return scanText(text, rel);
}

/** The source scan of a file's text by its path: JSON by scanJson, code by scanSource; null when unscannable. */
function scanText(text: string, rel: string): SourceShape | null {
  return JSON_EXT.test(rel) ? scanJson(text) : scanSource(text, rel);
}

/** A fn-scan key's function name and its number among the functions of that name (`update#2`: update, 2). */
function nameAndNth(key: string): [string, number] {
  const m = /^(.+)#(\d+)$/.exec(key);
  return m ? [m[1], Number(m[2])] : [key, 1];
}

/**
 * The scan keys of the functions that ran, from V8's names (coverageScripts: `update#2` is the second function V8 lists
 * by that name, `repeated` its count of each name it lists more than once). A numbered name joins its key only when
 * V8 and the scan count that name the same; otherwise every key of the name counts as ran (never fewer). A name the
 * scan does not key (its text is in another function's or in the rest) adds nothing.
 */
function ranKeys(shape: SourceShape, ranNames: string[], repeated: Record<string, unknown>): Set<string> {
  const byName = new Map<string, string[]>();
  for (const key of Object.keys(shape.fns)) {
    const [name] = nameAndNth(key);
    byName.set(name, [...(byName.get(name) ?? []), key]);
  }
  const out = new Set<string>();
  for (const entry of ranNames) {
    const [name, nth] = nameAndNth(entry);
    const keys = byName.get(name);
    if (!keys) continue;
    const counted = Object.hasOwn(repeated, name) ? repeated[name] : 1;
    if (counted !== keys.length) for (const k of keys) out.add(k);
    else {
      const key = nth === 1 ? name : `${name}#${nth}`;
      if (Object.hasOwn(shape.fns, key)) out.add(key);
    }
  }
  return out;
}

/**
 * The scan of a project file's content (scanFile), from `memo` when a scan of that path at those bytes is there (a run's
 * results read the same files: each size, repeat and GPU replay); null when unreadable or unscannable.
 */
function scanMemo(root: string, rel: string, memo: Map<string, SourceShape | null>): SourceShape | null {
  let buf;
  try {
    buf = readFileSync(path.join(root, rel));
  } catch {
    return null;
  }
  const key = `${rel}\0${createHash('sha256').update(buf).digest('hex')}`;
  const known = memo.get(key);
  if (known !== undefined) return known;
  const shape = scanText(buf.toString('utf8'), rel);
  memo.set(key, shape);
  return shape;
}

/**
 * The shape of each code or JSON file one run exercised (the files touchedFiles counts that the scanner reads), and of
 * each module it only loaded (loadedFiles: no function in its `ran`), from its coverage (kit-driver coverageScripts) and
 * the files on disk now. A file whose script has no `ranNames` (past the cap), that the scanner cannot read (a .vue
 * file, unbalanced brackets) or that holds more than SHAPE_CAP ran functions or values has no entry. `scans`: the run's
 * scans by path and content (scanMemo), shared by its results. null without coverage.
 */
export function touchedShapes(coverage: unknown, where: Parameters<typeof urlToFile>[1], root: string, scans: Map<string, SourceShape | null> = new Map()): Record<string, ScenarioShape> | null {
  if (!isFields(coverage) || !Array.isArray(coverage.scripts)) return null;
  // this call's scans by path: the file is read once here
  const mine = new Map<string, SourceShape | null>();
  const scanOf = (rel: string) => {
    if (!mine.has(rel)) mine.set(rel, scanMemo(root, rel, scans));
    return mine.get(rel) ?? null;
  };
  // per file the ran keys; null when one of its scripts could not tell
  const ran = new Map<string, Set<string> | null>();
  const scripts: unknown[] = coverage.scripts;
  for (const s of scripts) {
    if (!isFields(s)) continue;
    const rel = urlToFile(String(s.url), where);
    if (!rel) continue;
    const had = ran.get(rel);
    // loaded, none of its own functions ran (loadedFiles): nothing to name
    if (typeof s.functions === 'number' && s.functions > 0 && s.ran === 0) {
      if (had === undefined && CODE_EXT.test(rel)) ran.set(rel, scanOf(rel) ? new Set() : null);
      continue;
    }
    if (!(Number(s.ran) > 0 || s.functions === 0)) continue;
    const shape = scanOf(rel);
    const names: unknown = s.ranNames;
    if (!shape || !Array.isArray(names) || !names.every((n) => typeof n === 'string') || had === null) {
      ran.set(rel, null);
      continue;
    }
    const keys = ranKeys(shape, names, isFields(s.repeated) ? s.repeated : {});
    ran.set(rel, new Set([...(had ?? []), ...keys]));
  }
  // JSON the page fetched: data, no functions
  const requests: unknown[] = Array.isArray(coverage.requests) ? coverage.requests : [];
  for (const url of requests) {
    const rel = urlToFile(String(url), where);
    if (rel && JSON_EXT.test(rel) && !ran.has(rel)) ran.set(rel, new Set());
  }
  const out: Record<string, ScenarioShape> = {};
  for (const [rel, keys] of ran) {
    const shape = keys ? scanOf(rel) : null;
    if (!keys || !shape || keys.size > SHAPE_CAP || Object.keys(shape.tops).length > SHAPE_CAP) continue;
    out[rel] = { v: shape.v, ran: Object.fromEntries([...keys].sort().map((k) => [k, shape.fns[k]])), tops: { ...shape.tops }, rest: shape.rest, fnNames: fnNamesHash(shape) };
  }
  return out;
}

/** Two records of strings with the same entries. */
const sameStrings = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
};

/**
 * Two shapes of one file joined (two sizes of a run, or a run and its GPU replay): the functions either ran. null
 * when they saw different text (another version, other values, rest or function names, or one function at two hashes).
 */
function joinShapes(a: ScenarioShape, b: ScenarioShape): ScenarioShape | null {
  if (a.v !== b.v || a.rest !== b.rest || a.fnNames !== b.fnNames || !sameStrings(a.tops, b.tops)) return null;
  for (const k of Object.keys(b.ran)) if (Object.hasOwn(a.ran, k) && a.ran[k] !== b.ran[k]) return null;
  return { ...a, ran: { ...a.ran, ...b.ran } };
}

/**
 * The main run's shapes with a GPU replay's joined (scenarios.mts mergeTouched): `before` the main run's exercised
 * files, `replayTouched` and `replay` the replay's; `loaded` and `replayLoaded` the modules each only loaded
 * (loadedFiles). A file both exercised (ran or only loaded, either side) joins (joinShapes: the functions either ran) or,
 * with other text or no replay shape, loses its entry (file level); a file only the replay exercised takes the
 * replay's shape, or none. null stays null.
 */
export function mergeReplayShapes(main: Record<string, ScenarioShape> | null | undefined, before: string[], replayTouched: string[], replay: Record<string, ScenarioShape> | null | undefined, { loaded = [], replayLoaded = [] }: { loaded?: string[]; replayLoaded?: string[] } = {}): Record<string, ScenarioShape> | null {
  if (!main) return null;
  const out = { ...main };
  const theirsOf = (rel: string) => (replay && Object.hasOwn(replay, rel) ? replay[rel] : null);
  const join = (rel: string) => {
    if (!Object.hasOwn(out, rel)) return;
    const theirs = theirsOf(rel);
    const joined = theirs ? joinShapes(out[rel], theirs) : null;
    if (joined) out[rel] = joined;
    else delete out[rel];
  };
  // what the main run exercised: a shape of it joins the replay's, so text the two saw differently is file level
  const mainSaw = (rel: string) => before.includes(rel) || loaded.includes(rel);
  for (const rel of [...replayTouched, ...replayLoaded]) {
    if (mainSaw(rel)) join(rel);
    else {
      const theirs = theirsOf(rel);
      if (theirs) out[rel] = theirs;
      else delete out[rel];
    }
  }
  return out;
}

/** One result of a run as recordRuns reads it. */
type RunResult = {
  name: string; file: string; status: string; run?: number; durationMs?: number; screenshots?: string[]; touched?: string[] | null; loaded?: string[] | null; shapes?: Record<string, ScenarioShape> | null;
  capture?: { timing?: Record<string, number | null | undefined> | null } | null; onGpu?: boolean; unproven?: string;
};

/** The least a game gets to start in a scenario (its page's load, then its kit ready), and the most its measured start gives it. */
export const READY_MIN_MS = 30_000;
export const READY_MAX_MS = 120_000;
/** How many times its own quiet start a game may take before a scenario gives up on it. */
const READY_TIMES = 3;

/**
 * The game's own quiet start on a renderer ('gpu' or 'software'; the other one's when that has none), in ms: the
 * quickest start among its scenarios' last green runs (each record's `startMs`), so a run on a busy machine beside them
 * does not raise it. null before any green run said how long its start took.
 */
export function quietStart(runs: Pick<Runs, 'scenarios'>, renderer: string): number | null {
  const on = (r: string) => {
    const all = Object.values(runs.scenarios).flatMap((rec) => {
      const ms = isFields(rec) && isFields(rec.startMs) ? rec.startMs[r] : undefined;
      return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? [ms] : [];
    });
    return all.length ? Math.min(...all) : null;
  };
  return on(renderer) ?? on(renderer === 'gpu' ? 'software' : 'gpu');
}

/**
 * How long a scenario waits for the game to start: pixelriver/project.json `perf.readyMs` when it is set (1 to 300 s), else
 * READY_TIMES its own quiet start, from READY_MIN_MS to READY_MAX_MS. A slow start is no wrong result: how long it may
 * take is `pixelriver perf hitch`'s own check.
 */
export function readyLimit(runs: Pick<Runs, 'scenarios'>, project: object | null, renderer: string): number {
  const perf = isFields(project) && isFields(project.perf) ? project.perf : null;
  const set = perf?.readyMs;
  if (typeof set === 'number' && Number.isFinite(set) && set >= 1000 && set <= 300_000) return Math.round(set);
  return Math.min(READY_MAX_MS, Math.max(READY_MIN_MS, READY_TIMES * (quietStart(runs, renderer) ?? 0)));
}

/**
 * The shapes of a green scenario's runs (each size, each repeat) for `files`, which each run exercised by `which`
 * (`touched`: ran a function of it; `loaded`: only loaded it): an entry only where every run that exercised the file
 * so has one and they join (joinShapes), and never for a file saved during the run. null when a run has no shapes at
 * all (no coverage).
 */
function greenShapes(list: RunResult[], files: string[], savedDuring: Set<string>, which: 'touched' | 'loaded'): Record<string, ScenarioShape> | null {
  if (!list.every((x) => isFields(x.shapes))) return null;
  const out: Record<string, ScenarioShape> = {};
  for (const rel of files) {
    if (savedDuring.has(rel)) continue;
    let joined: ScenarioShape | null = null;
    let whole = true;
    for (const x of list) {
      if (!x[which]?.includes(rel)) continue;
      const s = x.shapes && Object.hasOwn(x.shapes, rel) ? asShape(x.shapes[rel]) : null;
      joined = s ? (joined ? joinShapes(joined, s) : s) : null;
      if (!joined) {
        whole = false;
        break;
      }
    }
    if (whole && joined) out[rel] = joined;
  }
  return out;
}

/** The design pages of the wiki (`design/**.md`), project-relative. */
export function designPages(root: string, wikiRoot: string) {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) walk(abs, depth + 1);
      else if (e.isFile() && e.name.endsWith('.md') && e.name !== 'index.md') out.push(toPosix(path.relative(root, abs)));
    }
  };
  walk(path.join(wikiRoot, 'design'), 0);
  return out.sort();
}

/**
 * The runs record as read: each scenario's record stays unknown until its reader checks the fields it reads (the file is
 * the machine's own, but a hand edit or an older PixelRiver may have left anything there).
 */
type Runs = { schema: number; scenarios: Record<string, unknown>; inputs?: Record<string, unknown> | null; gpu?: Record<string, unknown> | null };

/** The runs record: `{ schema, scenarios: { <name>: … }, inputs?: { rel: hash } }` (empty when missing or unreadable). */
export function readRuns(root: string): Runs {
  try {
    const r: unknown = JSON.parse(readFileSync(path.join(root, RUNS_FILE), 'utf8'));
    if (isFields(r) && r.schema === RUNS_SCHEMA && isFields(r.scenarios)) {
      // an inputs or gpu that is no object (a hand edit) reads as absent, and the scenarios' records are kept: dropping
      // the file here would clear every record, failed GPU records included, at the next write
      for (const k of ['inputs', 'gpu'] as const) if (k in r && !isFields(r[k])) r[k] = null;
      // the checks above prove the Runs shape: schema 1, scenarios an object, inputs and gpu objects, null or absent
      return r as Runs;
    }
  } catch {
    // none yet
  }
  return { schema: RUNS_SCHEMA, scenarios: {} };
}

/**
 * Fold a run's results into the record (under a lock; best effort). Per scenario: its timing (one run over all its
 * sizes) and screenshots always; on a green run (every size passed) also the files it exercised with their hashes now,
 * its scenario file's hash and the design pages' hashes, the baseline `--changed` and the failure categories compare
 * against. A skipped scenario changes nothing. `gpu` (the GPU check's outcome per scenario, scenarios.mts gpuOutcomes)
 * becomes each record's `gpu` ({ at, status }): 'failed' makes the run not green (so --changed runs it again), and it
 * stays failed until a check compares it again, whatever runs without the check in between; 'pending' (capped, left
 * uncompared, not run, or run with the check off) keeps the last check's time, so the replay order puts it first;
 * 'no-webgl' (its run drew no WebGL: the same on both) is recorded with its time; 'looked' (a run on the graphics card
 * looked at its frames by themselves, with no software frame beside them: less than 'ok') never clears a failed one; 'none' (it takes no screenshot, so no
 * check can reach it) drops the record, but never a failed one (removing the screenshot step must not clear a real
 * blank). A failed record left under a name no scenario file holds now (renamed: `stale`) goes to the scenario that took
 * its file or its steps (specKey) when that one runs: its check decides it, or it carries the failure. `gpuWait` ({
 * waitMs, replays }) is the check's wait after the run, for the next estimate; `gpuHardware` whether this machine has a
 * GPU to check on (false: the GPU launch gave a software renderer), so --changed does not owe checks it cannot run.
 * `changed`: the build inputs saved during the run (scenarios.mts inputStamps): the run tested the code from before
 * them, so they are recorded as CHANGED_DURING_RUN, never as tested (else a save the freeze held back is recorded
 * green with its new hash, and --changed skips it).
 * `interim`: the record of scenarios that finished while the run goes on (scenarios.mts records each one as it finishes,
 * so a run killed at a host's timeout keeps its timings and greens). The run's final record replaces it. A green there
 * also keeps the files the scenario's last record watched that this run has not exercised (yet: the GPU replays add the
 * files only the hardware path runs), at the hashes recorded then, so --changed still sees a change to one of them;
 * it never writes without the lock (a lost update of the shared record is worse than a progress record skipped); and a
 * 'pending' GPU outcome there (a replay not run yet) keeps the GPU record it replaces under `was`, which the final
 * record puts back when it has no outcome for that scenario (no hardware GPU: a check that could not run records
 * nothing), so a killed run leaves the check owed and a finished one leaves the record as the check left it.
 * `shapes` (touchedShapes, per result) go on a green record as its exercised files' shapes (greenShapes): a failure
 * keeps the last green's, a green without them drops them. A progress green also keeps the last record's shapes of the
 * files it keeps, and the functions that record had as ran in the files both exercised (at their recorded hashes: the
 * GPU replays add what only the hardware path runs). `sizes`: how many sizes the run took (its duration covers them all).
 * `loaded` (loadedFiles, per result) goes on a green record as `{ rel: hash }` of the modules every size only loaded (a
 * module one size ran a function of is touched), with their shapes in `shapes`; none past LOADED_CAP, without coverage
 * or from a result with no list (a record without it reads as one from before it: such a module's changes are not seen).
 * A failure keeps the last green's; a progress green keeps those the last record had that this run has not seen yet.
 * `specSizes`: how many sizes each scenario's spec has, given when a run took fewer (a quick check takes the first): a
 * scenario that ran fewer sizes than that proves only those, so its record keeps the last green baseline (passedAt, the
 * files and hashes, the shapes: --changed and the owed record still run it) and is green only if it was and these
 * passed; one with no green on record and no failure since is not yet run at all its sizes (`ok` null, `passedSizes`
 * how many passed), never failed: still owed. Its timing is counted per size and scaled to them all.
 * `coverage`: whether the run could read which files it exercised (a dev or running server: one URL per module). A run
 * on a served build (a frozen --preview build, a production build, a static folder) cannot, so its green keeps the
 * last record's files, hashes, loaded modules and shapes as they were (the last evidence of what the scenario runs:
 * --changed and --quick still select by them, and a file changed since still runs it) instead of dropping them, with
 * the scenario file's hash they were recorded with (`fileHash`): a scenario edited since may reach files those lists
 * never name, so it stays selected as 'its scenario file changed' until a dev-server green records its new lists.
 * A result that only ran out of time (`unproven`: why) marks its record `unproven` ({ at, why }), skipped ones too: it is
 * owed (--changed runs it) and proves nothing either way, until a pass clears it. A green also keeps how long the game
 * took to start (`startMs`, per renderer: quietStart), and `onGpu` files one result's timings under the GPU (a rerun
 * alone there in a run on SwiftShader). `softwareLook`: the scenarios a software pass compared (`software`: when).
 * `gpuMarks`: what the check leaves beside each status of `gpu` (GpuMarks). A 'pending' without them (a progress record,
 * a run with the check off) keeps the pictures, and no word of who looked at them: that was said of older code.
 * @param [o] `inputs`: the build-input hashes of a green full run
 * @returns the record as written, or `{ error }` (why it could not be written; never thrown)
 */
export function recordRuns(root: string, results: RunResult[], { design = {}, inputs = null, now = new Date(), gpu = null, gpuWait = null, gpuHardware = null, changed = [], renderer = null, interim = false, specSizes = null, coverage = true, softwareLook = [], gpuMarks = null }: { design?: Record<string, string | null>; inputs?: Record<string, string | null> | null; now?: Date; gpu?: Record<string, 'ok' | 'looked' | 'pending' | 'failed' | 'no-webgl' | 'none'> | null; gpuWait?: { waitMs: number; replays: number } | null; gpuHardware?: boolean | null; changed?: string[]; renderer?: string | null; interim?: boolean; specSizes?: Record<string, number> | null; coverage?: boolean; softwareLook?: string[]; gpuMarks?: Record<string, GpuMarks> | null } = {}): object {
  try {
    return withLock(path.join(root, LOCK_DIR, 'scenario-runs.lock'), () => {
      const runs = readRuns(root);
      const savedDuring = new Set(changed ?? []);
      const asTested = (hashes: Record<string, unknown>) => Object.fromEntries(Object.entries(hashes).map(([rel, h]) => [rel, savedDuring.has(rel) ? CHANGED_DURING_RUN : h]));
      const byName = new Map<string, { file: string; list: typeof results }>();
      const ranOut = new Map<string, { file: string; why: string }>();
      for (const x of results) {
        if (x.unproven && x.file?.startsWith('pixelriver/')) ranOut.set(x.name, { file: x.file, why: x.unproven });
        if (x.status === 'skipped' || !x.file?.startsWith('pixelriver/')) continue;
        const g = byName.get(x.name) ?? { file: x.file, list: [] };
        g.list.push(x);
        byName.set(x.name, g);
      }
      for (const [name, g] of byName) {
        const first = g.list.filter((x) => (x.run ?? 1) === 1);
        const key = specKey(root, g.file);
        // a failed GPU record left under the name this scenario had (its file, or its steps, under another name)
        const heir = Object.entries(runs.scenarios).find(([n, r]) => n !== name && isFields(r) && gpuOf(r)?.status === 'failed' && staleRecord(root, n, r) && (r.file === g.file || (key && r.specKey === key)));
        if (heir) delete runs.scenarios[heir[0]];
        const own = runs.scenarios[name];
        const { gpu: ownGpu, ...old } = isFields(own) ? own : {};
        const oldGpu: unknown = heir && !(isFields(ownGpu) && ownGpu.status === 'failed') ? { ...gpuOf(heir[1]), from: heir[0] } : ownGpu;
        // a progress record's 'pending' holds the GPU record it stands in for (`was`): a record with no outcome for the
        // scenario (the check could not run on this machine) puts that back, and one with an outcome starts from it
        const baseGpu = isFields(oldGpu) && Object.hasOwn(oldGpu, 'was') ? oldGpu.was : oldGpu;
        const baseFailed = isFields(baseGpu) && baseGpu.status === 'failed';
        const seen = gpu?.[name];
        const marks = gpuMarks?.[name] ?? null;
        const open = picturesOf(baseGpu).map(({ meant, ...p }) => p);
        const { compared, pictures, tried, ...last } = isFields(baseGpu) ? baseGpu : {};
        const outcome: unknown = seen === 'ok' || seen === 'failed' || seen === 'no-webgl' ? { at: now.toISOString(), status: seen, ...marks } : seen === 'pending' ? { ...last, status: baseFailed ? 'failed' : 'pending', ...(marks ?? (open.length ? { pictures: open } : {})) } : seen === 'looked' ? (baseFailed ? baseGpu : { at: now.toISOString(), status: seen }) : seen === 'none' ? (baseFailed ? baseGpu : null) : baseGpu;
        const gpuRec = interim && seen === 'pending' && isFields(outcome) && outcome.status === 'pending' ? { ...outcome, was: baseGpu ?? null } : outcome;
        const green = g.list.every((x) => x.status === 'pass') && !(isFields(gpuRec) && gpuRec.status === 'failed');
        // fewer sizes than the spec has (a quick check's first): green only if it was, and never a new baseline
        const wanted = specSizes && Object.hasOwn(specSizes, name) ? specSizes[name] : 0;
        const partial = first.length > 0 && wanted > first.length;
        // fewer sizes with no green on record and no failure since: not yet run at all its sizes (null), never failed
        const untried = partial && green && !old.passedAt && old.ok !== false;
        const ok = untried ? null : partial ? green && old.ok === true : green;
        const scale = partial ? wanted / first.length : 1;
        const durationMs = Math.round(first.reduce((n, x) => n + (x.durationMs ?? 0), 0) * scale);
        // the timing per renderer (gpu, software): the estimate reads the one the next run uses ("about
        // 34 s" from GPU timings can be 277 s on SwiftShader)
        const on = renderer && g.list.some((x) => x.onGpu) ? 'gpu' : renderer;
        const durations = on ? { ...(isFields(old.durations) ? old.durations : {}), [on]: durationMs } : old.durations;
        // how long the game took to start, from a green run: the ready limit's measure (quietStart)
        const starts = first.flatMap((x) => (typeof x.capture?.timing?.loadMs === 'number' ? [x.capture.timing.loadMs] : []));
        const startMs = on && green && starts.length ? { ...(isFields(old.startMs) ? old.startMs : {}), [on]: Math.min(...starts) } : old.startMs;
        const screenshots = Math.round(first.reduce((n, x) => n + (x.screenshots?.length ?? 0), 0) * scale);
        const rec: Record<string, unknown> = { ...old, at: now.toISOString(), ok, durationMs, ...(durations ? { durations } : {}), ...(startMs ? { startMs } : {}), ...(first.length ? { sizes: partial ? wanted : first.length } : {}), screenshots, file: g.file, ...(key ? { specKey: key } : {}), ...(gpuRec ? { gpu: gpuRec } : {}) };
        if (untried) rec.passedSizes = first.length;
        else delete rec.passedSizes;
        // decided now, one way or the other; a run that only ran out of time marks it again below, and markGone an example
        delete rec.unproven;
        delete rec.gone;
        if (softwareLook.includes(name)) rec.software = { at: rec.at };
        // a green on a served build: the design pages it ran against; the exercised files stay as they were, and so does
        // the scenario file they were recorded with (fileHash): its lists say nothing of steps added since, so a scenario
        // file changed since that green keeps it selected ('its scenario file changed') until a dev-server green
        if (ok && !partial && !coverage) Object.assign(rec, { passedAt: rec.at, design });
        else if (ok && !partial) {
          const lists = g.list.map((x) => x.touched);
          const merged = lists.every(Array.isArray) ? [...new Set(lists.flat())].sort() : null;
          let touched: string[] | null = merged && hasCode(merged) ? merged.filter((rel): rel is string => typeof rel === 'string') : null;
          let hashes: Record<string, unknown> | null = touched ? asTested(hashFiles(root, touched)) : null;
          // a progress record keeps the files the last record watched that this run has not exercised yet, at their old hashes
          const oldTouched: unknown = old.touched;
          const oldHashes: unknown = old.hashes;
          const kept: string[] = [];
          if (interim && touched && Array.isArray(oldTouched)) for (const rel of oldTouched) if (typeof rel === 'string' && !touched.includes(rel)) kept.push(rel);
          if (touched && kept.length) {
            const was = (rel: string) => {
              const v = typeof oldHashes === 'object' && oldHashes !== null ? (oldHashes as Record<string, unknown>)[rel] : null;
              return typeof v === 'string' ? v : null;
            };
            touched = [...touched, ...kept].sort();
            hashes = { ...hashes, ...Object.fromEntries(kept.map((rel) => [rel, was(rel)])) };
          }
          // the modules every run only loaded (a file one of them ran a function of is touched), and a progress record
          // keeps those the last record had that this run has not seen yet, at their old hashes
          const loadedLists = g.list.map((x) => x.loaded);
          let loaded: string[] | null = touched && loadedLists.every(Array.isArray) ? [...new Set(loadedLists.flat())].filter((rel): rel is string => typeof rel === 'string' && !touched?.includes(rel)).sort() : null;
          const oldLoaded = isFields(old.loaded) ? old.loaded : null;
          const keptLoaded: string[] = [];
          if (interim && touched && loaded && oldLoaded) for (const rel of Object.keys(oldLoaded)) if (!touched.includes(rel) && !loaded.includes(rel)) keptLoaded.push(rel);
          if (loaded && loaded.length + keptLoaded.length > LOADED_CAP) loaded = null;
          const loadedHashes = loaded ? { ...asTested(hashFiles(root, loaded)), ...Object.fromEntries(keptLoaded.map((rel) => [rel, typeof oldLoaded?.[rel] === 'string' ? oldLoaded[rel] : null])) } : null;
          const shapes = touched ? greenShapes(g.list, touched, savedDuring, 'touched') : null;
          const loadedShapes = shapes && loaded ? greenShapes(g.list, loaded, savedDuring, 'loaded') : null;
          if (shapes && loadedShapes) Object.assign(shapes, loadedShapes);
          const oldShapes = isFields(old.shapes) ? old.shapes : null;
          if (interim && shapes && oldShapes) {
            for (const [rel, raw] of Object.entries(oldShapes)) {
              const was = asShape(raw);
              if (!was) continue;
              if (kept.includes(rel) || (loaded && keptLoaded.includes(rel))) shapes[rel] = was;
              else if (Object.hasOwn(shapes, rel)) {
                // keys of another scanner version cannot be joined: the file goes to file level
                if (was.v === shapes[rel].v) shapes[rel] = { ...shapes[rel], ran: { ...was.ran, ...shapes[rel].ran } };
                else delete shapes[rel];
              }
            }
          }
          Object.assign(rec, { passedAt: rec.at, touched, hashes, fileHash: fileHash(path.join(root, g.file)), design });
          if (loadedHashes) rec.loaded = loadedHashes;
          else delete rec.loaded;
          if (shapes) rec.shapes = shapes;
          else delete rec.shapes;
        }
        runs.scenarios[name] = rec;
      }
      for (const [name, { file, why }] of ranOut) {
        const own = runs.scenarios[name];
        runs.scenarios[name] = { ...(isFields(own) ? own : { file }), at: now.toISOString(), unproven: { at: now.toISOString(), why } };
      }
      if (inputs) runs.inputs = asTested(inputs);
      if (gpuWait && gpuWait.replays > 0) runs.gpu = { ...(runs.gpu ?? {}), waitMs: Math.round(gpuWait.waitMs), replays: gpuWait.replays };
      if (typeof gpuHardware === 'boolean') runs.gpu = { ...(runs.gpu ?? {}), hardware: gpuHardware };
      writeJsonAtomic(path.join(root, RUNS_FILE), runs);
      return runs;
    }, { timeoutMs: 2000, orRun: !interim, what: RUNS_FILE });
  } catch (err) {
    return { error: String((isFields(err) ? err.message : null) ?? err) };
  }
}

/**
 * Copy the named scenarios' records from one runs record into another's (under the destination's lock, never without
 * it): a staged gate runs in its snapshot, whose records are the staged tree's, and hands each finished scenario's
 * record to the project as it goes (staged-gate.mts recordsBack does the same for the whole run at its end).
 * @returns the names copied, or `{ error }` (never thrown)
 */
export function copyRunRecords(fromRoot: string, toRoot: string, names: string[]): string[] | { error: string } {
  try {
    const from = readRuns(fromRoot);
    const have = names.filter((n) => from.scenarios[n] && typeof from.scenarios[n] === 'object');
    if (!have.length) return [];
    return withLock(path.join(toRoot, LOCK_DIR, 'scenario-runs.lock'), () => {
      const runs = readRuns(toRoot);
      for (const n of have) runs.scenarios[n] = from.scenarios[n];
      writeJsonAtomic(path.join(toRoot, RUNS_FILE), runs);
      return have;
    }, { timeoutMs: 2000, orRun: false, what: RUNS_FILE });
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Mark examples the running game refused (example-scenarios.mts refusedName) in the runs record: `gone` ({ why, fileHash })
 * keeps each out of --changed, --quick and what is owed while its file stays as it is (goneExample). Best effort.
 */
export function markGone(root: string, list: ReadonlyArray<{ name: string; file: string; why: string }>, now: Date = new Date()): void {
  if (!list.length) return;
  try {
    withLock(path.join(root, LOCK_DIR, 'scenario-runs.lock'), () => {
      const runs = readRuns(root);
      for (const x of list) {
        const own = runs.scenarios[x.name];
        runs.scenarios[x.name] = { ...(isFields(own) ? own : { file: x.file }), at: now.toISOString(), gone: { why: x.why, fileHash: fileHash(path.join(root, x.file)) } };
      }
      writeJsonAtomic(path.join(root, RUNS_FILE), runs);
    }, { timeoutMs: 2000, orRun: false, what: RUNS_FILE });
  } catch {
    // not remembered: the next run asks the game again
  }
}

/** Why an example is out of the gate by its record (markGone), while its file is the one that was refused; else null. */
export function goneExample(root: string, s: { file: string; spec: { name: string } }, runs: Pick<Runs, 'scenarios'>): string | null {
  const rec = runs.scenarios[s.spec.name];
  const gone = isFields(rec) && isFields(rec.gone) ? rec.gone : null;
  return gone && typeof gone.why === 'string' && gone.fileHash === fileHash(path.join(root, s.file)) ? gone.why : null;
}

/**
 * The smoke set `--changed` always adds: pixelriver/project.json `smokeScenarios` (a list of names; [] for none), else the
 * scenarios named like smoke or boot, else the one that ran fastest last time (the first when none has a timing).
 * @param names every valid scenario
 */
export function smokeSet(names: string[], project: object | null | undefined, runs: Pick<Runs, 'scenarios'>): string[] {
  const smoke = isFields(project) ? project.smokeScenarios : undefined;
  if (Array.isArray(smoke)) return smoke.map(String).filter((n) => names.includes(n));
  const named = names.filter((n) => /smoke|boot/i.test(n));
  if (named.length) return named;
  // a record's last timing (NaN without one)
  const ms = (n: string) => {
    const r = runs.scenarios[n];
    const v = isFields(r) ? r.durationMs : undefined;
    return typeof v === 'number' ? v : NaN;
  };
  const timed = names.filter((n) => Number.isFinite(ms(n))).sort((a, b) => ms(a) - ms(b));
  return timed.length ? [timed[0]] : names.slice(0, 1);
}

/** What recordRuns writes for a file saved during the run: never equal to a hash, so --changed runs what used it again. */
export const CHANGED_DURING_RUN = 'changed-during-run';

/** JSON with its object keys sorted, so a reordered scenario file keeps its specKey. */
const canonical = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : isFields(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v));

/**
 * A scenario file's steps without its name, `proves` and `example` (12 hex), so a scenario renamed with its file still
 * matches its old GPU record (recordRuns); null when the file cannot be read.
 */
export function specKey(root: string, file: string) {
  try {
    // \s takes a byte-order mark too
    const raw: unknown = JSON.parse(readFileSync(path.join(root, file), 'utf8').replace(/^\s+/, ''));
    if (!isFields(raw) || Array.isArray(raw)) return null;
    const { name, proves, example, ...rest } = raw;
    return createHash('sha256').update(canonical(rest)).digest('hex').slice(0, 12);
  } catch {
    return null;
  }
}

/**
 * Whether a record's name no longer has its scenario: its file is gone (`{ now: null }`), or the file holds another
 * scenario name now (`{ now: <that name> }`); null while the file holds this name (or cannot be read: kept as it is).
 */
function staleRecord(root: string, name: string, rec: unknown): { now: string | null } | null {
  const file = isFields(rec) ? rec.file : undefined;
  if (typeof file !== 'string') return null;
  const abs = path.join(root, file);
  if (!existsSync(abs)) return { now: null };
  try {
    const parsed: unknown = JSON.parse(readFileSync(abs, 'utf8').replace(/^\s+/, ''));
    const n = isFields(parsed) ? parsed.name : undefined;
    return typeof n === 'string' && n !== name ? { now: n } : null;
  } catch {
    return null;
  }
}

/**
 * The scenario gate's GPU records that stand (runs.json), for the Works lane and stage=done: `failed`, the scenarios
 * whose last GPU check found a frame blank (still blank when taken again) or a failure only on the GPU, which a later
 * check must pass; `pending`, the ones it owes a look (none on a machine with no hardware GPU). A failed record whose
 * scenario is gone (`stale`: its file deleted, `now` null, or renamed to `now`) still stands (deleting the
 * scenario or its screenshot must not clear a real blank at done): the scenario that took its file or its steps carries it
 * when it runs (recordRuns), and only the user can accept it otherwise. A pending one whose pictures somebody looked at
 * (lookedAt) is owed nothing.
 */
export function gpuRecords(root: string): { failed: string[]; pending: string[]; stale: Record<string, { file: string; now: string | null }> } {
  const runs = readRuns(root);
  const failed: string[] = [];
  const pending: string[] = [];
  const stale: Record<string, { file: string; now: string | null }> = {};
  for (const [name, rec] of Object.entries(runs.scenarios)) {
    const status = gpuOf(rec)?.status;
    if (status !== 'failed' && (status !== 'pending' || lookedAt(gpuOf(rec)))) continue;
    const gone = staleRecord(root, name, rec);
    if (status === 'failed') {
      failed.push(name);
      // a stale record has a file (staleRecord)
      const file = isFields(rec) ? rec.file : undefined;
      if (gone && typeof file === 'string') stale[name] = { file, now: gone.now };
    } else if (!gone && runs.gpu?.hardware !== false) pending.push(name);
  }
  return { failed, pending, stale };
}

/** The pending scenarios of gpuRecords, each with the pictures nothing was compared with and nobody has looked at. */
export function pendingPictures(root: string): Array<{ name: string; pictures: OpenPicture[] }> {
  const { scenarios } = readRuns(root);
  return gpuRecords(root).pending.map((name) => ({ name, pictures: picturesOf(gpuOf(scenarios[name])).filter((p) => !p.meant) }));
}

/** "title (.pixelriver/…/title-logo.png, which looks blank by itself)": a pending scenario and the picture to look at. */
export function pictureText({ name, pictures }: { name: string; pictures: OpenPicture[] }): string {
  const flat = pictures.filter((p) => p.flat);
  const show = (flat.length ? flat : pictures).map((p) => p.file);
  const files = `${show.slice(0, 3).join(', ')}${show.length > 3 ? ` and ${show.length - 3} more` : ''}`;
  return show.length ? `${name} (${files}${flat.length ? `, which ${flat.length === 1 ? 'looks' : 'look'} blank by ${flat.length === 1 ? 'itself' : 'themselves'}` : ''})` : name;
}

/** The command that records a look at a scenario's picture (commands/scenario.mts meant). */
export const meantCommand = (name: string) => `pixelriver scenario meant ${/\s/.test(name) ? `"${name}"` : name} "<what its picture shows>"`;

/**
 * Record that somebody looked at the pictures of a scenario that no software frame was compared with, and that they are
 * meant: `said`, what they show. It stands while the files the scenario runs stay the same (scenarios.mts gpuMarksOf);
 * a comparison that finds one blank fails it all the same.
 * @returns the pictures it stands for, or why it was refused
 */
export function recordMeant(root: string, name: string, said: string): { pictures: OpenPicture[] } | { refused: string } {
  return withLock(path.join(root, LOCK_DIR, 'scenario-runs.lock'), () => {
    const runs = readRuns(root);
    const rec = runs.scenarios[name];
    const gpu = gpuOf(rec);
    if (gpu?.status === 'failed') return { refused: `${name} went blank or failed on the graphics card beside its software run: that is a fault to fix, and only a later check clears it` };
    // a run cut short before its GPU check left the pictures of an earlier one
    if (gpu && Object.hasOwn(gpu, 'was')) return { refused: `the last run of ${name} was cut short before its GPU check, so its pictures are older than the game: run pixelriver scenario run ${name} first` };
    const pictures = gpu?.status === 'pending' ? picturesOf(gpu) : [];
    if (!isFields(rec) || !gpu || !pictures.length) return { refused: `no picture of ${name} waits for a look: ${gpu?.status === 'pending' ? 'its next check takes them (pixelriver scenario run --changed)' : gpu ? 'its last GPU check left none open' : 'no GPU check of it is on record'}` };
    const lost = pictures.filter((p) => !existsSync(path.join(root, p.file)));
    if (lost.length) return { refused: `${lost[0].file} is gone, so nobody can look at it: run pixelriver scenario run ${name} first` };
    const looked = pictures.map((p) => ({ ...p, meant: said }));
    runs.scenarios[name] = { ...rec, gpu: { ...gpu, pictures: looked } };
    writeJsonAtomic(path.join(root, RUNS_FILE), runs);
    return { pictures: looked };
  }, { what: RUNS_FILE });
}

/**
 * What a run's GPU check does with a scenario's frames: nothing (false), compares them with software ones (true), or
 * looks at them by themselves ('own': the run is on the graphics card).
 */
export type GpuLook = boolean | 'own';

/** A scenario takes a screenshot: the only kind the GPU check can reach. */
const takesShots = (spec: object) => 'steps' in spec && Array.isArray(spec.steps) && spec.steps.some((st: unknown) => isFields(st) && st.kind === 'screenshot');

/**
 * Why a scenario is owed a GPU check, or null: it went blank or failed on the GPU at its last check (always owed); with
 * the check on (`gpu`) on a machine that can run it (runs.gpu.hardware is not false), a scenario that takes a screenshot
 * whose frames the last check did not reach (pending: capped, not compared, not run, or run with the check off), or that
 * no check ever compared (a green from before the check), or that a run on the graphics card only looked at by itself
 * (looked), unless this run does no more ('own'). 'no-webgl' is owed nothing, and nor is a picture somebody looked at.
 */
export function gpuOwed(s: { spec: { name: string } }, runs: Omit<Runs, 'schema'>, { gpu = false }: { gpu?: GpuLook } = {}) {
  const g = gpuOf(runs.scenarios[s.spec.name]);
  if (g?.status === 'failed') return 'it went blank or failed on the GPU at its last GPU check';
  if (!gpu || runs.gpu?.hardware === false || !takesShots(s.spec)) return null;
  if (g?.status === 'pending') return lookedAt(g) ? null : picturesOf(g).length ? 'the last GPU check left a picture of it undecided' : 'the last GPU check did not reach its frames';
  if (g?.status === 'looked' && gpu !== 'own') return 'its frames were only looked at by themselves on the GPU, never compared with software ones';
  if (!g) return 'no GPU check has compared it yet';
  return null;
}

/**
 * Whether a change to a module a scenario only loaded may reach it: its top-level code, a value or the names of its
 * functions (fnNamesHash: bound at load) changed, by the record's shape of it (`raw`) and its scan now (`scanOf`), or
 * there is no shape to tell (none, another scanner version's, one that does not name the functions, a file that cannot
 * be scanned now). A change only inside a function that never ran cannot.
 */
function loadedReached(rel: string, raw: unknown, scanOf: (rel: string) => SourceShape | null): boolean {
  const was = asShape(raw);
  const now = was && was.v === FN_SCAN_VERSION && was.fnNames !== undefined ? scanOf(rel) : null;
  if (!was || !now) return true;
  return now.rest !== was.rest || fnNamesHash(now) !== was.fnNames || !sameStrings(now.tops, was.tops) || Object.entries(was.ran).some(([k, h]) => !Object.hasOwn(now.fns, k) || now.fns[k] !== h);
}

/**
 * The modules a green record only loaded (`loaded`: path to hash) whose change since may reach its scenario: a hash
 * other than the recorded one (`hashOf`: the file now) and loadedReached by the record's shape of it. [] for a record
 * without `loaded` (one from before it, or past LOADED_CAP).
 */
export function loadedChanged(rec: Record<string, unknown>, hashOf: (rel: string) => string | null, scanOf: (rel: string) => SourceShape | null): string[] {
  const loaded = isFields(rec.loaded) ? rec.loaded : {};
  const shapes = isFields(rec.shapes) ? rec.shapes : {};
  return Object.entries(loaded).filter(([rel, h]) => hashOf(rel) !== h && loadedReached(rel, Object.hasOwn(shapes, rel) ? shapes[rel] : null, scanOf)).map(([rel]) => rel);
}

/** affectedScenarios' reason for a scenario whose last run only ran out of time. */
export const OUT_OF_TIME = 'it ran out of time last run, so it is not proven yet';

/**
 * Which scenarios an affected-only run (`--changed`) must run, and why: one without a green run on record (or whose
 * last run failed, ran out of time, went blank on the GPU or recorded no files; or not yet run at all its sizes), whose
 * scenario file changed, one of whose exercised files changed, or a module it only loaded (`loaded`) whose top-level
 * code, values or function names changed, or with no shape to tell (loadedReached); with the GPU check on (`gpu`), one
 * the check owes a look (gpuOwed); all of them when a root config file (package.json, vite.config.*, tsconfig.json …)
 * changed since the last green full run (or none is on record); plus the smoke set. The others are unchanged since
 * their last green run.
 *   `inputs`: the build inputs' hashes now; `prefix`: the game folder relative to the project root (`--dir game`:
 *   `game`), which prefixes every input key, so `game/package.json` is a root config file
 * `changed`: for each scenario selected because exercised files changed, all of them (its reason names the first three).
 */
export function affectedScenarios({ root, specs, runs, inputs, project = null, prefix = '', gpu = false }: { root: string; specs: Array<{ file: string; spec: { name: string } }>; runs: Omit<Runs, 'schema'>; inputs: Record<string, string | null>; project?: object | null; prefix?: string; gpu?: GpuLook }): { all: boolean; why?: string; run: string[]; skip: string[]; reasons: Record<string, string>; changed: Record<string, string[]> } {
  const names = specs.map((s) => s.spec.name);
  const everything = (why: string) => ({ all: true, why, run: names, skip: [], reasons: Object.fromEntries(names.map((n) => [n, why])), changed: {} });
  const lastInputs = runs.inputs;
  if (!lastInputs) return everything('no green full run on record to compare with');
  // a root file no scenario exercised (vite.config.ts, package.json, tsconfig.json) changes how everything builds
  const exercised = new Set(Object.values(runs.scenarios).flatMap((r): unknown[] => (isFields(r) && Array.isArray(r.touched) ? r.touched : [])));
  const pre = prefix ? `${toPosix(prefix).replace(/\/+$/, '')}/` : '';
  const atGameRoot = (rel: string) => (pre ? rel.startsWith(pre) && !rel.slice(pre.length).includes('/') : !rel.includes('/'));
  const rootChanged = Object.keys({ ...inputs, ...lastInputs }).filter((rel) => atGameRoot(rel) && !exercised.has(rel) && inputs[rel] !== lastInputs[rel]);
  if (rootChanged.length) return everything(`root config changed since the last green full run: ${rootChanged.slice(0, 3).join(', ')}`);
  const reasons: Record<string, string> = {};
  const changedFiles: Record<string, string[]> = {};
  // the files as they are now, read once for every scenario
  const hashNow = new Map<string, string | null>();
  const hashOf = (rel: string) => {
    if (!hashNow.has(rel)) hashNow.set(rel, fileHash(path.join(root, rel)));
    return hashNow.get(rel) ?? null;
  };
  const scanNow = new Map<string, SourceShape | null>();
  const scanOf = (rel: string) => {
    if (!scanNow.has(rel)) scanNow.set(rel, scanFile(root, rel));
    return scanNow.get(rel) ?? null;
  };
  for (const s of specs) {
    const name = s.spec.name;
    const raw = runs.scenarios[name];
    const rec = isFields(raw) ? raw : null;
    const owed = gpuOwed(s, runs, { gpu });
    // a failed GPU record is always owed (gpuOwed)
    if (gpuOf(rec)?.status === 'failed' && owed) reasons[name] = owed;
    else if (!rec?.passedAt) reasons[name] = rec?.ok === null && typeof rec.passedSizes === 'number' ? `not yet run at all its sizes (a quick check passed ${rec.passedSizes} of ${String(rec.sizes)})` : 'no green run on record';
    else if (isFields(rec.unproven)) reasons[name] = OUT_OF_TIME;
    else if (!rec.ok) reasons[name] = 'it failed last time';
    else if (owed) reasons[name] = owed;
    else if (!Array.isArray(rec.touched) || !hasCode(rec.touched)) reasons[name] = 'its last green run recorded no source files (not run on the dev server, or its URLs named no source file)';
    else if (rec.fileHash !== fileHash(path.join(root, s.file))) reasons[name] = 'its scenario file changed';
    else {
      const touched: unknown[] = rec.touched;
      const hashes = isFields(rec.hashes) ? rec.hashes : null;
      const changed = touched.filter((rel) => typeof rel !== 'string' || hashOf(rel) !== (hashes?.[rel] ?? null));
      // the modules it only loaded: a change there counts when it may reach the run (loadedChanged)
      changed.push(...loadedChanged(rec, hashOf, scanOf));
      if (changed.length) {
        reasons[name] = `changed: ${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ` and ${changed.length - 3} more` : ''}`;
        changedFiles[name] = changed.map(String);
      }
    }
  }
  for (const n of smokeSet(names, project, runs)) if (!reasons[n]) reasons[n] = 'smoke set';
  const run = names.filter((n) => reasons[n]);
  return { all: run.length === names.length, run, skip: names.filter((n) => !reasons[n]), reasons, changed: changedFiles };
}

const fmtDur = (ms: number) => (ms >= 90_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

/**
 * The duration a run should take, from each scenario's last timing: `tasks` are `{ name, sizes }` per scheduled run.
 * Wall time with `jobs` at once is the larger of the longest run and the total spread over the jobs, plus `extraMs`
 * (the GPU check's wait after the run, from the last one). `renderer` ('gpu' or 'software': what the run will render on)
 * reads each scenario's timing on that renderer; one with only the other renderer's (or an older record's) is used and
 * counted in `otherRenderer`.
 * @returns null when no scenario has a timing
 */
export function estimateRun(tasks: Array<{ name: string; sizes?: number }>, runs: Pick<Runs, 'scenarios'>, jobs: number = 1, { extraMs = 0, renderer = null }: { extraMs?: number; renderer?: string | null } = {}): { ms: number; totalMs: number; screenshots: number; runs: number; unknown: string[]; jobs: number; otherRenderer?: number; text: string } | null {
  let total = 0;
  let longest = 0;
  let shots = 0;
  const unknown = new Set<string>();
  let known = 0;
  let other = 0;
  for (const t of tasks) {
    const raw = runs.scenarios[t.name];
    const rec = isFields(raw) ? raw : null;
    const own = renderer && isFields(rec?.durations) ? rec.durations[renderer] : undefined;
    const ms = typeof own === 'number' && Number.isFinite(own) ? own : rec?.durationMs;
    if (typeof ms !== 'number' || !Number.isFinite(ms)) {
      unknown.add(t.name);
      continue;
    }
    if (renderer && !Number.isFinite(own)) other += 1;
    // a record holds one run over all its sizes; a task is one size of it
    const per = ms / Math.max(1, t.sizes ?? 1);
    total += per;
    longest = Math.max(longest, per);
    const recShots = rec?.screenshots;
    shots += (typeof recShots === 'number' ? recShots : 0) / Math.max(1, t.sizes ?? 1);
    known += 1;
  }
  if (!known) return null;
  const gpu = extraMs >= 1000 ? Math.round(extraMs) : 0;
  const ms = Math.round(Math.max(longest, total / Math.max(1, Math.min(jobs, tasks.length)))) + gpu;
  const screenshots = Math.round(shots);
  const on = renderer === 'gpu' ? 'GPU' : renderer === 'software' ? 'SwiftShader' : null;
  const from = on ? `from the last ${on} run's timings${other ? ` (${other} from a run on the other renderer: ${renderer === 'gpu' ? 'SwiftShader is several times slower' : 'the GPU is several times faster'}, so this is rough)` : ''}` : "from the last run's timings";
  const text = `estimate: about ${fmtDur(ms)} for ${tasks.length} scenario run${tasks.length === 1 ? '' : 's'}${screenshots ? ` (${screenshots} screenshot${screenshots === 1 ? '' : 's'})` : ''}${jobs > 1 ? ` at --jobs ${jobs}` : ''}${gpu ? ` (${fmtDur(gpu)} of it the gpu check after the run)` : ''}, ${from}${unknown.size ? `; ${unknown.size} scenario${unknown.size === 1 ? ' has' : 's have'} no timing yet (${[...unknown].slice(0, 3).join(', ')}${unknown.size > 3 ? ', …' : ''})` : ''}`;
  return { ms, totalMs: Math.round(total), screenshots, runs: tasks.length, unknown: [...unknown], jobs, ...(renderer ? { renderer, otherRenderer: other } : {}), text };
}

/** Failures that are the machine's or the capture's, never the game's: a server gone, a page closed under the run. */
const ENV_FAIL = /ERR_CONNECTION_REFUSED|ECONNREFUSED|connection refused|Target page, context or browser has been closed|browser has been closed|the dev server stopped answering|net::ERR_/i;
/**
 * A page that loaded again under the run (kit-driver unexpectedLoad): the dev server's doing (a full-reload after a
 * save, a dependency re-optimize, a restart) is the environment's; one the game did itself (location.reload(), a crash
 * handler) is the game's.
 */
const DEV_RELOAD = /\(the dev server (?:reloaded|restarted)/;
const SELF_RELOAD = /the page reloaded by itself/;
const NO_VITE = /no Vite connection was seen/;
/**
 * A kit call that died with its document when no load cause could be read (kit-driver callKit: "the page reloaded or
 * closed during pause() (a source edit while the run was in flight?)", "window.__playtest disappeared during …"): seen
 * when another agent's save reloaded the dev page during the run's first kit calls. The environment's, like DEV_RELOAD.
 */
const DIED_MID_CALL = /the page reloaded or closed during \w+\(\)|window\.__playtest disappeared during/;
/** A rerun's first cause by its kind (scenarios.mts retryAlone `load`), as a frozen-build reload note names it. */
const FIRST_CAUSE: Record<string, string> = { watch: 'a watch that ran out under load', wait: 'an until step that ran out of its wall time under load', cap: 'a run past the scenario cap under load', boot: 'a page load or kit start that ran out of time under load' };
const TIMEOUT = /timed out|took longer|exceeded/i;
/**
 * A page that finished no frame or answered no call in time: the kit driver's per-call cap ("keys reached 0 of 120 frames
 * in 10.0 s ... (no frame finished)"), a pad wait on a page that paints no frames, or an input or kit call that "timed out
 * after N s". At --jobs 4 under SwiftShader a 3D game's healthy scenarios can freeze this way and pass alone.
 */
const STALL = /ran past the [\d.]+ s cap per call|no frame finished|paints no frames|\btimed out after [\d.]+ s/i;
/** A stall of a page that answers but paints nothing (kit-driver's wait for animation frames): a stopped loop, not a slow one. */
const NO_PAINT = /paints no frames/i;
/** The whole scenario's wall-time cap (kit-driver runScenario: "timed out: scenario exceeded 60 s"). */
const SCENARIO_CAP = /\bscenario exceeded ([\d.]+ s)\b/;
/** An until step past its own wall-time timeout (kit-driver runUntil): a load that did not finish in time, or one that never does. */
const UNTIL_OUT = /\buntil: not reached in [\d.]+ s of wall time/;

/**
 * Whether a failed result died because the dev server loaded its page again (a save, a re-optimize, a restart:
 * DEV_RELOAD) or its page went during a kit call with no other cause read (DIED_MID_CALL): the run reruns it once on a
 * fresh page at any --jobs (scenarios.mts retryAlone).
 */
export function reloadedUnder(x: { status: string; reason?: string; reloaded?: string }): boolean {
  if (x.status !== 'fail') return false;
  const reason = String(x.reason ?? '');
  return x.reloaded === 'dev-server' || DEV_RELOAD.test(reason) || (x.reloaded !== 'game' && !SELF_RELOAD.test(reason) && DIED_MID_CALL.test(reason));
}

/** The labels of the failure categories. */
export const FAIL_LABELS = Object.freeze({ game: 'game bug', intended: 'intended change?', environment: 'environment/capture', scenario: 'watch ran out' });

/** A move kept in a game file by the live editor. The editor maps the game's ground plane to x/y. */
export type SceneMove = { at: number; id: string; file: string; x: number; y: number; diff: string };

/**
 * Require two independent links: an event at the moved object's new position and a field of that event counted by
 * the failed expectation. Merely loading a changed layout (often shared by every scenario) says nothing about the
 * failing step. A move can yield an extra event early in a route, before the event that gives the final total.
 */
function overlappingMove(moves: readonly SceneMove[], events: ReadonlyArray<{ name: string; data?: unknown }>, miss: { expectation: string; observed?: unknown }) {
  const check = /^(state|counter) ([\w.-]+) (==|<=|<) (\d+)$/.exec(miss.expectation);
  if (!check || typeof miss.observed !== 'string' || !miss.observed.startsWith(`${check[2]} = `)) return null;
  const total = Number(miss.observed.slice(check[2].length + 3));
  const limit = Number(check[4]);
  if (!Number.isSafeInteger(total) || total <= 0 || total < limit || (total === limit && check[3] !== '<')) return null;
  const counter = check[1] === 'counter';
  const key = counter ? check[2] : check[2].slice(check[2].lastIndexOf('.') + 1);
  if (!counter && ['x', 'y', 'z', 'id'].includes(key)) return null;
  const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 160);
  for (const { name, data } of events) {
    if (typeof name !== 'string' || !isFields(data) || typeof data.x !== 'number') continue;
    const value = data[key];
    if (counter ? name !== key : typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > total) continue;
    const move = moves.find((m) => m.x === data.x && m.y === (data.z ?? data.y) && (data.id == null || data.id === m.id));
    if (move) return `the editor moved ${oneLine(move.id)} (${move.diff}) in ${oneLine(move.file)} since the last pass. This run logged ${oneLine(name)} at its new position (${move.x}, ${move.y}). Review the scenario against that edit, update it only if intended, then rerun it`;
  }
  return null;
}

/**
 * File a failed result: `environment` (a capture that timed out in its screenshot, a server or page
 * gone mid-run, a page that stalled while other runs shared the machine), `intended` (an expectation missed with no
 * uncaught error, while design pages changed or an extra event matches an editor move since the last pass: the test may need updating to the new
 * design, or it is a game bug), `scenario` (a watch ran out before the failure: what it waited for never came), else
 * `game`. A stall in a run that had the machine to itself (`alone`) is the game's. Load-starved (at --jobs 4 a watch
 * can run out, or a 15 s wall wait take 25 s and then hit the 60 s scenario cap, in scenarios that
 * pass alone): a watch that ran out before the failure, or the scenario's own time cap, in a run that was not
 * alone is `environment` with `load` 'watch' or 'cap', so it reruns alone; alone too it is filed by the rules above (watch ran
 * out or intended). Past the cap alone too it is the game's on a quiet machine, and still `environment` on a busy one
 * (`busy`: what else used the machine then, in words): too little time proves nothing wrong. A screenshot that times
 * out alone is the capture's on a quiet machine too, but only a busy one makes it a matter of time. A step's own until that
 * runs out is a wait that ran out under load too (`load` 'wait'); alone, with twice its time, it is the game's: what it
 * waits for never comes. So is a page that answers nothing once its time ran out (`stuck`, whatever step that showed at),
 * however busy the machine; one that still answers after a call past its 30 s alone is slow, so a busy machine proves
 * nothing there either (a page that paints no frame at all aside).
 * `time`: the only thing against the run is that it ran out of time: no uncaught error, no missed expectation. Not alone,
 * it asks for a run alone with more time; alone, it means not proven, and never a wrong result. A page that reloaded or
 * closed during a kit call again on the fresh page of its rerun is the game's own only when no watched file changed
 * during the run (`changed`, scenarios.mts changedSince) or the run was on a frozen build (`frozen`), which no save
 * reloads: while another agent still edits a dev-server run, it stays the environment's, with the --preview advice.
 * @param [o] design pages changed since the scenario last passed; whether
 *   the run was alone (--jobs 1, or the rerun alone after a failure at --jobs N); the files saved during the run;
 *   whether the run served a frozen build (kit-driver.mts servesFiles)
 * @returns null for a result that did not fail
 */
export function failureCategory(x: {
    status: string; reason?: string; failedStep?: { kind: string }; expectations?: Array<{ expectation: string; ok: boolean; observed?: unknown }>; steps?: Array<{ kind: string; ok: boolean }>;
    eventLog?: { events: ReadonlyArray<{ name: string; data?: unknown }> } | string; pageErrors?: string[]; consoleErrors?: string[]; glPrograms?: { errors?: string[] };
    name?: string; reloaded?: string; watchRanOut?: Array<{ i: number; step: string }>; stuck?: boolean;
  }, { designChanged = [], sceneMoves = [], alone = false, busy = null, changed = [], frozen = false }: { designChanged?: string[]; sceneMoves?: readonly SceneMove[]; alone?: boolean; busy?: string | null; changed?: string[]; frozen?: boolean } = {}): { category: 'game' | 'intended' | 'environment' | 'scenario'; note: string; load?: 'watch' | 'cap' | 'wait'; time?: true } | null {
  if (x.status !== 'fail') return null;
  const reason = String(x.reason ?? '');
  if (x.reloaded === 'dev-server' || DEV_RELOAD.test(reason)) return { category: 'environment', note: 'the dev server loaded the page again under the run (a dependency re-optimize, a restart, or a save it could not hold back): rerun it, not a game failure; while others edit, run on a frozen build (--preview)' };
  if (x.reloaded === 'game' || SELF_RELOAD.test(reason)) {
    // a live server that is not Vite: its reload after a save cannot be told from the game's own
    if (NO_VITE.test(reason)) return { category: 'game', note: 'the page loaded again under the run, and the dev server is not one PixelRiver can read (no Vite connection): the game itself (location.reload(), a crash handler, a navigation) or a live reload after a save; rerun it on a frozen build (--preview), and if it still fails, find what reloads the page' };
    return { category: 'game', note: 'the game loaded its own page again (location.reload(), a crash handler or a navigation): find what calls it' };
  }
  if (DIED_MID_CALL.test(reason)) {
    // the same on the fresh page of a rerun that was for this reload: with no one editing, the game closes or reloads its
    // own page (a rerun for another cause, a screenshot time-out say, that a reload then hit stays the environment's);
    // with files saved during the run another agent is still editing, and its saves are the likelier cause, except on a
    // frozen build (`frozen`: a preview or production build, a static server), which no save reloads
    const retried = 'retriedAlone' in x && x.retriedAlone && typeof x.retriedAlone === 'object' ? x.retriedAlone : null;
    const rerun = retried && 'load' in retried ? retried.load : null;
    if (frozen) {
      if (rerun === 'reload') return { category: 'game', note: 'the page reloaded or closed during a kit call, and again on a fresh page, on a frozen build that no save reloads: the game reloads or closes its own page (location.reload(), a crash handler): find what calls it' };
      // already the rerun, for another cause (a screenshot time-out, a stall under load): no further run follows, and
      // one reload proves neither the game nor the server, so the note stays undecided like its category; the first
      // cause by its kind (retryAlone's `load`), never the raw reason (several lines of Playwright call log)
      if (retried) {
        const kind = typeof rerun === 'string' && Object.hasOwn(FIRST_CAUSE, rerun) ? FIRST_CAUSE[rerun] : 'a capture or server failure (a screenshot that ran out of time, say)';
        return { category: 'environment', note: `the page reloaded or closed during a kit call on a frozen build that no save reloads, in its run again alone after ${kind}: the game's own reload or close (location.reload(), a crash handler) or a server restart, not yet told apart: run it again on its own; if it dies there too, it is the game's: find what calls it` };
      }
      return { category: 'environment', note: "the page reloaded or closed during a kit call on a frozen build that no save reloads (a server restart, or the game's own reload): it runs once more on a fresh page; again there, it is the game's" };
    }
    if (rerun === 'reload' && changed.length) {
      const files = `${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ` and ${changed.length - 3} more` : ''}`;
      return { category: 'environment', note: `the page reloaded or closed during a kit call, and again on a fresh page, while ${files} changed during the run (another agent still editing): rerun it once the edits are done, not a game failure; while others edit the source, run on a frozen build (--preview)` };
    }
    if (rerun === 'reload') return { category: 'game', note: 'the page reloaded or closed during a kit call, and again on a fresh page, with no file of the game changed during the run: the game reloads or closes its own page (location.reload(), a crash handler); while others edit the source, run on a frozen build (--preview)' };
    return { category: 'environment', note: 'the page reloaded or closed during a kit call (most likely a source edit while the run was in flight): rerun it, not a game failure; while others edit the source, run on a frozen build (--preview)' };
  }
  if (ENV_FAIL.test(reason)) return { category: 'environment', note: 'the dev server or the page went away during the run: rerun it; not a game failure' };
  const missed = (x.expectations ?? []).filter((e) => !e.ok);
  const uncaught = missed.some((e) => e.expectation === 'no uncaught errors');
  // nothing the run saw is wrong: what stopped it was its time (a watch that ran out before that, alone too, is something
  // the game did not do)
  const clean = !missed.length && !x.pageErrors?.length && !x.glPrograms?.errors?.length && !(alone && x.watchRanOut?.length);
  const time = clean ? { time: true as const } : {};
  if (x.stuck && alone) return { category: 'game', note: 'its time ran out and the page then answered nothing at all, with no other scenario beside it: an endless loop, or one very long task, in the code that ran last' };
  if (x.failedStep?.kind === 'screenshot' && TIMEOUT.test(reason)) {
    if (alone && busy && clean) return { category: 'environment', time: true, note: `the screenshot read-back ran out of time alone too, on a busy machine (${busy}): nothing it saw was wrong, so it is not proven; run it again when the machine is quieter` };
    // alone on a quiet machine: the capture's, and no matter of time
    return { category: 'environment', ...(alone ? {} : time), note: 'the screenshot read-back ran out of time (the capture, not the game logic): read the capture line, run pixelriver perf probe, fix the render cost, rerun' };
  }
  if (STALL.test(reason)) {
    if (!alone) return { category: 'environment', ...time, note: 'the page finished no frame or answered no call in time while other scenarios ran beside it (machine load, often SwiftShader at --jobs 4): it reruns alone; a stall alone too is the game\'s' };
    if (busy && clean && !NO_PAINT.test(reason)) return { category: 'environment', time: true, note: `one call ran past its time alone too, on a busy machine (${busy}): the page still answers and nothing it saw was wrong, so it is not proven; run it again when the machine is quieter` };
    return { category: 'game', note: 'the page finished no frame or answered no call in time with the machine to itself: a frozen game loop, a page that stops painting, or a per-frame cost far over budget (pixelriver perf probe)' };
  }
  const cap = reason.match(SCENARIO_CAP);
  if (cap && !uncaught) {
    if (!alone) return { category: 'environment', load: 'cap', ...time, note: `the scenario ran past its ${cap[1]} cap while other scenarios ran beside it (under load, loads and wall-time waits take longer): it reruns alone; past the cap alone too is the game's` };
    if (busy && clean) return { category: 'environment', load: 'cap', time: true, note: `the scenario ran past its ${cap[1]} cap alone too, on a busy machine (${busy}): it ran out of time and nothing it saw was wrong, so it is not proven; run it again when the machine is quieter` };
    return { category: 'game', note: `the scenario ran past its ${cap[1]} cap with the machine to itself: a wait on something that never comes (a load, an objective) or a game far slower than real time (pixelriver perf probe --scenario ${x.name ?? '<name>'})` };
  }
  if (UNTIL_OUT.test(reason) && clean) {
    if (!alone) return { category: 'environment', load: 'wait', time: true, note: 'an until step ran out of its wall time while other scenarios ran beside it (loads take longer under load): it reruns alone with twice the time; one that runs out alone too is the game\'s' };
    return { category: 'game', note: 'what the until step waits for did not come with the machine to itself: a load that never finishes, or a step that waits for the wrong thing' };
  }
  const crashed = uncaught || x.pageErrors?.length || /errored mid-run|timed out/.test(reason);
  const expectMissed = missed.length > 0 || x.failedStep?.kind === 'expect' || /expected /.test(reason);
  // a watch ran out before the failure: what it waited for never came (never filed [game bug] on its own)
  if (x.watchRanOut?.length && !crashed) {
    const w = x.watchRanOut[0];
    // under load game frames outrun loads (a GLB, compileAsync): the rerun alone tells a starved wait from a real miss
    if (!alone) return { category: 'environment', load: 'watch', note: `step ${w.i} (${w.step}) ran out first while other scenarios ran beside it (game frames outrun loads under load): it reruns alone; one that runs out alone too is the scenario's to fix` };
    if (designChanged.length) return { category: 'intended', note: `step ${w.i}'s watch ran out first and design pages changed since it last passed (${designChanged.slice(0, 3).join(', ')}): if the new behaviour is the design, update the scenario; otherwise it is a game bug` };
    return { category: 'scenario', note: `step ${w.i} (${w.step}) ran out before this failure: when it waits on a load (a GLB, compileAsync) wait with until (wall time); when it comes later by design raise maxFrames; when the game no longer does it, that is the game bug to fix` };
  }
  if (sceneMoves.length && missed.length === 1 && !crashed && !x.consoleErrors?.length && !x.glPrograms?.errors?.length &&
      (!x.failedStep || x.failedStep.kind === 'expect') && x.eventLog && typeof x.eventLog !== 'string') {
    const note = overlappingMove(sceneMoves, x.eventLog.events, missed[0]);
    if (note) return { category: 'intended', note };
  }
  if (expectMissed && !crashed && designChanged.length) {
    return { category: 'intended', note: `design pages changed since it last passed (${designChanged.slice(0, 3).join(', ')}): if the new behaviour is the design, update the scenario's steps or expect; otherwise it is a game bug` };
  }
  return { category: 'game', note: 'fix the game, or the scenario if the design changed (say which)' };
}
