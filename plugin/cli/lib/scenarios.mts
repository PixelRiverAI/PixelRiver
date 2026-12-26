// `pixelriver scenario run` and `pixelriver playtest script`: load and validate files, prepare the target,
// launch one browser, run, write the report, format it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count as countOf } from './output.mts';
import { andList, BLOCKING_STAGES, BROWSER_LAUNCH_MS, canvasFiltersOf, gpuWanted, launchOptions, makeRunDir, mergeCanvasFilters, nothingChecked, pageCostText, TIME_LIMIT_EXIT, timeLimitReason, untilStop } from './playtest.mts';
import type { TimeLimit } from './playtest.mts';
import {
  checkSide, comparePairs, failurePoint, foldRetake, framesCheck, GPU_GRACE_MS, GPU_LAUNCH_TIMEOUT_MS, GPU_PAGES, gpuCheckLines, gpuCheckSkipped, gpuChecking, gpuOnlyFailure, lookJudge, onMainGpu,
  flatText, ownCheck, ownFrames, resolveGpuCheckMode, RETAKE_SETTLE_MS, withGpuBrowser,
} from './gpu-check.mts';
import type { GpuCheckReport, GpuFailure, Marked, NotCompared, OwnFrames } from './gpu-check.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import type { PlaywrightScope } from './resolve-playwright.mts';
import { findProjectRoot, readProject } from './project.mts';
import { toPosix } from './paths.mts';
import { BABYLON_LITE_NA, isBabylonLiteGame, KIT_NA_BABYLON, kitAddCommand, SCENARIOS_DIR } from './kit.mts';
import { kitMotion, kitStage, stageKitRefusal, stagesCast } from './kit-copy.mts';
import { launchBrowser, LONE_PATIENCE, paceOf, PAUSED_WAIT_NOTE, replaceServer, resolveKitTarget, runScenario, runScript, SCENARIO_TIMEOUT_MS, servesFiles, SETTLED_STEPS, startLimit } from './kit-driver.mts';
import { fileSafeName, parseJsonText, parseScenario, parseScript, scenarioWarnings, SpecError, WALL_TIME_STEPS } from './scenario-spec.mts';
import type { ScenarioSpec } from './scenario-spec.mts';
import { asShipped, exampleHint, exampleNote, gameWords, goneFromGame, isExample, refusedName } from './example-scenarios.mts';
import { DEFAULT_VIEWPORT, orientationNotes, parseSizes, SizeError, sizeRecord, sizeText } from './viewports.mts';
import { audioLine, captureLines, coverageLines, coverageReport, legibilityLines, mergeWarnings, probeRenderer, rendererLine, shippedAudio, uiSystemLines, uiSystemLinesBySize, warningsLine } from './page-watch.mts';
import type { RendererInfo, WarningList } from './page-watch.mts';
import { buildInputFiles, ensureLocalDir } from './build-cache.mts';
import { gridBySize, writeSheet } from './sheet.mts';
import { recordFeel } from './feel.mts';
import { noteNumbers, readNote, sessionIds } from './play.mts';
import { readMotionDefs } from './motion-store.mts';
import { wikiRootFor } from './wiki.mts';
import { affectedScenarios, CODE_EXT, copyRunRecords, designPages, eolNormalized, estimateRun, FAIL_LABELS, failureCategory, fileHash, goneExample, gpuOf, gpuOwed, hashFiles, loadedFiles, markGone, mergeReplayShapes, picturesOf, quietStart, readRuns, readyLimit, recordRuns, reloadedUnder, RUNS_FILE, specKey, touchedFiles, touchedShapes, viteBase } from './scenario-runs.mts';
import type { GpuLook, GpuMarks, OpenPicture, ScenarioShape, SceneMove } from './scenario-runs.mts';
import type { SourceShape } from './fn-scan.mts';
import { quickSelect } from './quick-select.mts';
import type { ChangeClass } from './change-kind.mts';
import { readOwed, writeOwed } from './owed.mts';
import type { Owed } from './owed.mts';
import { updateLatestAlias } from './evidence.mts';
import { projectLoadEvents, RELINK_EXPECTATION } from './gl-programs.mts';
import { BUSY_SHARE, chromiumCountText, chromiumProcesses, chromiumText, cpuInUse, pagesAtOnce, pool } from './pool.mts';

/** Where the last all-green `scenario run --all` is remembered (for --changed). */
const LAST_GREEN = path.join('.pixelriver', 'scenarios', 'last-green.json');

/**
 * Whether a run (or the green last-green.json remembers) was on a --preview build that was asked for: the gate's own
 * frozen preview build while helpers edit (`frozenBuild`, scenario command frozenBuildLine) stands for the dev-server
 * gate, so flipping between the two never counts as a change of target for --changed's unchanged check.
 */
function askedPreview(run: { preview?: unknown; frozenBuild?: unknown }): boolean {
  return Boolean(run.preview) && run.frozenBuild !== true;
}

/** Whether a run on this target reads which files each scenario exercised: a dev or running server, one URL per module. */
function readsCoverage(target: { kind: string }): boolean {
  return target.kind === 'dev-server' || target.kind === 'running-server';
}

/** A value with fields (a parsed JSON value, a run's result): checked before a field is read. */
const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A parsed scenario (scenario-spec.mts parseScenario), as this file reads it. */
type Spec = { name: string; proves?: string; sizes?: string[]; steps: Array<{ kind: string } & Record<string, unknown>>; expect: ScenarioSpec['expect'] };
/** A loaded scenario: the fields isSpec checks, and `inject`, `seed`, `hitch` and `example` as parseScenario's own type gives them. */
type LoadedSpec = Spec & Pick<ScenarioSpec, 'inject' | 'seed' | 'hitch' | 'example'>;

/** Does parseScenario's answer have the fields this file reads (it always does: parseScenario validates them)? */
const isSpec = (v: unknown): v is Spec => isFields(v) && typeof v.name === 'string' && (v.proves === undefined || typeof v.proves === 'string')
  && (v.sizes === undefined || (Array.isArray(v.sizes) && v.sizes.every((x: unknown) => typeof x === 'string')))
  && Array.isArray(v.steps) && v.steps.every((st: unknown) => isFields(st) && typeof st.kind === 'string') && isFields(v.expect);

/** The runs record (scenario-runs.mts readRuns). */
type Runs = ReturnType<typeof readRuns>;
/** A scenario's GPU record status in the runs record, when it has one. */
const gpuStatusOf = (runs: { scenarios?: Record<string, unknown> }, name: string): unknown => {
  const rec = runs.scenarios?.[name];
  const gpu = isFields(rec) ? rec.gpu : undefined;
  return isFields(gpu) ? gpu.status : undefined;
};
/** A thrown value's message (an Error's), as `${err.message}` read it. */
/** Whether the project is at Finishing or done. */
const blockingStage = (project: { stage?: unknown } | null) => typeof project?.stage === 'string' && BLOCKING_STAGES.includes(project.stage);
const messageOf = (err: unknown): unknown => (isFields(err) ? err.message : undefined);
/** A compared frame's or entry's scenario: its group, else its label (gpu-check.mts keeps them as plain objects). */
const groupOf = (f: object): string => String(('group' in f ? f.group : undefined) ?? ('label' in f ? f.label : undefined));
/** A GPU run's replays as they ended (its `value`: the pool's answers). */
const replaysOf = (run: { value?: unknown }): ReplayDone[] => (Array.isArray(run.value) ? run.value : []);

/**
 * Every pixelriver/scenarios/*.json, parsed. Invalid files are kept (with their error), never dropped.
 */
export function loadScenarios(root: string): { dir: string; specs: Array<{ file: string; spec: LoadedSpec }>; invalid: Array<{ file: string; error: string; name?: string }> } {
  const dir = path.join(root, SCENARIOS_DIR);
  const specs: Array<{ file: string; spec: LoadedSpec }> = [];
  const invalid: Array<{ file: string; error: string; name?: string }> = [];
  if (!existsSync(dir)) return { dir, specs, invalid };
  const names = new Map<string, string>();
  for (const file of readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')).sort()) {
    const rel = toPosix(path.join(SCENARIOS_DIR, file));
    let raw: unknown = null;
    try {
      raw = parseJsonText(readFileSync(path.join(dir, file), 'utf8'), rel);
      const spec = parseScenario(raw, rel);
      if (!isSpec(spec)) throw new Error(`${rel}: parseScenario gave a scenario without a name or steps`);
      if (names.has(spec.name)) throw new SpecError(`${rel}: name "${spec.name}" is already used by ${names.get(spec.name)}`);
      names.set(spec.name, rel);
      specs.push({ file: rel, spec });
    } catch (err) {
      if (!(err instanceof SpecError)) throw err;
      // the name it declares, so `scenario run <name>` can say why it does not run
      const declared = isFields(raw) && typeof raw.name === 'string' && raw.name.trim() ? raw.name : null;
      invalid.push({ file: rel, error: err.message, ...(declared ? { name: declared } : {}) });
    }
  }
  return { dir, specs, invalid };
}

function resolvePw(root: string, override: ((dir: string, o: { game: boolean }) => ReturnType<typeof resolvePlaywright>) | null | undefined) {
  const pw = (override ?? resolvePlaywright)(root, { game: true });
  return pw || null;
}

/** File names compare without case on Windows and macOS (their default file systems ignore it). */
const foldCase = process.platform === 'win32' || process.platform === 'darwin';
const fold = (s: string) => (foldCase ? s.toLowerCase() : s);

function existingFile(base: string, p: string) {
  const abs = path.resolve(base, p);
  try {
    return statSync(abs).isFile() ? abs : null;
  } catch {
    return null;
  }
}

/**
 * What one selection names: a valid scenario (`spec`), an invalid file in pixelriver/scenarios (`invalid`), an existing
 * file outside it (`outside`), or nothing (`missing`). A scenario name matches first. A path (a folder part or
 * ".json") that exists (from `cwd`, else from the project root) is that file and no other, so a probe elsewhere never
 * selects the gate scenario with its base name. A bare name is a file name in pixelriver/scenarios (".json"
 * optional), then an invalid file's declared name, and only then a file in `cwd` (a root LICENSE never shadows
 * license.json). Without `root`, paths are compared as text.
 */
function resolvePick<S extends { file: string; spec: { name: string } }, B extends { file: string; error: string; name?: string }>(raw: string, { specs, invalid = [], root = null, cwd = root }: { specs: S[]; invalid?: B[]; root?: string | null; cwd?: string | null }): Picked<S, B> {
  const p = toPosix(String(raw).trim()).replace(/^\.\//, '');
  const named = specs.find((s) => s.spec.name === p);
  if (named) return { kind: 'spec', hit: named };
  const scenDir = toPosix(SCENARIOS_DIR);
  const inDir = (rel: string): Picked<S, B> | null => {
    const hit = specs.find((s) => fold(s.file) === fold(rel));
    if (hit) return { kind: 'spec', hit };
    const bad = invalid.find((b) => fold(b.file) === fold(rel));
    return bad ? { kind: 'invalid', bad } : null;
  };
  const hasDir = p.includes('/');
  const asFile = (): Picked<S, B> | null => {
    if (!root) return null;
    const file = existingFile(cwd ?? root, p) ?? (hasDir ? existingFile(root, p) : null);
    if (!file) return null;
    if (fold(path.dirname(file)) === fold(path.resolve(root, SCENARIOS_DIR))) return inDir(`${scenDir}/${path.basename(file)}`) ?? { kind: 'missing' };
    return { kind: 'outside', file };
  };
  const pathLike = hasDir || /\.json$/i.test(p);
  if (pathLike) {
    const hit = asFile();
    if (hit) return hit;
  }
  const rel = hasDir ? path.posix.normalize(p) : `${scenDir}/${p}`;
  const byFile = inDir(rel) ?? inDir(`${rel}.json`);
  if (byFile) return byFile;
  const badByName = invalid.find((b) => b.name === p);
  if (badByName) return { kind: 'invalid', bad: badByName };
  return (!pathLike && asFile()) || { kind: 'missing' };
}

/** What one selection names (resolvePick). */
type Picked<S, B> = { kind: 'spec'; hit: S } | { kind: 'invalid'; bad: B } | { kind: 'outside'; file: string } | { kind: 'missing' };

const invalidLine = (bad: { file: string; error: string }) => `${bad.file} is invalid, so it cannot run: ${bad.error.replace(/\.$/, '')}. Fix the file (pixelriver scenario check ${bad.file} validates it without a browser)`;

/** A path as a command argument: quoted when it has a space. */
const asArg = (p: string) => (/\s/.test(p) ? `"${p}"` : p);

function outsideLine(raw: string, specs: Array<{ file: string; spec: { name: string } }>) {
  const shown = String(raw).trim();
  const base = path.posix.basename(toPosix(shown));
  const twin = specs.find((s) => fold(path.posix.basename(s.file)) === fold(base) || fold(path.posix.basename(s.file)) === fold(`${base}.json`));
  return `${shown} is not in ${toPosix(SCENARIOS_DIR)}/, so it is not a gate scenario: run it with pixelriver playtest script ${asArg(shown)}${twin ? ` (the gate scenario with that file name is ${twin.file}: select it by that path or by its name "${twin.spec.name}")` : ''}`;
}

/**
 * Resolve selections (scenario names, file names with or without .json, or paths such as pixelriver/scenarios/boss.json)
 * to scenario names. Refused, all at once (exit 2): unknown names (listed with the known ones), invalid files (with
 * their SpecError) and files outside pixelriver/scenarios (they run with `pixelriver playtest script`).
 */
export function selectScenarioNames(specs: Array<{ file: string; spec: { name: string } }>, picks: string[], { root = null, cwd = root, invalid = [] }: { root?: string | null; cwd?: string | null; invalid?: Array<{ file: string; error: string; name?: string }> } = {}) {
  const out: string[] = [];
  const missing: string[] = [];
  const problems: string[] = [];
  for (const raw of picks) {
    if (!String(raw).trim()) continue;
    const r = resolvePick(raw, { specs, invalid, root, cwd });
    if (r.kind === 'spec') {
      if (!out.includes(r.hit.spec.name)) out.push(r.hit.spec.name);
    } else if (r.kind === 'invalid') problems.push(invalidLine(r.bad));
    else if (r.kind === 'outside') problems.push(outsideLine(raw, specs));
    else missing.push(raw);
  }
  if (missing.length) {
    const bad = invalid.length ? ` (invalid: ${invalid.map((b) => b.file).join(', ')}; pixelriver scenario check shows why)` : '';
    problems.unshift(`Unknown scenario name${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}. Scenarios: ${specs.map((s) => s.spec.name).join(', ') || '(none valid)'}${bad}`);
  }
  if (problems.length) throw new CliError(problems.map((m) => m.replace(/\.$/, '')).join('. ') + '.', 2, { problems });
  return out;
}

/**
 * `pixelriver scenario check [names|files]`: validate scenario files without a browser. With no selection, every file in
 * pixelriver/scenarios; a file outside it is checked as a scenario and noted as not part of the gate.
 */
export function checkScenarios({ cwd, names = [], dir = null }: { cwd: string; names?: string[]; dir?: string | null }): { ok: boolean; files: CheckedFile[] } {
  const root = findProjectRoot(cwd);
  const { specs, invalid } = loadScenarios(root);
  // a scenario that stages its cast on a kit copy older than stage(): scenario run refuses it up front; the kit copy
  // is the game folder's (--dir), as scenario run reads it
  const gameDir = dir ? path.resolve(cwd, dir) : root;
  let kit: ReturnType<typeof kitStage> | undefined;
  let motionKit: ReturnType<typeof kitMotion> | undefined;
  const kitWarning = (spec: { steps?: Array<{ kind?: unknown }> }) => {
    const out: string[] = [];
    if (stagesCast(spec)) {
      kit ??= kitStage(gameDir);
      if (kit.has === false) out.push(`it stages its cast (a stage step), but the game's kit copy predates stage() (its ${kit.dir}/playtest-core.js): pixelriver scenario run refuses it until ${kitAddCommand(kit.dir)} refreshes the copy`);
    }
    if (spec.steps?.some((s) => s.kind === 'motion')) {
      motionKit ??= kitMotion(gameDir);
      if (motionKit.has === false) out.push(`it traces motion (a motion step), but the game's kit copy predates motion traces (its ${motionKit.dir}/playtest-core.js): its motion rows stay unmeasured until ${kitAddCommand(motionKit.dir)} refreshes the copy`);
    }
    return out;
  };
  const okEntry = (s: { file: string; spec: LoadedSpec }): CheckedFile => {
    const warnings = [...scenarioWarnings(s.spec), ...kitWarning(s.spec)];
    return { file: s.file, ok: true, name: s.spec.name, ...(warnings.length ? { warnings } : {}) };
  };
  const badEntry = (b: { file: string; error: string }): CheckedFile => ({ file: b.file, ok: false, error: b.error });
  const files: CheckedFile[] = [];
  if (!names.length) {
    if (!specs.length && !invalid.length) throw new CliError(`No scenarios in ${toPosix(SCENARIOS_DIR)}/ to check.`, 1);
    files.push(...specs.map(okEntry), ...invalid.map(badEntry));
    files.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  }
  for (const raw of names) {
    const r = resolvePick(raw, { specs, invalid, root, cwd });
    if (r.kind === 'spec') files.push(okEntry(r.hit));
    else if (r.kind === 'invalid') files.push(badEntry(r.bad));
    else if (r.kind === 'missing') files.push({ file: String(raw), ok: false, unknown: true, error: `no scenario has that name or file (scenarios: ${specs.map((s) => s.spec.name).sort().join(', ') || 'none valid'})` });
    else {
      const shown = toPosix(path.relative(cwd, r.file)) || r.file;
      const playtest = `pixelriver playtest script ${asArg(shown)}`;
      let text: unknown = null;
      try {
        text = parseJsonText(readFileSync(r.file, 'utf8'), shown);
        const spec = parseScenario(text, shown);
        const warnings = [...scenarioWarnings(spec), ...kitWarning(spec)];
        files.push({ file: shown, ok: true, name: spec.name, outside: true, ...(warnings.length ? { warnings } : {}), notes: [`not in ${toPosix(SCENARIOS_DIR)}/, so not part of the gate (run it with ${playtest})`] });
      } catch (err) {
        if (!(err instanceof SpecError)) throw err;
        let asScript = false;
        try {
          if (text !== null) asScript = Boolean(parseScript(text, shown));
        } catch {
          // not a script either
        }
        files.push({ file: shown, ok: false, outside: true, error: err.message, ...(asScript ? { notes: [`valid as a playtest script (${playtest})`] } : {}) });
      }
    }
  }
  return { ok: files.length > 0 && files.every((f) => f.ok), files };
}

/** One file `pixelriver scenario check` looked at. */
type CheckedFile = { file: string; name?: string; warnings?: string[]; notes?: string[]; unknown?: boolean; outside?: boolean } & ({ ok: true } | { ok: false; error: string });

export function formatScenarioCheck(r: { files: CheckedFile[] }) {
  const lines: string[] = [];
  for (const f of r.files) {
    if (f.ok) lines.push(`OK       ${f.file}${f.name ? ` (${f.name})` : ''}`);
    else if (f.unknown) lines.push(`UNKNOWN  ${f.file}: ${f.error}`);
    else lines.push(`INVALID  ${f.error.startsWith(f.file) ? f.error : `${f.file}: ${f.error}`}`);
    for (const w of f.warnings ?? []) lines.push(`         warning: ${w}`);
    for (const n of f.notes ?? []) lines.push(`         note: ${n}`);
  }
  // only an invalid file in pixelriver/scenarios is a gate SKIP [spec]; a file outside it and an unknown pick are not
  const count = (pick: (f: CheckedFile) => boolean | undefined) => r.files.filter((f) => !f.ok && pick(f)).length;
  const inGate = count((f) => !f.unknown && !f.outside);
  const outside = count((f) => !f.unknown && f.outside);
  const unknown = count((f) => f.unknown);
  const dir = toPosix(SCENARIOS_DIR);
  const parts = [`${r.files.length} checked: ${r.files.filter((f) => f.ok).length} OK`];
  if (inGate) parts.push(`${inGate} invalid (an invalid file in ${dir}/ is a SKIP [spec] in the gate: fix it)`);
  if (outside) parts.push(`${outside} invalid outside ${dir}/ (not in the gate)`);
  if (unknown) parts.push(`${unknown} unknown`);
  lines.push(parts.join(', '));
  return lines.join('\n');
}

/** A scenario's cap and the game's ready limit in a run again alone: twice the first run's. */
const LONE_TIMES = 2;
/** Runs again alone that ran out of time there too: after this many no other late scenario of the run is run again. */
const LONE_STOP = 3;
/** The cap of a run alone that only asks whether a page answers: half the first run's. */
const ASK_TIMES = 0.5;

/**
 * After a run: each environment/capture failure (a screenshot that ran out of time, a page or server gone) runs once more
 * alone, since the load of the runs beside it is often the cause (a WebGL game renders slowly headless: a 3D game's
 * screenshots can take 5.7 s each and time out four at a time), and so does each load-starved one (a watch or an until
 * step that ran out before the failure, the scenario's time cap: failureCategory `load`), and each skip whose page load
 * or kit start ran out of time (loadStarvedSkip). A game failure is never retried. Once a page load or kit start skip
 * (`boot`) skips again alone, the other skips of its kind are not run again: the load was not the cause; and once
 * LONE_STOP runs alone ran out of time, no other one that ran out of time is (`left`: the gate stays red for those). A
 * page that answered nothing once its time ran out (`stuck`) goes first: it is the likeliest to be the game's. On a
 * machine other programs keep busy, a boot skip alone says nothing of the others of its kind, so they run again too.
 * `results` are in task order; the retried ones carry `retriedAlone`. `beside`: the GPU check's replays ran beside the
 * pool, so even at --jobs 1 a run was not alone (the caller lets them finish before this). A pool of one task ran alone
 * whatever --jobs says (ranWide), so a lone scenario at --jobs 4 is not run again for the load. At any --jobs, a scenario
 * whose page the dev server loaded again under it (a save by another agent: reloadedUnder) runs once more on a fresh page.
 * `lone`: the same tasks with more time (LONE_PATIENCE, LONE_TIMES), for the ones that ran out of it: with them, one that
 * ran alone the first time runs again too, since a machine busy with other programs starves a single run as well.
 * `gpu`: they run on the graphics card (each result says so). `busy` measures what the other programs use of the machine
 * (pool.mts cpuInUse), asked while nothing here runs: after a run alone that ran out of time again, beside `before` or
 * the measure after the run before it (`retriedAlone.busy`: the busier of the two). The `busy` it returns is the least of
 * them when every run alone that ran out of time did so on a busy machine and with a page that answered (else null): the
 * ones left out for time are then no more proven, and no more the game's, than those (fileFailure). A page beside the
 * others that is only slow can answer nothing for as long as a frozen one, so then one left out whose page did is started
 * alone for a moment (`ask`: the same tasks with ASK_TIMES): it answers and is left out like the others, or it is frozen.
 */
export async function retryAlone<T extends Parameters<typeof failureCategory>[0] & { name?: string; skipCategory?: string }>(results: T[], tasks: Array<() => Promise<T>>, jobs: number, { beside = false, lone = null, ask = null, gpu = false, busy = null, before = null }: { beside?: boolean; lone?: Array<() => Promise<T>> | null; ask?: Array<() => Promise<T>> | null; gpu?: boolean; busy?: (() => Promise<number | null>) | null; before?: number | null } = {}): Promise<{ results: Array<T & { retriedAlone?: RetriedAlone }>; note: string | null; left: number[]; busy: number | null }> {
  const got: Array<T & { retriedAlone?: RetriedAlone }> = [...results];
  const wide = ranWide(jobs, tasks.length);
  const started = anyStarted(results);
  const isLate = (x: T) => loadStarvedSkip(x, { started });
  // a watch that ran out and the scenario's time cap count too (failureCategory's load-starved `load`), and a skip whose
  // page load or kit start ran out of time (`boot`); a page the dev server reloaded under the run at any --jobs (`reload`)
  const first = got.map((x): { load?: RetryLoad; time: boolean } | null => {
    if (reloadedUnder(x)) return { load: 'reload', time: false };
    const c = failureCategory(x);
    const late = isLate(x);
    const time = late || c?.time === true;
    if (!wide && !beside && !(lone && time)) return null;
    if (late) return { load: 'boot', time };
    return c?.category === 'environment' ? { ...(c.load ? { load: c.load } : {}), time } : null;
  });
  const again: number[] = [];
  const left: number[] = [];
  // the boot skips (a page load past its time, a kit late) that skipped the same way alone: the load was not their cause
  const skippedAlone = new Set<string>();
  let ranOut = 0;
  let asked = 0;
  let leastBusy: number | null = null;
  let used = before;
  const stuckFirst = [...got.keys()].sort((a, b) => Number(Boolean(results[b].stuck)) - Number(Boolean(results[a].stuck)));
  for (const i of stuckFirst) {
    const f = first[i];
    if (!f) continue;
    const known = f.load === 'boot' && skippedAlone.has(startKind(got[i]));
    if (known || (f.time && ranOut >= LONE_STOP)) {
      if (!known && ask && !answers(got[i]) && leastBusy !== null && leastBusy >= BUSY_SHARE) {
        const x = await ask[i]();
        if (!answers(x) || !(isLate(x) || failureCategory(x)?.time)) {
          if (!answers(x)) leastBusy = 0;
          again.push(i);
          got[i] = { ...x, retriedAlone: { firstReason: String(got[i].reason ?? '').slice(0, 200), ...(f.load ? { load: f.load } : {}), ...(gpu ? { gpu: true as const } : {}) } };
          continue;
        }
        got[i] = x.status === 'skipped' ? x : { ...got[i], stuck: false };
        asked += 1;
      }
      left.push(i);
      continue;
    }
    again.push(i);
    const patient = f.time && lone !== null;
    const retry = await (patient ? lone : tasks)[i]();
    let share: number | null = null;
    if (patient && (isLate(retry) || failureCategory(retry)?.time)) {
      ranOut += 1;
      if (busy) {
        const now = await busy();
        share = used === null ? now : now === null ? used : Math.max(used, now);
        used = now;
      }
      leastBusy = answers(retry) && share !== null ? Math.min(share, leastBusy ?? 1) : 0;
    }
    if (f.load === 'boot' && retry.status === 'skipped' && (share === null || share < BUSY_SHARE || STUCK_START.test(String(retry.reason ?? '')))) skippedAlone.add(startKind(got[i]));
    got[i] = { ...retry, retriedAlone: { firstReason: String(got[i].reason ?? '').slice(0, 200), ...(f.load ? { load: f.load } : {}), ...(patient && gpu ? { gpu: true as const } : {}), ...(share !== null ? { busy: share } : {}) } };
  }
  const whileBusy = leastBusy !== null && leastBusy >= BUSY_SHARE ? leastBusy : null;
  if (!again.length) return { results: got, note: null, left, busy: whileBusy };
  // the first failure's kind before the verdict alone: "amber-gate (past the scenario cap under load) failed again"
  const LOAD = {
    watch: 'its watch ran out under load', wait: 'its until step ran out of time under load', cap: 'past the scenario cap under load', boot: 'its page load or kit start ran out of time under load',
    reload: 'the dev server reloaded its page: a source edit while it ran?',
  };
  const words = again.map((i) => {
    const load = first[i]?.load;
    return `${got[i].name}${load ? ` (${LOAD[load]})` : ''} ${got[i].status === 'pass' ? 'passed' : got[i].status === 'skipped' ? 'skipped again' : 'failed again'}`;
  }).join(', ');
  const loadOnly = again.filter((i) => first[i]?.load !== 'reload');
  const onGpu = loadOnly.filter((i) => got[i].retriedAlone?.gpu);
  const passed = loadOnly.some((i) => got[i].status === 'pass');
  const hint = !passed ? '' : onGpu.some((i) => got[i].status === 'pass') ? ' (too slow in software here: PIXELRIVER_PLAYTEST_GPU=1 runs the whole gate on the graphics card)' : ' (slow captures under load: pixelriver perf probe; --jobs 2 may suit this game better)';
  const reloads = again.length - loadOnly.length;
  const reloadHint = reloads ? `; while others edit the source, run on a frozen build: add --preview` : '';
  const where = wide ? `--jobs ${jobs}` : beside ? (jobs > 1 ? `--jobs ${jobs} (one run) beside the GPU check's replays` : '--jobs 1 beside the GPU check\'s replays') : `--jobs ${jobs}`;
  const starved = again.some((i) => first[i]?.load && first[i]?.load !== 'reload');
  const kinds = [...(loadOnly.length ? [`an environment/capture${starved ? ' or load-starved' : ''} failure`] : []), ...(reloads ? ['a reload under the run'] : [])].join(' or ');
  const boots = left.filter((i) => first[i]?.load === 'boot' && skippedAlone.has(startKind(got[i]))).length;
  const late = left.length - boots;
  const stopped = `${boots ? `; ${countOf(boots, 'more load skip')} not run again: one skipped the same way alone, so the load was not the cause` : ''}${late ? `; ${late} more not run again: ${ranOut} ran out of time alone too${asked ? ` (${asked} started alone for a moment: the page answers)` : ''}` : ''}`;
  return { results: got, note: `re-ran ${countOf(again.length, 'scenario')} alone${onGpu.length ? ' on the graphics card' : ''} after ${kinds} at ${where}: ${words}${hint}${reloadHint}${stopped}`, left, busy: whileBusy };
}

/** Why a scenario ran again alone: a watch or an until step that ran out, the scenario's cap, its page load or kit start (boot), or a reload under it. */
type RetryLoad = 'watch' | 'wait' | 'cap' | 'boot' | 'reload';
/** A scenario run again alone: why, whether on the graphics card, and the share of the CPU other programs used when it ran out of time there too. */
type RetriedAlone = { firstReason: string; load?: RetryLoad; gpu?: true; busy?: number };

/** What is said of a scenario that ran out of time and was left out of the runs alone (retryAlone `left`), where they do not say why. */
const notAlone = (name: string) => `it was not run again alone, so nothing tells a slow machine from a stuck game: fix the ones that failed alone and the next run takes this one alone too, or run it by itself on a quiet machine (pixelriver scenario run ${asArg(name)})`;

/** What the other programs used of the machine around a run alone, in words, when that makes it a busy one (pool.mts BUSY_SHARE); else null. */
const busyText = (x: { retriedAlone?: Pick<RetriedAlone, 'busy'> }): string | null => {
  const share = x.retriedAlone?.busy;
  return share !== undefined && share >= BUSY_SHARE ? `other programs used ${Math.round(share * 100)}% of its CPU` : null;
};

/** Whether a result's page still answered once its time ran out, or while it started. */
const answers = (x: { stuck?: boolean; reason?: string }) => !x.stuck && !STUCK_START.test(String(x.reason ?? ''));

/** What makes one left out of the runs alone not proven: its page answered, and those that ran alone were late on a busy machine only (retryAlone `busy`). */
const leftUnproven = (x: { stuck?: boolean; reason?: string }, busy: number | null): string | null => {
  const text = busy === null || !answers(x) ? null : busyText({ retriedAlone: { busy } });
  return text === null ? null : `it ran out of time beside other scenarios on a busy machine (${text}), as the ones run again alone did`;
};

/**
 * A skip filed as the game's that a busy machine gives: the page load ran past its time (kit-driver openKitPage "the
 * page did not load (page.goto: Timeout 30000ms exceeded.)"), the kit was not ready in time (waitForKit "the kit never
 * became ready within 30 s") or the page answered nothing meanwhile. Under --jobs 4 on software WebGL all came and went
 * with the load; alone they passed. Never one whose page threw: the game broke while it started. `started`: another
 * scenario of the run did start, so the page has a playtest kit, and one it had not loaded yet ("the playtest kit is
 * absent") is late too.
 */
export function loadStarvedSkip(x: { status: string; reason?: string; skipCategory?: string; pageErrors?: readonly string[] }, { started = false }: { started?: boolean } = {}): boolean {
  const reason = String(x.reason ?? '');
  // a module that failed to load (kit-driver moduleFailureText) is the game's code, whatever came after it
  if (/the game's code did not load/i.test(reason) || x.pageErrors?.length) return false;
  return x.status === 'skipped' && (x.skipCategory === 'game' || x.skipCategory === 'environment') && (/the page did not load \([^)]*Timeout \d+ ?ms exceeded/i.test(reason) || KIT_LATE.test(reason) || STUCK_START.test(reason) || (started && KIT_ABSENT.test(reason)));
}

/** Whether some scenario of a run started: its page loaded and its kit was ready. */
const anyStarted = (results: ReadonlyArray<{ status: string }>) => results.some((x) => x.status !== 'skipped');

/** waitForKit's skip for a kit that was there but not ready in time, and for a page that answered nothing (kit-driver.mts). */
const KIT_LATE = /the kit never became ready within/i;
const KIT_ABSENT = /the playtest kit is absent: no window\.__playtest within/i;
const STUCK_START = /stopped answering while it started/i;
/** Which start ran out of time: the page's load, or the kit after it. */
const startKind = (x: { reason?: string }) => (/the page did not load \(/i.test(String(x.reason ?? '')) ? 'goto' : 'kit');

/**
 * File each start that ran out of time (loadStarvedSkip) once the runs alone are done: the machine's while other
 * scenarios of the run did start and nothing says the game is stuck: it did not run alone yet, or it did, on a busy
 * machine. The game's when no scenario started, when its page answered nothing even alone, or when it was late alone on a
 * quiet machine: the hint says how the limit is set. Only starts of one kind stand for each other: once one of them ran
 * alone, its answer is every one's of its kind. `unproven` is the one that was itself late alone on a busy machine, and one
 * left out of the runs alone when those were (leftUnproven): any other that did not run again alone keeps the gate red,
 * and its hint says what to do.
 * @param alone whether the first run of each had the machine to itself
 */
function fileLateStarts(results: ScenarioResult[], { alone, left, leftBusy, readyMs, quietMs }: { alone: boolean; left: ReadonlySet<ScenarioResult>; leftBusy: number | null; readyMs: number; quietMs: number | null }) {
  const started = anyStarted(results);
  for (const x of results) {
    if (!loadStarvedSkip(x, { started })) continue;
    const judged = x.retriedAlone ? x : results.find((y) => y.retriedAlone && loadStarvedSkip(y, { started }) && startKind(y) === startKind(x));
    const stuck = Boolean(judged) && STUCK_START.test(String(judged?.reason ?? ''));
    const busy = judged ? busyText(judged) : null;
    const machine = started && !stuck && (judged ? busy !== null : !alone || left.has(x));
    const beside = left.has(x) ? leftUnproven(x, leftBusy) : null;
    if (machine && (busyText(x) || beside)) {
      x.skipCategory = 'environment';
      x.unproven = busyText(x) ? `the game did not start in time on a busy machine (${busy})` : `${beside}`;
      x.hint = `${x.unproven}: not a bug in the game and not proven either; run it again when the machine is quieter`;
    } else if (machine) x.hint = `the game did not start in time, and ${notAlone(x.name)}`;
    else {
      const quiet = quietMs !== null ? `; its last green runs started in ${sec(quietMs)}` : '';
      x.hint = stuck
        ? 'the page answered nothing while it started, alone too: look for an endless loop or one very long task at boot'
        : `it had ${sec(readyMs)} to start${quiet}: pixelriver perf hitch measures the start and names what makes it slow; for a game that is meant to take longer, set "perf": { "readyMs": <ms> } in pixelriver/project.json`;
    }
  }
}

/**
 * File a failed result by its category (failureCategory). `unproven`, not proven and nothing wrong, is only what ran out
 * of time alone too while other programs kept the machine busy, or was left out of the runs alone (`left`) when that is all
 * those show (`leftBusy`, leftUnproven). Any other left out keeps the gate red: its note says what to do.
 */
export function fileFailure(x: ScenarioResult, c: NonNullable<ReturnType<typeof failureCategory>>, { left, leftBusy = null }: { left: boolean; leftBusy?: number | null }): void {
  x.failCategory = c.category;
  const beside = c.time && left ? leftUnproven(x, leftBusy) : null;
  x.failNote = beside ? `${beside}: nothing it saw was wrong, so it is not proven; run it again when the machine is quieter` : c.time && left ? `it ran out of time beside other scenarios, and ${notAlone(x.name)}` : c.note;
  if (c.category !== 'environment' || !c.time) return;
  if (beside) x.unproven = beside;
  else if (busyText(x)) x.unproven = `it ran out of time on a busy machine (${busyText(x)})`;
}

/**
 * The scenarios a run did not prove because their time ran out, when that is all that is against it: at least one
 * scenario passed, every other result only ran out of time on a busy machine (`unproven`: fileFailure), and the GPU
 * check did not fail. null for a green run, and for one with anything wrong in it: a missed expectation, an uncaught
 * error, a stuck page, a skip of another kind, an invalid file.
 */
export function unprovenNames(r: { results: ReadonlyArray<{ name: string; status: string; unproven?: string }>; gpuCheck?: { status?: unknown } | null }): string[] | null {
  const open = r.results.filter((x) => x.status !== 'pass');
  if (!open.length || open.length === r.results.length || r.gpuCheck?.status === 'failed' || !open.every((x) => x.unproven)) return null;
  return [...new Set(open.map((x) => x.name))];
}

/** The most scenarios the gate runs at once by default (one browser context each). */
export const DEFAULT_MAX_JOBS = 4;
/** A gate run whose scenarios averaged more page-load time than this at --jobs 2 or more was starved by the load. */
export const STARVED_LOAD_MS = 8000;
/** A gate run whose screenshots averaged more than this at --jobs 2 or more was starved by the load. */
export const STARVED_CAPTURE_MS = 3000;
/** How many of the game's newest gate reports the default --jobs looks back at. */
const JOBS_LOOKBACK = 5;

/**
 * Why a gate report's run was starved by the load, or null when it was not (or ran one scenario at a time): it ran more
 * than one at once (ranWide), and a scenario run again alone passed (retriedAlone), it kept a load-starved skip beside
 * scenarios that passed, or its scenarios averaged over STARVED_LOAD_MS of page load or its screenshots over
 * STARVED_CAPTURE_MS. A rerun that failed or skipped again is no proof of the load.
 */
export function starvedRun(report: unknown): { jobs: number; why: string } | null {
  if (!report || typeof report !== 'object') return null;
  const r: { jobs?: unknown; results?: unknown; timings?: unknown } = report;
  const results = Array.isArray(r.results) ? r.results.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object') : [];
  const jobs = Number.isInteger(r.jobs) ? Number(r.jobs) : 1;
  if (!ranWide(jobs, results.length)) return null;
  // a rerun after a reload under the run says nothing of the load
  const afterReload = (r: unknown) => typeof r === 'object' && r !== null && 'load' in r && r.load === 'reload';
  // only a rerun that passed alone shows the load was the cause; one that failed or skipped again does not
  const retried = results.filter((x) => Boolean(x.retriedAlone) && !afterReload(x.retriedAlone) && x.status === 'pass').length;
  if (retried) return { jobs, why: `${countOf(retried, 'scenario')} passed when run again alone` };
  // a load skip kept without a rerun counts only in a run where others passed and no rerun alone skipped again (either
  // says the game's boot, not the load: retryAlone)
  const skippedAlone = results.some((x) => Boolean(x.retriedAlone) && x.status === 'skipped');
  const anyPassed = results.some((x) => x.status === 'pass');
  const skipped = skippedAlone || !anyPassed ? 0 : results.filter((x) => !x.retriedAlone && loadStarvedSkip({ status: String(x.status), reason: typeof x.reason === 'string' ? x.reason : undefined, skipCategory: typeof x.skipCategory === 'string' ? x.skipCategory : undefined })).length;
  if (skipped) return { jobs, why: `${countOf(skipped, 'scenario')} could not load in time` };
  const t: { loadMs?: unknown; readbackMs?: unknown; shots?: unknown } = r.timings && typeof r.timings === 'object' ? r.timings : {};
  const loadMs = Number(t.loadMs) / results.length;
  if (loadMs > STARVED_LOAD_MS) return { jobs, why: `its page loads averaged ${Math.round(loadMs / 100) / 10} s` };
  const shots = Number(t.shots);
  const shotMs = shots > 0 ? Number(t.readbackMs) / shots : 0;
  if (shotMs > STARVED_CAPTURE_MS) return { jobs, why: `its screenshots averaged ${Math.round(shotMs / 100) / 10} s` };
  return null;
}

/**
 * The gate's default --jobs for the game at `root`: DEFAULT_MAX_JOBS (one at a time on a machine with fewer than 4
 * logical CPUs, pagesAtOnce), lowered to half the --jobs of the newest load-starved run among the last JOBS_LOOKBACK
 * gate reports (starvedRun), so a machine that starved four pages at once runs two, and two runs one. `why` says what
 * lowered it (a note in the run), null when nothing did. `reports` replaces reading .pixelriver/scenarios (tests).
 */
export function defaultJobs(root: string, { cpus, reports }: { cpus?: number; reports?: Array<{ name: string; report: unknown }> } = {}): { jobs: number; why: string | null } {
  const base = Math.min(DEFAULT_MAX_JOBS, pagesAtOnce(cpus));
  if (base === 1) return { jobs: 1, why: null };
  const recent = reports ?? newestGateReports(root, JOBS_LOOKBACK);
  for (const { name, report } of recent) {
    const s = starvedRun(report);
    if (!s) continue;
    const jobs = Math.max(1, Math.min(base, Math.floor(s.jobs / 2)));
    if (jobs >= base) return { jobs: base, why: null };
    return { jobs, why: `--jobs ${jobs} by default: the gate run ${name} at --jobs ${s.jobs} was starved by the machine's load (${s.why}); pass --jobs to choose` };
  }
  return { jobs: base, why: null };
}

/** The newest `n` gate reports of the project at `root` (.pixelriver/scenarios/<stamp>/report.json), newest first. */
function newestGateReports(root: string, n: number): Array<{ name: string; report: unknown }> {
  const dir = path.join(root, '.pixelriver', 'scenarios');
  let names: string[];
  try {
    names = readdirSync(dir).filter((d) => /^\d{8}-\d{6}(-\d+)?$/.test(d)).sort().reverse().slice(0, n);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      return [{ name, report: JSON.parse(readFileSync(path.join(dir, name, 'report.json'), 'utf8')) as unknown }];
    } catch {
      return [];
    }
  });
}

/** Whether a pool of `count` tasks at `jobs` ran more than one at once (pool runs min(jobs, count) workers). */
export function ranWide(jobs: number, count: number) {
  return Math.min(jobs, count) > 1;
}

/** Folders at the game folder's top the walk leaves out: the build inputs (listed on their own), test reports and PixelRiver's own files. */
const GATE_SKIP_TOP = new Set(['src', 'public', 'pixelriver', 'test-results', 'playwright-report']);
/** Build output and reports at any depth outside src/ and public/ (packages/x/dist, src-tauri/target, android/app/build). */
const GATE_SKIP_ANY = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage']);
/** Files tools write during a build or a run (a config timestamp, build info, logs), and notes: never game input. */
const GATE_SKIP_FILE = /\.timestamp-[^/]*$|\.tsbuildinfo$|\.log$|\.md$/i;
/** The most files outside src/ and public/ the gate watches. */
export const GATE_MAX_FILES = 20_000;

/** `skip` (a folder, absolute) as a game-folder-relative path when it lies inside the game folder, else null. */
function insideGame(gameDir: string, skip: string | null) {
  if (!skip) return null;
  const rel = path.relative(gameDir, skip);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? fold(toPosix(rel)) : null;
}

/**
 * The files the gate watches, game-folder-relative and sorted: the build inputs (src/, public/, the root config) and
 * every other file of the game folder wherever its code lives (js/, lib/, a root style.css), except dot files and
 * folders, node_modules and build output (dist, build, out, target, coverage) at any depth, test reports at its top,
 * pixelriver/ (the wiki; the scenarios are hashed on their own), notes (.md), tool scratch files and `skip` (the
 * run's own output folder, when it lies in the game folder). The walk outside src/ and public/ stops at `max` files
 * (in path order) and says so with `capped`.
 */
export function gateInputs(gameDir: string, { skip = null, max = GATE_MAX_FILES }: { skip?: string | null; max?: number } = {}): { files: string[]; capped: boolean } {
  const out = insideGame(gameDir, skip);
  const skipped = (rel: string) => out !== null && (fold(rel) === out || fold(rel).startsWith(`${out}/`));
  const files = new Set(buildInputFiles(gameDir).map((rel) => toPosix(rel)).filter((rel) => !skipped(rel)));
  let extra = 0;
  let capped = false;
  const walk = (rel: string) => {
    let entries;
    try {
      entries = readdirSync(path.join(gameDir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (capped) return;
      if (e.name.startsWith('.') || GATE_SKIP_ANY.has(e.name) || (!rel && GATE_SKIP_TOP.has(e.name))) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (skipped(child)) continue;
      if (e.isDirectory()) walk(child);
      else if (e.isFile() && !GATE_SKIP_FILE.test(e.name) && !files.has(child)) {
        if (extra >= max) capped = true;
        else {
          files.add(child);
          extra += 1;
        }
      }
    }
  };
  walk('');
  return { files: [...files].sort(), capped };
}

/** The files the gate watches (gateInputs), without the cap flag. */
export function gateInputFiles(gameDir: string, opts: { skip?: string | null; max?: number } = {}) {
  return gateInputs(gameDir, opts).files;
}

/**
 * The hash --changed compares: the game folder's files (gateInputFiles; `skip` is the run's output folder), the
 * project settings a run reads and every scenario file, with text files' line ends normalized, so a line-end-only
 * rewrite by git is no change. The label in the hash changes whenever what the hash covers changes, so a green
 * remembered under other coverage is never reused.
 */
export function gateHash(gameDir: string, root: string, { skip = null }: { skip?: string | null } = {}) {
  const h = createHash('sha256').update('pixelriver-gate-v5\0');
  const add = (label: string, file: string) => {
    let buf;
    try {
      buf = eolNormalized(readFileSync(file), file);
    } catch {
      return;
    }
    h.update(label).update('\0').update(String(buf.length)).update('\0').update(buf);
  };
  for (const rel of gateInputFiles(gameDir, { skip })) add(rel, path.join(gameDir, rel));
  // the project settings a run reads: orientation ("sizes": "auto") and perf (the game's own load events)
  const project = projectOrNull(root);
  h.update('\0project\0').update(JSON.stringify({ orientation: project?.orientation ?? null, perf: project?.perf ?? null }));
  h.update('\0scenarios\0');
  const dir = path.join(root, SCENARIOS_DIR);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => x.toLowerCase().endsWith('.json')).sort()) add(f, path.join(dir, f));
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * The files green runs exercised (runs.json `touched`) or only loaded (`loaded`) whose content differs from their
 * recorded hash, sorted, and the scenario file of a record whose lists were recorded with another version of it (a
 * green on a served build keeps the lists of the last dev-server green, and its `fileHash`): steps added since may
 * reach a file those lists never name, even one outside the game folder that the gate hash leaves out.
 */
function touchedChanged(specs: Array<{ spec: { name: string }; file: string }>, runs: Runs, root: string) {
  const out = new Set<string>();
  for (const s of specs) {
    const rec = runs.scenarios[s.spec.name];
    if (!isFields(rec) || !Array.isArray(rec.touched)) continue;
    if (rec.fileHash !== fileHash(path.join(root, s.file))) out.add(toPosix(s.file));
    const touched: unknown[] = rec.touched;
    const hashes = isFields(rec.hashes) ? rec.hashes : null;
    for (const rel of touched) if (typeof rel === 'string' && fileHash(path.join(root, rel)) !== (hashes?.[rel] ?? null)) out.add(rel);
    const loaded = isFields(rec.loaded) ? rec.loaded : {};
    for (const [rel, h] of Object.entries(loaded)) if (fileHash(path.join(root, rel)) !== h) out.add(rel);
  }
  return [...out].sort();
}

/**
 * An affected-only selection that runs nothing (no recorded run exercised the change, and the smoke set is empty or
 * names no scenario): the fastest scenario on record (the first without timings) runs instead, with the reason. When
 * that is the only scenario, the run covers them all: `all` with `why`, a full run.
 */
export function withFallbackSmoke(a: ReturnType<typeof affectedScenarios>, specs: Array<{ spec: { name: string } }>, runs: Runs, project: object | null): ReturnType<typeof affectedScenarios> {
  const names = specs.map((s) => s.spec.name);
  // a record's last timing (NaN without one)
  const ms = (n: string) => {
    const r = runs.scenarios[n];
    const v = isFields(r) ? r.durationMs : undefined;
    return typeof v === 'number' ? v : NaN;
  };
  const timed = names.filter((n) => Number.isFinite(ms(n))).sort((x, y) => ms(x) - ms(y));
  const pick = timed[0] ?? names[0];
  if (!pick) return a;
  const listed = isFields(project) ? project.smokeScenarios : undefined;
  const smoke = Array.isArray(listed) ? (listed.length ? 'smokeScenarios names no scenario' : 'smokeScenarios is empty') : 'there is no smoke set';
  const cause = `no recorded run exercised what changed and ${smoke}`;
  if (names.length === 1) return { all: true, why: `${cause} (a run of nothing proves nothing)`, run: names, skip: [], reasons: { [pick]: cause }, changed: {} };
  return { ...a, run: [pick], skip: a.skip.filter((n) => n !== pick), reasons: { ...a.reasons, [pick]: `${cause}, so the fastest scenario runs (a run of nothing proves nothing)` } };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The game folder's files the gate watches (gateInputFiles) with each one's modified time and size now,
 * project-relative: cheap (no file is read), taken as a run starts so changedSince finds the files saved while it ran.
 * `skip` is the run's output folder: what the run writes is not a save of the game. null when the folder cannot be listed.
 */
export function inputStamps(gameDir: string, root: string, { skip = null }: { skip?: string | null } = {}): Record<string, string | null> | null {
  try {
    const prefix = toPosix(path.relative(root, gameDir));
    const out: Record<string, string | null> = {};
    for (const rel of gateInputFiles(gameDir, { skip })) {
      let stamp: string | null = null;
      try {
        const st = statSync(path.join(gameDir, rel));
        stamp = `${st.mtimeMs}:${st.size}`;
      } catch {
        // gone between the listing and now
      }
      out[prefix ? `${prefix}/${toPosix(rel)}` : toPosix(rel)] = stamp;
    }
    return out;
  } catch {
    return null;
  }
}

/** The watched files saved, added or removed since `stamps` (inputStamps), sorted; [] without stamps. */
export function changedSince(stamps: Record<string, string | null> | null, gameDir: string, root: string, { skip = null }: { skip?: string | null } = {}) {
  if (!stamps) return [];
  const now = inputStamps(gameDir, root, { skip }) ?? {};
  return [...new Set([...Object.keys(stamps), ...Object.keys(now)])].filter((rel) => (stamps[rel] ?? null) !== (now[rel] ?? null)).sort();
}

/**
 * Recent Keep changes notes, read only for failures. Require one known game input, still the written size and
 * unsaved since that note (sentAt has second precision). A note sent only to the agent gives no evidence the
 * run included it. The note never supplies a path to open. Bound the look-back even on a long-running project.
 */
export function editorMoves(root: string, stamps: ReturnType<typeof inputStamps>, now: Date): SceneMove[] {
  if (!stamps) return [];
  const moves: SceneMove[] = [];
  const seen = new Set<string>();
  for (const id of sessionIds(root).slice(0, 8)) {
    for (const n of noteNumbers(root, id).slice(-20).reverse()) {
      const note = readNote(root, id, n);
      if (!note || note.deleted || !isFields(note.context) || note.context.kind !== 'editor' || typeof note.sentAt !== 'string') continue;
      if (!Array.isArray(note.changes) || !Array.isArray(note.files) || note.files.length !== 1) continue;
      const file: unknown = note.files[0];
      if (!isFields(file) || typeof file.path !== 'string' || !Object.hasOwn(stamps, file.path)) continue;
      const stamp = stamps[file.path];
      if (!stamp || seen.has(file.path)) continue;
      seen.add(file.path);
      const at = Date.parse(note.sentAt);
      const [mtime, bytes] = stamp.split(':').map(Number);
      if (!(at < now.getTime() && mtime < at + 1000 && bytes === file.bytes)) continue;
      for (const c of note.changes as unknown[]) {
        if (!isFields(c) || c.kind !== 'entity' || c.op !== 'change' || typeof c.id !== 'string' || !c.id || !isFields(c.at) || !isFields(c.fields)) continue;
        const { x, y } = c.at;
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        const fields = [];
        for (const axis of ['x', 'y']) {
          const pair = c.fields[axis];
          if (Array.isArray(pair) && pair.length === 2 && Number.isFinite(pair[0]) && pair[0] !== pair[1] && pair[1] === c.at[axis]) fields.push(`${axis} ${pair[0]} -> ${pair[1]}`);
        }
        if (fields.length) moves.push({ at, id: c.id, file: file.path, x, y, diff: fields.join(', ') });
      }
    }
  }
  return moves;
}

/** The note for build inputs saved during a run: the run tested the code from before them. */
function changedDuringRunNote(files: string[]) {
  const list = `${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;
  return `${list} changed during the run (another agent's save?): the scenarios ran the code from before ${files.length === 1 ? 'it' : 'them'}, so ${files.length === 1 ? 'it is' : 'they are'} not recorded as tested: --changed runs the scenarios that use ${files.length === 1 ? 'it' : 'them'} again, and --commit --all-tracked refuses to commit ${files.length === 1 ? 'it' : 'them'}`;
}

/** The game's build inputs (src/, public/, root config) and their hashes, project-relative; null when unreadable. */
function safeInputs(gameDir: string, root: string) {
  try {
    const prefix = toPosix(path.relative(root, gameDir));
    return hashFiles(root, buildInputFiles(gameDir).map((rel) => (prefix ? `${prefix}/${toPosix(rel)}` : toPosix(rel))));
  } catch {
    return null;
  }
}

/**
 * What a run report records about where the game ran: the URL and kind, a degraded build, and the build key of a
 * served build (`target.build.key`: prod-<hash> or preview-<hash>), so `pixelriver audio coverage` groups the run by the
 * build it played and counts a build older than the current source as unproven. A dev server has no key.
 * @param target resolveKitTarget's answer
 */
export function targetRecord(target: { url: string; kind: string; degradedBuild?: boolean; build?: { key?: string } }) {
  const key = typeof target?.build?.key === 'string' && target.build.key ? target.build.key : null;
  return { url: target.url, kind: target.kind, ...(target.degradedBuild ? { degradedBuild: true } : {}), ...(key ? { build: { key } } : {}) };
}

/** pixelriver/project.json of a project root, or null (no project, or not JSON): sizes then default to orientation any. */
export function projectOrNull(root: string) {
  try {
    return readProject(root);
  } catch {
    return null;
  }
}

/** A file's modified time and size as inputStamps writes them, or null when it cannot be read. */
function stampOf(file: string): string | null {
  try {
    const st = statSync(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

/** Of `rels` (project-relative), the watched files saved since `stamps` (inputStamps) were taken; [] without stamps. */
export function savedSince(stamps: Record<string, string | null> | null, root: string, rels: string[]): string[] {
  if (!stamps) return [];
  return [...new Set(rels)].filter((rel) => Object.hasOwn(stamps, rel) && stampOf(path.join(root, rel)) !== stamps[rel]).sort();
}

/** A result whose page asked for a file outside a staged snapshot and was refused (HTTP 403 on /@fs/ or /node_modules/). */
function refusedOutside(x: { failedRequests?: unknown }): boolean {
  if (!Array.isArray(x.failedRequests)) return false;
  return x.failedRequests.some((f) => {
    if (typeof f !== 'object' || f === null || !('status' in f) || f.status !== 403 || !('url' in f) || typeof f.url !== 'string') return false;
    try {
      return /^\/(?:.*\/)?(?:@fs|node_modules)\//.test(decodeURIComponent(new URL(f.url).pathname));
    } catch {
      return false;
    }
  });
}

/** A parsed scenario's name (parseScenario requires one). */
function specName(spec: object): string {
  if (!('name' in spec) || typeof spec.name !== 'string') throw new Error('a parsed scenario without a name');
  return spec.name;
}

/** A parsed scenario takes a screenshot: the only kind the GPU check can reach. */
function takesScreenshot(spec: object): boolean {
  return 'steps' in spec && Array.isArray(spec.steps) && spec.steps.some((st: unknown) => typeof st === 'object' && st !== null && 'kind' in st && st.kind === 'screenshot');
}

/** A viewport parseSizes gives (viewports.mts). */
type Viewport = ReturnType<typeof parseSizes>[number];
/** A viewport's id, '' for the default one of a scenario that names no sizes. */
const idOf = (vp: { id: string } | null | undefined) => vp?.id ?? '';
/** A scenario's GPU replay: the scenario and the size it takes (runScenarioSuite turnOf). */
type Replay = { s: { file: string; spec: LoadedSpec }; vp: Viewport | null };
/** A GPU replay as it ended: the time cap kept it from starting, its run drew no WebGL, or its result. */
type ReplayDone = Replay & { capped?: boolean; noWebgl?: boolean; res?: ScenarioResult };
/** A software take of a result alone: `plain`, a picture of it looks blank by itself or its last check failed there; `stands`, it needs none now. */
type SoftTake = Replay & { plain: boolean; stands: boolean };
/** A frame or failure the GPU retakes take again, with the reference run to pace to (a replay's in a reverse check); `stuck`: its page answered nothing. */
type Suspect = { name: string; ref: ScenarioResult | null; inputs: boolean; stuck?: true };
/** What the GPU check's extra browser came back with (withGpuBrowser, onMainGpu), and the retakes' comparison. */
type GpuBrowserRun = Awaited<ReturnType<typeof withGpuBrowser>>;
type GpuRun = GpuBrowserRun & Partial<Awaited<ReturnType<typeof retakeSuspects>>>;

/**
 * One scenario run's result as the suite reads and extends it: kit-driver runScenario's answer, or a skip. A GPU replay's
 * keeps no scenario file (the suite's own results, SuiteResult, always have one).
 */
type ScenarioResult = {
  name: string; status: string; run?: number; size?: string; proves?: string; durationMs?: number;
  reason?: string; skipCategory?: string; failCategory?: string; failNote?: string; hint?: string; error?: string;
  steps?: Array<{ kind: string; ok: boolean; i: number; step?: string; error?: string; file?: string; looks?: number; lookMs?: number; at?: number; ms?: number }>;
  screenshots?: string[]; touched?: string[] | null; loaded?: string[] | null; shapes?: Record<string, ScenarioShape> | null; warnings?: string[]; pageErrors?: string[]; failedRequests?: unknown;
  expectations?: Array<{ expectation: string; ok: boolean; observed?: unknown }>; failedStep?: { kind: string; i: number };
  watchRanOut?: Array<{ i: number; step: string; text: string }>; reloaded?: string; glPrograms?: { errors?: string[]; warnings?: string[] };
  consoleWarnings?: object[]; consoleErrors?: string[]; hotReloadsHeld?: HeldReloads | null;
  eventLog?: Awaited<ReturnType<typeof runScenario>>['eventLog'] | string;
  capture?: { timing?: Record<string, number | null>; contextType?: unknown; draws?: unknown; warnings?: string[] } | null;
  retriedAlone?: RetriedAlone;
  /** Its run alone was on the graphics card in a run on SwiftShader: its frames and timings are the card's. */
  onGpu?: boolean;
  /** It only ran out of time, and not by the game's fault: why. Not proven, and no wrong result. */
  unproven?: string;
  /** Its time ran out and its page then answered nothing (kit-driver runScenario). */
  stuck?: boolean;
};
/** A scenario run's result in the suite's results, with its scenario file. */
type SuiteResult = ScenarioResult & { file: string };

/** One run's result as the runs record reads it. */
type RunResult = Parameters<typeof recordRuns>[1][number] & { failedRequests?: unknown };

/**
 * Each scenario's runs record as soon as every run of it (each size, each repeat) has a result, so a run killed at a
 * host's timeout keeps the timings and greens it proved: the next --changed skips those, and the next estimate knows
 * them (recordRuns `interim`; the run's own record at its end replaces these). `names[i]` is task i's scenario. A file
 * the scenario exercised that was saved since the run began is recorded as changed during the run, as at the end. In
 * a staged snapshot (`recordsRoot` is the project) each record also goes to the project's runs record, unless the
 * snapshot's server refused the page a file outside it (that run falls back to the working tree: staged-gate.mts).
 * `gpuPending`: the scenarios the run's GPU check has not compared yet (its replays, or every one that takes a screenshot
 * with the check off): their records say 'pending' until the record at the end gives the outcome, so a run killed before
 * the check leaves them owed one (gpuOwed), never the last check's 'ok' for older code. `specSizes` as recordRuns takes it
 * (a quick check runs each scenario at its first size only), and `coverage` (false: a served build, whose greens keep
 * the exercised files on record).
 * @returns `wrap`: the tasks, each reporting its result when it ends (a rerun alone reports again and replaces it)
 */
export function progressRecorder({ root, names, stamps, now, renderer, design, gpuPending = [], recordsRoot = null, specSizes = null, coverage = true, record = recordRuns, copy = copyRunRecords }: {
    root: string; names: string[]; stamps: Record<string, string | null> | null; now: Date; renderer: string | null;
    design: () => Record<string, string | null>; gpuPending?: string[]; recordsRoot?: string | null; specSizes?: Record<string, number> | null; coverage?: boolean;
    record?: typeof recordRuns; copy?: typeof copyRunRecords;
  }): <T extends RunResult>(tasks: Array<() => Promise<T>>) => Array<() => Promise<T>> {
  const want = new Map<string, number>();
  for (const n of names) want.set(n, (want.get(n) ?? 0) + 1);
  const owedGpu = new Set(gpuPending);
  const got = new Map<string, Map<number, RunResult>>();
  const elsewhere = recordsRoot && path.resolve(recordsRoot) !== path.resolve(root) ? recordsRoot : null;
  const done = (i: number, res: RunResult) => {
    const name = names[i];
    const mine = got.get(name) ?? new Map<number, RunResult>();
    mine.set(i, res);
    got.set(name, mine);
    if (mine.size < (want.get(name) ?? Infinity)) return;
    const list = [...mine.values()];
    // the files it ran a function of and the modules it only loaded: one saved during the run is not what it tested
    const exercised = list.flatMap((x) => [...(Array.isArray(x.touched) ? x.touched : []), ...(Array.isArray(x.loaded) ? x.loaded : [])]);
    const r = record(root, list, { design: design(), now, renderer, changed: savedSince(stamps, root, exercised), gpu: owedGpu.has(name) ? { [name]: 'pending' } : null, interim: true, specSizes, coverage });
    if ('error' in r) return;
    if (elsewhere && !list.some(refusedOutside)) copy(root, elsewhere, [name]);
  };
  return (tasks) => tasks.map((t, i) => async () => {
    const res = await t();
    try {
      done(i, res);
    } catch {
      // a progress record is best effort: the run's own record at its end still comes
    }
    return res;
  });
}

/**
 * The pool's tasks, each started only while no quick check has asked the run to stop (`asked`: gate-run.mts
 * preemptRequested, asked before each start until it says yes): from then on no task starts (each gives null at once,
 * so the pool drains), and the ones already running finish. `withheld` counts the tasks that never started.
 */
export function preemptible<T>(tasks: Array<() => Promise<T>>, asked: () => boolean): { tasks: Array<() => Promise<T | null>>; withheld: () => number } {
  let stopped = false;
  let withheld = 0;
  return {
    tasks: tasks.map((t) => async () => {
      if (!stopped && asked()) stopped = true;
      if (!stopped) return t();
      withheld += 1;
      return null;
    }),
    withheld: () => withheld,
  };
}

/** runScenarioSuite's answer when nothing changed since the last green run (`changed`): that run's counts, nothing run. */
type UnchangedRun = {
  ok: boolean; unchanged: boolean; since: string; lastReport: string | undefined; passed: number; failed: number; skipped: number; skippedBy: Record<string, number>;
  repeat: number; target: null; playwright: null; notes: string[]; results: SuiteResult[]; outDir: null; owed: Owed | null;
};
/** runScenarioSuite's report of a run it ran (its report.json). */
type SuiteRun = {
  ok: boolean; passed: number; failed: number; skipped: number; skippedBy: Record<string, number>; failedBy: Record<string, number>; repeat: number; jobs: number;
  affected?: { ran: ReturnType<typeof affectedScenarios>['run']; notRun: ReturnType<typeof affectedScenarios>['skip']; reasons: ReturnType<typeof affectedScenarios>['reasons'] };
  quick?: QuickInfo; preempted?: Preempted; subset?: { ran: ReturnType<typeof selectScenarioNames>; of: number }; estimate?: ReturnType<typeof estimateRun>;
  target: ReturnType<typeof targetRecord> | null; playwright: UsedPlaywright | null; timings: ReturnType<typeof runTimings>; gpuCheck?: GpuCheckReport;
  changedDuringRun?: ReturnType<typeof changedSince>; notes: string[]; results: SuiteResult[]; outDir: string; owed: Owed | null;
  /** The scenarios that only ran out of time, when nothing else is against the run (unprovenNames): not green, not wrong. */
  unproven?: string[];
  /** The starter's example scenarios the run left out: the running game refused a name they use (example-scenarios.mts). */
  examples?: Array<{ name: string; file: string; why: string }>;
};

/**
 * What runScenarioSuite refuses before it serves the game, in its order, from the files as they are now: a Babylon Lite
 * game (no kit binding yet: exit 1), no scenario files (exit 1), a bad `sizes` (exit 2), a selection that names no
 * scenario, an invalid file or a file outside pixelriver/scenarios (selectScenarioNames: exit 2), and a scenario that
 * stages its cast on a kit copy older than stage() (exit 1, kit-stage) when the selection is fixed: names, or neither
 * `changed` nor `quick` (those pick their scenarios as the run starts, and the suite asks it of theirs then). Throws
 * the first; returns what it read. runScenarioSuite calls it first, so the two never differ; a command that waits for
 * the game's browser before the suite (feel check --run, the scenario gate) calls it before that wait too, so these
 * come at once, never after the wait or hidden behind browser-busy.
 */
export function scenarioSuiteRefusal(opts: { cwd: string; names?: string[]; dir?: string; sizes?: string; changed?: boolean; quick?: object | null }) {
  const { cwd, names = [] } = opts;
  const root = findProjectRoot(cwd);
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  // Babylon Lite: no kit binding yet, so the gate does not apply. Say so first, never "write scenarios" or
  // "pixelriver kit add".
  if (isBabylonLiteGame(root, gameDir)) throw new CliError(BABYLON_LITE_NA, 1, { kit: KIT_NA_BABYLON });
  const { specs, invalid } = loadScenarios(root);
  if (!specs.length && !invalid.length) {
    throw new CliError(
      `No scenarios in ${toPosix(SCENARIOS_DIR)}/: write one per Asked-for item (format: pixelriver-build references/playtest-kit.md). An empty gate proves nothing.`,
      1,
    );
  }
  const project = projectOrNull(root);
  let override: ReturnType<typeof parseSizes> | null = null;
  if (opts.sizes) {
    try {
      override = parseSizes(opts.sizes, { project });
    } catch (err) {
      if (err instanceof SizeError) throw new CliError(`--sizes: ${err.message}`, 2);
      throw err;
    }
  }
  const picked = names.length ? selectScenarioNames(specs, names, { root, cwd, invalid }) : [];
  if (picked.length || (!opts.changed && !opts.quick)) {
    const fixed = picked.length ? specs.filter((s) => picked.includes(s.spec.name)) : specs;
    const kitRefusal = stageKitRefusal(gameDir, fixed.filter((s) => stagesCast(s.spec)).map((s) => `scenario ${s.spec.name}`));
    if (kitRefusal) throw kitRefusal;
  }
  return { root, specs, invalid, project, override, picked };
}

/**
 *   `jobs` runs up to N scenarios at once (one browser context each, one server); `sizes` overrides each scenario's
 *   own "sizes"; `changed` skips the run when the game and the scenarios are unchanged since the last green full run,
 *   and otherwise (before Finishing) runs only the scenarios whose exercised files changed plus the smoke set
 *   (scenario-runs.mts); `refusedRetryMs` is the wait before the one retry of a page load whose connection was refused
 *   (tests shorten it); `onEstimate` hears the expected duration before the run starts (from the last timings), and
 *   `onRunDir` the run's folder (its report.json comes there) and that estimate in seconds, as soon as both are known;
 *   `gpuCheck` true runs the GPU check whatever PIXELRIVER_PLAYTEST_GPU says (and under tests), a mode name ('gpu-run') runs
 *   that mode, false leaves it out (a run that is not the gate, as feel check --run: it never counts as the full gate
 *   either), `launchGpu` replaces its GPU launch (tests: a spoofed GPU) and `gpuGraceMs` its time cap after the pool
 *   (tests). A frame that goes blank on the GPU, or a scenario that fails only there, makes `ok` false.
 *   `quick` (`scenario run --quick`, before Finishing: the command runs it as `changed` there) runs what the pending
 *   `change` (change-kind.mts) can reach, by the function data of each scenario's last green run, and the smoke set,
 *   within `budgetMs` of scenario time (quick-select.mts), each scenario at the first of its sizes; report.quick says
 *   what it picked and why. A run of nothing falls back as `changed` does (withFallbackSmoke).
 *   `preempted` (gate-run.mts preemptRequested for the run's own record) is asked before each scenario starts: once a
 *   quick check asked this run to stop, no scenario, GPU replay or rerun starts, the ones running finish, and the run
 *   ends there, not green, with report.preempted (how many of its scenarios ran every size, of how many, and the others);
 *   what finished keeps its progress record, and what it did not reach stays owed.
 *   `machineBusy` measures the CPU other programs use around a run alone (pool.mts cpuInUse; tests pass their own).
 * A scenario that ran out of time runs again alone with more time, on the graphics card when the run is on SwiftShader and
 * the machine has one (retryAlone); one that still only ran out of time, on a busy machine, is `unproven`: the run is not
 * green, and report.unproven names them when nothing else is against it. A starter's example scenario that the running
 * game refuses by name is left out, with a note (report.examples).
 * At its end every run rewrites the owed record (owed.mts, under `recordsRoot` when given): what the full gate still owes
 * once this run is recorded; report.owed is that record.
 */
export async function runScenarioSuite(opts: {
    cwd: string; names?: string[]; repeat?: number; url?: string; cmd?: string; port?: number; preview?: boolean;
    reuseBuild?: boolean; jobs?: number; sizes?: string; changed?: boolean; gpuCheck?: boolean | 'auto' | 'off' | 'gpu-run' | 'test';
    out?: string; env?: Record<string, string | undefined>; now?: Date; scenarioTimeoutMs?: number; refusedRetryMs?: number;
    resolvePlaywright?: (dir: string, o: { game: boolean }) => ReturnType<typeof resolvePlaywright>;
    dir?: string; devArgs?: string[]; launchGpu?: NonNullable<Parameters<typeof withGpuBrowser>[3]>['launch']; gpuGraceMs?: number;
    onEstimate?: (text: string) => void; onRunDir?: (outDir: string, estimateSec: number | null) => void; recordsRoot?: string | null;
    quick?: { change: ChangeClass; budgetMs: number }; preempted?: () => boolean; jobsWhy?: string | null; frozenBuild?: boolean;
    machineBusy?: () => Promise<number | null>;
  }): Promise<Marked<UnchangedRun | SuiteRun>> {
  const { cwd, repeat = 1, env = process.env, now = new Date(), jobs = 1 } = opts;
  // what it refuses with no browser, first: a command that waits for the game's browser asked the same before its wait
  // (scenarioSuiteRefusal), and the files may have changed during it
  const { root, specs: written, invalid, project, override, picked } = scenarioSuiteRefusal(opts);
  // the game's own load events (perf.loadEvents): the relink gate treats them as loads
  const loadEvents = projectLoadEvents(project);
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  // the motion checks the scenarios' {"motion": …} steps trace (pixelriver/motion.json; null when there is none)
  const motionLoad = readMotionDefs(root);
  const full = !picked.length && repeat === 1 && !override && !opts.url && !opts.cmd;
  // --out inside the game folder: the run's own screenshots and report are no game input
  const outSkip = opts.out ? path.resolve(cwd, opts.out) : null;
  const outRel = insideGame(gameDir, outSkip);
  let hash: string | null = null;
  if (full) {
    try {
      hash = gateHash(gameDir, root, { skip: outSkip });
    } catch {
      hash = null;
    }
  }
  const runs = readRuns(root);
  const preNotes: string[] = [];
  // the starter's examples the running game refused by name before: --changed, --quick and what is owed leave such a one
  // out while its file stays as it is (example-scenarios.mts); the full run asks the running game again
  const gone = written.flatMap((s) => {
    const why = isExample(s.spec) ? goneExample(root, s, runs) : null;
    return why === null ? [] : [{ name: s.spec.name, file: s.file, why }];
  });
  const specs = written.filter((s) => !gone.some((x) => x.name === s.spec.name));
  let selected = picked.length ? written.filter((s) => picked.includes(s.spec.name)) : written;
  const selectedInvalid = picked.length ? [] : invalid;
  let affected: ReturnType<typeof affectedScenarios> | null = null;
  const gpuMode = resolveGpuCheckMode(opts.gpuCheck, env);
  const gpuLook: GpuLook = gpuMode === 'gpu-run' ? 'own' : gpuChecking(gpuMode);
  if (opts.changed && full && hash && !invalid.length) {
    const read = readJson(path.join(root, LAST_GREEN));
    const last = isFields(read) ? read : null;
    // no shortcut while the check runs and the runs record owes a scenario a GPU look (gpuOwed: a blank, replays the
    // time cap cut, a check that did not run, a green made with the check off or before it); read from the record, so a
    // run that checks them clears it (last-green.json's gpuUnchecked only says what the full run left)
    const owed = gpuLook ? specs.filter((s) => gpuOwed(s, runs, { gpu: gpuLook })).map((s) => s.spec.name) : [];
    // the green run's hash left out its own output folder (last-green.json `out`): compare like with like
    const lastOut = typeof last?.out === 'string' && last.out ? last.out : null;
    let current: string | null = hash;
    if (last && lastOut !== outRel) {
      try {
        current = gateHash(gameDir, root, { skip: lastOut ? path.resolve(gameDir, lastOut) : null });
      } catch {
        current = null;
      }
    }
    // and no file a green run exercised changed, wherever it lives (runs.json `touched`: any folder, even one the hash skips)
    // (last-green.json is this file's own: its time and count are there whenever it says ok)
    if (last && last.hash === current && last.ok === true && askedPreview(last) === askedPreview(opts) && !owed.length && !touchedChanged(specs, runs, root).length && typeof last.at === 'string' && typeof last.passed === 'number') {
      const owedNow = rewriteOwed({ root, recordsRoot: opts.recordsRoot ?? root, gameDir, specs: written, project, jobs, gpu: gpuLook, renderer: gpuWanted(env) ? 'gpu' : 'software', now });
      return { ok: true, unchanged: true, since: last.at, lastReport: typeof last.report === 'string' ? last.report : undefined, passed: last.passed, failed: 0, skipped: 0, skippedBy: {}, repeat: 1, target: null, playwright: null, notes: [`unchanged since the green run at ${last.at}: the game folder's files, the files the scenarios exercised and the scenario files are the same, so the gate is still green (no run)`], results: [], outDir: null, owed: owedNow };
    }
    // something changed: before Finishing, only what it affects (plus the smoke set); at Finishing, everything
    if (project && BLOCKING_STAGES.includes(project.stage)) preNotes.push(`stage ${project.stage}: --changed runs every scenario once anything changed (the affected-only run is for building; Finishing needs the full gate)`);
    else {
      const inputs = safeInputs(gameDir, root);
      let a = inputs ? affectedScenarios({ root, specs, runs, inputs, project, prefix: toPosix(path.relative(root, gameDir)), gpu: gpuLook }) : null;
      // a change no recorded run exercised, with no smoke set to run: a run of nothing proves nothing, so the fastest
      // scenario runs and the note says why (a full run when it is the only scenario)
      if (a && !a.all && !a.run.length) a = withFallbackSmoke(a, specs, runs, project);
      if (a && !a.all) {
        affected = a;
        const chosen = a.run;
        selected = specs.filter((s) => chosen.includes(s.spec.name));
      } else if (a?.why) preNotes.push(`--changed runs every scenario: ${a.why}`);
      const missingSmoke = Array.isArray(project?.smokeScenarios) ? project.smokeScenarios.map(String).filter((n) => !specs.some((s) => s.spec.name === n)) : [];
      if (missingSmoke.length) preNotes.push(`pixelriver/project.json smokeScenarios names ${missingSmoke.join(', ')}, which no scenario is called: fix the list there`);
    }
  }
  // --quick: what the pending change can reach and the smoke set, within the budget (quick-select.mts)
  let quick: Omit<QuickInfo, 'size'> | null = null;
  if (opts.quick && !picked.length && repeat === 1 && !override) {
    const inputs = safeInputs(gameDir, root);
    if (!inputs) preNotes.push("--quick runs every scenario: the game folder's files could not be hashed to compare with their last green runs");
    else {
      const { change, budgetMs } = opts.quick;
      const q = quickSelect({ root, specs, runs, inputs, project, budgetMs, jobs, change, prefix: toPosix(path.relative(root, gameDir)), gpu: gpuLook });
      let run = q.run;
      // nothing reached and no smoke set: a run of nothing proves nothing, so the fastest scenario runs (as --changed)
      if (!run.length) {
        const fb = withFallbackSmoke({ all: false, run: [], skip: specs.map((s) => s.spec.name), reasons: {}, changed: {} }, specs, runs, project);
        run = fb.run.map((name) => ({ name, why: fb.reasons[name] ?? fb.why ?? '' }));
      }
      // in the selection's order: the first runs first
      selected = run.flatMap((c) => specs.filter((s) => s.spec.name === c.name));
      quick = { change, budgetMs, run, of: specs.length, fileLevel: q.fileLevel, notRun: q.owed, estimateMs: q.estimateMs };
    }
  }
  // the examples it did not ask the running game about again
  const examples = affected || quick ? gone : [];
  // a run of a subset is not a full run: it never stands for the whole gate (last-green.json); nor is a run that left
  // the GPU check out (gpuCheck: false)
  const fullRun = full && !affected && !quick && opts.gpuCheck !== false;
  // a scenario that stages its cast on a kit copy older than stage() would fail at that step: say so before any browser
  // (scenarioSuiteRefusal asked it of a fixed selection; here of the one --changed or --quick picked too)
  const kitRefusal = stageKitRefusal(gameDir, selected.filter((s) => stagesCast(s.spec)).map((s) => `scenario ${s.spec.name}`));
  if (kitRefusal) throw kitRefusal;
  const outDir = makeRunDir({ out: opts.out, cwd, now, kind: 'scenarios' });
  // the build inputs as the run starts: one saved during it was not what the run tested (inputStamps)
  const stamps = inputStamps(gameDir, root, { skip: outSkip });
  // the design pages as the run starts: what each progress record says its scenario ran against (progressRecorder)
  const designAtStart = (() => {
    try {
      return hashFiles(root, designPages(root, wikiRootFor(root, project)));
    } catch {
      return {};
    }
  })();
  if (full && gateInputs(gameDir, { skip: outSkip }).capped) preNotes.push(`the game folder holds more than ${GATE_MAX_FILES} files outside src/ and public/: the gate watches the first ${GATE_MAX_FILES} of them (in path order), so a change to one of the others is not seen by --changed; keep bulk files that are no game input in a dot folder`);
  const results: SuiteResult[] = [];
  // "sizes": "auto" (or --sizes auto) is read from pixelriver/project.json orientation; a quick run takes the first
  const specSizesOf = (spec: LoadedSpec) => override ?? (spec.sizes ? parseSizes(spec.sizes, { project }) : null);
  const sizesOf = (spec: LoadedSpec) => {
    const list = specSizesOf(spec);
    return quick && list ? list.slice(0, 1) : list;
  };
  // a quick run proves each scenario at one size: its record keeps the last green baseline until all its sizes ran
  const specSizes = quick ? Object.fromEntries(selected.map((s) => [s.spec.name, (specSizesOf(s.spec) ?? [null]).length])) : null;
  // Skips before a page opens: the machine's fault (no Playwright or Chromium, a port in use, a dev
  // server process that fails to start) unless the error says it is the game's (its preview build
  // fails, nothing to serve).
  const skipAll = (reason: string, category: string = 'environment') => {
    for (let r = 1; r <= repeat; r++) {
      for (const s of selected) {
        for (const vp of sizesOf(s.spec) ?? [null]) {
          results.push({ name: s.spec.name, ...(vp ? { size: vp.id } : {}), file: s.file, ...(s.spec.proves ? { proves: s.spec.proves } : {}), run: r, status: 'skipped', skipCategory: category, reason, steps: [], screenshots: [], durationMs: 0 });
        }
      }
    }
  };
  let target: Awaited<ReturnType<typeof resolveKitTarget>> | null = null;
  let foundNotes = 0;
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
  const used = new Map<string, Viewport>();
  for (const s of selected) for (const vp of sizesOf(s.spec) ?? []) used.set(vp.id, vp);
  const notes = [...orientationNotes(project, [...used.values()]), ...preNotes, ...(examples.length ? [exampleNote(examples)] : [])];
  if (gpuMode === 'off') {
    const owed = selected.map((s) => s.spec.name).filter((n) => gpuStatusOf(runs, n) === 'failed');
    if (owed.length) notes.push(`the GPU check is off (PIXELRIVER_PLAYTEST_GPU=0), and ${owed.join(', ')} went blank or failed on the GPU at the last check: players with a GPU still see that until a check passes`);
  }
  if (affected) {
    const { reasons } = affected;
    notes.push(`affected-only run (--changed): ${affected.run.length} of ${specs.length} scenarios (${affected.run.map((n) => `${n}: ${reasons[n]}`).join('; ')}); not run, unchanged since their last green run: ${affected.skip.join(', ')}. The full gate (pixelriver scenario run --all) is still required at Finishing`);
  }
  const clock: { targetMs: number; browserMs: number; runMs: number; gpuWaitMs?: number } = { targetMs: 0, browserMs: 0, runMs: 0 };
  // the expected duration, before anything starts
  const scheduled: Array<{ name: string; sizes: number }> = [];
  for (let r = 1; r <= repeat; r++) for (const s of selected) for (let k = 0, n = (sizesOf(s.spec) ?? [null]).length; k < n; k++) scheduled.push({ name: s.spec.name, sizes: n });
  // the GPU check (gpu-check.mts): an extra browser (the GPU; SwiftShader under PIXELRIVER_PLAYTEST_GPU=1, whose run is on the
  // GPU) replays every scenario that takes a screenshot once (run 1, one size: turnOf), up to GPU_PAGES at once beside the
  // pool, the ones whose last GPU check is oldest first; replays not started GPU_GRACE_MS after the pool finished are
  // not started, and go first next time. A run that is on the GPU itself has no such replays beside it: its frames are
  // looked at by themselves (ownFrames), and only a scenario with one that looks blank is replayed in software, after the
  // pool; one whose last comparison failed or is owed is replayed beside it, and in a full run at Finishing so is each
  // scenario no software pass has compared yet (softwarePass)
  const side = checkSide(gpuMode);
  let gpuCheck: GpuCheckReport | null = gpuCheckSkipped(gpuMode);
  // the scenarios nothing changed for since their last green run (what --changed leaves out), by the record as this run
  // found it: what was compared of those, or looked at, still stands
  const unchanged = () => {
    const inputs = safeInputs(gameDir, root);
    const now = inputs ? affectedScenarios({ root, specs, runs, inputs, project, prefix: toPosix(path.relative(root, gameDir)) }).reasons : null;
    return new Set(now ? specs.map((s) => s.spec.name).filter((n) => (now[n] ?? 'smoke set') === 'smoke set') : []);
  };
  let atStart: Set<string> | null = null;
  let atEnd: Set<string> | null = null;
  const sameFiles = () => (atEnd ??= unchanged());
  /** The first size this run takes of a scenario, by its name; and a size's id where it is another one. */
  const firstOf = (name: string) => {
    const s = selected.find((x) => x.spec.name === name);
    return s ? idOf((sizesOf(s.spec) ?? [null])[0]) : '';
  };
  const sizeAt = (s: { spec: LoadedSpec }, vp: Viewport | null) => (idOf(vp) === firstOf(s.spec.name) ? null : idOf(vp));
  /** Why a size of a scenario needs no software frame now: it was compared, or somebody looked at these pictures of it, on the same files. */
  const standing = (name: string, size: string, labels: string[]): string | null => {
    if (!sameFiles().has(name)) return null;
    const gpu = gpuOf(runs.scenarios[name]);
    if (comparedSizes(gpu, firstOf(name)).includes(size)) return 'compared before, on the same files';
    const meant = picturesOf(gpu).filter((p) => p.size === size && p.meant);
    return meant.length && labels.every((l) => meant.some((p) => p.label === l)) ? `somebody looked at its picture before, on the same files: "${clipWhy(meant[0].meant)}"` : null;
  };
  // the size of a scenario its replay takes: the first; once that was compared on the same files, the next one that was
  // not; and where its last check failed, the size it failed at
  const turnOf = (s: { spec: LoadedSpec }) => {
    const sizes = sizesOf(s.spec) ?? [null];
    const gpu = sizes.length > 1 ? gpuOf(runs.scenarios[s.spec.name]) : null;
    if (gpu?.status === 'failed') return sizes.find((vp) => idOf(vp) === gpu.size) ?? sizes[0];
    const done = comparedSizes(gpu, idOf(sizes[0]));
    if (!done.length || !(atStart ??= unchanged()).has(s.spec.name)) return sizes[0];
    return sizes.find((vp) => !done.includes(idOf(vp))) ?? sizes[0];
  };
  const shotReplays: Replay[] = gpuChecking(gpuMode) ? orderReplays(selected.filter((s) => takesScreenshot(s.spec)).map((s) => ({ s, vp: turnOf(s) })), runs) : [];
  let replays: Replay[] = side.reverse ? softwarePass(shotReplays, runs, { project, full: fullRun }) : shotReplays;
  // the renderer the pool runs on (SwiftShader unless PIXELRIVER_PLAYTEST_GPU=1): timings are kept and read per renderer
  const poolRenderer = gpuWanted(env) ? 'gpu' : 'software';
  // how long the game may take to start: its own measured start, or the project's setting (a caller's own scenario cap,
  // as tests give, holds the start to it too)
  const readyMs = Math.min(readyLimit(runs, project, poolRenderer), opts.scenarioTimeoutMs ?? Infinity);
  const estimate = estimateRun(scheduled, runs, jobs, { extraMs: replays.length ? gpuWaitEstimate(runs, replays.length) : 0, renderer: poolRenderer });
  if (estimate && opts.onEstimate) opts.onEstimate(estimate.text);
  opts.onRunDir?.(outDir, estimate ? Math.round(estimate.ms / 1000) : null);
  let gpuJob: ReturnType<typeof withGpuBrowser> | null = null;
  let gpuSettled = false;
  let gpuRun: GpuRun | null = null;
  // more than one scenario ran at once (ranWide), or the GPU check's replays ran beside them: failures are then not
  // judged alone; `left`: the results that ran out of time and were not run again alone
  let shared = false;
  let left: ReadonlySet<ScenarioResult> = new Set();
  let leftBusy: number | null = null;
  // the scenarios whose software take alone ended with no picture of its own
  const tried = new Set<string>();
  // the run's own frames looked at by themselves (a run on the GPU), and the scenarios whose frames all show something
  let own: OwnFrames | null = null;
  let ownFine: string[] = [];
  // a quick check asked this run to stop (`opts.preempted`) and some scenario never started: report.preempted
  let preempted: Preempted | null = null;
  let gpuStopAt = Infinity;
  let gpuWaitedMs = 0;
  let mainRenderer: Awaited<ReturnType<typeof probeRenderer>> | null = null;
  // the Playwright the run used (report.playwright)
  let usedPlaywright: UsedPlaywright | null = null;
  // a game that draws no WebGL (2D canvas, DOM) looks the same on both (webglTracker)
  const webgl = webglTracker(replays.length);
  const noteWebgl = webgl.note;
  const noWebgl = webgl.skip;
  try {
    // a staged gate runs in a snapshot of the tree (cwd and root are the snapshot's, whose node_modules is empty): its
    // Playwright is the real project's (recordsRoot), never one next to the CLI or a global one of another version
    const pw = resolvePw(opts.recordsRoot ?? root, opts.resolvePlaywright);
    usedPlaywright = pw ? { from: pw.from, version: pw.version ?? null, scope: pw.scope ?? null } : null;
    if (!pw) skipAll(`could not run: ${PLAYWRIGHT_INSTALL_HINT}`);
    else {
      let t0 = Date.now();
      try {
        target = await resolveKitTarget({ cwd, dir: opts.dir, url: opts.url, cmd: opts.cmd, port: opts.port, preview: opts.preview, reuseBuild: opts.reuseBuild, env, projectRoot: opts.recordsRoot ?? null, devArgs: opts.devArgs ?? [] });
        clock.targetMs = Date.now() - t0;
        notes.push(...target.notes);
        foundNotes = target.notes.length;
      } catch (err) {
        if (err instanceof CliError && err.code === 2) throw err;
        skipAll(`could not run: ${messageOf(err)}`, isFields(err) && typeof err.category === 'string' ? err.category : 'environment');
      }
      if (target) {
        t0 = Date.now();
        try {
          browser = await launchBrowser(pw, opts.recordsRoot ?? root);
        } catch (err) {
          skipAll(`could not run: ${messageOf(err)}`);
        }
        clock.browserMs = Date.now() - t0;
        // a reverse GPU check (PIXELRIVER_PLAYTEST_GPU=1) needs this browser on hardware
        if (browser && side.reverse && shotReplays.length) mainRenderer = await probeRenderer(browser).catch(() => null);
      }
      if (target && browser) {
        // which files each run exercised: on a dev server, where each source module has its own URL (scenario-runs.mts)
        // the target as the tasks below see it (set before them, never again)
        const served = target;
        // the browser as the tasks below see it (launched above, never set again)
        const opened = browser;
        const coverage = readsCoverage(target);
        const staticBuild = servesFiles(target);
        /** One run of a scenario, and one more when the dev server stopped under it and this run put its own in its place. */
        const play: typeof runScenario = async (...args) => {
          const from = Date.now();
          const res = await runScenario(...args);
          return res.status !== 'pass' && (await replaceServer(served.url, from).catch(() => false)) ? runScenario(...args) : res;
        };
        const where = { origin: new URL(target.url).origin, gameDir, root, base: coverage ? viteBase(gameDir) : null };
        // the run's source scans by path and content: each size, repeat and GPU replay reads the same files
        const scans = new Map<string, SourceShape | null>();
        /** A run's raw coverage as the runs record keeps it: the files it ran a function of, the modules it only loaded, their shapes. */
        const exercised = (cov: unknown) => {
          const touched = touchedFiles(cov, where);
          const loaded = touched ? loadedFiles(cov, where) : null;
          const shapes = touched ? touchedShapes(cov, where, root, scans) : null;
          return { ...(touched ? { touched } : {}), ...(loaded ? { loaded } : {}), ...(shapes ? { shapes } : {}) };
        };
        const tasks: Array<() => Promise<SuiteResult>> = [];
        // the same runs again alone, with more time (retryAlone), on the graphics card's browser while there is one
        const loneTasks: Array<() => Promise<SuiteResult>> = [];
        const askTasks: Array<() => Promise<SuiteResult>> = [];
        let gpuBrowser: Parameters<typeof runScenario>[0] | null = null;
        for (let r = 1; r <= repeat; r++) {
          for (const s of selected) {
            const vps = sizesOf(s.spec);
            for (const vp of vps ?? [null]) {
              const taskOf = (times: number) => async () => {
                const lone = times !== 1;
                const onGpu = lone && gpuBrowser !== null;
                const res = await play((lone ? gpuBrowser : null) ?? opened, served.url, s.spec, {
                  outDir,
                  root,
                  scenarioTimeoutMs: (opts.scenarioTimeoutMs ?? SCENARIO_TIMEOUT_MS) * times,
                  readyMs: readyMs * (lone ? LONE_TIMES : 1),
                  patience: lone ? LONE_PATIENCE : null,
                  refusedRetryMs: opts.refusedRetryMs,
                  // the name as a file-name prefix that holds on every system (fileSafeName)
                  shotPrefix: `${fileSafeName(s.spec.name)}${repeat > 1 ? `-r${r}` : ''}-`,
                  shotSuffix: vp ? `-${vp.id}` : '',
                  viewport: vp ?? DEFAULT_VIEWPORT,
                  size: vp?.id,
                  coverage,
                  staticBuild,
                  loadEvents,
                  motion: motionLoad,
                });
                noteWebgl(s.spec.name, res);
                // the spec's own warnings, and the GL probe's: lit programs linked for the first time after the game was playable
                // and a watch that ran out in a run that still passed (a failed one's reason starts with it)
                const warnings = [...scenarioWarnings(s.spec), ...(res.glPrograms?.warnings ?? []), ...(res.status === 'fail' ? [] : (res.watchRanOut ?? []).map((w: { text: string }) => w.text))];
                // the raw coverage becomes the list of files the run exercised, and their shapes (what the quick check selects by)
                const { coverage: cov, ...rest } = res;
                return { ...rest, file: s.file, run: r, ...(onGpu ? { onGpu } : {}), ...(warnings.length ? { warnings } : {}), ...(coverage ? exercised(cov) : {}) };
              };
              tasks.push(taskOf(1));
              loneTasks.push(taskOf(LONE_TIMES));
              askTasks.push(taskOf(ASK_TIMES));
            }
          }
        }
        // each scenario's record as it finishes
        const taskNames: string[] = [];
        for (let r = 1; r <= repeat; r++) for (const s of selected) for (let k = 0, n = (sizesOf(s.spec) ?? [null]).length; k < n; k++) taskNames.push(specName(s.spec));
        // the scenarios whose GPU check this run owes until it compares them (what the record at the end says when the
        // check does not reach them): a progress green of new code must not keep an older code's 'ok', or a run killed
        // before its replays would leave --changed owing them nothing
        const gpuPending = gpuChecking(gpuMode) ? shotReplays.map((r: { s: { spec: object } }) => specName(r.s.spec)) : gpuMode === 'off' ? selected.filter((s) => takesScreenshot(s.spec)).map((s) => specName(s.spec)) : [];
        const track = progressRecorder({ root, names: taskNames, stamps, now, renderer: mainRenderer ? (mainRenderer.software === false ? 'gpu' : 'software') : poolRenderer, design: () => designAtStart, gpuPending, recordsRoot: opts.recordsRoot ?? null, specSizes, coverage });
        const tracked = track(tasks);
        // a quick check's request to stop (gate-run.mts), asked before each scenario starts: once seen none starts
        const gated = preemptible(tracked, () => opts.preempted?.() === true);
        const cut = () => gated.withheld() > 0;
        if (jobs > 1) notes.push(`ran up to ${Math.min(jobs, tasks.length)} scenarios at once (--jobs ${jobs})`);
        if (opts.jobsWhy) notes.push(opts.jobsWhy);
        const gpuDir = path.join(outDir, side.dir);
        const pages = Math.max(1, Math.min(jobs, GPU_PAGES));
        // one replay; `retake` ({ ref, inputs }: retakeSuspects' suspect) is the GPU retake of a frame that looked blank
        // or a scenario that failed only on the GPU: each shot looked at over wall time against the reference run's
        // (lookJudge, kit-driver retakeLooks) up to that run's own time there and, for a GPU-only failure (`inputs`), each
        // input or check step paced to it; its cap grows by that (retakeTimeoutMs)
        // (`patient`: a take alone, with the time of a run again alone: in software, or on the card of a page that
        // answered nothing beside the others)
        const replayOne = async (b: Parameters<Parameters<typeof withGpuBrowser>[2]>[0], { s, vp }: Replay, retake: Suspect | null = null, { patient = null }: { patient?: 'software' | 'card' | null } = {}): Promise<ScenarioResult> => {
          const own = patient === 'software' ? checkSide('gpu-run') : side;
          const again = retake !== null || patient === 'card';
          const res = await play(b, served.url, s.spec, {
            outDir: path.join(outDir, again ? 'gpu' : own.dir),
            root,
            scenarioTimeoutMs: retake ? retakeTimeoutMs(s.spec, retake.ref, { inputs: retake.inputs, base: opts.scenarioTimeoutMs }) : patient ? (opts.scenarioTimeoutMs ?? SCENARIO_TIMEOUT_MS) * LONE_TIMES : opts.scenarioTimeoutMs,
            readyMs: readyMs * (patient ? LONE_TIMES : 1),
            patience: patient ? LONE_PATIENCE : null,
            refusedRetryMs: opts.refusedRetryMs,
            shotPrefix: `${fileSafeName(s.spec.name)}-`,
            shotSuffix: `${vp ? `-${vp.id}` : ''}${again ? '-gpu-retake' : own.suffix}`,
            viewport: vp ?? DEFAULT_VIEWPORT,
            size: vp?.id,
            // the GPU path's own modules (a quality tier picked from the renderer) join the files --changed watches
            coverage: coverage && !side.reverse && !retake && !patient,
            shotSettleMs: retake ? RETAKE_SETTLE_MS : 0,
            inputSettleMs: retake?.inputs ? RETAKE_SETTLE_MS : 0,
            paceTo: retake ? paceOf(retake.ref) : null,
            looks: retake ? lookJudge(retake.ref?.screenshots) : null,
            staticBuild,
            loadEvents,
            // rig close-ups come from the main run only (a replay's would cost up to 4 x 10 s beside the gate)
            rigCloseups: false,
            motion: motionLoad,
          });
          const { coverage: cov, ...rest } = res;
          return { ...rest, ...(cov ? exercised(cov) : {}) };
        };
        const runReplays = (list: Replay[]) => {
          const replay = async (b: Parameters<Parameters<typeof withGpuBrowser>[2]>[0]) => {
            mkdirSync(gpuDir, { recursive: true });
            const jobsOf = list.map((r) => async (): Promise<ReplayDone> => {
              if (Date.now() > gpuStopAt || cut()) return { ...r, capped: true };
              if (noWebgl(r.s.spec.name)) return { ...r, noWebgl: true };
              return { ...r, res: await replayOne(b, r) };
            });
            return pool(jobsOf, pages);
          };
          return withGpuBrowser(pw.chromium, { ...launchOptions('webgl', { gpu: !side.reverse }), timeout: GPU_LAUNCH_TIMEOUT_MS }, replay, { launch: opts.launchGpu, reverse: side.reverse, dir: opts.recordsRoot ?? root });
        };
        // software takes one after another, alone, for as long as the check's time cap lasts: the first always starts, and so
        // does another picture that looks blank of a scenario that began. What stands from before goes last; first what looks
        // blank by itself or failed its last check, the one that waited longest since a take that gave nothing first
        const inTurn = async (list: SoftTake[], each: (r: SoftTake) => Promise<void>) => {
          const from = Date.now();
          const begun = new Set<string>();
          const rank = (r: SoftTake) => (r.stands ? 2 : r.plain ? 0 : 1);
          const last = (r: SoftTake) => String(gpuOf(runs.scenarios[r.s.spec.name])?.tried ?? '');
          for (const r of list.filter((x) => !quick || (x.plain && !x.stands)).sort((a, b) => rank(a) - rank(b) || (last(a) < last(b) ? -1 : last(a) > last(b) ? 1 : 0))) {
            if (opts.preempted?.()) break;
            const name = r.s.spec.name;
            if (begun.size && !(r.plain && begun.has(name)) && Date.now() - from > (opts.gpuGraceMs ?? GPU_GRACE_MS)) continue;
            begun.add(name);
            await each(r);
          }
        };
        /** A result to take in software, by its own pictures. */
        const softTake = ({ s, vp }: Replay, x: ScenarioResult | undefined): SoftTake => {
          const pictures = openFrames(framesOf(x, s.spec, sizeAt(s, vp)));
          const gpu = gpuOf(runs.scenarios[s.spec.name]);
          return { s, vp, plain: pictures.some((p) => p.flat) || (gpu?.status === 'failed' && (gpu.size ?? firstOf(s.spec.name)) === idOf(vp)), stands: standing(s.spec.name, idOf(vp), pictures.map((p) => p.label)) !== null };
        };
        if (gpuChecking(gpuMode) && !shotReplays.length) gpuCheck = { status: 'not-run', why: 'no scenario that ran takes a screenshot' };
        else if (replays.length) {
          gpuJob = runReplays(replays);
          gpuJob.then(() => (gpuSettled = true));
        }
        shared = ranWide(jobs, tasks.length) || gpuJob !== null;
        t0 = Date.now();
        // the tasks never started (pre-empted) give null: the others keep their order
        const firstPass = (await pool(gated.tasks, jobs)).filter((x): x is SuiteResult => x !== null);
        clock.runMs = Date.now() - t0;
        // the GPU replays ran beside the pool: before a rerun alone they finish (none starts after the grace), so the
        // rerun has the machine to itself and a stall in it is the game's; a pre-empted run starts none
        if (gpuJob) gpuStopAt = cut() ? 0 : Date.now() + (opts.gpuGraceMs ?? GPU_GRACE_MS);
        let gpuDone = null;
        if (gpuJob && !gpuSettled && !cut() && firstPass.some((x) => failureCategory(x)?.category === 'environment' || loadStarvedSkip(x, { started: anyStarted(firstPass) }))) {
          const waitFrom = Date.now();
          gpuDone = await gpuJob;
          gpuWaitedMs += Date.now() - waitFrom;
        }
        if (cut()) {
          // pre-empted: no rerun alone either (a scenario started anew); what did not finish is owed to the next run
          results.push(...firstPass);
          const ran = new Map<string, number>();
          for (const x of firstPass) ran.set(x.name, (ran.get(x.name) ?? 0) + 1);
          const want = new Map<string, number>();
          for (const n of taskNames) want.set(n, (want.get(n) ?? 0) + 1);
          const notRun = selected.map((s) => specName(s.spec)).filter((n) => (ran.get(n) ?? 0) < (want.get(n) ?? 0));
          // a quick check is stopped only by this session's newer quick check: superseded, as its lines say
          preempted = { ran: selected.length - notRun.length, of: selected.length, notRun, ...(opts.quick ? { superseded: true as const } : {}) };
          notes.push(preemptedNote(preempted, new Set(notRun.filter((n) => (ran.get(n) ?? 0) > 0))));
        } else {
          t0 = Date.now();
          const again = track(loneTasks);
          // what ran out of time in software runs again on the graphics card, when the machine has one (a card this run's
          // user switched off, or one an earlier check did not find, is not asked for)
          const late = firstPass.some((x) => loadStarvedSkip(x, { started: anyStarted(firstPass) }) || failureCategory(x)?.time);
          // what the other programs use, before a browser of this run's own starts
          const busy = opts.machineBusy ?? cpuInUse;
          const before = late ? await busy() : null;
          const rerun = (gpu: boolean) => retryAlone(firstPass, tracked, jobs, { beside: gpuJob !== null, lone: again, ask: askTasks, gpu, busy, before });
          const card = late && poolRenderer === 'software' && gpuChecking(gpuMode) && runs.gpu?.hardware !== false
            ? await withGpuBrowser(pw.chromium, { ...launchOptions('webgl', { gpu: true }), timeout: GPU_LAUNCH_TIMEOUT_MS }, (b: NonNullable<typeof gpuBrowser>) => {
                gpuBrowser = b;
                return rerun(true).finally(() => (gpuBrowser = null));
              }, { launch: opts.launchGpu, dir: opts.recordsRoot ?? root })
            : null;
          const got: Awaited<ReturnType<typeof rerun>> = card?.value ?? (await rerun(false));
          if (got.note) notes.push(got.note);
          results.push(...got.results);
          left = new Set(got.left.map((i) => got.results[i]));
          leftBusy = got.busy;
          clock.runMs += Date.now() - t0;
        }
        // what passed only on the graphics card, since software was too slow for it beside the others: its software frames,
        // each size taken alone with more time (inTurn). A quick check takes one only where a frame looks blank by itself or
        // the last comparison failed
        const soft = new Map<ScenarioResult, ScenarioResult>();
        const onCard = side.reverse || cut() ? [] : shotReplays.flatMap(({ s }) => (sizesOf(s.spec) ?? [null]).flatMap((vp) => {
          const x = resultOf(results, s.spec.name, vp);
          return x?.onGpu && x.status === 'pass' && drewWebgl(x) !== false ? [{ s, vp, res: x }] : [];
        }));
        if (onCard.length) {
          if (gpuJob && !gpuDone) gpuDone = await gpuJob;
          const from = Date.now();
          mkdirSync(path.join(outDir, checkSide('gpu-run').dir), { recursive: true });
          await inTurn(onCard.map((r) => softTake(r, r.res)), async (r) => {
            const x = resultOf(results, r.s.spec.name, r.vp);
            if (!x) return;
            const take = await replayOne(opened, r, null, { patient: 'software' });
            soft.set(x, take);
            if ((take.screenshots?.length ?? 0) < (x.screenshots?.length ?? 0)) tried.add(x.name);
            // what it saw wrong there stands, as it would have beside the others with time enough: no pass on the card hides it
            const at = results.indexOf(x);
            if (take.status === 'fail' && (take.expectations?.some((e) => !e.ok) || take.pageErrors?.length)) results[at] = { ...take, file: x.file, run: 1, retriedAlone: { firstReason: x.retriedAlone?.firstReason ?? '' } };
          });
          gpuWaitedMs += Date.now() - from;
        }
        // the software side of the comparison: a result of the card's gives way to its software take, when that took frames
        const refs = results.map((x): SuiteResult => {
          const take = soft.get(x);
          return take?.screenshots?.length ? { ...take, file: x.file, run: 1 } : x;
        });
        // a run on the GPU: its frames by themselves, and a software replay of each scenario with one that looks blank
        let extra: ReturnType<typeof withGpuBrowser> | null = null;
        if (side.reverse && shotReplays.length && !cut() && mainRenderer?.software === false) {
          const looks = shotReplays.flatMap(({ s }) => (sizesOf(s.spec) ?? [null]).map((vp) => ({ r: { s, vp }, seen: ownFrames(framesOf(resultOf(results, s.spec.name, vp), s.spec, sizeAt(s, vp))) })));
          own = { frames: looks.reduce((n, l) => n + l.seen.frames, 0), scenarios: new Set(looks.filter((l) => l.seen.frames).map((l) => l.r.s.spec.name)).size, flat: looks.flatMap((l) => l.seen.flat) };
          const flat = new Set(own.flat.map((x) => x.group));
          ownFine = [...new Set(looks.filter((l) => l.seen.frames).map((l) => l.r.s.spec.name))].filter((n) => !flat.has(n));
          const suspects = looks.filter((l) => l.seen.flat.length && !replays.some((x) => x.s === l.r.s && idOf(x.vp) === idOf(l.r.vp))).map((l) => l.r);
          if (suspects.length) {
            replays = [...replays, ...suspects];
            if (gpuJob && !gpuDone) gpuDone = await gpuJob;
            gpuStopAt = Date.now() + (opts.gpuGraceMs ?? GPU_GRACE_MS);
            extra = runReplays(suspects);
          }
        }
        if (gpuJob || extra) {
          const waitFrom = Date.now();
          const run = joinRuns(gpuJob ? gpuDone ?? (await gpuJob) : null, extra ? await extra : null);
          // a run on the GPU: what software did not finish beside the others is taken again alone, with more time
          const late = side.reverse && !run.why && !cut() && mainRenderer?.software === false ? replaysOf(run).filter((r) => r.res && outOfTime(r.res)) : [];
          if (late.length) {
            await withGpuBrowser(pw.chromium, { ...launchOptions('webgl', { gpu: false }), timeout: GPU_LAUNCH_TIMEOUT_MS }, (b: Parameters<Parameters<typeof withGpuBrowser>[2]>[0]) =>
              inTurn(late.map((r) => softTake(r, resultOf(results, r.s.spec.name, r.vp))), async (r) => {
                const of = late.find((x) => x.s === r.s && x.vp === r.vp);
                if (!of) return;
                of.res = await replayOne(b, r, null, { patient: 'software' });
                if (outOfTime(of.res)) tried.add(r.s.spec.name);
              }), { reverse: true, dir: opts.recordsRoot ?? root });
          }
          const ran: GpuRun = side.reverse ? onMainGpu(run, mainRenderer) : run;
          gpuRun = ran;
          if (!ran.why) {
            const compareWith = (list: ReplayDone[]) => retakeSuspects({ value: list }, {
              results: refs,
              reverse: side.reverse,
              graceMs: opts.gpuGraceMs ?? GPU_GRACE_MS,
              // a pre-empted run takes nothing again: its suspects are owed a look next run
              retake: (suspects, budgetMs) => cut() ? Promise.resolve({ why: 'pre-empted by a quick check' }) : withGpuBrowser(
                pw.chromium,
                { ...launchOptions('webgl', { gpu: true }), timeout: GPU_LAUNCH_TIMEOUT_MS },
                async (b: Parameters<Parameters<typeof withGpuBrowser>[2]>[0]) => {
                  mkdirSync(path.join(outDir, 'gpu'), { recursive: true });
                  // the retakes' own time cap, from when they start: one not started by then is owed next run
                  let until = Date.now() + budgetMs;
                  const takeAgain = async (sus: Suspect, first = false): Promise<ReplayDone | null> => {
                    const r = list.find((x) => x.s.spec.name === sus.name);
                    if (!r) return null;
                    if (!first && Date.now() > until) return { ...r, capped: true };
                    return { ...r, res: sus.stuck ? await replayOne(b, r, null, { patient: 'card' }) : await replayOne(b, r, sus) };
                  };
                  // a page that answered nothing first, one at a time, with the time of a run again alone (the first always
                  // starts); then the others, with a cap of their own
                  const done: Array<ReplayDone | null> = [];
                  for (const sus of suspects.filter((x) => x.stuck)) done.push(await takeAgain(sus, !done.length));
                  until = Date.now() + budgetMs;
                  return [...done, ...(await pool(suspects.filter((x) => !x.stuck).map((sus) => () => takeAgain(sus)), pages))];
                },
                { launch: opts.launchGpu, dir: opts.recordsRoot ?? root },
              ),
            });
            // the replays, and every size that passed on the card alone: the first sizes together, then each other size
            const done = replaysOf(ran);
            const all: ReplayDone[] = [...done, ...onCard.filter((r) => !done.some((x) => x.s === r.s && idOf(x.vp) === idOf(r.vp)))];
            let checked = await compareWith(all.filter((r) => sizeAt(r.s, r.vp) === null));
            for (const id of new Set(all.flatMap((r) => sizeAt(r.s, r.vp) ?? []))) checked = withSize(checked, await compareWith(all.filter((r) => sizeAt(r.s, r.vp) === id)), id);
            gpuRun = { ...ran, ...checked };
          }
          gpuWaitedMs += Date.now() - waitFrom;
          clock.gpuWaitMs = gpuWaitedMs;
        } else if (own) gpuCheck = ownCheck(own, mainRenderer, 0);
        else if (side.reverse && shotReplays.length) {
          // the run asked for the graphics card and did not get one, or a quick check stopped it before its frames were looked at
          replays = shotReplays;
          gpuRun = onMainGpu({ value: [], ms: 0, ...(cut() ? { why: 'pre-empted by a quick check' } : {}) }, mainRenderer);
        }
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    // a run that threw before it waited for the GPU replays: start no more, and let the one running finish
    if (gpuJob && !gpuRun) {
      gpuStopAt = 0;
      await gpuJob;
    }
    if (target) await target.stop().catch(() => {});
    // what it said since it was found: the dev server stopped under the run
    if (target) notes.push(...target.notes.slice(foundNotes));
  }
  // what the check owes each scenario, for the runs record: what it found when it ran (gpuOutcomes); every replay owed a
  // look when it did not run for a reason that may pass (a launch that timed out) or ran with the check off; nothing on
  // a machine with no hardware GPU; and a scenario with no screenshot no check can reach ('none': a stale record goes)
  let gpuOutcome: Record<string, 'ok' | 'looked' | 'pending' | 'failed' | 'no-webgl' | 'none'> | null = null;
  let gpuMarks: Record<string, GpuMarks> | null = null;
  // an example the running game refused by name leaves the run (never one asked for)
  const refused = picked.length ? [] : refusedExamples(results, selected, { root, runs });
  if (refused.length) {
    for (let i = results.length - 1; i >= 0; i--) if (refused.some((x) => x.name === results[i].name)) results.splice(i, 1);
    selected = selected.filter((s) => !refused.some((x) => x.name === s.spec.name));
    replays = replays.filter((r) => !refused.some((x) => x.name === r.s.spec.name));
    notes.push(`${exampleNote(refused)}${selected.length ? '' : ". No scenario of the game's own is left: write one per Asked-for item"}`);
  }
  const shotScenarios = selected.filter((s) => s.spec.steps.some((st) => st.kind === 'screenshot')).map((s) => s.spec.name);
  const noShots: Record<string, 'none'> = Object.fromEntries(selected.map((s) => s.spec.name).filter((n) => !shotScenarios.includes(n)).map((n) => [n, 'none']));
  if (gpuRun) {
    const { rp, compared, retaken = [], cleared = [] } = gpuRun;
    keepCompared(compared, (n) => standing(groupOf(n), n.size ?? firstOf(groupOf(n)), (n.pictures ?? []).map((p) => p.label)));
    const mainWarnings = mergeWarnings(results.map((x) => x.consoleWarnings));
    const noGl = new Set([...replaysOf(gpuRun).filter((x) => x.noWebgl).map((x) => x.s.spec.name), ...(rp?.noWebgl ?? [])]).size;
    gpuCheck = framesCheck(gpuRun, {
      ...(rp ? { compared, notCompared: rp.notCompared, capped: rp.capped, failures: rp.failures } : {}),
      gpuWarnings: side.reverse ? mainWarnings : rp?.checkWarnings ?? [],
      refWarnings: side.reverse ? rp?.checkWarnings ?? [] : mainWarnings,
      waitedMs: gpuWaitedMs,
      retaken,
      cleared,
      reverse: side.reverse,
      own,
      noWebgl: noGl ? `${noGl} not compared: their runs (or, before those finished, the others) drew no WebGL (a 2D canvas or DOM screen looks the same on both)` : null,
    });
    const looked = Object.fromEntries(ownFine.map((n) => [n, 'looked' as const]));
    if (rp) {
      const outcomes = gpuOutcomes(compared, rp);
      const of = (name: string) => selected.find((s) => s.spec.name === name)?.spec;
      gpuMarks = gpuMarksOf(outcomes, compared, {
        runs, same: sameFiles(), failures: rp.failures, tried, now, rel: (f) => toPosix(path.relative(opts.recordsRoot ?? root, f)),
        ran: (name) => (of(name) ? (sizesOf(of(name)!) ?? [null]).map(idOf) : []),
        named: (name) => (of(name)?.sizes ? parseSizes(of(name)!.sizes!, { project }).map((vp) => vp.id) : ['']),
      });
      gpuOutcome = { ...noShots, ...looked, ...outcomes };
      // a run on the GPU that compared another size only: its first was looked at by itself
      if (side.reverse) for (const [n, m] of Object.entries(gpuMarks)) if (gpuOutcome[n] === 'ok' && !m.compared?.includes(firstOf(n))) gpuOutcome[n] = 'looked';
      // the other sizes of a scenario software had the time for: a replay takes one a run
      const later = side.reverse ? [] : shotReplays.flatMap(({ s, vp: turn }) => {
        const { name } = s.spec;
        if (!['ok', 'pending'].includes(outcomes[name] ?? 'ok')) return [];
        const done = gpuMarks?.[name]?.compared ?? comparedSizes(gpuOf(runs.scenarios[name]), firstOf(name));
        return (sizesOf(s.spec) ?? [null]).filter((vp) => {
          const x = resultOf(results, name, vp);
          return x?.status === 'pass' && !x.onGpu && drewWebgl(x) !== false && !done.includes(idOf(vp)) && idOf(vp) !== idOf(turn);
        }).map((vp) => `${name} [${idOf(vp)}]`);
      });
      if (later.length) notes.push(`not compared on the graphics card yet: ${someOf(later, 5)} (each run takes one size of a scenario, the next one while its files stay the same)`);
    } else if (!gpuRun.noHardware) gpuOutcome = { ...noShots, ...looked, ...Object.fromEntries(replays.map((r) => [r.s.spec.name, 'pending' as const])) };
    else gpuOutcome = noShots;
    for (const x of refused) delete gpuOutcome[x.name];
    // the GPU replays' exercised files join the SwiftShader result's: modules only the hardware path runs
    if (!side.reverse) for (const x of replaysOf(gpuRun)) mergeTouched(results, x);
  } else if (own) gpuOutcome = { ...noShots, ...Object.fromEntries(ownFine.map((n) => [n, 'looked' as const])) };
  else if (gpuChecking(gpuMode) && target && browser) gpuOutcome = noShots;
  else if (gpuMode === 'off') gpuOutcome = { ...noShots, ...Object.fromEntries(shotScenarios.map((n) => [n, 'pending' as const])) };
  // a failed record no comparison clears is said: the scenario no longer takes a screenshot, or its run now
  // draws no WebGL; and a failed record of a scenario that is gone stays failed, said every run, unless one that ran
  // took it over (its file or its steps under a new name)
  notes.push(...gpuRecordNotes(runs, gpuOutcome, written, { root, ran: selected }));
  // a blank from an earlier check that this run could not look at: still owed (runs.json keeps it failed), and said
  if (gpuChecking(gpuMode) && gpuCheck?.status === 'not-run') {
    const owed = selected.map((s) => s.spec.name).filter((n) => gpuStatusOf(runs, n) === 'failed');
    if (owed.length) notes.push(`the GPU check did not run (${gpuCheck.why}), and ${owed.join(', ')} went blank or failed on the GPU at the last check: players with a GPU still see that until a check passes, so --changed runs ${owed.length === 1 ? 'it' : 'them'} again`);
  }
  // a frame that looks blank by itself with no software replay to tell: said all the same
  if (own?.flat.length && gpuCheck?.status === 'not-run') notes.push(`${flatText(own)}, and no software replay could tell whether it is meant: look at ${own.flat.length === 1 ? 'it' : 'them'}`);
  const heldNote = hotReloadNote(results.map((x) => x.hotReloadsHeld), 'scenario');
  if (heldNote) notes.push(heldNote);
  // saved during the run (another agent, a held hot reload, a preview build made before it): not tested by it
  const changedDuringRun = changedSince(stamps, gameDir, root, { skip: outSkip });
  if (changedDuringRun.length) notes.push(changedDuringRunNote(changedDuringRun));
  for (const bad of selectedInvalid) results.push({ name: bad.file, file: bad.file, run: 1, status: 'skipped', skipCategory: 'spec', reason: `could not run: invalid spec: ${bad.error}`, steps: [], screenshots: [], durationMs: 0 });
  fileLateStarts(results, { alone: !shared, left, leftBusy, readyMs, quietMs: quietStart(runs, poolRenderer) });
  const count = (st: string) => results.filter((x) => x.status === st).length;
  const skippedBy: Record<string, number> = {};
  for (const x of results) if (x.status === 'skipped') skippedBy[String(x.skipCategory)] = (skippedBy[String(x.skipCategory)] ?? 0) + 1;
  // each failure filed by its cause: design pages changed since the scenario last passed point at an intended change
  const wikiRoot = (() => {
    try {
      return wikiRootFor(root, project);
    } catch {
      return null;
    }
  })();
  const designNow = wikiRoot ? hashFiles(root, designPages(root, wikiRoot)) : {};
  const failedBy: Record<string, number> = {};
  let moves: SceneMove[] | undefined;
  for (const x of results) {
    const rec = runs.scenarios[x.name];
    const design = isFields(rec) ? rec.design : undefined;
    const before = isFields(design) ? design : null;
    const designChanged = before ? Object.keys({ ...before, ...designNow }).filter((rel) => before[rel] !== designNow[rel]) : [];
    // alone: one run at a time (--jobs 1, or a single run at any --jobs) with no GPU replays beside it, or the rerun
    // alone (after the replays finished); a reload again on a rerun's fresh page is the game's only while no file of the
    // game changed during the run (another agent still editing), or always on a frozen build, which no save reloads
    // The failing run's own events are still here, before recordFeel replaces them with the log's path. A new
    // scenario or a different route has no previous pass to compare. A custom server may serve a different tree.
    let sceneMoves: SceneMove[] | undefined;
    if (x.status === 'fail' && x.eventLog && !opts.url && !opts.cmd && isFields(rec) && typeof rec.passedAt === 'string' &&
        rec.file === x.file && rec.specKey && rec.specKey === specKey(root, x.file)) {
      const passed = Date.parse(rec.passedAt);
      moves ??= editorMoves(root, stamps, now);
      sceneMoves = moves.filter((move) => move.at > passed && !changedDuringRun.includes(move.file));
    }
    const c = failureCategory(x, { designChanged, sceneMoves, alone: (!shared && !left.has(x)) || Boolean(x.retriedAlone), busy: busyText(x), changed: changedDuringRun, frozen: servesFiles(target) });
    if (!c) continue;
    fileFailure(x, c, { left: left.has(x), leftBusy });
    failedBy[c.category] = (failedBy[c.category] ?? 0) + 1;
  }
  // a failed example: an event the game's files do not hold is the likely reason, and no reason to leave it out
  const failedExamples = selected.filter((s) => results.some((x) => x.name === s.spec.name && x.status === 'fail'));
  for (const h of exampleHints(gameDir, failedExamples, { skip: outSkip, root, runs })) for (const x of results) if (x.name === h.name && x.status === 'fail') x.hint = exampleHint(h);
  // a build (--preview, production) runs with import.meta.env.DEV false: a state the game sets only in dev reads absent
  if (target && ['preview-build', 'production-build'].includes(target.kind)) {
    let gates: string[] | undefined;
    for (const x of results) {
      if (x.status !== 'fail' || !readsAbsent(x)) continue;
      gates ??= devGates(gameDir);
      const hint = devGateHint(gates, target.kind);
      if (hint) x.hint = hint;
    }
  }
  // the shapes and the loaded modules go to the runs record only: a result's would be one entry per exercised file (and
  // per module of the game it loaded) in the report and the JSON
  const forRecord = new Map(results.map((x) => [x, { loaded: x.loaded, shapes: x.shapes }]));
  for (const x of results) {
    delete x.shapes;
    delete x.loaded;
  }
  const unproven = preempted ? null : unprovenNames({ results, gpuCheck });
  const outOfGate = [...examples, ...refused];
  const report = {
    // a frame that goes blank on the GPU makes the gate red; the GPU replays never join `results` (counts, runs.json,
    // feel and the latest alias are SwiftShader's)
    // a pre-empted run is not green, whatever it finished: it did not run what it was asked to
    ok: !preempted && results.length > 0 && results.every((x) => x.status === 'pass') && gpuCheck?.status !== 'failed',
    passed: count('pass'),
    failed: count('fail'),
    skipped: count('skipped'),
    skippedBy,
    failedBy,
    repeat,
    jobs,
    ...(affected ? { affected: { ran: affected.run, notRun: affected.skip, reasons: affected.reasons } } : {}),
    ...(quick ? { quick: { ...quick, size: quickSize(selected.map((s) => (sizesOf(s.spec) ?? [DEFAULT_VIEWPORT])[0].id)) } } : {}),
    ...(preempted ? { preempted } : {}),
    // scenarios named on the command line: a subset, never the whole gate
    ...(picked.length ? { subset: { ran: picked, of: written.length + invalid.length } } : {}),
    ...(estimate ? { estimate } : {}),
    target: target ? targetRecord(target) : null,
    playwright: usedPlaywright,
    timings: runTimings(results, clock),
    ...(gpuCheck ? { gpuCheck } : {}),
    ...(changedDuringRun.length ? { changedDuringRun } : {}),
    ...(unproven ? { unproven } : {}),
    ...(outOfGate.length ? { examples: outOfGate } : {}),
    notes,
    results,
    outDir,
  };
  // each scenario's bots and event log -> .pixelriver/feel/ (report.feel, the feel and bots notes)
  recordFeel(root, report, { now, gameDir });
  // timings, and on a green scenario the files it exercised: the next estimate and --changed read them; a scenario that
  // went blank or failed on the GPU is not green, one the check could not reach is owed a look (scenario-runs.mts)
  const checked = Boolean(gpuRun?.rp);
  // the scenarios a software replay of a run on the GPU compared fine at Finishing: its software pass is done for them
  // (one compared while building says nothing of the game that ships)
  const softwareLook = side.reverse && gpuRun?.rp && blockingStage(project) ? Object.entries(gpuOutcome ?? {}).filter(([, o]) => o === 'ok').map(([n]) => n) : [];
  const recorded = recordRuns(root, results.map((x) => ({ ...x, ...forRecord.get(x) })), {
    design: designNow,
    inputs: fullRun && report.ok ? safeInputs(gameDir, root) : null,
    now,
    gpu: gpuOutcome,
    gpuMarks,
    gpuWait: checked ? { waitMs: gpuWaitedMs, replays: replays.length } : null,
    gpuHardware: checked || own ? true : gpuRun?.noHardware ? false : null,
    changed: changedDuringRun,
    renderer: mainRenderer ? (mainRenderer.software === false ? 'gpu' : 'software') : poolRenderer,
    specSizes,
    softwareLook,
    // a served build reads no coverage: its greens keep the exercised files of the last dev-server green
    coverage: !target || readsCoverage(target),
  });
  if ('error' in recorded && recorded.error) notes.push(`the runs record (${toPosix(RUNS_FILE)}) could not be written (${recorded.error}): the next estimate and --changed do not know this run`);
  markGone(root, refused, now);
  // what the check still owes after this run (the runs record: a blank, a capped or uncompared replay, a check that did
  // not run or was off), and the check's status: what the green does not cover (--changed reads the record itself)
  const watched = gpuChecking(gpuMode) || gpuMode === 'off';
  const after = watched ? readRuns(root) : null;
  const gpuUnchecked = after ? selected.filter((s) => gpuOwed(s, after, { gpu: gpuLook || true })).map((s) => s.spec.name) : [];
  // .pixelriver/scenarios/latest/: each scenario's newest result at a fixed path (the wiki cites scenario:<name> instead)
  updateLatestAlias(root, report, { now });
  // what the full gate still owes now that this run is recorded (the next --changed runs it)
  const owed = rewriteOwed({ root, recordsRoot: opts.recordsRoot ?? root, gameDir, specs: written, project, jobs, gpu: gpuLook, renderer: poolRenderer, now });
  const done = Object.assign(report, { owed });
  // report.json with what is owed: once it is there, so are the runs record and the owed record
  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(done, null, 2) + '\n');
  // last-green.json after the report it names, so a run killed in between never leaves a pointer to a missing file; a
  // pre-empted run proves neither green nor red for the whole gate: last-green.json stays as it was
  if (fullRun && hash && !preempted) {
    try {
      ensureLocalDir(root);
      const file = path.join(root, LAST_GREEN);
      if (report.ok) writeFileSync(file, JSON.stringify({ ok: true, hash, at: now.toISOString(), passed: report.passed, preview: Boolean(opts.preview), ...(opts.frozenBuild ? { frozenBuild: true } : {}), report: toPosix(path.relative(root, path.join(outDir, 'report.json'))), ...(outRel ? { out: outRel } : {}), ...(watched ? { gpu: gpuCheck?.status ?? null } : {}), ...(gpuUnchecked.length ? { gpuUnchecked } : {}) }, null, 2) + '\n');
      else if (existsSync(file)) writeFileSync(file, JSON.stringify({ ok: false, hash, at: now.toISOString() }, null, 2) + '\n');
    } catch {
      // remembering the run is best effort
    }
  }
  return done;
}

/** Whether the game made an example its own: changed from the starter's file, and green before (the runs record). */
function madeOwn(s: { file: string; spec: LoadedSpec }, { root, runs }: { root: string; runs: Pick<Runs, 'scenarios'> }): boolean {
  const rec = runs.scenarios[s.spec.name];
  return isFields(rec) && Boolean(rec.passedAt) && !asShipped(path.join(root, s.file));
}

/**
 * The starter's examples of `specs` that wait for an event the game's files hold nowhere (example-scenarios.mts
 * goneFromGame): a hint for one that failed, no proof. None for one the game made its own.
 */
export function exampleHints(gameDir: string, specs: ReadonlyArray<{ file: string; spec: LoadedSpec }>, { skip = null, root, runs }: { skip?: string | null; root: string; runs: Pick<Runs, 'scenarios'> }) {
  const examples = specs.filter((s) => isExample(s.spec) && !madeOwn(s, { root, runs }));
  if (!examples.length) return [];
  const has = gameWords(gameDir, gateInputFiles(gameDir, { skip }));
  return examples.flatMap((s) => {
    const why = goneFromGame(s.spec, has, { events: true });
    return why === null ? [] : [{ name: s.spec.name, file: s.file, why }];
  });
}

/**
 * The examples of a run the running game refused by a name it does not have (refusedName), once each. Never one the game
 * made its own (madeOwn): it tests the game, and a name the game lost is a failure.
 */
export function refusedExamples(results: ReadonlyArray<Pick<ScenarioResult, 'name' | 'status' | 'reason' | 'pageErrors' | 'expectations'>>, selected: ReadonlyArray<{ file: string; spec: LoadedSpec }>, { root, runs }: { root: string; runs: Pick<Runs, 'scenarios'> }) {
  return selected.flatMap((s) => {
    const why = isExample(s.spec) && !madeOwn(s, { root, runs }) ? results.filter((x) => x.name === s.spec.name).map(refusedName).find((w) => w !== null) : null;
    return why ? [{ name: s.spec.name, file: s.file, why }] : [];
  });
}

/**
 * The software replays a run on the GPU takes beside it: always those of the scenarios whose last comparison failed (only
 * another comparison clears it) or is owed; and at Finishing (or done), in a full run, those no software pass has compared
 * yet, so a game's look without a graphics card is checked once before it ships. For a game that never runs without one
 * (pixelriver/project.json `perf.softwarePass`: false) only the failed ones.
 */
export function softwarePass<R extends { s: { spec: { name: string } } }>(list: R[], runs: { scenarios: Record<string, unknown> }, { project, full }: { project: { stage?: unknown; perf?: unknown } | null; full: boolean }): R[] {
  const wanted = isFields(project?.perf) ? project.perf.softwarePass !== false : true;
  const last = full && wanted && blockingStage(project);
  return list.filter((r) => {
    const rec = runs.scenarios[r.s.spec.name];
    const status = gpuStatusOf(runs, r.s.spec.name);
    return status === 'failed' || (wanted && status === 'pending') || (last && !(isFields(rec) && isFields(rec.software)));
  });
}

/** A run's frames by their labels, "<scenario> <shot>" (as replayPairs names them), or "<scenario> [<size>] <shot>" at another size than the first. */
function framesOf(res: { screenshots?: string[] } | undefined, spec: LoadedSpec, size: string | null = null) {
  const names = spec.steps.filter((st) => st.kind === 'screenshot').map((st) => st.name);
  return (res?.screenshots ?? []).map((file, k) => ({ label: `${spec.name}${size ? ` [${size}]` : ''} ${names[k] ?? k + 1}`, group: spec.name, file }));
}

/** What to look at of frames nothing was compared with: those that look blank by themselves, else the first. */
function openFrames(frames: ReadonlyArray<{ label: string; group: string; file: string }>): Array<{ label: string; file: string; flat?: true }> {
  const flat = frames.filter((x) => ownFrames([x]).flat.length);
  return flat.length ? flat.map(({ label, file }) => ({ label, file, flat: true })) : frames.slice(0, 1).map(({ label, file }) => ({ label, file }));
}

/** The sizes a scenario's GPU record says were compared (one from before it kept them: the first, when it was ok). */
const comparedSizes = (gpu: Record<string, unknown> | null, first: string): string[] =>
  Array.isArray(gpu?.compared) ? gpu.compared.filter((id): id is string => typeof id === 'string') : gpu?.status === 'ok' ? [first] : [];

/** A result that only ran out of time: a software take of it alone, with more time, may finish it. */
const outOfTime = (x: ScenarioResult) => failureCategory(x)?.time === true || loadStarvedSkip(x, { started: true });

/**
 * What stands from before (`stands` says why: that size was compared, or looked at, on the same files) for an entry a run
 * did not compare again: it is no longer owed, so a game with several scenes too slow for software is owed nothing once
 * each was compared. Never one of a scenario a frame of which looked blank beside its software frame this time.
 */
export function keepCompared(compared: ReturnType<typeof comparePairs> | undefined, stands: (n: NotCompared) => string | null): void {
  const suspect = new Set((compared?.notCompared ?? []).filter((n) => n.suspect).map(groupOf));
  for (const n of compared?.notCompared ?? []) {
    const how = n.owed && !suspect.has(groupOf(n)) ? stands(n) : null;
    if (!how) continue;
    delete n.owed;
    delete n.gpuFile;
    delete n.pictures;
    n.stands = true;
    n.why += `; ${how}`;
  }
}

/**
 * What the check leaves on each scenario's record beside its status (GpuMarks), and the statuses that changes (`outcomes`,
 * in place): the sizes compared, this run's with those that stand; the pictures nothing was compared with, this run's and
 * those of a size it did not take, which keep the scenario pending; and the size a failed check failed at, which only a
 * comparison at that size clears.
 * @param o `same`: the scenarios whose files are the same as at their last green; `ran` and `named`: the sizes a scenario
 *   took this run, and the ones its file names; `tried`: the ones a software take gave no picture for
 */
export function gpuMarksOf(outcomes: ReturnType<typeof gpuOutcomes>, compared: ReturnType<typeof comparePairs> | undefined, { runs, same, failures, tried, now, rel, ran, named }: {
    runs: Pick<Runs, 'scenarios'>; same: ReadonlySet<string>; failures: readonly GpuFailure[]; tried: ReadonlySet<string>; now: Date; rel: (file: string) => string;
    ran: (name: string) => string[]; named: (name: string) => string[];
  }): Record<string, GpuMarks> {
  const marks: Record<string, GpuMarks> = {};
  for (const [name, status] of Object.entries(outcomes)) {
    if (status === 'no-webgl') continue;
    const gpu = gpuOf(runs.scenarios[name]);
    const sizes = ran(name);
    const first = sizes[0] ?? '';
    const at = (x: { size?: string }) => x.size ?? first;
    const mine = <X extends object>(list: readonly X[] | undefined) => (list ?? []).filter((x) => groupOf(x) === name);
    const open = mine(compared?.notCompared).filter((n) => !n.stands);
    const bad = [...mine(compared?.blank), ...mine(failures)].map(at);
    const fine = mine(compared?.frames).map(at).filter((id) => !bad.includes(id) && !open.some((n) => at(n) === id));
    const done = [...new Set([...(same.has(name) ? comparedSizes(gpu, named(name)[0] ?? first) : []), ...fine])].filter((id) => !bad.includes(id));
    const pictures: OpenPicture[] = open.flatMap((n) => (n.pictures ?? (n.gpuFile ? openFrames([{ label: n.label, group: name, file: n.gpuFile }]) : [])).map((p) => ({ ...p, size: at(n), file: rel(p.file) })));
    const seen = new Set(pictures.map((p) => p.size));
    const kept = picturesOf(gpu).filter((p) => !done.includes(p.size) && !seen.has(p.size) && (same.has(name) || !sizes.includes(p.size))).map(({ meant, ...p }) => ({ ...p, ...(meant && same.has(name) ? { meant } : {}) }));
    const failedAt = status === 'failed' ? (bad.includes(first) ? undefined : bad[0]) : gpu?.status === 'failed' && typeof gpu.size === 'string' && named(name).includes(gpu.size) && !fine.includes(gpu.size) ? gpu.size : undefined;
    if (status === 'ok' && (kept.length || failedAt)) outcomes[name] = 'pending';
    const left = [...pictures, ...kept];
    marks[name] = { ...(first && done.length ? { compared: done } : {}), ...(failedAt ? { size: failedAt } : {}), ...(left.length && status !== 'failed' ? { pictures: left } : {}), ...(tried.has(name) ? { tried: now.toISOString() } : {}) };
  }
  return marks;
}

/** One comparison with that of another size (`id`) added: its frames go under the scenario's name with the size. */
function withSize(all: Awaited<ReturnType<typeof retakeSuspects>>, more: Awaited<ReturnType<typeof retakeSuspects>>, id: string): Awaited<ReturnType<typeof retakeSuspects>> {
  const label = (name: string, l: string) => `${name} [${id}]${l.slice(name.length)}`;
  const sized = <F extends { label: string; group?: string }>(f: F): F => ({ ...f, group: groupOf(f), size: id, label: label(groupOf(f), f.label) });
  const { frames, blank, notCompared } = more.compared;
  const joined = [...all.compared.frames, ...frames.map(sized)];
  const pictured = (n: NotCompared): NotCompared => ({ ...sized(n), ...(n.pictures ? { pictures: n.pictures.map((p) => ({ ...p, label: label(groupOf(n), p.label) })) } : {}) });
  return {
    ...all,
    // a failure keeps the scenario's own name: the runs record is by it
    rp: {
      ...all.rp,
      capped: [...all.rp.capped, ...more.rp.capped],
      noWebgl: [...all.rp.noWebgl, ...more.rp.noWebgl],
      failures: [...all.rp.failures, ...more.rp.failures.map((x) => ({ ...x, size: id, why: `[${id}] ${x.why}` }))],
      checkWarnings: [...all.rp.checkWarnings, ...more.rp.checkWarnings],
    },
    cleared: [...all.cleared, ...more.cleared],
    compared: { compared: joined.length, frames: joined, blank: [...all.compared.blank, ...blank.map(sized)], notCompared: [...all.compared.notCompared, ...notCompared.map(pictured)] },
    retaken: [...all.retaken, ...frames.filter((f) => more.retaken.includes(f.label)).map((f) => sized(f).label)],
  };
}

/** Two rounds of software replays as one: the pass beside the run and the replays its own frames asked for after it. */
function joinRuns(a: GpuBrowserRun | null, b: GpuBrowserRun | null): GpuBrowserRun {
  if (!a || !b) return a ?? b ?? { value: [], ms: 0 };
  const why = a.why ?? b.why;
  return { ...a, value: [...replaysOf(a), ...replaysOf(b)], ms: a.ms + b.ms, ...(why ? { why } : {}) };
}

/**
 * What a quick run picked (report.quick): the change it looked at, its budget, the scenarios it ran in order with why,
 * of how many, at which size, those it selected at file level with why, those --changed would run that it left out
 * (notRun), and its estimate (null with no timing).
 */
export type QuickInfo = {
  change: ChangeClass; budgetMs: number; run: Array<{ name: string; why: string }>; of: number; size: string;
  fileLevel: Array<{ name: string; why: string }>; notRun: string[]; estimateMs: number | null;
};

/** The size a quick run ran at: the one id, or "the first of each one's sizes (desktop, phone-portrait)". */
function quickSize(ids: string[]): string {
  const distinct = [...new Set(ids)];
  return distinct.length > 1 ? `the first of each one's sizes (${distinct.join(', ')})` : (distinct[0] ?? DEFAULT_VIEWPORT.id);
}

/**
 * Rewrite the owed record (owed.mts) under `recordsRoot` after a run: every scenario `--changed` would run now
 * (affectedScenarios on the runs record as the run left it, the current inputs and the GPU check's mode `gpu`), the
 * smoke set aside, estimated at each one's own sizes with `jobs` on `renderer`. The record there stays as it was when
 * the inputs cannot be hashed. Never throws.
 */
function rewriteOwed({ root, recordsRoot, gameDir, specs, project, jobs, gpu, renderer, now }: {
    root: string; recordsRoot: string; gameDir: string; specs: Array<{ file: string; spec: LoadedSpec }>; project: ReturnType<typeof projectOrNull>;
    jobs: number; gpu: GpuLook; renderer: string; now: Date;
  }): Owed | null {
  try {
    const inputs = safeInputs(gameDir, root);
    if (!inputs) return readOwed(recordsRoot);
    const runs = readRuns(root);
    const counted = specs.filter((s) => !isExample(s.spec) || goneExample(root, s, runs) === null);
    const a = affectedScenarios({ root, specs: counted, runs, inputs, project, prefix: toPosix(path.relative(root, gameDir)), gpu });
    const names = a.run.filter((n) => a.reasons[n] !== 'smoke set');
    // each scenario at its own sizes, as the --changed run that pays it
    const count = (spec: LoadedSpec) => {
      try {
        return spec.sizes ? parseSizes(spec.sizes, { project }).length : 1;
      } catch {
        return 1;
      }
    };
    const tasks = specs.filter((s) => names.includes(s.spec.name)).flatMap((s) => {
      const n = count(s.spec);
      return Array.from({ length: n }, () => ({ name: s.spec.name, sizes: n }));
    });
    const est = tasks.length ? estimateRun(tasks, runs, jobs, { renderer }) : null;
    return writeOwed(recordsRoot, { names, estimateSec: est ? Math.round(est.ms / 1000) : null, quickCommit: false, now });
  } catch {
    return null;
  }
}

/** The owed record after a look was recorded (scenario-runs.mts recordMeant): what waited for that look alone is owed no longer. */
export function refreshOwed(root: string, gameDir: string, now: Date = new Date()): void {
  if (readOwed(root)) rewriteOwed({ root, recordsRoot: root, gameDir, specs: loadScenarios(root).specs, project: projectOrNull(root), jobs: DEFAULT_MAX_JOBS, gpu: true, renderer: 'software', now });
}

/** Does a failed result read a state that is absent (an expectation, or a state step)? */
export function readsAbsent(x: { expectations?: Array<{ ok: boolean; observed?: unknown }>; steps?: Array<{ ok: boolean; kind: string; error?: unknown }> }) {
  return (x.expectations ?? []).some((e) => !e.ok && /\babsent\b/.test(String(e.observed))) || (x.steps ?? []).some((s) => !s.ok && s.kind === 'state' && /\babsent\b/.test(String(s.error)));
}

const SKIP_SOURCE_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'pixelriver', 'public']);
/**
 * Where the game's source gates code on import.meta.env.DEV (src/, else the game folder; first `max`), as "src/file.ts:12".
 * The playtest kit's own folder (it holds playtest-core.js) and build output are skipped.
 */
export function devGates(gameDir: string, { max = 3, maxFiles = 3000 }: { max?: number; maxFiles?: number } = {}): string[] {
  const out: string[] = [];
  let seen = 0;
  const visit = (abs: string) => {
    if (out.length >= max || seen++ > maxFiles) return;
    let st;
    try {
      st = statSync(abs);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      let names: string[] = [];
      try {
        names = readdirSync(abs).sort();
      } catch {
        return;
      }
      if (names.includes('playtest-core.js')) return;
      for (const n of names) if (!SKIP_SOURCE_DIRS.has(n) && !n.startsWith('.')) visit(path.join(abs, n));
      return;
    }
    if (!CODE_EXT.test(abs) || st.size > 2_000_000) return;
    let text = '';
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      return;
    }
    if (!text.includes('import.meta.env.DEV')) return;
    const line = text.split('\n').findIndex((l) => l.includes('import.meta.env.DEV')) + 1;
    out.push(`${toPosix(path.relative(gameDir, abs))}:${line}`);
  };
  visit(existsSync(path.join(gameDir, 'src')) ? path.join(gameDir, 'src') : gameDir);
  return out;
}

/** The hint for a state that reads absent on a build: the game gates code on import.meta.env.DEV. */
export function devGateHint(gates: string[] | null | undefined, kind: string) {
  if (!gates?.length) return null;
  const run = kind === 'preview-build' ? 'a --preview build' : 'the production build';
  return `${run} runs with import.meta.env.DEV false, and the game gates code on it (${gates.join(', ')}): a state or measure set only in dev reads absent there. Expose what the scenario reads in playtest mode too (import.meta.env.DEV || import.meta.env.MODE === 'playtest'), or run it on the dev server`;
}

/** The SwiftShader-side result of a replay's scenario and size (run 1). */
const resultOf = <R extends { run?: number; name: string; size?: string }>(results: readonly R[], name: string, vp: { id: string } | null | undefined) => results.find((x) => (x.run ?? 1) === 1 && x.name === name && (x.size ?? null) === (vp?.id ?? null));

/** What the looks at one retaken frame can add past RETAKE_SETTLE_MS: the read-back and judging of the last ones. */
export const LOOKS_SLACK_MS = 1500;

/**
 * The scenario cap of a GPU retake: the scenario's own (`base`, SCENARIO_TIMEOUT_MS) plus what the retake can add.
 * Each screenshot is looked at until RETAKE_SETTLE_MS after the step before it, or the reference run's own time there
 * when that is later (kit-driver retakeLooks), plus LOOKS_SLACK_MS; paced input waits (`inputs`, a GPU-only failure)
 * reach the reference's own time there, so at most its duration in all, or unpaced RETAKE_SETTLE_MS before each input
 * or check step and the final expectations. A long scenario's retake is never cut by the plain 60 s cap (30
 * keys steps at 2 s each run past it every time, so a real blank late in it would stay pending forever).
 * @param ref the reference run of the same scenario and size
 */
export function retakeTimeoutMs(spec: { steps: Array<{ kind: string }>; expect?: object }, ref: { durationMs?: number; steps?: Array<{ i: number; at?: number; ms?: number }> } | null | undefined, { inputs = false, base }: { inputs?: boolean; base?: number } = {}) {
  const cap = base ?? SCENARIO_TIMEOUT_MS;
  const shots = spec.steps.filter((st) => st.kind === 'screenshot').length * (RETAKE_SETTLE_MS + LOOKS_SLACK_MS);
  if (ref && paceOf(ref)) return cap + (ref.durationMs ?? 0) + shots;
  const points = inputs ? spec.steps.filter((st) => SETTLED_STEPS.includes(st.kind)).length + (spec.expect ? 1 : 0) : 0;
  return cap + shots + points * RETAKE_SETTLE_MS;
}

/**
 * Notes for GPU records a run cannot clear by a comparison: a scenario whose last check failed and that this run
 * records as 'none' (it no longer takes a screenshot: the record stays failed) or 'no-webgl' (its run now draws no
 * WebGL: cleared), and a failed record of a scenario that is gone (renamed or deleted: it stays failed, blocking
 * `pixelriver project set stage=done` and the Works lane), unless a scenario of this run takes it over (its file or its steps
 * under a new name, `root` given: recordRuns hands the record on).
 * @param runs the runs record before this run
 * @param outcome this run's gpuOutcome
 * @param specs every scenario on disk
 * @param [o] the project root, and the scenarios this run ran
 */
export function gpuRecordNotes(runs: { scenarios: Record<string, unknown> }, outcome: Record<string, string> | null, specs: Array<{ file?: string; spec: { name: string } }>, { root = null, ran = [] }: { root?: string | null; ran?: Array<{ file?: string; spec: { name: string } }> } = {}) {
  const notes: string[] = [];
  const failed = (n: string) => gpuStatusOf(runs, n) === 'failed';
  for (const [n, o] of Object.entries(outcome ?? {})) {
    if (!failed(n)) continue;
    if (o === 'none') notes.push(`${n} went blank or failed on the GPU at its last check and no longer takes a screenshot, so no check can reach it: removing a screenshot does not fix the game, and its GPU record stays failed (it blocks done and the Works lane) until a screenshot of that state passes a check`);
    else if (o === 'no-webgl') notes.push(`${n} went blank or failed on the GPU at its last check, and its run now draws no WebGL (a 2D canvas or DOM screen looks the same on both), so its GPU record is cleared without a comparison`);
  }
  const names = new Set(specs.map((x) => x.spec.name));
  const keys = root ? ran.map((s) => ({ name: s.spec.name, file: s.file, key: s.file ? specKey(root, s.file) : null })) : [];
  // a record's own file and steps key (recordRuns)
  const fileOf = (n: string) => {
    const rec = runs.scenarios[n];
    return isFields(rec) ? rec.file : undefined;
  };
  const heirOf = (n: string) => {
    const rec = runs.scenarios[n];
    const specKey = isFields(rec) ? rec.specKey : undefined;
    return keys.find((s) => s.name !== n && (s.file === fileOf(n) || (s.key && s.key === specKey)))?.name ?? null;
  };
  const gone: string[] = [];
  for (const n of Object.keys(runs.scenarios ?? {}).filter((x) => failed(x) && !names.has(x))) {
    const heir = heirOf(n);
    if (heir) notes.push(`${n} went blank or failed on the GPU at the last check and is now ${heir} (the same ${fileOf(n) === keys.find((s) => s.name === heir)?.file ? 'file' : 'steps'}): its GPU record goes to ${heir}, which this run's check decides`);
    else gone.push(n);
  }
  if (gone.length) notes.push(`${gone.join(', ')} went blank or failed on the GPU at the last check, and ${gone.length === 1 ? 'its scenario is' : 'their scenarios are'} gone (renamed or deleted): removing a scenario does not fix the game, so the record stays failed (it blocks done and the Works lane); restore it, or run a scenario with its file or its steps, until a check passes it`);
  return notes;
}
const clipWhy = (s: unknown) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > 120 ? `${t.slice(0, 120)}…` : t;
};

/**
 * The GPU check's pairs: each GPU-side run's screenshots against the SwiftShader result of the same scenario and size
 * (run 1), by screenshot index, labelled "<scenario> <shot>". `replays` are the GPU side ({ s, vp, res }: the GPU
 * browser's replays; under PIXELRIVER_PLAYTEST_GPU=1 the run's own results, `reverse`), `results` the SwiftShader side. A
 * GPU replay that failed where SwiftShader passed is a failure when it is the game's (gpuOnlyFailure: a page error, the
 * kit gone, a step that fails on hardware); a side that took fewer screenshots for the machine's reasons is owed the
 * rest, and a replay the time cap kept from starting is capped: neither fails the check. A replay not started because no
 * WebGL was drawn is `noWebgl` when its own run (the run's side) drew none, and owed when it did. A result of the
 * graphics card's own (`onGpu`: software was too slow for it) has no software frame: two frames of the same card compare
 * nothing, so the scenario is owed one (`noSoftware`), unless it drew no WebGL. An owed scenario's
 * pictures are named (`pictures`, openFrames): a calm screen looks blank too, so they are there to look at, never a failure. `checkWarnings`: the
 * extra browser's console warnings.
 */
export function replayPairs(replays: Array<{ s: { spec: LoadedSpec }; vp: { id: string } | null; res?: ScenarioResult; capped?: boolean; noWebgl?: boolean }>, results: ScenarioResult[], { reverse = false }: { reverse?: boolean } = {}) {
  const pairs: Array<{ label: string; group: string; ref: string; gpu: string; looks?: number; lookMs?: number }> = [];
  const notCompared: NotCompared[] = [];
  const owe = (label: string, why: string, more: { noSoftware?: true } = {}, frames: ReturnType<typeof framesOf> = []) => {
    const pictures = openFrames(frames);
    notCompared.push({ label, owed: true, ...more, why, ...(pictures.length ? { gpuFile: pictures[0].file, pictures } : {}) });
  };
  const capped: string[] = [];
  const failures: GpuFailure[] = [];
  const checkWarnings: object[] = [];
  const noWebgl: string[] = [];
  for (const { s, vp, res, capped: cut, noWebgl: skipped } of replays) {
    const name = s.spec.name;
    if (cut) {
      capped.push(name);
      continue;
    }
    const ref = resultOf(results, name, vp);
    if (skipped) {
      // only a run that says it drew no WebGL is the same on both; one that drew WebGL, or does not say, is owed a look
      const drew = drewWebgl(reverse ? res : ref);
      if (drew === false) noWebgl.push(name);
      else owe(name, drew ? 'not replayed: the runs that finished before it drew no WebGL, but this one did' : 'not replayed: the runs that finished before it drew no WebGL, and its own run did not say whether it drew any');
      continue;
    }
    checkWarnings.push(...((reverse ? ref : res)?.consoleWarnings ?? []));
    const shots = s.spec.steps.filter((st) => st.kind === 'screenshot').map((st) => st.name);
    const refShots = ref?.screenshots ?? [];
    const gpuShots = res?.screenshots ?? [];
    const looks = shotLooks(res);
    const noSoftware = !reverse && ref?.onGpu === true;
    if (noSoftware && drewWebgl(ref) === false) noWebgl.push(name);
    else if (noSoftware && ref.status === 'pass') owe(name, 'software was too slow for it, so no software frame shows whether something is missing on the GPU', { noSoftware }, framesOf(ref, s.spec));
    for (let k = 0; !noSoftware && k < Math.min(refShots.length, gpuShots.length); k++) pairs.push({ label: `${name} ${shots[k] ?? k + 1}`, group: name, ref: refShots[k], gpu: gpuShots[k], ...(looks[k] ?? {}) });
    const failed = reverse ? null : gpuOnlyFailure(res, ref);
    // (a page that answered nothing beside the others and then passed alone on the card is no suspect)
    if (failed && !failed.environment && !(failed.stuck && noSoftware)) failures.push({ label: name, why: failed.why, ...(failed.pageErrors.length ? { pageErrors: failed.pageErrors } : {}), ...(failed.stuck ? { stuck: true } : {}) });
    else if (!noSoftware && gpuShots.length !== refShots.length) {
      const [short, of, what] = gpuShots.length < refShots.length ? [res, gpuShots, 'GPU'] : [ref, refShots, 'SwiftShader'];
      const before = what === 'SwiftShader' && short?.reason ? `software ended before its picture ${shots[of.length] ?? of.length + 1}: ` : '';
      owe(name, before + clipWhy(failed?.why ?? short?.reason ?? `the ${what} run took ${of.length} of ${Math.max(refShots.length, gpuShots.length)} screenshots`), {}, framesOf(res, s.spec).slice(refShots.length));
    }
  }
  return { pairs, notCompared, capped, failures, checkWarnings, noWebgl };
}

/**
 * A run's looks per screenshot (a GPU retake: kit-driver retakeLooks), in screenshot order: `{ looks, lookMs }` (with
 * `cut` when the run's time cap ended them before their window did) or null.
 */
function shotLooks(res: { steps?: Array<{ kind?: string; ok: boolean; file?: string; looks?: number; lookMs?: number; looksCut?: boolean }> } | null | undefined) {
  return (res?.steps ?? []).filter((st) => st?.kind === 'screenshot' && st.ok && st.file).map((st) => (st.looks !== undefined && (st.looks > 1 || st.looksCut) ? { looks: st.looks, lookMs: st.lookMs ?? 0, ...(st.looksCut ? { cut: true } : {}) } : null));
}

/**
 * Which GPU replays to leave unstarted because no WebGL is drawn (a 2D canvas or DOM screen looks the same on both):
 * `note(name, res)` hears each finished run of the run's own side (never a replay); `skip(name)` is true when that
 * scenario's own run drew no WebGL, or, before it finished, when at least max(2, replays / 3) distinct scenarios finished
 * without a WebGL context and none with one. One scenario counts once, however many runs it has: a DOM title that makes
 * no context yet is one. A replay skipped on that guess whose own run did draw WebGL is owed a look (replayPairs).
 * @param replays how many replays the check has
 */
export function webglTracker(replays: number) {
  let seen = false;
  const without = new Set<string>();
  const drew = new Map<string, boolean>();
  return {
    note(name: string, res: { capture?: SuiteResult['capture'] } | null | undefined) {
      const d = drewWebgl(res);
      if (d === null) return;
      if (d) seen = true;
      else without.add(name);
      drew.set(name, d || drew.get(name) === true);
    },
    skip(name: string) {
      if (drew.has(name)) return !drew.get(name);
      return !seen && without.size >= Math.max(2, Math.ceil(replays / 3));
    },
  };
}

/** Whether a run drew WebGL, from its capture block: true, false, or null when it does not say. */
function drewWebgl(res: { capture?: SuiteResult['capture'] } | null | undefined) {
  const c = res?.capture;
  if (!c) return null;
  if (c.contextType || Number(c.draws) > 0) return true;
  return typeof c.draws === 'number' ? false : null;
}

/**
 * The scenario gate's comparison of the GPU replays (`gpuRun.value`) with the run's `results`, after the retakes: a
 * scenario with a frame that looks blank, or that fails only on the GPU, is taken again once on a fresh GPU browser
 * (`retake(suspects, budgetMs)`: wall time before each screenshot and each input or check step, its own time cap). Only
 * a frame still blank when taken again fails, and only a failure at the same point again (failurePoint) that is the
 * game's; a frame or failure the retake did not reach (not taken: its launch failed, the cap; it ended early; it failed
 * elsewhere or for the machine's reasons) is not compared: owed next run, never failed (foldRetake). The replays' own
 * not-compared entries are in `compared` (`rp.notCompared` is empty). A page that answered nothing (`stuck`) is taken again
 * alone with more time, and fails when it answers nothing there too; when it answers, however slow, it is owed.
 * @param gpuRun withGpuBrowser's answer for the replays (no `why`)
 *   `retake` gets each suspect with its reference run (to pace to) and `inputs` (a GPU-only failure: its inputs are paced too)
 */
export async function retakeSuspects(gpuRun: { value?: unknown }, { results, reverse = false, graceMs = GPU_GRACE_MS, retake }: { results: SuiteResult[]; reverse?: boolean; graceMs?: number; retake: (suspects: Suspect[], budgetMs: number) => Promise<{ value?: Array<ReplayDone | null>; why?: string }> }): Promise<{ rp: ReturnType<typeof replayPairs>; compared: ReturnType<typeof comparePairs>; retaken: string[]; cleared: string[] }> {
  // each pair's SwiftShader and GPU frames: a reverse run's replays are its SwiftShader side
  const replays = replaysOf(gpuRun);
  const refs = reverse ? asResults(replays) : results;
  const rp = reverse ? replayPairs(asReplays(results, replays), refs, { reverse: true }) : replayPairs(replays, results);
  const first = comparePairs(rp.pairs);
  let compared = { ...first, notCompared: [...rp.notCompared, ...first.notCompared] };
  let failures = [...rp.failures];
  const retaken: string[] = [];
  const cleared: string[] = [];
  // a frame that looked blank (or uncertain: compareFrames), and a scenario that failed only on the GPU
  const names = [...new Set([...compared.blank.map(groupOf), ...compared.notCompared.filter((n) => n.suspect === 'blank').map(groupOf), ...failures.map((f) => f.label)])];
  if (names.length) {
    const vpOf = (name: string) => replays.find((y) => y?.s?.spec?.name === name)?.vp ?? null;
    // each retake is paced to the reference run (SwiftShader's) of its scenario; only a GPU-only failure paces its inputs
    const suspects = names.map((name) => ({ name, ref: resultOf(refs, name, vpOf(name)) ?? null, inputs: failures.some((f) => f.label === name), ...(failures.some((f) => f.label === name && f.stuck) ? { stuck: true as const } : {}) }));
    const again = await retake(suspects, graceMs);
    for (const name of names) {
      const match = (f: { label: string; group?: string }) => (f.group ?? f.label) === name;
      const x = (again.value ?? []).find((y) => y?.s?.spec?.name === name);
      const failed = failures.find((f) => f.label === name);
      // what the retake did comes first: the first failure's own words can be long
      const owe = (first: { why: string }, how: string) => {
        failures = failures.filter((f) => f !== first);
        compared.notCompared.push({ label: name, suspect: 'failure', why: clipWhy(`it failed only on the GPU and ${how}; at first: ${first.why}`) });
      };
      if (again.why || !x?.res) {
        const notTaken = again.why || (x?.capped ? `the retakes ran past their ${Math.round(graceMs / 1000)} s cap` : 'no retake of it ran');
        ({ compared } = foldRetake(compared, match, null, notTaken));
        if (failed) owe(failed, `was not taken again (${notTaken})`);
        continue;
      }
      // the retake's frames against the same SwiftShader frames (in a reverse run, the SwiftShader replays)
      const rx = replayPairs([x], refs);
      const second = comparePairs(rx.pairs);
      const ended = clipWhy(x.res.reason ?? `it took ${x.res.screenshots?.length ?? 0} screenshots`);
      const folded = foldRetake(compared, match, { ...second, notCompared: [...rx.notCompared, ...second.notCompared] }, ended);
      compared = folded.compared;
      retaken.push(...folded.retaken);
      if (!failed) continue;
      if (x.res.status === 'pass') {
        failures = failures.filter((f) => f !== failed);
        cleared.push(name);
        continue;
      }
      const firstRes = replays.find((y) => y?.s?.spec?.name === name)?.res;
      const now = gpuOnlyFailure(x.res, resultOf(refs, name, x.vp));
      if (failed.stuck && now?.stuck) {
        failures = failures.map((f) => (f === failed ? { ...f, why: `taken again alone with more time, ${now.why}` } : f));
        continue;
      }
      if (!failed.stuck && now && !now.environment && !now.stuck && failurePoint(x.res) === failurePoint(firstRes)) continue;
      owe(failed, `taken again, it ${now && !now.environment ? `failed elsewhere (${now.why})` : `did not finish (${now?.why ?? ended})`}`);
    }
  }
  return { rp: { ...rp, notCompared: [], failures }, compared, retaken, cleared };
}

/** A reverse check's SwiftShader replays ({ s, vp, res }) as results (replayPairs' `results`). */
export function asResults(replays: Array<{ res?: ScenarioResult } | null | undefined>): ScenarioResult[] {
  return replays.flatMap((x) => (x?.res ? [{ ...x.res, run: 1 }] : []));
}

/** A reverse check's GPU side: the run's own result for each replay (run 1, its first size), with the replay's cap marks. */
export function asReplays(results: SuiteResult[], replays: ReplayDone[]) {
  return replays.map(({ s, vp, capped, noWebgl }) => ({ s, vp, ...(capped ? { capped } : {}), ...(noWebgl ? { noWebgl } : {}), res: resultOf(results, s.spec.name, vp) }));
}

/**
 * What the GPU check found per scenario, for the runs record: 'failed' (a frame still blank when taken again, or it
 * failed only on the GPU, at the same point again), 'pending' (capped, or a frame or failure left uncompared: owed a
 * look), 'no-webgl' (not replayed: its run drew no WebGL), 'ok' (every frame compared, none blank). None for one of which
 * this run compared nothing and all it left stands from before (keepCompared): its record stays as it is.
 */
export function gpuOutcomes(compared: { frames?: object[]; notCompared?: object[]; blank?: object[] } | null | undefined, rp: { noWebgl?: string[]; notCompared?: object[]; capped?: string[]; failures?: Array<{ label: string }> }): Record<string, 'ok' | 'pending' | 'failed' | 'no-webgl'> {
  const out: Record<string, 'ok' | 'pending' | 'failed' | 'no-webgl'> = {};
  for (const n of rp.noWebgl ?? []) out[n] = 'no-webgl';
  for (const f of compared?.frames ?? []) out[groupOf(f)] = 'ok';
  for (const n of [...(rp.notCompared ?? []), ...(compared?.notCompared ?? [])]) if (!('stands' in n && n.stands)) out[groupOf(n)] = 'pending';
  for (const n of rp.capped ?? []) out[n] = 'pending';
  for (const b of compared?.blank ?? []) out[groupOf(b)] = 'failed';
  for (const f of rp.failures ?? []) out[f.label] = 'failed';
  return out;
}

/**
 * Replays in GPU-check order: a scenario never checked on the GPU, or whose last check failed or was owed, first; then
 * the oldest check first. A suite whose replays outrun the time cap so rotates which ones go unchecked.
 */
export function orderReplays<R extends { s: { spec: { name: string } } }>(list: R[], runs: { scenarios?: Record<string, unknown> } | null | undefined): R[] {
  const key = (r: R) => {
    const rec = runs?.scenarios?.[r.s.spec.name];
    const g = isFields(rec) && isFields(rec.gpu) ? rec.gpu : null;
    return (g?.status === 'ok' || g?.status === 'no-webgl') && typeof g.at === 'string' ? g.at : '';
  };
  return list.map((r, i) => ({ r, i, k: key(r) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i)).map((x) => x.r);
}

/** The GPU check's expected wait after the pool, from the last run's (scaled by the replays now). */
export function gpuWaitEstimate(runs: { gpu?: Record<string, unknown> | null } | null | undefined, replays: number) {
  const g = runs?.gpu;
  const was = g?.replays;
  const waitMs = g?.waitMs;
  return typeof was === 'number' && was > 0 && typeof waitMs === 'number' && Number.isFinite(waitMs) ? Math.round((waitMs * replays) / was) : 0;
}

/**
 * A GPU replay's exercised files join its SwiftShader result's (run 1, same size), which keeps none without a list, and
 * so do the modules it only loaded and the functions it ran (mergeReplayShapes: the hardware path's own functions count
 * as ran).
 */
function mergeTouched(results: SuiteResult[], { s, vp, res }: ReplayDone) {
  const ref = s ? resultOf(results, s.spec.name, vp) : null;
  if (!ref || !Array.isArray(res?.touched) || !Array.isArray(ref.touched)) return;
  const shapes = mergeReplayShapes(ref.shapes, ref.touched, res.touched, res.shapes, { loaded: ref.loaded ?? [], replayLoaded: res.loaded ?? [] });
  const touched = [...new Set([...ref.touched, ...res.touched])].sort();
  ref.touched = touched;
  // a module either only loaded stays loaded unless the other ran a function of it
  if (Array.isArray(ref.loaded)) ref.loaded = [...new Set([...ref.loaded, ...(res.loaded ?? [])])].filter((rel) => !touched.includes(rel)).sort();
  if (shapes) ref.shapes = shapes;
}

/**
 * The first step of a script that runs the game on wall time (resume, dilate), and how many screenshots come before
 * it; null when it has none. From there the two renderers reach different game time, so the GPU check compares only the
 * shots before it.
 */
export function wallTimeFrom(script: { steps: Array<{ kind: string }> }): { step: number; kind: string; shots: number } | null {
  const step = script.steps.findIndex((st) => WALL_TIME_STEPS.includes(st.kind));
  if (step < 0) return null;
  return { step, kind: script.steps[step].kind, shots: script.steps.slice(0, step).filter((st) => st.kind === 'screenshot').length };
}

/**
 * The gpuCheck of `pixelriver playtest script`: the extra run's shots against the first size's (SwiftShader side first; under
 * PIXELRIVER_PLAYTEST_GPU=1 the extra run is the SwiftShader side), and steps that fail only on the GPU. A shot that looks
 * blank, or steps that fail only on the GPU, are taken again (`retake`: withGpuBrowser on a fresh GPU browser, wall time
 * before each screenshot and each input or check step): only a shot still blank when taken again fails, and only steps
 * failing again at the same step; a shot or failure the retake did not reach (no retake, it ended early, it failed
 * elsewhere) is not compared, never failed (foldRetake). `wall` (wallTimeFrom): only the shots before the first
 * wall-time step are compared (the extra run stops there).
 * @param gpuRun withGpuBrowser's answer (onMainGpu's when reverse)
 * @param runs the run's own results, one per size
 *   `retake` gets the reference run to pace to and `inputs` (steps failed only on the GPU: the inputs are paced too)
 */
export async function scriptGpuCheck(gpuRun: Parameters<typeof framesCheck>[0] & { value?: ScriptRun }, runs: ScriptRun[], { shotNames, reverse = false, retake = null, wall = null }: { shotNames: Array<string | undefined>; reverse?: boolean; retake?: ((o: { ref: ScriptRun | undefined; inputs: boolean }) => Promise<{ value?: ScriptRun; why?: string }>) | null; wall?: { step: number; kind: string; shots: number } | null }) {
  if (gpuRun.why) return framesCheck(gpuRun, { reverse });
  const main = runs[0];
  const x = gpuRun.value;
  const label = 'the script';
  const limit = wall ? wall.shots : Infinity;
  const shotsOf = (r: ScriptRun | undefined) => Math.min((r?.screenshots ?? []).length, limit);
  const pairsOf = (refR: ScriptRun | undefined, gpuR: ScriptRun | undefined) => {
    const out: Array<{ label: string; ref: string; gpu: string; looks?: number; lookMs?: number }> = [];
    const a = refR?.screenshots ?? [];
    const b = gpuR?.screenshots ?? [];
    const looks = shotLooks(gpuR);
    for (let k = 0; k < Math.min(shotsOf(refR), b.length); k++) out.push({ label: shotNames[k] ?? String(k + 1), ref: a[k], gpu: b[k], ...(looks[k] ?? {}) });
    return out;
  };
  const stepsWhy = (r: ScriptRun | undefined) => r?.error ?? `failed step${(r?.steps ?? []).filter((st) => !st.ok).length === 1 ? '' : 's'} ${(r?.steps ?? []).filter((st) => !st.ok).slice(0, 2).map((st) => `${st.i} (${st.step}): ${st.error ?? 'failed'}`).join('; ')}`;
  const onlyGpu = (g: ScriptRun | undefined) => (reverse ? null : gpuOnlyFailure(g && { status: g.ok ? 'pass' : 'fail', reason: stepsWhy(g), pageErrors: g.pageErrors }, { status: main.ok ? 'pass' : 'fail' }));
  // the GPU side is the extra run, or (reverse) the run's own: a retake on the GPU replaces it
  const [refR, gpuR] = reverse ? [x, main] : [main, x];
  let compared = comparePairs(pairsOf(refR, gpuR));
  const failed = onlyGpu(x);
  // the game's failure only on the GPU (not the machine's)
  const gameFailure = failed && !failed.environment ? failed : null;
  const game = Boolean(gameFailure);
  const failures: Array<{ label: string; why: string; pageErrors?: string[] }> = [];
  const notCompared: Array<{ label: string; why: string; suspect?: string; owed?: boolean }> = [];
  const retaken: string[] = [];
  const cleared: string[] = [];
  const all = () => true;
  // a GPU side that took fewer shots leaves shots no GPU run looked at: owed, so the check is no verdict (pending)
  const short = (ref: ScriptRun | undefined, gpu: ScriptRun | undefined) => {
    if (shotsOf(ref) === shotsOf(gpu)) return null;
    const r = shotsOf(gpu) < shotsOf(ref) ? gpu : ref;
    return { label, ...(r === gpu ? { owed: true } : {}), why: clipWhy(r?.ok ? `the ${r === gpu ? 'GPU' : 'SwiftShader'} run took ${shotsOf(r)} of ${Math.max(shotsOf(ref), shotsOf(gpu))} screenshots` : stepsWhy(r)) };
  };
  const failure = (f: { why: string; pageErrors: string[] }) => ({ label, why: f.why, ...(f.pageErrors.length ? { pageErrors: f.pageErrors } : {}) });
  const suspect = compared.blank.length || compared.notCompared.some((n) => n.suspect === 'blank');
  if ((suspect || game) && retake) {
    // paced to the reference run (SwiftShader's); only steps that failed only on the GPU pace the inputs too
    const again = await retake({ ref: refR, inputs: game });
    const y = again.value;
    if (again.why || !y) {
      const why = again.why ?? 'no retake ran';
      ({ compared } = foldRetake(compared, all, null, why));
      if (gameFailure) notCompared.push({ label, suspect: 'failure', why: clipWhy(`steps failed only on the GPU and were not taken again (${why}); at first: ${gameFailure.why}`) });
      else {
        const sh = short(refR, gpuR);
        if (sh) notCompared.push(sh);
      }
    } else {
      const folded = foldRetake(compared, all, comparePairs(pairsOf(refR, y)), y.ok ? 'it ended early' : clipWhy(stepsWhy(y)));
      compared = folded.compared;
      retaken.push(...folded.retaken);
      const now = game && !y.ok ? onlyGpu(y) : null;
      if (gameFailure && y.ok) cleared.push(label);
      else if (gameFailure && now && !now.environment && failurePoint(y) === failurePoint(x)) failures.push(failure(gameFailure));
      else if (gameFailure) notCompared.push({ label, suspect: 'failure', why: clipWhy(`steps failed only on the GPU; taken again, they ${now && !now.environment ? `failed elsewhere (${now.why})` : `did not finish (${now?.why ?? stepsWhy(y)})`}; at first: ${gameFailure.why}`) });
      // the retake's count now stands for the GPU side
      const fewer = shotsOf(y) < shotsOf(refR) && !failures.length ? short(refR, y) : null;
      if (fewer) notCompared.push(fewer);
    }
  } else if (gameFailure) failures.push(failure(gameFailure));
  else {
    const sh = short(refR, gpuR);
    if (sh) notCompared.push({ ...sh, ...(failed?.why ? { why: clipWhy(failed.why) } : {}) });
  }
  const later = wall ? Math.max(0, (main?.screenshots ?? []).length - wall.shots) : 0;
  if (later && wall) notCompared.push({ label: `${plural(later, 'shot')} after step ${wall.step}`, why: `"${wall.kind}" runs the game on wall time from there, so the two renderers reach different states` });
  const mainWarnings = mergeWarnings(runs.map((r) => r.consoleWarnings));
  return framesCheck(gpuRun, { compared, notCompared, failures, retaken, cleared, reverse, gpuWarnings: reverse ? mainWarnings : x?.consoleWarnings ?? [], refWarnings: reverse ? x?.consoleWarnings ?? [] : mainWarnings });
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** At most `max` names, comma-joined, with how many more. */
const someOf = (names: readonly string[], max: number) => `${names.slice(0, max).join(', ')}${names.length > max ? ` and ${names.length - max} more` : ''}`;

/** Why the gate is not green, for the commit refusal: "the gate is not green (25 passed, 0 failed, 0 skipped; the GPU check failed)". */
export function gateRedText(r: { passed: number; failed: number; skipped: number; gpuCheck?: { status?: unknown } | null }) {
  const gpu = r.gpuCheck?.status === 'failed' ? '; the GPU check failed' : '';
  return `the gate is not green (${r.passed} passed, ${r.failed} failed, ${r.skipped} skipped${gpu})`;
}

/**
 * Where a scenario run's time went: the target (dev server start, or the preview build), the
 * browser launch, the run's wall time, the GPU check's wait after it, and over every scenario the scenario time and its
 * split (load, sim, capture).
 */
function runTimings(results: Array<{ durationMs?: number; capture?: { timing?: Record<string, number | null | undefined> } | null }>, clock: { targetMs?: number; browserMs?: number; runMs?: number; gpuWaitMs?: number } = {}) {
  const t = { targetMs: clock.targetMs ?? 0, browserMs: clock.browserMs ?? 0, runMs: clock.runMs ?? 0, ...(clock.gpuWaitMs ? { gpuWaitMs: clock.gpuWaitMs } : {}), scenarioMs: 0, loadMs: 0, simMs: 0, simFrames: 0, readbackMs: 0, shots: 0 };
  for (const x of results) {
    t.scenarioMs += x.durationMs ?? 0;
    const s = x.capture?.timing;
    if (!s) continue;
    for (const k of ['loadMs', 'simMs', 'simFrames', 'readbackMs', 'shots'] as const) t[k] += s[k] ?? 0;
  }
  return t;
}

const sec = (ms: number) => `${Math.round(ms / 100) / 10} s`;

/** "time: target 3.1 s, browser 0.4 s, run 31 s wall, gpu check 4 s after it (95 s of scenario time: load 12 s, sim 40 s, capture 38 s for 65 screenshots, avg 0.6 s)". */
export function timingsLine(t: unknown) {
  if (!isFields(t) || !(Number(t.scenarioMs) > 0)) return null;
  // a timing as the arithmetic reads it
  const ms = (k: string) => Number(t[k]);
  const capture = `capture ${sec(ms('readbackMs'))}${t.shots ? ` for ${t.shots} screenshot${t.shots === 1 ? '' : 's'}, avg ${sec(ms('readbackMs') / ms('shots'))}` : ''}`;
  const gpu = ms('gpuWaitMs') >= 100 ? `, gpu check ${sec(ms('gpuWaitMs'))} after it` : '';
  return `time: target ${sec(ms('targetMs'))}, browser ${sec(ms('browserMs'))}, run ${sec(ms('runMs'))} wall${gpu} (${sec(ms('scenarioMs'))} of scenario time: load ${sec(ms('loadMs'))}, sim ${sec(ms('simMs'))}, ${capture})`;
}

/** The hot reloads a kit run held back (installHmrFreeze, hmr-freeze.mjs). */
type HeldReloads = { messages: number; files?: unknown[]; errors?: number };

/** A playtest script run's result as the script runner and its GPU check read it (kit-driver runScript's answer). */
type ScriptRun = {
  ok?: boolean; error?: string; screenshots?: string[]; pageErrors?: string[]; consoleWarnings?: object[];
  steps?: Array<{ ok: boolean; i: number; step?: string; error?: string; kind?: string; file?: string; looks?: number; lookMs?: number }>;
};

/** A scenario whose kit hitch ring saw a frame, step or paint this long prints its kit frames line (a note). */
export const KIT_FRAME_NOTE_MS = 250;

/**
 * Past this many results a run's text is compact (formatScenarioRun): one count line for the passes, and failures with
 * the same words once. 150 scenarios x 3 sizes, every one failing, printed 195,823 characters a line each: far past
 * what a host's tool shows, so the verdict at the end was never seen.
 */
export const COMPACT_RESULTS = 40;
/** In a compact run's text: the longest list of names one line gives, and the longest note. */
const NAMES_CHARS = 400;
const NOTE_CHARS = 600;
/** A run's text names at most this many screen warnings (screenWarnings). */
const MAX_SCREEN_WARNINGS = 6;

/** What a run's text reads of one result (report.json `results`). */
export type ResultText = {
  name: string; size?: string; status: string; run?: number; proves?: string; durationMs?: number;
  skipCategory?: string; failCategory?: string; failNote?: string; hint?: string; reason?: string;
  expectations?: Array<{ expectation: string; ok: boolean; observed?: unknown }>;
  watchRanOut?: Array<{ text: string }>; glPrograms?: { errors?: string[] }; warnings?: string[];
  rig?: { warnings?: unknown; line?: string | null }; kitFrames?: { worst?: { ms: number }; line?: string };
  capture?: { warnings?: string[] } | null; consoleWarnings?: WarningList; legibility?: { warnings: string[] };
};
/** What a run's text reads of its report. */
export type RunText = {
  ok: boolean; passed: number; failed: number; skipped: number; repeat?: number; unchanged?: boolean; since?: string; lastReport?: string;
  skippedBy?: Record<string, number>; failedBy?: Record<string, number>; gpuCheck?: GpuCheckReport | null;
  affected?: { notRun: string[] }; target?: { url: string; kind: string } | null; notes: string[]; results: ResultText[];
  timings?: unknown; snapshotUnserved?: { port: number }; outDir: string | null; preempted?: Preempted; playwright?: UsedPlaywright | null;
  /** The scenarios that only ran out of time, when that is all that is against the run (unprovenNames). */
  unproven?: string[];
};

/** The Playwright a scenario run used: where it was loaded from, its version and whose it is. */
export type UsedPlaywright = { from: string; version: string | null; scope: PlaywrightScope | null };

/**
 * A line naming the Playwright a run used when it is not the game's own (one next to the CLI or a global one), else null
 * (also when where it was found is not known).
 */
export function playwrightLine(p: UsedPlaywright | null | undefined): string | null {
  if (!p || (p.scope !== 'global' && p.scope !== 'cli')) return null;
  const whose = p.scope === 'global' ? 'installed globally' : 'next to the PixelRiver CLI';
  return `  playwright: ${p.version ?? '(version unknown)'}, ${whose}, not the game's own (${p.from}): its Chromium build is that version's`;
}

/**
 * A run a quick check pre-empted: how many of its scenarios ran every size, of how many, and the others; `superseded`
 * when the run was a quick check itself (only this session's newer quick check stops one).
 */
type Preempted = { ran: number; of: number; notRun: string[]; superseded?: true };

/** Who stopped the run, as its lines say it: "pre-empted by a quick check", "superseded by this session's newer quick check". */
const stoppedBy = (p: Preempted) => (p.superseded ? "superseded by this session's newer quick check" : 'pre-empted by a quick check');

/**
 * The note of a pre-empted run: how many scenarios ran, those not started, and those not finished (`partial`: some of
 * their sizes ran).
 */
export function preemptedNote(p: Preempted, partial: ReadonlySet<string>): string {
  const notStarted = p.notRun.filter((n) => !partial.has(n));
  const unfinished = p.notRun.filter((n) => partial.has(n));
  return `${stoppedBy(p)}: ${p.ran} of ${p.of} scenarios ran${notStarted.length ? `; not started: ${notStarted.join(', ')}` : ''}${unfinished.length ? `; not finished: ${unfinished.join(', ')}` : ''}`;
}

/** A failure category's label (FAIL_LABELS), or the category itself when it has none. */
const labelOf = (k: string): string => (Object.hasOwn(FAIL_LABELS, k) ? FAIL_LABELS[k as keyof typeof FAIL_LABELS] : k);

/** Whether a run's text is the compact one. */
export const compactRun = (r: { results?: unknown[] }) => Array.isArray(r?.results) && r.results.length > COMPACT_RESULTS;

/**
 * The counts line: "448 passed, 2 failed, 0 skipped; failures: game bug 2 — NOT green". A run a quick check pre-empted
 * with nothing red among what finished says so instead: "… — pre-empted by a quick check after 3 of 10 scenarios: not
 * failed"; with a failure, a skip or a failed GPU check it is NOT green, and pre-empted besides. A quick check that
 * this session's newer one stopped (report.preempted.superseded) says "superseded by this session's newer quick check".
 */
export function verdictLine(r: Omit<RunText, 'results' | 'notes' | 'outDir'>): string {
  if (r.unchanged) return `${r.passed} passed, 0 failed, 0 skipped (not re-run: --changed)`;
  const by = Object.entries(r.skippedBy ?? {}).map(([k, n]) => `${k} ${n}`).join(', ');
  const fby = Object.entries(r.failedBy ?? {}).map(([k, n]) => `${labelOf(k)} ${n}`).join(', ');
  // the reason in brackets only when the counts beside it do not already say it (never "1 failed, 0 skipped — NOT green
  // (a skipped scenario is never a pass)")
  const why = r.skipped > 0 ? 'a skipped scenario is never a pass' : r.gpuCheck?.status === 'failed' ? 'the GPU check failed' : '';
  const pre = r.preempted ? `${stoppedBy(r.preempted)} after ${r.preempted.ran} of ${r.preempted.of} scenarios` : '';
  // nothing wrong was seen, and not everything was proven: the run ran out of time (never "failed", never green)
  const late = !pre && r.unproven?.length ? ` — NOT proven: ${someOf(r.unproven, 5)} ran out of time; nothing that ran to its end failed` : null;
  const red = late !== null ? late : pre && r.failed === 0 && !why ? ` — ${pre}: not failed` : ` — NOT green${why ? ` (${why})` : ''}${pre ? `; ${pre}` : ''}`;
  return `${r.passed} passed, ${r.failed} failed, ${r.skipped} skipped${by ? ` (${by})` : ''}${fby ? `; failures: ${fby}` : ''}${r.ok ? '' : red}${r.affected ? `; affected-only: ${countOf(r.affected.notRun.length, 'unchanged scenario')} not run` : ''}`;
}

/** A result's mark: PASS, FAIL or SKIP [<category>]. */
const markOf = (x: ResultText) => (x.status === 'pass' ? 'PASS' : x.status === 'fail' ? 'FAIL' : `SKIP [${x.skipCategory ?? 'environment'}]`);
/** A failure's cause after its name: game bug, intended change?, environment/capture. */
const causeOf = (x: ResultText) => (x.status === 'fail' && x.failCategory ? `  [${labelOf(x.failCategory)}]` : '');

/** The lines under a failed or skipped result: what it missed, why, its category's note, a hint, relink errors. */
function failureDetail(x: ResultText): string[] {
  const out: string[] = [];
  const failed = (x.expectations ?? []).filter((e) => !e.ok);
  // a watch that ran out before the failure (its likely cause) comes first
  if (failed.length && x.watchRanOut?.length) out.push(`        first: ${x.watchRanOut[0].text}`);
  if (failed.length) for (const e of failed) out.push(`        x ${e.expectation}  ->  ${e.observed}`);
  else if (x.reason) out.push(`        ${x.reason}`);
  if (x.failNote) out.push(`        ${labelOf(String(x.failCategory))}: ${x.failNote}`);
  if (x.hint) out.push(`        hint: ${x.hint}`);
  // the relink gate's errors when the run stopped before its final expectations (which carry them otherwise)
  if (!(x.expectations ?? []).some((e) => e.expectation === RELINK_EXPECTATION)) for (const e of x.glPrograms?.errors ?? []) out.push(`        relink: ${e}`);
  return out;
}

/** The console line of a game on the starters' toolkit (src/ui/menu.ts) once a screen has stood a second: the screen, the window's size, the fault. */
const MENU_LINE = /^menu: on "([^"]*)" at (\d+x\d+): (.+)$/s;

/**
 * What the run's screens showed that a player could not read or press: each result's legibility warnings, taken at its shots
 * and its end, and what the game itself said of the screens in between. Each once however many scenarios saw it, with the
 * first that did. It fails nothing: a scenario that must not have it says so.
 */
function screenWarnings(results: readonly ResultText[]): string[] {
  const seen = new Map<string, { text: string; by: Set<string> }>();
  const said = (x: ResultText) => mergeWarnings([x.consoleWarnings]).filter((w) => MENU_LINE.test(w.text)).map((w) => w.text.replace(MENU_LINE, 'UI layout: $3 (at $1, $2)'));
  for (const x of results) for (const w of [...(x.legibility?.warnings ?? []), ...said(x)]) {
    const key = w.replace(/\bat [^()]*?, (\d+x\d+\))$/, '$1');
    const had = seen.get(key) ?? { text: w, by: new Set() };
    had.by.add(x.name);
    seen.set(key, had);
  }
  const lines = [...seen.values()].map(({ text, by }) => `screen warning: ${[...by][0]}: ${text}${by.size > 1 ? `, and in ${countOf(by.size - 1, 'more scenario')}` : ''}`);
  return lines.length > MAX_SCREEN_WARNINGS ? [...lines.slice(0, MAX_SCREEN_WARNINGS), `screen warning: and ${lines.length - MAX_SCREEN_WARNINGS} more (report.json: results, legibility)`] : lines;
}

/** The lines a result adds whatever its status: its warnings, the rig line, a long kit frame. */
function resultNotes(x: ResultText): string[] {
  const out: string[] = [];
  for (const w of x.warnings ?? []) out.push(`        warning: ${w}`);
  if (x.rig?.warnings) out.push(`        ${x.rig.line}`);
  // the kit's hitch ring saw a long frame (a slow step or paint, never the run's own kit calls): a note for now
  const kf = x.kitFrames;
  if (kf && (kf.worst?.ms ?? 0) >= KIT_FRAME_NOTE_MS) out.push(`        note: ${kf.line}`);
  return out;
}

/** "boss [desktop, phone], title [desktop] and 140 more": a run list by scenario, clipped to NAMES_CHARS. */
function namesText(list: ResultText[]): string {
  const by = new Map<string, string[]>();
  for (const x of list) {
    const sizes = by.get(x.name) ?? [];
    if (x.size && !sizes.includes(x.size)) sizes.push(x.size);
    by.set(x.name, sizes);
  }
  const parts = [...by].map(([n, sizes]) => (sizes.length ? `${n} [${sizes.join(', ')}]` : n));
  let text = '';
  let shown = 0;
  for (const p of parts) {
    if (shown && text.length + p.length + 2 > NAMES_CHARS) break;
    text += `${shown ? ', ' : ''}${p}`;
    shown += 1;
  }
  return shown < parts.length ? `${text} and ${parts.length - shown} more` : text;
}

/**
 * The result lines of a compact run: one PASS count line with the scenarios, each FAIL and SKIP with its words, those
 * whose words are the same (a game that fails to boot fails every scenario the same way) as one entry naming them,
 * and the warnings and notes of every result once each, with how many runs gave them.
 */
function compactResults(r: RunText): string[] {
  const lines: string[] = [];
  const passed = r.results.filter((x) => x.status === 'pass');
  if (passed.length) lines.push(`  PASS  ${countOf(passed.length, 'run')}: ${namesText(passed)}`);
  const groups = new Map<string, { x: ResultText; detail: string[]; list: ResultText[] }>();
  for (const x of r.results) {
    if (x.status === 'pass') continue;
    const head = `${markOf(x)}|${causeOf(x)}`;
    const detail = failureDetail(x);
    const key = [head, ...detail].join('\n');
    const g = groups.get(key) ?? { x, detail, list: [] };
    g.list.push(x);
    groups.set(key, g);
  }
  for (const { x, detail, list } of groups.values()) {
    if (list.length === 1) {
      const extra = [x.proves ? `proves: ${x.proves}` : null, (r.repeat ?? 1) > 1 ? `run ${x.run}` : null, x.durationMs ? `${(x.durationMs / 1000).toFixed(1)}s` : null].filter(Boolean).join(', ');
      lines.push(`  ${markOf(x)}  ${x.name}${x.size ? ` [${x.size}]` : ''}${causeOf(x)}${extra ? `  (${extra})` : ''}`);
    } else lines.push(`  ${markOf(x)}  ${list.length} runs, the same result${causeOf(x)}: ${namesText(list)}`);
    lines.push(...detail);
  }
  const notes = new Map<string, number>();
  for (const x of r.results) for (const n of new Set(resultNotes(x))) notes.set(n, (notes.get(n) ?? 0) + 1);
  const shown = [...notes].slice(0, 10);
  for (const [n, k] of shown) lines.push(k > 1 ? n.replace(/^(\s+)(\w+): /, (_: string, pad: string, kind: string) => `${pad}${kind} (${k} runs): `) : n);
  if (notes.size > shown.length) lines.push(`        and ${notes.size - shown.length} more distinct warnings and notes (report.json has each result's)`);
  return lines;
}

/**
 * A scenario run as text: the counts first and last (`head`: false when the caller prints them first itself, with its
 * commit line). Up to COMPACT_RESULTS results: a line per result between. Past it (compact): the passes as one line,
 * failures with the same words once, and each note clipped; report.json keeps every result whole.
 */
export function formatScenarioRun(r: RunText, cwd: string, { head = true }: { head?: boolean } = {}): string {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  if (r.unchanged) {
    return [`scenarios: unchanged since ${r.since} (${r.passed} passed then${r.lastReport ? `; ${r.lastReport}` : ''})`, ...r.notes.map((n) => `note: ${n}`), verdictLine(r)].join('\n');
  }
  const compact = compactRun(r);
  const repeat = r.repeat ?? 1;
  const lines: string[] = head ? [verdictLine(r)] : [];
  lines.push(`scenarios${r.target ? ` on ${r.target.url} (${r.target.kind})` : ''}${repeat > 1 ? `, ${repeat} runs` : ''}${compact ? ` (${r.results.length} results: passes counted, failures with the same words once)` : ''}`);
  const pwLine = playwrightLine(r.playwright);
  if (pwLine) lines.push(pwLine);
  if (compact) lines.push(...compactResults(r));
  else {
    for (const x of r.results) {
      const extra = [x.proves ? `proves: ${x.proves}` : null, repeat > 1 ? `run ${x.run}` : null, x.durationMs ? `${(x.durationMs / 1000).toFixed(1)}s` : null].filter(Boolean).join(', ');
      lines.push(`  ${markOf(x)}  ${x.name}${x.size ? ` [${x.size}]` : ''}${causeOf(x)}${extra ? `  (${extra})` : ''}`);
      if (x.status !== 'pass') lines.push(...failureDetail(x));
      lines.push(...resultNotes(x));
    }
  }
  // capture warnings once each (several scenarios on one canvas say the same thing)
  const capWarn = [...new Set(r.results.flatMap((x) => x.capture?.warnings ?? []))];
  for (const w of capWarn.slice(0, 5)) lines.push(`capture warning: ${w}`);
  lines.push(...screenWarnings(r.results));
  const warn = warningsLine(mergeWarnings(r.results.map((x) => x.consoleWarnings)).filter((w) => !MENU_LINE.test(w.text)));
  if (warn) lines.push(warn);
  if (repeat > 1) {
    const byName = new Map<string, { pass: number; n: number }>();
    for (const x of r.results) {
      const key = x.size ? `${x.name} [${x.size}]` : x.name;
      const t = byName.get(key) ?? { pass: 0, n: 0 };
      t.n += 1;
      if (x.status === 'pass') t.pass += 1;
      byName.set(key, t);
    }
    // compact: only the scenarios that did not pass every run
    const rows = [...byName].filter(([, t]) => !compact || t.pass < t.n);
    if (rows.length || !compact) lines.push(`per scenario${compact ? ' (not passing every run)' : ''}: ` + rows.map(([n, t]) => `${n} ${t.pass}/${t.n}`).join(', '));
  }
  lines.push(...gpuCheckLines(r.gpuCheck, cwd));
  for (const n of r.notes) lines.push(`note: ${compact && n.length > NOTE_CHARS ? `${n.slice(0, NOTE_CHARS)}… (the whole note: report.json notes)` : n}`);
  const tl = timingsLine(r.timings);
  if (tl) lines.push(tl);
  lines.push(verdictLine(r));
  const envSkips = r.skippedBy?.environment ?? 0;
  if (r.unproven?.length) lines.push(`owed: ${someOf(r.unproven, 10)}: pixelriver scenario run --changed runs ${r.unproven.length === 1 ? 'it' : 'them'} again (when the machine is quieter). Until then a commit that closes no milestone may go in with ${r.unproven.length === 1 ? 'it' : 'them'} listed as not proven.`);
  else if (r.failed === 0 && r.skipped > 0 && Object.keys(r.skippedBy ?? {}).every((k) => k === 'environment')) {
    // the staged snapshot's dev server never listened on its port (staged-gate.mts unservedRefusal): no machine fault a
    // "gate skipped" commit could note, the gate stays red until the dev server reads PORT
    if (r.snapshotUnserved) lines.push(`Only environment skips, because the staged snapshot's dev server never answered on port ${r.snapshotUnserved.port}: the gate stays red and this is no "gate skipped" commit; make the dev server listen on PORT when it is set (the line above), then run the same command again.`);
    else lines.push('Only environment skips: not game failures, but not green either: fix the machine (Chromium, port, dev server); until then a commit may say "gate skipped: <reason>". Never commit over a FAIL.');
  } else if (envSkips > 0) {
    lines.push(`${envSkips} environment skip${envSkips === 1 ? ': not a game failure' : 's: not game failures'} (the machine or the dev server), but the run is still not green.`);
  }
  if (r.outDir === null) throw new Error('a scenario run report without its run folder');
  lines.push(`report: ${rel(path.join(r.outDir, 'report.json'))}`);
  return lines.join('\n');
}

/**
 * One note for the hot reloads kit runs held back (installHmrFreeze in hmr-freeze.mjs: a run keeps the code it
 * loaded): the runs tested the code they loaded, not those edits. `held`: each run's hotReloadsHeld (or nothing); null when none.
 */
export function hotReloadNote(held: Array<HeldReloads | null | undefined>, what: 'scenario' | 'script') {
  const runs = held.filter((h): h is HeldReloads => h != null && h.messages > 0);
  if (!runs.length) return null;
  const files = [...new Set(runs.flatMap((h) => h.files ?? []))];
  const who = what === 'scenario' ? `${runs.length} scenario run${runs.length === 1 ? '' : 's'}` : 'the run';
  const errors = runs.reduce((n, h) => n + (h.errors ?? 0), 0);
  const failed = errors ? `${files.length ? '; ' : ' ('}${errors} of them ${errors === 1 ? 'an error' : 'errors'} from a save that did not compile, kept off the page)` : files.length ? ')' : '';
  return `the dev server sent ${countOf(runs.reduce((n, h) => n + h.messages, 0), 'hot reload')} during ${who}${files.length ? ` (${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''} changed` : ''}${failed}: held back, so ${what === 'scenario' ? 'they' : 'it'} tested the code loaded at the start; run again to test those edits`;
}

/** A script file's path from the project root (posix), or its absolute path when it is outside the project. */
export function scriptKeyOf(projectRoot: string, abs: string) {
  const rel = toPosix(path.relative(projectRoot, abs));
  return rel && !rel.startsWith('../') && !path.isAbsolute(rel) ? rel : toPosix(abs);
}

/** A script file's content hash (line ends normalized), or null when it cannot be read. */
export function scriptHashOf(abs: string) {
  try {
    return createHash('sha256').update(readFileSync(abs, 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

/** One size's run of a playtest script (kit-driver runScript's answer). */
type SizeRun = Awaited<ReturnType<typeof runScript>>;

/**
 * What a script report takes from its runs, one per size (runScriptFile): the first size's steps, final state and page
 * records at the top (formatScript reads them there), `ok` when every size passed, every size's warnings, screenshots
 * and CSS filters over the canvas (`canvasFilters`, read where a page ran out of time), `durationMs` the whole run's
 * (the sizes run one after another: never the first size's alone), and with `sized` (--sizes or the script's sizes)
 * each size's own block under `sizes`, its own durationMs and canvasFilters among them.
 */
export function mergeScriptRuns(runs: readonly SizeRun[], viewports: ReadonlyArray<Parameters<typeof sizeRecord>[0]>, { sized, durationMs }: { sized: boolean; durationMs: number }) {
  // every size's filters, each once (the first size's are among them, so none of its own is left at the top)
  const canvasFilters = mergeCanvasFilters(...runs.map((r) => r.canvasFilters));
  return {
    ...runs[0],
    ok: runs.every((r) => r.ok),
    // every size's warnings, counted together
    consoleWarnings: mergeWarnings(runs.map((r) => r.consoleWarnings)),
    screenshots: runs.flatMap((r) => r.screenshots),
    ...(canvasFilters.length ? { canvasFilters } : {}),
    durationMs,
    ...(sized
      ? {
          sizes: runs.map((r, i) => ({
            size: sizeRecord(viewports[i]), ok: r.ok, ...(r.error ? { error: r.error } : {}), failedSteps: r.failedSteps, steps: r.steps, final: r.final, pageErrors: r.pageErrors, consoleErrors: r.consoleErrors, consoleWarnings: r.consoleWarnings, failedRequests: r.failedRequests, audio: r.audio,
            ...(r.resizes ? { resizes: r.resizes } : {}), ...(r.legibility ? { legibility: r.legibility } : {}), ...(r.uiSystem ? { uiSystem: r.uiSystem } : {}), ...(r.capture ? { capture: r.capture } : {}), ...(r.captureStalled ? { captureStalled: r.captureStalled } : {}),
            ...(r.cutAt ? { cutAt: r.cutAt } : {}),
            ...(r.canvasFilters ? { canvasFilters: r.canvasFilters } : {}), screenshots: r.screenshots, durationMs: r.durationMs,
          })),
        }
      : {}),
  };
}

/**
 * `pixelriver playtest script <file.json>`: one browser launch, one fresh page per size, the steps in order.
 * `sizes` (flag) or the script's "sizes" runs it once per size (screenshots <name>-<size>.png); `prod` runs it on the
 * production build without the kit; `sheet` writes a contact sheet; `audioCoverage` compares the audio that played
 * with the shipped audio files and the game's named sounds. Each run (and size) also reports `legibility`, `uiSystem` and
 * `resizes` when a viewport step changed the page's size. In kit mode the first size runs once more on the machine's
 * GPU (SwiftShader under PIXELRIVER_PLAYTEST_GPU=1, whose run is on the GPU; `gpuCheck`, `launchGpu` as runScenarioSuite
 * takes them): a screenshot that goes blank on the GPU, still blank when taken again, or steps that fail only there make
 * `ok` false.
 * `limit` (--max-seconds, playtest.mts TimeLimit): at its `stopAt` the run stops itself. The wait for another run's
 * build lock, the build, the dev server's start and the browser launches get only the time left; no size starts past
 * it, a size still running is cut between or under a step (kit-driver runScript `cutAt`: the steps it ran stay in the
 * report, the rest are not checked), and the GPU check's run or retake still running is cut. The report's `timeLimit`
 * (scriptTimeLimit) names what was cut, never passed, and `ok` is false. Cut before any step ran: no report.json, and
 * a CliError with TIME_LIMIT_EXIT.
 */
/** A parsed playtest script (scenario-spec.mts parseScript), as the script runner reads it. */
type Script = { steps: Array<{ kind: string } & Record<string, unknown>>; seed?: number; sizes?: string[]; name?: string };

/** Does parseScript's answer have the fields the script runner reads (it always does: parseScript validates them)? */
const isScript = (v: unknown): v is Script => isFields(v) && Array.isArray(v.steps) && v.steps.every((st: unknown) => isFields(st) && typeof st.kind === 'string')
  && (v.seed === undefined || typeof v.seed === 'number') && (v.name === undefined || typeof v.name === 'string')
  && (v.sizes === undefined || (Array.isArray(v.sizes) && v.sizes.every((x: unknown) => typeof x === 'string')));

export async function runScriptFile(opts: {
    cwd: string; file: string; env?: Record<string, string | undefined>; now?: Date; dir?: string; prod?: boolean; sizes?: string; seed?: number;
    out?: string; url?: string; cmd?: string; port?: number; preview?: boolean; reuseBuild?: boolean; sheet?: boolean; audioCoverage?: boolean;
    gpuCheck?: boolean | 'auto' | 'off' | 'gpu-run' | 'test'; resolvePlaywright?: (dir: string, o: { game: boolean }) => ReturnType<typeof resolvePlaywright>;
    launchGpu?: NonNullable<Parameters<typeof withGpuBrowser>[3]>['launch'];
    /** The other test-browser Chromium processes running, read when a screenshot stalled (pool.mts chromiumProcesses; tests pass their own). */
    chromiumCount?: () => Promise<number | null>;
    limit?: TimeLimit | null;
  }) {
  // the whole run's time (report.json durationMs), every size's run and the setup around them
  const started = Date.now();
  const limit = opts.limit ?? null;
  const stopAt = limit?.stopAt ?? null;
  const over = () => stopAt !== null && Date.now() >= stopAt;
  // a run the limit stopped before any step ran checked nothing: no report
  const noStep = (when: string) => (limit ? nothingChecked(limit, when, { what: 'step', fewer: 'fewer sizes or a shorter script' }) : null);
  const { cwd, file, env = process.env, now = new Date() } = opts;
  const projectRoot = findProjectRoot(cwd);
  if (!opts.prod && isBabylonLiteGame(projectRoot, opts.dir ? path.resolve(cwd, opts.dir) : projectRoot)) throw new CliError(BABYLON_LITE_NA, 1, { kit: KIT_NA_BABYLON });
  const abs = path.resolve(cwd, file);
  if (!existsSync(abs)) throw new CliError(`Script not found: ${abs}`, 1);
  let script: Script;
  try {
    const parsed: unknown = parseScript(parseJsonText(readFileSync(abs, 'utf8'), toPosix(path.relative(cwd, abs)) || abs));
    if (!isScript(parsed)) throw new Error(`${abs}: parseScript gave a script without its steps`);
    script = parsed;
  } catch (err) {
    if (err instanceof SpecError) throw new CliError(`Invalid script: ${err.message}`, 2);
    throw err;
  }
  let sizes: ReturnType<typeof parseSizes> | null = null;
  const project = projectOrNull(projectRoot);
  try {
    sizes = opts.sizes ? parseSizes(opts.sizes, { project }) : script.sizes ? parseSizes(script.sizes, { project }) : null;
  } catch (err) {
    if (err instanceof SizeError) throw new CliError(`--sizes: ${err.message}`, 2);
    throw err;
  }
  const root = opts.dir ? path.resolve(cwd, opts.dir) : projectRoot;
  // a script that stages its cast on a kit copy older than stage() would fail at that step: say so before any browser
  const kitRefusal = opts.prod ? null : stageKitRefusal(root, stagesCast(script) ? [toPosix(path.relative(cwd, abs)) || abs] : []);
  if (kitRefusal) throw kitRefusal;
  const pw = resolvePw(root, opts.resolvePlaywright);
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  const outDir = makeRunDir({ out: opts.out, cwd, now, kind: 'playtest' });
  let target: Awaited<ReturnType<typeof resolveKitTarget>>;
  try {
    target = await resolveKitTarget({ cwd, dir: opts.dir, url: opts.url, cmd: opts.cmd, port: opts.port, preview: opts.preview, prod: opts.prod, reuseBuild: opts.reuseBuild, env, stopAt });
  } catch (err) {
    // the build or the dev server ran out of the time the limit left: the limit stopped it, whatever its own error says
    const refusal = over() ? noStep(`before the game was ready to play (${String(messageOf(err) ?? err).split('\n')[0]})`) : null;
    throw refusal ?? err;
  }
  // a preview build or static folder: nothing but the game reloads its pages
  const staticBuild = servesFiles(target);
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
  const runs: Array<Awaited<ReturnType<typeof runScript>>> = [];
  let renderer: Awaited<ReturnType<typeof probeRenderer>> | null = null;
  const viewports = sizes ?? [DEFAULT_VIEWPORT];
  // the sizes that ran (`runs` in order), the sizes the limit kept from starting, and whether it cut the GPU check (an
  // object: the retake below sets it)
  const ranSizes: Array<(typeof viewports)[number]> = [];
  const cutSizes: string[] = [];
  const gpuCut = { byLimit: false, launchCapped: false };
  // "the --max-seconds 100 limit": only a run with a limit cuts anything, so a cut without one is a bug
  const byLimit = () => {
    if (!limit) throw new Error('the script run was cut without a --max-seconds limit');
    return `the --max-seconds ${limit.maxSeconds} limit`;
  };
  const seed = opts.seed ?? script.seed ?? 1;
  const readyMs = startLimit(projectRoot, gpuWanted(env));
  // the GPU check (gpu-check.mts): the first size again in an extra browser (the GPU; SwiftShader under
  // PIXELRIVER_PLAYTEST_GPU=1), beside the run
  const gpuMode = resolveGpuCheckMode(opts.gpuCheck, env);
  const side = checkSide(gpuMode);
  let gpuCheck: GpuCheckReport | null = gpuCheckSkipped(gpuMode);
  // parseScript gives every screenshot step a string name (scenario-spec.mts); the check only types it
  const shotNames = script.steps.filter((st) => st.kind === 'screenshot').map((st) => (typeof st.name === 'string' ? st.name : undefined));
  const gpuSuffix = (suffix: string) => `${sizes ? `-${viewports[0].id}` : ''}${suffix}`;
  // from a wall-time step (resume, dilate) on, the renderers run different game time: the extra run stops before it
  const wall = wallTimeFrom(script);
  const gpuScript = wall ? { ...script, steps: script.steps.slice(0, wall.step) } : script;
  let gpuJob: ReturnType<typeof withGpuBrowser> | null = null;
  let gpuRun: Awaited<ReturnType<typeof withGpuBrowser>> | null = null;
  try {
    try {
      try {
        browser = await launchBrowser(pw, root, stopAt === null ? {} : { timeoutMs: untilStop(BROWSER_LAUNCH_MS, stopAt) });
      } catch (err) {
        // a launch that ran out of the time the limit left: the limit stopped it, whatever the launch error says
        const refusal = over() ? noStep(`before the browser started (${String(messageOf(err) ?? err).split('\n')[0]})`) : null;
        throw refusal ?? err;
      }
      if (gpuChecking(gpuMode) && opts.prod) gpuCheck = { status: 'not-run', why: "production scripts run the game's own loop: pixelriver playtest checks the production build" };
      else if (gpuChecking(gpuMode) && !shotNames.length) gpuCheck = { status: 'not-run', why: 'the script takes no screenshot' };
      else if (gpuChecking(gpuMode) && wall && !wall.shots) gpuCheck = { status: 'not-run', why: `"${wall.kind}" (step ${wall.step}) runs the game on wall time before the first screenshot, so the two renderers reach different states` };
      else if (gpuChecking(gpuMode)) {
        const dir = path.join(outDir, side.dir);
        const replay = (b: Parameters<Parameters<typeof withGpuBrowser>[2]>[0]) => {
          mkdirSync(dir, { recursive: true });
          return runScript(b, target.url, gpuScript, { outDir: dir, seed, viewport: viewports[0], shotSuffix: gpuSuffix(side.suffix), staticBuild, root, stopAt, readyMs });
        };
        const gpuTimeout = untilStop(GPU_LAUNCH_TIMEOUT_MS, stopAt);
        gpuCut.launchCapped = gpuTimeout < GPU_LAUNCH_TIMEOUT_MS;
        gpuJob = withGpuBrowser(pw.chromium, { ...launchOptions('webgl', { gpu: !side.reverse }), timeout: gpuTimeout }, replay, { launch: opts.launchGpu, reverse: side.reverse, dir: root });
      }
      for (const vp of viewports) {
        // past the limit (a size it cut says so even when the clock reads a millisecond short) no size starts: each is
        // named as cut, and the rest runs it
        if (over() || runs.some((r) => r.cutAt)) {
          cutSizes.push(vp.id);
          continue;
        }
        runs.push(await runScript(browser, target.url, script, { outDir, seed, viewport: vp, shotSuffix: sizes ? `-${vp.id}` : '', prod: opts.prod, staticBuild, root, stopAt, readyMs }));
        ranSizes.push(vp);
      }
      renderer = await probeRenderer(browser);
    } finally {
      if (browser) await browser.close().catch(() => {});
      if (gpuJob) gpuRun = await gpuJob;
    }
    // the GPU run the limit cut (or its launch, cut short by the limit, that did not start), or the first size it is
    // compared with cut: nothing to compare, and the rest runs the check with the first size
    if (limit && gpuRun && (gpuRun.value?.cutAt || (gpuCut.launchCapped && !gpuRun.value && !gpuRun.noHardware && over()) || !runs[0] || runs[0].cutAt)) gpuCut.byLimit = true;
    // compared (and a blank-looking shot retaken) while the server is still up
    if (gpuRun && runs[0] && !gpuCut.byLimit) {
      // the retake: each shot looked at over wall time against the reference run's (SwiftShader's) up to its own time
      // there (kit-driver retakeLooks); inputs paced too only for steps that failed only on the GPU
      const retake = ({ ref, inputs }: { ref: ScriptRun | undefined; inputs: boolean }) => (b: Parameters<Parameters<typeof withGpuBrowser>[2]>[0]) => {
        mkdirSync(path.join(outDir, 'gpu'), { recursive: true });
        const looks = lookJudge(ref?.screenshots, { limit: wall ? wall.shots : Infinity });
        return runScript(b, target.url, gpuScript, { outDir: path.join(outDir, 'gpu'), seed, viewport: viewports[0], shotSuffix: gpuSuffix('-gpu-retake'), shotSettleMs: RETAKE_SETTLE_MS, inputSettleMs: inputs ? RETAKE_SETTLE_MS : 0, paceTo: paceOf(ref), looks, staticBuild, root, stopAt, readyMs });
      };
      // past the limit no retake starts, and one the limit cut decides nothing: either cuts the check
      const retakeRun = async (o: { ref: ScriptRun | undefined; inputs: boolean }) => {
        if (over()) {
          gpuCut.byLimit = true;
          return { why: `cut by ${byLimit()}` };
        }
        const r = await withGpuBrowser(pw.chromium, { ...launchOptions('webgl', { gpu: true }), timeout: untilStop(GPU_LAUNCH_TIMEOUT_MS, stopAt) }, retake(o), { launch: opts.launchGpu, dir: root });
        if (r.value?.cutAt || (!r.value && over())) gpuCut.byLimit = true;
        return r;
      };
      gpuCheck = await scriptGpuCheck(side.reverse ? onMainGpu(gpuRun, renderer) : gpuRun, runs, { shotNames, reverse: side.reverse, wall, retake: retakeRun });
    }
    if (gpuCut.byLimit) gpuCheck = { status: 'not-run', why: `cut by ${byLimit()}` };
  } finally {
    await target.stop().catch(() => {});
  }
  // stopped before any step ran: nothing was checked
  const noStepRan = noStep(`before ${sizes ? andList(viewports.map((v) => v.id)) : 'the script'} ran a step`);
  if (noStepRan && (cutSizes.length || runs.some((r) => r.cutAt)) && !runs.some((r) => r.steps.length || r.error)) throw noStepRan;
  // a screenshot that stalled names the other test-browser Chromium processes running (this run's browsers are closed
  // by now): best effort, left out when the process list cannot be read
  if (runs.some((r) => r.captureStalled)) {
    const chromium = await (opts.chromiumCount ?? chromiumProcesses)().catch(() => null);
    if (typeof chromium === 'number') for (const r of runs) if (r.captureStalled) Object.assign(r.captureStalled, { chromium });
  }
  const merged = mergeScriptRuns(runs, ranSizes, { sized: Boolean(sizes), durationMs: Date.now() - started });
  const screenshots = merged.screenshots;
  const timeLimit = limit ? scriptTimeLimit(limit, { sized: Boolean(sizes), first: viewports[0].id, cutSizes, cutRuns: runs.flatMap((r, i) => (r.cutAt ? [{ size: ranSizes[i].id, ...r.cutAt }] : [])), gpu: gpuCut.byLimit }) : null;
  const made = {
    script: toPosix(path.relative(cwd, abs)) || abs,
    // the done gate matches script runs by these (doneGateReports): the path from the project root, whatever folder it
    // ran from, and the content, so a renamed script still clears its own older GPU failure
    scriptKey: scriptKeyOf(projectRoot, abs),
    scriptHash: scriptHashOf(abs),
    ...(script.name ? { name: script.name } : {}),
    target: targetRecord(target),
    notes: [...target.notes, ...orientationNotes(project, sizes ?? [])],
    ...merged,
    // a shot that goes blank on the GPU makes the run NOT ok (exit 1), with every step succeeded; what the limit cut was
    // not checked, so never ok
    ok: merged.ok && gpuCheck?.status !== 'failed' && !timeLimit?.reached,
    renderer: renderer ? { ...renderer, capture: opts.prod ? 'native game loop (production build, no kit)' : 'kit-stepped: the kit paints one frame per tick call, not the game\'s own loop' } : null,
    ...(gpuCheck ? { gpuCheck } : {}),
    ...(timeLimit ? { timeLimit } : {}),
    outDir,
  };
  // what the audio coverage and the contact sheet add after it
  const report: typeof made & { audioCoverage?: ReturnType<typeof coverageReport>; sheet?: string } = made;
  const heldNote = hotReloadNote(runs.map((r) => r.hotReloadsHeld), 'script');
  if (heldNote) report.notes.push(heldNote);
  if (opts.audioCoverage) {
    const shipped = shippedAudio({ servedDir: target.servedDir ?? null, projectDir: target.projectDir ?? root });
    const from = isFields(target.build) && typeof target.build.from === 'string' ? target.build.from : null;
    if (shipped && target.build) shipped.source = from ?? (target.kind === 'preview-build' ? 'the preview build' : shipped.source);
    // shipped files and the game's named code-made sounds, merged across sizes
    report.audioCoverage = coverageReport({ shipped, blocks: runs.map((r) => r.audio), error: 'no local game folder to list shipped audio from' });
    if (timeLimit?.reached) report.notes.push(`audio coverage: ${byLimit()} cut the run, so a file the steps or sizes it cut would have played may be listed as never played`);
  }
  if (opts.sheet && screenshots.length) {
    try {
      const out = path.join(outDir, 'sheet.png');
      report.sheet = (sizes ? writeSheet({ out, ...gridBySize(screenshots, ranSizes.map((v) => v.id)) }) : writeSheet({ out, files: screenshots })).out;
    } catch (err) {
      report.notes.push(`sheet: not written (${String(messageOf(err) ?? err).split('\n')[0]})`);
    }
  }
  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

/** A step's result as its line reads it (kit-driver runScript `steps`): each kind sets its own fields. */
type StepText = {
  i: number; step: string; kind: string; ok: boolean; error?: string; hit?: unknown; frames?: number; firedEvent?: { name: string; frame: number };
  clock?: { frame: number; mode?: string } | null; heldMs?: number; via?: string; x?: number; y?: number; waitedMs?: number; blurred?: string; url?: string;
  storage?: unknown; file?: string; path?: string; value?: unknown; state?: unknown; expectations?: Array<{ expectation: string; ok: boolean; observed?: unknown }>;
  from?: unknown; to?: unknown; inner?: { width: number; height: number }; note?: string; dragFrames?: number; tookMs?: number; moves?: number;
  pad?: { connected?: boolean; pressed?: string[]; axes?: number[] }; pressed?: string[]; held?: boolean; audio?: { contexts?: string[]; signal?: string };
  verdict?: string; pausedClock?: boolean; resumed?: boolean; heldClock?: boolean;
  /** The CSS filters over the canvas the page showed when this step ran out of time on it (runScript reads them). */
  canvasFilters?: unknown;
};

/** A drag end's point, "(x, y)". */
const pointText = (p: unknown) => {
  const q: Record<string, unknown> = isFields(p) ? p : {};
  return `(${q.x}, ${q.y})`;
};

function brief(s: StepText) {
  if (!s.ok) return `FAILED: ${s.error}`;
  switch (s.kind) {
    case 'watch': return `${s.hit ? 'hit' : 'no hit'} after ${countOf(Number(s.frames), 'frame')}${s.firedEvent ? ` (${s.firedEvent.name} at frame ${s.firedEvent.frame})` : ''}${s.clock ? ` → frame ${s.clock.frame}` : ''}`;
    case 'tick':
    case 'keys': return `${s.clock ? `→ frame ${s.clock.frame}` : s.heldMs !== undefined ? `held ${s.heldMs} ms` : 'ok'}${s.resumed ? ', clock running again' : ''}`;
    case 'click':
    case 'tap': return `${s.via} at (${s.x}, ${s.y}) on ${s.hit}${s.clock ? ` → frame ${s.clock.frame}` : s.waitedMs ? `, then ${s.waitedMs} ms` : ''}${s.resumed ? ', clock running again' : ''}`;
    case 'blur': return s.blurred ? `unfocused ${s.blurred}` : 'nothing was focused';
    case 'reload':
    case 'goto': return `loaded ${s.url}`;
    case 'wait': return `waited ${s.waitedMs} ms${s.pausedClock ? ' with the game clock paused: the game did not advance' : ''}`;
    case 'storage': return JSON.stringify(s.storage ?? {}).slice(0, 300);
    case 'screenshot': return `${s.file}${s.heldClock ? ' (the game clock paused for the readback, then running again)' : ''}`;
    case 'state': return s.path ? `${s.path} = ${JSON.stringify(s.value)}` : JSON.stringify((isFields(s.state) ? s.state.game : undefined) ?? null).slice(0, 200);
    case 'expect': return `${countOf((s.expectations ?? []).length, 'expectation')} met`;
    case 'viewport': return `${s.from} -> ${s.to}${s.inner ? ` (the page is ${s.inner.width}x${s.inner.height})` : ''}${s.clock ? ` → frame ${s.clock.frame}` : ''}${s.note ? `; ${s.note}` : ''}`;
    case 'drag': {
      const at = pointText;
      // with the kit the drag ran on game time (frames); without it, on wall time
      const over = s.dragFrames !== undefined ? `over ${countOf(s.dragFrames, 'frame')}` : `in ${s.tookMs} ms`;
      return `${s.via} drag ${at(s.from)} -> ${at(s.to)}, ${s.moves} moves ${over}${s.clock ? ` → frame ${s.clock.frame}` : ''}${s.note ? `; ${s.note}` : ''}`;
    }
    case 'pad': {
      const p = s.pad ?? {};
      const held = p.connected === false ? 'pad disconnected' : `pad: ${p.pressed?.length ? `${p.pressed.join('+')} held` : 'no button held'}${p.axes && (p.axes[0] || p.axes[1]) ? `, stick (${p.axes.join(', ')})` : ''}`;
      return `${s.pressed ? `tapped ${s.pressed.join(', ')}; ` : ''}${held}${s.clock ? ` → frame ${s.clock.frame}` : s.waitedMs ? `, then ${s.waitedMs} ms` : ''}`;
    }
    case 'pointer': return `${s.via} ${s.held ? 'held down' : `released after ${s.heldMs} ms`} at (${s.x}, ${s.y})${s.hit ? ` on ${s.hit}` : ''}${s.clock ? ` → frame ${s.clock.frame}` : s.waitedMs ? `, then ${s.waitedMs} ms` : ''}`;
    case 'visibility': {
      const a = s.audio;
      const detail = [a?.contexts?.length ? `AudioContext ${a.contexts.join(', ')}` : null, a?.signal ? `<html data-music> ${a.signal}` : null].filter(Boolean).join('; ');
      return `${s.verdict ?? `tab ${s.state}`}${detail ? ` (${detail})` : ''}${s.note ? `; ${s.note}` : ''}`;
    }
    default: return s.clock ? `ok (frame ${s.clock.frame}, ${s.clock.mode})` : 'ok';
  }
}

/**
 * One line per step (and one per unmet expectation). The CSS filters a page showed when a step ran out of time on it
 * are named on the first such step's line, unless the run's stall line names filters already (captureStalledText).
 */
function stepLines(r: { steps: StepText[]; captureStalled?: CaptureStalled }, rel: (f: string) => string) {
  const lines: string[] = [];
  let named = Boolean(canvasFiltersOf(r.captureStalled?.canvasFilters)?.length);
  for (const s of r.steps) {
    const filters = named ? [] : (canvasFiltersOf(s.canvasFilters) ?? []);
    if (filters.length) named = true;
    const cost = filters.length ? `; ${pageCostText(filters)}` : '';
    lines.push(`  ${String(s.i).padStart(3)} ${s.step}: ${brief(s.kind === 'screenshot' && s.ok && s.file !== undefined ? { ...s, file: rel(s.file) } : s)}${cost}`);
    if (s.kind === 'expect' && !s.ok) for (const e of (s.expectations ?? []).filter((x) => !x.ok)) lines.push(`        x ${e.expectation}  ->  ${e.observed}`);
  }
  return lines;
}

/** A script run's final state as its line reads it. */
type FinalText = { stale?: boolean; note?: string; clock?: { frame?: number; mode?: string }; objectives?: Array<{ id: string; done?: boolean }>; errors?: { total?: number } };

function finalLine(f: FinalText | null | undefined) {
  if (!f) return null;
  const head = f.stale ? 'final (stale: the last state a step read)' : 'final';
  return `${head}: frame ${f.clock?.frame ?? '?'} (${f.clock?.mode ?? '?'}), objectives: ${(f.objectives ?? []).map((o) => `${o.id}${o.done ? ' ✓' : ' ✗'}`).join(', ') || 'none'}, uncaught errors: ${f.errors?.total ?? 0}`;
}

/**
 * A script run that stopped at a screenshot that timed out (kit-driver runScript): the step, its error, the steps not
 * run, the CSS filters over the canvas the stalled page showed (`canvasFilters`, playtest.mts readCanvasFilters, read
 * before the page closed), and the other test-browser Chromium processes running when the script ended (`chromium`,
 * runScriptFile: best effort).
 */
type CaptureStalled = { step: number; error: string; skipped: string[]; chromium?: number; canvasFilters?: unknown };

/**
 * "step 3's screenshot timed out (screenshot timed out after 30 s): the renderer was starved (a busy machine, or a heavy
 * page on SwiftShader; 93 other headless Chromium processes running), so the run stopped there and 4 steps after it
 * were not run; ...": one line for a run that stopped at a stalled capture. When the page showed CSS filters over its
 * canvas, they are named as the likely cost instead of the machine, and a rerun alone is not the advice: a filter
 * stalls the size alone too.
 */
export function captureStalledText(c: CaptureStalled) {
  const rest = c.skipped.length ? `, so the run stopped there and the ${c.skipped.length} step${c.skipped.length === 1 ? '' : 's'} after it did not run` : '';
  const filters = canvasFiltersOf(c.canvasFilters) ?? [];
  const counted = chromiumCountText(c.chromium);
  if (filters.length) return `step ${c.step}'s screenshot timed out (${c.error}): the renderer was starved${counted ? ` (${counted})` : ''}${rest}; ${pageCostText(filters)}, or measure the frame cost with pixelriver perf probe`;
  return `step ${c.step}'s screenshot timed out (${c.error}): the renderer was starved (a busy machine, or a heavy page on SwiftShader${chromiumText(c.chromium)})${rest}; the page loaded, so this is no game failure by itself: rerun this size alone, or measure the frame cost with pixelriver perf probe`;
}

/** Where the --max-seconds limit cut a script run (kit-driver runScript `cutAt`): the step, the steps not run. */
type CutAt = { step: number; skipped: string[] };

/**
 * A script run's --max-seconds limit in its report (report.json `timeLimit`, the shape playtest.mts timeLimitRecord
 * gives a playtest, which doneBlockers reads): `reached` when it cut anything; `cut` what did not run to its end, never
 * passed ("desktop from step 4", "the script from step 4" without sizes, "desktop's end" when only the final state was
 * not read, a size that never started, "the GPU check"); `steps` each run cut mid-script (its size, the step, the steps
 * not run); `rest` the --sizes that runs the rest (a size cut mid-script runs again whole, as a script starts on a fresh
 * page; only the GPU check cut: the first size, which it runs with), none without sizes (the script runs again whole).
 */
export function scriptTimeLimit(limit: TimeLimit, { sized, first, cutSizes, cutRuns, gpu }: { sized: boolean; first: string; cutSizes: string[]; cutRuns: Array<CutAt & { size: string }>; gpu: boolean }) {
  const runName = (c: CutAt & { size: string }) => {
    const who = sized ? c.size : 'the script';
    return c.skipped.length ? `${who} from step ${c.step}` : `${sized ? `${c.size}'s` : "the script's"} end (its final state)`;
  };
  const names = [...cutRuns.map(runName), ...cutSizes, ...(gpu ? ['the GPU check'] : [])];
  const sizes = [...cutRuns.map((c) => c.size), ...cutSizes];
  return {
    maxSeconds: limit.maxSeconds,
    reached: names.length > 0,
    cut: names,
    ...(cutRuns.length ? { steps: cutRuns } : {}),
    ...(sized && names.length ? { rest: (sizes.length ? sizes : [first]).join(',') } : {}),
  };
}

/** "the --max-seconds limit cut it at step 4: 6 steps from there did not run (not checked, never passed)". */
const cutStepsText = (c: CutAt, who: string) => `the --max-seconds limit cut ${who} at step ${c.step}: ${c.skipped.length ? `${countOf(c.skipped.length, 'step')} from there did not run` : 'its final state was not read'} (not checked, never passed)`;

/**
 * Did a script run fail in what it ran: the script could not run, a step that ran failed (a size's or, without sizes,
 * the run's), or the GPU check failed? A run its --max-seconds limit cut and that failed in none of these exits
 * TIME_LIMIT_EXIT, not 1 (commands/playtest.mts).
 */
export function scriptFailed(r: { error?: string; failedSteps: number[]; sizes?: Array<{ error?: string; failedSteps: number[] }>; gpuCheck?: { status?: string } | null }) {
  if (r.error || r.gpuCheck?.status === 'failed') return true;
  return r.sizes ? r.sizes.some((s) => Boolean(s.error) || s.failedSteps.length > 0) : r.failedSteps.length > 0;
}

/**
 * The last line of a script run its --max-seconds limit cut: what did not run to its end (never passed) and how to run
 * the rest (--sizes, the build kept with --reuse-build; without sizes, the whole script with more time); null for any
 * other run.
 */
export function scriptTimeLimitLine(r: Pick<ScriptText, 'timeLimit' | 'target'>) {
  const t = r.timeLimit;
  if (!t?.reached) return null;
  const how = t.rest ? `run the rest: the same command with --sizes ${t.rest}${r.target.build ? ' --reuse-build' : ''}` : `run it again with a larger --max-seconds${r.target.build ? ' (and --reuse-build)' : ''}`;
  return `${timeLimitReason(t)}; ${how}`;
}

/** What a playtest script run's text reads of its report (runScriptFile). */
type ScriptText = {
  script: string; target: { url: string; kind: string; build?: unknown }; mode?: string; seed?: number; outDir: string; ok: boolean; error?: string;
  sizes?: Array<{ size: Parameters<typeof sizeText>[0]; ok: boolean; error?: string; failedSteps: number[]; steps: StepText[]; legibility?: Parameters<typeof legibilityLines>[0]; uiSystem?: Parameters<typeof uiSystemLines>[0]; capture?: Parameters<typeof captureLines>[0]; captureStalled?: CaptureStalled; cutAt?: CutAt }>;
  steps: StepText[]; failedSteps: number[]; captureStalled?: CaptureStalled; cutAt?: CutAt; final?: FinalText | null; audio?: Parameters<typeof audioLine>[0]; audioCoverage?: ReturnType<typeof coverageReport>;
  legibility?: Parameters<typeof legibilityLines>[0]; uiSystem?: Parameters<typeof uiSystemLines>[0]; renderer?: (RendererInfo & { capture?: string }) | null; capture?: Parameters<typeof captureLines>[0];
  gpuCheck?: GpuCheckReport | null;
  pageErrors: string[]; consoleErrors?: string[]; consoleWarnings?: WarningList; notes: string[]; sheet?: string;
  failedRequests?: Array<{ status?: number; error?: string; url: string; count?: number }>;
  timeLimit?: { maxSeconds: number; reached: boolean; cut: string[]; rest?: string };
};

export function formatScript(r: ScriptText, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const lines = [`script ${r.script} on ${r.target.url} (${r.target.kind}${r.mode === 'production' ? ', production: no kit' : `, seed ${r.seed}`})${r.outDir ? ` -> ${rel(r.outDir)}` : ''}`];
  if (r.sizes) {
    for (const s of r.sizes) {
      // what failed in what ran, then where the limit cut the size (a cut alone is no failure)
      const failed = s.error ? `could not run: ${s.error}` : s.captureStalled ? captureStalledText(s.captureStalled) : s.failedSteps.length ? `failed step${s.failedSteps.length === 1 ? '' : 's'} ${s.failedSteps.join(', ')}` : null;
      lines.push(`size ${sizeText(s.size)}: ${s.ok ? 'ok' : `NOT ok${failed ? ` (${failed})` : ''}`}${s.cutAt ? `; ${cutStepsText(s.cutAt, 'it')}` : ''}`);
      if (!s.ok) lines.push(...stepLines(s, rel).filter((l) => /FAILED|  x /.test(l)));
    }
    lines.push(`steps (${sizeText(r.sizes[0].size)}):`);
  }
  if (r.error) lines.push(`  could not run: ${r.error}`);
  lines.push(...stepLines(r, rel));
  if (!r.sizes && r.captureStalled) lines.push(`stopped: ${captureStalledText(r.captureStalled)}`);
  if (!r.sizes && r.cutAt) lines.push(`stopped: ${cutStepsText(r.cutAt, 'the run')}`);
  const fl = finalLine(r.final);
  if (fl) lines.push(fl);
  if (r.final?.stale && r.final.note) lines.push(`note: ${r.final.note}`);
  if (r.audio) lines.push(audioLine(r.audio));
  for (const w of r.audio?.warnings ?? []) lines.push(`audio warning: ${w}`);
  lines.push(...coverageLines(r.audioCoverage));
  if (r.sizes) for (const s of r.sizes) lines.push(...legibilityLines(s.legibility, s.size.id));
  else lines.push(...legibilityLines(r.legibility));
  // names and text of the page: control characters become spaces, so each stays on its own line
  const oneLine = (l: string) => l.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  if (r.sizes) lines.push(...uiSystemLinesBySize(r.sizes).map(oneLine));
  else lines.push(...uiSystemLines(r.uiSystem).map(oneLine));
  const rl = rendererLine(r.renderer, r.renderer?.capture);
  if (rl) lines.push(rl);
  lines.push(...gpuCheckLines(r.gpuCheck, cwd));
  if (r.sizes) for (const s of r.sizes) lines.push(...captureLines(s.capture, s.size.id));
  else lines.push(...captureLines(r.capture));
  for (const e of r.pageErrors.slice(0, 5)) lines.push(`page error: ${e}`);
  for (const e of (r.consoleErrors ?? []).slice(0, 5)) lines.push(`console error: ${e}`);
  const warn = warningsLine(r.consoleWarnings);
  if (warn) lines.push(warn);
  for (const f of (r.failedRequests ?? []).slice(0, 5)) lines.push(`failed request: ${f.status ? `HTTP ${f.status}` : f.error} ${f.url}${f.count !== undefined && f.count > 1 ? ` (x${f.count})` : ''}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  if (r.sheet) lines.push(`sheet: ${rel(r.sheet)}`);
  // every step that ran succeeded, but a shot goes blank on the GPU
  const stepsFailed = scriptFailed({ ...r, gpuCheck: null });
  const gpuOnly = !r.ok && r.gpuCheck?.status === 'failed' && !stepsFailed;
  // nothing failed in what ran: the --max-seconds limit cut the rest (exit 3)
  const cutOnly = !r.ok && Boolean(r.timeLimit?.reached) && !scriptFailed(r);
  const notOk = r.error
    ? 'the script could not run'
    : gpuOnly
      ? `the GPU check failed (${[...(r.gpuCheck?.blank ?? []), ...(r.gpuCheck?.failures ?? [])].map((b) => b.label).join(', ')})`
      : cutOnly
        ? `nothing failed in what ran, but the --max-seconds limit cut the rest (exit ${TIME_LIMIT_EXIT}: the last line says how to run it)`
        : r.sizes
          ? `failed at ${r.sizes.filter((s) => s.error || s.failedSteps.length).map((s) => s.size.id).join(', ')}`
          : `failed step${r.failedSteps.length === 1 ? '' : 's'} ${r.failedSteps.join(', ')}`;
  // waits on a paused kit clock let only wall time pass: a run that meant to play the game through them did not
  const pausedWaits = r.steps.filter((s) => s.kind === 'wait' && s.ok && s.pausedClock);
  if (pausedWaits.length) lines.push(`warning: ${pausedWaits.length === 1 ? 'a wait' : `${pausedWaits.length} waits`} (step${pausedWaits.length === 1 ? '' : 's'} ${pausedWaits.map((s) => s.i).join(', ')}) ran while ${PAUSED_WAIT_NOTE}`);
  lines.push(r.ok ? `ok: every step succeeded${r.sizes ? ` at ${r.sizes.length} sizes` : ''}${pausedWaits.length ? `, but the game did not advance during ${countOf(pausedWaits.length, 'paused wait')}` : ''}` : `NOT ok: ${notOk}`);
  lines.push(`report: ${rel(path.join(r.outDir, 'report.json'))}`);
  // a run the limit cut ends with what it cut and how to run the rest
  const stopped = scriptTimeLimitLine(r);
  if (stopped) lines.push(stopped);
  return lines.join('\n');
}
