// Scenes (pixelriver-target-art references/scene-review.md): the one committed store of a game's scene reviews,
// pixelriver/targets/scenes.json, written only by `pixelriver scene` commands. A scene is a subject reviewed against a locked lead
// image (<state>.png in the wiki's art/targets/: game-targets.mts targetArtDir): its kind, milestone and lead state,
// the script and shot that capture its framing, its named regions (rects as fractions of the lead), its stop rule and its review rounds (scene-record.mts).
// game-targets.json keeps its own schema. Fields this version does not know are kept as they are on every write, so
// a newer PixelRiver's additions survive an older CLI.
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REGION_NAMES, closeness, fitMap, mapRect, measureRegion, regionStats, resampleRect } from './compare.mts';
import { cropFrame } from './sprite.mts';
import { STOP_GAIN, targetArtDir } from './game-targets.mts';
import { heroProblems, parseTechniques } from './hero-rules.mts';
import { CliError } from './output.mts';
import { errorCode, errorMessage, field, isRecord } from './guards.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { decodePng, encodePng } from './png.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { composeWrapped } from './sheet.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';

export const SCENES_FILE = 'pixelriver/targets/scenes.json';
/** Scratch per scene: round copies, region crops (git-ignored). */
export const SCENE_DIR = path.join('.pixelriver', 'scene');
export const MAX_REGIONS = 40;
export const MAX_REGION_NAME = 24;
/** Playtest scripts a scene's packet runs beside its framing script (characters, effects, the backdrop). */
export const MAX_CAPTURE_SET = 12;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A scene's shot: a playtest script's screenshot step name (it names files, so never a path). */
const SHOT_RE = /^[\w.-]{1,60}$/;
export const MAX_SCENE_ID = 40;
/** Scene ids that would collide with a page of the wiki's targets/ folder. */
export const RESERVED_IDS = new Set(['game-targets', 'index', 'scenes']);
/** A scene id's shape: a slug of at most MAX_SCENE_ID characters (RESERVED_IDS are refused besides). */
export const isSceneId = (id: unknown) => SLUG_RE.test(String(id ?? '')) && String(id).length <= MAX_SCENE_ID;
/** `s` on one line, at most `n` characters, cut with "…". */
export const clip = (s: unknown, n: number) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};
export const SCENE_KINDS = Object.freeze(['scene', 'level', 'area', 'feature', 'family', 'character', 'boss', 'screen', 'effect']);
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];
const MAX_WHY = 400;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const empty = (): { version: 1; scenes: Record<string, never> } => ({ version: 1, scenes: {} });

/**
 * A region's hero block as heroProblems (hero-rules.mts) proves it: its techniques, the setup scenario that frames it up
 * close and what the close-up crops.
 */
export type SceneHero = { techniques: string[]; closeup?: string | null; crop?: 'region' | 'frame'; [k: string]: unknown };
/**
 * A named region as validateScenes proves it: its rect (four finite numbers, fractions of the lead), its rect in the
 * game's frame, note, the sha of the lead it was drawn on and its hero block. Its name is only tested as text through
 * String(...) (readScenes takes it as text: the file is PixelRiver's own).
 */
export type SceneRegion = { name: string; rect: number[]; gameRect?: number[] | null; note?: string; sha?: string; hero?: SceneHero | null; [k: string]: unknown };
/**
 * A review round as validateScenes proves it: its number and lens scores; with its capture copy and renderer as scene
 * record writes them (validateScenes does not check those: readScenes takes them as written). Everything else it holds
 * is unchecked.
 */
export type SceneRound = { n: number; lenses: Record<string, number>; capture?: string | null; renderer?: { label: string; key: string; software: boolean; source?: string } | null; [k: string]: unknown };
/**
 * A scene as validateScenes proves it; the fields it does not check (kind, milestone, targetSha, opened…) are unknown.
 * An accepted change's prev, now, at, lead and hud are as scene regions --accept writes them (validateScenes checks
 * its cell and why only).
 */
export type Scene = {
  fromState: string;
  regions: SceneRegion[];
  rounds: SceneRound[];
  stop?: { gain: number; why: string; [k: string]: unknown } | null;
  capture?: { script?: string; shot?: string; [k: string]: unknown } | null;
  accepted?: Array<{ cell: string; why: string; prev: string; now: string; at: string; lead?: string; hud?: { chroma: number; hue: number }; [k: string]: unknown }>;
  captureSet?: string[];
  [k: string]: unknown;
};
/** A scenes file as readScenes returns it: scenes keyed by id. */
export type ScenesData = { version: 1; scenes: Record<string, Scene> };

/**
 * The newest round recorded before the scene's current pass began (0 when every round is the pass's own). `pixelriver scene
 * open` on a closed scene (a reopen), or a first open of a scene that already had rounds (scene set, regions or record
 * made it), starts a new pass: its stop rule, the stop it records and its plateau count only the rounds after this one
 * (a step from this round to the pass's first round counts). The open's `after` mark (the newest round's number then)
 * decides; an open without one (no rounds then) starts at 0.
 */
export function passFloor(scene: Record<string, any>) {
  let floor = 0;
  for (const mark of [scene?.opened, scene?.reopened]) if (isRecord(mark) && typeof mark.after === 'number' && Number.isSafeInteger(mark.after) && mark.after > floor) floor = mark.after;
  return floor;
}

/** The newest round number of a scene (0 with none): what an open marks as `after`. */
export const lastRoundN = (scene: Scene) => (Array.isArray(scene?.rounds) ? scene.rounds : []).reduce((m, r) => (Number.isSafeInteger(r?.n) && r.n > m ? r.n : m), 0);

/** The problems of one region (by index), each naming it. */
function regionProblems(r: unknown, i: number, sceneId: string) {
  const who = `${sceneId}: region ${isRecord(r) && typeof r.name === 'string' ? r.name : i + 1}`;
  if (!isRecord(r)) return [`${who}: not an object`];
  const p: string[] = [];
  if (!SLUG_RE.test(String(r.name ?? '')) || String(r.name).length > MAX_REGION_NAME) p.push(`${who}: the name must be a slug of at most ${MAX_REGION_NAME} characters (e.g. pier, sky)`);
  const rect = r.rect;
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every((v) => typeof v === 'number' && Number.isFinite(v))) p.push(`${who}: rect must be [x, y, w, h] as fractions of the lead`);
  else {
    const [x, y, w, h] = rect;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) p.push(`${who}: rect [${rect.join(', ')}] must lie inside the lead (fractions 0-1, x + w and y + h at most 1, w and h above 0)`);
  }
  if (r.gameRect !== undefined && r.gameRect !== null) {
    const g = r.gameRect;
    if (!Array.isArray(g) || g.length !== 4 || !g.every((v) => typeof v === 'number' && Number.isFinite(v)) || g[0] < 0 || g[1] < 0 || g[2] <= 0 || g[3] <= 0 || g[0] + g[2] > 1.0001 || g[1] + g[3] > 1.0001) p.push(`${who}: gameRect must be [x, y, w, h] as fractions of the game's frame, inside it`);
  }
  if (r.note !== undefined && (typeof r.note !== 'string' || r.note.length > MAX_WHY)) p.push(`${who}: note must be text of at most ${MAX_WHY} characters`);
  if (r.sha !== undefined && (typeof r.sha !== 'string' || !/^[0-9a-f]{40}$/.test(r.sha))) p.push(`${who}: sha must be the sha1 of the lead it was drawn on`);
  p.push(...heroProblems(r.hero, who));
  return p;
}

/** Every problem of a scenes file (empty when valid). */
export function validateScenes(d: unknown) {
  if (!isRecord(d)) return ['the file must hold a JSON object'];
  const p: string[] = [];
  if (d.version !== 1) p.push('version must be 1');
  if (!isRecord(d.scenes)) p.push('scenes must be an object keyed by scene id');
  if (p.length) return p;
  for (const [id, s] of Object.entries(d.scenes as Record<string, unknown>)) {
    if (!SLUG_RE.test(id) || id.length > MAX_SCENE_ID) p.push(`${id}: a scene id must be a slug of at most ${MAX_SCENE_ID} characters`);
    if (!isRecord(s)) {
      p.push(`${id}: not an object`);
      continue;
    }
    if (typeof s.fromState !== 'string' || !SLUG_RE.test(s.fromState)) p.push(`${id}: fromState must be the state of a locked lead (a slug)`);
    if (!Array.isArray(s.regions)) p.push(`${id}: regions must be a list`);
    else {
      if (s.regions.length > MAX_REGIONS) p.push(`${id}: more than ${MAX_REGIONS} regions`);
      const names = new Set();
      s.regions.forEach((r: unknown, i: number) => {
        p.push(...regionProblems(r, i, id));
        if (isRecord(r) && names.has(r.name)) p.push(`${id}: region ${r.name} is named twice`);
        if (isRecord(r)) names.add(r.name);
      });
    }
    if (!Array.isArray(s.rounds)) p.push(`${id}: rounds must be a list`);
    else {
      const seen = new Set();
      for (const r of s.rounds) {
        if (!isRecord(r) || typeof r.n !== 'number' || !Number.isSafeInteger(r.n) || r.n < 1) {
          p.push(`${id}: every round needs its number n (1 or more)`);
          continue;
        }
        if (seen.has(r.n)) p.push(`${id}: round ${r.n} is recorded twice`);
        seen.add(r.n);
        if (!isRecord(r.lenses) || !Object.entries(r.lenses).every(([k, v]) => /^(0[1-9]|1[0-5])$/.test(k) && typeof v === 'number' && v >= 0 && v <= 10)) p.push(`${id}: round ${r.n}: lenses must map 01-15 to scores 0-10`);
      }
    }
    if (s.stop !== undefined && s.stop !== null && !(isRecord(s.stop) && typeof s.stop.gain === 'number' && s.stop.gain > 0 && s.stop.gain <= 5 && typeof s.stop.why === 'string' && s.stop.why.trim())) p.push(`${id}: stop must be { gain (above 0, at most 5), why (the words that set it) }`);
    if (s.capture !== undefined && s.capture !== null && !(isRecord(s.capture) && (s.capture.script === undefined || typeof s.capture.script === 'string') && (s.capture.shot === undefined || typeof s.capture.shot === 'string'))) p.push(`${id}: capture must be { script, shot }`);
    else if (isRecord(s.capture) && typeof s.capture.shot === 'string' && !SHOT_RE.test(s.capture.shot)) p.push(`${id}: capture.shot must be a screenshot step name (letters, digits, . _ -)`);
    if (s.accepted !== undefined && !(Array.isArray(s.accepted) && s.accepted.every((a: unknown) => isRecord(a) && typeof a.cell === 'string' && typeof a.why === 'string' && a.why.trim()))) p.push(`${id}: accepted must be a list of { cell, why, prev, now, at } (pixelriver scene regions --accept writes it)`);
    if (s.captureSet !== undefined && !(Array.isArray(s.captureSet) && s.captureSet.length <= MAX_CAPTURE_SET && s.captureSet.every((x: unknown) => typeof x === 'string' && x.trim()))) p.push(`${id}: captureSet must list at most ${MAX_CAPTURE_SET} playtest scripts (pixelriver scene set --captures)`);
  }
  return p;
}

/**
 * The project's scenes: `data` null when there are none yet. Never throws.
 */
export function readScenes(root: string): { ok: true; data: ScenesData | null } | { ok: false; problems: string[] } {
  const file = path.join(root, SCENES_FILE);
  if (!existsSync(file)) return { ok: true, data: null };
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    return { ok: false, problems: [`${SCENES_FILE} is not valid JSON (${errorMessage(err)})`] };
  }
  const problems = validateScenes(data);
  // the parsed JSON is ScenesData when validateScenes finds nothing: it proved what that type states but a region's
  // name, tested only through String(...) (a list of one matching string passes), a round's capture and renderer and
  // an accepted change's fields but its cell and why, which it does not check (the file is PixelRiver's own: scene
  // regions and scene record write them)
  return problems.length ? { ok: false, problems } : { ok: true, data };
}

/** The data to change: empty when there is none, a refusal when the file is invalid. */
export function loadScenes(root: string) {
  const r = readScenes(root);
  if (!r.ok) throw fail(`${SCENES_FILE} is invalid: ${r.problems.slice(0, 3).join('; ')}`, 'scenes-invalid', 'fix the file by hand (or restore it from git), then run pixelriver scene status');
  return r.data ?? empty();
}

/** Write the store (atomic), rounds sorted by number: updateScenes calls it, under the lock. */
function saveScenes(root: string, data: ScenesData) {
  for (const s of Object.values(data.scenes)) if (Array.isArray(s.rounds)) s.rounds.sort((a, b) => a.n - b.n);
  writeJsonAtomic(path.join(root, SCENES_FILE), data);
}

/** The lock every read-modify-write of the store holds (two scene commands at once never drop each other's change). */
export const SCENES_LOCK = path.join(LOCK_DIR, 'scenes.lock');

/**
 * Change the store under its lock: load it, let `fn` change the data in place, save it; `fn`'s result is returned
 * (nothing is saved when it throws). Slow work (measuring a capture, hashing files) goes before the call, so the lock
 * is held only while the change is applied; `fn` never calls updateScenes itself.
 * @template T
 */
export function updateScenes<T>(root: string, fn: (data: ScenesData) => T): T {
  return withLock(path.join(root, SCENES_LOCK), () => {
    const data = loadScenes(root);
    const out = fn(data);
    saveScenes(root, data);
    return out;
  }, { timeoutMs: 10_000, what: SCENES_FILE });
}

/**
 * The locked leads: images directly in the wiki's art/targets/ (game-targets.mts targetArtDir: the project's own wiki
 * folder), one per game state (<state>.png|jpg|jpeg|webp). None when the folder is not there.
 * @returns state → project-relative posix path
 */
export function lockedLeads(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const art = targetArtDir(root);
  let names: string[] = [];
  try {
    names = readdirSync(path.join(root, art), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch {
    return out;
  }
  for (const n of names) {
    const ext = path.extname(n).toLowerCase();
    const state = path.basename(n, path.extname(n));
    if (IMAGE_EXTS.includes(ext) && SLUG_RE.test(state) && !out.has(state)) out.set(state, `${art}/${n}`);
  }
  return out;
}

const sha1 = (file: string) => createHash('sha1').update(readFileSync(file)).digest('hex');

/** The refusal for a scene with no locked lead, naming the leads there are. */
function noLead(root: string, state: string) {
  const leads = [...lockedLeads(root).keys()];
  return fail(
    `no locked lead for "${state}" in ${targetArtDir(root)}/${leads.length ? ` (locked: ${leads.join(', ')})` : ' (none locked yet)'}`,
    'scene-unknown',
    leads.length ? `name one of them, or pass --from-state <state> on pixelriver scene set <scene>` : 'lock the scene\'s image first (pixelriver targets lock)',
  );
}

/**
 * A scene's lead image: its project-relative path, absolute path and sha1; null when the lead is gone.
 */
export function sceneTarget(root: string, scene: Scene) {
  const rel = lockedLeads(root).get(scene.fromState);
  if (!rel) return null;
  const abs = path.join(root, rel);
  return { rel, abs, sha: sha1(abs) };
}

/**
 * The regions drawn on another image than the scene's lead now is (a relock, or the scene moved to another lead with
 * --from-state): each region keeps the sha of the lead it was drawn on (older stores: the scene's targetSha).
 * @param sha the current lead's sha1
 */
export function staleRegions(scene: Scene, sha: string) {
  return (scene.regions ?? []).filter((r) => {
    const drawn = typeof r.sha === 'string' ? r.sha : scene.targetSha;
    return typeof drawn === 'string' && drawn !== sha;
  });
}

/**
 * A warning naming each region drawn on another image than the scene's lead (a relock, or a --from-state move); it
 * stays until each is redrawn (--add with its name replaces it) or removed. Null when every region is current.
 */
export function relockWarning(root: string, id: string, scene: Scene) {
  const t = sceneTarget(root, scene);
  // a scene opened before its lead was locked (pixelriver scene open: a feature, or an area whose lead comes later) lost nothing
  if (!t && !scene.targetSha && !(scene.regions ?? []).length) return null;
  if (!t) return `the lead ${scene.fromState} is no longer in ${targetArtDir(root)}/: lock it again or retire the scene`;
  const stale = staleRegions(scene, t.sha);
  if (!stale.length) return null;
  const names = stale.map((r) => r.name);
  return `region${names.length === 1 ? '' : 's'} ${names.join(', ')} of ${id} ${names.length === 1 ? 'was' : 'were'} drawn on another image than the ${scene.fromState} lead (${t.rel}) now is: ${names.length === 1 ? 'it measures' : 'they measure'} the wrong part, so rounds leave ${names.length === 1 ? 'it' : 'them'} out. Check each on the lead, then redraw it (pixelriver scene regions ${id} --add ${names[0]}=x,y,w,h --px replaces it) or remove it (--remove ${names[0]})`;
}

/** Stamp each region that has no lead sha yet with the one it was drawn on (the scene's targetSha), before a change. */
function stampRegions(scene: Scene, sha: unknown) {
  if (typeof sha !== 'string') return;
  for (const r of scene.regions ?? []) if (typeof r.sha !== 'string') r.sha = sha;
}

/**
 * The scene to change: existing, or new on a locked lead (fromState, default the id). Refuses an unknown lead.
 */
export function ensureScene(root: string, data: ScenesData, id: string, { fromState = null }: { fromState?: string | null } = {}): { scene: Scene; created: boolean } {
  if (!isSceneId(id)) throw fail(`"${String(id ?? '').slice(0, 60)}" is not a scene id: a slug of at most ${MAX_SCENE_ID} characters (e.g. harbor-dusk)`, 'scene-id');
  if (RESERVED_IDS.has(id)) throw fail(`"${id}" is reserved for a wiki page: pick another scene id`, 'scene-id');
  const existing = data.scenes[id];
  if (existing) {
    if (fromState && fromState !== existing.fromState) {
      if (!lockedLeads(root).has(fromState)) throw noLead(root, fromState);
      // the regions keep the sha of the image they were drawn on, so the relock warning names them on the new lead
      stampRegions(existing, existing.targetSha ?? sceneTarget(root, existing)?.sha);
      existing.fromState = fromState;
      existing.targetSha = sceneTarget(root, existing)?.sha ?? null;
    }
    return { scene: existing, created: false };
  }
  const state = fromState ?? id;
  if (!lockedLeads(root).has(state)) throw noLead(root, state);
  const scene: Scene = { kind: 'scene', milestone: null, fromState: state, targetSha: null, capture: null, stop: null, regions: [], rounds: [] };
  scene.targetSha = sceneTarget(root, scene)?.sha ?? null;
  data.scenes[id] = scene;
  return { scene, created: true };
}

/** A scene that exists, else a refusal naming the scenes there are. */
export function requireScene(data: ScenesData, id: string) {
  const s = data.scenes[id];
  if (s) return s;
  const ids = Object.keys(data.scenes);
  throw fail(`no scene "${String(id ?? '').slice(0, 60)}"${ids.length ? ` (scenes: ${ids.join(', ')})` : ' (none yet)'}`, 'scene-unknown', `start it with pixelriver scene set ${SLUG_RE.test(String(id ?? '')) ? id : '<scene>'} (its lead must be locked)`);
}

/** The first screenshot step's name in a playtest script (the target framing, by convention), or null. */
export function firstShot(root: string, script: string) {
  try {
    const j = JSON.parse(readFileSync(path.resolve(root, script), 'utf8').replace(/^\uFEFF/, ''));
    const steps = Array.isArray(j) ? j : Array.isArray(j?.steps) ? j.steps : [];
    for (const s of steps) {
      if (!isRecord(s) || s.screenshot === undefined) continue;
      const name = typeof s.screenshot === 'string' ? s.screenshot : field(s.screenshot, 'name');
      if (typeof name === 'string' && name) return name;
    }
  } catch {
    // unreadable: no default
  }
  return null;
}

/** What `pixelriver scene set` changes (applySet). */
export type SetSceneOpts = { fromState?: string | null; kind?: string | null; milestone?: string | number | null; script?: string | null; shot?: string | null; stopGain?: string | number | null; why?: string | null; captures?: string[] | 'none' | null; now?: Date };
/**
 * Set a scene's fields (`pixelriver scene set`): kind, milestone, lead state, the capture recipe and the stop rule.
 */
export function setScene(root: string, id: string, opts: SetSceneOpts = {}): { id: string; scene: Scene; created: boolean; notes: string[] } {
  return updateScenes(root, (data) => applySet(root, data, id, opts));
}

/** setScene's change, applied to the loaded store. */
function applySet(root: string, data: ScenesData, id: string, { fromState = null, kind = null, milestone = null, script = null, shot = null, stopGain = null, why = null, captures = null, now = new Date() }: SetSceneOpts = {}) {
  const { scene, created } = ensureScene(root, data, id, { fromState });
  const notes: string[] = [];
  if (kind !== null) {
    if (!SCENE_KINDS.includes(kind)) throw fail(`--kind must be one of ${SCENE_KINDS.join(', ')}`, 'scene-kind');
    // an opened pass's interview answers and plan task belong to its kind: scene open moves them to another
    if (kind !== scene.kind && isRecord(scene.opened)) throw fail(`${id} is an opened ${scene.kind} pass: its interview answers and plan task follow its kind`, 'scene-kind', `pixelriver scene open ${id} --kind ${kind} (moves each answer by its key and rewrites the plan task)`);
    scene.kind = kind;
  }
  if (milestone !== null) {
    const m = /^m?(\d{1,3})$/i.exec(String(milestone).trim());
    if (!m) throw fail('--milestone must look like M3', 'scene-milestone');
    scene.milestone = `M${Number(m[1])}`;
  }
  if (script !== null || shot !== null) {
    const capture: NonNullable<Scene['capture']> = { ...(scene.capture ?? {}) };
    if (script !== null) {
      const rel = toPosix(path.relative(root, path.resolve(root, script)));
      if (!rel || !isInsideRel(rel, path.posix)) throw fail(`${script} is outside the project`, 'scene-script', 'name a playtest script inside the game (e.g. scripts/<scene>.json)');
      if (!existsSync(path.join(root, rel))) throw fail(`${rel} does not exist`, 'scene-script', 'write the target-framing script first (pixelriver playtest --help: script steps)');
      capture.script = rel;
      if (shot === null && !capture.shot) {
        const first = firstShot(root, rel);
        if (first) {
          capture.shot = first;
          notes.push(`shot: ${first} (the script's first screenshot; --shot <name> picks another)`);
        }
      }
    }
    if (shot !== null) {
      if (!SHOT_RE.test(shot)) throw fail('--shot must be a screenshot step name (letters, digits, . _ -)', 'scene-shot');
      capture.shot = shot;
    }
    scene.capture = capture;
  }
  if (captures !== null) {
    // the packet's capture set beside the framing script: each a playtest script inside the game
    const list = captures === 'none' ? [] : captures;
    const rels: string[] = [];
    for (const f of list) {
      const rel = toPosix(path.relative(root, path.resolve(root, f)));
      if (!rel || !isInsideRel(rel, path.posix)) throw fail(`${f} is outside the project`, 'scene-script', 'name playtest scripts inside the game (e.g. scripts/char-guard.json)');
      if (!existsSync(path.join(root, rel))) throw fail(`${rel} does not exist`, 'scene-script', 'write the script first (pixelriver playtest --help: script steps)');
      if (!rels.includes(rel)) rels.push(rel);
    }
    if (rels.length > MAX_CAPTURE_SET) throw fail(`--captures names ${rels.length} scripts: at most ${MAX_CAPTURE_SET}`, 'scene-script');
    if (rels.length) scene.captureSet = rels;
    else delete scene.captureSet;
  }
  if (stopGain !== null) {
    if (stopGain === 'default') {
      // the default is no rule of the scene's own: clearing it, never "restoring" one
      notes.push(scene.stop ? `stop rule cleared (it was +${scene.stop.gain}: "${clip(scene.stop.why, 100)}")` : 'no stop rule was set: nothing to clear');
      scene.stop = null;
    } else {
      const g = Number(stopGain);
      if (!Number.isFinite(g) || g <= 0 || g > 5) throw fail('--stop-gain must be a number above 0 and at most 5 (the mean gain per round under which a round counts as small), or default', 'scene-stop');
      if (typeof why !== 'string' || !why.trim()) throw fail(`--stop-gain needs --why "<the words that set it>": the default is ${STOP_GAIN} over two rounds`, 'scene-stop-why', `pixelriver scene set ${id} --stop-gain ${g} --why "<the user's words>"`);
      if (why.length > MAX_WHY) throw fail(`--why is longer than ${MAX_WHY} characters`, 'scene-stop-why');
      scene.stop = { gain: g, why: why.trim(), at: now.toISOString().replace(/\.\d{3}Z$/, 'Z') };
    }
  } else if (why !== null) throw fail('--why goes with --stop-gain', 'scene-stop-why');
  return { id, scene, created, notes };
}

/** The stop rule of a scene: its override, else Game Targets' default (two rounds, each gaining under STOP_GAIN). */
export function stopRuleOf(scene: Pick<Scene, 'stop'>) {
  return scene?.stop ? { gain: scene.stop.gain, why: scene.stop.why, override: true } : { gain: STOP_GAIN, why: null, override: false };
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/**
 * A name as lowercase-kebab: camelCase and digit runs split ("damBand" -> dam-band, "hudHealth2" -> hud-health-2),
 * spaces, underscores and dots as hyphens, other characters dropped, at most MAX_REGION_NAME. "" when nothing is left.
 */
export function kebabName(name: string) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-zA-Z])(\d)/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_REGION_NAME)
    .replace(/-+$/, '');
}

/**
 * `name=x,y,w,h`: a region, as fractions of the lead, or in lead pixels with `px` (the lead's size converts them).
 */
export function parseRegion(spec: string, leadSize: { width: number; height: number } | null, px: boolean): { name: string; rect: number[]; note?: string; gameRect?: number[]; sha?: string } {
  const text = String(spec ?? '').trim();
  const named = /^([^=\s]+)=([^=]+)$/.exec(text);
  if (named && !SLUG_RE.test(named[1])) {
    const kebab = kebabName(named[1]);
    throw fail(`region names are lowercase-kebab (a-z, 0-9 and single hyphens, at most ${MAX_REGION_NAME} characters): "${named[1].slice(0, 40)}" is not one${kebab ? `: ${named[1].slice(0, 40)} -> ${kebab}` : ''}`, 'scene-region', `--add ${kebab || '<name>'}=${named[2].slice(0, 60)} (e.g. damBand -> dam-band, hudHealth -> hud-health)`);
  }
  const m = /^([a-z0-9]+(?:-[a-z0-9]+)*)=([^=]+)$/.exec(text);
  if (!m) throw fail(`--add takes name=x,y,w,h (got "${text.slice(0, 60)}"), e.g. --add pier=0.098,0.139,0.195,0.208 or --add pier=150,120,300,180 --px`, 'scene-region');
  if (m[1].length > MAX_REGION_NAME) throw fail(`the region name ${m[1]} is longer than ${MAX_REGION_NAME} characters`, 'scene-region');
  const nums = m[2].split(',').map((v) => Number(v.trim()));
  if (nums.length !== 4 || !nums.every(Number.isFinite)) throw fail(`${m[1]}: x,y,w,h must be four numbers`, 'scene-region');
  let rect = nums;
  if (px) {
    if (!leadSize) throw fail('--px needs the lead image to read its size', 'scene-region');
    rect = [nums[0] / leadSize.width, nums[1] / leadSize.height, nums[2] / leadSize.width, nums[3] / leadSize.height];
  } else if (nums.some((v) => v > 1)) {
    throw fail(`${m[1]}: ${nums.join(',')} looks like pixels: add --px (the lead's pixels), or give fractions 0-1`, 'scene-region');
  }
  rect = rect.map(round4);
  const problems = regionProblems({ name: m[1], rect }, 0, 'region');
  if (problems.length) throw fail(problems[0].replace(/^region: region /, ''), 'scene-region');
  return { name: m[1], rect };
}

/**
 * A region's rect in the game's frame (`--game-rect x,y,w,h`), where the game's layout differs from the lead's:
 * fractions of the capture, or its pixels with `px` (`captureSize` converts them).
 */
export function parseGameRect(spec: string, captureSize: { width: number; height: number } | null, px: boolean): number[] {
  const nums = String(spec ?? '').split(',').map((v) => Number(v.trim()));
  if (nums.length !== 4 || !nums.every(Number.isFinite)) throw fail(`--game-rect takes x,y,w,h (got "${String(spec ?? '').slice(0, 60)}")`, 'scene-region');
  let rect = nums;
  if (px) {
    if (!captureSize) throw fail('--game-rect in pixels (--px) needs a capture to read its size: pass --capture <png>', 'scene-region');
    rect = [nums[0] / captureSize.width, nums[1] / captureSize.height, nums[2] / captureSize.width, nums[3] / captureSize.height];
  } else if (nums.some((v) => v > 1)) throw fail(`--game-rect ${nums.join(',')} looks like pixels: add --px (the capture's pixels), or give fractions 0-1`, 'scene-region');
  rect = rect.map(round4);
  const problems = regionProblems({ name: 'game', rect: [0, 0, 1, 1], gameRect: rect }, 0, 'region');
  if (problems.length) throw fail(problems[0].replace(/^region: region game: /, '--game-rect: '), 'scene-region');
  return rect;
}

/** What `pixelriver scene regions` changes (applyRegions). */
export type RegionOpts = { add?: string[]; remove?: string[]; px?: boolean; note?: unknown; gameRect?: number[] | null };
/**
 * Add, replace or remove named regions (`pixelriver scene regions --add/--remove`); a scene not started yet starts on its
 * locked lead. `gameRect` (one --add only) is the region's rect in the game's frame when its layout differs.
 */
export function editRegions(root: string, id: string, opts: RegionOpts): { scene: Scene; added: string[]; replaced: string[]; removed: string[] } {
  return updateScenes(root, (data) => applyRegions(root, data, id, opts));
}

/** editRegions' change, applied to the loaded store. */
function applyRegions(root: string, data: ScenesData, id: string, { add = [], remove = [], px = false, note = null, gameRect = null }: RegionOpts) {
  const { scene } = ensureScene(root, data, id);
  const target = sceneTarget(root, scene);
  const leadSize = target ? decodePng(readFileSync(target.abs)) : null;
  const added: string[] = [];
  const replaced: string[] = [];
  const removed: string[] = [];
  // regions drawn before this edit keep the lead they were drawn on; only those added or redrawn now take the current one
  stampRegions(scene, scene.targetSha);
  for (const name of remove) {
    const i = scene.regions.findIndex((r) => r.name === name);
    if (i < 0) throw fail(`${id} has no region "${String(name).slice(0, 40)}"${scene.regions.length ? ` (regions: ${scene.regions.map((r) => r.name).join(', ')})` : ''}`, 'scene-region');
    scene.regions.splice(i, 1);
    removed.push(name);
  }
  if (gameRect && add.length !== 1) throw fail('--game-rect goes with one --add (the region it belongs to)', 'scene-region');
  for (const spec of add) {
    const r = parseRegion(spec, leadSize, px);
    if (note) r.note = String(note).slice(0, MAX_WHY);
    if (gameRect) r.gameRect = gameRect;
    if (target) r.sha = target.sha;
    const i = scene.regions.findIndex((x) => x.name === r.name);
    if (i >= 0) {
      scene.regions[i] = { ...scene.regions[i], ...r };
      replaced.push(r.name);
    } else {
      scene.regions.push(r);
      added.push(r.name);
    }
  }
  if (scene.regions.length > MAX_REGIONS) throw fail(`${id} would have ${scene.regions.length} regions: at most ${MAX_REGIONS}`, 'scene-region');
  if (target && !scene.targetSha) scene.targetSha = target.sha;
  return { scene, added, replaced, removed };
}

/** What `pixelriver scene hero` changes (applyHero). */
export type HeroOpts = { techniques?: unknown; closeup?: unknown; crop?: unknown };
/**
 * Make a named region a hero element, change it, or (techniques 'none') make it a plain region again: its technique
 * list, the setup scenario that frames it up close, and what the close-up crops (`region`: the region's rect, for a
 * close-up state with the lead's framing; `frame`: the whole frame). hero-rules.mts caps its scores.
 */
export function setHero(root: string, id: string, name: string, opts: HeroOpts = {}): { scene: Scene; region: SceneRegion; cleared: boolean } {
  return updateScenes(root, (data) => applyHero(data, id, name, opts));
}

/** setHero's change, applied to the loaded store. */
function applyHero(data: ScenesData, id: string, name: string, { techniques = null, closeup = null, crop = null }: HeroOpts = {}) {
  const scene = requireScene(data, id);
  const region = scene.regions.find((r) => r.name === name);
  if (!region) throw fail(`${id} has no region "${String(name ?? '').slice(0, 40)}"${scene.regions.length ? ` (regions: ${scene.regions.map((r) => r.name).join(', ')})` : ''}`, 'scene-region', `name it first: pixelriver scene regions ${id} --add ${name ?? '<name>'}=x,y,w,h --px`);
  if (techniques === 'none') {
    const cleared = Boolean(region.hero);
    delete region.hero;
    return { scene, region, cleared };
  }
  const hero: Record<string, unknown> & { techniques?: string[] } = { ...(region.hero ?? {}) };
  if (techniques !== null) hero.techniques = parseTechniques(techniques);
  if (closeup !== null) hero.closeup = closeup === 'none' ? null : closeup;
  if (crop !== null) hero.crop = crop;
  if (!hero.techniques?.length) throw fail(`a hero element needs its techniques: --techniques "<technique>, <technique>, …" (e.g. "flow-map foam, normal waves, broken lamp reflections, impact churn, lit spray")`, 'scene-hero');
  if (hero.closeup === undefined) hero.closeup = null;
  const problems = heroProblems(hero, `${id}: region ${name}`);
  if (problems.length) throw fail(problems[0], 'scene-hero');
  // heroProblems found nothing: a SceneHero
  region.hero = hero as SceneHero;
  return { scene, region, cleared: false };
}

/** The hero regions of a scene. */
export const heroRegions = (scene: Pick<Scene, 'regions'> | null | undefined) => (scene?.regions ?? []).filter((r) => isRecord(r.hero) && Array.isArray(r.hero.techniques) && r.hero.techniques.length);

/** The 3x3 thirds (compare.mts REGION_NAMES) as regions, for a scene with none named. */
export const THIRDS = Object.freeze(REGION_NAMES.map((name, i) => Object.freeze({ name, rect: Object.freeze([(i % 3) / 3, Math.floor(i / 3) / 3, 1 / 3, 1 / 3]) })));

// --------------------------------------------------------------------------------------------------- renderers

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/**
 * "NVIDIA GeForce RTX 3060, D3D11" from an ANGLE renderer string, "ANGLE (<vendor>, <device> [(0x…) <api>], <backend>)",
 * split at its top-level commas (a Mesa device or backend has parentheses of its own); the string itself (clipped)
 * otherwise.
 */
function gpuName(webgl: unknown) {
  const inner = /^ANGLE \((.*)\)\s*$/i.exec(String(webgl ?? ''))?.[1];
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of inner ?? '') {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim());
  if (parts.length < 3) return clip(webgl, 60);
  const device = parts.slice(1, -1).join(', ').replace(/\s*\(0x[0-9a-f]+\).*$/i, '').replace(/\s+Direct3D\S*.*$/i, '').trim();
  return clip(`${device}, ${parts.at(-1)}`, 80);
}

/**
 * A renderer as a round stores it: { label, key, software }. `key` is software or gpu: rounds compare like for like
 * only within one key. Takes a playtest report's renderer ({ webgl, software }), a stored one, or a word (gpu,
 * swiftshader, software, or any label).
 */
export function rendererInfo(r: unknown): { label: string; key: 'software' | 'gpu'; software: boolean } | null {
  if (isRecord(r) && typeof r.key === 'string' && typeof r.label === 'string') return { label: r.label, key: r.key === 'software' ? 'software' : 'gpu', software: r.key === 'software' };
  if (isRecord(r) && typeof r.webgl === 'string' && r.webgl) {
    const software = typeof r.software === 'boolean' ? r.software : SOFTWARE_RE.test(r.webgl);
    return { label: software ? 'SwiftShader (software)' : `GPU (${gpuName(r.webgl)})`, key: software ? 'software' : 'gpu', software };
  }
  if (typeof r === 'string' && r.trim()) {
    const s = r.trim();
    const software = SOFTWARE_RE.test(s);
    if (/^gpu$/i.test(s)) return { label: 'GPU', key: 'gpu', software: false };
    if (/^(swiftshader|software)$/i.test(s)) return { label: 'SwiftShader (software)', key: 'software', software: true };
    return { label: clip(s, 80), key: software ? 'software' : 'gpu', software };
  }
  return null;
}

/** A run folder under .pixelriver/ that holds a report.json, with its PNGs. */
type CaptureRun = { dir: string; pngs: { file: string; size: number; mtimeMs: number }[] };
/**
 * Every run folder under .pixelriver/ that holds a report.json (playtest runs, script captures written anywhere with --out),
 * with its PNGs (size, mtime): built once, then `rendererOfCapture` and `latestCapture` read it.
 */
export function captureRuns(root: string, { maxDirs = 6000 }: { maxDirs?: number } = {}) {
  const runs: CaptureRun[] = [];
  let seen = 0;
  const skip = new Set(['node_modules', 'scene', 'retired', 'cache', 'preview-build', 'prod-build']);
  const visit = (dir: string, depth: number): void => {
    if (seen++ > maxDirs) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === 'report.json')) {
      const pngs: CaptureRun['pngs'] = [];
      for (const e of entries) {
        if (!e.isFile() || !/\.png$/i.test(e.name)) continue;
        try {
          const st = statSync(path.join(dir, e.name));
          pngs.push({ file: path.join(dir, e.name), size: st.size, mtimeMs: st.mtimeMs });
        } catch {
          // gone meanwhile
        }
      }
      runs.push({ dir, pngs });
    }
    if (depth >= 5) return;
    for (const e of entries) if (e.isDirectory() && !(depth === 0 && skip.has(e.name)) && e.name !== 'node_modules') visit(path.join(dir, e.name), depth + 1);
  };
  visit(path.join(root, '.pixelriver'), 0);
  return runs;
}

/** A run folder's report.json, or null. */
function readReport(dir: string) {
  try {
    const rep = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8').replace(/^\uFEFF/, ''));
    return isRecord(rep) ? rep : null;
  } catch {
    return null;
  }
}

/** Does a report list this screenshot (by file name)? True when it lists none, as older reports did. */
function reportLists(rep: Record<string, unknown>, name: string) {
  if (!Array.isArray(rep.screenshots) || !rep.screenshots.length) return true;
  const want = name.toLowerCase();
  return rep.screenshots.some((s: unknown) => typeof s === 'string' && s.split(/[\\/]/).pop()!.toLowerCase() === want);
}

/**
 * The renderer of the run a capture came from: the report.json beside it (a playtest run's own shot), else the
 * report.json beside a PNG with the same bytes (a copy of the shot, as hand-run rounds kept).
 * @param captureFile absolute
 */
export function rendererOfCapture(root: string, captureFile: string, runs: ReturnType<typeof captureRuns> | null = null): { renderer: NonNullable<ReturnType<typeof rendererInfo>>; report: string } | null {
  let size: number;
  try {
    size = statSync(captureFile).size;
  } catch {
    return null;
  }
  const own = readReport(path.dirname(captureFile));
  const ownRenderer = own && reportLists(own, path.basename(captureFile)) ? rendererInfo(own.renderer) : null;
  if (ownRenderer) return { renderer: ownRenderer, report: toPosix(path.relative(root, path.join(path.dirname(captureFile), 'report.json'))) };
  let hash: string | null = null;
  for (const run of runs ?? captureRuns(root)) {
    for (const p of run.pngs) {
      // the capture's own folder was read above
      if (p.size !== size || path.resolve(p.file) === path.resolve(captureFile)) continue;
      hash ??= sha1(captureFile);
      if (sha1(p.file) !== hash) continue;
      const renderer = rendererInfo(readReport(run.dir)?.renderer);
      if (renderer) return { renderer, report: toPosix(path.relative(root, path.join(run.dir, 'report.json'))) };
    }
  }
  return null;
}

/**
 * The scene's capture to measure when none is given: the latest recorded round's copy, else the newest run anywhere
 * under .pixelriver/ (playtest runs and script captures written with --out) whose report names the scene's script and that
 * holds its shot. Each with the renderer it was captured on, when known.
 */
export function latestCapture(root: string, id: string, scene: Scene, { runs = null }: { runs?: ReturnType<typeof captureRuns> | null } = {}): { file: string; source: string; round?: number; renderer: string | null } | null {
  const last = [...(scene.rounds ?? [])].sort((a, b) => b.n - a.n).find((r) => r.capture && existsSync(path.join(root, r.capture)));
  // the find above kept a round with its capture
  if (last) return { file: path.join(root, last.capture!), source: `round ${last.n}'s capture`, round: last.n, renderer: last.renderer?.label ?? null };
  const script = scene.capture?.script;
  const shot = scene.capture?.shot;
  if (!script || !shot) return null;
  const want = `${shot}.png`.toLowerCase();
  const found: { run: CaptureRun; png: CaptureRun['pngs'][number] }[] = [];
  for (const run of runs ?? captureRuns(root)) {
    const png = run.pngs.find((p) => path.basename(p.file).toLowerCase() === want);
    if (png) found.push({ run, png });
  }
  found.sort((a, b) => b.png.mtimeMs - a.png.mtimeMs);
  for (const { run, png } of found.slice(0, 400)) {
    const rep = readReport(run.dir);
    // scriptKey: the script's path from the project root (`script` is from where the run started; older reports have only it)
    if (!rep || toPosix(String((typeof rep.scriptKey === 'string' ? rep.scriptKey : rep.script) ?? '')) !== script) continue;
    return { file: png.file, source: `playtest run ${toPosix(path.relative(root, run.dir))} of ${script}`, renderer: rendererInfo(rep.renderer)?.label ?? null };
  }
  return null;
}

/** "3 h old" for a file. */
export function ageOf(file: string, now: number = Date.now()) {
  try {
    const min = Math.max(0, Math.round((now - statSync(file).mtimeMs) / 60000));
    return min < 90 ? `${min} min old` : min < 48 * 60 ? `${Math.round(min / 60)} h old` : `${Math.round(min / 1440)} days old`;
  } catch {
    return 'age unknown';
  }
}

/**
 * measureRegion for a region the game shows elsewhere (its gameRect, fractions of the capture): the capture's crop at
 * the game rect, the lead's at its own rect resampled to the capture's scale (the fit), so detail compares like for
 * like even when the two crops differ in size.
 */
function measureMoved(lead: ReturnType<typeof decodePng>, capture: ReturnType<typeof decodePng>, rect: readonly number[], gameRect: number[]) {
  const fit = fitMap(lead, capture);
  const cr = mapRect(gameRect, capture);
  const tr = mapRect(rect, lead);
  if (!cr.width || !cr.height || !tr.width || !tr.height) return null;
  const w = Math.max(1, Math.round(tr.width * fit.scale));
  const h = Math.max(1, Math.round(tr.height * fit.scale));
  const tCrop = resampleRect(lead, tr, w, h);
  const cCrop = cropFrame(capture, cr);
  const t = regionStats(tCrop);
  const c = regionStats(cCrop);
  return { targetRect: tr, captureRect: cr, fit, target: t, capture: c, ...closeness(t, c), crops: { target: tCrop, capture: cCrop } };
}

/** One region's numbers as measureRegion or measureMoved give them. */
type Measured = NonNullable<ReturnType<typeof measureRegion> | ReturnType<typeof measureMoved>>;
/** A row of measureScene: a region outside the capture (empty), or its numbers and crops (the crops are not returned). */
type RegionRow =
  | { name: string; rect: readonly number[]; empty: true; note?: undefined; closeness?: undefined; crops?: undefined }
  | ({ name: string; rect: readonly number[]; empty?: undefined; note: string | null; closeness: Measured['closeness']; terms: { tone: Measured['tone']; colour: Measured['colour']; detail: Measured['detail'] }; clipped: boolean; crops: Measured['crops'] } & Pick<Measured, 'targetRect' | 'captureRect' | 'target' | 'capture'>);

/**
 * Measure a scene's regions on a capture against its lead: each region's numbers and closeness, plus a whole-frame
 * row. With `out`, writes t-<region>.png and c-<region>.png (the same size), sheet.png (one row per region: target |
 * capture) and regions.json there.
 * @param captureFile absolute
 */
export function measureScene(root: string, id: string, scene: Scene, captureFile: string, { only = null, out = null }: { only?: readonly unknown[] | null; out?: string | null } = {}) {
  const target = sceneTarget(root, scene);
  if (!target) throw noLead(root, scene.fromState);
  let capture: ReturnType<typeof decodePng>;
  try {
    capture = decodePng(readFileSync(captureFile));
  } catch (err) {
    throw fail(errorCode(err) === 'ENOENT' ? `no such capture: ${toPosix(captureFile)}` : `${toPosix(captureFile)} is not a PNG this decoder reads (${errorMessage(err)})`, 'scene-capture');
  }
  const lead = decodePng(readFileSync(target.abs));
  const named = scene.regions?.length > 0;
  let regions: ReadonlyArray<Pick<SceneRegion, 'name' | 'gameRect' | 'note'> & { rect: readonly number[] }> = named ? scene.regions : THIRDS;
  if (only?.length) {
    const unknown = only.filter((n) => !regions.some((r) => r.name === n));
    if (unknown.length) throw fail(`${id} has no region ${unknown.join(', ')} (regions: ${regions.map((r) => r.name).join(', ')})`, 'scene-region');
    regions = regions.filter((r) => only.includes(r.name));
  }
  const rows: RegionRow[] = [];
  const files: string[] = [];
  if (out) mkdirSync(out, { recursive: true });
  for (const r of regions) {
    const m = Array.isArray(r.gameRect) ? measureMoved(lead, capture, r.rect, r.gameRect) : measureRegion(lead, capture, r.rect);
    if (!m) {
      rows.push({ name: r.name, rect: r.rect, empty: true });
      continue;
    }
    rows.push({ name: r.name, rect: r.rect, note: r.note ?? null, targetRect: m.targetRect, captureRect: m.captureRect, target: m.target, capture: m.capture, closeness: m.closeness, terms: { tone: m.tone, colour: m.colour, detail: m.detail }, clipped: m.captureRect.clipped, crops: m.crops });
  }
  const whole = measureRegion(lead, capture, [0, 0, 1, 1]);
  const fit = whole?.fit ?? null;
  let sheet: string | null = null;
  if (out) {
    for (const row of rows.filter((x) => !x.empty)) {
      const t = path.join(out, `t-${row.name}.png`);
      const c = path.join(out, `c-${row.name}.png`);
      // a row that is not empty has its crops
      writeFileSync(t, encodePng(row.crops!.target));
      writeFileSync(c, encodePng(row.crops!.capture));
      files.push(t, c);
    }
    const live = rows.filter((x) => !x.empty);
    if (live.length) {
      // one cell per region, wrapped into rows of at most 1600 px: a full-width strip stacks its pair
      const grid = composeWrapped(live.map((row) => [{ img: row.crops!.target, label: `${row.name} target` }, { img: row.crops!.capture, label: `${row.name} game ${row.closeness}` }]), { height: 240 });
      sheet = path.join(out, 'sheet.png');
      writeFileSync(sheet, encodePng(grid));
    }
  }
  const strip = (row: RegionRow) => {
    const { crops, ...rest } = row;
    return rest;
  };
  const result = {
    scene: id,
    target: target.rel,
    capture: toPosix(path.relative(root, captureFile)) || toPosix(captureFile),
    sizes: { target: [lead.width, lead.height], capture: [capture.width, capture.height] },
    fit: fit ? { scale: Math.round(fit.scale * 10000) / 10000, dx: Math.round(fit.dx), dy: Math.round(fit.dy), aspectDiff: fit.aspectDiff, clipped: fit.clipped } : null,
    named,
    regions: rows.map(strip),
    frame: whole ? { target: whole.target, capture: whole.capture, closeness: whole.closeness, terms: { tone: whole.tone, colour: whole.colour, detail: whole.detail } } : null,
    sheet: sheet ? toPosix(path.relative(root, sheet)) : null,
    files: files.map((f) => toPosix(path.relative(root, f))),
  };
  if (out) writeFileSync(path.join(out, 'regions.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

/**
 * One region's closeness per name, for a round: the regions drawn on the current lead only (staleRegions are left
 * out). Null when none are named and current, or the capture is missing.
 */
export function roundRegions(root: string, id: string, scene: Scene, captureFile: string | null) {
  if (!scene.regions?.length || !captureFile || !existsSync(captureFile)) return null;
  try {
    const target = sceneTarget(root, scene);
    const stale = new Set(target ? staleRegions(scene, target.sha).map((r) => r.name) : []);
    const only = scene.regions.map((r) => r.name).filter((n) => !stale.has(n));
    if (!only.length) return null;
    const m = measureScene(root, id, scene, captureFile, { only });
    const out = Object.fromEntries(m.regions.filter((r) => !r.empty).map((r) => [r.name, r.closeness]));
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

/**
 * The scene a locked lead belongs to, for the pointer lines in `pixelriver compare` and `pixelriver zoom`: the scene whose lead it
 * is, else the lead's state (the id a new scene would take). Null when the file is not a locked lead.
 * @param file absolute or project-relative
 */
export function sceneOfLead(root: string, file: string): { id: string; state: string; regions: unknown[]; exists: boolean } | null {
  const rel = toPosix(path.relative(root, path.resolve(root, file)));
  const dir = path.posix.dirname(rel);
  if (dir.toLowerCase() !== targetArtDir(root).toLowerCase()) return null;
  const state = path.posix.basename(rel, path.posix.extname(rel));
  if (lockedLeads(root).get(state)?.toLowerCase() !== rel.toLowerCase()) return null;
  const read = readScenes(root);
  const scenes = read.ok && read.data ? Object.entries(read.data.scenes) : [];
  const hit = scenes.find(([id, s]) => id === state && s.fromState === state) ?? scenes.find(([, s]) => s.fromState === state);
  return hit ? { id: hit[0], state, regions: hit[1].regions.map((r) => r.name), exists: true } : { id: state, state, regions: [], exists: false };
}

