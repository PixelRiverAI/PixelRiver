// `pixelriver targets packet`: what a fresh scorer needs for a target check (pixelriver-target-art references/game-targets.md §8),
// in one predictable folder, .pixelriver/targets/check-<n>/: the accepted targets in scope (targets.json), the locked lead
// images and the alternate and subject images the targets cite (images/), current captures of the game (captures/),
// a `pixelriver compare` sheet per state lead (compare/), how to score and the output format (brief.md) and the facts
// (packet.json). Captures come from a critic packet or a `pixelriver playtest` run made after HEAD's commit (and after any
// uncommitted game change) when there is one; else the game runs once through `pixelriver playtest`, in its turn at the
// game's browser (browser-run.mts: after the game's other browser runs, recorded while it runs). The compare sheets are
// made by compare.mts, as the critic packet makes its own. /pixelriver:target-check (plugin/workflows/target-check.js) runs
// the scorers on it; `pixelriver targets score` records what they wrote.
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LOOK_CHECK_FROM_MIN } from './budget.mts';
import { ensureLocalDir } from './build-cache.mts';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
import { accentBrief, accentChecks, byShape, compareFiles, leadCapture, shapeNote } from './compare.mts';
import { directionAccents } from './pixel-tools.mts';
import { gitRunner, gitState, PACKET_DIR as CRITIC_DIR, packetHitch, packetHitchLine } from './critic-packet.mts';
import { readLatest } from './evidence.mts';
import { CATEGORIES, isAgentChoice, PASS_SCOPES, readTargets, SCORE_EVIDENCE, targetArtDir, TARGETS_FILE, trendPasses } from './game-targets.mts';
import type { Target, TargetsData } from './game-targets.mts';
import { CliError, count } from './output.mts';
import { graphicsCard, judgeKeyPictures, noGameRefusal, pictureFault, rendererName } from './picture-browser.mts';
import { decodePng, encodePng } from './png.mts';
import { resolvePlaywright } from './resolve-playwright.mts';
import type { RendererInfo } from './page-watch.mts';
import { withNote } from './sheet.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { doneGateReports, playtest } from './playtest.mts';
import { errorMessage, isFiniteNumber } from './guards.mts';
import { FINISHING_ID, planOutline } from './progress.mts';
import { readProject } from './project.mts';
import { changedSince, readWikiPage, wikiRootFor } from './wiki.mts';
import { HERO_CAPS } from './hero-rules.mts';
import { FRESH_JUDGE } from './generation-core.mts';
import { imageInfo } from './glb.mts';
import { heroOfTarget } from './scene-hero.mts';
import { readScenes } from './scene-store.mts';

/** Where the packets go: .pixelriver/targets/check-<n>/ (n counts up). */
export const CHECKS_DIR = path.join('.pixelriver', 'targets');
/** Targets in one packet; the rest are named in packet.json `left` for a second packet (--ids). */
export const MAX_PACKET_TARGETS = 150;
/** Images copied to images/ (the leads first), captures copied to captures/, and compare sheets made. */
export const MAX_IMAGES = 40;
export const MAX_CAPTURES = 24;
export const MAX_COMPARE = 12;
/** The grading axes a state-frame target is scored on (pixelriver-target-art SKILL.md), from its compare sheet. */
export const GRADING_AXES = Object.freeze(['palette', 'silhouettes', 'scale', 'composition', 'contrast', 'lighting direction', 'UI legibility', 'density']);
/** The 0-10 scale in words (references/game-targets.md §8). */
export const SCALE_WORDS = '10 matches with no gap a player would notice, 7 right with visible gaps, 4 present but wrong in a deciding feature, 0 missing';
/** The look sizes, best first: of two captures as near in shape to a target, the earlier here is compared with it. */
const LOOK_SIZES: readonly unknown[] = Object.freeze(['desktop-browser', 'desktop']);
const IMAGE_RE = /\.(png|jpe?g|webp)$/i;
const MODEL_EXTS = new Set(['.glb', '.gltf']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.m4a']);
const VIDEO_EXTS = new Set(['.webm', '.mp4']);
/** A cited source (a file or a folder) larger than this is named, not copied (a look review takes models up to 50 MB). */
export const MAX_COPY_BYTES = 64 * 1024 * 1024;
const CITED_ID_RE = /\bGT-[a-z0-9]+(?:-[a-z0-9]+)*-\d{2,3}\b/gi;
const MILESTONE_PREFIX = /^m\d{1,2}\b\s*[:.)—–-]?\s*/i;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const norm = (s: unknown) => String(s ?? '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const clipText = (s: unknown, max: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/** A cited source path in a note: at most this many characters, and at most this many target ids named beside it. */
const MAX_SOURCE_SHOWN = 200;
const MAX_IDS_NAMED = 8;

// ------------------------------------------------------------------------------------------------ selection

/** `--ids GT-a-01,GT-b-02` (repeatable) as a list of ids, in order, each once. */
export function parseIds(values: unknown) {
  const list = (Array.isArray(values) ? values : [values]).flatMap((v) => String(v ?? '').split(/[\s,]+/)).map((s) => s.trim()).filter(Boolean);
  return [...new Set(list)];
}

/** `M3`, `m3`, `3` or `Finishing` as the plan section's id, or null. */
export function milestoneId(raw: unknown) {
  const s = String(raw ?? '').trim();
  if (/^finishing$/i.test(s)) return FINISHING_ID;
  const m = /^m?(\d{1,2})$/i.exec(s);
  return m ? `M${Number(m[1])}` : null;
}

/**
 * Whether a target's task text names this plan task: the plan task starts with it (the reference: "the task's opening
 * words are enough"), compared without case, markdown emphasis or extra spaces; a leading "M3:" on the target's text
 * is allowed.
 */
export function linksTask(targetTask: unknown, planTask: unknown) {
  const p = norm(planTask);
  const t = norm(targetTask);
  if (!t || !p) return false;
  if (p.startsWith(t)) return true;
  const bare = t.replace(MILESTONE_PREFIX, '');
  return bare.length > 0 && bare !== t && p.startsWith(bare);
}

/** The plan section's task texts (pixelriver/wiki/plan.md through planOutline), or a refusal naming the sections there are. */
function sectionTasks(root: string, id: string) {
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  const page = readWikiPage(wikiRootFor(root, project), 'plan.md');
  if (!page || page.error) throw fail(`pixelriver/wiki/plan.md ${page ? 'has a frontmatter error' : 'does not exist'}: --milestone reads its tasks`, 'targets-packet', 'fix plan.md, or name the targets with --ids');
  const outline = planOutline(page);
  const section = id === FINISHING_ID ? outline.finishing : outline.milestones.find((m) => m.id === id);
  if (!section) throw fail(`plan.md has no ${id} with tasks (it has: ${[...outline.milestones.map((m) => m.id), ...(outline.finishing ? [FINISHING_ID] : [])].join(', ') || 'none'})`, 'targets-packet', 'name a milestone plan.md has, or the targets with --ids');
  return section.items.map((it) => it.text);
}

/**
 * The accepted targets a packet scores, and its default scope: `ids` (that list; every id must be an accepted target),
 * `milestone` (the targets whose tasks are plan tasks of that milestone, or whose ids those tasks cite), else every
 * accepted target.
 * @param data the Game Targets data (readTargets)
 * @param [opts] `without`: task texts of that milestone left out (they move to the next one)
 */
export function selectTargets(root: string, data: TargetsData, { ids = [], milestone = null, without = [] }: { ids?: string[]; milestone?: string | null; without?: readonly string[] } = {}) {
  const accepted = data.targets.filter((t) => t.state === 'accepted');
  if (ids.length) {
    const byId = new Map(data.targets.map((t) => [t.id, t]));
    const unknown = ids.filter((id) => !byId.has(id));
    if (unknown.length) throw fail(`no such target: ${unknown.join(', ')}`, 'targets-packet', 'pixelriver targets list shows the ids');
    const other = ids.filter((id) => byId.get(id)!.state !== 'accepted');
    if (other.length) throw fail(`only accepted targets are scored: ${other.map((id) => `${id} is ${byId.get(id)!.state}`).join(', ')}`, 'targets-packet', 'leave them out, or accept them first (pixelriver targets set <id> --state accepted)');
    return { targets: ids.map((id) => byId.get(id)!), scope: 'other', milestone: null };
  }
  if (milestone !== null && milestone !== undefined) {
    const id = milestoneId(milestone);
    if (!id) throw fail(`--milestone ${clipText(milestone, 30)} is not a milestone (M3, or Finishing)`, 'targets-packet');
    const tasks = sectionTasks(root, id).filter((t) => !without.includes(t));
    // ids are written GT-<lowercase>-<nn>: a task may cite one in any case
    const cited: ReadonlySet<unknown> = new Set(tasks.flatMap((t) => (String(t).match(CITED_ID_RE) ?? []).map((x) => `GT-${x.slice(3).toLowerCase()}`)));
    const targets = accepted.filter((t) => cited.has(t.id) || t.tasks.some((task) => tasks.some((p) => linksTask(task, p))));
    if (!targets.length) throw fail(`no accepted target links to a task of ${id} (and no ${id} task cites a target id)`, 'targets-packet', `cite the target ids in the ${id} task lines and run pixelriver targets link (or one at a time: pixelriver targets set <id> --task "<the ${id} task's text>"), or name the targets with --ids`);
    return { targets, scope: id === FINISHING_ID ? 'finishing' : 'milestone', milestone: id };
  }
  return { targets: accepted, scope: 'finishing', milestone: null };
}

/**
 * What `pixelriver milestone close M<n>` still owes Game Targets, or null: target images with no Game Targets (no lock, or
 * nothing accepted: write them first, whatever the time), else the accepted targets linked to M<n> that no target check
 * has scored yet, unless the time budget is too short for one (LOOK_CHECK_FROM_MIN). Without this a build can skip
 * writing its list, or close milestones with no check.
 * @param n the milestone number
 * @param [opts] `hours`: the time budget's hours (null: none); `without`: the texts of its tasks that move on at the close
 */
export function milestoneTargetsOwed(root: string, n: number, { hours = null, without = [] }: { hours?: number | null; without?: readonly string[] } = {}): { code: 'targets-missing' | 'targets-unscored'; message: string; ids?: string[] } | null {
  const waived = hours !== null && hours * 60 < LOOK_CHECK_FROM_MIN;
  const artDir = targetArtDir(root);
  const dir = path.join(root, artDir);
  let images = [];
  try {
    images = readdirSync(dir).filter((x) => IMAGE_RE.test(x));
  } catch {
    images = [];
  }
  if (!images.length) return null;
  const read = readTargets(root);
  if (!read.ok) return null; // lint's targets-invalid names the problem
  const data = read.data;
  const accepted = (data?.targets ?? []).filter((t) => t.state === 'accepted');
  if (!data?.locks?.length || !accepted.length) {
    return {
      code: 'targets-missing',
      message: `target images exist (${artDir}/) but Game Targets do not: lock them (pixelriver targets lock <state>=<image>…) and write the list (pixelriver targets add; pixelriver-target-art references/game-targets.md)${waived ? ` (under a ${hours}-hour budget too: a short list of the importance 2-3 targets is enough; only the milestone checks are waived)` : ''}`,
    };
  }
  if (waived) return null;
  let linked: Target[] = [];
  try {
    linked = selectTargets(root, data, { milestone: `M${n}`, without }).targets;
  } catch {
    linked = []; // no target links to M<n>: nothing owed
  }
  const unscored = linked.filter((t) => !t.scores?.length).map((t) => t.id);
  if (!unscored.length) return null;
  return {
    code: 'targets-unscored',
    ids: unscored,
    message: `${unscored.length} of the ${count(linked.length, 'target')} linked to M${n} ${unscored.length === 1 ? 'has' : 'have'} no score yet (${unscored.slice(0, 8).join(', ')}${unscored.length > 8 ? ', …' : ''}): run its target check: pixelriver targets packet --milestone M${n}, then /pixelriver:target-check on it (Codex: game-targets.md §8), record it with pixelriver targets score; a target meant for later: pixelriver targets set <id> --task "<a later task>"`,
  };
}

// -------------------------------------------------------------------------------------------- captures

/** HEAD's commit, its commit time (ms) and whether the tree has changes, or null with no git or no commit. */
function headOf(root: string, env: Record<string, string | undefined>) {
  const git = gitRunner(root, env);
  const state = gitState(git);
  if (!state) return null;
  // gitState is null without git (critic-packet.mts), so git is there
  const t = git!(['log', '-1', '--format=%ct', 'HEAD']);
  const s = t.status === 0 ? t.stdout.trim() : '';
  return { commit: state.commit, dirty: state.dirty, at: /^\d+$/.test(s) ? Number(s) * 1000 : null };
}

/**
 * The newest modification time of a game file that differs from HEAD (src/, public/, index.html: an uncommitted edit
 * or a new file), 0 when none, null when git cannot say. A deleted file has no time and is left out.
 */
function gameChangedAt(root: string, head: NonNullable<ReturnType<typeof headOf>>) {
  const files = changedSince(root, head.commit);
  if (files === null) return null;
  let at = 0;
  for (const f of files) {
    try {
      at = Math.max(at, statSync(path.join(root, ...f.split('/'))).mtimeMs);
    } catch {
      // deleted: no time to compare
    }
  }
  return at;
}

const readJson = (file: string) => {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};

/**
 * The newest critic packet (.pixelriver/critic/r<n>/packet.json) as a capture set: its title and opening shots per size
 * (`play` is the middle opening shot, the one the critic packet compares) and its key states. Null when there is none.
 */
export function criticCaptureSet(root: string) {
  const dir = path.join(root, CRITIC_DIR);
  let best = null;
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    if (!/^r\d+$/.test(name)) continue;
    const p = readJson(path.join(dir, name, 'packet.json'));
    const at = p ? Date.parse(p.at) : NaN;
    if (!p || !Number.isFinite(at) || (best && best.at >= at)) continue;
    best = { at, p, outDir: path.join(dir, name) };
  }
  if (!best) return null;
  const { p, outDir } = best;
  const opening = (Array.isArray(p.opening) ? (p.opening as unknown[]) : []).filter((s: unknown) => isFiniteNumber(s)).sort((a, b) => a - b);
  const playKey = opening.length ? `play-${opening[Math.min(1, opening.length - 1)]}s` : null;
  const shots: Array<{ file: string; name: string; kind: string; size: unknown; what?: unknown; state?: unknown }> = [];
  const add = (rel: unknown, kind: string, size: unknown, extra = {}) => {
    if (typeof rel !== 'string' || !rel) return;
    const file = path.resolve(outDir, rel);
    // only the packet's own shots: a path out of its folder is no capture of it
    if (!isInsideRel(path.relative(outDir, file))) return;
    if (existsSync(file)) shots.push({ file, name: path.basename(file, path.extname(file)), kind, size, ...extra });
  };
  for (const o of Array.isArray(p.openings) ? p.openings : []) {
    for (const [key, rel] of Object.entries(o?.shots ?? {})) add(rel, key === 'title' ? 'title' : key === playKey ? 'play' : 'frame', o.size, { what: key });
  }
  for (const s of Array.isArray(p.states) ? p.states : []) {
    if (s?.ok === false) continue;
    (Array.isArray(s?.files) && s.files.length ? s.files : [s?.file]).forEach((rel: unknown) => add(rel, 'state', s.size, { state: s.state, what: `state ${s.state}` }));
  }
  return { from: 'critic', dir: toPosix(path.relative(root, outDir)), at: best.at, commit: p.git?.commit ?? null, shots, motion: criticMotion(p, outDir), renderer: rendererOf(p.renderer) };
}

/** The renderer a packet or a report on disk names (its WebGL string, whether it is software), or null. */
function rendererOf(r: unknown): RendererInfo | null {
  if (r === null || typeof r !== 'object' || !('webgl' in r) || typeof r.webgl !== 'string') return null;
  return { webgl: r.webgl, software: 'software' in r && typeof r.software === 'boolean' ? r.software : null };
}

/** A motion strip the targets packet carries: its file, what it shows, the size, the share of the frame that changes. */
export type MotionStripRef = { file: string; what: string; size: string | null; share: number | null; still: boolean | null };

/**
 * The motion strips of a critic packet (untrusted JSON: each entry checked): the opening's strips after its timed shots
 * and inputs, each key state's strip, and the hero close-up strips, inside the packet's folder and on disk.
 */
export function criticMotion(p: unknown, outDir: string): MotionStripRef[] {
  const out: MotionStripRef[] = [];
  const obj = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : null);
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const add = (rel: unknown, what: string, size: unknown, m: Record<string, unknown>) => {
    if (typeof rel !== 'string' || !rel) return;
    const file = path.resolve(outDir, rel);
    if (!isInsideRel(path.relative(outDir, file)) || !existsSync(file)) return;
    out.push({ file, what, size: typeof size === 'string' ? size : null, share: num(m.share ?? m.motionShare), still: typeof m.still === 'boolean' ? m.still : null });
  };
  const packet = obj(p);
  if (!packet) return out;
  for (const o of list(packet.openings).map(obj)) {
    for (const m of list(o?.motion).map(obj)) if (m && o) add(m.file, `motion after ${String(m.shot ?? 'a moment')}${typeof m.at === 'number' ? ` at ${m.at} s after Start` : ''}`, o.size, m);
  }
  for (const s of list(packet.states).map(obj)) {
    const m = obj(s?.motion);
    if (m && s) add(m.file, `motion in key state ${String(s.state)}`, s.size, m);
  }
  const closeups = obj(packet.closeups);
  const dir = typeof closeups?.dir === 'string' ? closeups.dir : 'closeups';
  for (const h of list(closeups?.heroes).map(obj)) if (h && typeof h.strip === 'string') add(path.join(dir, h.strip), `hero ${String(h.region)} close-up strip`, null, h);
  return out;
}

/** A playtest report as a capture set: per size, its first shot (at load, the title) and its last (after the keys). */
export function playtestShots(report: { outDir?: unknown; screenshots?: unknown } | null | undefined, reportFile: string) {
  const base = typeof report?.outDir === 'string' ? report.outDir : path.dirname(reportFile);
  const files = (Array.isArray(report?.screenshots) ? report.screenshots : []).filter((f: unknown): f is string => typeof f === 'string').map((f) => (path.isAbsolute(f) ? f : path.join(base, f))).filter((f) => existsSync(f));
  const parsed = files.map((file) => {
    const m = /^shot-(\d+)(?:-(.+))?\.png$/i.exec(path.basename(file));
    return { file, n: m ? Number(m[1]) : 0, size: m?.[2] ?? 'desktop' };
  });
  const last = new Map();
  for (const s of parsed) last.set(s.size, Math.max(last.get(s.size) ?? 0, s.n));
  return parsed.map((s) => ({ file: s.file, name: path.basename(s.file, path.extname(s.file)), kind: s.n === 1 ? 'title' : s.n === last.get(s.size) ? 'play' : 'frame', size: s.size, what: s.n === 1 ? 'at load' : `shot ${s.n}` }));
}

/** The newest full `pixelriver playtest` run (not a script tour) as a capture set, or null. */
export function playtestCaptureSet(root: string) {
  const full = doneGateReports(root).find((r) => typeof r.report.script !== 'string');
  if (!full) return null;
  let at;
  try {
    at = statSync(full.file).mtimeMs;
  } catch {
    return null;
  }
  return { from: 'playtest', dir: toPosix(path.relative(root, path.dirname(full.file))), at, commit: null, shots: playtestShots(full.report, full.file), renderer: rendererOf(full.report.renderer) };
}

/** The machine's graphics card, when its pictures are drawn on it (picture-browser.mts graphicsCard), or null. */
const cardHere = (root: string, env: Record<string, string | undefined>) => graphicsCard(resolvePlaywright(root, { game: true }), { dir: root, env });

/** Run the game once (`pixelriver playtest` at the auto sizes, on the graphics card when there is one) and return its report. */
async function runGame(root: string, { env, card = null }: { env: Record<string, string | undefined>; card?: RendererInfo | null }) {
  const report = await playtest({ target: root, cwd: root, sizes: 'auto', env, ...(card ? { gpu: true } : {}) });
  return { report, file: path.join(report.outDir, 'report.json') };
}

/**
 * A capture set to reuse: one made after HEAD's commit and after the newest uncommitted game change (a critic packet
 * first, then a playtest run), with HEAD and why it is reused; else `set` null, with HEAD and why there is none. With no
 * git there is nothing to compare a capture set's time with, so there is none.
 */
function reusableCaptures(root: string, { env, deps }: { env: Record<string, string | undefined>; deps: TargetsPacketDeps }) {
  const head = deps.head ? deps.head(root) : headOf(root, env);
  if (!head || head.at === null) return { set: null, head, reason: 'no git commit to date the existing captures against' };
  const changed = deps.gameChangedAt ? deps.gameChangedAt(root, head) : gameChangedAt(root, head);
  if (changed === null) return { set: null, head, reason: 'git could not say which game files changed since HEAD' };
  const since = Math.max(head.at, changed);
  for (const find of [deps.criticCaptureSet ?? criticCaptureSet, deps.playtestCaptureSet ?? playtestCaptureSet]) {
    const set = find(root);
    if (!set || !set.shots.length) continue;
    if (set.at < since) continue;
    if (set.commit && head.commit && !head.commit.startsWith(String(set.commit).slice(0, 7))) continue;
    return { set, head, reason: `reused: made at ${new Date(set.at).toISOString()}, after HEAD ${head.commit.slice(0, 7)} (${new Date(head.at).toISOString()})${changed > head.at ? ' and after the newest uncommitted game change' : ''}` };
  }
  return { set: null, head, reason: `no critic packet or playtest run newer than HEAD ${head.commit.slice(0, 7)}${changed > head.at ? ' and the uncommitted game changes' : ''}` };
}

/**
 * The captures to use: a capture set to reuse (reusableCaptures), else a fresh `pixelriver playtest` run. The run takes
 * its turn at the game's browser (browser-run.mts takeBrowserTurn: `say` gets the wait's lines): it waits while the
 * scenario gate or another browser run of the game runs, refused (browser-busy, thrown) when that one still runs after
 * the wait, and records itself until it ends. Once its turn comes it looks for a capture set again: the run it waited
 * for (a critic packet, `pixelriver playtest . --sizes auto`) may have made one, or a gate's commit moved HEAD, and a set
 * it can reuse now is reused, the game not run. A run that fails leaves no captures (the reason is kept).
 */
async function pickCaptures(root: string, { env, deps, now, say }: { env: Record<string, string | undefined>; deps: TargetsPacketDeps; now: Date; say?: (line: string) => void }) {
  // captures drawn in software are not what a player with a graphics card sees: on a machine that has one the game is
  // run again on it, once per call at most (the card is asked for only when such captures would be reused)
  let card: RendererInfo | null | undefined;
  const cardOf = async () => (card === undefined ? (card = await (deps.card ?? cardHere)(root, env)) : card);
  const usable = async () => {
    const r = reusableCaptures(root, { env, deps });
    if (!r.set || r.set.renderer?.software !== true) return r;
    const drawn = await cardOf();
    return drawn ? { set: null, head: r.head, reason: `the captures in ${r.set.dir} were drawn in software, and this machine has ${rendererName(drawn)}` } : r;
  };
  const before = await usable();
  if (before.set) return before;
  const releaseRun = await takeBrowserTurn(root, { command: 'pixelriver targets packet' }, { say, inside: env[GATE_RUN_ENV] ?? null, ...deps.browserWait });
  try {
    const { set, head, reason } = await usable();
    if (set) return { set, head, reason };
    try {
      const r = await (deps.runGame ?? runGame)(root, { env, card: await cardOf() });
      return { set: { from: 'run', dir: toPosix(path.relative(root, path.dirname(r.file))), at: now.getTime(), commit: head?.commit ?? null, shots: playtestShots(r.report, r.file), renderer: rendererOf('renderer' in r.report ? r.report.renderer : null) }, head, reason: `ran the game (pixelriver playtest . --sizes auto): ${reason}` };
    } catch (err) {
      return { set: { from: 'none', dir: null, at: null, commit: null, shots: [], renderer: null }, head, reason: `the game did not run (${String(errorMessage(err) ?? err).split('\n')[0]}): ${reason}` };
    }
  } finally {
    releaseRun();
  }
}

// --------------------------------------------------------------------------------------------- the packet

/** The next check number: one past the highest .pixelriver/targets/check-<n>. */
function nextCheck(root: string) {
  const dir = path.join(root, CHECKS_DIR);
  let n = 0;
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const m = /^check-(\d+)$/.exec(name);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return n + 1;
}

/**
 * What a source is, for how a scorer judges it: an image (compared or looked at), an animation (a GIF or a frame
 * folder), a model, a sound, a video, or another file.
 */
export function sourceKind(rel: string, isDir: boolean) {
  if (isDir) return 'animation';
  const ext = path.extname(rel).toLowerCase();
  if (IMAGE_RE.test(rel)) return 'image';
  if (ext === '.gif') return 'animation';
  if (MODEL_EXTS.has(ext)) return 'model';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return 'file';
}

/**
 * A target's source (source.image) as a project-relative path that exists inside the project: any file or folder (a
 * subject lock keeps models, sounds, animations and frame folders as they are), with its kind. Else null.
 */
function projectSource(root: string, p: unknown) {
  if (typeof p !== 'string' || !p.trim()) return null;
  // a path written on Windows (back slashes) names the same file everywhere
  const rel = toPosix(path.relative(root, path.resolve(root, p.trim().replace(/\\/g, '/'))));
  if (!rel || !isInsideRel(rel, path.posix) || !existsSync(path.join(root, rel))) return null;
  let st;
  try {
    st = lstatSync(path.join(root, rel));
  } catch {
    return null;
  }
  if (st.isSymbolicLink() || !(st.isFile() || st.isDirectory())) return null;
  return { rel, dir: st.isDirectory(), kind: sourceKind(rel, st.isDirectory()) };
}

/** The bytes of a file or a folder (links not followed), counting stops once past `limit`. */
function sizeOf(abs: string, limit: number): number {
  const st = lstatSync(abs);
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const name of readdirSync(abs)) {
    total += sizeOf(path.join(abs, name), limit - total);
    if (total > limit) break;
  }
  return total;
}

/**
 * images/: every lead (the images at the top of the target art folder), then the source each target cites: an image,
 * or for a subject any file or folder (a model, a sound, an animation, a frame folder), copied as it is. A subject
 * source, and any source that is not an image (it cannot be compared with a capture), marks its target `subject`.
 */
function copyImages(root: string, outDir: string, targets: Target[], notes: string[]) {
  const artDir = targetArtDir(root);
  const art = path.join(root, artDir);
  const list: Array<{ file: string; from: string; kind: string; type: string; folder?: boolean; state?: string }> = [];
  const seen = new Map<string, string | null>();
  const left: string[] = [];
  const add = (src: { rel: string; dir: boolean; kind: string }, kind: string, state: string | null = null) => {
    const { rel, dir } = src;
    if (seen.has(rel)) return seen.get(rel);
    const inArt = rel.startsWith(`${artDir}/`);
    let to = inArt ? `images/${rel.slice(artDir.length + 1)}` : `images/cited/${path.posix.basename(rel)}`;
    for (let k = 2; list.some((x) => x.file === to); k += 1) to = `images/cited/${k}-${path.posix.basename(rel)}`;
    if (list.length >= MAX_IMAGES) {
      seen.set(rel, null);
      left.push(rel);
      return null;
    }
    const from = path.join(root, rel);
    if (sizeOf(from, MAX_COPY_BYTES) > MAX_COPY_BYTES) {
      notes.push(`${rel}: over ${MAX_COPY_BYTES / 1024 / 1024} MB, not copied: open it where it is`);
      seen.set(rel, null);
      return null;
    }
    mkdirSync(path.dirname(path.join(outDir, to)), { recursive: true });
    if (dir) cpSync(from, path.join(outDir, to), { recursive: true });
    else copyFileSync(from, path.join(outDir, to));
    list.push({ file: to, from: rel, kind, type: src.kind, ...(dir ? { folder: true } : {}), ...(state ? { state } : {}) });
    seen.set(rel, to);
    return to;
  };
  const leads = existsSync(art) ? readdirSync(art, { withFileTypes: true }).filter((d) => d.isFile() && IMAGE_RE.test(d.name)).map((d) => d.name).sort() : [];
  for (const f of leads) add({ rel: `${artDir}/${f}`, dir: false, kind: 'image' }, 'lead', path.parse(f).name);
  const byTarget = new Map();
  // cited sources that do not resolve, by the path as shown (one line, clipped): one note per path names its targets
  const unresolved = new Map();
  for (const t of targets) {
    const src = projectSource(root, t.source?.image);
    if (!src) {
      if (typeof t.source?.image === 'string' && t.source.image.trim()) {
        const shown = clipText(t.source.image, MAX_SOURCE_SHOWN);
        unresolved.set(shown, [...(unresolved.get(shown) ?? []), t.id]);
      }
      continue;
    }
    const { rel } = src;
    const where = rel.startsWith(`${artDir}/subjects/`) ? 'subject' : rel.startsWith(`${artDir}/alternates/`) ? 'alternate' : rel.startsWith(`${artDir}/`) && !rel.slice(artDir.length + 1).includes('/') ? 'lead' : 'cited';
    byTarget.set(t.id, { file: add(src, where), subject: where === 'subject' || src.kind !== 'image', kind: src.kind, from: rel });
  }
  for (const [shown, ids] of unresolved) {
    const one = ids.length === 1;
    const named = ids.length > MAX_IDS_NAMED ? `${ids.slice(0, MAX_IDS_NAMED).join(', ')} and ${ids.length - MAX_IDS_NAMED} more` : ids.join(', ');
    notes.push(`${named}: ${one ? 'its' : 'their'} source ${shown} is not a file or folder inside the project (or is a link): not copied, and ${one ? 'the target is scored as a state-frame target' : 'the targets are scored as state-frame targets'}`);
  }
  if (left.length) notes.push(`images: the first ${MAX_IMAGES} copied; ${left.length} more left out (open them where targets.json source.image says, or in ${artDir}/)`);
  return { images: list, byTarget };
}

/** The state leads compared with a capture: the PNGs at the top of the target art folder. */
function pngLeads(root: string): string[] {
  const art = path.join(root, targetArtDir(root));
  return existsSync(art) ? readdirSync(art, { withFileTypes: true }).filter((d) => d.isFile() && /\.png$/i.test(d.name)).map((d) => d.name).sort() : [];
}
/** A picture's width and height, from its first bytes. */
const sizeOfPicture = (file: string) => imageInfo(readFileSync(file));

/** captures/: the capture set's shots, at most MAX_CAPTURES: the sizes nearest in shape to a lead first (makeComparisons), then the look size. */
function copyCaptures(root: string, outDir: string, shots: ReadonlyArray<{ file: string; name: string; kind: string; size: unknown; what?: unknown; state?: unknown }>, notes: string[]) {
  const look = (size: unknown) => {
    const i = LOOK_SIZES.indexOf(size);
    return i < 0 ? LOOK_SIZES.length : i;
  };
  const sizes = [...new Map(shots.map((s) => [s.size, s])).values()].sort((a, b) => look(a.size) - look(b.size));
  const shapes = new Map(sizes.map((s) => [s, sizeOfPicture(s.file)]));
  const near = sizes.length ? new Set(pngLeads(root).slice(0, MAX_COMPARE).map((f) => byShape(sizeOfPicture(path.join(root, targetArtDir(root), f)), sizes, (s) => shapes.get(s)!)[0].size)) : new Set();
  const rank = (s: (typeof shots)[number]) => (near.has(s.size) ? 0 : LOOK_SIZES.length + 1) + look(s.size);
  const order = [...shots].sort((a, b) => rank(a) - rank(b));
  if (order.length > MAX_CAPTURES) notes.push(`captures: the first ${MAX_CAPTURES} of ${order.length} copied (the size nearest to the targets' shape first)`);
  const out: Array<{ file: string; kind: string; size: unknown; what: unknown; state?: unknown }> = [];
  for (const s of order.slice(0, MAX_CAPTURES)) {
    let name = `${s.name}.png`;
    for (let k = 2; out.some((x) => x.file === `captures/${name}`); k += 1) name = `${s.name}-${k}.png`;
    try {
      copyFileSync(s.file, path.join(outDir, 'captures', name));
    } catch (err) {
      notes.push(`capture ${path.basename(s.file)}: not copied (${String(errorMessage(err) ?? err).split('\n')[0]})`);
      continue;
    }
    out.push({ file: `captures/${name}`, kind: s.kind, size: s.size, what: s.what ?? null, ...(s.state ? { state: s.state } : {}) });
  }
  return out;
}

/** The most motion strips a targets packet copies (motion/), the opening's first. */
export const MAX_MOTION = 12;
/** Categories whose targets move: judged from motion strips and frame diffs, not from stills alone. */
export const MOVING_CATEGORIES: readonly string[] = Object.freeze(['animation', 'vfx', 'characters', 'creatures']);

/** A target that moves: a moving category, an animation or video source, or a hero element (water, fire, smoke). */
export function isMovingTarget(t: { category?: unknown; kind?: unknown; hero?: unknown }): boolean {
  return (typeof t.category === 'string' && MOVING_CATEGORIES.includes(t.category)) || t.kind === 'animation' || t.kind === 'video' || Boolean(t.hero);
}

/** motion/: the capture set's motion strips (a critic packet's), at most MAX_MOTION, as the brief and packet.json list them. */
function copyMotion(outDir: string, strips: MotionStripRef[], notes: string[]): MotionStripRef[] {
  if (!strips.length) return [];
  mkdirSync(path.join(outDir, 'motion'), { recursive: true });
  if (strips.length > MAX_MOTION) notes.push(`motion: the first ${MAX_MOTION} of ${strips.length} strips copied`);
  const out: MotionStripRef[] = [];
  for (const s of strips.slice(0, MAX_MOTION)) {
    let name = path.basename(s.file);
    for (let k = 2; out.some((x) => x.file === `motion/${name}`); k += 1) name = `${path.basename(s.file, '.png')}-${k}.png`;
    try {
      copyFileSync(s.file, path.join(outDir, 'motion', name));
    } catch (err) {
      notes.push(`motion strip ${path.basename(s.file)}: not copied (${String(err instanceof Error ? err.message : err).split('\n')[0]})`);
      continue;
    }
    out.push({ ...s, file: `motion/${name}` });
  }
  return out;
}

/** Pixels a brightness read samples at most (an even grid over the frame). */
const BRIGHTNESS_SAMPLES = 40_000;
/**
 * How far (0-1) a play shot's mean brightness may sit from the median of its size's play and mid-run shots before it
 * reads as a flash or a fade, not as the game's look (a lost-life white flash: 0.46 against 0.10).
 */
export const BRIGHTNESS_OUTLIER = 0.2;

/** A PNG's mean brightness 0-1 (Rec. 601 luma over an even grid of pixels), or null when it does not read. */
export function meanBrightness(file: string): number | null {
  let img: ReturnType<typeof decodePng>;
  try {
    img = decodePng(readFileSync(file));
  } catch {
    return null;
  }
  const n = img.width * img.height;
  if (!n) return null;
  const step = Math.max(1, Math.floor(n / BRIGHTNESS_SAMPLES));
  let sum = 0;
  let k = 0;
  for (let p = 0; p < n; p += step, k++) {
    const i = p * 4;
    sum += (0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]) / 255;
  }
  return k ? Math.round((sum / k) * 1000) / 1000 : null;
}

/**
 * The capture a lead with no state of its own is compared with, at one size: the `play` capture first, then the mid-run
 * frames (kind `frame`) latest first, never the title or a key state, and never a brightness outlier (with three or more
 * such shots, one more than BRIGHTNESS_OUTLIER from their median: a flash or a fade caught mid-frame). With none of
 * those, the last capture as before. `skipped`: the outliers passed over, each with its brightness and the median.
 */
export function playCapture<T extends { kind: string }>(at: readonly T[], brightness: (c: T) => number | null): { pick: T | null; skipped: Array<{ capture: T; brightness: number; median: number }> } {
  const play = at.filter((c) => c.kind === 'play');
  const frames = at.filter((c) => c.kind === 'frame').reverse();
  const order = [...play, ...frames];
  if (!order.length) return { pick: at.at(-1) ?? null, skipped: [] };
  const read = order.map((c) => ({ capture: c, brightness: brightness(c) }));
  const known = read.map((r) => r.brightness).filter((b): b is number => b !== null).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor((known.length - 1) / 2)] : null;
  const skipped: Array<{ capture: T; brightness: number; median: number }> = [];
  for (const r of read) {
    if (median !== null && known.length >= 3 && r.brightness !== null && Math.abs(r.brightness - median) > BRIGHTNESS_OUTLIER) {
      skipped.push({ capture: r.capture, brightness: r.brightness, median });
      continue;
    }
    return { pick: r.capture, skipped };
  }
  // every shot an outlier cannot be: the median one is in range; keep the first as before
  return { pick: order[0], skipped: [] };
}

/**
 * compare/: each state lead (pngLeads) against the capture of its state at the size nearest to it in shape (byShape: a
 * wider or narrower picture shows gaps that are none; with none of its shape the sheet and the brief say so), picked by
 * compare.mts leadCapture: a title-* lead against the title capture, a lead named like a captured key
 * state against that state, every other lead against the play capture (playCapture: by kind, a mid-run shot, never a
 * brightness outlier such as a flash; one passed over is named in a note and on the comparison's brief line). Subject
 * images are never compared. `drawnOn`: the captures' renderer, named below each sheet.
 */
function makeComparisons(root: string, outDir: string, captures: ReturnType<typeof copyCaptures>, notes: string[], drawnOn: string | null) {
  const artDir = targetArtDir(root);
  const art = path.join(root, artDir);
  const leads = pngLeads(root);
  if (!leads.length || !captures.length) return [];
  if (leads.length > MAX_COMPARE) notes.push(`${leads.length} state leads; compared the first ${MAX_COMPARE}`);
  const out = [];
  // art/direction.md's reserved signals: each comparison holds their shares and the strong-colour share
  const accents = directionAccents(root)?.signals ?? [];
  // the captures by size, each with its shape and its play capture: by kind, never a flash or fade caught mid-frame (a
  // brightness outlier), said when one is passed over
  const sizes = [...new Set(captures.map((c) => c.size))].map((size) => {
    const at = captures.filter((c) => c.size === size);
    const { width, height } = sizeOfPicture(path.join(outDir, at[0].file));
    const play = playCapture(at, (c) => meanBrightness(path.join(outDir, c.file)));
    const passedOver = play.skipped.length && play.pick
      ? `not ${play.skipped.map((s) => `${s.capture.file} (brightness ${s.brightness} against ${s.median}, the median of the play shots: a flash or a fade)`).join(', ')}`
      : null;
    return { size, at, width, height, play, passedOver };
  });
  const said = new Set<unknown>();
  for (const f of leads.slice(0, MAX_COMPARE)) {
    const state = path.parse(f).name;
    const lead = sizeOfPicture(path.join(art, f));
    const near = byShape(lead, sizes, (s) => s);
    const states = (at: typeof captures) => at.flatMap((c): Array<[string, typeof c]> => (c.kind === 'state' && typeof c.state === 'string' ? [[c.state, c]] : []));
    // its own screen (the title, its key state) at the nearest size that has it, else play at the nearest
    const from = near.find((s) => leadCapture(state, { title: s.at.find((c) => c.kind === 'title'), states: states(s.at) })) ?? near[0];
    const pick = leadCapture(state, { title: from.at.find((c) => c.kind === 'title'), play: from.play.pick, states: states(from.at) });
    if (!pick) {
      notes.push(`compare ${f}: no title capture at ${sizes.map((s) => s.size).join(', ')} to compare it with`);
      continue;
    }
    const passedOver = pick === from.play.pick ? from.passedOver : null;
    if (passedOver && !said.has(from.size)) notes.push(`compare: the play capture is ${pick.file}, ${passedOver}`);
    if (passedOver) said.add(from.size);
    const shape = shapeNote(lead, from);
    try {
      const res = compareFiles(path.join(outDir, pick.file), path.join(art, f), { root, accents });
      const sheet = `compare/${path.posix.basename(pick.file, '.png')}-vs-${f}`;
      const under = [shape, drawnOn && `capture drawn on ${drawnOn}`].filter((s): s is string => Boolean(s));
      writeFileSync(path.join(outDir, sheet), under.length ? encodePng(under.reduce<ReturnType<typeof withNote>>((img, text) => withNote(img, text), decodePng(res.png))) : res.png);
      out.push({ state, target: `${artDir}/${f}`, capture: pick.file, sheet, axes: res.axes, paletteDistance: res.paletteDistance, regions: res.regions?.flagged ?? [], accents: accentChecks(res), ...(passedOver ? { passedOver } : {}), ...(shape ? { shape } : {}) });
    } catch (err) {
      notes.push(`compare ${f}: ${String(errorMessage(err) ?? err).split('\n')[0]}`);
    }
  }
  return out;
}

/** The packet targetsPacket makes (and writes to packet.json). */
export type TargetsPacket = Awaited<ReturnType<typeof targetsPacket>>;

/**
 * The test seams of targetsPacket: HEAD's commit and time, the newest uncommitted game change, the capture-set finders,
 * the game run, the frame-time report, the game run's wait for the browser, the machine's graphics card.
 */
type TargetsPacketDeps = { head?: (root: string) => ReturnType<typeof headOf>; gameChangedAt?: typeof gameChangedAt; criticCaptureSet?: typeof criticCaptureSet; playtestCaptureSet?: typeof playtestCaptureSet; runGame?: typeof runGame; hitch?: (root: string) => ReturnType<typeof packetHitch>; browserWait?: BrowserWaitSeams; card?: typeof cardHere };

/**
 * Make the packet.
 * @param root the project root
 *   `rescore` (`latest` or the latest pass's number): the packet scores targets that pass missed, so its scores join
 *   that pass (packet.json rescoreOf; the score command gets --pass <n>)
 *   `say`: the lines of the game run's wait for the browser (pickCaptures), before the check folder is made, so a
 *   refusal after the wait leaves none
 *   test seams: HEAD's commit and time, the newest uncommitted game change, the capture-set finders, the game run
 */
export async function targetsPacket(root: string, { scope, milestone = null, ids = [], rescore = null, env = process.env, now = new Date(), say }: { scope?: string; milestone?: string | null; ids?: string[]; rescore?: string | number | null; env?: Record<string, string | undefined>; now?: Date; say?: (line: string) => void } = {}, deps: TargetsPacketDeps = {}) {
  if (scope !== undefined && scope !== null && !PASS_SCOPES.includes(scope)) throw fail(`--scope must be one of ${PASS_SCOPES.join(', ')}`, 'targets-packet');
  if (ids.length && milestone) throw fail('give --ids or --milestone, not both', 'targets-packet');
  const read = readTargets(root);
  if (!read.ok) throw fail(`${TARGETS_FILE} is invalid: ${read.problems.slice(0, 3).join('; ')}`, 'targets-invalid', 'fix the file by hand (or restore it from git), then run pixelriver targets list');
  if (!read.data || !read.data.targets.some((t) => t.state === 'accepted')) throw fail('there are no accepted Game Targets to check', 'targets-packet', 'lock the chosen images (pixelriver targets lock), then add the list (pixelriver targets add)');
  const sel = selectTargets(root, read.data, { ids, milestone });
  const rescoreOf = rescorePass(read.data, rescore);
  const notes = [];
  const left = sel.targets.slice(MAX_PACKET_TARGETS).map((t) => t.id);
  const targets = sel.targets.slice(0, MAX_PACKET_TARGETS);
  if (left.length) notes.push(`${sel.targets.length} targets in scope: this packet holds the first ${MAX_PACKET_TARGETS}; score the other ${left.length} in a second packet (--ids, listed in packet.json left)`);
  // the captures first: a game run that waits for the browser and is refused leaves no check folder
  const picked = await pickCaptures(root, { env, deps, now, say });
  const drawnOn = picked.set.renderer ? rendererName(picked.set.renderer) : null;
  // captures that show no game are no evidence: refused before a check folder holds them. A playtest run's shots are one
  // group (its first is taken as the page loads); a critic packet's are its title, its play and each key state
  const key = judgeKeyPictures(picked.set.shots.map((s) => ({ name: s.name, size: String(s.size), group: picked.set.from !== 'critic' ? 'run' : s.kind === 'state' ? `state ${'state' in s ? String(s.state) : ''}` : s.kind === 'title' ? 'title' : 'play', fault: pictureFault(s.file) })));
  if (key.refused.length) throw noGameRefusal('pixelriver targets packet', key.refused, { where: picked.set.dir ?? '.pixelriver', renderer: drawnOn ?? 'a renderer the run did not record', leaveOut: 'captures of an older build: run pixelriver playtest . --sizes auto first' });
  for (const w of key.warned) notes.push(`${w}: judge from the other captures`);
  ensureLocalDir(root);
  const n = nextCheck(root);
  const outDir = path.join(root, CHECKS_DIR, `check-${n}`);
  for (const d of ['images', 'captures', 'compare']) mkdirSync(path.join(outDir, d), { recursive: true });

  const { images, byTarget } = copyImages(root, outDir, targets, notes);
  const captures = copyCaptures(root, outDir, picked.set.shots, notes);
  if (picked.set.from === 'none') notes.push(`no captures: ${picked.reason}; the scorers capture what they need (pixelriver playtest . --sizes auto, pixelriver scenario run)`);
  // motion: the critic packet's strips, for the targets that move (isMovingTarget, below)
  const motion = copyMotion(outDir, 'motion' in picked.set && Array.isArray(picked.set.motion) ? picked.set.motion : [], notes);
  const motionNote = (moving: readonly unknown[]) => notes.push(`moving targets (${moving.slice(0, MAX_IDS_NAMED).join(', ')}${moving.length > MAX_IDS_NAMED ? ', …' : ''}): no motion strips here (${picked.set.from === 'critic' ? 'the critic packet took none' : 'the captures are stills'}): take two or more frames of the moment (pixelriver playtest script with screenshot steps, or pixelriver critic packet, which takes strips) and lay them side by side with pixelriver diff <a.png> <b.png>`);
  const comparisons = makeComparisons(root, outDir, captures, notes, drawnOn);

  // Technique rules belong in the packet. The host applies caps and compares prior judgements after submission.
  const scenes = (() => {
    const r = readScenes(root);
    return r.ok ? r.data : null;
  })();
  const heroOf = (t: Target) => {
    const h = scenes ? heroOfTarget(scenes, t) : null;
    if (!h) return null;
    return { scene: h.scene, region: h.region.name, techniques: [...h.region.hero.techniques], caps: { absent: HERO_CAPS.absent, partial: HERO_CAPS.partial } };
  };
  const rows = targets.map((t) => {
    const img = byTarget.get(t.id);
    const hero = heroOf(t);
    return {
      id: t.id,
      category: t.category,
      statement: t.statement,
      importance: t.importance,
      source: t.source,
      tasks: t.tasks,
      image: img?.file ?? null,
      kind: img?.kind ?? null,
      subject: Boolean(img?.subject),
      // the builder's own design choice (source kind decision): scored as followed or not, kept out of the target score
      ...(isAgentChoice(t) ? { agentChoice: true } : {}),
      ...(hero ? { hero } : {}),
    };
  });
  const moving = rows.filter(isMovingTarget).map((t) => t.id);
  if (moving.length && !motion.length) motionNote(moving);
  writeFileSync(path.join(outDir, 'targets.json'), `${JSON.stringify(rows, null, 2)}\n`);
  const byCategory: Record<string, number> = {};
  for (const t of rows) byCategory[t.category] = (byCategory[t.category] ?? 0) + 1;
  const scenarios = (readLatest(root)?.results ?? []).map((r) => ({ name: r.name, status: r.status })).slice(0, 30);
  // performance targets are scored from frame times: the newest pixelriver perf hitch report (critic-packet.mts
  // packetHitch), stale once a game file changed after it; none, or a stale one, is said before the scorers start
  const perfIds = rows.filter((t) => t.category === 'performance').map((t) => t.id);
  const hitch = perfIds.length ? (deps.hitch ? deps.hitch(root) : packetHitch(root)) : null;
  const hitchWhy = !hitch ? 'no frame-time report' : hitch.stale ? `the newest frame-time report (${hitch.file}) is older than the last game change` : hitch.unplayed?.length ? `the newest frame-time report (${hitch.file}) is a --prod run that did not play the hitch scenarios (${hitch.unplayed.join(', ')})` : null;
  if (perfIds.length && hitchWhy) notes.push(`performance targets (${perfIds.join(', ')}): ${hitchWhy}: run pixelriver perf hitch on this build before the scorers start (or the scorer runs it), and cite its hitch.json as perf:<path>`);
  const packet = {
    judging: FRESH_JUDGE,
    n,
    at: now.toISOString(),
    scope: scope ?? sel.scope,
    milestone: sel.milestone,
    rescoreOf,
    ids: rows.map((t) => t.id),
    counts: { targets: rows.length, byCategory, images: images.length, captures: captures.length, comparisons: comparisons.length, motion: motion.length },
    // the motion strips copied from the critic packet (motion/), and the targets that move
    motion,
    moving,
    commit: picked.head ? { commit: picked.head.commit, dirty: picked.head.dirty ?? null } : null,
    captures: { from: picked.set.from, dir: picked.set.dir, at: picked.set.at ? new Date(picked.set.at).toISOString() : null, why: picked.reason, renderer: drawnOn, files: captures },
    // what drew the captures, as a critic packet says it: a blind pick never pairs two renderers (blind-pick.mts)
    renderer: picked.set.renderer,
    images,
    comparisons,
    scenarios,
    ...(perfIds.length ? { perf: { ids: perfIds, hitch } } : {}),
    left,
    notes,
    outDir,
    scoresFile: toPosix(path.join(CHECKS_DIR, `check-${n}`, 'scores.json')),
  };
  writeFileSync(path.join(outDir, 'packet.json'), `${JSON.stringify(packet, null, 2)}\n`);
  writeFileSync(path.join(outDir, 'brief.md'), briefMarkdown(packet, rows));
  return packet;
}

/**
 * The pass a rescore packet's scores join: `latest` (or that pass's number) names the latest pass; anything else is
 * refused, as pixelriver targets score --pass refuses it. Null when the packet is not a rescore.
 */
export function rescorePass(data: TargetsData | null, rescore: unknown) {
  if (rescore === null || rescore === undefined || rescore === false) return null;
  // the latest target check pass (a scene round's pass since is no point of the trend: pixelriver targets score --pass skips it too)
  const latest = trendPasses(data).at(-1)?.n ?? null;
  if (latest === null) throw fail('--rescore: there is no target check pass yet to add scores to', 'targets-packet', 'leave out --rescore: the first check makes the first pass');
  const raw = String(rescore).trim().toLowerCase();
  const n = raw === 'latest' ? latest : /^\d{1,4}$/.test(raw) ? Number(raw) : NaN;
  if (n !== latest) throw fail(`--rescore ${clipText(rescore, 20)}: scores can only join the latest pass (${latest})`, 'targets-packet', `--rescore latest (or ${latest})`);
  return latest;
}

/** The score command for a packet: --pass <n> for a rescore, so its scores join the pass that missed them. */
export const scoreCommand = (p: TargetsPacket, file: string = '<merged.json>') => `pixelriver targets score ${file} --by "<who scored>" --scope ${p.scope}${p.rescoreOf ? ` --pass ${p.rescoreOf}` : ''}`;

/** How a scorer judges a subject source that is not an image, by its kind. */
const JUDGE_KIND: Readonly<Record<string, string>> = Object.freeze({
  model: 'a model (.glb): `pixelriver model check <file>` gives its measurements (height, faces, clips); judge its shape, proportions and colours in the captures where it appears',
  audio: 'a sound: `pixelriver listen <file> --prompt "<the target\'s statement>"` and `pixelriver audio levels <file>`; you cannot hear, so score from what they report',
  animation: 'an animation (a GIF or a frame folder): `pixelriver sheet <out.png> <folder or frames>` lays its frames side by side; judge the motion from that sheet and the captures',
  video: 'a video: judge it from the captures of the moment it shows (`pixelriver playtest`, `pixelriver scenario run`)',
  file: 'another file: open it and judge what it says against the statement',
});

/** A row of the packet's targets.json (targetsPacket's rows), as briefMarkdown reads it. */
type BriefRow = Pick<Target, 'id' | 'category' | 'statement' | 'importance'> & {
  kind: string | null;
  subject: boolean;
  agentChoice?: boolean;
  hero?: { scene: string; region: string; techniques: readonly string[]; caps: { absent: number; partial: number } };
};

/** brief.md: what is in the packet, how to score, the output format, and that the scorer did not build the game. */
export function briefMarkdown(p: TargetsPacket, rows: BriefRow[]) {
  const rel = `${toPosix(CHECKS_DIR)}/check-${p.n}`;
  const cats = Object.entries(p.counts.byCategory).sort(([a], [b]) => {
    const ia = CATEGORIES.indexOf(a);
    const ib = CATEGORIES.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const from = {
    critic: `reused from the critic packet \`${p.captures.dir}/\` (made after HEAD's commit)`,
    playtest: `reused from the playtest run \`${p.captures.dir}/\` (made after HEAD's commit)`,
    run: `from a fresh \`pixelriver playtest . --sizes auto\` run (\`${p.captures.dir}/\`)`,
    none: 'none: the game did not run here; capture what you need yourself',
  }[p.captures.from];
  // a fixed example (references/game-targets.md §8), so its gap never reads as a verdict on a real target
  const example = [
    { id: 'GT-chars-01', score: 8.5, evidence: [`compare:${rel}/${p.comparisons[0]?.sheet ?? 'compare/play-vs-play.png'}`, `capture:${rel}/${p.captures.files[0]?.file ?? 'captures/shot-4-desktop.png'}`], gap: 'the hero reads 1/13 of the frame\'s height, not 1/10' },
    { id: 'GT-ui-02', score: 10, evidence: ['scenario:hud-letters'] },
  ];
  const lines = [
    `# Target check ${p.n}: ${p.scope}${p.milestone ? ` (${p.milestone})` : ''}`,
    '',
    `Made by \`pixelriver targets packet\` at ${p.at}${p.commit ? ` from commit ${p.commit.commit.slice(0, 7)}${p.commit.dirty ? ' with uncommitted changes' : ''}` : ''}.`,
    '',
    ...(p.rescoreOf ? [`This packet scores targets that pass ${p.rescoreOf} missed: the scores join pass ${p.rescoreOf}.`, ''] : []),
    FRESH_JUDGE.instructions,
    '**You did not build this game.** Judge only what the target images, the captures and the running game show, as someone who sees it for the first time. Never edit the game, the wiki or `pixelriver/targets/game-targets.json`; write only your scores file.',
    '',
    '## In this folder',
    '',
    `- \`targets.json\`: the ${p.counts.targets} accepted targets to score (${cats.map(([c, k]) => `${c} ${k}`).join(', ')}): id, category, the checkable statement, importance (1 nice, 2 important, 3 essential), source (the image and the mark, note, spec line or measurement it came from; kind \`decision\`: the builder's own choice), the plan tasks, \`image\` (its source in \`images/\`: an image, or for a subject any file or folder), \`kind\` (image, model, audio, animation, video or file) and \`subject\` (true: a subject target, judged by eye or ear, never by \`pixelriver compare\`).`,
    `- \`images/\`: the locked lead image of each game state (\`images/<state>.png\`), and the alternate images and subject sources (images, models, sounds, animations, frame folders) the targets cite (${p.counts.images} in all).`,
    `- \`captures/\`: ${count(p.counts.captures, 'capture')} of the current build, ${from}${p.captures.renderer ? `, drawn on ${p.captures.renderer}` : ''}.`,
    ...(p.motion?.length ? [`- \`motion/\`: ${count(p.motion.length, 'motion strip')} from the critic packet (frames in order, then a difference tile: pink marks what changed): ${p.motion.map((m: MotionStripRef) => `\`${m.file}\` ${m.what}${m.size ? ` (${m.size})` : ''}${m.still ? ': still' : typeof m.share === 'number' ? `: ${Math.round(m.share * 1000) / 10}% changes` : ''}`).join('; ')}.`] : []),
    ...p.comparisons.map((c) => `- \`${c.sheet}\`: the capture \`${c.capture}\` (left${c.passedOver ? `; the play capture, ${c.passedOver}` : ''}) against the \`${c.state}\` lead (right)${c.shape ? `; ${c.shape}` : ''}; palette distance ${c.paletteDistance}; ${c.axes.map((x) => `${x.axis} ${x.gap >= 0 ? '+' : ''}${x.gap}`).join(', ')}${c.regions.length ? `; busy in the lead, empty here: ${c.regions.join(', ')}` : ''}${c.accents ? `; ${accentBrief(c.accents)}` : ''}`),
    '- `packet.json`: the scope, the ids, where the captures came from, notes.',
    ...(p.scenarios.length ? [`- Scenario results (\`.pixelriver/scenarios/latest/report.json\`, cite \`scenario:<name>\`): ${p.scenarios.map((s) => `${s.name} ${s.status}`).join(', ')}.`] : []),
    ...(p.notes.length ? ['', '## Notes', '', ...p.notes.map((x) => `- ${x}`)] : []),
    '',
    '## How to score',
    '',
    `- Score every target in \`targets.json\` (or only the ids your prompt gives) from 0.0 to 10.0 with one decimal: ${SCALE_WORDS}.`,
    `- Every score cites at least one typed evidence entry: ${SCORE_EVIDENCE.map((k) => `\`${k}:\``).join(', ')}, followed by a project-relative path or name (\`capture:${rel}/captures/<file>\`, \`compare:${rel}/compare/<file>\`, \`image:pixelriver/wiki/art/targets/subjects/<slug>/<file>\`, \`scenario:<name>\`).`,
    '- Below 10, a `gap` line: one sentence (at most 300 characters) on what is still off, measurable where it can be ("the frog reads 1/13 of the frame\'s height, not 1/10"), never "could be better".',
    `- State-frame targets (art style, palette, lighting, camera, composition, environments, UI layout and the like): score them on the grading axes (${GRADING_AXES.join(', ')}) from the compare sheets and the captures. A palette or colour target is scored on its reserved accents and strong colour too, not on palette distance alone: an accent the lead holds and the capture has lost (\`reserved accents gone\` above) is a palette gap however close the distance reads. A state the captures miss: capture it yourself (\`pixelriver playtest . --sizes auto\`, \`pixelriver scenario run <name>\`), then \`pixelriver compare <capture> <lead>\`, and cite what that wrote.`,
    '- Subject targets (`subject: true`: a character, level, UI screen, sound or effect from a subject review): judge them by eye against the subject image (`image:`), never with `pixelriver compare`. A subject that is not an image: cite it as `image:<its path>` beside what you checked, and say in the gap what you saw or heard.',
    ...[...new Set(rows.filter((t) => t.subject && t.kind && t.kind !== 'image').map((t) => t.kind))].map((k) => `  - ${JUDGE_KIND[k!]}.`),
    '- Gameplay, mechanics, animation and audio targets: from scenario results, a playtest you run, or the measured numbers; a target nothing shows scores 0 with the gap "not seen in any capture or run".',
    ...(p.moving?.length ? [`- Targets that move (${p.moving.map((id) => `\`${id}\``).join(', ')}: animation, VFX, characters, creatures, hero elements): a still cannot show motion, so never score flicker, a cycle or a flash from one capture. Judge it in the strips under \`motion/\`${p.motion?.length ? '' : ' (none in this packet)'}, or take two or more frames of the moment yourself (\`pixelriver playtest script <steps.json> --preview\` with screenshot steps a few frames apart) and lay them side by side: \`pixelriver diff <a.png> <b.png> [more]\` writes the strip with a difference tile and the share that changes; cite what it wrote as \`capture:<its path>\`.`] : []),
    ...(p.perf ? [`- Performance targets (${p.perf.ids.map((id) => `\`${id}\``).join(', ')}): a frame rate, hitches or load time are measured by \`pixelriver perf hitch\` (frame times in the game's own loop, a cold browser; its \`hitch.json\`), never scored from the absence of errors or from reading code. Playtest reports hold no frame rate. Cite the report as \`perf:<its hitch.json path>\`. ${p.perf.hitch && !p.perf.hitch.stale ? 'The newest report:' : 'No current report: run `pixelriver perf hitch` (`--prod` times only boot, the title and Play of the production build; hitch scenarios run on the default preview build) and read its hitch.json first. The newest report, if any:'}`, `  ${packetHitchLine(p.perf.hitch).replace(/^- /, '')}`] : []),
    '- Score what the build shows now, not what the code or the plan says it should do. Use only the packet and current evidence, never the score history.',
    "- Score the look against the locked picture, not against the statement's words alone: the statement says what to look at; the picture in `images/` is the bar. Your scores are the look verdict: nothing else stops look work, so be strict. Matching an offline render pixel for pixel is not the goal, but bare surfaces, flat light, missing contact shadows, repeated textures, empty distance and still scenery are gaps, and a target with one of them in what it covers scores below 8. Where a statement's size, share or colour differs from what the picture shows (the hero \"about 56 px tall\" where the picture's hero is a fifth of the frame), score the capture against the picture and name the difference in the gap.",
    ...(rows.some(isAgentChoice) ? ["- Targets marked BUILDER'S CHOICE (`agentChoice: true`, source kind `decision`) restate a design choice the builder made, not something the creator's picture or spec settles: score only whether the build follows it. They are kept out of the weighted score and the aim, so a high score there never stands for matching the picture."] : []),
    ...(rows.some((t: { hero?: unknown }) => t.hero) ? [`- Hero element targets (\`hero\` in \`targets.json\`: water, fire, smoke, hair and the like, judged by technique): score at most ${HERO_CAPS.absent} while any listed technique is absent and at most ${HERO_CAPS.partial} while one is partial. Give each technique's status in the score, \`"techniques": { "<technique>": "present|partial|absent" }\` (one you cannot see is absent). \`pixelriver targets score\` records a score over its cap at the cap.`] : []),
    '',
    '## Output',
    '',
    'A JSON list, exactly as `pixelriver targets score` reads it: one object per target with `id`, `score`, `evidence` (a list) and, below 10, `gap` (a hero target also `techniques`). Rewrite the whole file after each score so it always parses. Your prompt names your scores file (when it names none: `scores.json` in this folder).',
    '',
    '```json',
    JSON.stringify(example, null, 2),
    '```',
    '',
    `The builder records it: \`${scoreCommand(p, '<scores file>')}\`.`,
    '',
    '## The targets',
    '',
    ...rows.map((t) => `- \`${t.id}\` [${t.category}, importance ${t.importance}${t.agentChoice ? ", BUILDER'S CHOICE" : ''}${t.subject ? `, subject${t.kind && t.kind !== 'image' ? `: ${t.kind}` : ''}` : ''}]: ${clipText(t.statement, 240)}${t.hero ? ` HERO (${t.hero.scene}/${t.hero.region}, judge in its close-up strip: pixelriver scene packet ${t.hero.scene}): at most ${t.hero.caps.absent} while any of ${t.hero.techniques.join(', ')} is absent, at most ${t.hero.caps.partial} while one is partial` : ''}`),
    '',
  ];
  return lines.join('\n');
}

/** One-screen text for the packet, ending with the next step. */
export function formatTargetsPacket(p: TargetsPacket, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const cats = Object.entries(p.counts.byCategory).map(([c, k]) => `${c} ${k}`).join(', ');
  const lines = [`Target check packet ${p.n} -> ${rel(p.outDir)} (${p.scope}${p.milestone ? ` ${p.milestone}` : ''}${p.rescoreOf ? `, rescoring pass ${p.rescoreOf}` : ''}): ${count(p.counts.targets, 'target')}: ${cats}.`];
  lines.push(`captures: ${p.captures.from === 'none' ? 'none' : `${p.counts.captures} from ${p.captures.dir}${p.captures.renderer ? `, drawn on ${p.captures.renderer}` : ''}`}: ${p.captures.why}`);
  if (p.counts.motion) lines.push(`motion strips: ${p.counts.motion} in motion/ (from the critic packet)`);
  lines.push(`images: ${p.counts.images}; compare sheets: ${p.counts.comparisons}${p.comparisons.length ? ` (${p.comparisons.map((c) => c.state).join(', ')})` : ''}`);
  for (const n of p.notes) lines.push(`note: ${n}`);
  const abs = toPosix(p.outDir);
  lines.push(FRESH_JUDGE.instructions);
  lines.push(`Next: run /pixelriver:target-check with { "packet": "${abs}" } (Claude Code), then its recordCommand with the run's output file; or hand brief.md and the folder to 1-3 fresh scorers (claude -p, codex exec), each writing a JSON scores file; merge them into one list, then: ${scoreCommand(p)}`);
  return lines.join('\n');
}
