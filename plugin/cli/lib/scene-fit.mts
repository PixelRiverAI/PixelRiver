// `pixelriver scene fit <scene> --config <file.json>`: fit up to four of the playtest editor's knobs to a scene's locked
// lead, and `--apply <proposal.json>` to write a fit's values into the knobs' JSON file. The search half (the
// configuration's schema and limits, the lattices, the thresholds and the coordinate descent) is scene-fit-search.mts;
// the pages are capture sessions (scene-session.mts), one per scene, all in one browser. That browser takes its turn at
// the game's browser (browser-run.mts): the fit waits while the scenario gate or another browser run of the game runs,
// then records itself from the build until its browser closes; applying starts no browser and never waits.
//
// A fit is observational: it runs on a frozen build (the preview build, or a game folder served as it is), measures
// each training scene's base twice (a third time when the two differ: scene variants' noise floor), searches, measures
// the winner and the restored base again, checks the winner once on each validation scene (a holdout, never a second
// objective), and puts every knob back, checking the restored frame against the base. It edits no file of the game.
// Its files go to .pixelriver/scene/<scene>/fit/<run>/: fit.json, proposal.json (when it selected values), sheet.png,
// the shots it keeps and the crops. Applying is a second, explicit command that checks the proposal against the game as
// it is now (sources, leads, regions, recipes, the configuration and the file itself) and writes through the live
// editor's own guarded file write (play.mts writeEditorFiles).
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { EditorCore } from '../../kit/editor-core.js';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { hashBuildInputs } from './build-cache.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
import { errorMessage, field, isRecord } from './guards.mts';
import { checkKitTarget, NO_KIT_STATIC_NOTE, resolveKitTarget, servesFiles, startLimit } from './kit-driver.mts';
import { stageKitRefusal } from './kit-copy.mts';
import { CliError, count as countOf, escapeLine } from './output.mts';
import { probeRenderer } from './page-watch.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { editorPathProblem, writeEditorFiles } from './play.mts';
import { launchWebgl } from './playtest.mts';
import { decodePng, encodePng } from './png.mts';
import { PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from './resolve-playwright.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import { parseJsonText, SpecError } from './scenario-spec.mts';
import { UNSAFE_SEGMENT, capturePlan, fitThresholds, gainEnough, parseFitConfig, regionDrops, scoreNoise, searchFit, weightedScore } from './scene-fit-search.mts';
import type { FitConfig, FitEval, FitKnob, FitScalar, FitScore, FitStop } from './scene-fit-search.mts';
import { openSession, SessionStopped } from './scene-session.mts';
import type { CaptureSession, OpenFailure, SessionLimit } from './scene-session.mts';
import { SCENE_DIR, loadScenes, sceneTarget } from './scene-store.mts';
import type { Scene } from './scene-store.mts';
import { KNOB_ID_RE, frameDelta, noiseMask, readRecipe, rendererHead, runFolder, sameFrame, scoreCapture } from './scene-variants.mts';
import { composeGrid } from './sheet.mts';
import { DEFAULT_VIEWPORT } from './viewports.mts';

/** The version of fit.json and proposal.json. */
export const FIT_REPORT_VERSION = 1;
/** The proposal file's kind, checked when it is applied. */
export const PROPOSAL_KIND = 'pixelriver-scene-fit-proposal';
/** The largest configuration file read, and the largest proposal file applied. */
const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_PROPOSAL_BYTES = 4 * 1024 * 1024;
/** The value types a fit sets: scalars the editor validates (other types are refused by name). */
export const FIT_TYPES = Object.freeze(['number', 'int', 'angle', 'boolean', 'color', 'select', 'text']);
/** Cleanup's own bound per call: the knobs go back even after the fit's time ran out or it was cancelled. */
const CLEANUP_MS = 15_000;

const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
const rel = (root: string, abs: string) => toPosix(path.relative(root, abs)) || toPosix(abs);
const r1 = (v: number) => Math.round(v * 10) / 10;
const signed = (v: number) => (v > 0 ? `+${r1(v)}` : String(r1(v)));
const sameValue = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : JSON.stringify(a) === JSON.stringify(b));

// ----------------------------------------------------------------------------------------------- the configuration

/** One scene of a fit, resolved: its role, weight, record, recipe, lead, capture identity and the shots its load takes. */
export type FitEntry = {
  role: 'training' | 'validation';
  scene: string;
  weight: number;
  def: Scene;
  recipe: ReturnType<typeof readRecipe>;
  recipeSha: string;
  lead: { rel: string; sha256: string };
  regionsSha: string;
  seed: number;
  /** sha256 of the recipe's bytes, its shot, seed and viewport: two entries with one identity are one capture. */
  identity: string;
  shots: number;
};

/** The knobs' JSON file sink as the fit found it: usable (an existing JSON object), or why not. */
export type SinkState = { path: string; ok: boolean; sha256: string | null; why: string | null };

/** A fit configuration read and checked against the game. */
export type LoadedFit = { config: FitConfig; configRel: string; configSha: string; entries: FitEntry[]; sink: SinkState | null; plan: ReturnType<typeof capturePlan> };

/**
 * The file sink's state: an existing file holding a JSON object, read as the live editor's file write reads it (a file
 * that starts with a byte-order mark is not plain JSON to it), else why it cannot take a proposal.
 */
function sinkState(root: string, file: string): SinkState {
  const abs = path.join(root, ...file.split('/'));
  try {
    if (lstatSync(abs).isSymbolicLink()) return { path: file, ok: false, sha256: null, why: `${file} is a symbolic link, which PixelRiver leaves alone` };
    const buf = readFileSync(abs);
    const v: unknown = JSON.parse(buf.toString('utf8'));
    if (!isRecord(v)) return { path: file, ok: false, sha256: sha256(buf), why: `${file} holds JSON that is not an object` };
    return { path: file, ok: true, sha256: sha256(buf), why: null };
  } catch (err) {
    return { path: file, ok: false, sha256: null, why: field(err, 'code') === 'ENOENT' ? `${file} does not exist` : `${file} is not plain JSON (${String(errorMessage(err) ?? err).split('\n')[0]})` };
  }
}

/**
 * Read the configuration and check it against the game: the schema (parseFitConfig), the scene it names, the save
 * file's path, each scene's record, lead and recipe (no wall time before the shot), disjoint training and validation
 * captures, and a capture budget that covers the baselines, one candidate and the final checks. Throws a CliError
 * (fit-config) naming every problem, before any browser starts.
 */
export function readFitConfig(root: string, cwd: string, id: string, file: string): LoadedFit {
  const abs = path.resolve(cwd, file);
  const configRel = toPosix(path.relative(root, abs));
  if (!configRel || !isInsideRel(configRel)) throw fail(`the fit configuration must be a file inside the game folder (got ${file})`, 'fit-config');
  let buf: Buffer;
  try {
    if (statSync(abs).size > MAX_CONFIG_BYTES) throw fail(`${configRel} is over ${MAX_CONFIG_BYTES / 1024} KB: a fit configuration is a few lines`, 'fit-config');
    buf = readFileSync(abs);
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw fail(`cannot read ${configRel}: ${String(errorMessage(err) ?? err).split('\n')[0]}`, 'fit-config', `write it first: pixelriver/targets/fits/${id}.json ({ "schemaVersion": 1, "scene": "${id}", "knobs": [...], "training": [{ "scene": "${id}" }], ... })`);
  }
  let raw: unknown;
  try {
    raw = parseJsonText(buf.toString('utf8'), configRel);
  } catch (err) {
    if (err instanceof SpecError) throw fail(err.message, 'fit-config');
    throw err;
  }
  const config = parseFitConfig(raw);
  const problems: string[] = [];
  if (config.scene !== id) problems.push(`scene: the configuration is for ${config.scene}, the command for ${id}`);
  if (config.saveFile) {
    const bad = editorPathProblem(config.saveFile);
    if (bad) problems.push(`saveFile: ${bad}`);
  }
  const data = loadScenes(root);
  const entries: FitEntry[] = [];
  const roles: Array<[FitEntry['role'], { scene: string; weight?: number }, string]> = [
    ...config.training.map((t, i): [FitEntry['role'], { scene: string; weight?: number }, string] => ['training', t, `training[${i}]`]),
    ...config.validation.map((v, i): [FitEntry['role'], { scene: string; weight?: number }, string] => ['validation', v, `validation[${i}]`]),
  ];
  for (const [role, e, at] of roles) {
    const def = data.scenes[e.scene];
    if (!def) {
      problems.push(`${at}.scene: no scene ${e.scene} in pixelriver/targets/scenes.json (pixelriver scene set ${e.scene} --from-state <state> --script <file.json> --shot <name>)`);
      continue;
    }
    const target = sceneTarget(root, def);
    if (!target) {
      problems.push(`${at}.scene: the lead of ${e.scene} (${def.fromState}) is missing: lock it first (pixelriver targets lock ${def.fromState}=<image>)`);
      continue;
    }
    let recipe: ReturnType<typeof readRecipe>;
    try {
      recipe = readRecipe(root, def, e.scene);
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      problems.push(`${at}.scene: ${err.message}`);
      continue;
    }
    if (recipe.wall) {
      problems.push(`${at}.scene: ${recipe.script} runs the game on wall time (${recipe.wall}) before its ${recipe.shot} shot, so the frame depends on the machine: a fit needs a recipe that reaches its shot on ticks`);
      continue;
    }
    const refusal = recipe.staged ? stageKitRefusal(root, [recipe.script]) : null;
    if (refusal) throw refusal;
    const seed = recipe.parsed.seed ?? 1;
    const recipeSha = sha256(readFileSync(recipe.abs));
    const shotAt = recipe.parsed.steps.findIndex((s) => s.kind === 'screenshot' && s.name === recipe.shot);
    const shots = recipe.parsed.steps.slice(0, shotAt + 1).filter((s) => s.kind === 'screenshot').length;
    const identity = sha256(`${recipeSha}\0${recipe.shot}\0${seed}\0${DEFAULT_VIEWPORT.width}x${DEFAULT_VIEWPORT.height}`);
    entries.push({ role, scene: e.scene, weight: e.weight ?? 1, def, recipe, recipeSha, lead: { rel: target.rel, sha256: sha256(readFileSync(target.abs)) }, regionsSha: sha256(JSON.stringify(def.regions ?? [])), seed, identity, shots });
  }
  for (const v of entries.filter((x) => x.role === 'validation')) {
    const twin = entries.find((t) => t.role === 'training' && t.identity === v.identity);
    if (twin) problems.push(`validation: ${v.scene} captures the same frame as training scene ${twin.scene} (the same recipe, shot, seed and viewport): a holdout needs a capture of its own`);
  }
  const plan = capturePlan(entries.filter((e) => e.role === 'training').map((e) => e.shots), entries.filter((e) => e.role === 'validation').map((e) => e.shots));
  if (entries.length === roles.length && config.limits.maxCaptures < plan.minimum) {
    problems.push(`limits.maxCaptures: ${config.limits.maxCaptures} cannot cover the baselines (${plan.baseline}), one candidate (${plan.perCandidate}) and the final checks (${plan.reserve}): at least ${plan.minimum}`);
  }
  if (problems.length) throw new CliError(`the fit configuration ${configRel} does not fit the game:\n${problems.map((p) => `  ${p}`).join('\n')}`, 1, { error: { code: 'fit-config', problems } });
  return { config, configRel, configSha: sha256(buf), entries, sink: config.saveFile ? sinkState(root, config.saveFile) : null, plan };
}

/**
 * What a proposal must still match when it is applied, read from disk each time (so a run can tell what changed under
 * it): the configuration's bytes, the game's source inputs (the build's cache key files: code, pages, src/ and public/,
 * the save file among them; build output and PixelRiver's own folders are not), each recipe's bytes, each lead's bytes,
 * each scene's regions as scenes.json holds them now and the save file's bytes (null when it cannot be read).
 */
export function fitInputs(root: string, loaded: LoadedFit) {
  const src = hashBuildInputs(root, 'scene-fit');
  const bytes = (abs: string) => {
    try {
      return sha256(readFileSync(abs));
    } catch {
      return null;
    }
  };
  const scenes = loadScenes(root).scenes;
  const sink = loaded.config.saveFile ? sinkState(root, loaded.config.saveFile) : null;
  return {
    config: { path: loaded.configRel, sha256: bytes(path.join(root, loaded.configRel)) },
    source: { hash: src.hash, files: src.files },
    recipes: Object.fromEntries(loaded.entries.map((e) => [e.recipe.script, bytes(e.recipe.abs)])),
    leads: Object.fromEntries(loaded.entries.map((e) => [e.lead.rel, bytes(path.join(root, e.lead.rel))])),
    regions: Object.fromEntries(loaded.entries.map((e) => [e.scene, sha256(JSON.stringify(scenes[e.scene]?.regions ?? []))])),
    sink: sink ? { path: sink.path, sha256: sink.sha256 } : null,
  };
}
export type FitInputs = ReturnType<typeof fitInputs>;

/** sha256 over a served folder's files (path and bytes), dot entries, node_modules and the top pixelriver/ left out. */
export function treeHash(dir: string) {
  const h = createHash('sha256').update('pixelriver-fit-tree-v1\0');
  let files = 0;
  const walk = (relDir: string) => {
    let names: string[];
    try {
      names = readdirSync(path.join(dir, relDir)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith('.') || n === 'node_modules' || (!relDir && n === 'pixelriver')) continue;
      const r = relDir ? `${relDir}/${n}` : n;
      const abs = path.join(dir, r);
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) {
        files += 1;
        h.update(r).update('\0').update(readFileSync(abs)).update('\0');
      }
    }
  };
  walk('');
  return { hash: h.digest('hex'), files };
}

// ------------------------------------------------------------------------------------------------------ the run

type Frame = ReturnType<typeof decodePng>;
type Score = FitScore & { frame?: number | null; named?: boolean };
type Noise = Parameters<typeof sameFrame>[1];
/** A capture session's setter results as the fit reads them. */
type Applied = Awaited<ReturnType<CaptureSession['capture']>>;

/** How the fit reaches its pages: open a session for one scene, bounded by the run's limit. */
export type FitBackend = { open(entry: FitEntry, limit: SessionLimit): Promise<{ ok: true; session: CaptureSession } | { ok: false; failed: string; reason: OpenFailure }> };

/** The outcome of a fit (see fitText): only `candidate` has an applicable proposal. */
export type FitOutcome = 'candidate' | 'no-improvement' | 'validation-failed' | 'exploratory' | 'incomplete' | 'refused' | 'error';
/** The command's exit code: 0 for a completed observation (whatever it found), 1 when the run could not complete it. */
export const fitExitCode = (outcome: FitOutcome) => (outcome === 'refused' || outcome === 'error' || outcome === 'incomplete' ? 1 : 0);

/** One candidate as fit.json records it. */
export type FitCandidate = {
  n: number; pass: number; knob: string; requested: Record<string, unknown>; applied: Record<string, unknown> | null; status: string;
  score: number | null; gain: number | null; accepted: boolean;
  /** Per training scene: the scores, whether the frame matched the base within the noise, the regions that dropped too far and the frame's sha256. */
  scenes: Array<{ scene: string; overall: number; regions: FitScore['regions']; same: boolean; drops: ReturnType<typeof regionDrops>; frame: string }>;
  error?: string; warnings?: string[];
};

/** A training or validation scene's base measurements. */
type BaseOf = {
  entry: FitEntry; session: CaptureSession; originals: Record<string, unknown>; frame: Frame; mask: Uint8Array | null; noise: NonNullable<Noise>;
  base: Score; repeats: Score[]; scoreNoise: ReturnType<typeof scoreNoise>; files: { base: string; again: string; third: string | null };
};

/** A candidate's evaluation as the search gets it, with the record fit.json keeps. */
type CandEval = FitEval & { candidate: FitCandidate };
/** The winner measured again per training scene, against the restored base. */
type Remeasure = { scenes: Array<{ scene: string; selected: Score; restored: Score; drops: ReturnType<typeof regionDrops>; file: string }>; selected: number; restored: number; gain: number; held: boolean };

/** A refusal with its code and the instruction that fixes it. */
class FitRefusal extends Error {
  code: string;
  fix: string | null;
  constructor(code: string, message: string, fix: string | null = null) {
    super(message);
    this.code = code;
    this.fix = fix;
  }
}

/**
 * The fit's knobs checked against the editor's declarations in one page: each exists and is writable, of a type a fit
 * sets, and every configured value is one the editor keeps as given (the editor's own coerce: a value it would clamp,
 * round or cut is refused; a colour's letter case is its spelling, taken as the editor writes it). Returns the knobs
 * with their values as the editor spells them, each knob's declaration and its value in the page now.
 */
export function checkKnobs(config: FitConfig, info: CaptureSession['info'], scene: string) {
  if (!info.kit) throw new FitRefusal('no-kit', `${scene}: the page has no playtest kit (window.__playtest)`, 'add it: pixelriver kit add (a fit runs on the frozen preview build, which installs the kit)');
  if (!info.editor) throw new FitRefusal('no-editor', `${scene}: the playtest kit has no editor (window.__playtest.editor)`, 'update the kit (pixelriver kit add) so defineKnobs reaches it');
  const known = new Map(info.knobs.map((k) => [k.id, k]));
  const missing = config.knobs.filter((k) => !known.has(k.id)).map((k) => k.id);
  if (missing.length) {
    throw new FitRefusal('unknown-knob', `${scene}: no knob ${missing.join(', ')} in the game's editor${known.size ? ` (it has ${[...known.keys()].slice(0, 20).join(', ')})` : ' (it declares no knobs)'}`,
      'declare what the fit tunes with defineKnobs (pixelriver-build references/pixelriver-editor.md), or turn a module of tuning constants into knobs: pixelriver editor knobs <file> --write');
  }
  const core = new EditorCore({ log: () => {}, whenTimer: false });
  const problems: string[] = [];
  const knobs: FitKnob[] = [];
  const declared: Record<string, { type: unknown; min: number | null; max: number | null; options: unknown; whilePaused: boolean; sinks: unknown[] }> = {};
  const originals: Record<string, unknown> = {};
  for (const k of config.knobs) {
    const d = known.get(k.id);
    // the missing ones were refused above
    if (!d) continue;
    declared[k.id] = { type: d.type, min: d.min, max: d.max, options: d.options, whilePaused: d.whilePaused, sinks: d.sinks };
    originals[k.id] = d.value;
    if (d.readOnly) {
      problems.push(`${k.id} is read-only`);
      continue;
    }
    if (!FIT_TYPES.includes(String(d.type))) {
      problems.push(`${k.id} is a ${String(d.type)} knob: a fit sets ${FIT_TYPES.join(', ')} knobs`);
      continue;
    }
    if (k.kind === 'range' && !['number', 'int', 'angle'].includes(String(d.type))) {
      problems.push(`${k.id} is a ${String(d.type)} knob: a range (min, max, step) needs a number, int or angle knob; list its values instead`);
      continue;
    }
    const spec = { type: d.type, label: k.id, path: k.id, min: d.min ?? undefined, max: d.max ?? undefined, options: d.options ?? undefined };
    const values: FitScalar[] = [];
    for (const v of k.values) {
      const got = core.coerce(spec, v);
      if (got.error !== undefined) {
        problems.push(`${k.id}: ${show(v)} is refused by the editor (${got.error})`);
        break;
      }
      // the value as the editor spells it: a colour lowercased, anything else as given
      const kept = d.type === 'color' && typeof v === 'string' ? v.toLowerCase() : v;
      if (!sameValue(got.value, kept)) {
        problems.push(`${k.id}: the editor would set ${show(v)} as ${show(got.value)} (${d.min !== null || d.max !== null ? `its limits are ${d.min ?? '-∞'} to ${d.max ?? '∞'}` : 'it changes the value'}): keep the fit's values inside what the knob takes`);
        break;
      }
      values.push(kept);
    }
    if (values.length !== k.values.length) continue;
    // a range's numbers are kept as given (a number the editor would change is refused above)
    knobs.push(k.kind === 'range' ? k : { ...k, values });
  }
  if (problems.length) throw new FitRefusal('out-of-contract', `${scene}: ${problems.join('; ')}`, 'change the configuration\'s ranges or values to ones the knobs take');
  return { knobs, declared, originals };
}

/**
 * The fit itself, given its pages: baselines, search, final checks, holdout and cleanup, as a report. Writes the shots
 * the sessions take and the crops of the base, selected and validation captures under `outDir`; no other file.
 */
export async function fitCore({ root, loaded, outDir, backend, signal = null, clock = Date.now, notFrozen = null, renderer = null, notes: given = [] }: {
  root: string; loaded: LoadedFit; outDir: string; backend: FitBackend; signal?: AbortSignal | null; clock?: () => number;
  notFrozen?: string | null; renderer?: ReturnType<typeof rendererHead> | null; notes?: string[];
}) {
  const { config } = loaded;
  const started = clock();
  const deadline = started + config.limits.maxSeconds * 1000;
  const limit: SessionLimit = () => ({ ms: deadline - clock(), signal });
  const cleanupLimit: SessionLimit = () => ({ ms: CLEANUP_MS, signal: null });
  const training = loaded.entries.filter((e) => e.role === 'training');
  const validation = loaded.entries.filter((e) => e.role === 'validation');
  const weights = training.map((e) => e.weight);
  const open: Array<{ entry: FitEntry; session: CaptureSession; originals: Record<string, unknown> }> = [];
  const notes: string[] = [...given];
  const exploratory: string[] = [];
  const timings: Record<string, number> = {};
  const mark = (k: string, t0: number) => {
    timings[k] = (timings[k] ?? 0) + (clock() - t0);
  };
  let outcome: FitOutcome | null = null;
  let refusal: { code: string; message: string; fix: string | null } | null = null;
  let errorText: string | null = null;
  let stop: FitStop | null = null;
  /** The run stopped waiting (its time ran out, or it was cancelled), in the search or after it. */
  let interrupted: 'deadline' | 'cancelled' | null = null;
  let knobs: FitKnob[] = config.knobs;
  let declared: ReturnType<typeof checkKnobs>['declared'] = {};
  let ticks = 0;
  let thresholds: ReturnType<typeof fitThresholds> | null = null;
  const bases: BaseOf[] = [];
  let startValues: Record<string, unknown> = {};
  let startScore: number | null = null;
  const saveFile = config.saveFile;
  /** The save file once every knob saves to it alone and it holds a JSON object: the payloads are read for it. */
  let sinkFile: string | null = null;
  let basePayload: Record<string, unknown> | null = null;
  let payload: Record<string, unknown> | null = null;
  const candidates: FitCandidate[] = [];
  let cached = 0;
  let search: Awaited<ReturnType<typeof searchFit<CandEval>>> | null = null;
  let selected: { values: Record<string, unknown>; n: number; score: number } | null = null;
  let remeasure: Remeasure | null = null;
  const validated: Array<{ scene: string; base: Score; selected: Score; noise: ReturnType<typeof scoreNoise>; drops: ReturnType<typeof regionDrops>; restored: boolean; files: { base: string; selected: string }; viewport: CaptureSession['viewport']; seed: number }> = [];
  let validationResult: { ok: boolean; baseMean: number; selectedMean: number; noise: number; why: string | null } | null = null;
  const restoration: Array<{ scene: string; role: string; checked: boolean; back: boolean | null; share: number | null; error?: string }> = [];
  let closedCaptures = 0;
  const used = () => open.reduce((s, o) => s + o.session.captures(), 0) + closedCaptures;

  /** Close a page whose knobs are back (its restored base was just shot) and stop holding it open. */
  const release = async (session: CaptureSession) => {
    const at = open.findIndex((o) => o.session === session);
    if (at < 0) return;
    open.splice(at, 1);
    closedCaptures += session.captures();
    await session.close();
  };
  const score = (entry: FitEntry, file: string, crops: string | null): Score => scoreCapture(root, entry.scene, entry.def, file, { out: crops ? path.join(outDir, 'crops', entry.scene, crops) : null });
  const decode = (file: string): Frame => decodePng(readFileSync(file));
  const name = (entry: FitEntry, what: string) => `fit-${entry.scene}-${what}`;

  /** Open a scene's session, check its knobs and take its base: the base, again, and a third shot when they differ. */
  const openScene = async (entry: FitEntry) => {
    const t0 = clock();
    const r = await backend.open(entry, limit);
    mark('load', t0);
    if (!r.ok) {
      if (r.reason === 'load') throw new Error(`${entry.scene}: ${r.failed}`);
      throw new FitRefusal(r.reason, `${entry.scene}: ${r.failed}`, r.reason === 'no-kit' ? 'add or update the kit (pixelriver kit add); a fit runs on the frozen preview build, which installs it' : null);
    }
    const session = r.session;
    // released by the cleanup whatever happens next (a page refused below has had nothing set: nothing to put back)
    const held: { entry: FitEntry; session: CaptureSession; originals: Record<string, unknown> } = { entry, session, originals: {} };
    open.push(held);
    const checked = checkKnobs(config, session.info, entry.scene);
    held.originals = checked.originals;
    return { session, checked, originals: checked.originals };
  };
  const takeBase = async (entry: FitEntry, session: CaptureSession, originals: Record<string, unknown>): Promise<BaseOf> => {
    const t0 = clock();
    const shoot = async (what: string) => {
      const c = await session.capture(originals, name(entry, what), ticks);
      setterTrouble(c, `${entry.scene} ${what}`);
      return c.file;
    };
    const baseFile = await shoot('base');
    const againFile = await shoot('base-again');
    const sameBytes = readFileSync(baseFile).equals(readFileSync(againFile));
    const thirdFile = sameBytes ? null : await shoot('base-third');
    const frame = decode(baseFile);
    const again = decode(againFile);
    const mask = noiseMask(frame, again);
    const measured = frameDelta(frame, again, mask);
    const leak = thirdFile && mask ? frameDelta(frame, decode(thirdFile), mask) : null;
    const noise = { noisyMean: Math.max(measured.noisyMean, leak?.noisyMean ?? 0), leak };
    const base = score(entry, baseFile, 'base');
    const repeats = [score(entry, againFile, null), ...(thirdFile ? [score(entry, thirdFile, null)] : [])];
    mark('baseline', t0);
    return { entry, session, originals, frame, mask, noise, base, repeats, scoreNoise: scoreNoise(base, repeats), files: { base: baseFile, again: againFile, third: thirdFile } };
  };
  /** A base capture whose setter threw or refused is no base: the run stops (the knobs' wiring is broken). */
  const setterTrouble = (c: Applied, what: string) => {
    const refused = c.results.filter((x) => x.ok === false);
    if (refused.length) throw new Error(`${what}: the editor refused ${refused.map((x) => x.error).join('; ')}`);
    const warned = c.results.map((x) => x.warning).filter(Boolean);
    if (warned.length || c.refreshError) throw new Error(`${what}: ${[...warned, c.refreshError].filter(Boolean).join('; ')}`);
  };

  try {
    if (notFrozen) exploratory.push(notFrozen);
    // training pages, each checked, and their bases
    for (const entry of training) {
      const s = await openScene(entry);
      if (entry === training[0]) {
        knobs = s.checked.knobs;
        declared = s.checked.declared;
        startValues = s.originals;
        const dynamic = config.knobs.filter((k) => !declared[k.id].whilePaused).map((k) => k.id);
        ticks = config.ticks ?? (dynamic.length ? 1 : 0);
        if (dynamic.length) notes.push(`${dynamic.join(', ')} show${dynamic.length === 1 ? 's' : ''} only while the game runs: every capture is the saved state plus ${countOf(ticks, 'tick')}`);
        // the file sink a proposal writes
        if (!saveFile) exploratory.push('the configuration names no saveFile (the knobs\' JSON file sink), so nothing could be applied');
        else {
          const off = config.knobs.filter((k) => {
            const files = declared[k.id].sinks.filter((x) => field(x, 'to') === 'file').map((x) => field(x, 'path'));
            return files.length !== 1 || files[0] !== saveFile;
          }).map((k) => k.id);
          if (off.length) exploratory.push(`${off.join(', ')} ${off.length === 1 ? 'does' : 'do'} not save to ${saveFile} alone (every knob a fit applies needs that one file sink: defineKnobs(..., { sinks: [{ to: 'file', path: '${saveFile}' }] }))`);
          else if (loaded.sink && !loaded.sink.ok) exploratory.push(`${loaded.sink.why}: a proposal is written into an existing JSON file (create it with the knobs' current values, e.g. from the playtest window's Keep changes)`);
          else sinkFile = saveFile;
        }
        if (!validation.length) exploratory.push('no validation scene: the winner is not checked on a capture it was not fitted to');
      } else {
        // every training page must declare the same knobs and start at the same values
        const other = JSON.stringify(s.checked.declared);
        if (other !== JSON.stringify(declared)) throw new FitRefusal('different-knobs', `${entry.scene} declares the fit's knobs differently from ${training[0].scene}`);
        if (!sameValue(s.originals, startValues)) throw new FitRefusal('different-start', `${entry.scene} starts the fit's knobs at ${show(s.originals)}, ${training[0].scene} at ${show(startValues)}: one game state per fit`);
      }
      if (ticks > 0) {
        const snap = await s.session.snapshot();
        if (!snap.ok) throw new FitRefusal('no-snapshot', `${entry.scene}: ${snap.error}`, 'a knob that shows only while the game runs (whilePaused: false, or ticks) is reset by the game\'s snapshot and restore hooks: definePlaytest({ snapshot, restore }), or fit knobs that show while paused');
      }
      bases.push(await takeBase(entry, s.session, s.originals));
    }
    if (sinkFile) basePayload = await open[0].session.fileValues(sinkFile);
    thresholds = fitThresholds(bases.map((b) => b.scoreNoise), weights, config.acceptance);
    startScore = weightedScore(bases.map((b) => b.base.overall), weights);
    const th = thresholds;

    // the search
    const t0 = clock();
    try {
      search = await searchFit<CandEval>({
        knobs,
        start: startValues,
        startScore,
        requiredGain: th.requiredGain,
        noise: th.aggregateNoise,
        maxPasses: config.limits.maxPasses,
        budget: () => {
          if (signal?.aborted) return 'cancelled';
          if (clock() >= deadline) return 'deadline';
          if (candidates.length >= config.limits.maxCandidates) return 'candidate-budget';
          if (used() + training.length + loaded.plan.reserve > config.limits.maxCaptures) return 'capture-budget';
          return null;
        },
        evaluate: async (values, meta) => {
          const cand: FitCandidate = { n: meta.n, pass: meta.pass, knob: meta.knob, requested: values, applied: null, status: 'measured', score: null, gain: null, accepted: false, scenes: [] };
          candidates.push(cand);
          for (const [i, b] of bases.entries()) {
            const c = await b.session.capture(values, name(b.entry, `c${meta.n}`), ticks);
            const byId = new Map(c.results.map((x) => [x.id, x]));
            const refused = c.results.filter((x) => x.ok === false);
            cand.applied = Object.fromEntries(knobs.map((k) => [k.id, byId.get(k.id)?.value]));
            // a candidate's shot is not kept: its scores, frame hash and the selected shot are the evidence
            const discard = () => rmSync(c.file, { force: true });
            if (refused.length) {
              discard();
              Object.assign(cand, { status: 'refused', error: refused.map((x) => x.error).join('; ') });
              break;
            }
            const off = knobs.filter((k) => !sameValue(byId.get(k.id)?.value, values[k.id])).map((k) => k.id);
            if (off.length) {
              discard();
              Object.assign(cand, { status: 'coerced', error: `the editor set ${off.map((id) => `${id} to ${show(byId.get(id)?.value)} (asked ${show(values[id])})`).join(', ')}` });
              break;
            }
            const warnings = [...c.results.map((x) => x.warning).filter((x): x is string => Boolean(x)), ...(c.refreshError ? [`refresh: ${c.refreshError}`] : [])];
            if (warnings.length) {
              discard();
              Object.assign(cand, { status: c.refreshError ? 'refresh-error' : 'setter-error', warnings });
              break;
            }
            const s = score(b.entry, c.file, null);
            const bytes = readFileSync(c.file);
            const same = sameFrame(frameDelta(b.frame, decodePng(bytes), b.mask), b.noise);
            discard();
            cand.scenes.push({ scene: b.entry.scene, overall: s.overall, regions: s.regions, same, drops: regionDrops(b.base, s, th.allowed[i]), frame: sha256(bytes) });
          }
          if (cand.status === 'measured') {
            cand.score = weightedScore(cand.scenes.map((x) => x.overall), weights);
            if (cand.scenes.every((x) => x.same)) cand.status = 'no-effect';
            else if (cand.scenes.some((x) => x.drops.length)) cand.status = 'region-drop';
          }
          return { eligible: cand.status === 'measured', score: cand.score, status: cand.status, candidate: cand };
        },
      });
    } finally {
      mark('search', t0);
    }
    stop = search.stop;
    for (const t of search.trail) {
      if (t.cached !== undefined) cached += 1;
      else if (t.result) {
        t.result.candidate.gain = t.gain ?? null;
        t.result.candidate.accepted = Boolean(t.accepted);
      }
    }
    if (search.best.n !== null) selected = { values: search.best.values, n: search.best.n, score: search.best.score };

    // the final checks: the winner measured again (its file payload read while it is set), then the base restored
    const t1 = clock();
    const finals: Remeasure['scenes'] = [];
    for (const [i, b] of bases.entries()) {
      let sel: Score | null = null;
      let selFile = '';
      if (selected) {
        const c = await b.session.capture(selected.values, name(b.entry, 'selected'), ticks);
        setterTrouble(c, `${b.entry.scene} selected`);
        sel = score(b.entry, c.file, 'selected');
        selFile = c.file;
        if (i === 0 && sinkFile) payload = await b.session.fileValues(sinkFile);
      }
      const back = await b.session.capture(b.originals, name(b.entry, 'restored'), ticks);
      setterTrouble(back, `${b.entry.scene} restored`);
      const delta = frameDelta(b.frame, decode(back.file), b.mask);
      const restored = score(b.entry, back.file, null);
      restoration.push({ scene: b.entry.scene, role: 'training', checked: true, back: sameFrame(delta, b.noise), share: delta.share });
      if (sel) finals.push({ scene: b.entry.scene, selected: sel, restored, drops: regionDrops(b.base, sel, th.allowed[i]), file: selFile });
    }
    if (selected) {
      const selMean = weightedScore(finals.map((f) => f.selected.overall), weights);
      const restMean = weightedScore(finals.map((f) => f.restored.overall), weights);
      const gain = r1(selMean - restMean);
      remeasure = { scenes: finals, selected: selMean, restored: restMean, gain, held: gainEnough(gain, th.requiredGain, th.aggregateNoise) && finals.every((f) => !f.drops.length) };
    }
    // the training pages are done (each just shot its restored base): released before any holdout page loads
    for (const b of bases) await release(b.session);
    mark('final', t1);

    // the holdout: the baseline and the winner once on each validation scene, never a second objective
    if (selected && remeasure?.held && validation.length) {
      const t2 = clock();
      for (const entry of validation) {
        const s = await openScene(entry);
        const other = JSON.stringify(s.checked.declared);
        if (other !== JSON.stringify(declared)) throw new FitRefusal('different-knobs', `${entry.scene} declares the fit's knobs differently from ${training[0].scene}`);
        if (ticks > 0) {
          const snap = await s.session.snapshot();
          if (!snap.ok) throw new FitRefusal('no-snapshot', `${entry.scene}: ${snap.error}`);
        }
        const b = await takeBase(entry, s.session, s.originals);
        const c = await s.session.capture(selected.values, name(entry, 'selected'), ticks);
        setterTrouble(c, `${entry.scene} selected`);
        const sel = score(entry, c.file, 'selected');
        const back = await s.session.capture(s.originals, name(entry, 'restored'), ticks);
        setterTrouble(back, `${entry.scene} restored`);
        const delta = frameDelta(b.frame, decode(back.file), b.mask);
        const isBack = sameFrame(delta, b.noise);
        restoration.push({ scene: entry.scene, role: 'validation', checked: true, back: isBack, share: delta.share });
        const allowed = Object.fromEntries(Object.entries(b.scoreNoise.regions).map(([k, v]) => [k, Math.max(config.acceptance.maxRegionDrop, v)]));
        validated.push({ scene: entry.scene, base: b.base, selected: sel, noise: b.scoreNoise, drops: regionDrops(b.base, sel, allowed), restored: isBack, files: { base: b.files.base, selected: c.file }, viewport: s.session.viewport, seed: s.session.seed });
        await release(s.session);
      }
      const baseMean = r1(validated.reduce((s, v) => s + v.base.overall, 0) / validated.length);
      const selectedMean = r1(validated.reduce((s, v) => s + v.selected.overall, 0) / validated.length);
      const noise = r1(validated.reduce((s, v) => s + v.noise.overall, 0) / validated.length);
      const dropped = validated.filter((v) => v.drops.length);
      const worse = selectedMean < baseMean - noise;
      validationResult = {
        ok: !dropped.length && !worse,
        baseMean,
        selectedMean,
        noise,
        why: dropped.length ? `${dropped.map((v) => `${v.scene} ${v.drops.map((d) => `${d.region} ${d.baseline} to ${d.candidate} (allowed drop ${d.allowed})`).join(', ')}`).join('; ')}` : worse ? `the validation mean fell from ${baseMean} to ${selectedMean}, more than its noise (${noise})` : null,
      };
      mark('validation', t2);
    }
  } catch (err) {
    if (err instanceof FitRefusal) {
      outcome = 'refused';
      refusal = { code: err.code, message: err.message, fix: err.fix };
    } else if (err instanceof SessionStopped) {
      outcome = 'incomplete';
      interrupted = err.reason;
      // the search's own stop stays when it had ended: the time ran out in the final checks
      if (!search) stop = err.reason;
      errorText = err.message;
    } else if (err instanceof CliError) {
      outcome = 'refused';
      refusal = { code: String(err.details?.error?.code ?? 'refused'), message: err.message, fix: null };
    } else {
      outcome = 'error';
      errorText = String(errorMessage(err) ?? err).split('\n')[0];
    }
  } finally {
    // every page this run opened: the knobs set back to the values it found, then the page released
    const t3 = clock();
    for (const o of open) {
      // a page refused at its knob check had nothing set: nothing to put back
      if (Object.keys(o.originals).length) {
        try {
          const back = await o.session.set(o.originals, cleanupLimit);
          const refused = back.results.filter((x) => x.ok === false);
          if (refused.length || back.refreshError) restoration.push({ scene: o.entry.scene, role: o.entry.role, checked: false, back: false, share: null, error: [...refused.map((x) => x.error), back.refreshError].filter(Boolean).join('; ') });
          // set back; no frame was shot to check it (the run had stopped)
          else restoration.push({ scene: o.entry.scene, role: o.entry.role, checked: false, back: null, share: null });
        } catch (err) {
          restoration.push({ scene: o.entry.scene, role: o.entry.role, checked: false, back: false, share: null, error: String(errorMessage(err) ?? err).split('\n')[0] });
        }
      }
      closedCaptures += o.session.captures();
      await o.session.close().catch(() => {});
    }
    open.length = 0;
    mark('cleanup', t3);
  }

  // a candidate the run stopped in the middle of (an error, the time, a cancel) was never measured
  for (const c of candidates) if (c.status === 'measured' && c.score === null) c.status = 'interrupted';
  // the outcome: what failed first decides; a candidate needs every check
  const notBack = restoration.filter((r) => r.back === false);
  const reasons: string[] = [];
  if (stop === 'deadline' || stop === 'cancelled') interrupted = stop;
  if (!outcome && interrupted) outcome = 'incomplete';
  if (!outcome && notBack.length) outcome = 'incomplete';
  if (!outcome && !selected) outcome = 'no-improvement';
  if (!outcome && !remeasure?.held) outcome = 'no-improvement';
  if (!outcome && validationResult && !validationResult.ok) outcome = 'validation-failed';
  if (!outcome && exploratory.length) outcome = 'exploratory';
  if (!outcome) outcome = 'candidate';
  const residue = notBack.filter((r) => r.checked);
  const unset = notBack.filter((r) => !r.checked);
  if (residue.length) reasons.push(`the knobs did not go back cleanly on ${residue.map((r) => `${r.scene}${r.share !== null ? ` (${(r.share * 100).toFixed(2)}% of pixels differ from the base)` : ''}`).join(', ')}: a knob's revert leaves something behind, so its measurements cannot be trusted`);
  if (unset.length) reasons.push(`the knobs could not be set back in the page of ${unset.map((r) => `${r.scene}${r.error ? ` (${r.error})` : ''}`).join(', ')}: the page's state went with it; no file of the game was changed`);
  if (interrupted) reasons.push(interrupted === 'deadline' ? `the fit ran out of time (limits.maxSeconds ${config.limits.maxSeconds})${errorText ? `: ${errorText}` : ''}` : 'the fit was cancelled');
  if (selected && remeasure && !remeasure.held) reasons.push(`measured again, the selected values gained ${signed(remeasure.gain)} over the restored base${remeasure.scenes.some((f) => f.drops.length) ? ' and dropped a region past its limit' : ''}: under the threshold ${thresholds?.requiredGain}`);
  if (validationResult && !validationResult.ok) reasons.push(`validation failed: ${validationResult.why}`);
  reasons.push(...exploratory);
  if (outcome === 'refused' && refusal) reasons.unshift(refusal.message);
  if (outcome === 'error' && errorText) reasons.unshift(errorText);
  const eligible = outcome === 'candidate';
  const th0 = thresholds;
  return {
    version: FIT_REPORT_VERSION,
    scene: config.scene,
    outcome,
    eligible,
    reasons,
    stop,
    interrupted,
    refusal,
    error: outcome === 'error' ? errorText : null,
    config,
    configFile: loaded.configRel,
    renderer: renderer ? { label: renderer.renderer, gpu: renderer.gpu, gpuAsked: renderer.gpuAsked } : null,
    captures: {
      identity: loaded.entries.map((e) => ({ scene: e.scene, role: e.role, script: e.recipe.script, recipeSha: e.recipeSha, shot: e.recipe.shot, seed: e.seed, viewport: DEFAULT_VIEWPORT.width + 'x' + DEFAULT_VIEWPORT.height, lead: e.lead, identity: e.identity })),
      ticks,
    },
    kit: bases[0] && bases[0].session.info.kit ? { protocol: bases[0].session.info.protocol, editor: bases[0].session.info.editor ? bases[0].session.info.editorVersion : null } : null,
    budget: { candidates: candidates.length, cached, captures: used(), maxCandidates: config.limits.maxCandidates, maxCaptures: config.limits.maxCaptures, seconds: r1((clock() - started) / 1000), maxSeconds: config.limits.maxSeconds, passes: search?.passes ?? 0, maxPasses: config.limits.maxPasses, reserve: loaded.plan.reserve },
    thresholds: th0 ? { requiredGain: th0.requiredGain, aggregateNoise: th0.aggregateNoise, minimumGain: config.acceptance.minimumGain, maxRegionDrop: config.acceptance.maxRegionDrop, allowed: Object.fromEntries(bases.map((b, i) => [b.entry.scene, th0.allowed[i]])) } : null,
    baseline: bases.length ? {
      values: startValues,
      score: startScore,
      scenes: bases.map((b) => ({ scene: b.entry.scene, weight: b.entry.weight, viewport: b.session.viewport, seed: b.session.seed, overall: b.base.overall, regions: b.base.regions, named: b.base.named ?? null, repeats: b.repeats.map((x) => ({ overall: x.overall, regions: x.regions })), noise: b.scoreNoise, frameNoise: { noisyMean: r1(b.noise.noisyMean ?? 0), leak: b.noise.leak ? { share: b.noise.leak.steadyShare, mean: r1(b.noise.leak.steadyMean) } : null }, files: { base: rel(root, b.files.base), again: rel(root, b.files.again), third: b.files.third ? rel(root, b.files.third) : null } })),
    } : null,
    candidates,
    selected: selected ? { values: selected.values, n: selected.n, score: selected.score, gain: startScore === null ? null : r1(selected.score - startScore) } : null,
    remeasure: remeasure ? { selected: remeasure.selected, restored: remeasure.restored, gain: remeasure.gain, held: remeasure.held, scenes: remeasure.scenes.map((f) => ({ scene: f.scene, selected: { overall: f.selected.overall, regions: f.selected.regions }, restored: { overall: f.restored.overall, regions: f.restored.regions }, drops: f.drops, file: rel(root, f.file) })) } : null,
    validation: validationResult ? { ...validationResult, scenes: validated.map((v) => ({ scene: v.scene, viewport: v.viewport, seed: v.seed, base: { overall: v.base.overall, regions: v.base.regions }, selected: { overall: v.selected.overall, regions: v.selected.regions }, noise: v.noise, drops: v.drops, restored: v.restored, files: { base: rel(root, v.files.base), selected: rel(root, v.files.selected) } })) } : null,
    // ok: every page put back, and at least one restored frame shot and found to match its base
    restoration: { ok: restoration.some((r) => r.checked) && notBack.length === 0, scenes: restoration },
    sink: config.saveFile ? { path: config.saveFile, state: loaded.sink, knobs: Object.fromEntries(Object.entries(declared).map(([id, d]) => [id, d.sinks])), basePayload, payload } : null,
    notes,
    timings: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v)])),
    durationMs: clock() - started,
  };
}
export type FitReport = Awaited<ReturnType<typeof fitCore>>;

// ----------------------------------------------------------------------------------------------------- the files

/** sheet.png: per scene, the lead, the base and the selected frame, then each region's crops, each labelled. */
function writeSheet(root: string, outDir: string, rep: FitReport) {
  const rows: Array<Array<{ img: Frame; label: string }>> = [];
  const read = (file: string | null) => {
    if (!file) return null;
    try {
      return decodePng(readFileSync(file));
    } catch {
      return null;
    }
  };
  const sceneRows = (sceneId: string, role: string, base: { overall: number; regions: FitScore['regions'] }, sel: { overall: number; regions: FitScore['regions'] } | null, files: { base: string | null; selected: string | null }) => {
    const leadAbs = rep.captures.identity.find((x) => x.scene === sceneId)?.lead.rel;
    const lead = leadAbs ? read(path.join(root, leadAbs)) : null;
    const baseImg = files.base ? read(path.join(root, files.base)) : null;
    const selImg = sel && files.selected ? read(path.join(root, files.selected)) : null;
    const top = [lead ? { img: lead, label: `${sceneId} lead (${role})` } : null, baseImg ? { img: baseImg, label: `${sceneId} base ${base.overall}` } : null, selImg && sel ? { img: selImg, label: `${sceneId} selected ${sel.overall}` } : null].filter((x): x is { img: Frame; label: string } => x !== null);
    if (top.length) rows.push(top);
    const crops = path.join(outDir, 'crops', sceneId);
    for (const [i, r] of base.regions.entries()) {
      const t = read(path.join(crops, 'base', `t-${r.name}.png`));
      const b = read(path.join(crops, 'base', `c-${r.name}.png`));
      const s = sel ? read(path.join(crops, 'selected', `c-${r.name}.png`)) : null;
      if (!t || !b) continue;
      rows.push([{ img: t, label: `${r.name} lead` }, { img: b, label: `base ${r.closeness ?? '-'}` }, ...(s && sel ? [{ img: s, label: `selected ${sel.regions[i]?.closeness ?? '-'}` }] : [])]);
    }
  };
  for (const b of rep.baseline?.scenes ?? []) {
    const sel = rep.remeasure?.scenes.find((x) => x.scene === b.scene)?.selected ?? null;
    sceneRows(b.scene, 'training', b, sel, { base: b.files.base, selected: rep.remeasure?.scenes.find((x) => x.scene === b.scene)?.file ?? null });
  }
  for (const v of rep.validation?.scenes ?? []) sceneRows(v.scene, 'validation', v.base, v.selected, v.files);
  if (!rows.length) return null;
  const file = path.join(outDir, 'sheet.png');
  writeFileSync(file, encodePng(composeGrid(rows, { height: 160 })));
  return file;
}

/**
 * fit.json, proposal.json (when values were selected: applicable only when the outcome is candidate) and sheet.png in
 * the run's folder. Returns their project-relative paths.
 */
export function writeFitFiles(root: string, outDir: string, rep: FitReport, inputs: FitInputs, frozen: { kind: string; output: { hash: string; files: number } | null }) {
  const runId = path.basename(outDir);
  const sheet = writeSheet(root, outDir, rep);
  const files = { dir: rel(root, outDir), fit: rel(root, path.join(outDir, 'fit.json')), proposal: rep.selected ? rel(root, path.join(outDir, 'proposal.json')) : null, sheet: sheet ? rel(root, sheet) : null };
  writeFileSync(path.join(outDir, 'fit.json'), `${JSON.stringify({ ...rep, runId, inputs, frozen, files }, null, 2)}\n`);
  if (rep.selected) {
    const proposal = {
      kind: PROPOSAL_KIND,
      version: FIT_REPORT_VERSION,
      scene: rep.scene,
      runId,
      outcome: rep.outcome,
      eligible: rep.eligible,
      reasons: rep.reasons,
      selected: rep.selected.values,
      baseline: rep.baseline?.values ?? {},
      knobs: rep.config.knobs.map((k) => ({ id: k.id, sinks: rep.sink?.knobs[k.id] ?? [] })),
      sink: rep.sink ? { path: rep.sink.path, sha256: rep.sink.state?.sha256 ?? null, payload: rep.sink.payload, basePayload: rep.sink.basePayload } : null,
      inputs,
      frozen,
      scores: { baseline: rep.baseline?.score ?? null, selected: rep.selected.score, remeasured: rep.remeasure ? { selected: rep.remeasure.selected, restored: rep.remeasure.restored, gain: rep.remeasure.gain } : null, validation: rep.validation ? { base: rep.validation.baseMean, selected: rep.validation.selectedMean, ok: rep.validation.ok } : null },
      evidence: { fit: 'fit.json', sheet: sheet ? 'sheet.png' : null },
    };
    writeFileSync(path.join(outDir, 'proposal.json'), `${JSON.stringify(proposal, null, 2)}\n`);
  }
  return files;
}

/**
 * A fit given its backend: the configuration read, the inputs hashed, the fit run, the inputs checked again (a run
 * whose game files changed under it is incomplete) and its files written. runFit gives it the browser's sessions;
 * tests give it their own.
 */
export async function runFitWith({ root, cwd, id, configFile, backend, now = new Date(), signal = null, clock, notFrozen = null, renderer = null, frozen = null, targetKind = 'static' }: {
  root: string; cwd: string; id: string; configFile: string; backend: FitBackend; now?: Date; signal?: AbortSignal | null; clock?: () => number;
  notFrozen?: string | null; renderer?: ReturnType<typeof rendererHead> | null; frozen?: (() => { hash: string; files: number } | null) | null; targetKind?: string;
}) {
  const loaded = readFitConfig(root, cwd, id, configFile);
  return finishFit({ root, loaded, inputs: fitInputs(root, loaded), backend, outDir: runFolder(root, id, now, null, 'fit'), signal, clock, notFrozen, renderer, frozen, targetKind });
}

async function finishFit({ root, loaded, inputs, backend, outDir, signal, clock, notFrozen, renderer, frozen, targetKind, notes = [] }: {
  root: string; loaded: LoadedFit; inputs: FitInputs; backend: FitBackend; outDir: string; signal: AbortSignal | null; clock?: () => number; notFrozen: string | null; notes?: string[];
  renderer: ReturnType<typeof rendererHead> | null; frozen: (() => { hash: string; files: number } | null) | null; targetKind: string;
}) {
  const outBefore = frozen ? frozen() : null;
  const rep = await fitCore({ root, loaded, outDir, backend, signal, ...(clock ? { clock } : {}), notFrozen, renderer, notes });
  const after = fitInputs(root, loaded);
  const outAfter = frozen ? frozen() : null;
  const changed = [
    ...(after.source.hash !== inputs.source.hash ? ['the game\'s source files'] : []),
    ...(JSON.stringify(after.config) !== JSON.stringify(inputs.config) ? [inputs.config.path] : []),
    ...(JSON.stringify(after.recipes) !== JSON.stringify(inputs.recipes) ? ['a recipe'] : []),
    ...(JSON.stringify(after.leads) !== JSON.stringify(inputs.leads) ? ['a lead'] : []),
    ...(JSON.stringify(after.regions) !== JSON.stringify(inputs.regions) ? ['a scene\'s regions'] : []),
    ...(JSON.stringify(after.sink) !== JSON.stringify(inputs.sink) ? [`${inputs.sink?.path}`] : []),
    ...(outBefore && outAfter && outBefore.hash !== outAfter.hash ? ['the served build'] : []),
  ];
  if (changed.length && !['refused', 'error'].includes(rep.outcome)) {
    rep.outcome = 'incomplete';
    rep.eligible = false;
    rep.reasons.unshift(`${changed.join(' and ')} changed during the fit, so it did not measure one frozen build: run it again once nothing edits the game`);
  }
  const files = writeFitFiles(root, outDir, rep, inputs, { kind: targetKind, output: outBefore });
  return { ...rep, inputs, files };
}
export type FitRun = Awaited<ReturnType<typeof runFitWith>>;

/** Does the game folder have a package.json "dev" script (a Vite game: its frozen build is the preview build)? */
function hasDevScript(dir: string) {
  try {
    const pkg: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return typeof field(field(pkg, 'scripts'), 'dev') === 'string';
  } catch {
    return false;
  }
}

/** runFit's options: `say` gets the lines of its wait for the game's browser, `browserWait` is its test seams. */
type RunFitOptions = {
  root: string; cwd: string; id: string; configFile: string; gpu?: boolean; target?: { url?: string | null; dir?: string | null; reuseBuild?: boolean };
  now?: Date; env?: Record<string, string | undefined>; resolvePw?: (dir: string) => ReturnType<typeof resolvePlaywright>; signal?: AbortSignal | null;
  say?: (line: string) => void; browserWait?: BrowserWaitSeams;
};

/**
 * The sleep of the fit's wait for the game's browser, cut short by its cancel (a Ctrl+C aborts `signal`, and the
 * command's own handler keeps the process alive for the report: commands/scene-fit.mts): a fit cancelled while it
 * waits is refused there, nothing run.
 */
function sleepUntilCancelled(signal: AbortSignal | null, id: string) {
  return async (ms: number) => {
    try {
      await delay(Math.max(0, ms), undefined, signal ? { signal } : {});
    } catch (err) {
      if (signal?.aborted) throw fail(`pixelriver scene fit ${id} was cancelled while it waited for the game's browser: nothing run`, 'fit-cancelled');
      throw err;
    }
  };
}

/** Where a fit runs the game (resolveKitTarget's options): the preview build of a game with a dev script. */
const fitTarget = (target: NonNullable<RunFitOptions['target']>, gameDir: string) => ({ dir: target.dir ?? null, url: target.url ?? null, preview: !target.url && hasDevScript(gameDir) });

/**
 * Run a fit in a browser: the configuration, Playwright and the target (kit-driver.mts checkKitTarget: what
 * resolveKitTarget refuses with nothing served, as a Babylon Lite game, a --url that is not http(s) or a --dir that is
 * not there) checked first (no wait and no browser for a bad one), then its turn at the game's browser
 * (browser-run.mts takeBrowserTurn: `say` gets the wait's lines): it waits while the scenario gate or another browser
 * run of the game runs (up to 15 min, then refused: browser-busy; a run inside the gate that holds the gate's record
 * never waits), then records itself from the build until its browser closes and the build's server stops, on error too
 * (fitInTurn).
 */
export async function runFit(opts: RunFitOptions): Promise<FitRun> {
  const { root, cwd, id, target = {}, env = process.env, signal = null } = opts;
  // a configuration that does not fit the game is refused before any wait (fitInTurn reads it again in the turn)
  readFitConfig(root, cwd, id, opts.configFile);
  const gameDir = target.dir ? path.resolve(cwd, target.dir) : root;
  const pw = (opts.resolvePw ?? resolvePlaywright)(gameDir);
  if (!pw) throw fail(`Playwright is not resolvable from the game: ${PLAYWRIGHT_INSTALL_STEPS}`, 'fit-playwright');
  // so is a target it cannot serve (resolveKitTarget checks it again in the turn)
  checkKitTarget(cwd, fitTarget(target, gameDir));
  const releaseRun = await takeBrowserTurn(root, { command: `pixelriver scene fit ${id}` }, { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, sleep: sleepUntilCancelled(signal, id), ...opts.browserWait });
  try {
    return await fitInTurn(opts, pw, gameDir);
  } finally {
    releaseRun();
  }
}

/**
 * The fit in its turn at the game's browser: the configuration read again (the fit runs on it as it is once the wait is
 * over), the inputs hashed before the build, then the frozen build (the preview build of a game with a dev script, the
 * game folder served as it is otherwise; --url is a page PixelRiver cannot freeze, so its run is exploratory), the
 * browser (--gpu: refused when the browser reports a software renderer, never a silent fallback), the sessions and the
 * files.
 */
async function fitInTurn(opts: RunFitOptions, pw: ResolvedPlaywright, gameDir: string): Promise<FitRun> {
  const { root, cwd, id, gpu = false, target = {}, now = new Date(), env = process.env, signal = null } = opts;
  const loaded = readFitConfig(root, cwd, id, opts.configFile);
  // the inputs as they are before the build: one edited while the build runs is a change the run reports
  const inputs = fitInputs(root, loaded);
  const kitTarget = await resolveKitTarget({ cwd, ...fitTarget(target, gameDir), reuseBuild: target.reuseBuild ?? false, env });
  // made once the build is served: a build that fails leaves no empty run folder
  let outDir: string;
  try {
    outDir = runFolder(root, id, now, null, 'fit');
  } catch (err) {
    await kitTarget.stop().catch(() => {});
    throw err;
  }
  const frozenKind = ['preview-build', 'static'].includes(kitTarget.kind);
  const servedDir = frozenKind ? kitTarget.servedDir ?? null : null;
  let browser = null;
  try {
    // Playwright's own signal handlers would close the browser under the fit and exit before any report: a Ctrl+C aborts
    // the run instead, which writes its report (commands/scene-fit.mts) and sets the knobs back where the page is still
    // there (a console that sends Ctrl+C to the browser too, as Windows does, takes the page with it); Playwright's exit
    // handler still ends the browser
    const chromium = pw.chromium;
    browser = await launchWebgl({ launch: (o: Parameters<typeof chromium.launch>[0]) => chromium.launch({ ...o, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }) }, gpu ? { gpu: true } : {}, { pw, dir: gameDir });
    const rh = rendererHead(await probeRenderer(browser), gpu);
    if (gpu && rh.gpu !== true) throw fail(`asked for the GPU, but ${rh.gpu === false ? `the browser reported ${rh.renderer}` : 'the browser\'s renderer could not be read'}: a fit never falls back to another renderer`, 'fit-renderer', 'run without --gpu (software rendering for every capture), or fix the GPU launch (pixelriver playtest --gpu shows it)');
    const live = browser;
    const backend: FitBackend = {
      open: (entry, limit) => openSession({ browser: live, url: kitTarget.url, recipe: entry.recipe, seed: entry.seed, outDir: path.join(outDir, 'shots', entry.scene), staticBuild: servesFiles(kitTarget), readyMs: startLimit(root, gpu), limit }),
    };
    const run = await finishFit({
      root, loaded, inputs, backend, outDir, signal, notFrozen: frozenKind ? null : `the game ran at ${kitTarget.url}, which PixelRiver cannot freeze or hash (--url): run without --url for a proposal`,
      renderer: rh, frozen: servedDir ? () => treeHash(servedDir) : null, targetKind: kitTarget.kind,
      // a static folder serving a kit build: "the kit never installs" does not apply (a page without one is refused as such)
      notes: (kitTarget.notes ?? []).filter((n) => n !== NO_KIT_STATIC_NOTE),
    });
    return run;
  } finally {
    if (browser) await browser.close().catch(() => {});
    await kitTarget.stop().catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------------- applying

/** A proposal file checked as untrusted data: its shape, scene, eligibility, values, sink and payload. */
function checkProposal(raw: unknown, id: string) {
  const bad = (msg: string): never => {
    throw fail(`the proposal is not one PixelRiver can apply: ${msg}`, 'fit-proposal');
  };
  if (!isRecord(raw)) return bad('it is not a JSON object');
  if (raw.kind !== PROPOSAL_KIND || raw.version !== FIT_REPORT_VERSION) bad(`kind must be ${PROPOSAL_KIND} and version ${FIT_REPORT_VERSION}`);
  if (raw.scene !== id) bad(`it is for scene ${show(raw.scene)}, not ${id}`);
  if (raw.eligible !== true || raw.outcome !== 'candidate') {
    const reasons = Array.isArray(raw.reasons) ? raw.reasons.filter((x) => typeof x === 'string').slice(0, 5).join('; ') : '';
    throw fail(`the fit's outcome was ${show(raw.outcome)}, so its proposal is not eligible${reasons ? `: ${reasons}` : ''}`, 'fit-ineligible');
  }
  if (!isRecord(raw.selected) || !Object.keys(raw.selected).length || Object.keys(raw.selected).length > 4) return bad('selected must hold 1-4 knob values');
  const selected: Record<string, FitScalar> = {};
  for (const [k, v] of Object.entries(raw.selected)) {
    if (KNOB_ID_RE.test(k) && !UNSAFE_SEGMENT.test(k) && (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string')) selected[k] = v;
    else bad(`selected.${k.slice(0, 60)} is not a knob value`);
  }
  const knobs = raw.knobs;
  if (!Array.isArray(knobs) || knobs.length !== Object.keys(selected).length) return bad('knobs must list the selected knobs');
  const sink = raw.sink;
  if (!isRecord(sink) || typeof sink.path !== 'string' || typeof sink.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sink.sha256) || !isRecord(sink.payload) || !isRecord(sink.basePayload)) return bad('sink must name the file, its sha256 and the payloads');
  const pathBad = editorPathProblem(sink.path);
  if (pathBad) bad(`sink.path: ${pathBad}`);
  for (const k of knobs) {
    if (!isRecord(k) || typeof k.id !== 'string' || !Object.hasOwn(selected, k.id) || !Array.isArray(k.sinks)) return bad('each knob needs its id and sinks');
    const files = k.sinks.filter((x: unknown) => field(x, 'to') === 'file').map((x: unknown) => field(x, 'path'));
    if (files.length !== 1 || files[0] !== sink.path) bad(`${k.id} does not save to ${sink.path} alone`);
  }
  const inputs = raw.inputs;
  if (!isRecord(inputs) || !isRecord(inputs.config) || typeof inputs.config.path !== 'string' || !isRecord(inputs.source)) return bad('inputs must hold the configuration and the source hashes');
  return { selected, sink: { path: sink.path, sha256: sink.sha256, payload: sink.payload, basePayload: sink.basePayload }, inputs, configPath: inputs.config.path };
}

/** The leaf at a knob id's path ("look.falls.foam": look → falls → foam) of a file sink's values, or undefined. */
const leafAt = (obj: unknown, id: string) => id.split('.').reduce<unknown>((o, k) => (isRecord(o) && Object.hasOwn(o, k) ? o[k] : undefined), obj);

/** Every leaf of a JSON object as [dotted path, value] (arrays are leaves). */
function leaves(obj: Record<string, unknown>, at = ''): Array<[string, unknown]> {
  return Object.entries(obj).flatMap(([k, v]) => (isRecord(v) ? leaves(v, `${at}${k}.`) : [[`${at}${k}`, v] as [string, unknown]]));
}

/**
 * Apply an eligible proposal: the file is checked as untrusted (inside this scene's fit folder, bounded, its shape), the
 * inputs it was fitted on recomputed (configuration, sources, recipes, leads, regions, the sink file's bytes: any change
 * refuses), the payload checked (the selected values, nothing else changed), and the selected values written into the
 * sink's JSON with every other key kept, through the live editor's guarded file write. A receipt (applied.json) goes
 * beside the proposal. Nothing is committed and no review is recorded.
 */
export function applyFitProposal(root: string, cwd: string, id: string, file: string, { now = new Date() }: { now?: Date } = {}) {
  const abs = path.resolve(cwd, file);
  const fitRoot = path.join(root, SCENE_DIR, id, 'fit');
  let real: string;
  let realFits: string;
  try {
    real = realpathSync.native(abs);
    realFits = realpathSync.native(fitRoot);
  } catch {
    throw fail(`no proposal at ${file} (a fit writes .pixelriver/scene/${id}/fit/<run>/proposal.json)`, 'fit-proposal');
  }
  const inside = path.relative(realFits, real);
  if (!inside || !isInsideRel(inside) || path.basename(real) !== 'proposal.json' || toPosix(inside).split('/').length !== 2) throw fail(`a proposal is applied from this scene's own fit folder (.pixelriver/scene/${id}/fit/<run>/proposal.json), not ${file}`, 'fit-proposal');
  if (lstatSync(abs).isSymbolicLink()) throw fail(`${file} is a symbolic link, which PixelRiver does not follow`, 'fit-proposal');
  if (statSync(real).size > MAX_PROPOSAL_BYTES) throw fail(`${file} is over ${MAX_PROPOSAL_BYTES / 1024 / 1024} MB`, 'fit-proposal');
  const runDir = path.dirname(real);
  if (existsSync(path.join(runDir, 'applied.json'))) throw fail(`this proposal was applied already (${rel(root, path.join(runDir, 'applied.json'))})`, 'fit-applied');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(real, 'utf8'));
  } catch {
    throw fail(`${file} is not JSON`, 'fit-proposal');
  }
  const p = checkProposal(raw, id);
  // the inputs as they are now
  let loaded: LoadedFit;
  try {
    loaded = readFitConfig(root, root, id, p.configPath);
  } catch (err) {
    throw fail(`the fit's configuration no longer reads as it did (${err instanceof Error ? err.message.split('\n')[0] : String(err)}): run the fit again`, 'fit-stale');
  }
  const now_ = fitInputs(root, loaded);
  const was = p.inputs;
  const stale: string[] = [];
  const cmp = (what: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) stale.push(what);
  };
  cmp(`the configuration ${p.configPath}`, field(was.config, 'sha256'), now_.config.sha256);
  cmp('the game\'s source files', field(was.source, 'hash'), now_.source.hash);
  cmp('a recipe', was.recipes, now_.recipes);
  cmp('a lead', was.leads, now_.leads);
  cmp('a scene\'s regions', was.regions, now_.regions);
  if (!loaded.sink || loaded.sink.path !== p.sink.path) stale.push(`the save file (the configuration now names ${loaded.sink?.path ?? 'none'})`);
  else if (!loaded.sink.ok) stale.push(`the save file: ${loaded.sink.why}`);
  else if (loaded.sink.sha256 !== p.sink.sha256) stale.push(`${p.sink.path} (it changed since the fit)`);
  if (stale.length) throw fail(`the proposal is stale: ${stale.join(', ')} changed since the fit, so its measurements no longer describe the game. Run the fit again`, 'fit-stale');
  // the selected values: exactly the configuration's knobs, each a value the configuration offers (a colour in the
  // editor's lowercase spelling)
  const ids = loaded.config.knobs.map((k) => k.id);
  if (Object.keys(p.selected).length !== ids.length || !ids.every((k) => Object.hasOwn(p.selected, k))) throw fail(`the proposal selects ${Object.keys(p.selected).join(', ')}, but the configuration tunes ${ids.join(', ')}`, 'fit-proposal');
  for (const k of loaded.config.knobs) {
    const v = p.selected[k.id];
    if (!k.values.some((x) => sameValue(x, v) || (typeof x === 'string' && x.startsWith('#') && x.toLowerCase() === v))) throw fail(`the proposal's ${k.id} ${show(v)} is not one of the configuration's values for it`, 'fit-proposal');
  }
  // the payload: the selected values at their paths, every other knob value as it was at the base
  const base = new Map(leaves(p.sink.basePayload));
  for (const [k, v] of Object.entries(p.selected)) if (!sameValue(leafAt(p.sink.payload, k), v)) throw fail(`the proposal's file payload holds ${show(leafAt(p.sink.payload, k))} for ${k}, not the selected ${show(v)}`, 'fit-proposal');
  for (const [k, v] of leaves(p.sink.payload)) {
    if (Object.hasOwn(p.selected, k)) continue;
    if (!base.has(k) || !sameValue(base.get(k), v)) throw fail(`the proposal's file payload changes ${k}, which the fit did not select`, 'fit-proposal');
  }
  const sinkAbs = path.join(root, ...p.sink.path.split('/'));
  const beforeBuf = readFileSync(sinkAbs);
  const changedMeanwhile = () => fail(`${p.sink.path} changed while it was checked: run the fit again`, 'fit-stale');
  if (sha256(beforeBuf) !== p.sink.sha256) throw changedMeanwhile();
  // the bytes the fit measured, which held a JSON object then (sinkState)
  let before: unknown;
  try {
    before = JSON.parse(beforeBuf.toString('utf8'));
  } catch {
    throw changedMeanwhile();
  }
  if (!isRecord(before)) throw changedMeanwhile();
  // the selected leaves set in a copy of the file: every other key, the knobs' siblings included, kept as it is; a key
  // on the way that holds something else than an object is never replaced
  const next: Record<string, unknown> = structuredClone(before);
  const changed: Array<{ key: string; from: unknown; to: unknown }> = [];
  for (const [k, v] of Object.entries(p.selected)) {
    const keys = k.split('.');
    let o: Record<string, unknown> = next;
    for (const [i, key] of keys.slice(0, -1).entries()) {
      const inner = Object.hasOwn(o, key) ? o[key] : undefined;
      if (isRecord(inner)) o = inner;
      else if (inner === undefined) {
        const made: Record<string, unknown> = {};
        o[key] = made;
        o = made;
      } else throw fail(`${p.sink.path} holds ${String(JSON.stringify(inner)).slice(0, 60)} at ${keys.slice(0, i + 1).join('.')}, not an object: setting ${k} would replace it. Fix the file (the knobs' file sink holds { "<set>": { \u2026 } }), then run the fit again`, 'fit-sink');
    }
    const last = keys[keys.length - 1];
    const from = Object.hasOwn(o, last) ? o[last] : undefined;
    if (!sameValue(from, v)) changed.push({ key: k, from: from === undefined ? null : from, to: v });
    o[last] = v;
  }
  const [written] = writeEditorFiles(root, [{ path: p.sink.path, data: next, what: `scene fit ${id}` }]);
  if (!written.ok) throw fail(`${p.sink.path} was not written: ${written.error}`, 'fit-write');
  const after = sha256(readFileSync(sinkAbs));
  const receipt = { kind: 'pixelriver-scene-fit-applied', version: FIT_REPORT_VERSION, at: now.toISOString(), scene: id, proposal: rel(root, real), sink: { path: p.sink.path, before: p.sink.sha256, after }, changed };
  writeFileSync(path.join(runDir, 'applied.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  return { ...receipt, receipt: rel(root, path.join(runDir, 'applied.json')), preview: hasDevScript(root), recipe: loaded.entries.find((e) => e.scene === id)?.recipe.script ?? loaded.entries[0]?.recipe.script ?? null };
}
export type FitApplied = ReturnType<typeof applyFitProposal>;

// ---------------------------------------------------------------------------------------------------------- text

const knobsLine = (values: Record<string, unknown>) => Object.entries(values).map(([k, v]) => `${k}=${show(v)}`).join(', ');
const regionsLine = (regions: FitScore['regions'], base?: FitScore['regions']) => regions.map((r, i) => `${r.name} ${r.closeness ?? '-'}${base && r.closeness !== null && base[i]?.closeness != null && r.closeness !== base[i].closeness ? ` (${signed(r.closeness - base[i].closeness!)})` : ''}`).join(', ');
const STOP_TEXT: Record<FitStop, string> = {
  precision: 'no better value at the finest step',
  plateau: 'a full pass found nothing better',
  exhausted: 'every combination measured',
  'pass-limit': 'limits.maxPasses reached',
  'candidate-budget': 'limits.maxCandidates reached',
  'capture-budget': 'limits.maxCaptures reached (the final checks\' captures kept)',
  deadline: 'limits.maxSeconds reached',
  cancelled: 'cancelled',
};

/** A fit's report as lines; every line one line (escapeLine), whatever a page put in a value or an error. */
export function fitText(rep: FitRun) {
  const lines: string[] = [];
  const b = rep.budget;
  lines.push(`${rep.scene} fit: ${rep.outcome.toUpperCase()}${rep.stop ? ` (search stop: ${STOP_TEXT[rep.stop]})` : ''}; ${countOf(b.candidates, 'candidate')} measured in ${countOf(b.passes, 'pass', 'passes')}, ${b.captures} of ${b.maxCaptures} captures, ${Math.round(rep.durationMs / 1000)} s${rep.renderer ? `, ${rep.renderer.label}` : ''}`);
  for (const r of rep.reasons) lines.push(`${rep.outcome === 'candidate' ? 'note' : 'why'}: ${r}`);
  if (rep.refusal?.fix) lines.push(`fix: ${rep.refusal.fix}`);
  for (const n of rep.notes) lines.push(`note: ${n}`);
  const t = rep.thresholds;
  if (t) lines.push(`thresholds: the search moves on a gain of at least ${t.requiredGain} (and more than the noise ${t.aggregateNoise}), and the winner gains that much over the baseline; a region may drop at most ${Object.entries(t.allowed).map(([s, a]) => `${s}: ${Object.entries(a).map(([k, v]) => `${k} ${v}`).join(', ')}`).join('; ')}`);
  if (rep.baseline && rep.baseline.score !== null) {
    lines.push(`baseline (${knobsLine(rep.baseline.values)}): ${rep.baseline.score} (${rep.baseline.scenes.map((s) => `${s.scene} ${s.overall}: ${regionsLine(s.regions)}`).join('; ')})`);
  }
  if (rep.selected) {
    lines.push(`selected (candidate ${rep.selected.n}: ${knobsLine(rep.selected.values)}): ${rep.selected.score} (${signed(rep.selected.gain ?? 0)})`);
    if (rep.remeasure) {
      lines.push(`measured again: ${rep.remeasure.selected} against the restored base ${rep.remeasure.restored} (${signed(rep.remeasure.gain)})${rep.remeasure.held ? '' : ': the gain did not hold'}; ${rep.remeasure.scenes.map((s) => `${s.scene}: ${regionsLine(s.selected.regions, rep.baseline?.scenes.find((x) => x.scene === s.scene)?.regions)}`).join('; ')}`);
    }
  } else if (rep.outcome === 'no-improvement') lines.push('selected: none: no candidate beat the baseline by the threshold (keep the current values, or widen the ranges)');
  if (rep.validation) {
    lines.push(`validation: ${rep.validation.ok ? 'passed' : 'FAILED'}: mean ${rep.validation.baseMean} to ${rep.validation.selectedMean} (noise ${rep.validation.noise}); ${rep.validation.scenes.map((v) => `${v.scene}: ${regionsLine(v.selected.regions, v.base.regions)}`).join('; ')}`);
  }
  const counts = new Map<string, number>();
  for (const c of rep.candidates) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);
  if (rep.candidates.length) lines.push(`candidates: ${[...counts].map(([s, n]) => `${n} ${s}`).join(', ')}${b.cached ? `; ${b.cached} already measured (not shot again)` : ''}`);
  const notBack = rep.restoration.scenes.filter((r) => r.back === false);
  if (notBack.length) lines.push(`warning: knobs not back: ${notBack.map((r) => r.scene).join(', ')}`);
  else if (rep.restoration.ok) lines.push('knobs back: every restored frame matches its base within the noise');
  else if (rep.restoration.scenes.length) lines.push('knobs set back (the run stopped before a restored frame could be checked)');
  if (rep.files.sheet) lines.push(`sheet: ${rep.files.sheet} (lead | base | selected, then each region)`);
  lines.push(`report: ${rep.files.fit}${rep.files.proposal ? `; proposal: ${rep.files.proposal}` : ''}`);
  if (rep.outcome === 'candidate' && rep.files.proposal) lines.push(`apply it: pixelriver scene fit ${rep.scene} --apply ${rep.files.proposal} (writes ${rep.sink?.path}), then measure and review the scene again`);
  lines.push('A closer number is evidence for a tuning change, not an accepted scene review: open the sheet and judge it.');
  return lines.map((l) => escapeLine(l)).join('\n');
}

/** An application's lines: what changed, the receipt and the commands that measure and review the scene again. */
export function appliedText(a: FitApplied) {
  const lines = [
    `${a.scene}: applied ${a.proposal} to ${a.sink.path}: ${a.changed.length ? a.changed.map((c) => `${c.key} ${show(c.from)} -> ${show(c.to)}`).join(', ') : 'it already held these values'}`,
    `receipt: ${a.receipt} (sha256 ${a.sink.before.slice(0, 12)} -> ${a.sink.after.slice(0, 12)}); nothing committed`,
    `next: measure the scene on its new values: pixelriver playtest script ${a.recipe ?? '<its recipe>'}${a.preview ? ' --preview' : ''}, then pixelriver scene regions ${a.scene} --capture <its shot>; review it: pixelriver scene packet ${a.scene} (a scene round decides whether the look is accepted)`,
  ];
  return lines.map((l) => escapeLine(l)).join('\n');
}
