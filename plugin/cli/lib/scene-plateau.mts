// The plateau diagnostic: when a scene's look stops paying (its last three
// recorded rounds each gained under PLATEAU_GAIN, or its stop rule fired), say why before the next scene repeats it.
// Over the plateau's rounds (the last PLATEAU_ROUNDS recorded on the newest round's renderer: a renderer change starts a
// new run) it reads, per named region (closeness 0-100) and per lens (score 0-10), the steps between rounds: which
// stopped moving, which still move and which swing back and forth; and the gaps that recur (the same lens and similar
// words in two or more of those rounds). Each pattern has a likely reading and a next move:
// - the mean falling by 2 x PLATEAU_GAIN or more, or most series moving down: a regression (go back to the best round
//   before another wave; never "flat", never another review first);
// - the game's code (everything outside pixelriver/ and .pixelriver/) unchanged between the rounds: they scored the same build;
// - a region far from its lead (closeness under FAR_CLOSENESS), or a lens two or more points under the aim, that stays
//   flat while the game's code changed between the rounds: a method ceiling (the technique is missing: check the hero
//   techniques the gaps name, or bake off another method for that part);
// - scores that move while the same gaps recur: the review loop (fresh lenses, or close-ups of the parts named);
// - scores that swing up and down: noise (more rounds will not settle them; judge on the crops).
// `pixelriver scene status` and the round record line print it; a plateau also writes one learning line (learnings.md, one
// per plateau: titled by the round its run of small gains started from, so later rounds of the same plateau find it),
// and `pixelriver scene open` prints the last scene's reading so the next pass starts from it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { readProject } from './project.mts';
import { HIGH_PRIORITY, LENSES, gainOf, isFull, normalizeReview, stopVerdict } from './scene-record.mts';
import type { RecordedRound } from './scene-record.mts';
import { passFloor } from './scene-store.mts';
import { appendLearning } from './wiki-learn.mts';
import { gitCall, wikiRootFor } from './wiki.mts';

/** A round "gained under" this (the stop rule owners give most): a plateau after three such rounds. */
export const PLATEAU_GAIN = 0.2;
/** The rounds the diagnostic reads: three steps. */
export const PLATEAU_ROUNDS = 4;
/** Lens scores move in half points: a range of at most this is flat; a net change of at least twice it is movement. */
export const LENS_STEP = 0.5;
/** Region closeness (0-100): a range of at most this is flat; a net change of at least REGION_MOVE is movement. */
export const REGION_FLAT = 2;
export const REGION_MOVE = 3;
/** A region below this closeness is far from its lead. */
export const FAR_CLOSENESS = 80;
/** A lens this far under the aim (or under 8 with no aim) is far from it. */
export const FAR_LENS = 2;
const STOP_TOKENS = new Set(['the', 'and', 'with', 'for', 'from', 'into', 'over', 'part', 'parts', 'capture', 'crop', 'target', 'game', 'frame', 'region', 'behind', 'left', 'right', 'third', 'side', 'its', 'his', 'her', 'their', 'this', 'that', 'not']);

/** A scene as the scene store keeps it. */
type Scene = Parameters<typeof passFloor>[0];

const lensTitle = (id: string) => LENSES.find((l) => l.id === id)?.title ?? id;
const signed = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

/**
 * The scored full rounds of the scene's current pass, oldest first: a reopened pass (or one opened on a scene with
 * rounds already) starts over, so only its own rounds and the one before them (the first step's base) are read.
 */
function passRounds(scene: Scene) {
  // scenes.json is PixelRiver's own file: its rounds are as recordRound writes them (RecordedRound; validateScenes proves
  // only their n and lenses), and the filter keeps the ones whose mean is a number
  const all = ((scene?.rounds ?? []) as RecordedRound[]).filter((r) => typeof r?.mean === 'number' && isFull(r)).sort((a, b) => a.n - b.n) as Array<RecordedRound & { mean: number }>;
  const floor = passFloor(scene);
  if (!floor) return all;
  const base = all.filter((r) => r.n <= floor).at(-1);
  return all.filter((r) => r.n > floor || r === base);
}

/** The rounds the diagnostic reads: scored full rounds of the current pass, the newest PLATEAU_ROUNDS on the newest round's renderer. */
export function plateauRounds(scene: Scene) {
  const rounds = passRounds(scene);
  const last = rounds.at(-1);
  if (!last) return [];
  const key = last.renderer?.key ?? null;
  const out = [];
  for (let i = rounds.length - 1; i >= 0 && out.length < PLATEAU_ROUNDS; i--) {
    if ((rounds[i].renderer?.key ?? null) !== key) break;
    out.unshift(rounds[i]);
  }
  return out;
}

/** How a series moves: flat, up, down or swings (with its steps, net change, range). */
export function seriesTrend(values: readonly unknown[], { flat, move }: { flat: number; move: number }) {
  const v = values.filter((x) => typeof x === 'number');
  if (v.length < 2) return null;
  const steps = v.slice(1).map((x, i) => x - v[i]);
  const net = v.at(-1)! - v[0];
  const range = Math.max(...v) - Math.min(...v);
  const ups = steps.filter((s) => s > 1e-9).length;
  const downs = steps.filter((s) => s < -1e-9).length;
  let trend;
  if (range <= flat + 1e-9) trend = 'flat';
  else if (ups && downs && Math.abs(net) < range / 2 + 1e-9 && range >= move - 1e-9) trend = 'swings';
  else if (Math.abs(net) >= move - 1e-9) trend = net > 0 ? 'up' : 'down';
  else trend = ups && downs ? 'swings' : 'flat';
  return { values: v, steps, net, range, trend };
}

/**
 * Content words of a gap's part: letters of any script, words split at spaces and hyphens (lower case, numbers and
 * filler dropped, English plurals cut back). Text in a script that writes no spaces between words stays one word per phrase.
 */
const tokens = (s: unknown) => new Set(String(s ?? '').toLowerCase().replace(/[^\p{L}\s-]/gu, ' ').split(/[\s-]+/).filter((w) => w.length >= 3 && !STOP_TOKENS.has(w)).map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)));
/** Two gap texts say the same: at least two content words shared, at least 40% of the shorter one's. */
export function similarGap(a: unknown, b: unknown) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return false;
  const shared = [...A].filter((w) => B.has(w)).length;
  return shared >= 2 && shared / Math.min(A.size, B.size) >= 0.4;
}

/** A round's high-priority gaps: from its review copy (every gap), else the top gaps the store keeps. */
function roundGaps(root: string | null, r: RecordedRound) {
  try {
    if (root && r.review) return normalizeReview(JSON.parse(readFileSync(path.join(root, r.review), 'utf8').replace(/^\uFEFF/, ''))).lenses.flatMap((l) => l.gaps).filter((g) => (g.priority ?? 0) >= HIGH_PRIORITY);
  } catch {
    // no copy here: the store's top gaps
  }
  return (r.top ?? []).map((g) => ({ lens: g.lens, part: g.part, priority: g.priority }));
}

/** The gaps that recur: the same lens and similar words in two or more of the rounds, most rounds first. */
export function recurringGaps(root: string | null, rounds: ReadonlyArray<RecordedRound>) {
  const groups: Array<{ lens: string; rounds: number[]; parts: unknown[]; first: unknown }> = [];
  for (const r of rounds) {
    for (const g of roundGaps(root, r)) {
      const hit = groups.find((x) => x.lens === g.lens && x.parts.some((p) => similarGap(p, g.part)));
      if (hit) {
        if (!hit.rounds.includes(r.n)) hit.rounds.push(r.n);
        hit.parts.push(g.part);
      } else groups.push({ lens: g.lens, rounds: [r.n], parts: [g.part], first: g.part });
    }
  }
  return groups.filter((x) => x.rounds.length >= 2).sort((a, b) => b.rounds.length - a.rounds.length || a.lens.localeCompare(b.lens));
}

/**
 * Commits to the game between two times (git log --since/--until): the whole tree but pixelriver/ and .pixelriver/ (the wiki, the
 * records and the scratch), so a game laid out under game/, client/, Assets/ or scenes/ counts like one under src/. A
 * game in a subfolder of a repository reads that repository's history of its folder. Null with no git, and when no
 * commit ever touched the game's folder (a folder the repository around it does not track says nothing).
 */
function codeCommits(root: string, fromIso: string, toIso: string) {
  const log = (args: string[]) => gitCall(root, ['log', '--format=%h', ...args, '--', '.', ':(exclude)pixelriver', ':(exclude).pixelriver'], { timeout: 4000 });
  const out = log([`--since=${fromIso}`, `--until=${toIso}`]);
  if (out === null) return null;
  const commits = out.split('\n').filter(Boolean);
  if (commits.length) return commits;
  return log(['-1'])?.trim() ? [] : null;
}

/**
 * The plateau of a scene, or null when it has none: `{ rounds, since, why, lenses, regions, recurring, code, readings }`.
 * `since`: the round its run of small gains started from (the plateau's name while it lasts). `readings` (likely
 * first): `{ kind: 'regression'|'unchanged'|'method'|'review'|'noise', text, next }`.
 * @param root project root (review copies, git, the aim); null reads the store alone
 */
export function plateauOf(root: string | null, id: string, scene: Record<string, any>, { aim, git = true }: { aim?: number | null; git?: boolean } = {}) {
  const rounds = plateauRounds(scene);
  if (rounds.length < 3) return null;
  const steps = rounds.slice(1).map((r, i) => gainOf(rounds[i], r).gain);
  const lastThree = steps.slice(-3);
  const flatRun = lastThree.length === 3 && lastThree.every((g) => g !== null && g < PLATEAU_GAIN - 1e-9);
  let stop = null;
  try {
    stop = stopVerdict(scene, id);
  } catch {
    stop = null;
  }
  if (!flatRun && !stop?.met) return null;
  // a flat run: each of the last three steps is a number
  const why = flatRun ? `the last three rounds each gained under +${PLATEAU_GAIN} (${lastThree.map((g) => signed(g!, 2)).join(', ')})` : `its stop rule fired (${steps.slice(-2).map((g) => (g === null ? 'n/a' : signed(g, 2))).join(', ')})`;
  const a = aim !== undefined ? aim : (() => {
    const t = root ? readTargets(root) : null;
    return t?.ok && typeof t.data?.aim?.min === 'number' ? t.data.aim.min : null;
  })();
  const lensFar = (a ?? 8) - FAR_LENS;
  // the filter keeps the lenses seriesTrend gave a trend (it gives one whenever it gives anything)
  const lenses = LENSES.map((l) => ({ id: l.id, title: l.title, ...seriesTrend(rounds.map((r) => r.lenses?.[l.id]), { flat: LENS_STEP, move: 2 * LENS_STEP }) })).filter((x) => x.trend) as Array<{ id: string; title: string } & NonNullable<ReturnType<typeof seriesTrend>>>;
  const withRegions = rounds.filter((r) => r.regions && Object.keys(r.regions).length);
  // withRegions kept the rounds with regions
  const names = [...new Set(withRegions.flatMap((r) => Object.keys(r.regions!)))];
  // the same for the regions: the filter keeps the ones seriesTrend gave a trend
  const regions = names.map((name) => ({ name, ...seriesTrend(withRegions.map((r) => r.regions![name]), { flat: REGION_FLAT, move: REGION_MOVE }) })).filter((x) => x.trend) as Array<{ name: string } & NonNullable<ReturnType<typeof seriesTrend>>>;
  const recurring = recurringGaps(root, rounds);
  const first = rounds[0];
  // three rounds or more: the return above
  const last = rounds.at(-1)!;
  const commits = git && root ? codeCommits(root, first.at, last.at) : null;
  const shaChanged = first.commit && last.commit && first.commit !== last.commit;
  const code = commits ? { changed: commits.length > 0, text: `${commits.length} commit${commits.length === 1 ? '' : 's'} to the game (outside pixelriver/ and .pixelriver/) between r${first.n} and r${last.n}` } : shaChanged ? { changed: true, text: `the code moved from ${first.commit!.slice(0, 7)} to ${last.commit!.slice(0, 7)}` } : { changed: null, text: 'whether the code changed between them is not known here (no git)' };
  const readings = [];
  // falling, not flat: go back before anything else
  const series = [...lenses, ...regions];
  const downs = series.filter((x) => x.trend === 'down').length;
  const meanNet = last.mean - first.mean;
  if (meanNet <= -2 * PLATEAU_GAIN + 1e-9 || (downs > 0 && downs > series.length / 2)) {
    const best = rounds.reduce((b, r) => (r.mean > b.mean + 1e-9 ? r : b), rounds[0]);
    readings.push({
      kind: 'regression',
      text: `regression: the mean fell from ${first.mean.toFixed(2)} (r${first.n}) to ${last.mean.toFixed(2)} (r${last.n}), ${downs} of ${series.length} lens and region series moving down: the waves made it worse`,
      next: `go back to r${best.n} (mean ${best.mean.toFixed(2)}${best.commit ? `, commit ${String(best.commit).slice(0, 7)}` : ''}) before another wave: pixelriver wave revert undoes the last wave; for an earlier round, restore what changed since its commit`,
    });
  }
  if (code.changed === false) {
    readings.push({
      kind: 'unchanged',
      text: `nothing changed in the game between r${first.n} and r${last.n} (${code.text}): these rounds scored the same build again`,
      next: `build a wave on the gaps (pixelriver wave start, pixelriver scene gaps ${id} --min ${HIGH_PRIORITY}) before another review`,
    });
  }
  // each series here has two values or more: seriesTrend returns null below two (scene-plateau.mts:80), and
  // the filters above keep only the series it gave a trend
  const farFlatRegions = regions.filter((x) => x.trend === 'flat' && x.values.at(-1)! < FAR_CLOSENESS);
  const farFlatLenses = lenses.filter((x) => x.trend === 'flat' && x.values.at(-1)! <= lensFar + 1e-9);
  if ((farFlatRegions.length || farFlatLenses.length) && code.changed !== false) {
    const parts = [...farFlatRegions.map((x) => `region ${x.name} ${x.values.join('→')}`), ...farFlatLenses.map((x) => `lens ${x.id} ${x.title} ${x.values.join('→')}`)];
    readings.push({
      kind: 'method',
      text: `method ceiling: ${parts.slice(0, 6).join('; ')} stayed flat${code.changed ? ` while ${code.text}` : ' (if the code changed between the rounds)'}: the tuning moves nothing, the technique is missing`,
      next: `check the hero technique the gaps name for those parts (pixelriver scene gaps ${id} --min ${HIGH_PRIORITY}: their technique and method lines), or bake off another method for them (pixelriver bakeoff new <aspect>) before another wave on them`,
    });
  }
  const moving = lenses.filter((x) => x.trend === 'up' || x.trend === 'down').length + regions.filter((x) => x.trend === 'up' || x.trend === 'down').length;
  if (recurring.length && moving) {
    readings.push({
      kind: 'review',
      text: `review loop: scores still move (${moving} lens or region series) but ${recurring.length} gap${recurring.length === 1 ? '' : 's'} recur${recurring.length === 1 ? 's' : ''} round after round (${recurring.slice(0, 3).map((g) => `${g.lens} "${String(g.first).slice(0, 50)}" in r${g.rounds.join(', r')}`).join('; ')})`,
      next: 'run the next review with fresh lenses (new reviewers) or with close-ups of the parts the recurring gaps name (pixelriver scene regions crops, pixelriver zoom) so they say something new',
    });
  }
  const swings = [...lenses.filter((x) => x.trend === 'swings').map((x) => `lens ${x.id} ${x.title} ${x.values.join('→')}`), ...regions.filter((x) => x.trend === 'swings').map((x) => `region ${x.name} ${x.values.join('→')}`)];
  if (swings.length) {
    readings.push({
      kind: 'noise',
      text: `noise: ${swings.slice(0, 4).join('; ')} swing up and down between rounds`,
      next: 'more rounds will not settle them: judge those parts on the crops (pixelriver scene regions) or with more reviewers, never on one round\'s score',
    });
  }
  const allFlat = series.every((x) => x.trend === 'flat');
  if (!readings.length) readings.push({ kind: 'review', text: `no single pattern: ${allFlat ? 'the scores are flat' : 'the scores move a little'}, with no recurring gap and no far flat region`, next: 'a fresh review (new reviewers, close-ups) before another wave' });
  return { rounds: rounds.map((r) => r.n), since: runStart(scene, rounds), means: rounds.map((r) => Math.round(r.mean * 100) / 100), why, lenses, regions, recurring, code, readings };
}

/**
 * The round a scene's current run of small gains (each under PLATEAU_GAIN, on the newest renderer) started from: the
 * plateau's name while it lasts, so its later rounds are the same plateau. The window's first round with no such run.
 */
function runStart(scene: Scene, window: ReadonlyArray<{ n: number }>) {
  const rounds = passRounds(scene);
  const key = rounds.at(-1)?.renderer?.key ?? null;
  let i = rounds.length - 1;
  while (i > 0 && (rounds[i - 1].renderer?.key ?? null) === key) {
    const g = gainOf(rounds[i - 1], rounds[i]).gain;
    if (g === null || g >= PLATEAU_GAIN - 1e-9) break;
    i -= 1;
  }
  return i < rounds.length - 1 ? rounds[i].n : window[0].n;
}

/** "stopped 11 (02 7, 04 6.5, …); still moving up 2 (01 +1.0, 03 +1.0); swinging 2 (…)": a set of series by trend. */
function trendText<T extends { trend?: string }>(list: readonly T[], fmt: (x: T) => string) {
  const by = (t: string) => list.filter((x) => x.trend === t);
  const parts = [];
  for (const [t, label] of [['flat', 'stopped'], ['up', 'still moving up'], ['down', 'moving down'], ['swings', 'swinging']]) {
    const xs = by(t);
    if (xs.length) parts.push(`${label} ${xs.length} (${xs.slice(0, 8).map(fmt).join(', ')}${xs.length > 8 ? ', …' : ''})`);
  }
  return parts.join('; ');
}

/** The plateau section of `pixelriver scene status` and the round record lines ([] with no plateau). Never throws. */
export function plateauLines(root: string | null, id: string, scene: Scene, { git = true }: { git?: boolean } = {}) {
  let p = null;
  try {
    p = plateauOf(root, id, scene, { git });
  } catch {
    p = null;
  }
  if (!p) return [];
  const lines = [`plateau over r${p.rounds.join(', r')} (means ${p.means.map((m) => m.toFixed(2)).join(', ')}): ${p.why}`];
  if (p.regions.length) lines.push(`  regions: ${trendText(p.regions, (x) => `${x.name} ${x.values.join('→')}`)}`);
  else lines.push('  regions: none recorded on these rounds (pixelriver scene regions names them; each round then keeps their closeness)');
  lines.push(`  lenses: ${trendText(p.lenses, (x) => (x.trend === 'flat' ? `${x.id} ${x.values.at(-1)}` : `${x.id} ${signed(x.net)}`))}`);
  if (p.recurring.length) lines.push(`  recurring gaps: ${p.recurring.slice(0, 4).map((g) => `${g.lens} ${lensTitle(g.lens)} "${String(g.first).slice(0, 60)}" (r${g.rounds.join(', r')})`).join('; ')}`);
  lines.push(`  code: ${p.code.text}`);
  p.readings.forEach((x, i) => lines.push(`  ${i ? 'also' : 'likely'}: ${x.text}; next: ${x.next}`));
  return lines;
}

/** The words for a reading's kind. */
const KIND_TEXT: Readonly<Record<string, string>> = Object.freeze({ regression: 'regression', unchanged: 'same build', method: 'method ceiling', noise: 'noise', review: 'review loop' });

/**
 * Write the plateau's learning line once (learnings.md; the title names the scene and the round the plateau started
 * from, so every later record of the same plateau finds it). Returns the heading written, or null (no plateau,
 * already there, no wiki).
 */
export function recordPlateauLearning(root: string, id: string, scene: Scene, { now = new Date(), git = true }: { now?: Date; git?: boolean } = {}) {
  let p = null;
  try {
    p = plateauOf(root, id, scene, { git });
  } catch {
    return null;
  }
  if (!p) return null;
  let wikiRoot;
  try {
    wikiRoot = wikiRootFor(root, readProject(root));
  } catch {
    return null;
  }
  const top = p.readings[0];
  try {
    const r = appendLearning(root, wikiRoot, {
      area: 'look',
      title: `scene ${id} plateaued from r${p.since}`,
      symptom: `${p.why}; means ${p.means.map((m) => m.toFixed(2)).join(', ')} over r${p.rounds.join(', r')}`,
      cause: `${KIND_TEXT[top.kind] ?? top.kind} (as of r${p.rounds.at(-1)}): ${top.text}`,
      fix: `${top.next}. Read this before the next scene's waves (pixelriver scene status ${id} prints the whole diagnostic).`,
    }, { now });
    return r.heading;
  } catch {
    return null; // already recorded (the same title), or no learnings page
  }
}

/** The newest plateau among the other scenes, for `pixelriver scene open`: one line, or null. */
export function lastPlateauLine(root: string, data: { scenes?: Record<string, Scene> } | null | undefined, exceptId: string | null = null) {
  const found = [];
  for (const [sid, s] of Object.entries(data?.scenes ?? {})) {
    if (sid === exceptId) continue;
    let p = null;
    try {
      p = plateauOf(root, sid, s, { git: false });
    } catch {
      p = null;
    }
    // the rounds as recordRound writes them (RecordedRound: validateScenes proves only their n and lenses); only their
    // at is read, and the filter drops the ones without one
    const lastAt = Date.parse(((s.rounds ?? []) as RecordedRound[]).map((r) => r.at).filter(Boolean).sort().at(-1) ?? '');
    if (p) found.push({ sid, p, at: Number.isFinite(lastAt) ? lastAt : 0 });
  }
  found.sort((a, b) => b.at - a.at);
  const f = found[0];
  if (!f) return null;
  // a plateau has three rounds or more: plateauOf returns null below three (scene-plateau.mts:158)
  return `the last scene's look plateaued: ${f.sid} r${f.p.rounds.at(-1)} ${f.p.means.at(-1)!.toFixed(2)}, likely ${f.p.readings[0].text}; plan this pass so it does not repeat it (${f.p.readings[0].next}; pixelriver scene status ${f.sid})`;
}
