// `pixelriver status [--full | --line | --tasklist] [--json]`
// About a dozen lines, the conclusion first: where the game stands, a pause the owner set, what to do now,
// what waits on them, what fails, which independent check is due with its command, the frames nobody compared, the clock.
// --full adds every diagnostic. --json holds the same data either way.
import { doneAuditGapsAt, historicalEvidence, historicalLines, projectHasCode, status } from '../wiki.mts';
import { budgetLines, clockLine } from '../budget.mts';
import { checkLine, checksNow, framesLine } from '../checks-due.mts';
import { count, fail } from '../output.mts';
import { findProjectRoot, readProject } from '../project.mts';
import { unconfirmedLine } from '../machine-record.mts';
import { startRound } from '../interview.mts';
import { briefText, gameBrief as readBrief, uiPlan } from '../game-brief.mts';
import { aimText, belowText } from '../game-targets.mts';
import { modelPlan } from '../model-plan.mts';
import { readInterviewMode } from '../interview-services.mts';
import { HOOKS_STALE_MIN, hooksLine } from '../hooks/index.mts';
import { activityText, durationText, readActivity } from '../activity.mts';
import { FINISHING_ID, clip, computeProgress, dimLabel, lanesHookLine, newestChecks, resumeStart, orchestrationText, unverifiedText } from '../progress.mts';
import { devServerLine, devServerStatus, resumeSummary } from '../resume.mts';
import { lookText } from '../scene-record.mts';
import { installedKit, kitAddCommand } from '../kit.mts';
import { scenesLine, scenesSummary } from '../scene-pass.mts';
import { leaseStatusLine } from '../build-lease.mts';
import { tiesLine, waitingTies } from '../services/bakeoff-closeups.mts';
import { ownerTurns, turnsLine } from '../turns.mts';
import { holdText, readHold } from '../owner-hold.mts';
import { unfiledSummary } from '../wiki-unfiled.mts';
import { FROM_WORDS, readGameStyle } from '../game-style.mts';
import type { GameStyleRead } from '../game-style.mts';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homePaths, pixelriverHome } from '../services/home.mts';
import { OWED_COMMAND, owedDue, owedText, readOwed } from '../owed.mts';
import type { Owed } from '../owed.mts';
import { namedSoundsGap, namedSoundsGapLine } from '../audio-coverage.mts';
import type { CommandContext } from './index.mts';
import type { computeLanes } from '../progress.mts';
import type { EditorSurface } from '../editor-surface.mts';
import { isRecord } from '../guards.mts';
import { toPosix } from '../paths.mts';

/** The words of a thrown value. */
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The scoped passes (open scenes, owed look passes, scene-pass.mts), or null; never throws. */
function scenesOf(root: string) {
  try {
    return scenesSummary(root);
  } catch {
    return null;
  }
}

/** The scoped passes' line after the Look: line, at most one line. */
function withScenes(lines: string[], summary: ReturnType<typeof scenesOf>): string[] {
  const line = scenesLine(summary);
  if (!line) return lines;
  const at = lines.findLastIndex((l: string) => /^(?:Look|Game Targets|critic):/.test(l));
  return at < 0 ? [line, ...lines] : [...lines.slice(0, at + 1), line, ...lines.slice(at + 1)];
}

/** The tasklist as text: "[x] M1: …", "[>] M2: …", "[ ] Finishing". */
function tasklistText(items: ReadonlyArray<{ status: string; content: string }>) {
  if (!items.length) return 'no plan milestones yet: the task list starts once plan.md has "### M<n>: …" milestones with tasks';
  const box: Record<string, string> = { completed: '[x]', in_progress: '[>]', pending: '[ ]' };
  return items.map((t) => `${box[t.status] ?? '[ ]'} ${t.content}`).join('\n');
}

/** Milestones the milestones line names one by one; past it, runs are merged ("M1-M40 closed (212 of 212)"). */
export const MILESTONES_SHOWN = 12;

type MilestoneRow = { id: string; done: number; total: number; closed: boolean };

/**
 * "M1 5 of 5, closed · M2 2 of 2, not closed · M3 4 of 7 · Finishing 0 of 7". Past MILESTONES_SHOWN milestones, as the
 * task list does (progress.mts), runs of closed ones merge from the top ("M1-M40 closed (212 of 212)"), then runs of
 * untouched later ones from the bottom ("M60-M99 0 of 214"), then the middle folds into one entry ("M45-M80: 36
 * milestones, 90 of 180"), so a long plan never makes the line grow with its history.
 */
export function milestonesText(p: { milestones: readonly MilestoneRow[]; finishing: { done: number; total: number } | null }) {
  type Run = { from: string; to: string; n: number | null; count: number; done: number; total: number; kind: 'closed' | 'untouched' | null; text: string };
  const num = (id: string) => (/^M(\d+)$/.exec(id) ? Number(id.slice(1)) : null);
  const runs: Run[] = p.milestones.map((m) => ({
    from: m.id,
    to: m.id,
    n: num(m.id),
    count: 1,
    done: m.done,
    total: m.total,
    kind: m.done === m.total && m.closed ? 'closed' : m.done === 0 && m.total > 0 ? 'untouched' : null,
    text: `${m.id} ${m.done} of ${m.total}${m.done === m.total ? (m.closed ? ', closed' : ', not closed') : ''}`,
  }));
  const merge = (kind: 'closed' | 'untouched', fromTop: boolean) => {
    while (runs.length > MILESTONES_SHOWN) {
      let at = -1;
      for (let k = 0; k < runs.length - 1; k++) {
        const i = fromTop ? k : runs.length - 2 - k;
        const [a, b] = [runs[i], runs[i + 1]];
        if (a.kind === kind && b.kind === kind && a.n !== null && b.n !== null) {
          at = i;
          break;
        }
      }
      if (at < 0) return;
      const [a, b] = [runs[at], runs[at + 1]];
      const done = a.done + b.done;
      const total = a.total + b.total;
      runs.splice(at, 2, { ...a, to: b.to, count: a.count + b.count, done, total, text: kind === 'closed' ? `${a.from}-${b.to} closed (${done} of ${total})` : `${a.from}-${b.to} ${done} of ${total}` });
    }
  };
  merge('closed', true);
  merge('untouched', false);
  // still too long (many milestones partly done, or done and not closed): the first ones (the closed run and the
  // milestones in work) and the last ones stay, and the middle folds into one entry with its milestone count and ticks
  if (runs.length > MILESTONES_SHOWN) {
    const head = Math.floor((MILESTONES_SHOWN - 1) / 2);
    const tail = MILESTONES_SHOWN - 1 - head;
    const mid = runs.slice(head, runs.length - tail);
    const milestones = mid.reduce((n, r) => n + r.count, 0);
    const done = mid.reduce((n, r) => n + r.done, 0);
    const total = mid.reduce((n, r) => n + r.total, 0);
    const first = mid[0];
    const last = mid[mid.length - 1];
    runs.splice(head, mid.length, { from: first.from, to: last.to, n: null, count: milestones, done, total, kind: null, text: `${first.from}-${last.to}: ${milestones} milestones, ${done} of ${total}` });
  }
  const ms = runs.map((r) => r.text);
  if (p.finishing) ms.push(`Finishing ${p.finishing.done} of ${p.finishing.total}`);
  return ms.join(' · ');
}

/** The mode in words: "new game", "existing game". */
const modeText = (mode: unknown) => (mode === 'new' ? 'new game' : mode === 'existing' ? 'existing game' : mode ? String(mode) : 'no mode set');

/**
 * The first line: "Moonlit Orchard · new game · building · M2 The night feels alive · 2 of 4 tasks · plan 5 of 17".
 */
export function headLine(s: ReturnType<typeof status>, p: ReturnType<typeof computeProgress> | null) {
  const parts = [s.title ?? '(untitled)', modeText(s.mode), s.stage ?? 'no stage set'];
  const c = p?.current;
  if (c) parts.push(c.id === FINISHING_ID ? 'Finishing' : `${c.id}${c.title ? ` ${clip(c.title, 60)}` : ''}`, `${c.done} of ${c.total} tasks`);
  else if (p && !p.milestones.length) parts.push('no plan milestones yet');
  else if (p && p.stage !== 'done' && p.plan.done === p.plan.total) parts.push('every plan task closed');
  const plan = p?.plan ?? s.plan;
  if (plan?.total) parts.push(`plan ${plan.done} of ${plan.total}`);
  return parts.join(' · ');
}

/**
 * "style: Moody Dithered Pixel (moody-pixel) · picked in the Style Browser", "style: none recorded (…)" or the record
 * that does not read, with the command that writes it.
 */
export function styleText(read: GameStyleRead) {
  if (read.state === 'ok') return `style: ${read.style.name} (${read.style.id}) · ${FROM_WORDS[read.style.from]} · pixelriver styles show prints it`;
  if (read.state === 'invalid') return `style: pixelriver/project.json style does not read (${read.why}): pixelriver styles use <id> writes it again`;
  return 'style: none recorded (pixelriver styles use <id> records the one the look is made in)';
}

/** The game's style as project.json records it, or null when project.json does not read. */
function styleOf(root: string): GameStyleRead | null {
  try {
    return readGameStyle(readProject(root));
  } catch {
    return null;
  }
}

/** "hooks active (last 2 min ago)", or the trust hint and the manual fallback. */
export function hooksText(h: Parameters<typeof hooksLine>[0]) {
  const line = hooksLine(h);
  return h && h.ageMin < HOOKS_STALE_MIN ? line : `${line}; without hooks, run pixelriver wiki owners --changed after edits and give subagents pixelriver wiki brief <area>`;
}

/**
 * The lanes, one line each under a heading: tests, the look and the owner's verdicts apart, never one combined "done".
 *   lanes:
 *     Works: open · no full scenario run recorded yet (pixelriver scenario run)
 */
function lanesLines(l: NonNullable<ReturnType<typeof computeLanes>>) {
  const word = (x: { met: boolean | null }) => (x.met === true ? 'met' : x.met === null ? 'stand-in' : 'open');
  const rows: Array<[string, { met: boolean | null; text: string }]> = [['Works', l.works], ['Looks', l.looks], ['Owner', l.owner]];
  return ['lanes:', ...rows.map(([k, x]) => `  ${k}: ${word(x)} · ${x.text}`)];
}

/** Never suggest closing a milestone the evidence check reopened. */
const unclosedOf = (p: ReturnType<typeof computeProgress>) => (p.stage === 'done' ? [] : p.milestones.filter((m: MilestoneRow) =>
  m.done === m.total && !m.closed && (!p.current || m.id !== p.current.id) && !p.unverified.some((g) => g.milestone === m.id)));

/** "Game Targets: weighted 7.4/10 over 38 accepted; aim weighted 8.0 or more, …: not met (5 too low); 3 unscored; 1 open finding". */
export function targetsText(t: NonNullable<ReturnType<typeof computeProgress>['targets']>) {
  if (t.invalid) return 'Game Targets: pixelriver/targets/game-targets.json does not read (pixelriver targets list says why)';
  const a = t.aim;
  const aim = a ? `aim ${aimText(a)}: ${a.met ? 'met' : `not met${a.below ? ` (${a.below} too low)` : ''}`}` : 'no aim';
  // the weighted score is over the targets from the picture and spec: the builder's own choices are left out of it
  const counted = t.counted ?? t.accepted;
  const left = typeof t.accepted === 'number' && typeof counted === 'number' ? t.accepted - counted : 0;
  const parts = [`weighted ${Number(t.weighted).toFixed(1)}/10 over ${counted} accepted${left > 0 ? ` (${left} builder's choice${left === 1 ? '' : 's'} left out)` : ''}`, aim];
  if (t.unscored) parts.push(`${t.unscored} unscored`);
  if (t.findings) parts.push(`${t.findings} open finding${t.findings === 1 ? '' : 's'}`);
  // a hero target nobody judged keeps the check open (scene-hero.mts): say which, and what judges it
  if (t.unjudged?.length) parts.push(`hero techniques unjudged on ${t.unjudged.slice(0, 3).join(', ')}${t.unjudged.length > 3 ? ', …' : ''} (the next target check or a scene round judges them)`);
  if (t.diminishing && !t.decided) parts.push('diminishing returns: tell the user and ask (pixelriver targets decide)');
  if (t.decided) parts.push(`decision: ${t.decided}`);
  // a finished check still names what is below the floor; one a stop decision ended with the aim not met is not complete
  const under = a && t.complete && t.left?.length ? `, still below ${a.floor.toFixed(1)}: ${belowText(t.left, 3)}` : '';
  return `Game Targets: ${parts.join('; ')}${t.complete ? `; ${a?.met === false ? 'ended by that decision' : 'complete'}${under}` : '; pixelriver targets check'}`;
}

/**
 * "Kit: src/playtest (from PixelRiver <version>) lacks three-hold.js, …: pixelriver kit add updates it": the game's playtest kit is
 * older than this PixelRiver's (kit.mts installedKit), so the helpers the checks cite are missing. A copy outside src/playtest
 * gets its --dir (a bare kit add would write a second copy). Null when it is current or there is no kit.
 */
export function kitLine(root: string) {
  let kit = null;
  try {
    kit = installedKit(root);
  } catch {
    kit = null;
  }
  if (!kit?.missing.length) return null;
  return `Kit: ${kit.dir}${kit.cliVersion ? ` (from PixelRiver ${kit.cliVersion})` : ''} lacks ${kit.missing.join(', ')}: ${kitAddCommand(kit.dir)} updates it`;
}

/** What the game declares to the PixelRiver Editor, with its line: the status line and --json `editor`. */
type EditorStatus = { surface: EditorSurface; line: string };

/** The editor line of a game with the kit whose src/ holds none of its own code: the static read sees src/ only. */
const EDITOR_UNREAD = 'cannot tell: src/ holds no game code to read (only the playtest kit), and pixelriver editor reads src/ only';

/**
 * What a game with the playtest kit and code in src/ declares to the PixelRiver Editor (one static read of src/,
 * editor-surface.mts); null for a game without the kit (no editor: n/a) or without code, and when it cannot be read.
 * A read of no file (src/ holds only the kit copy: the game's code is elsewhere) cannot tell: its line says so.
 * Loaded here, not at the top, so `pixelriver status --line` (a status line calls it often) never loads it. Never throws.
 */
async function editorOf(root: string): Promise<EditorStatus | null> {
  try {
    if (!projectHasCode(root)) return null;
    const { editorSurface, surfaceText } = await import('../editor-surface.mts');
    const surface = editorSurface(root);
    return surface.kit ? { surface, line: surface.files ? surfaceText(surface) : EDITOR_UNREAD } : null;
  } catch {
    return null;
  }
}

/**
 * "editor: 24 knobs in 2 sets (4 ship), 1 entity type (pickup: 1 item), 2 readouts, 4 actions"; an empty surface says
 * what it costs and what to do; one that read no file says it cannot tell. Null for a game the editor does not apply to.
 */
export function editorLine(e: EditorStatus | null) {
  if (!e) return null;
  return `editor: ${e.line}${e.surface.empty && e.surface.files ? ': the play window shows an empty Tweaks tab; declare the feel values as knobs and each placed kind as an entity type (pixelriver guide pixelriver-editor)' : ''}`;
}

/** The editor surface as --json gives it: its line, counts and lists (the knob schemas' line spans left out). */
function editorJson(e: EditorStatus | null) {
  if (!e) return null;
  const { spans: _spans, ...rest } = e.surface;
  return { line: e.line, ...rest };
}

/** The diagnostic lines of the full status that come from the progress: what stands below the orientation. */
function progressLines(p: ReturnType<typeof computeProgress>) {
  const lines: string[] = [];
  if (p.milestones.length || p.finishing) lines.push(`milestones: ${milestonesText(p)}`);
  if (p.polish.total || p.gameplay.total) lines.push(`polish: ${p.polish.done}/${p.polish.total}; gameplay checklist: ${p.gameplay.done}/${p.gameplay.total}`);
  if (p.critic) {
    const k = p.critic;
    const low = k.lowest.map((d: { dim: string; score: number }) => `${dimLabel(d.dim)} ${d.score}`).join(', ');
    lines.push(`critic: round ${k.round}, ${k.atBar} of ${k.total} at ${k.bar}+${low ? ` (lowest: ${low})` : ''}; every score: pixelriver critic scores`);
  }
  if (p.targets) lines.push(targetsText(p.targets));
  if (p.look) lines.push(lookText(p.look));
  if (p.review.open.length) lines.push(`review: ${count(p.review.open.length, 'open finding')}: ${p.review.open.join(', ')} (fix each, then pixelriver review log --round <n> --fixed <id> --scenario <name>; pixelriver review status lists them)`);
  if (p.orchestration.length) lines.push(`orchestration: ${p.orchestration.map(orchestrationText).join('; ')}`);
  for (const a of p.background) lines.push(`background: ${a.text}`);
  // the tracks readiness line (tracks.mts); the one-track --staged offer stays on the hook's line, never in status
  if (p.tracks?.line && !p.tracks.solo) lines.push(p.tracks.line);
  return lines;
}

/** `text` cut at each "; " outside brackets and double quotes: the facts of a line that joins them with semicolons. */
function facts(text: unknown) {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === ';' && s[i + 1] === ' ') {
      out.push(s.slice(start, i));
      start = i + 2;
    }
  }
  out.push(s.slice(start));
  return out.map((f) => f.trim()).filter(Boolean);
}

/**
 * "wiki health: 0 drift · 2 learnings (+1 this milestone) · 0 inbox", then what is unfiled and, for each count that is
 * not zero, the command that lists it.
 */
export function wikiHealthLine(w: NonNullable<ReturnType<typeof computeProgress>['wiki']>) {
  const kinds = [w.tuning?.length ? `${w.tuning.length} tuning` : '', w.missingPaths?.length ? count(w.missingPaths.length, 'code path') : ''].filter(Boolean);
  const parts = [`${w.drift ?? 0} drift${w.drift && kinds.length ? ` (${kinds.join(', ')})` : ''}`];
  if (typeof w.preCodePages === 'number' && Number.isInteger(w.preCodePages)) parts.push(`${count(w.preCodePages, 'page')} written before code`);
  parts.push(`${count(w.learnings ?? 0, 'learning')}${Number.isInteger(w.learningsNew) ? ` (+${w.learningsNew} this milestone)` : ''}`);
  parts.push(`${w.inbox ?? 0} inbox`);
  if (w.unfiled?.count) parts.push(unfiledSummary(w.unfiled).replace(/^\d+/, (n) => `${n} unfiled`));
  if (w.drift) parts.push('pixelriver wiki lint names each drift');
  if (w.inbox) parts.push('pixelriver wiki inbox takes the waiting lines');
  if (w.unfiled?.count) parts.push('pixelriver wiki unfiled names each');
  return `wiki health: ${parts.join(' · ')}`;
}

/**
 * "host: claude-cli · effort medium (…) · workflows allowed when … · ordinary helpers (subagents): always allowed · …": the
 * host, its effort line and the recorded consent on one line, a fact per ` · `. Null with neither.
 */
export function hostLine(p: Pick<ReturnType<typeof computeProgress>, 'host' | 'consent'>) {
  const parts: string[] = [];
  if (p.host) parts.push(p.host.host ?? 'unknown', ...facts(p.host.line).map((f) => f.replace(/^workflows: /, 'workflows ')));
  if (p.consent?.line) parts.push(...facts(p.consent.line).map((f) => f.replace(/^consent: /, 'consent ')));
  return parts.length ? `host: ${parts.join(' · ')}` : null;
}

/** "hooks: active (last 2 min ago)", or "hooks: none has run here", the trust hint and the manual fallback. */
export function hooksStatusLine(h: Parameters<typeof hooksLine>[0]) {
  const [state, ...hint] = hooksText(h).split(': ');
  const said = state.replace(/^hooks active/, 'active').replace(/^no PixelRiver hook has run here/, 'none has run here');
  return `hooks: ${[said, ...facts(hint.join(': '))].join(' · ')}`;
}

/** The host with the recorded consent, and whether the hooks run here: the last of the diagnostics from the progress. */
function hostLines(p: ReturnType<typeof computeProgress>): string[] {
  return [hostLine(p), hooksStatusLine(p.hooks)].filter((l): l is string => Boolean(l));
}

/**
 * `pixelriver status --json`: the K4 progress object at the top level, plus the status keys of 0.2.x it does not have (root,
 * mode, pages, byType, drafts, draftPages, openQuestions, todos, recentLog). `budget` keeps its old shape (budgetReport:
 * set, caps, clock, …, which budget tests and older readers use) with the K4 budget fields (elapsed, total, left,
 * done) merged in when a budget is set. `plan` is K4's (n/a and left-open tasks count as closed).
 * @param p null when progress could not be computed: the old data alone
 */
export function statusJson(s: ReturnType<typeof status>, p: ReturnType<typeof computeProgress> | null) {
  if (!p) return { ...s, progress: null };
  return { ...s, ...p, budget: p.budget ? { ...s.budget, ...p.budget } : s.budget };
}

/**
 * The live part of the full status: the dev server probed now, and the resume summary (saved state, current
 * source, historical evidence). Never throws; `probe` is for tests.
 */
export async function liveLines(root: string, { probe }: { probe?: (port: number) => Promise<boolean> } = {}) {
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  const dev = await devServerStatus(root, probe ? { probe } : {}).catch(() => null);
  let resume = null;
  try {
    resume = resumeSummary(root, project);
  } catch {
    resume = null;
  }
  return { devServer: dev, resume, lines: [devServerLine(dev), resume?.line].filter(Boolean) };
}

/** The rows that wait on the owner (turns.mts), or [] when they cannot be read. */
async function turnsOf(root: string, env: Record<string, string | undefined>) {
  try {
    return await ownerTurns(root, { env });
  } catch {
    return [];
  }
}

/**
 * Whether this game's Home page runs (home-link.mts homeAlive, asked of its address): `{ running, port, seenSec }`,
 * `seenSec` how long ago a tab asked it anything (null: none has). The page modules load only when the PixelRiver home
 * holds page tickets at all; a status read also tells a running Home that a command ran. Never throws.
 */
async function homePageOf(root: string, env: Record<string, string | undefined>, deps: StatusDeps | undefined): Promise<HomePage> {
  const off: HomePage = { running: false, port: null, seenSec: null };
  try {
    const home = pixelriverHome(env);
    if (!deps?.homeAlive && !existsSync(homePaths(home).pendingDir)) return off;
    const { homeAlive, touchHome } = await import('../home-link.mts');
    const alive = await (deps?.homeAlive ?? homeAlive)(home, root);
    if (!alive?.running) return off;
    touchHome(root, { home, env });
    return { running: true, port: alive.port, seenSec: alive.seenSec ?? null };
  } catch {
    return off;
  }
}

/**
 * What the full gate owes after quick checks (owed.mts): "owed: 58 scenarios (~6 min) since 14:05 · 3 quick commits",
 * and once its run is due, the command to start in the background.
 */
export function owedLine(o: Owed, now: Date): string {
  return `${owedText(o, now)}${owedDue(o, now) ? `: start the owed run now, in the background: ${OWED_COMMAND}` : ''}`;
}

/** "home page: http://127.0.0.1:43117/ · a tab was seen 4 s ago", or null when Home does not run. */
export function homePageLine(h: HomePage | null | undefined) {
  if (!h?.running) return null;
  return `home page: http://127.0.0.1:${h.port}/ · ${h.seenSec === null ? 'no tab has opened it yet' : `a tab was seen ${durationText(h.seenSec)} ago`}`;
}

/** Whether this game's Home page runs, its port and how long ago a tab asked it anything. */
type HomePage = { running: boolean; port: number | null | undefined; seenSec: number | null };
/** Test doubles: the dev-server probe and Home's liveness check. */
type StatusDeps = { probe?: (port: number) => Promise<boolean>; homeAlive?: (home: string, root: string) => Promise<{ running?: boolean; port?: number | null; seenSec?: number | null } | null> };

/** The checks due now and the frames nobody compared, as lines; a record that does not read is said, never passed over. */
function checkLines(root: string, now: Date): { checks: ReturnType<typeof checksNow>; lines: string[] } {
  try {
    const checks = checksNow(root, readProject(root), { now });
    return { checks, lines: [...checks.due.map(checkLine), framesLine(checks.frames)].filter((l): l is string => l !== null) };
  } catch (err) {
    return { checks: { due: [], frames: [] }, lines: [`which check is due could not be read: ${errText(err).split('\n')[0]}`] };
  }
}

/** At finishing, what of the done audit stage=done still waits for (wiki.mts doneAuditGaps); checks not reached have their own line. */
function auditOwed(root: string, stage: string | null): string[] {
  if (stage !== 'finishing') return [];
  try {
    const owed = doneAuditGapsAt(root, readProject(root)).filter((g) => g.rule !== 'done-audit-incomplete').map((g) => g.what);
    return owed.length ? [`unproven: ${owed.join('; ')} (stage=done waits for the audit)`] : [];
  } catch {
    return []; // a project or wiki that does not read is said elsewhere
  }
}

/** The Works lane, its state first: "failing: the last full scenario run failed (…)", "unproven: no full scenario run …", "works: …". */
const worksLine = (l: NonNullable<ReturnType<typeof computeLanes>>) => `${l.works.met ? 'works' : /^no full scenario run/.test(l.works.text) ? 'unproven' : 'failing'}: ${l.works.text}`;

/** "helpers: 2 running (a, b); 1 past its box (c)", or null with none out. */
function helpersLine(background: ReturnType<typeof computeProgress>['background']) {
  const late = background.filter((a) => a.state === 'over-box' || a.state === 'dead');
  const out = background.filter((a) => !late.includes(a));
  const said = (list: typeof background, what: string) => (list.length ? [`${list.length} ${what} (${list.slice(0, 4).map((a) => a.name).join(', ')}${list.length > 4 ? ', …' : ''})`] : []);
  const parts = [...said(out, 'running'), ...said(late, 'past the time box')];
  return parts.length ? `helpers: ${parts.join('; ')}` : null;
}

/**
 * On Claude Code, when workflows and ordinary helpers may run ("workflows: allowed when …; ordinary helpers (subagents):
 * always allowed"); null on a host with no workflow tool to ask about.
 */
function workflowsLine(host: ReturnType<typeof computeProgress>['host']) {
  if (host?.family !== 'claude') return null;
  return facts(host.line).filter((f) => /^(?:workflows|ordinary helpers)\b/.test(f)).join('; ') || null;
}

/** @param ctx */
export async function run({ cwd, flags, deps, env = process.env }: CommandContext & { deps?: StatusDeps; env?: Record<string, string | undefined> }) {
  const wantLine = flags.line === true;
  const wantList = flags.tasklist === true;
  const full = flags.full === true;
  if ([wantLine, wantList, full].filter(Boolean).length > 1) fail('give one of --full, --line and --tasklist', 2);
  if (wantLine || wantList) {
    // the short forms read the plan, the budget and the records, no wiki health or host profile. --line (a status line
    // calls it often) never reads tasklist, so it skips the evidence check; --tasklist runs it (it lists the captures
    // under .pixelriver/: about 0.2 s on a game with 2,000 of them)
    let p;
    try {
      const root = findProjectRoot(cwd);
      p = computeProgress(root, { review: wantLine, env, resume: resumeStart(root, env, startRound) });
    } catch (err) {
      fail(errText(err).split('\n')[0], 1);
    }
    if (wantLine) return { data: { line: p.line }, text: p.line };
    return { data: { items: p.tasklist }, text: tasklistText(p.tasklist) };
  }
  let s;
  try {
    s = status(cwd);
  } catch (err) {
    fail(errText(err), 1);
  }
  // a helper whose transcript ended with its hand-back but whose SubagentStop never came is closed first, so the
  // background and tracks lines never call a finished helper over its box (as agent list and the Stop hook do)
  try {
    const { closeEndedRuns } = await import('../agent-auto.mts');
    closeEndedRuns(s.root);
  } catch {
    // the ledger is best effort
  }
  let p = null;
  let why = null;
  const resume = resumeStart(s.root, env, startRound);
  try {
    p = computeProgress(s.root, { wiki: true, host: true, env, resume, verify: true });
  } catch (err) {
    why = errText(err).split('\n')[0];
  }
  const historical = historicalEvidence(s.root);
  const live = await liveLines(s.root, { probe: deps?.probe });
  const activity = readActivity(s.root); // the main agent's state (.pixelriver/activity.json, written by the hooks)
  const scenes = scenesOf(s.root);
  const turns = await turnsOf(s.root, env);
  const homePage = await homePageOf(s.root, env, deps);
  const unclosed = p ? unclosedOf(p) : [];
  const style = p?.style ?? styleOf(findProjectRoot(cwd));
  // what the full gate owes after quick checks (owed.mts)
  const owed = readOwed(s.root);
  // the named sounds the game declares that no run has started yet (a cue no run reached)
  const sounds = namedSoundsGap(s.root);
  // what the game declares to the PixelRiver Editor (a game with the playtest kit)
  const editor = await editorOf(s.root);
  // a new game before its build: what its start still owes the owner (game-start.mts), which stage=building checks
  const { start, round } = resume;
  const brief = start?.state === 'before' ? readBrief(s.root) : null;
  const fields = brief?.editable ? brief.fields : undefined;
  const gameBrief = fields ? briefText(fields) : null;
  const ui = uiPlan(start?.state === 'started' ? start.build.uiChoices : fields, style?.state === 'ok' ? style.style.id : undefined);
  const models = modelPlan(start?.state === 'started' ? start.build.modelChoices : fields);
  const interviewMode = readInterviewMode(pixelriverHome(env));
  const now = new Date();
  const hold = readHold(s.root);
  const { checks, lines: due } = checkLines(s.root, now);
  const action = p?.immediate || resume.action;
  const budget = budgetLines(s.budget).filter((l): l is string => l !== null);
  // where the game stands, a pause, whose move it is, what to do now, what fails and which check is due: the short form,
  // and the head of the full one
  const short = [
    headLine(s, p) + (resume.folder ? ' · folder ' + resume.folder : ''),
    ...(hold ? [`${holdText(hold, now)}: pixelriver hold --end once they ask for the build again`] : []),
    // nothing is named to do now while the pause stands
    ...(!hold && action ? ['do now: ' + action] : []),
    // what the start owes, or what the owner sent on the look while the build runs; else the words it started on are the
    // full form's
    ...(start?.state === 'before' || (start?.state === 'started' && start.look) ? [start.line] : []),
    ...(round ? [`Studio ${round.plan.review ? 'design review' : 'interview'} ${round.state}${round.state === 'sent' && round.collected ? ' and read' : ''}${resume.action?.includes(round.round) ? '' : ` (pixelriver home --wait-for ${round.round} --json${round.state === 'sent' && round.collected ? ' prints it again' : ''})`}.`]
      : gameBrief ? ['Studio game brief saved. Read gameBrief in pixelriver status --json before you go on, and never ask any of it again.'] : []),
    ...(p?.next ? [`${p.immediate ? 'planned' : 'next'}: ${clip(p.next, 100)}`] : []),
    ...(turns.length ? [`${turnsLine(turns)} · pixelriver turn`] : []),
    ...[tiesLine(waitingTies(s.root))].filter((l): l is string => Boolean(l)),
    ...(!p ? [`progress unavailable: ${why}`] : start?.state === 'before' ? [] : [worksLine(p.lanes), ...newestChecks(p.orchestration).filter((o) => o.notReached?.length).map((o) => `unproven: ${orchestrationText(o)}`), ...auditOwed(s.root, p.stage)]),
    // (a check that is due is work of the build's)
    ...(hold ? [] : due),
    ...(owed ? [owedLine(owed, now)] : []),
    ...[clockLine(s.budget)].filter((l): l is string => l !== null),
    ...budget.filter((l) => /^(?:behind|note): /.test(l)),
    ...(p ? [p.mismatch ? `mismatch: ${p.mismatch}` : null, p.stage === 'done' ? null : unconfirmedLine(p.notConfirmed), p.unverified.length ? unverifiedText(p.unverified) : null] : []).filter((l): l is string => Boolean(l)),
    ...[leaseStatusLine(s.root)].filter((l): l is string => Boolean(l)),
  ];
  // the full form says each helper, each lane and the host in lines of their own
  const closing = [p ? helpersLine(p.background) : null, p ? lanesHookLine(p.lanes) : null, p && p.stage !== 'done' ? workflowsLine(p.host) : null, 'every record and count: pixelriver status --full'].filter((l): l is string => l !== null);
  const lines = !full ? [...short, ...closing] : [
    ...short,
    ...(start?.state === 'started' && !start.look ? [start.line] : []),
    ...(activity ? [`activity: ${activityText(activity)}`] : []),
    ...(p?.lanes ? lanesLines(p.lanes) : []),
    ...(unclosed.length && !p?.immediate?.startsWith('pixelriver milestone close ') ? [`later: pixelriver milestone close ${unclosed[0].id} --playable "<what the player can do now>"`] : []),
    '',
    ...(style ? [styleText(style)] : []),
    ...(p ? withScenes(progressLines(p), scenes) : []),
    // the time budget (none set: no lines): the hours and the caps; its clock and what is behind are above
    ...budget.filter((l) => !short.includes(l)),
    // a new game with no start on record (it was being built before starts were recorded): said among the diagnostics
    ...(start?.state === 'unrecorded' ? [start.line] : []),
    `wiki: ${count(s.pages, 'page')} · ${count(s.drafts, 'draft')} · ${count(s.todos, 'unfilled marker')} · ${count(s.openQuestions, 'open question')}`,
    ...(p?.wiki ? [wikiHealthLine(p.wiki)] : []),
    ...(p ? hostLines(p) : []),
    ...[homePageLine(homePage), kitLine(s.root), editorLine(editor), namedSoundsGapLine(sounds)].filter(Boolean),
    // evidence whose covered files changed since it was made (ticks, the last critic round, the done audit)
    ...historicalLines(historical),
    ...live.lines,
    'recent log:',
    ...(s.recentLog.length ? s.recentLog.map((e) => `  ${e}`) : ['  (empty)']),
  ];
  return { data: { ...statusJson(s, p), start, interviewMode, ...(round ? { interview: round } : {}), ...(gameBrief ? { gameBrief } : {}), ...(models ? { modelPlan: models } : {}), ...(ui ? { uiPlan: ui } : {}), style, ownerTurns: turns, checksDue: checks.due, framesNotCompared: checks.frames, hold, homePage, activity, owed, namedSounds: sounds, editor: editorJson(editor), historical, devServer: live.devServer, resume: live.resume, ...(scenes ? { scenes } : {}) }, text: lines.join('\n') };
}
