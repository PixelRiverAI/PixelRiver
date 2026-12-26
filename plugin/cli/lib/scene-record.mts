// Scene review rounds as records (`pixelriver scene record|gaps|status`): a lens review (review.json in any of the shapes
// hand-run rounds wrote) becomes a round in pixelriver/targets/scenes.json with its 15 lens scores, mean, gap counts, top
// gaps, renderer and region closeness; the review and its capture are copied to .pixelriver/scene/<scene>/r<n>/. Each
// record re-renders the scene's wiki page (targets/<scene>.md in the project's wiki) from the store, writes one log line and
// applies the stop rule: two rounds in a row each gaining under the scene's stop gain (default Game Targets'
// STOP_GAIN, 0.5), counted only between full rounds (every lens scored) captured on one known renderer. Each record
// is checked whole before anything is written. `pixelriver status`'s Look: line also names hand-run rounds under .pixelriver/
// that are not records yet, with the command that records them.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './services/fsutil.mts';
import { isoDateTime, localStamp } from './dates.mts';
import { styled, textStyle } from './eol.mts';
import { normalizeText } from './frontmatter.mts';
import { DEFAULT_AIM, lensStanding, readTargets, recordScenePass, SCORE_EVIDENCE, TARGET_ART_REL, wikiRelOf } from './game-targets.mts';
import type { Target } from './game-targets.mts';
import { checkReviewHeroes, heroJudgements } from './scene-hero.mts';
import { sceneTargetIds } from './scene-targets.mts';
import { errorCode, errorMessage, field, isRecord } from './guards.mts';
import { CliError, count as countOf } from './output.mts';
import { QUICK_PICTURE_FIX, isInsideRel, quickPictureIn, toPosix } from './paths.mts';
import { readProject } from './project.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { appendLog, headCommit, wikiRootFor } from './wiki.mts';
import {
  SCENE_DIR, SCENES_FILE, captureRuns, ensureScene, lockedLeads, loadScenes, passFloor, readScenes, relockWarning, rendererInfo, rendererOfCapture, requireScene, roundRegions,
  clip, sceneTarget, staleRegions, stopRuleOf, updateScenes,
} from './scene-store.mts';
import type { Scene, SceneRound, ScenesData } from './scene-store.mts';
import { stopDecision, stoppedText } from './scene-stopped.mts';
import type { Packet } from './scene-packet.mts';

/** The 15 lenses of scene-review.md's table: id, title, and the reviewer group that scores it. */
export const LENSES = Object.freeze(([
  ['01', 'Art direction and composition', 'frame'],
  ['02', 'Camera and framing', 'frame'],
  ['03', 'Lighting', 'frame'],
  ['04', 'Post-processing and color grade', 'frame'],
  ['05', 'Environment art and set dressing', 'world'],
  ['06', 'Materials and texturing', 'world'],
  ['07', 'Environmental storytelling', 'world'],
  ['08', 'Level design and readability', 'world'],
  ['09', 'Character art', 'moves'],
  ['10', 'Animation', 'moves'],
  ['11', 'VFX', 'moves'],
  ['12', 'Technical art and rendering', 'moves'],
  ['13', 'UI and HUD', 'play'],
  ['14', 'Game feel and combat readability', 'play'],
  ['15', 'Audio', 'play'],
] as const).map(([id, title, group]) => Object.freeze({ id, title, group })));
/** One of the 15 lenses. */
export type Lens = (typeof LENSES)[number];
/** A lens id, '01' to '15'. */
export type LensId = Lens['id'];
export const LENS_GROUPS = Object.freeze(['frame', 'world', 'moves', 'play']);
/** Gaps at this priority or above are the round's top gaps (kept in the store and on the wiki page). */
export const HIGH_PRIORITY = 7;
const MAX_TOP = 12;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
// a LensId is one of LENSES' own ids, so its lens is always found
function lensById(id: LensId): Lens;
function lensById(id: string): Lens | undefined;
function lensById(id: string) {
  return LENSES.find((l) => l.id === id);
}

/**
 * A lens name as reviewers wrote it ("03 Lighting", "Lighting", "15 Audio (scored on design…)", "Technical art") to
 * its id: by its leading number, else by its title (case-insensitive, a trailing parenthetical dropped), else by the
 * one title it starts. Null when unknown or ambiguous ("Environment" starts two titles).
 */
export function lensId(name: unknown): LensId | null {
  const raw = String(name ?? '').trim();
  const num = /^(\d{1,2})(?=$|[\s.:)\-])/.exec(raw);
  if (num) {
    const n = Number(num[1]);
    // a whole number from 1 to 15, two digits: one of the ids '01' to '15'
    return n >= 1 && n <= 15 ? String(n).padStart(2, '0') as LensId : null;
  }
  const title = raw.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
  if (!title) return null;
  const exact = LENSES.find((l) => l.title.toLowerCase() === title);
  if (exact) return exact.id;
  const starts = title.length >= 3 ? LENSES.filter((l) => l.title.toLowerCase().startsWith(title)) : [];
  return starts.length === 1 ? starts[0].id : null;
}

const LENS_LIST = LENSES.map((l) => `${l.id} ${l.title}`).join('; ');

/** A round's top gap as recordRound keeps it in the store: its lens, priority (null when not a number), part, game and region. */
export type TopGap = { lens: LensId; priority: number | null; part: string; game: string; region?: string };

/**
 * A lens review in any of the shapes hand-run rounds wrote, as one list: { groups: [{ group, result: { lenses } }] },
 * [{ group?, lenses }] and { lenses } (each lens { lens | id, score, verdict, gaps: [{ part, target, game, technique,
 * method, priority }] }). Refuses an unknown or duplicate lens and a score outside 0-10; a lens no group scored is
 * listed in `missing`.
 */
export function normalizeReview(json: unknown): { lenses: Array<{ id: LensId; title: string; score: number; verdict: string; gaps: any[] }>; missing: LensId[]; renderer: unknown } {
  let groups;
  if (Array.isArray(json)) groups = json;
  else if (isRecord(json) && Array.isArray(json.groups)) groups = json.groups;
  else if (isRecord(json) && Array.isArray(json.lenses)) groups = [json];
  else throw fail('the review is not a lens review: expected { groups: [{ result: { lenses } }] }, [{ group, lenses }] or { lenses }', 'scene-review-shape');
  const out: ReturnType<typeof normalizeReview>['lenses'] = [];
  const problems: string[] = [];
  groups.forEach((g, gi) => {
    const list = Array.isArray(g?.lenses) ? g.lenses : Array.isArray(g?.result?.lenses) ? g.result.lenses : null;
    if (!list) {
      problems.push(`group ${typeof g?.group === 'string' ? g.group : gi + 1} has no lenses list`);
      return;
    }
    for (const l of list) {
      const name = l?.lens ?? l?.id ?? l?.name ?? l?.title;
      const id = lensId(name);
      if (!id) {
        problems.push(`unknown lens "${clip(name, 60)}"`);
        continue;
      }
      if (out.some((x) => x.id === id)) {
        problems.push(`lens ${id} ${lensById(id).title} is scored twice`);
        continue;
      }
      const score = typeof l.score === 'string' && l.score.trim() !== '' ? Number(l.score) : l.score;
      if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 10) {
        problems.push(`lens ${id}: the score must be 0-10 (got ${clip(JSON.stringify(l.score ?? null), 20)})`);
        continue;
      }
      const gaps = (Array.isArray(l.gaps) ? l.gaps : []).filter(isRecord).map((x: Record<string, unknown>) => ({
        lens: id,
        part: clip(x.part ?? x.title ?? '', 400),
        target: clip(x.target ?? '', 1200),
        game: clip(x.game ?? '', 1200),
        technique: clip(x.technique ?? '', 800),
        method: clip(x.method ?? '', 1600),
        priority: Number.isFinite(Number(x.priority)) ? Number(x.priority) : null,
        ...(typeof x.region === 'string' ? { region: clip(x.region, 40) } : {}),
      }));
      out.push({ id, title: lensById(id).title, score, verdict: clip(l.verdict ?? '', 2000), gaps });
    }
  });
  if (problems.length) {
    throw fail(`the review has ${countOf(problems.length, 'problem')}: ${problems.slice(0, 4).join('; ')}`, 'scene-review-lens', `name each lens by its number or its title from scene-review.md: ${LENS_LIST}`);
  }
  if (!out.length) throw fail('the review scores no lens', 'scene-review-lens', `each group lists { lens, score, verdict, gaps } for its lenses: ${LENS_LIST}`);
  out.sort((a, b) => a.id.localeCompare(b.id));
  return { lenses: out, missing: LENSES.map((l) => l.id).filter((id) => !out.some((x) => x.id === id)), renderer: isRecord(json) && !Array.isArray(json) ? json.renderer ?? null : null };
}

// --------------------------------------------------------------------------------------------------- comparing rounds

/** What rendererStep reads of a round: its renderer's key. */
type RendererOf = { renderer?: { key: string } | null } | null | undefined;
/**
 * How two rounds' renderers compare: 'same' (both known, one key), 'changed' (both known, keys differ) or 'unknown'
 * (either is not known). Only 'same' is like for like: an unknown renderer never counts as the same one.
 */
export function rendererStep(a: RendererOf, b: RendererOf): 'same' | 'changed' | 'unknown' {
  if (!a?.renderer?.key || !b?.renderer?.key) return 'unknown';
  return a.renderer.key === b.renderer.key ? 'same' : 'changed';
}

/** What scoredIds and isFull read of a round: its lens scores (any value that is not a number is not scored). */
type LensScores = { lenses: Readonly<Record<string, unknown>> };
const scoredIds = (r: LensScores) => Object.keys(r?.lenses ?? {}).filter((k) => typeof r.lenses[k] === 'number');
/** A round that scored every lens (a full round); a scoped round scored only some. */
export const isFull = (r: LensScores) => scoredIds(r).length === LENSES.length;

/**
 * The change from round a to round b over the lenses both scored (the means of rounds with different lens sets do not
 * compare): `gain` rounded to 2 decimals (null when they share no lens), `common` the lenses both scored and `same`
 * whether both scored the same set.
 */
export function gainOf(a: LensScores, b: LensScores): { gain: number | null; common: number; same: boolean } {
  const ia = scoredIds(a);
  const ib = scoredIds(b);
  const common = ib.filter((k) => ia.includes(k));
  const same = common.length === ia.length && common.length === ib.length;
  if (!common.length) return { gain: null, common: 0, same };
  // A shared ID passed the numeric check in scoredIds for both rounds.
  const avg = (r: LensScores) => common.reduce((s, k) => s + Number(r.lenses[k]), 0) / common.length;
  return { gain: round2(avg(b) - avg(a)), common: common.length, same };
}

/** "+0.20" or "+0.75 over the 2 lenses both scored" (or "no lens in common"). */
export const gainText = (g: ReturnType<typeof gainOf>) => (g.gain === null ? 'no lens in common' : `${signed(g.gain)}${g.same ? '' : ` over the ${g.common} lens${g.common === 1 ? '' : 'es'} both scored`}`);

// --------------------------------------------------------------------------------------------------- recording

/** The capture in a round folder: <shot>.png, else the shortest *-<shot>.png (hand rounds copied <script>-<shot>.png). */
export function findShot(dir: string, shot: string | null | undefined) {
  if (!shot) return null;
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => /\.png$/i.test(n));
  } catch {
    return null;
  }
  const exact = names.find((n) => n.toLowerCase() === `${shot}.png`.toLowerCase());
  if (exact) return path.join(dir, exact);
  const tail = names.filter((n) => n.toLowerCase().endsWith(`-${shot}.png`.toLowerCase())).sort((a, b) => a.length - b.length || a.localeCompare(b));
  return tail.length ? path.join(dir, tail[0]) : null;
}

const meanOf = (lenses: Array<{ score: number }>) => (lenses.length ? lenses.reduce((s, l) => s + l.score, 0) / lenses.length : null);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Refuse a capture that is missing or not a PNG (by its name and its first bytes). */
function checkCapture(file: string) {
  if (!existsSync(file)) throw fail(`no such capture: ${toPosix(file)}`, 'scene-capture', 'pass the PNG of the scene\'s framing (a playtest script\'s shot)');
  let head = Buffer.alloc(0);
  try {
    head = readFileSync(file).subarray(0, 8);
  } catch {
    // unreadable: refused below
  }
  if (!/\.png$/i.test(file) || !head.equals(PNG_SIGNATURE)) throw fail(`${toPosix(file)} is not a PNG: pass the PNG of the scene's framing`, 'scene-capture');
}

const sameBytes = (a: string, b: string) => {
  try {
    return statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
};

/** Copy a file's bytes into place atomically (fsutil.mts writeFileAtomic), so a failed copy never leaves half a file. */
function copyAtomic(src: string, dest: string) {
  writeFileAtomic(dest, readFileSync(src));
}

/** The project-relative posix path of a file inside the project, else null. */
function projectPath(root: string, file: string) {
  const rel = path.relative(root, file);
  return isInsideRel(rel) ? toPosix(rel) : null;
}

/**
 * A round as recordRound writes it: when and by whom, the commit, renderer and capture copy, the review copy, the lenses
 * not scored, the mean, the gap counts, its top gaps, the region closeness and the hero judgements (the fields of an
 * earlier record of the round it replaces are kept under the rest).
 */
export type RecordedRound = SceneRound & {
  at: string; by: string; commit: string | null; codeDirty?: boolean; capture: string | null; review: string; missing: LensId[];
  mean: number | null; gaps: number; high: number; top: TopGap[]; regions: ReturnType<typeof roundRegions>; heroes?: ReturnType<typeof checkReviewHeroes>['heroes'];
};
/**
 * Record one round of a scene from a review file (a scene not started yet starts on its locked lead). Everything is
 * checked before anything is written; then the review (and capture) are copied to .pixelriver/scene/<scene>/r<n>/ and the
 * store is saved. Re-recording a round (--replace) with no new capture keeps the round's own capture copy, its
 * renderer and its region closeness.
 *   paths absolute; `runs`: captureRuns, built once for an import; `importing`: notes name --import's flags; `packet`:
 *   the round is a scene packet's (recordPacket), so notes say to make the packet again (a packet record takes no
 *   --capture or --renderer)
 */
export function recordRound(root: string, id: string, { review, round = null, capture = null, shot = null, by = null, commit, codeDirty = null, renderer = null, replace = false, at = null, runs = null, now = new Date(), importing = false, packet = false }: {
    review: string; round?: number | null; capture?: string | null; shot?: string | null; by?: string | null;
    commit?: string | null; codeDirty?: boolean | null; renderer?: string | null; replace?: boolean; at?: string | null; runs?: ReturnType<typeof captureRuns> | null; now?: Date;
    importing?: boolean; packet?: boolean;
  }): { round: RecordedRound; previous: SceneRound | null; replaced: boolean; notes: string[] } {
  const data = loadScenes(root);
  const { scene } = ensureScene(root, data, id);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(review, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw fail(errorCode(err) === 'ENOENT' ? `no such review: ${toPosix(review)}` : `${toPosix(review)} is not valid JSON (${clip(errorMessage(err), 120)})`, 'scene-review');
  }
  const norm = normalizeReview(json);
  // hero elements: each hero's score within the cap its techniques set; refused whole, before anything is written
  const parts = reviewParts(json);
  const hc = checkReviewHeroes(scene, parts.heroes);
  if (hc.problems.length) throw fail(`the review breaks the hero rule: ${hc.problems.slice(0, 3).join('; ')}`, 'scene-hero-cap', 'a hero element scores at most 4 while a listed technique is absent and at most 7 while one is partial: lower the score, or show the technique in its close-up first');
  const n = round ?? (scene.rounds.length ? Math.max(...scene.rounds.map((r) => r.n)) + 1 : 1);
  if (!Number.isSafeInteger(n) || n < 1 || n > 999) throw fail('--round must be a whole number from 1 to 999', 'scene-round');
  const existing = scene.rounds.find((r) => r.n === n);
  // scenes.json is PixelRiver's own file: a round's mean is as recordRound writes it below (RecordedRound, a number or
  // null; validateScenes does not check it)
  if (existing && !replace) throw fail(`${id} r${n} is already recorded (mean ${(existing.mean as RecordedRound['mean'])?.toFixed(2) ?? 'none'})`, 'scene-round-exists', `pass --replace to record it again, or --round <n> for another round`);
  const notes = [];
  const dir = path.join(root, SCENE_DIR, id, `r${n}`);
  const dest = path.join(dir, 'capture.png');
  // the capture: --capture, else <shot>.png beside the review, else (re-recording) the round's own copy
  const shotName = shot ?? scene.capture?.shot ?? null;
  let captureSrc = capture ?? findShot(path.dirname(review), shotName);
  const ownCopy = existing?.capture ? path.join(root, existing.capture) : null;
  const keptCopy = !captureSrc && ownCopy !== null && existsSync(ownCopy);
  if (keptCopy) captureSrc = ownCopy;
  if (captureSrc) checkCapture(captureSrc);
  else if (packet) notes.push(`the packet holds no framing capture, so this round has no capture or regions: make the packet again once its framing script captures (pixelriver scene packet ${id})`);
  else if (importing) notes.push(shotName ? `no ${shotName}.png or *-${shotName}.png in r${n}/: --shot <name> names the screenshot that frames the lead` : `no capture in r${n}/: --shot <name> names the screenshot that frames the lead`);
  else notes.push(shotName ? `no capture ${shotName}.png or *-${shotName}.png beside the review: pass --capture <png>` : 'no capture: pass --capture <png>, or set the scene\'s shot (pixelriver scene set <scene> --shot <name>)');
  // the renderer: --renderer, the review's own, the round's (same capture), else the capture's playtest report
  let rend = null;
  if (renderer) {
    const r = rendererInfo(renderer);
    if (r) rend = { ...r, source: '--renderer' };
  } else if (norm.renderer) {
    const r = rendererInfo(norm.renderer);
    if (r) rend = { ...r, source: 'review' };
  }
  const sameCapture = keptCopy || (captureSrc && ownCopy && existsSync(ownCopy) && sameBytes(captureSrc, ownCopy));
  if (!rend && sameCapture && existing?.renderer) rend = existing.renderer;
  if (!rend && captureSrc) {
    const found = rendererOfCapture(root, captureSrc, runs ?? captureRuns(root));
    if (found) rend = { ...found.renderer, source: found.report };
  }
  if (!rend) {
    notes.push(packet
      ? `renderer unknown (the packet's renderer probe named none), so this round does not count toward the stop rule: make the packet again (pixelriver scene packet ${id}, with --gpu to capture on the GPU)`
      : importing
        ? 'renderer unknown, so this round does not count toward the stop rule: --renderer gpu|swiftshader names it for every round of the import, or --shot <name> finds each capture\'s playtest report'
        : 'renderer unknown, so this round does not count toward the stop rule: pass --renderer gpu|swiftshader, or a --capture with its playtest report.json beside it');
  }
  const target = sceneTarget(root, scene);
  const stale = target ? staleRegions(scene, target.sha).map((r) => r.name) : [];
  if (stale.length && captureSrc) notes.push(`not measured: ${relockWarning(root, id, scene)}`);
  const gaps = norm.lenses.flatMap((l) => l.gaps);
  const top = gaps
    .filter((g) => (g.priority ?? 0) >= HIGH_PRIORITY)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.lens.localeCompare(b.lens))
    .slice(0, MAX_TOP)
    .map((g) => ({ lens: g.lens, priority: g.priority, part: clip(g.part, 160), game: clip(g.game, 240), ...(g.region ? { region: g.region } : {}) }));
  const mean = meanOf(norm.lenses);
  const entry: RecordedRound = {
    ...(existing ?? {}),
    n,
    at: at ?? isoDateTime(now),
    by: by ? clip(by, 200) : 'agent',
    commit: commit === undefined ? headCommit(root) : commit,
    // from its packet: whether the game's code had changes beyond that commit (null: not known)
    ...(typeof codeDirty === 'boolean' ? { codeDirty } : {}),
    renderer: rend,
    capture: captureSrc ? toPosix(path.relative(root, dest)) : null,
    review: toPosix(path.relative(root, path.join(dir, 'review.json'))),
    from: projectPath(root, review),
    lenses: Object.fromEntries(norm.lenses.map((l) => [l.id, l.score])),
    missing: norm.missing,
    mean: mean === null ? null : round3(mean),
    gaps: gaps.length,
    high: gaps.filter((g) => (g.priority ?? 0) >= HIGH_PRIORITY).length,
    top,
    // measured on the source: the copy below has its bytes
    regions: roundRegions(root, id, scene, captureSrc),
  };
  if (Object.keys(hc.heroes).length) entry.heroes = hc.heroes;
  else delete entry.heroes;
  // a record without its packet's code state never keeps an earlier record's
  if (typeof codeDirty !== 'boolean') delete entry.codeDirty;
  // a hero no reviewer scored is said only when the review judged heroes at all, or it has any (not on hand-run imports)
  if (parts.heroes.length || (hc.notes.length && !importing)) notes.push(...hc.notes);
  if (entry.from === entry.review) entry.from = existing?.from ?? null;
  if (norm.missing.length) notes.push(`not scored: ${norm.missing.map((x) => `${x} ${lensById(x).title}`).join(', ')} (the mean is over the ${norm.lenses.length} scored; a scoped round does not count toward the stop rule)`);
  // every check passed: the round on the store as it is now (the measuring above held no lock), its copies written
  // under the same lock, so a record refused here leaves the other record's files as they are
  const rounds = updateScenes(root, (fresh) => {
    const s = ensureScene(root, fresh, id).scene;
    if (!existing && s.rounds.some((r) => r.n === n) && !replace) throw fail(`${id} r${n} was recorded meanwhile by another command`, 'scene-round-exists', `pass --replace to record it again, or --round <n> for another round`);
    mkdirSync(dir, { recursive: true });
    writeJsonAtomic(path.join(dir, 'review.json'), json);
    if (captureSrc && path.resolve(dest) !== path.resolve(captureSrc)) copyAtomic(captureSrc, dest);
    s.rounds = s.rounds.filter((r) => r.n !== n);
    s.rounds.push(entry);
    return s.rounds;
  });
  const previous = [...rounds].sort((a, b) => a.n - b.n).filter((r) => r.n < n && typeof r.mean === 'number').at(-1) ?? null;
  return { round: entry, previous, replaced: Boolean(existing), notes };
}

/** "ns-target" from a hand round's "ns-target-ns-target.png" (a script and its shot of one name), else null. */
function doubledShot(names: string[]) {
  for (const n of names) {
    const stem = n.replace(/\.png$/i, '');
    const half = (stem.length - 1) / 2;
    if (Number.isInteger(half) && half > 0 && stem[half] === '-' && stem.slice(0, half) === stem.slice(half + 1)) return stem.slice(0, half);
  }
  return null;
}

/**
 * Record every r<n>/review.json under `folder` (hand-run rounds), oldest first; rounds already recorded with the same
 * number are replaced, so an import rebuilds them. Refused, before anything is recorded, when the round folders hold
 * PNGs but no shot names the one that frames the lead (--shot, else the scene's): without it no round has a capture
 * or a renderer.
 */
export function importRounds(root: string, id: string, folder: string, { shot = null, renderer = null, now = new Date() }: { shot?: string | null; renderer?: string | null; now?: Date } = {}): { rounds: Array<ReturnType<typeof recordRound>>; folder: string } {
  const { scene } = ensureScene(root, loadScenes(root), id);
  let entries = [];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    throw fail(`no such folder: ${toPosix(folder)}`, 'scene-import', 'pass the folder that holds r<n>/review.json (e.g. .pixelriver/review-old)');
  }
  const found = entries
    .filter((e) => e.isDirectory() && /^r\d{1,3}$/.test(e.name) && existsSync(path.join(folder, e.name, 'review.json')))
    .map((e) => ({ n: Number(e.name.slice(1)), dir: path.join(folder, e.name) }))
    .sort((a, b) => a.n - b.n);
  if (!found.length) throw fail(`${toPosix(folder)} holds no r<n>/review.json`, 'scene-import', 'each round folder is r<n>/ with its review.json (and its capture, <shot>.png or *-<shot>.png)');
  const rel = toPosix(path.relative(root, folder)) || toPosix(folder);
  const shotName = shot ?? scene.capture?.shot ?? null;
  if (!shotName) {
    const pngs = [...new Set(found.flatMap((f) => {
      try {
        return readdirSync(f.dir).filter((x) => /\.png$/i.test(x));
      } catch {
        return [];
      }
    }))].sort();
    if (pngs.length) {
      const guess = doubledShot(pngs);
      throw fail(
        `no shot names each round's capture in ${rel}: its round folders hold ${pngs.length} PNG(s) (${pngs.slice(0, 6).join(', ')}${pngs.length > 6 ? ', …' : ''}), and without the one that frames the lead no round gets a capture, regions or a renderer`,
        'scene-import-shot',
        `name the screenshot that frames the lead: pixelriver scene record ${id} --import ${rel} --shot ${guess ?? '<name>'} (it takes <name>.png or *-<name>.png in each r<n>/), or set it once: pixelriver scene set ${id} --script <file.json>${guess ? ` --shot ${guess}` : ' --shot <name>'}`,
      );
    }
  }
  const runs = captureRuns(root);
  const rounds: Array<ReturnType<typeof recordRound>> = [];
  for (const f of found) {
    const reviewFile = path.join(f.dir, 'review.json');
    let commit = null;
    let codeDirty = null;
    try {
      const packet = JSON.parse(readFileSync(path.join(f.dir, 'packet.json'), 'utf8'));
      if (typeof packet.commit === 'string' && /^[0-9a-f]{7,40}$/i.test(packet.commit)) commit = packet.commit;
      if (typeof packet.codeDirty === 'boolean') codeDirty = packet.codeDirty;
    } catch {
      // no packet: the commit is unknown
    }
    rounds.push(recordRound(root, id, { review: reviewFile, round: f.n, shot, by: `imported from ${rel}/r${f.n}/review.json`, commit, codeDirty, renderer, replace: true, at: isoDateTime(statSync(reviewFile).mtime), runs, now, importing: true }));
  }
  return { rounds, folder: rel };
}

// --------------------------------------------------------------------------------------------------- stop rule

/**
 * Did two rounds score the same build? Both recorded from packets at one commit (a short sha matches its long form),
 * each with no change to the game's tracked code beyond it (the packet's codeDirty false): the commit's short form, else
 * null (another commit, a code change, or not known: a hand-recorded round has no packet's code state).
 */
export function sameBuild(a: Partial<SceneRound>, b: Partial<SceneRound>) {
  const x = typeof a?.commit === 'string' ? a.commit.toLowerCase() : '';
  const y = typeof b?.commit === 'string' ? b.commit.toLowerCase() : '';
  if (x.length < 7 || y.length < 7 || !(x.startsWith(y) || y.startsWith(x))) return null;
  return a.codeDirty === false && b.codeDirty === false ? `commit ${x.slice(0, 7)}` : null;
}

/**
 * The stop rule on a scene's rounds: met when the last two steps between full rounds (every lens scored) each gain
 * under the rule's gain (gains over the lenses both rounds scored, rounded to 2 decimals as printed: +0.20 is not
 * under +0.2), each between rounds on one known renderer. Scoped rounds (some lenses) are left out of the steps; a
 * step across a renderer change, or with a renderer not known, or between two rounds that scored the same build
 * (sameBuild: one commit, no code change beyond it), does not count. A scene with no rule of its own is
 * never "met" (else an import prints "stop rule met ... ask the user" under the default while the owner's
 * own rule, say +0.2, is not recorded yet): `wouldMeet` says the default would be, and the line says to record the user's
 * rule if they gave one, else to ask them whether to move on (hands-off: decide, record it and say why). A pass
 * reopened with `pixelriver scene open`, or opened on a scene that had rounds already, starts over: only the steps to rounds
 * after its open count (`floor`, scene-store.mts passFloor).
 * @param [id] the scene's id, for the command in the line
 */
export function stopVerdict(scene: Record<string, any>, id: string = '<scene>') {
  const rule = stopRuleOf(scene);
  // a reopened pass, or a scene's first open after rounds it already had, starts over: only steps to its own rounds count
  const floor = passFloor(scene);
  const scored = [...scene.rounds].filter((r) => typeof r.mean === 'number').sort((a, b) => a.n - b.n);
  const rounds = scored.filter(isFull);
  const steps = rounds.slice(1).map((r, i) => {
    const a = rounds[i];
    const kind = rendererStep(a, r);
    const unknown = [a, r].filter((x) => !x.renderer?.key).map((x) => `r${x.n}`);
    // two rounds from packets at one commit, neither with code changes beyond it, scored the same build: no step
    const build = sameBuild(a, r);
    // both are full rounds (rounds is scored.filter(isFull), above): they share every lens, so the gain is a number
    return { from: a.n, to: r.n, gain: gainOf(a, r).gain!, renderer: kind, comparable: kind === 'same' && !build, change: kind === 'changed' ? `${a.renderer.label} to ${r.renderer.label}` : null, unknown, sameBuild: build };
  }).filter((s) => s.to > floor);
  const last = steps.slice(-2);
  const small = (s: (typeof steps)[number]) => s.gain !== null && s.gain < rule.gain - 1e-9;
  const reached = last.length === 2 && last.every((s) => s.comparable && small(s));
  const met = reached && rule.override;
  const wouldMeet = reached && !rule.override;
  const ruleText = `two rounds in a row each gaining under +${rule.gain} on the same renderer${rule.override ? `, set for this scene: "${clip(rule.why, 160)}"` : ` (the default; pixelriver scene set ${id} --stop-gain <n> --why "<words>" sets another)`}`;
  const stepText = (s: (typeof steps)[number]) => {
    if (s.renderer === 'changed') return `r${s.to} ${signed(s.gain)} crossed a renderer change (${s.change}), so it does not count`;
    if (s.renderer === 'unknown') return `r${s.to} ${signed(s.gain)} does not count: the renderer of ${s.unknown.join(' and ')} is unknown (record it with --renderer gpu|swiftshader, or import with --shot <name>)`;
    if (s.sameBuild) return `r${s.to} ${signed(s.gain)} does not count: it scored the same build as r${s.from} (${s.sameBuild}, no code change beyond it), so build a wave on the gaps before the next round`;
    return small(s) ? `r${s.to} ${signed(s.gain)} is under +${rule.gain}` : `r${s.to} ${signed(s.gain)} is not under +${rule.gain}`;
  };
  let why;
  if (reached) why = last.map((s) => `r${s.to} ${signed(s.gain)}`).join(', ');
  else if (!last.length) why = floor && rounds.some((r) => r.n <= floor) ? `no full round of this pass yet (it was opened after r${floor}: its stop rule counts only the rounds after that)` : rounds.length ? 'not enough full rounds yet' : 'not enough rounds yet';
  else {
    why = [...last].reverse().map(stepText).join('; ');
    if (last.length < 2) why += '; one more round is needed';
  }
  // scoped rounds since the last full one: said, never counted
  const lastFull = rounds.at(-1)?.n ?? 0;
  const scoped = scored.filter((r) => !isFull(r) && r.n > Math.max(floor, last[0]?.from ?? lastFull));
  if (scoped.length) why += `; ${scoped.map((r) => `r${r.n}`).join(', ')} scored only some lenses (${scoped.map((r) => scoredIds(r).length).join(', ')} of ${LENSES.length}), and only full rounds count`;
  const line = met
    ? `stop rule met (${ruleText}): ${why}. Tell the user and ask whether to move on to the next scene (hands-off: decide and say why)`
    : wouldMeet
      ? `no stop rule set for this scene (under the default +${rule.gain} it would be met: ${why}): if the user gave a rule, record it (pixelriver scene set ${id} --stop-gain <n> --why "<their words>"), else ask them whether to move on to the next scene and record the answer the same way (hands-off: decide, record it with --why "agent: <why>", and say why)`
      : `stop rule not met (${ruleText}): ${why}`;
  return { rule, steps, met, wouldMeet, line, why, floor };
}

// --------------------------------------------------------------------------------------------------- the wiki page

const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const fmt = (v: unknown) => (typeof v === 'number' ? v.toFixed(1) : '—');
/** The scene page's wiki path (relative to the wiki root). */
export const scenePage = (id: string) => `targets/${id}.md`;

/** A lead's path as the scene page shows it: relative to the project's wiki (game-targets.mts wikiRelOf) when it is inside it. */
function leadInWiki(root: string, rel: string) {
  const wiki = wikiRelOf(root);
  return rel.startsWith(`${wiki}/`) ? rel.slice(wiki.length + 1) : rel;
}

/** The Game Targets aim, or null: DEFAULT_AIM stands for it (lensStanding, and an aim that does not read). */
function aimOf(root: string) {
  const r = readTargets(root);
  return r.ok ? r.data?.aim ?? null : null;
}

/**
 * The scene's wiki page, generated from the store: rounds, scores per lens, regions, the latest round's top gaps, the
 * stop rule and the aim.
 */
export function renderScenePage(root: string, id: string, scene: Scene, { now = new Date(), wikiRoot = null }: { now?: Date; wikiRoot?: string | null } = {}) {
  // scenes.json is PixelRiver's own file: its rounds are as recordRound writes them (RecordedRound; validateScenes proves
  // only their n and lenses)
  const rounds = ([...scene.rounds] as RecordedRound[]).sort((a, b) => a.n - b.n);
  const last = rounds.at(-1) ?? null;
  const stop = stopVerdict(scene, id);
  const aim = aimOf(root);
  const stands = lensStanding(aim, []);
  const target = sceneTarget(root, scene);
  const gtLink = wikiRoot && existsSync(path.join(wikiRoot, 'targets', 'game-targets.md')) ? ' ([Game Targets](/targets/game-targets.md))' : '';
  const out = [
    '---',
    'type: Scene Review',
    `title: "Scene: ${id}"`,
    `description: "Look-review rounds of the ${id} scene against its locked lead: scores per lens, region closeness and the open gaps."`,
    'tags: [art, targets, scenes]',
    'status: stable',
    `generated: { by: "pixelriver scene", at: "${isoDateTime(now)}" }`,
    '---',
    '',
    `# Scene: ${id}`,
    '',
    `Generated from \`${SCENES_FILE}\` by \`pixelriver scene\`: a review round is \`pixelriver scene packet ${id}\`, its workflow, then \`pixelriver scene record ${id} <packet folder>\` (a hand review: \`pixelriver scene record ${id} <review.json>\`); never edit this page by hand.`,
    '',
    // a pass opened before its lead (a feature, or an area whose lead comes later) lost nothing: no lead yet, not missing
    `- **Lead:** ${target ? `\`${leadInWiki(root, target.rel)}\`` : !scene.targetSha && !scene.regions.length ? `none locked yet (\`pixelriver targets lock ${scene.fromState}=<image>\`, or none for a pass that needs none)` : `\`${TARGET_ART_REL}/${scene.fromState}.png\` (missing)`} (${scene.kind}${scene.milestone ? `, ${scene.milestone}` : ''})`,
    `- **Capture:** ${scene.capture?.script ? `\`${scene.capture.script}\`, shot ${scene.capture.shot ?? '(not set)'}` : 'not set (`pixelriver scene set <scene> --script <file> --shot <name>`)'}`,
    `- **Aim:** the lens mean at ${stands.min.toFixed(1)} or more, no lens below ${stands.floor.toFixed(1)} (${aim ? 'the Game Targets aim' : 'the default; the user\'s own words set another: `pixelriver targets aim`'})${gtLink}`,
    ...stopBullets(stop, id),
    '',
    '## Rounds',
    '',
  ];
  if (!rounds.length) out.push('None recorded yet.');
  else {
    out.push('| round | when | renderer | mean | change | gaps | priority 7+ | regions |', '|---|---|---|---|---|---|---|---|');
    rounds.forEach((r, i) => {
      const prev = rounds.slice(0, i).filter((x) => typeof x.mean === 'number').at(-1);
      const change = prev && typeof r.mean === 'number' ? changeText(prev, r) : '—';
      const regions = r.regions ? Object.entries(r.regions).map(([k, v]) => `${k} ${v}`).join(', ') : '—';
      out.push(`| r${r.n} | ${localStamp(r.at)} | ${cell(r.renderer?.label ?? 'unknown')} | ${typeof r.mean === 'number' ? r.mean.toFixed(2) : '—'} | ${change} | ${r.gaps} | ${r.high} | ${cell(regions)} |`);
    });
    out.push('', '## Scores per lens', '', `| lens | ${rounds.map((r) => `r${r.n}`).join(' | ')} |`, `|---|${rounds.map(() => '---').join('|')}|`);
    for (const l of LENSES) out.push(`| ${l.id} ${l.title} | ${rounds.map((r) => fmt(r.lenses?.[l.id])).join(' | ')} |`);
  }
  out.push('', '## Regions', '');
  if (!scene.regions.length) out.push(`None named: \`pixelriver scene regions ${id} --add <name>=x,y,w,h --px\` names the parts that matter.`);
  else {
    out.push('| region | rect (fractions of the lead) | note |', '|---|---|---|');
    for (const r of scene.regions) out.push(`| ${r.name} | ${r.rect.join(', ')} | ${cell(r.note ?? '')} |`);
    out.push('', 'Closeness runs 0-100, higher is closer (`pixelriver scene regions --help`): a cue for the crop pairs, never a score.');
  }
  out.push('', `## Open gaps${last ? ` (r${last.n}, priority ${HIGH_PRIORITY}+)` : ''}`, '');
  if (!last?.top?.length) out.push(last ? `None at priority ${HIGH_PRIORITY}+.` : 'Awaiting the first review.');
  else {
    const gaps = mergedGaps(last.top);
    if (gaps.length < last.top.length) out.push(`${last.top.length} lens observations grouped into ${countOf(gaps.length, 'gap')}.`, '');
    for (const g of gaps) out.push(`- [p${g.priority} · ${g.lenses.length > 1 ? `lenses ${g.lenses.join(', ')}` : `${g.lenses[0]} ${lensById(g.lenses[0])?.title ?? ''}`.trimEnd()}] ${cell(g.part)}: ${cell(g.game)}`);
    out.push('', `Every gap with its target, technique and method: \`pixelriver scene gaps ${id}\`.`);
  }
  return `${out.join('\n')}\n`;
}

/** The page's stop rule as two bullets: the rule with where it stands, then how to change it. */
function stopBullets(stop: ReturnType<typeof stopVerdict>, id: string) {
  const { rule } = stop;
  const state = stop.met ? 'met' : stop.wouldMeet ? 'none set for this scene (the default would be met)' : 'not met';
  const text = `two rounds in a row each gaining under +${rule.gain} on the same renderer${rule.override ? `, set for this scene: "${clip(rule.why, 160)}"` : ', the default'}`;
  const ask = stop.met || stop.wouldMeet ? '. Ask the user whether to move on to the next scene' : '';
  return [
    `- **Stop rule:** ${state}: ${cell(text)}; ${cell(stop.why)}${ask}`,
    `- **To change the stop rule:** \`pixelriver scene set ${id} --stop-gain <n> --why "<the user's words>"\``,
  ];
}

/**
 * A round's top gaps as the page lists them: a part that opens with its own lens's name loses it (the label names the
 * lens), and gaps that then read the same become one line naming their lenses, at the highest of their priorities.
 */
function mergedGaps(top: ReadonlyArray<Pick<TopGap, 'priority' | 'part' | 'game'> & { lens: string }>) {
  const out: Array<{ priority: number | null; lenses: string[]; part: string; game: string }> = [];
  for (const g of top) {
    const title = lensById(g.lens)?.title ?? '';
    const part = title && g.part.toLowerCase().startsWith(`${title.toLowerCase()}:`) ? g.part.slice(title.length + 1).trim() : g.part;
    const same = out.find((x) => x.part === part && x.game === g.game);
    if (!same) out.push({ priority: g.priority, lenses: [g.lens], part, game: g.game });
    else if (!same.lenses.includes(g.lens)) same.lenses.push(g.lens);
  }
  return out;
}

/** "- Scene reviews: [a](/targets/a.md), …" on game.md's Wiki map, rewritten in place, so scene pages are linked. */
function linkScenes(wikiRoot: string, ids: string[]) {
  const file = path.join(wikiRoot, 'game.md');
  if (!existsSync(file)) return;
  const raw = readFileSync(file, 'utf8');
  const lines = normalizeText(raw).split('\n');
  const line = `- Scene reviews: ${ids.map((id) => `[${id}](/${scenePage(id)})`).join(', ')}`;
  const at = lines.findIndex((l) => /^- Scene reviews:/.test(l));
  if (at >= 0) {
    if (lines[at] === line) return;
    lines[at] = line;
  } else {
    const map = lines.findIndex((l) => /^##\s+wiki map\b/i.test(l));
    if (map < 0) return;
    let end = lines.findIndex((l, i) => i > map && /^#{1,2}\s/.test(l));
    if (end < 0) end = lines.length;
    while (end > map + 1 && !lines[end - 1].trim()) end -= 1;
    lines.splice(end, 0, line);
  }
  // written back in the page's own style: its majority line ending and its BOM (eol.mts, like every wiki writer)
  writeFileSync(file, styled(lines.join('\n'), textStyle(raw)));
}

/**
 * Re-render the scene's wiki page and link it, then write one log line. Silent (null) without a wiki. `ifPublished`:
 * only re-render a page that exists (after `scene set` or a region edit, which write no log line).
 */
export function publishScene(root: string, id: string, { log = null, now = new Date(), ifPublished = false }: { log?: string | null; now?: Date; ifPublished?: boolean } = {}): { page: string; log: string | null } | null {
  let wikiRoot: string;
  try {
    wikiRoot = wikiRootFor(root, readProject(root));
  } catch {
    return null;
  }
  if (!existsSync(wikiRoot)) return null;
  const data = loadScenes(root);
  const scene = requireScene(data, id);
  const file = path.join(wikiRoot, scenePage(id));
  if (ifPublished && !existsSync(file)) return null;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, renderScenePage(root, id, scene, { now, wikiRoot }));
  linkScenes(wikiRoot, Object.keys(data.scenes).filter((k) => data.scenes[k].rounds.length || k === id).sort());
  const entry = log ? appendLog(wikiRoot, log, { kind: 'Update', date: now }).entry : null;
  return { page: toPosix(path.relative(root, file)), log: entry };
}

// --------------------------------------------------------------------------------------------------- reports

/**
 * The change from one round to the next as the page and the log print it: the gain over the lenses both scored, then
 * why it is not like for like (a renderer change, an unknown renderer, a scoped round). `from`: "+0.20 from r7, renderer
 * changed" (the log line); else "+0.20 (renderer changed)" (the page's change column).
 */
export function changeText(prev: SceneRound, r: SceneRound, { from = false }: { from?: boolean } = {}) {
  const g = gainOf(prev, r);
  const kind = rendererStep(prev, r);
  const why = [kind === 'changed' ? 'renderer changed' : kind === 'unknown' ? 'renderer unknown' : '', !isFull(prev) || !isFull(r) ? 'scoped' : ''].filter(Boolean);
  if (from) {
    if (g.gain === null) return `no lens in common with r${prev.n}`;
    return `${signed(g.gain)} from r${prev.n}${g.same ? '' : ` over the ${g.common} lens${g.common === 1 ? '' : 'es'} both scored`}${why.length ? `, ${why.join(', ')}` : ''}`;
  }
  return `${gainText(g)}${why.length ? ` (${why.join(', ')})` : ''}`;
}

/** The text of one recorded round: mean and change (over the lenses both scored, flagging a renderer change), gaps, lowest lens, regions. */
export function roundLines(r: RecordedRound, previous: SceneRound | null, { notes = [] }: { notes?: readonly string[] } = {}) {
  const kind = previous ? rendererStep(previous, r) : 'same';
  const like = kind === 'same' && (!previous || (isFull(previous) && isFull(r)));
  const g = previous && typeof r.mean === 'number' ? gainOf(previous, r) : null;
  const over = g && !g.same ? ` over the ${g.common} lens${g.common === 1 ? '' : 'es'} both scored` : '';
  // g is set only with a previous round (above), and a 'changed' kind only with a previous round, both renderers known
  // (rendererStep, scene-record.mts:161)
  const change = !g ? '' : g.gain === null ? ` (no lens in common with r${previous!.n})` : ` (${signed(g.gain)} from r${previous!.n}${over}${like ? '' : ', not like for like'})`;
  const where = kind === 'changed' ? `renderer changed: ${previous!.renderer!.label} to ${r.renderer!.label}` : (r.renderer?.label ?? 'renderer unknown');
  const scores = Object.entries(r.lenses ?? {});
  const low = scores.length ? scores.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
  // a round's lens keys are lens ids: recordRound writes them from normalizeReview's (validateScenes checks 01-15)
  const lines = [`r${r.n}: mean ${typeof r.mean === 'number' ? r.mean.toFixed(2) : 'none'}${change}, ${where}; ${r.gaps} gaps, ${r.high} at priority ${HIGH_PRIORITY}+${low ? `; lowest ${low[0]} ${lensById(low[0] as LensId).title} ${fmt(low[1])}` : ''}`];
  if (r.top?.length) lines.push(`  top: [p${r.top[0].priority} ${r.top[0].lens}] ${clip(r.top[0].part, 120)}`);
  if (r.regions && Object.keys(r.regions).length) lines.push(`  regions: ${Object.entries(r.regions).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  for (const n of notes) lines.push(`  note: ${n}`);
  return lines;
}

/** The aim line: the Game Targets aim (the default with none set) against the latest round's lenses. */
export function aimLine(root: string, r: Partial<SceneRound> | null | undefined) {
  return lensStanding(aimOf(root), Object.values(r?.lenses ?? {})).text;
}

/** Folders of .pixelriver/ that never hold hand-run lens review rounds. */
const NOT_ROUNDS = new Set(['scene', 'node_modules', 'cache', 'preview-build', 'prod-build', 'retired', 'playtest', 'zoom']);

/** The review file a round was recorded from (older stores: its "imported from <file>"), or null. */
export const recordedFrom = (r: SceneRound) => (typeof r.from === 'string' ? r.from : /^imported from (\S+\/r\d+\/review\.json)$/.exec(String(r.by ?? ''))?.[1] ?? null);

/**
 * Hand-run lens review rounds no scene recorded: each folder directly under .pixelriver/ holding r<n>/review.json lens
 * reviews (any shape normalizeReview reads) whose files no round was recorded from, with the scene that recorded
 * the folder's other rounds (null when none did).
 */
export function unrecordedRounds(root: string, data: ScenesData | null): Array<{ folder: string; rounds: number[]; scene: string | null; pngs: string[] }> {
  const base = path.join(root, '.pixelriver');
  let dirs: string[] = [];
  try {
    dirs = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !NOT_ROUNDS.has(e.name)).map((e) => e.name).sort();
  } catch {
    return [];
  }
  const recorded = new Set<string>();
  const owner = new Map<string, string>();
  for (const [sid, s] of Object.entries(data?.scenes ?? {})) {
    for (const r of s.rounds ?? []) {
      const from = recordedFrom(r);
      if (!from) continue;
      recorded.add(from.toLowerCase());
      owner.set(path.posix.dirname(path.posix.dirname(from)).toLowerCase(), sid);
    }
  }
  const out = [];
  for (const name of dirs.slice(0, 400)) {
    const folder = `.pixelriver/${name}`;
    let rounds = [];
    try {
      rounds = readdirSync(path.join(base, name), { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^r\d{1,3}$/.test(e.name))
        .map((e) => ({ n: Number(e.name.slice(1)), rel: `${folder}/${e.name}/review.json` }))
        .filter((x) => existsSync(path.join(root, x.rel)))
        .sort((a, b) => a.n - b.n);
    } catch {
      continue;
    }
    // recorded from this file, or the scene that recorded this folder has the round (re-recorded from another file)
    const sid = owner.get(folder.toLowerCase());
    // owner names a scene only from data's own scenes, so data is there when sid is
    const has = new Set(sid ? (data!.scenes[sid].rounds ?? []).map((r) => r.n) : []);
    const open = rounds.filter((x) => !recorded.has(x.rel.toLowerCase()) && !has.has(x.n));
    if (!open.length) continue;
    // lens reviews, not another kind of r<n>/ folder: the newest open round (or the oldest) reads as one
    const isLensReview = [open.at(-1)!, open[0]].some((x) => {
      try {
        normalizeReview(JSON.parse(readFileSync(path.join(root, x.rel), 'utf8').replace(/^\uFEFF/, '')));
        return true;
      } catch {
        return false;
      }
    });
    if (!isLensReview) continue;
    let pngs: string[] = [];
    try {
      pngs = readdirSync(path.join(root, path.posix.dirname(open.at(-1)!.rel))).filter((x) => /\.png$/i.test(x)).sort();
    } catch {
      // no PNGs
    }
    out.push({ folder, rounds: open.map((x) => x.n), scene: owner.get(folder.toLowerCase()) ?? null, pngs });
  }
  return out;
}

/** The command that records a folder of hand-run rounds: the scene that owns it, else a lead its name points at. */
function importCommand(root: string, data: Parameters<typeof unrecordedRounds>[1], u: ReturnType<typeof unrecordedRounds>[number]) {
  let id = u.scene;
  if (!id) {
    const leads = [...lockedLeads(root).keys()];
    const suffix = u.folder.replace(/^\.pixelriver\//, '').replace(/^reviews?-?/, '');
    const initials = (s: string) => s.split('-').map((w) => w[0]).join('');
    const scenes = Object.keys(data?.scenes ?? {});
    id = scenes.find((s) => s === suffix || initials(s) === suffix)
      ?? leads.find((l) => l === suffix)
      ?? (leads.filter((l) => initials(l) === suffix).length === 1 ? leads.find((l) => initials(l) === suffix) : null)
      ?? (scenes.length === 1 ? scenes[0] : null);
  }
  const shotKnown = Boolean(id && data?.scenes?.[id]?.capture?.shot);
  const shot = shotKnown || !u.pngs.length ? '' : ` --shot ${doubledShot(u.pngs) ?? '<name>'}`;
  return `pixelriver scene record ${id ?? '<scene>'} --import ${u.folder}${shot}`;
}

/**
 * Where scene reviews stand, for `pixelriver status` (the Look: line): the scenes with rounds, and the hand-run review
 * rounds under .pixelriver/ that are not records yet (with the command that records them). Null when there are neither,
 * `{ invalid: true }` when the store does not read. `git: false` (the status line, computeProgress) reads a recorded stop
 * without the commits log.md names (one git process each).
 */
export function lookSummary(root: string, { git = true }: { git?: boolean } = {}) {
  const read = readScenes(root);
  if (!read.ok) return { invalid: true as const };
  const scenes = [];
  for (const [id, s] of Object.entries(read.data?.scenes ?? {})) {
    // the filter keeps the rounds whose mean is a number
    const rounds = ([...s.rounds].filter((r) => typeof r.mean === 'number') as Array<SceneRound & { mean: number }>).sort((a, b) => a.n - b.n);
    const last = rounds.at(-1);
    if (!last) continue;
    const prev = rounds.at(-2) ?? null;
    const worst = last.regions && Object.keys(last.regions).length ? Object.entries(last.regions).reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
    const kind = prev ? rendererStep(prev, last) : 'same';
    const scoped = prev ? !isFull(prev) || !isFull(last) : false;
    const reason = kind === 'changed' ? 'renderer changed' : kind === 'unknown' ? 'renderer unknown' : scoped ? 'scoped' : null;
    const stop = stopVerdict(s, id);
    // a stop the user's answer recorded (a decision page, the log, scene close) is said, not asked again
    let stopped = null;
    try {
      stopped = stop.met ? stopDecision(root, id, s, { git }) : null;
    } catch {
      stopped = null;
    }
    scenes.push({ id, round: last.n, mean: round2(last.mean), gain: prev ? gainOf(prev, last).gain : null, comparable: !reason, reason, high: last.high, worst: worst ? { name: worst[0], closeness: worst[1] } : null, stopMet: stop.met, stopUnset: stop.wouldMeet, stopped });
  }
  const unrecorded = unrecordedRounds(root, read.data).map((u) => ({ folder: u.folder, rounds: u.rounds, command: importCommand(root, read.data, u) }));
  if (!scenes.length && !unrecorded.length) return null;
  return { scenes, aim: { min: (aimOf(root) ?? DEFAULT_AIM).min }, unrecorded };
}

/** "7 hand-run review rounds in .pixelriver/review-old are not records: pixelriver scene record harbor-dusk --import …". */
export const unrecordedText = (u: { rounds: number[]; folder: string; command: string }) => `${u.rounds.length} hand-run review round${u.rounds.length === 1 ? '' : 's'} in ${u.folder} (r${u.rounds.join(', r')}) ${u.rounds.length === 1 ? 'is not a record' : 'are not records'}: ${u.command}`;

/** What lookSummary says when the store reads. */
type Look = Exclude<NonNullable<ReturnType<typeof lookSummary>>, { invalid: true }>;
/** "Look: harbor-dusk r8 7.17 (+0.20), 11 gaps at priority 7+, worst region pier 64; aim 9.0 (pixelriver scene status)". */
export function lookText(s: { invalid: true } | (Omit<Look, 'unrecorded' | 'aim'> & { aim: Look['aim'] | null } & Partial<Pick<Look, 'unrecorded'>>)) {
  if (s.invalid) return `Look: ${SCENES_FILE} does not read (pixelriver scene status says why)`;
  const hand = (s.unrecorded ?? []).slice(0, 2).map(unrecordedText);
  const parts = s.scenes.slice(0, 3).map((x) => {
    const gain = x.gain === null ? '' : ` (${signed(x.gain)}${x.comparable ? '' : `, ${x.reason ?? 'renderer changed'}`})`;
    return `${x.id} r${x.round} ${x.mean.toFixed(2)}${gain}, ${x.high} gaps at priority ${HIGH_PRIORITY}+${x.worst ? `, worst region ${x.worst.name} ${x.worst.closeness}` : ''}${x.stopped ? `, ${stoppedText(x.stopped)}` : x.stopMet ? ', stop rule met: ask the user' : x.stopUnset ? `, no stop rule set and the default would be met: record the user's rule or ask them whether to move on (pixelriver scene status ${x.id})` : ''}`;
  });
  if (!parts.length) return `Look: ${hand.join('; ')}`;
  const more = s.scenes.length > 3 ? `; ${s.scenes.length - 3} more` : '';
  return `Look: ${parts.join('; ')}${more}${s.aim ? `; aim ${s.aim.min.toFixed(1)}` : ''} (pixelriver scene status)${hand.length ? `; ${hand.join('; ')}` : ''}`;
}

/**
 * The gaps of a recorded round (`pixelriver scene gaps`), filtered by lens or group and minimum priority, highest first:
 * from the round's review copy, else the top gaps the store keeps.
 */
export function sceneGaps(root: string, id: string, { round = null, lenses = null, group = null, min = 0 }: { round?: number | null; lenses?: string[] | null; group?: string | null; min?: number } = {}): { round: Record<string, any>; gaps: any[]; source: 'review' | 'store' } {
  const data = loadScenes(root);
  const scene = requireScene(data, id);
  const rounds = [...scene.rounds].sort((a, b) => a.n - b.n);
  if (!rounds.length) throw fail(`${id} has no recorded round`, 'scene-no-round', `make its first round: pixelriver scene packet ${id}, its workflow.js, then pixelriver scene record ${id} <packet folder>`);
  const r = round === null ? rounds.at(-1) : rounds.find((x) => x.n === round);
  if (!r) throw fail(`${id} has no round ${round} (rounds: ${rounds.map((x) => `r${x.n}`).join(', ')})`, 'scene-round');
  let gaps;
  let source: 'review' | 'store' = 'review';
  try {
    // scenes.json is PixelRiver's own file: a round's review and top are as recordRound writes them (RecordedRound;
    // validateScenes checks neither)
    gaps = normalizeReview(JSON.parse(readFileSync(path.join(root, r.review as RecordedRound['review']), 'utf8'))).lenses.flatMap((l) => l.gaps);
  } catch {
    gaps = (r.top as RecordedRound['top'] | undefined) ?? [];
    source = 'store';
  }
  const want = new Set(lenses ?? (group ? LENSES.filter((l) => l.group === group).map((l) => l.id) : LENSES.map((l) => l.id)));
  gaps = gaps.filter((g) => want.has(g.lens) && (g.priority ?? 0) >= min).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.lens.localeCompare(b.lens));
  return { round: r, gaps, source };
}

/** The gaps as a helper brief (markdown). */
export function gapsMarkdown(root: string, id: string, { round, gaps, source }: ReturnType<typeof sceneGaps>, { filter = '' }: { filter?: string } = {}) {
  const data = loadScenes(root);
  const scene = requireScene(data, id);
  const target = sceneTarget(root, scene);
  const out = [`# ${id} r${round.n}: ${countOf(gaps.length, 'gap')}${filter ? ` (${filter})` : ''}, highest priority first`, '', `Lead: ${target?.rel ?? scene.fromState}; capture: ${round.capture ?? 'none recorded'}. Crop both at the same part before and after a change (pixelriver scene regions ${id} measures the named regions).`];
  if (source === 'store') out.push('', `Only the top gaps the store keeps (${round.review} is not on this machine).`);
  for (const g of gaps) {
    out.push('', `## [p${g.priority ?? '?'}] ${g.lens} ${lensById(g.lens)?.title ?? ''}: ${g.part || '(no part named)'}`);
    for (const [k, label] of [['target', 'Target'], ['game', 'Game'], ['technique', 'Technique'], ['method', 'Method']]) if (g[k]) out.push(`- ${label}: ${g[k]}`);
  }
  return `${out.join('\n')}\n`;
}

// --------------------------------------------------------------------------------------------------- packets

/**
 * The hero and Game Target entries of a review in any shape: top level, in each group, or in a group's result.
 */
export function reviewParts(json: unknown): { heroes: any[]; targets: any[] } {
  const heroes: ReturnType<typeof reviewParts>['heroes'] = [];
  const targets: ReturnType<typeof reviewParts>['targets'] = [];
  const take = (o: unknown) => {
    if (!isRecord(o)) return;
    if (Array.isArray(o.heroes)) heroes.push(...o.heroes);
    if (Array.isArray(o.targets)) targets.push(...o.targets);
    if (isRecord(o.result)) take(o.result);
  };
  if (Array.isArray(json)) json.forEach(take);
  else if (isRecord(json)) {
    take(json);
    (Array.isArray(json.groups) ? json.groups : []).forEach(take);
  }
  return { heroes, targets };
}

const EVIDENCE_OK = new RegExp(`^(${SCORE_EVIDENCE.join('|')}):\\S+`);

/**
 * The Game Target scores of a scene review, checked as `pixelriver targets score` checks them: kept are those of an accepted
 * target, 0-10, with typed evidence (no quick picture) and (below 10) a gap; the rest are skipped with why. `capProblems`: hero targets
 * scored above the cap their techniques set (this round's hero judgement, else the latest round's): a refusal.
 * `unjudged`: hero targets whose techniques nobody judged (the reviewer gave no statuses and no round has): recorded
 * as scored, marked `techniquesUnjudged` as `pixelriver targets score` marks them, so the target stays open until a
 * scene round or a target check judges them.
 */
export function checkTargetScores(root: string, id: string, targets: unknown, roundHeroes: Record<string, { techniques?: unknown }> | null = null): { valid: Array<{ id: string; score: number; evidence: string[]; gap: string; techniques?: unknown; techniquesUnjudged?: true }>; skipped: string[]; capProblems: string[]; unjudged: string[] } {
  const read = readTargets(root);
  // looked up by a reviewer's id, whatever it is: an id that is no target's finds none
  const byId: ReadonlyMap<unknown, Target> = new Map((read.ok && read.data ? read.data.targets : []).map((t) => [t.id, t]));
  const valid: Array<{ id: string; score: number; evidence: string[]; gap: string; techniques?: unknown }> = [];
  const skipped: string[] = [];
  for (const raw of Array.isArray(targets) ? targets : []) {
    if (!isRecord(raw)) continue;
    const who = typeof raw.id === 'string' ? raw.id : 'a target score';
    const t = byId.get(raw.id);
    const score = typeof raw.score === 'string' && raw.score.trim() !== '' ? Number(raw.score) : raw.score;
    const evidence = (Array.isArray(raw.evidence) ? raw.evidence : typeof raw.evidence === 'string' ? [raw.evidence] : []).filter((e) => typeof e === 'string').map((e) => e.trim());
    const quick = quickPictureIn(evidence.join(' '));
    let why = null;
    if (!t) why = 'no such target';
    else if (t.state !== 'accepted') why = `it is ${t.state}, not accepted`;
    else if (!(typeof score === 'number' && score >= 0 && score <= 10)) why = 'the score is not 0-10';
    else if (!evidence.length || !evidence.every((e) => EVIDENCE_OK.test(e))) why = `evidence needs typed entries (${SCORE_EVIDENCE.map((k) => `${k}:`).join(' ')})`;
    else if (quick) why = `${quick} is ${QUICK_PICTURE_FIX}`;
    else if (score < 10 && !(typeof raw.gap === 'string' && raw.gap.trim())) why = 'a score below 10 needs its gap';
    if (why) {
      skipped.push(`${who}: ${why}`);
      continue;
    }
    // scored twice: the later one is kept
    const i = valid.findIndex((v) => v.id === raw.id);
    if (i >= 0) valid.splice(i, 1);
    // no why: byId found raw.id (a target's own id, a string) and the score is a number from 0 to 10
    valid.push({ id: raw.id as string, score: Math.round((score as number) * 10) / 10, evidence, gap: (score as number) < 10 ? clip(raw.gap, 300) : '', ...(raw.techniques !== undefined ? { techniques: raw.techniques } : {}) });
  }
  const judged = valid.length ? heroJudgements(root, valid, { roundHeroes, sceneId: id }) : { over: [], unjudged: [] };
  const capProblems = judged.over.map((x) => x.text);
  const unjudged = judged.unjudged.map((u) => u.id);
  const open = new Set(unjudged);
  return { valid: valid.map((v) => (open.has(v.id) ? { ...v, techniquesUnjudged: true as const } : v)), skipped, capProblems, unjudged };
}

/**
 * Record the Game Targets a scene round scored as the round's scene pass (`pixelriver targets score`'s format, by
 * "scene-review <scene> r<n>", scope scene: never a trend point). A re-recorded round replaces its pass's scores (none
 * now: they are removed) instead of adding a pass. The pass keeps the scene's own weighted score over its targets.
 * Null when the round scored no target and had no pass.
 */
export function recordTargetPass(root: string, id: string, n: number, valid: ReturnType<typeof checkTargetScores>['valid'], { commit = null, now = new Date() }: { commit?: string | null; now?: Date } = {}): { pass: Record<string, any>; replaced: boolean } | null {
  const read = readScenes(root);
  const scene = (read.ok ? read.data?.scenes?.[id] : undefined) ?? null;
  const subjectIds = scene ? sceneTargetIds(root, id, scene, sceneTarget(root, scene)?.rel ?? null) : [];
  return recordScenePass(root, valid.map(({ techniques, ...s }) => s), { by: `scene-review ${id} r${n}`, commit, subjectIds, sceneId: id, now });
}

/**
 * Refuse, before a round is written, when game-targets.json does not read: the round's Game Targets scene pass is
 * recorded after the round, and would fail there with the round already saved.
 */
export function requireReadableTargets(root: string) {
  const r = readTargets(root);
  if (!r.ok) throw fail(`pixelriver/targets/game-targets.json is invalid (${clip(r.problems.slice(0, 2).join('; '), 240)}): the round's Game Targets pass could not be recorded, so nothing is`, 'targets-invalid', 'fix the file by hand (or restore it from git), then record again');
}

const lensOf = (l: unknown) => lensId(field(l, 'lens') ?? field(l, 'id') ?? field(l, 'name') ?? field(l, 'title'));
const hasScore = (v: unknown) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10;
};

/**
 * The lens entries of one reviewer's file that can be recorded: a known lens, once, with a 0-10 score. Each one left
 * out is said in a note (a lens the reviewer could not score, `"score": null`, is simply not scored: the Fill reviewer
 * scores it, as the workflow saw it).
 */
function usableLenses(raw: readonly unknown[], name: string, notes: string[]) {
  const kept: unknown[] = [];
  for (const l of raw) {
    const lid = lensOf(l);
    const who = clip(field(l, 'lens') ?? field(l, 'id') ?? field(l, 'name') ?? field(l, 'title') ?? '?', 40);
    if (!lid) notes.push(`${name}: lens "${who}" is not a lens of scene-review.md: left out`);
    else if (kept.some((x) => lensOf(x) === lid)) notes.push(`${name}: lens ${lid} is scored twice: the first is kept`);
    else if (!hasScore(field(l, 'score'))) notes.push(`${name}: lens ${lid} has no 0-10 score (got ${clip(JSON.stringify(field(l, 'score') ?? null), 20)}): not scored there`);
    else kept.push(l);
  }
  return kept;
}

/**
 * Merge a packet's lens files (lens-<group>.json in the packet's group order, then lens-fill.json) into one review in
 * the shape `pixelriver scene record` reads: { scene, round, commit, renderer, groups: [{ group, lenses }], targets, heroes }.
 * A lens scored in two files keeps the later file's (the Fill reviewer scored what the first left open), said in a
 * note. A target or hero scored in two files keeps the first file's (the specialist's: the Fill reviewer scores only
 * what a reviewer that stopped left), unless the first gave it no score; a later one that differs is said in a note.
 * A lens entry without a 0-10 score is left out of its file with a note, never a refusal.
 */
export function mergePacket(root: string, id: string, dir: string): { packet: Record<string, any>; review: Record<string, any>; files: string[]; notes: string[] } {
  let packet;
  try {
    packet = JSON.parse(readFileSync(path.join(dir, 'packet.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw fail(`${toPosix(dir)} is not a scene packet (no packet.json)`, 'scene-packet', `make one: pixelriver scene packet ${id}`);
  }
  if (packet.scene !== id) throw fail(`${toPosix(path.relative(root, dir))} is ${packet.scene}'s packet, not ${id}'s`, 'scene-packet');
  // packet.json is PixelRiver's own (scenePacket writes its Packet): the check proves a list, not its entries' shape
  const names = [...(Array.isArray(packet.groups) ? (packet.groups as Packet['groups']).map((g) => g.out ?? `lens-${g.group}.json`) : []), 'lens-fill.json'];
  const groups: Array<{ group: string; lenses: unknown[] }> = [];
  const targets = new Map();
  const heroes = new Map();
  const notes = [];
  const files = [];
  const owner = new Map();
  for (const name of names) {
    const file = path.join(dir, name);
    if (!existsSync(file)) {
      if (name !== 'lens-fill.json') notes.push(`${name} is missing: its reviewer wrote nothing (the record lists its lenses as not scored)`);
      continue;
    }
    let json;
    try {
      json = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      throw fail(`${name} is not valid JSON (${clip(errorMessage(err), 120)})`, 'scene-review', `fix ${toPosix(path.relative(root, file))} (its reviewer's notes file holds what it measured), then record again`);
    }
    if (!Array.isArray(json) && !isRecord(json)) throw fail(`${name} is not a lens file (expected { group, lenses, targets, heroes })`, 'scene-review-shape', `fix ${toPosix(path.relative(root, file))}, then record again`);
    files.push(name);
    const group = isRecord(json) && typeof json.group === 'string' ? json.group : name.replace(/^lens-|\.json$/g, '');
    const raw = Array.isArray(json) ? json.flatMap((g) => g?.lenses ?? g?.result?.lenses ?? []) : Array.isArray(json.lenses) ? json.lenses : (Array.isArray(json.groups) ? json.groups : []).flatMap((g) => g?.lenses ?? g?.result?.lenses ?? []);
    const usable = usableLenses(Array.isArray(raw) ? raw : [], name, notes);
    const kept = [];
    for (const l of usable) {
      const lid = lensOf(l);
      if (owner.has(lid)) {
        const prev = groups.find((g) => g.group === owner.get(lid));
        if (prev) prev.lenses = prev.lenses.filter((x) => lensOf(x) !== lid);
        notes.push(`lens ${lid} is scored in ${owner.get(lid)} and ${group}: ${group}'s is kept`);
      }
      owner.set(lid, group);
      kept.push(l);
    }
    groups.push({ group, lenses: kept });
    const parts = reviewParts(json);
    // targets and heroes: the first file's stand (the specialist judged them; the Fill reviewer fills what one left)
    const keep = (map: Map<string, { entry: Record<string, unknown>; group: string }>, key: string, entry: Record<string, unknown>, scored: (x: Record<string, unknown>) => boolean, what: string) => {
      const prev = map.get(key);
      if (!prev) return map.set(key, { entry, group });
      if (!scored(prev.entry) && scored(entry)) {
        notes.push(`${what} ${key}: ${prev.group} gave it no score: ${group}'s is kept`);
        return map.set(key, { entry, group });
      }
      if (JSON.stringify(prev.entry.score ?? null) !== JSON.stringify(entry.score ?? null)) notes.push(`${what} ${key} is scored in ${prev.group} and ${group}: ${prev.group}'s is kept (${group}'s ${clip(JSON.stringify(entry.score ?? null), 12)} is left out)`);
      return map;
    };
    for (const t of parts.targets) if (isRecord(t) && typeof t.id === 'string') keep(targets, t.id, t, (x) => hasScore(x.score), 'target');
    for (const h of parts.heroes) if (isRecord(h) && typeof h.region === 'string') keep(heroes, h.region, h, (x) => hasScore(x.score) || isRecord(x.techniques) || Array.isArray(x.techniques), 'hero');
  }
  const live = groups.filter((g) => g.lenses.length);
  if (!live.length) throw fail(files.length ? `no lens file in ${toPosix(path.relative(root, dir))} scores a lens 0-10 (${files.join(', ')}: ${notes.filter((x) => /no 0-10 score|not a lens/.test(x)).slice(0, 3).join('; ') || 'no lenses'})` : `no reviewer wrote a lens file in ${toPosix(path.relative(root, dir))} (${names.join(', ')})`, 'scene-review', 'run the packet\'s workflow.js (or hand each brief-<group>.md to a fresh reviewer) first');
  const review = { scene: id, round: packet.round, commit: packet.commit ?? null, renderer: packet.renderer ?? null, packet: toPosix(path.relative(root, dir)), groups: live, targets: [...targets.values()].map((x) => x.entry), heroes: [...heroes.values()].map((x) => x.entry) };
  return { packet, review, files, notes };
}

/**
 * Record a scene packet (`pixelriver scene record <scene> <packet folder>`): merge its lens files into review.json, check the
 * hero rule on hero scores and hero targets (refused whole, before anything is written), record the round with the
 * packet's framing capture, renderer and commit, then the round's scene pass of Game Targets (a re-record replaces it).
 */
export function recordPacket(root: string, id: string, dir: string, { by = null, replace = false, now = new Date() }: { by?: string | null; replace?: boolean; now?: Date } = {}): { record: ReturnType<typeof recordRound>; pass: ReturnType<typeof recordTargetPass>; scored: number; skipped: string[]; unjudged: string[]; merge: string[]; packet: Record<string, any> } {
  requireReadableTargets(root);
  const m = mergePacket(root, id, dir);
  const scene = loadScenes(root).scenes[id] ?? { regions: [], rounds: [] };
  const hc = checkReviewHeroes(scene, m.review.heroes);
  if (hc.problems.length) throw fail(`the review breaks the hero rule: ${hc.problems.slice(0, 3).join('; ')}`, 'scene-hero-cap', 'a hero element scores at most 4 while a listed technique is absent and at most 7 while one is partial: lower the score in the reviewer\'s lens file, or show the technique in its close-up first');
  const ts = checkTargetScores(root, id, m.review.targets, hc.heroes);
  if (ts.capProblems.length) throw fail(`a hero target is scored above its cap: ${ts.capProblems.slice(0, 3).join('; ')}`, 'targets-hero-cap', 'lower it in the reviewer\'s lens file (targets), then record again');
  const existing = scene.rounds?.find((r) => r.n === m.packet.round);
  // scenes.json is PixelRiver's own file: a round's mean is as recordRound writes it (RecordedRound, a number or null;
  // validateScenes does not check it)
  if (existing && !replace) throw fail(`${id} r${m.packet.round} is already recorded (mean ${(existing.mean as RecordedRound['mean'])?.toFixed(2) ?? 'none'})`, 'scene-round-exists', 'pass --replace to record the packet again');
  const reviewFile = path.join(dir, 'review.json');
  writeJsonAtomic(reviewFile, m.review);
  const capture = m.packet.capture?.file ? path.join(dir, m.packet.capture.file) : null;
  const record = recordRound(root, id, { review: reviewFile, round: m.packet.round, capture: capture && existsSync(capture) ? capture : null, by: by ?? 'scene-review workflow', commit: m.packet.commit ?? null, codeDirty: m.packet.codeDirty ?? null, replace, now, packet: true });
  const pass = recordTargetPass(root, id, m.packet.round, ts.valid, { commit: m.packet.commit ?? null, now });
  return { record, pass, scored: ts.valid.length, skipped: ts.skipped, unjudged: ts.unjudged, merge: [...m.notes, `merged ${m.files.join(', ')} into ${toPosix(path.relative(root, reviewFile))}`], packet: m.packet };
}
