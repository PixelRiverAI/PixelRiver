// Game Targets (pixelriver-target-art references/game-targets.md): what the locked target images mean for the game, as a
// long list of checkable targets. pixelriver/targets/game-targets.json is the one source (written only through `pixelriver targets
// lock|add|set|score|aim|decide` and `pixelriver scene record`, which records a scene round's scores); every change re-renders the wiki page targets/game-targets.md from it.
// A lock copies the chosen images to the wiki's art/targets/ (a game state's lead at <state>.<ext>, the other checked
// images to alternates/, a subject review's images to subjects/<slug>/). The wiki is the project's own (project.json
// paths.wiki, else pixelriver/wiki: wikiRelOf), so the page and the images are where the wiki commands read them.
// Target checks are passes: a fresh agent's scores 0.0-10.0 with typed evidence; the check weighs them by importance
// against the user's aim and calls diminishing returns after two small gains in a row. A target whose source is the
// builder's own design choice (source kind `decision`) is scored but kept out of the weighted score and the aim: the
// score says how close the game is to the creator's picture and spec, never how well it follows its own choices.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime, localDate } from './dates.mts';
import { normalizeText } from './frontmatter.mts';
import { errorMessage, isRecord } from './guards.mts';
import { CliError } from './output.mts';
import { QUICK_PICTURE_FIX, foldCase, isInsideRel, quickPictureIn, toPosix } from './paths.mts';
import { PROJECT_FILE, readProject, wikiFolderProblem } from './project.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { styled, textStyle } from './eol.mts';
import { fenceBlanked } from './fences.mts';

export const TARGETS_FILE = 'pixelriver/targets/game-targets.json';
/** The wiki folder of a project whose project.json names none (project-relative). */
export const DEFAULT_WIKI = 'pixelriver/wiki';
/** Inside the wiki: the Game Targets page, the look-review rounds page and the folder of locked target images. */
export const TARGETS_PAGE_REL = 'targets/game-targets.md';
export const ROUNDS_PAGE_REL = 'art/targets/rounds.md';
export const TARGET_ART_REL = 'art/targets';

/**
 * The project's wiki folder, project-relative with forward slashes: project.json `paths.wiki`, else DEFAULT_WIKI (also
 * for a folder with no project.json). The rule is wiki.mts wikiRootFor's: a paths.wiki that is no folder inside the
 * project is refused with the same error. A project.json that does not read throws (project.mts readProject).
 * @param root the project root
 * @param [project] the project as already read (null: none); read from `root` when not given
 */
export function wikiRelOf(root: string, project?: Record<string, any> | null) {
  const p = project !== undefined ? project : existsSync(path.join(root, PROJECT_FILE)) ? readProject(root) : null;
  const given = p && typeof p.paths?.wiki === 'string' && p.paths.wiki ? p.paths.wiki : null;
  if (given === null) return DEFAULT_WIKI;
  const problem = wikiFolderProblem(given)?.replace(/^it /, '');
  if (problem) throw new CliError(`pixelriver/project.json paths.wiki "${given.slice(0, 120)}" ${problem} (it must be a folder inside the project); set it with: pixelriver project set paths.wiki=pixelriver/wiki`, 1, { error: { code: 'wiki-path-outside' } });
  return path.posix.normalize(given.replace(/\\/g, '/')).replace(/\/+$/, '');
}
/** The project's folder of locked target images, project-relative (`project` as wikiRelOf). */
export const targetArtDir = (root: string, project?: Parameters<typeof wikiRelOf>[1]) => `${wikiRelOf(root, project)}/${TARGET_ART_REL}`;
/** A target's life: proposed (a finding not yet answered), accepted, deferred or dropped (with a reason), superseded. */
export const STATES: readonly unknown[] = Object.freeze(['proposed', 'accepted', 'deferred', 'dropped', 'superseded']);
/** The categories every breakdown walks; any other slug is allowed when the images ask for one. */
export const CATEGORIES: readonly unknown[] = Object.freeze(['art-style', 'palette', 'lighting', 'camera', 'composition', 'characters', 'creatures', 'environments', 'terrain', 'architecture', 'vegetation', 'props', 'materials', 'sky', 'vfx', 'ui', 'animation', 'features', 'mechanics', 'mood', 'audio', 'performance']);
/**
 * Where a target came from: a mark on an image, a note, the image itself (its sizes, shares and colours measured on
 * it), the creator's written spec, something present but never mentioned, or the builder's own design choice
 * (`decision`: kept out of the weighted score and the aim).
 */
export const SOURCE_KINDS: readonly unknown[] = Object.freeze(['mark', 'note', 'image', 'spec', 'implied', 'decision']);
/** A target that restates the builder's own choice: scored as the build following it, never as the look. */
export const isAgentChoice = (t: unknown): boolean => isRecord(t) && isRecord(t.source) && t.source.kind === 'decision';
/** An accepted target the weighted score and the aim count: accepted, and from the creator's picture or spec. */
export const countsInScore = (t: unknown): boolean => isRecord(t) && t.state === 'accepted' && !isAgentChoice(t);
/** A number a look target can only take from measuring the picture: px, a percentage, a fraction, a grid, a hex colour. */
const MEASURE_RE = /\b\d+(?:\.\d+)?\s*(?:px|%)|\b\d{2,5}\s*[x×]\s*\d{2,5}\b|\b1\s*\/\s*\d+\b|#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/i;
/** A source ref that says the number was measured on the picture ("measured: hero 21% of the frame height"). */
const MEASURED_RE = /\bmeasured\b/i;
/** The evidence a score may cite (evidence.mts kinds, plus a compare sheet, an image and a `pixelriver perf hitch` report). */
export const SCORE_EVIDENCE = Object.freeze(['capture', 'scenario', 'unit', 'browser', 'boot', 'device', 'owner', 'compare', 'image', 'perf']);
export const PASS_SCOPES = Object.freeze(['milestone', 'finishing', 'other']);
/**
 * A scene round's pass (`pixelriver scene record`): the few targets one scene review scored. It is never a point of the
 * trend (a scene pass scores 2-4 of ~50 targets, so its weighted score is near zero and three in a row would read as
 * diminishing returns), and re-recording the round replaces its pass (one pass per scene round, found by its `by`).
 */
export const SCENE_SCOPE = 'scene';
/** The passes the trend, diminishing returns and the latest decision are judged on: every pass but scene passes. */
export const trendPasses = (data: TargetsData | null) => (data?.passes ?? []).filter((p) => p.scope !== SCENE_SCOPE);
export const DECISIONS: readonly unknown[] = Object.freeze(['continue', 'stop', 'change']);
export const ID_RE = /^GT-[a-z0-9]+(-[a-z0-9]+)*-\d{2,3}$/;
/**
 * The aim until the user's words set another: the weighted score at the bar, every essential target held to AIM_FLOOR,
 * every important one to MISSING_BELOW.
 */
export const DEFAULT_AIM: Readonly<{ min: number; importance: 1 | 2 | 3 }> = Object.freeze({ min: 8, importance: 3 });
/** No target the aim holds may score below this (or below the aim itself, when that is lower). */
export const AIM_FLOOR = 7;
/** An important target (importance 2) below this is missing, or as good as (4: present but wrong in a deciding feature): no weighted score makes up for it. */
export const MISSING_BELOW = 4;
/** Diminishing returns: two passes in a row, each raising the weighted score by less than this. */
export const STOP_GAIN = 0.5;
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const CATEGORY_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EVIDENCE_RE = new RegExp(`^(${SCORE_EVIDENCE.join('|')}):\\S+`);
const MAX_STATEMENT = 600;
const MAX_TEXT = 400;
const MAX_TASKS = 20;
const MAX_TASK = 600;
const MAX_TARGETS = 2000;
const MAX_SUMMARY = 20000;
const isText = (v: unknown, max = MAX_TEXT) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
/** What is wrong with a text value: 'empty', or its length over `max`; null when it is fine. */
const textFault = (v: unknown, max = MAX_TEXT) => (typeof v !== 'string' || !v.trim() ? 'empty' : v.length > max ? `${v.length} characters, at most ${max}` : null);
const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });

/** The states a target is set aside in: each needs a reason. */
const SET_ASIDE: readonly unknown[] = Object.freeze(['deferred', 'dropped', 'superseded']);
const empty = (): TargetsData => ({ version: 1, aim: null, locks: [], targets: [], passes: [], decisions: [] });

/**
 * A target's score in one pass, as problemsOf checks it: its score and pass number. The evidence, gap and
 * techniquesUnjudged recordScores writes are not checked on read.
 */
export type TargetScore = { score: number; pass: number; evidence?: unknown; gap?: unknown; techniquesUnjudged?: unknown; [k: string]: unknown };
/**
 * A target as the file holds it once readTargets has validated it. Its id and category are only tested as text through
 * String(...) (readTargets takes them as text: the file is PixelRiver's own), and a source's image and ref are not
 * checked: those stay unknown.
 */
export type Target = {
  id: string;
  category: string;
  statement: string;
  importance: 1 | 2 | 3;
  /** one of STATES */
  state: string;
  finding: boolean;
  /** kind: one of SOURCE_KINDS */
  source: { kind: string; image?: unknown; ref?: unknown; [k: string]: unknown };
  tasks: string[];
  reason: string | null;
  region?: string | null;
  subject?: string | null;
  scores: TargetScore[];
  [k: string]: unknown;
};
/** A target check pass (or a scene round's pass) as problemsOf checks it. */
export type TargetPass = { n: number; weighted: number; at: string; scope: string; [k: string]: unknown };
/** A lock of target images as problemsOf checks it. */
export type TargetLock = { n: number; at: string; scope: string; images: Array<{ file: string; [k: string]: unknown }>; [k: string]: unknown };
/**
 * A decision at diminishing returns as problemsOf checks it (choice: one of DECISIONS), and its time as recordDecision
 * writes it (problemsOf does not check it).
 */
export type TargetDecision = { choice: string; by: 'user' | 'agent'; at: string; [k: string]: unknown };
/**
 * The user's aim as problemsOf checks it (readTargets makes a missing one null, and DEFAULT_AIM stands for it): the
 * weighted score at `min` or more, no target of at least `importance` below AIM_FLOOR and no other important one below
 * MISSING_BELOW. `reads`: 'weighted' on an aim recorded with that meaning; an older one asked for every target of at
 * least `importance` at `min`, and stays met where that holds (aimStanding).
 */
export type TargetAim = { min: number; importance: 1 | 2 | 3; [k: string]: unknown };
/** A Game Targets file as readTargets returns it: exactly what problemsOf proves. */
export type TargetsData = { version: 1; aim: TargetAim | null; locks: TargetLock[]; targets: Target[]; passes: TargetPass[]; decisions: TargetDecision[] };

/** The problems of one target, each naming its id. */
function targetProblems(t: unknown, i: number) {
  const who = isRecord(t) && typeof t.id === 'string' ? t.id : `target ${i + 1}`;
  if (!isRecord(t)) return [`${who}: not an object`];
  const p: string[] = [];
  if (!ID_RE.test(String(t.id ?? ''))) p.push(`${who}: the id must look like GT-<category>-<nn> (e.g. GT-chars-03)`);
  if (!CATEGORY_RE.test(String(t.category ?? '')) || String(t.category).length > 24) p.push(`${who}: the category must be a slug such as characters or ui`);
  if (!isText(t.statement, MAX_STATEMENT)) p.push(`${who}: the statement must be one checkable sentence (1-${MAX_STATEMENT} characters)`);
  if (!([1, 2, 3] as readonly unknown[]).includes(t.importance)) p.push(`${who}: importance must be 1 (nice), 2 (important) or 3 (essential)`);
  if (!STATES.includes(t.state)) p.push(`${who}: the state must be one of ${STATES.join(', ')}`);
  if (typeof t.finding !== 'boolean') p.push(`${who}: finding must be true or false`);
  if (!isRecord(t.source) || !SOURCE_KINDS.includes(t.source.kind)) p.push(`${who}: the source needs a kind (${SOURCE_KINDS.join(', ')}), plus image and ref when known`);
  if (!Array.isArray(t.tasks) || t.tasks.length > MAX_TASKS || !t.tasks.every((x: unknown) => isText(x, MAX_TASK))) p.push(`${who}: tasks must be a list of up to ${MAX_TASKS} plan task texts, each 1-${MAX_TASK} characters (the task's opening words are enough)`);
  if (t.reason !== null && !hasText(t.reason)) p.push(`${who}: the reason must be text or null`);
  else if (t.reason !== null && textFault(t.reason)) p.push(`${who}: the reason is ${textFault(t.reason)}`);
  // optional links: the scene region the target judges (a hero region caps its score), the scene it belongs to
  for (const k of ['region', 'subject']) if (t[k] !== undefined && t[k] !== null && !(typeof t[k] === 'string' && SLUG_RE.test(t[k]) && t[k].length <= 40)) p.push(`${who}: ${k} must be a scene ${k === 'region' ? 'region' : 'id'} (lowercase-kebab) or null`);
  if (SET_ASIDE.includes(t.state) && !hasText(t.reason)) p.push(`${who}: a ${t.state} target needs a reason`);
  if (!Array.isArray(t.scores)) p.push(`${who}: scores must be a list`);
  else {
    for (const s of t.scores) {
      if (!isRecord(s) || !(typeof s.score === 'number' && s.score >= 0 && s.score <= 10) || !Number.isSafeInteger(s.pass)) p.push(`${who}: a score must be 0.0-10.0 with its pass number`);
    }
  }
  return p;
}

/** Every problem of a Game Targets file (empty when it is valid). */
function problemsOf(d: unknown) {
  if (!isRecord(d)) return ['the file must hold a JSON object'];
  const p: string[] = [];
  if (d.version !== 1) p.push('version must be 1');
  for (const k of ['locks', 'targets', 'passes', 'decisions']) if (!Array.isArray(d[k])) p.push(`${k} must be a list`);
  if (p.length) return p;
  // the loop above proved each of the four a list
  if ((d.targets as unknown[]).length > MAX_TARGETS) p.push(`more than ${MAX_TARGETS} targets`);
  const seen = new Set();
  (d.targets as unknown[]).forEach((t, i) => {
    p.push(...targetProblems(t, i));
    if (isRecord(t) && seen.has(t.id)) p.push(`${t.id}: duplicate id (ids are never reused)`);
    if (isRecord(t)) seen.add(t.id);
  });
  if (!(d.aim === null || d.aim === undefined || (isRecord(d.aim) && typeof d.aim.min === 'number' && d.aim.min >= 0 && d.aim.min <= 10 && ([1, 2, 3] as readonly unknown[]).includes(d.aim.importance)))) p.push('aim must be null or { min: 0-10, importance: 1-3, why }');
  (d.passes as unknown[]).forEach((x, i) => {
    if (!isRecord(x) || x.n !== i + 1 || typeof x.weighted !== 'number' || typeof x.at !== 'string' || typeof x.scope !== 'string') p.push(`pass ${i + 1}: needs n ${i + 1}, its time, scope and weighted score`);
  });
  (d.locks as unknown[]).forEach((x, i) => {
    if (!isRecord(x) || x.n !== i + 1 || typeof x.at !== 'string' || typeof x.scope !== 'string' || !Array.isArray(x.images) || !x.images.every((im) => isRecord(im) && typeof im.file === 'string')) p.push(`lock ${i + 1}: needs n ${i + 1}, its time, scope and images (each with its file)`);
  });
  (d.decisions as unknown[]).forEach((x, i) => {
    if (!isRecord(x) || !DECISIONS.includes(x.choice) || !(['user', 'agent'] as readonly unknown[]).includes(x.by)) p.push(`decision ${i + 1}: needs by (user or agent) and a choice (${DECISIONS.join(', ')})`);
  });
  return p;
}

/**
 * The project's Game Targets: `data` null when there are none yet. Never throws.
 */
export function readTargets(root: string): { ok: true; data: TargetsData | null } | { ok: false; problems: string[] } {
  const file = path.join(root, TARGETS_FILE);
  if (!existsSync(file)) return { ok: true, data: null };
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    return { ok: false, problems: [`${TARGETS_FILE} is not valid JSON (${errorMessage(err)})`] };
  }
  const problems = problemsOf(data);
  if (problems.length) return { ok: false, problems };
  // the parsed JSON is TargetsData from here: problemsOf proved what that type states but a target's id and category,
  // tested only through String(...) (a list of one matching string passes), and a decision's at, which it does not
  // check (the file is PixelRiver's own: recordDecision writes it); its other fields are unknown
  data.aim ??= null;
  return { ok: true, data };
}

/** The data to change: an empty list when there is none, a refusal when the file is invalid. */
function load(root: string) {
  const r = readTargets(root);
  if (!r.ok) throw fail(`${TARGETS_FILE} is invalid: ${r.problems.slice(0, 3).join('; ')}`, 'targets-invalid', `fix the file by hand (or restore it from git), then run pixelriver targets list`);
  return r.data ?? empty();
}

/** Write the targets file, then re-render its page in the project's wiki (wikiRelOf: found before anything is written). */
function save(root: string, data: ReturnType<typeof load>, now: Date) {
  const wiki = wikiRelOf(root);
  writeJsonAtomic(path.join(root, TARGETS_FILE), data);
  const page = path.join(root, wiki, TARGETS_PAGE_REL);
  mkdirSync(path.dirname(page), { recursive: true });
  writeFileSync(page, renderTargetsPage(data, { now, rounds: existsSync(path.join(root, wiki, ROUNDS_PAGE_REL)), wiki }));
  linkFromGame(root, wiki);
}

/** "- Targets: [Game Targets](/targets/game-targets.md)" on the wiki's game.md Wiki map, so the page is linked (no orphan). */
function linkFromGame(root: string, wiki: string) {
  const file = path.join(root, wiki, 'game.md');
  if (!existsSync(file)) return;
  const raw = readFileSync(file, 'utf8');
  const text = normalizeText(raw);
  const lines = text.split('\n');
  // headings and links are found outside fenced code blocks only; the link goes into the real lines
  const shown = fenceBlanked(text);
  if (shown.some((l) => /\]\(\/?targets\/game-targets\.md\)/.test(l))) return;
  const map = shown.findIndex((l) => /^##\s+wiki map\b/i.test(l));
  if (map < 0) return;
  let at = shown.findIndex((l, i) => i > map && /^#{1,2}\s/.test(l));
  if (at < 0) at = lines.length;
  while (at > map + 1 && !lines[at - 1].trim()) at -= 1;
  lines.splice(at, 0, '- Targets: [Game Targets](/targets/game-targets.md)');
  // in the page's own style: its majority line ending and its BOM (eol.mts), never all CRLF for one CRLF line
  writeFileSync(file, styled(lines.join('\n'), textStyle(raw)));
}

/**
 * A project-relative path that exists: an image (PNG, JPEG, WebP) for a game state, or, for a subject (`any`), any
 * file or folder a look review shows (a model, a sound, a sprite sheet, a frame folder…). Else a refusal.
 */
function imageSource(root: string, source: unknown, { any = false }: { any?: boolean } = {}) {
  const rel = toPosix(path.relative(root, path.resolve(root, String(source ?? ''))));
  if (!isInsideRel(rel, path.posix) || !rel) throw fail(`${source} is outside the project`, 'targets-image', 'lock files inside the game folder (e.g. .pixelriver/drafts/images/…)');
  if (!existsSync(path.join(root, rel))) throw fail(`${rel} does not exist`, 'targets-image', 'check the path (pixelriver targets show lists the review items)');
  if (!any && !IMAGE_EXTS.has(path.extname(rel).toLowerCase())) throw fail(`${rel} is not a PNG, JPEG or WebP image`, 'targets-image', 'a model, a sound or an animation is locked as a subject (--subject <slug>)');
  return rel;
}

/** Two files, or two folders, hold the same names and bytes. */
function sameContent(a: string, b: string): boolean {
  const sa = statSync(a);
  const sb = statSync(b);
  if (sa.isDirectory() !== sb.isDirectory()) return false;
  if (!sa.isDirectory()) return sa.size === sb.size && readFileSync(a).equals(readFileSync(b));
  const na = readdirSync(a).sort();
  const nb = readdirSync(b).sort();
  return na.length === nb.length && na.every((n, i) => n === nb[i] && sameContent(path.join(a, n), path.join(b, n)));
}

/**
 * Where a subject lock keeps a source: <art>/subjects/<slug>/<its name> (`art`: targetArtDir), numbered (<name>-2.<ext>, …) when that name already
 * holds other content, on disk or from another source of the same lock, so no locked image is overwritten. `planned`
 * maps the name each earlier source of the lock took (nameKey) to { file, source }: on a file system that ignores case
 * (Windows, macOS) Model.glb and model.glb are one file, so the second is numbered.
 */
function subjectFile(root: string, art: string, subject: string, source: string, planned: Map<string, { file: string; source: string }>) {
  const { name, ext } = path.posix.parse(path.posix.basename(source));
  const from = path.join(root, source);
  for (let k = 1; ; k += 1) {
    const file = `${art}/subjects/${subject}/${k === 1 ? `${name}${ext}` : `${name}-${k}${ext}`}`;
    const to = path.join(root, file);
    const taken = planned.get(nameKey(file));
    if (taken) {
      if (sameContent(path.join(root, taken.source), from)) return taken.file;
      continue;
    }
    if (!existsSync(to) || path.resolve(to) === path.resolve(from) || sameContent(to, from)) return file;
  }
}

/** A file name as the file system tells names apart: case folded where it ignores case (paths.mts foldCase: Windows and macOS). */
export function nameKey(file: string, platform = process.platform) {
  return foldCase(file, platform);
}

/**
 * Lock chosen images: copy them into the wiki's art/targets/ (targetArtDir) and record the lock.
 */
export function lockTargets(root: string, { scope = 'game', subject = null, round = null, images, now = new Date() }: { scope?: string; subject?: string | null; round?: number | null; images: { state: string | null; source: string; alternate?: boolean }[]; now?: Date }) {
  const data = load(root);
  const art = targetArtDir(root);
  if (subject !== null && subject !== undefined && !SLUG_RE.test(String(subject))) throw fail(`"${subject}" is not a subject slug (e.g. hero, docks-level, hud)`, 'targets-subject');
  const lockScope = subject ? `subject:${subject}` : scope;
  if (!Array.isArray(images) || images.length === 0) throw fail('a lock needs at least one image', 'targets-image', 'pixelriver targets lock <state>=<file>…');
  const planned = new Map<string, { file: string; source: string }>();
  const plan = images.map((img) => {
    const source = imageSource(root, img.source, { any: Boolean(subject) });
    const ext = path.extname(source).toLowerCase();
    if (subject) {
      const file = subjectFile(root, art, subject, source, planned);
      planned.set(nameKey(file), { file, source });
      return { state: null, source, file };
    }
    if (!SLUG_RE.test(String(img.state ?? ''))) throw fail(`${source}: a game lock names the state each image shows (<state>=<file>, e.g. play=${source})`, 'targets-state');
    // the lead is the bar the critic packet, the scene review and the target check read: PNG only, and kept lossless
    if (!img.alternate && ext !== '.png') throw fail(`${source}: a state's lead must be a PNG (the critic packet, the scene review and the target check read PNG only, and a lead is kept lossless)`, 'targets-image', `save it as PNG, lock an SVG drawn in code in its place (pixelriver targets lock ${img.state}=<file>.svg draws it into a PNG of its size with the game's Chromium; no key needed), or lock it as an alternate (--alternate ${img.state}=${source})`);
    return { state: img.state, source, ext, alternate: Boolean(img.alternate) };
  });
  const out = [];
  const nextAlternate = (state: string | null, ext: string | undefined) => {
    const dir = path.join(root, art, 'alternates');
    const taken = existsSync(dir) ? readdirSync(dir).map((f) => path.parse(f).name) : [];
    let k = 1;
    while (taken.includes(`${state}-${k}`)) k += 1;
    return `${art}/alternates/${state}-${k}${ext}`;
  };
  for (const p of plan) {
    let file = p.file;
    let previous = null;
    if (!file && !p.alternate) {
      // one lead per state: an earlier lead of other bytes (any format) moves to alternates/, so the bar never has two
      // images and an earlier lock's image is kept
      const dir = path.join(root, art);
      const incoming = readFileSync(path.join(root, p.source));
      if (existsSync(dir)) {
        for (const f of readdirSync(dir)) {
          const ext = path.extname(f).toLowerCase();
          if (path.parse(f).name !== p.state || !IMAGE_EXTS.has(ext)) continue;
          const old = path.join(dir, f);
          if (path.resolve(old) === path.resolve(root, p.source) || readFileSync(old).equals(incoming)) continue;
          previous = nextAlternate(p.state, ext);
          mkdirSync(path.join(root, art, 'alternates'), { recursive: true });
          copyFileSync(old, path.join(root, previous));
          rmSync(old, { force: true });
        }
      }
      file = `${art}/${p.state}${p.ext}`;
    }
    if (!file) file = nextAlternate(p.state, p.ext);
    const to = path.join(root, file);
    mkdirSync(path.dirname(to), { recursive: true });
    if (path.resolve(root, p.source) !== path.resolve(to)) {
      if (statSync(path.join(root, p.source)).isDirectory()) cpSync(path.join(root, p.source), to, { recursive: true });
      else copyFileSync(path.join(root, p.source), to);
    }
    out.push({ state: p.state, file, source: p.source, ...(previous ? { previous } : {}) });
  }
  const lock = { n: data.locks.length + 1, at: isoDateTime(now), scope: lockScope, round: Number.isSafeInteger(round) ? round : null, images: out };
  data.locks.push(lock);
  save(root, data, now);
  return lock;
}

/** A project-relative path names a file or folder inside the project. */
function insideProject(root: string, rel: string) {
  const r = path.relative(root, path.resolve(root, rel.trim()));
  return isInsideRel(r) && existsSync(path.join(root, r));
}

/** A target as given (with the defaults filled in), for checking with the rest. */
function normTarget(t: unknown) {
  if (!isRecord(t)) return t;
  const finding = t.finding === undefined ? false : t.finding;
  return {
    id: t.id,
    category: t.category,
    statement: typeof t.statement === 'string' ? t.statement.trim() : t.statement,
    // the image path kept with forward slashes, so a file written on Windows resolves everywhere
    source: isRecord(t.source) ? { image: typeof t.source.image === 'string' ? t.source.image.replace(/\\/g, '/') : t.source.image ?? null, ref: t.source.ref ?? null, kind: t.source.kind } : t.source,
    importance: t.importance,
    state: t.state ?? (finding === true ? 'proposed' : 'accepted'),
    finding,
    tasks: t.tasks ?? [],
    reason: t.reason ?? null,
    scores: [],
    ...(typeof t.region === 'string' ? { region: t.region } : {}),
    ...(typeof t.subject === 'string' ? { subject: t.subject } : {}),
  };
}

/**
 * A look detail of the picture (source kind `image`) that states a size, share, grid or colour its source does not
 * say was measured: the number may be the builder's own choice dressed as the picture's. Null when it is fine.
 */
export function unmeasuredWarning(t: unknown): string | null {
  if (!isRecord(t) || !isRecord(t.source) || t.source.kind !== 'image' || typeof t.statement !== 'string') return null;
  const m = MEASURE_RE.exec(t.statement);
  if (!m || (typeof t.source.ref === 'string' && MEASURED_RE.test(t.source.ref))) return null;
  return `${String(t.id)}: "${m[0].trim()}" is not measured on the picture: measure it on the lead (pixelriver pixel stats, pixelriver zoom, pixelriver compare) and put "measured: <what, on which image>" in its source.ref (in the targets JSON: "source": {"kind": "image", "ref": "measured: …"}); a number that is your own choice is source kind decision, kept out of the target score`;
}

/**
 * Add targets, all or none. A finding starts proposed, everything else accepted. Ids are never reused. `warnings`
 * names each source image that is not a file or folder inside the project (a target may cite a draft pruned since,
 * so it is added all the same; a target check packet cannot copy it).
 */
export function addTargets(root: string, list: object[], { now = new Date() } = {}): { added: string[]; problems: string[]; warnings?: string[] } {
  const data = load(root);
  if (!Array.isArray(list) || list.length === 0) return { added: [], problems: ['give a JSON list of targets'] };
  const have: ReadonlySet<unknown> = new Set(data.targets.map((t) => t.id));
  const fresh = list.map(normTarget);
  const problems: string[] = [];
  fresh.forEach((t, i) => {
    problems.push(...targetProblems(t, i));
    if (isRecord(t) && have.has(t.id)) problems.push(`${t.id}: already exists (ids are never reused: give it a new number)`);
  });
  const ids = fresh.filter(isRecord).map((t) => t.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`${id}: given twice`);
  if (problems.length) return { added: [], problems };
  // targetProblems passed each one: a Target, as problemsOf would read it
  data.targets.push(...(fresh as Target[]));
  save(root, data, now);
  const valid = fresh as Target[];
  const warnings = valid.filter((t) => typeof t.source.image === 'string' && t.source.image.trim() && !insideProject(root, t.source.image)).map((t) => `${t.id}: its source image ${t.source.image} is not in the project (a target check packet cannot copy it: fix source.image, or leave it if the image is gone on purpose)`);
  warnings.push(...valid.map(unmeasuredWarning).filter((w) => w !== null));
  // each id passed targetProblems (ID_RE on String(id): a list of one matching string also passes), as the cast to Target above
  return { added: ids as string[], problems: [], warnings };
}

/**
 * Change one target: its state (deferred, dropped and superseded need a reason), reason (`none` clears it), tasks
 * and scene links. The reason a target was deferred, dropped or superseded for belongs to that state: a change to any
 * other state without a new reason clears it, so a target taken back to accepted or proposed has none, and one moved
 * to another of the three is refused until its own reason comes with the change.
 */
export function setTarget(root: string, id: string, { state, reason, tasks, addTasks, region, subject }: { state?: string; reason?: string; tasks?: string[]; addTasks?: string[]; region?: string | null; subject?: string | null } = {}, { now = new Date() } = {}) {
  const data = load(root);
  const t = data.targets.find((x) => x.id === id);
  if (!t) throw fail(`there is no target ${id}`, 'targets-unknown', 'pixelriver targets list shows the ids');
  const next = { ...t };
  if (state !== undefined) next.state = state;
  if (reason !== undefined) next.reason = reason && reason !== 'none' ? reason : null;
  else if (SET_ASIDE.includes(t.state) && next.state !== t.state) next.reason = null;
  if (tasks !== undefined) next.tasks = [...tasks];
  if (addTasks) for (const x of addTasks) if (!next.tasks.includes(x)) next.tasks.push(x);
  for (const [k, v] of [['region', region], ['subject', subject]] as const) {
    if (v === undefined) continue;
    if (v === null || v === 'none') delete next[k];
    else next[k] = v;
  }
  if (SET_ASIDE.includes(next.state) && !hasText(next.reason)) throw fail(`a ${next.state} target needs a reason`, 'targets-reason', `pixelriver targets set ${id} --state ${next.state} --reason "<why>"`);
  if (next.reason !== null && textFault(next.reason)) throw fail(`the reason is ${textFault(next.reason)}`, 'targets-reason', 'shorten it to one line');
  const problems = targetProblems(next, 0);
  if (problems.length) throw fail(problems.join('; '), 'targets-field');
  Object.assign(t, next);
  for (const k of ['region', 'subject'] as const) if (!(k in next)) delete t[k];
  save(root, data, now);
  return t;
}

/** A target as linkTargets reads it: its id and plan task texts, the rest kept as it is. */
type Linkable = Record<string, unknown> & { id: string; tasks: string[] };
const isLinkable = (t: unknown): t is Linkable => isRecord(t) && typeof t.id === 'string' && Array.isArray(t.tasks) && t.tasks.every((x: unknown) => typeof x === 'string');

/**
 * Link many targets to plan tasks at once, all or none, with the checks of a one-target `setTarget(root, id, { addTasks })`:
 * an id no target has, an empty or over-long task text, or more tasks on a target than a target holds is a problem, and
 * with any problem nothing is written. A task a target already links to is kept once. `linked` names each target that
 * gained a link and what it gained, `already` the ones that had every link given.
 */
export function linkTargets(root: string, links: Array<{ id: string; tasks: string[] }>, { now = new Date() }: { now?: Date } = {}): { linked: Array<{ id: string; added: string[] }>; already: string[]; problems: string[] } {
  const data = load(root);
  const problems: string[] = [];
  // the targets of a file readTargets validated: each has its id and a list of task texts
  const all: unknown[] = data.targets;
  const byId = new Map<string, Linkable>();
  for (const t of all) if (isLinkable(t)) byId.set(t.id, t);
  // one entry per target, in the order first given: two lines naming the same target add up
  const wanted = new Map<string, string[]>();
  for (const l of links) {
    const list = wanted.get(l.id) ?? [];
    for (const x of l.tasks) if (!list.includes(x)) list.push(x);
    wanted.set(l.id, list);
  }
  // each target that gains links, with its changed copy (written only when every link passes)
  const next: Array<[Linkable, Linkable]> = [];
  const linked: Array<{ id: string; added: string[] }> = [];
  const already: string[] = [];
  for (const [id, tasks] of wanted) {
    const t = byId.get(id);
    if (!t) {
      problems.push(`${id}: there is no such target (pixelriver targets list shows the ids)`);
      continue;
    }
    const bad = tasks.find((x) => textFault(x, MAX_TASK));
    if (bad !== undefined) {
      problems.push(`${id}: a task text is ${textFault(bad, MAX_TASK)} ("${String(bad).replace(/\s+/g, ' ').slice(0, 60)}")`);
      continue;
    }
    const added = tasks.filter((x) => !t.tasks.includes(x));
    if (!added.length) {
      already.push(id);
      continue;
    }
    const n = { ...t, tasks: [...t.tasks, ...added] };
    problems.push(...targetProblems(n, 0));
    next.push([t, n]);
    linked.push({ id, added });
  }
  if (problems.length) return { linked: [], already: [], problems };
  if (!next.length) return { linked, already, problems };
  for (const [t, n] of next) Object.assign(t, n);
  save(root, data, now);
  return { linked, already, problems };
}

/** Put a target's score of pass `entry.pass` in pass order: one already there for that pass is replaced where it stands. */
function putScore(t: Target, entry: TargetScore) {
  const at = t.scores.findIndex((x) => x.pass === entry.pass);
  if (at >= 0) t.scores[at] = entry;
  else {
    const before = t.scores.findIndex((x) => x.pass > entry.pass);
    if (before < 0) t.scores.push(entry);
    else t.scores.splice(before, 0, entry);
  }
}

/** The latest score of a target (its scores are in pass order), or null. */
const latest = (t: Target) => (t.scores?.length ? t.scores[t.scores.length - 1].score : null);

/** The importance-weighted mean of these targets' latest scores (an unscored one counts 0), 0-10. */
function meanOf(targets: Target[]) {
  const total = targets.reduce((s, t) => s + t.importance, 0);
  return total ? round2(targets.reduce((s, t) => s + t.importance * (latest(t) ?? 0), 0) / total) : 0;
}

/**
 * The importance-weighted score of the accepted targets from the creator's picture and spec (an unscored one counts
 * 0; the builder's own choices are left out: countsInScore), 0-10.
 */
export const weightedOf = (targets: Target[]) => meanOf(targets.filter(countsInScore));

/**
 * The accepted targets one scene is judged on: those from the creator's picture and spec, or the builder's own choices
 * where the scene has no other (nothing else could close it).
 */
export function judgedOf(targets: Target[]): Target[] {
  const counted = targets.filter(countsInScore);
  return counted.length ? counted : targets.filter((t) => t.state === 'accepted');
}

/** The longest gap line a score keeps. */
export const MAX_GAP = 300;

/**
 * Scores whose gap is longer than MAX_GAP, shortened at a word end with "…" (`shortened`: each id and its length), so
 * one long line never throws away a target check's other scores. Anything else is left for the score check.
 */
export function shortenGaps<T>(scores: T[]): { scores: T[]; shortened: Array<{ id: string; from: number; to: number }> } {
  const shortened: Array<{ id: string; from: number; to: number }> = [];
  const out = scores.map((s): T => {
    if (!isRecord(s) || typeof s.gap !== 'string' || s.gap.length <= MAX_GAP) return s;
    const text = s.gap.replace(/\s+/g, ' ').trim();
    if (text.length <= MAX_GAP) return { ...s, gap: text };
    const cut = text.slice(0, MAX_GAP - 1);
    const end = cut.lastIndexOf(' ');
    const kept = (end >= MAX_GAP * 0.6 ? cut.slice(0, end) : cut).replace(/[\s,;:.\-–—(]+$/, '');
    const gap = `${kept}…`;
    shortened.push({ id: typeof s.id === 'string' ? s.id : '?', from: s.gap.length, to: gap.length });
    return { ...s, gap };
  });
  return { scores: out, shortened };
}

/** A score checkScores let through: an object whose id names an accepted target, with a 0-10 score and typed evidence. */
type CheckedScore = { id: string; score: number; evidence: string[]; gap?: unknown; techniquesUnjudged?: unknown };
/** The targets by id. */
const targetsById = (data: ReturnType<typeof load>) => new Map<unknown, Target>(data.targets.map((t) => [t.id, t]));

/** Refuse a scores list unless every entry is an accepted target's 0-10 score with typed evidence and (below 10) a gap. */
function checkScores(data: ReturnType<typeof load>, scores: unknown[]): asserts scores is CheckedScore[] {
  const problems: string[] = [];
  const byId = targetsById(data);
  for (const s of scores) {
    const who = isRecord(s) && typeof s.id === 'string' ? s.id : 'a score';
    const t = isRecord(s) ? byId.get(s.id) : null;
    if (!t) problems.push(`${who}: no such target`);
    else if (t.state !== 'accepted') problems.push(`${who}: only accepted targets are scored (it is ${t.state})`);
    if (!isRecord(s)) continue;
    if (!(typeof s.score === 'number' && s.score >= 0 && s.score <= 10)) problems.push(`${who}: the score must be 0.0-10.0`);
    if (!Array.isArray(s.evidence) || s.evidence.length === 0 || !s.evidence.every((e) => typeof e === 'string' && EVIDENCE_RE.test(e))) problems.push(`${who}: evidence needs at least one typed reference (${SCORE_EVIDENCE.map((k) => `${k}:`).join(' ')})`);
    const quick = Array.isArray(s.evidence) ? quickPictureIn(s.evidence.join(' ')) : null;
    if (quick) problems.push(`${who}: ${quick} is ${QUICK_PICTURE_FIX}`);
    const gapFault = typeof s.score === 'number' && s.score < 10 ? textFault(s.gap, MAX_GAP) : null;
    if (gapFault) problems.push(gapFault === 'empty' ? `${who}: a score below 10 needs its gap in one line` : `${who}: the gap is ${gapFault}`);
  }
  if (problems.length) throw fail(problems.join('; '), 'targets-score', 'every score: { "id": "GT-…", "score": 7.5, "evidence": ["capture:…"], "gap": "what is still off" }');
}

/**
 * Record a target check: a new pass with the scores given (each with typed evidence, and a gap below 10). The scores
 * may come straight from a file (`pixelriver targets score`): checkScores refuses the whole list unless every score passes.
 */
export function recordScores(root: string, scores: unknown[], { by = 'agent', scope = 'other', commit = null, pass: into = null, now = new Date() }: { by?: string; scope?: string; commit?: string | null; pass?: number | null; now?: Date } = {}) {
  const data = load(root);
  if (!Array.isArray(scores) || scores.length === 0) throw fail('give a JSON list of scores: [{ id, score, evidence, gap }]', 'targets-score');
  if (!PASS_SCOPES.includes(scope)) throw fail(`the scope must be one of ${PASS_SCOPES.join(', ')}`, 'targets-score');
  checkScores(data, scores);
  const byId = targetsById(data);
  // `pass`: the scores join that pass (the latest target check: a check's missing targets, scored after it), so one
  // check stays one point of the trend; a score already in it for the same target is replaced. A scene round's pass
  // recorded since does not stand in the way: it is no point of the trend.
  const latestPass = trendPasses(data).at(-1) ?? null;
  if (into !== null && into !== undefined && (!latestPass || into !== latestPass.n)) throw fail(`scores can only join the latest target check pass${latestPass ? ` (${latestPass.n})` : ' (there is none yet)'}`, 'targets-score', 'leave out --pass to start a new pass');
  const n = into ?? data.passes.length + 1;
  for (const s of scores) {
    // a hero target scored with its techniques unjudged (scene-hero.mts capHeroScores): no cap, and it stays open;
    // checkScores refused a score whose id names no target
    putScore(byId.get(s.id)!, { pass: n, score: round1(s.score), evidence: [...s.evidence], gap: s.score < 10 && typeof s.gap === 'string' ? s.gap.trim() : '', ...(s.techniquesUnjudged === true ? { techniquesUnjudged: true } : {}) });
  }
  let pass;
  if (into) {
    // a pass to join with no latest pass was refused above
    pass = latestPass!;
    pass.weighted = weightedOf(data.targets);
  } else {
    pass = { n, at: isoDateTime(now), commit: commit ?? null, by: String(by || 'agent').slice(0, 100), scope, weighted: weightedOf(data.targets) };
    data.passes.push(pass);
  }
  save(root, data, now);
  return pass;
}

/** The importance-weighted mean of some scores (each target's importance), or null for none. */
function scoredMean(byId: Map<unknown, Target>, scores: Array<{ id: string; score: number }>) {
  const w = scores.reduce((s, x) => s + (byId.get(x.id)?.importance ?? 1), 0);
  return w ? round2(scores.reduce((s, x) => s + (byId.get(x.id)?.importance ?? 1) * x.score, 0) / w) : null;
}

/**
 * Record the Game Targets a scene round scored as that round's scene pass (scope `scene`, never a trend point): one
 * pass per round, found by `by` ("scene-review <scene> r<n>"), so re-recording the round replaces its scores (none
 * given: the old ones are removed) instead of adding a pass. The pass keeps how many it scored, their own mean
 * (importance-weighted) and, with `subjectIds` (the scene's accepted targets: its own and the game-wide ones that cite
 * its lead), the scene's weighted score and, with `sceneId`, how many are its own (`scene show` counts those).
 * @returns null when nothing was scored and no pass exists
 */
export function recordScenePass(root: string, scores: { id: string; score: number; evidence: string[]; gap?: string; techniquesUnjudged?: boolean }[], { by, commit = null, subjectIds = null, sceneId = null, now = new Date() }: { by: string; commit?: string | null; subjectIds?: string[] | null; sceneId?: string | null; now?: Date }): { pass: TargetPass; replaced: boolean } | null {
  const data = load(root);
  const list = Array.isArray(scores) ? scores : [];
  checkScores(data, list);
  const byId = targetsById(data);
  const name = String(by || 'scene-review').slice(0, 100);
  const existing = data.passes.find((p) => p.scope === SCENE_SCOPE && p.by === name) ?? null;
  if (!list.length && !existing) return null;
  const n = existing ? existing.n : data.passes.length + 1;
  if (existing) for (const t of data.targets) t.scores = t.scores.filter((x) => x.pass !== n);
  // checkScores refused a score whose id names no target, and one below 10 without its gap text
  for (const s of list) putScore(byId.get(s.id)!, { pass: n, score: round1(s.score), evidence: [...s.evidence], gap: s.score < 10 ? s.gap!.trim() : '', ...(s.techniquesUnjudged === true ? { techniquesUnjudged: true } : {}) });
  // a new pass takes its weighted score below
  const pass: Pick<TargetPass, 'n' | 'at' | 'scope'> & { weighted?: number; [k: string]: unknown } = existing ?? { n, at: isoDateTime(now), commit: commit ?? null, by: name, scope: SCENE_SCOPE };
  if (existing) {
    pass.updated = isoDateTime(now);
    if (commit) pass.commit = commit;
  }
  pass.weighted = weightedOf(data.targets);
  pass.targets = list.length;
  pass.mean = scoredMean(byId, list.map((s) => ({ id: s.id, score: round1(s.score) })));
  // the filter keeps only the targets found
  const subject = (subjectIds ?? []).map((id) => byId.get(id)).filter((t) => t && t.state === 'accepted') as Target[];
  if (subject.length) pass.scene = { targets: subject.length, ...(sceneId ? { own: subject.filter((t) => t.subject === sceneId).length } : {}), weighted: meanOf(judgedOf(subject)) };
  else delete pass.scene;
  // its weighted score is set above
  if (!existing) data.passes.push(pass as TargetPass);
  save(root, data, now);
  return { pass, replaced: Boolean(existing) } as { pass: TargetPass; replaced: boolean };
}

/** Set the aim from the user's words: the weighted score at `min`, no target of importance ≥ `importance` below AIM_FLOOR (aimStanding). */
export function setAim(root: string, { min, importance = DEFAULT_AIM.importance, why, now = new Date() }: { min: number; importance?: number; why: string; now?: Date }) {
  const data = load(root);
  if (!(typeof min === 'number' && min >= 0 && min <= 10)) throw fail('the aim\'s --min must be 0-10', 'targets-aim');
  if (![1, 2, 3].includes(importance)) throw fail('the aim\'s --importance must be 1, 2 or 3', 'targets-aim');
  if (textFault(why) === 'empty') throw fail('the aim needs --why: the user\'s words it follows (e.g. "fully done and polished")', 'targets-aim');
  if (textFault(why)) throw fail(`the aim's --why is ${textFault(why)}`, 'targets-aim', 'shorten it to the words the aim follows');
  // importance: one of 1, 2, 3 (refused above otherwise)
  data.aim = { min: round1(min), importance, why: why.trim(), at: isoDateTime(now), reads: AIM_READS } as TargetAim;
  save(root, data, now);
  return data.aim;
}

/** Record what happens at diminishing returns: the user's answer, or the agent's own call under hands-off. */
export function recordDecision(root: string, { by, choice, why, now = new Date() }: { by: unknown; choice: string; why: string; now?: Date }) {
  const data = load(root);
  if (!(['user', 'agent'] as readonly unknown[]).includes(by)) throw fail('a decision needs --by user or --by agent', 'targets-decide');
  if (!DECISIONS.includes(choice)) throw fail(`the choice must be one of ${DECISIONS.join(', ')}`, 'targets-decide');
  if (textFault(why) === 'empty') throw fail('a decision needs --why (the user\'s words, or the agent\'s reason)', 'targets-decide');
  if (textFault(why)) throw fail(`the decision's --why is ${textFault(why)}`, 'targets-decide', 'shorten it to the words the decision follows');
  const d = { n: data.decisions.length + 1, at: isoDateTime(now), by, choice, why: why.trim() };
  // by: user or agent (refused above otherwise)
  data.decisions.push(d as TargetDecision);
  save(root, data, now);
  return d;
}

/** The meaning an aim is recorded with now (TargetAim `reads`). */
const AIM_READS = 'weighted';
/** What an important target below the aim's own importance may not score under: MISSING_BELOW, or the aim when it is lower. */
const missingBelow = (min: number) => Math.min(MISSING_BELOW, min);

/**
 * Where some targets stand against an aim (none set: DEFAULT_AIM). `met`: their weighted score is at `min` or more and
 * `failing` is empty; `failing`: the ids of the targets of at least `importance` below `floor`, and of the other
 * important ones that are missing (MISSING_BELOW). The whole score decides, not every target: fresh scorers never put
 * each of forty targets at one number, and one weak essential target or a missing important one still holds the look
 * open. `metBefore`: an aim recorded before the weighted score decided is met as it read then, every target of at least
 * `importance` at `min`; `met` takes that for the weighted score, so a look that was finished stays so, and `asBefore`
 * says it is met by that alone (aimText then says what was met).
 * @param look the targets that count: the weighted score is over exactly these
 */
export function aimStanding(aim: TargetAim | null, look: Target[]) {
  const { min, importance } = aim ?? DEFAULT_AIM;
  const floor = Math.min(AIM_FLOOR, min);
  const score = (t: Target) => latest(t) ?? 0;
  const failing = look.filter((t) => score(t) < (t.importance >= importance ? floor : t.importance >= 2 ? missingBelow(min) : 0)).map((t) => t.id);
  const metBefore = aim !== null && aim.reads !== AIM_READS && look.length > 0 && look.every((t) => t.importance < importance || score(t) >= min);
  const weighted = meanOf(look) >= min;
  const met = look.length > 0 && failing.length === 0 && (metBefore || weighted);
  return { set: aim !== null, min, importance, floor, failing, metBefore, asBefore: met && !weighted, met };
}

/**
 * An aim in words: "weighted 8.0 or more, no target of importance 3 below 7.0, none of importance 2 below 4.0"; one met
 * only as an older version read it (`asBefore`) in the words that were met.
 */
export function aimText(a: { min: number; importance: number; floor: number; asBefore?: boolean }) {
  const held = a.importance === 3 ? '3' : `${a.importance}+`;
  if (a.asBefore) return `every target of importance ${held} at ${a.min.toFixed(1)} or more (the aim as it read when it was recorded)`;
  return `weighted ${a.min.toFixed(1)} or more, no target of importance ${held} below ${a.floor.toFixed(1)}${a.importance === 3 ? `, none of importance 2 below ${missingBelow(a.min).toFixed(1)}` : ''}`;
}

/**
 * A scene round's lens scores against an aim (none set: DEFAULT_AIM), read as the targets are: `met` with their mean at
 * `min` or more and none under `floor`; `below`: how many are. `text` says which.
 */
export function lensStanding(aim: TargetAim | null, scores: readonly number[]) {
  const { min } = aim ?? DEFAULT_AIM;
  const floor = Math.min(AIM_FLOOR, min);
  const mean = scores.length ? round2(scores.reduce((s, v) => s + v, 0) / scores.length) : 0;
  const below = scores.filter((v) => v < floor).length;
  const met = scores.length > 0 && below === 0 && mean >= min;
  const low = [mean < min ? `mean ${mean.toFixed(2)}` : '', below ? `${below} of ${scores.length} lenses below ${floor.toFixed(1)}` : ''].filter(Boolean).join(', ');
  return { min, floor, below, met, text: `aim ${min.toFixed(1)} ${met ? 'met' : `not met: ${low || 'no lens scored'}`}` };
}

/** How a low score is marked when its target is the builder's own choice, no part of the picture or spec. */
export const OWN_CHOICE = "the builder's own choice";
/** What still scores below the aim's floor, for the owner: "GT-vfx-01 3.5 (no rain on the lake)", the first `max`; `own`: a choice of the builder's. */
export const belowText = (below: ReadonlyArray<{ id: string; score: number; gap: string; own?: boolean }>, max = 8) => `${below.slice(0, max).map((t) => {
  const note = [t.own ? OWN_CHOICE : '', t.gap.length > 90 ? `${t.gap.slice(0, 89).trimEnd()}…` : t.gap].filter(Boolean).join('; ');
  return `${t.id} ${t.score.toFixed(1)}${note ? ` (${note})` : ''}`;
}).join(', ')}${below.length > max ? ` and ${below.length - max} more` : ''}`;

/**
 * Where the targets stand: the weighted score, the aim, what is unscored, open or untasked, the trend, diminishing
 * returns, the next work, the latest decision (if made after the latest pass) and whether the check is complete (or, by
 * that decision, ended). `below`: the scored targets under the aim's floor, whatever the check says and the builder's own
 * choices too (`own`), so what is left is named to the owner. `completeBefore`: a check complete as an older aim read
 * (aimStanding metBefore), whatever is missing now.
 * @param [opts] `scene`: `data` holds one scene's targets, judged on its own choices when it has no others (judgedOf)
 */
export function checkTargets(data: TargetsData | null, { scene = false }: { scene?: boolean } = {}) {
  const d = data ?? empty();
  const acc = d.targets.filter((t) => t.state === 'accepted');
  // the creator's picture and spec: the aim and the next work; the builder's own choices are listed apart
  const look = scene ? judgedOf(acc) : acc.filter(countsInScore);
  const choices = acc.filter((t) => !look.includes(t));
  // scene round passes (a few targets each) are left out: they are no point of the trend and never call a stop
  const checks = trendPasses(d);
  const trend = checks.map((p) => p.weighted);
  const gains = trend.slice(1).map((w, i) => w - trend[i]);
  const diminishing = trend.length >= 3 && gains.slice(-2).every((g) => g < STOP_GAIN);
  const aim = aimStanding(d.aim, look);
  const lastPass = checks.at(-1);
  const lastDecision = d.decisions.at(-1) ?? null;
  const decided = lastDecision && (!lastPass || Date.parse(lastDecision.at) >= Date.parse(lastPass.at)) ? lastDecision : null;
  // the next work: what holds the aim open first, then the targets under it, by importance and score
  const holds = (t: Target) => Number(aim.failing.includes(t.id));
  const next = look.filter((t) => holds(t) || (latest(t) ?? 0) < aim.min).sort((a, b) => holds(b) - holds(a) || b.importance - a.importance || (latest(a) ?? -1) - (latest(b) ?? -1)).slice(0, 10).map((t) => t.id);
  const unscored = acc.filter((t) => latest(t) === null).map((t) => t.id);
  // hero targets whose latest score was given with their techniques unjudged: open until a check judges them
  const unjudged = acc.filter((t) => t.scores?.at(-1)?.techniquesUnjudged === true).map((t) => t.id);
  const openFindings = d.targets.filter((t) => t.finding && t.state === 'proposed').map((t) => t.id);
  const untasked = acc.filter((t) => t.tasks.length === 0 && !t.reason).map((t) => t.id);
  const below = acc.flatMap((t) => {
    const s = t.scores?.at(-1);
    return s && s.score < aim.floor ? [{ id: t.id, importance: t.importance, score: s.score, statement: t.statement, gap: typeof s.gap === 'string' ? s.gap : '', own: isAgentChoice(t) }] : [];
  }).sort((a, b) => b.importance - a.importance || a.score - b.score);
  const checked = acc.length > 0 && unscored.length === 0 && unjudged.length === 0 && openFindings.length === 0;
  return {
    weighted: meanOf(look),
    targets: d.targets.length,
    accepted: acc.length,
    // accepted targets that restate the builder's own choices (source kind decision): scored, left out of the weighted score
    agentChoices: choices.map((t) => t.id),
    // a scene judged on the builder's own choices, for want of any other target (judgedOf)
    ownOnly: look.length > 0 && look.every(isAgentChoice),
    // the accepted targets the weighted score is over, and those of them not scored yet (counted as 0)
    counted: look.length,
    unscoredCounted: look.filter((t) => latest(t) === null).map((t) => t.id),
    aim,
    unscored,
    unjudged,
    openFindings,
    untasked,
    trend,
    scenePasses: d.passes.length - checks.length,
    diminishing,
    next,
    decided,
    below,
    complete: checked && (aim.met || decided?.choice === 'stop'),
    completeBefore: checked && aim.metBefore,
  };
}

const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/**
 * The generated wiki page: the aim and the weighted score, a table per category, the findings, the locks and passes.
 * @param [opts] `wiki`: the project's wiki folder (wikiRelOf); the
 *   Locks list shows an image inside it by its wiki-relative path, as the page's links are
 */
export function renderTargetsPage(data: TargetsData | null, { now = new Date(), rounds = false, wiki = DEFAULT_WIKI }: { now?: Date; rounds?: boolean; wiki?: string } = {}) {
  const d = data ?? empty();
  const check = checkTargets(d);
  const out = [
    '---',
    'type: Game Targets',
    'title: Game Targets',
    'description: "What the locked target images mean for the game, as checkable targets: they drive the plan and are the checklist target checks score."',
    'tags: [art, targets, validation]',
    'status: stable',
    `generated: { by: "pixelriver targets", at: "${isoDateTime(now)}" }`,
    '---',
    '',
    '# Game Targets',
    '',
    `Generated from \`${TARGETS_FILE}\` by \`pixelriver targets\`: change it with \`pixelriver targets add|set|score|aim|decide\`, never by hand. Art direction: [art direction](/art/direction.md)${rounds ? ', the look review: [rounds](/art/targets/rounds.md)' : ''}.`,
    '',
    `- **Aim:** ${aimText(check.aim)} (${d.aim ? `"${cell(d.aim.why)}"` : 'the default; the user\'s own words set another: `pixelriver targets aim`'})${check.aim.met ? ': met' : ''}`,
    `- **Weighted score:** ${check.accepted ? `${check.weighted.toFixed(1)} of 10 over ${check.counted} accepted targets from the picture and spec (${check.unscoredCounted.length} unscored)${check.agentChoices.length ? `; ${check.agentChoices.length} restating the builder's own choices left out (${check.agentChoices.join(', ')})` : ''}` : 'none yet (no accepted targets)'}`,
  ];
  if (check.decided) out.push(`- **Decision:** ${check.decided.choice} (${check.decided.by}: "${cell(check.decided.why)}")`);
  if (!d.passes.length) out.push(`- **Unassessed.** ${d.locks.length ? 'The images are locked. ' : ''}${check.accepted ? 'Record the first pass with `pixelriver targets score`.' : 'Define and accept targets before the first pass (`pixelriver targets add` or `pixelriver targets set`).'}`);
  const cats = [...new Set(d.targets.map((t) => t.category))].sort((a, b) => {
    const ia = CATEGORIES.indexOf(a);
    const ib = CATEGORIES.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  for (const c of cats) {
    out.push('', `## ${c}`, '', '| id | target | importance | state | tasks | score |', '|---|---|---|---|---|---|');
    for (const t of d.targets.filter((x) => x.category === c)) {
      const s = latest(t);
      out.push(`| ${t.id} | ${cell(t.statement)} | ${t.importance} | ${t.state}${isAgentChoice(t) ? ", builder's choice: not in the score" : ''}${t.reason ? ` (${cell(t.reason)})` : ''} | ${cell(t.tasks.join('; ')) || '—'} | ${s === null ? '—' : s.toFixed(1)} |`);
    }
  }
  const findings = d.targets.filter((t) => t.finding);
  out.push('', '## Findings', '', findings.length ? 'Present in a checked image but never mentioned: shown to the user by control level.' : d.passes.length ? 'None.' : 'Awaiting the first target check.');
  if (findings.length) out.push('', ...findings.map((t) => `- ${t.id} (${t.state}): ${cell(t.statement)}`));
  out.push('', '## Locks', '', d.locks.length ? '' : 'None yet.');
  if (d.locks.length) {
    out.pop();
    out.push(...d.locks.map((l) => `- Lock ${l.n} (${l.at.slice(0, 10)}, ${l.scope}${l.round ? `, round ${l.round}` : ''}): ${l.images.map((i) => `\`${i.file.startsWith(`${wiki}/`) ? i.file.slice(wiki.length + 1) : i.file}\``).join(', ')}`));
  }
  out.push('', '## Passes', '', d.passes.length ? '| pass | when | scope | by | weighted |' : 'No target check yet.');
  if (d.passes.length) out.push('|---|---|---|---|---|', ...d.passes.map((p) => `| ${p.n} | ${p.at.slice(0, 10)} | ${p.scope} | ${cell(p.by)} | ${p.scope === SCENE_SCOPE ? `— (${p.targets ?? 0} scored${typeof p.mean === 'number' ? `, their mean ${p.mean.toFixed(1)}` : ''}; not a trend point)` : p.weighted.toFixed(1)} |`));
  return `${out.join('\n')}\n`;
}

/** The headings appendRound writes: "## Round <n> (<date>)". */
const ROUND_HEADING_RE = /^## Round \d+ \(\d{4}-\d{2}-\d{2}\)$/gm;

/**
 * A round summary's body under appendRound's own heading: the text trimmed, without a leading heading of its own
 * ("## Round 1 summary") and with its other headings one level below the round's, so the page keeps one heading per
 * round ("## Round 1 summary" under "## Round 1 (…)" would make the next round "Round 3").
 */
export function summaryBody(text: string) {
  const lines = normalizeText(text).trim().split('\n');
  if (/^#{1,6}\s/.test(lines[0] ?? '')) lines.shift();
  const shown = fenceBlanked(lines.join('\n'));
  return lines
    .map((l, i) => (/^#{1,2}\s/.test(shown[i]) ? `### ${l.replace(/^#+\s+/, '')}` : l))
    .join('\n')
    .trim();
}

/**
 * Append a look-review round summary to the wiki's art/targets/rounds.md (heard, settled, open, the decision).
 * @returns `file`: the page, project-relative
 */
export function appendRound(root: string, { round = null, text, now = new Date(), commit }: {
  round?: number | null; text: string; now?: Date;
  commit?: (file: string, before: string | null, after: string) => void;
}): { round: number; file: string } {
  const fault = textFault(text, MAX_SUMMARY);
  if (fault) throw fail(`the round summary is ${fault}`, 'targets-summary', fault === 'empty' ? 'write what you heard, what is settled, what is open and your decision' : 'shorten it: what you heard, what is settled, what is open and your decision');
  const wiki = wikiRelOf(root);
  const file = path.join(root, wiki, ROUNDS_PAGE_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  const raw = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const before = raw !== null ? normalizeText(raw) : '---\ntype: Record\ntitle: Look review rounds\ndescription: "One section per look-review round: what was heard, what is settled, what is open, and the decision (pixelriver targets summary)."\ntags: [art, targets]\nstatus: stable\n---\n\n# Look review rounds\n\nPart of [Game Targets](/targets/game-targets.md).\n';
  const created = raw === null;
  // counted from this command's own headings ("## Round 3 (2026-11-02)"), never a heading inside a summary
  const r = Number.isSafeInteger(round) && round! > 0 ? round! : (before.match(ROUND_HEADING_RE)?.length ?? 0) + 1;
  // appended in the page's own style (a CRLF rounds.md with a BOM stays so: eol.mts); a new page is LF
  const after = styled(`${before.replace(/\s+$/, '')}\n\n## Round ${r} (${localDate(now)})\n\n${summaryBody(text)}\n`, raw !== null ? textStyle(raw) : { eol: '\n', bom: false });
  if (commit) commit(file, raw, after);
  else writeFileSync(file, after);
  // rounds.md links the Game Targets page and is linked from it: the page exists from the first round on. An invalid
  // targets file leaves an existing page as it is (its next valid change renders it).
  const page = path.join(root, wiki, TARGETS_PAGE_REL);
  const read = created || !existsSync(page) ? readTargets(root) : null;
  if (read && (read.ok || !existsSync(page))) {
    mkdirSync(path.dirname(page), { recursive: true });
    writeFileSync(page, renderTargetsPage(read.ok ? read.data : null, { now, rounds: true, wiki }));
    linkFromGame(root, wiki);
  }
  return { round: r, file: `${wiki}/${ROUNDS_PAGE_REL}` };
}
