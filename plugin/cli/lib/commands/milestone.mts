import { openTasks } from '../generation-core.mts';
// `pixelriver milestone close M<n> --playable "<what the player can do now>" [--skip-playtest "<why>"] [--skip-target-check "<why>"] [--skip-hitch "<why>"] [--skip-editor "<why>"]`
// A milestone close is a command, not prose: it refuses a --playable that says nothing the owner can play ("see plan"),
// and while M<n> has open tasks of its own (the owner's later requests move to the next milestone: moveRequests), Game
// Targets are owed (target images with no list; M<n>'s targets unscored, unless the time budget is under 4 hours:
// milestoneTargetsOwed) or no production playtest is newer than the last game change (none
// is owed under a 2-hour budget: Finishing 3 runs the first; the uncommitted files of helpers still out on other tracks do
// not count as a change: othersChanges), or (a WebGL game) no green `pixelriver perf hitch` report is, or (M1 of a game with
// the playtest kit) the game declares nothing to the PixelRiver Editor or holds a feel row's value as a plain constant
// (M1's floor: the core feel values are knobs). Everything that is owed is named in one refusal, with one command line
// for the runs among it (owedRefusal). Then it rewrites plan.md's Current milestone, game.md's Current status, logs
// "M<n> done", rebuilds the indexes, lints (with the rule modules, as pixelriver wiki lint), and prints what the game
// declares to the editor (with lint's editor findings as warnings), a warning while pixelriver/project.json's stage is
// still before the build (none, or interviewing: set stage=building and load pixelriver-build), the gate-commit command
// and the one line for the owner: the progress line, what the play window's Tweaks tab holds, the wiki health line and,
// where readings exist, the Claude usage.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText } from '../frontmatter.mts';
import { styled, textStyle } from '../eol.mts';
import { AGENT_OUTPUT_BUDGET, CliError, count, fail, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { errorMessage, isRecord } from '../guards.mts';
import { checkLine, checksNow } from '../checks-due.mts';
import { findProjectRoot, readProject } from '../project.mts';
import { SCENARIOS_DIR } from '../kit.mts';
import { HEADING_RE, appendLog, buildIndexes, fenceBlanked, lintContext, lintWiki, projectHasCode, readWikiPage, wikiRootFor } from '../wiki.mts';
import { editorSurface, surfaceText } from '../editor-surface.mts';
import type { EditorSurface } from '../editor-surface.mts';
import { EDITOR_GUIDE, plainFeelRows } from '../lint-editor.mts';
import type { PlainFeelRow } from '../lint-editor.mts';
import { FINISHING_ID, clip, computeProgress, loggedClosed, planOutline } from '../progress.mts';
import { movableRequests, moveRequests, requestStamp } from '../wiki-request.mts';
import { usageText } from '../wiki-records.mts';
import { budgetOf, isShortBudget } from '../budget.mts';
import { START_BUILD, stageBeforeBuild } from '../scaffold.mts';
import { milestoneTargetsOwed } from '../targets-packet.mts';
import { assetPipeline, pipelineText } from '../asset-pipeline.mts';
import { milestoneSceneWarnings } from '../scene-pass.mts';
import { OUTPUT_DIRS } from '../playtest.mts';
import { hitchName, latestHitch, MAX_GAME_ENTRIES, newestGameChange, scenarioList } from '../hitch.mts';
import { findGit, GIT_GUARD } from '../git-exec.mts';
import { runProcess } from '../proc.mts';
import { currentHelpers, othersWork } from '../tracks.mts';
import { inferTrack, LEAD_TRACK } from '../agent-ledger.mts';
import type { CommandContext } from './index.mts';
import type { Issue } from '../wiki.mts';

/** Engines and stacks that draw with WebGL shaders (a hitch report is owed at each close), and the 3D traits. */
const WEBGL_STACK = /\b(?:three|babylon|playcanvas|webgl|r3f|aframe)\b/i;

/** Is this a WebGL game, whose milestone close needs a green hitch report (its engine, stack or a 3D trait)? */
export function isWebglGame(project: ReturnType<typeof readProject> | null | undefined) {
  const stack = typeof project?.stack === 'string' ? project.stack : project?.stack?.engine ?? '';
  return WEBGL_STACK.test(`${project?.engine ?? ''} ${stack}`) || (Array.isArray(project?.traits) && project.traits.some((t) => /^3d\b/i.test(String(t))));
}

/**
 * Why a WebGL game's close is refused for hitches: no hitch report, the newest is not green (not measured: it ran on a
 * software renderer, or its renderer could not be read; or over a budget), only --prod runs that left the game's hitch
 * scenarios out, or it is older than the last game change; null when it is fresh and green. A newer --prod run never
 * stands for the hitch scenarios: the newest report that played them is the one read (hitch-report.mts latestHitch).
 */
export function hitchRefusal(root: string, change: ReturnType<typeof newestGameChange>) {
  const h = latestHitch(root);
  if (!h) return { code: 'hitch-missing', why: 'no pixelriver perf hitch report has run here' };
  const r = h.report;
  const name = hitchName(h);
  if (r.verdict === 'not-measured') {
    // analyzeHitch (hitch.mts) measures nothing unless the renderer was read and is not software
    const reason = r.renderer?.software === true ? 'it ran on a software renderer' : 'its WebGL renderer could not be read, so it may have been a software one';
    return { code: 'hitch-not-measured', why: `${name} is not measured: ${reason}`, file: h.file };
  }
  if (r.verdict !== 'green') return { code: 'hitch-red', why: `${name} is NOT green${r.failures?.length ? ` (${r.failures.slice(0, 2).join('; ')})` : ''}`, file: h.file };
  // only --prod runs, which left the hitch scenarios out (latestHitch reads the newest report that played them)
  if (h.unplayed) return { code: 'hitch-unplayed', why: `no hitch report played the hitch scenarios ${scenarioList(h.unplayed)}: the newest (${h.file}) is a --prod run (boot, the title and Play only), so it never stands for them`, file: h.file };
  if (change && h.at < change.at) return { code: 'hitch-stale', why: `${name} is older than the last game change (${change.file})`, file: h.file };
  return null;
}

/**
 * Why a run of the game does not stand for its code now: `none` when there is no run, or the run is older than the last
 * game change; null when it is newer (or the game has no file yet). The close reads the production playtest with it,
 * pixelriver audit ready the playtest and the behaviour run.
 */
export function staleRunWhy(run: { file: string; at: number } | null, change: ReturnType<typeof newestGameChange>, { what, none }: { what: string; none: string }) {
  if (!run) return none;
  return change && run.at < change.at ? `${what} (${run.file}) is older than the last game change (${change.file})` : null;
}

/**
 * Does a close of this project need a production playtest: with no budget, or one of SHORT_BUDGET_MIN minutes or more.
 * Under a short budget the first one is Finishing 3's, which pixelriver audit ready and done-audit check 8 read: in a
 * 1-hour build each close's playtest cost 5-6 minutes, and one went stale before it was read.
 */
export function closeNeedsPlaytest(project: Parameters<typeof budgetOf>[0]) {
  const b = budgetOf(project);
  return b === null || !isShortBudget(b);
}

/**
 * The close's line when pixelriver/project.json's stage is still before the build (scaffold.mts stageBeforeBuild: unset
 * or `interviewing`): what the file lacks, how lint and the hooks read it meanwhile, and START_BUILD. Null otherwise.
 */
export function stageNotBuildingLine(stage: unknown): string | null {
  const before = stageBeforeBuild(stage);
  if (before === null) return null;
  const what = before === 'unset' ? 'pixelriver/project.json has no stage (lint and the hooks read it as building)' : 'pixelriver/project.json still says stage=interviewing (the hooks read the build as the interview)';
  return `warning: ${what}: run ${START_BUILD}, and follow it`;
}

/** Where the production playtest went, as a close under a 2-hour budget says it. */
export const PLAYTEST_AT_FINISHING = 'no production playtest at a close under a 2-hour budget: pixelriver playtest . --sizes auto runs at Finishing 3, and again before the done audit at the sizes pixelriver audit ready names when the game changed since (check 8 reads it)';

/** A pointer elsewhere and nothing more: "see plan", "see the notes below", "per the design doc", "as above". */
const PLAYABLE_POINTER_RE = /^(?:(?:see|per|as (?:in|per)|check|read|refer to)(?: the)?(?: (?:plan|plan\.md|wiki|readme|game\.md|log|notes?|tasks?|milestones?|scope|design|docs?))+(?: (?:above|below|page|file))?|(?:see|as) (?:above|below|before))$/i;
/** A status word and nothing more: "done", "M1 complete", "TODO", "n/a", "as planned". */
const PLAYABLE_STATUS_RE = /^(?:(?:all |m\d+ |milestone |tasks? )?(?:done|complete|completed|finished|closed)|as planned|tbd|todo|wip|n\/?a|none|nothing|same|ok|yes)$/i;

/**
 * Why a --playable text says nothing the owner can play, or null: a pointer elsewhere and nothing more ("see plan"), a
 * status word ("done", "TODO", "n/a") or no letter or digit ("…"). It becomes game.md's Current status and the owner
 * line, where "M1 is done: see plan." told the owner nothing. Game text that starts like a pointer ("Read the notes
 * the old keeper left") is kept.
 */
export function playableProblem(text: string) {
  const t = text.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '').replace(/\s+/g, ' ');
  if (/[\p{L}\p{N}]/u.test(t) && !PLAYABLE_POINTER_RE.test(t) && !PLAYABLE_STATUS_RE.test(t)) return null;
  return `--playable "${clip(text, 60)}" says nothing the owner can play: name what the player can do now, in the game's words (such as "catch falling acorns for 60 seconds and beat a medal score"); it becomes game.md's Current status and the owner line`;
}

/**
 * What a close says when the walk for the last game change stopped early (newestGameChange's `partial`): a newer file
 * may sit among those it did not reach, so "newer than the last game change" is not proven. Null for a whole walk.
 */
export function partialChangeNote(change: ReturnType<typeof newestGameChange>) {
  if (!change?.partial) return null;
  return `partial: the last game change (${change.file}) was read from the first ${MAX_GAME_ENTRIES} files and folders of index.html, src/ and public/ only, so a newer change may exist that the playtest and hitch checks did not see`;
}

/** What an empty editor surface costs the owner (the close's refusal and warning say it). */
export const EDITOR_EMPTY_TEXT = 'the game declares nothing to the PixelRiver Editor (src/ has no defineKnobs or defineEditor, and no test action has a label), so the play window shows the owner an empty Tweaks tab and no Play | Edit';
/** What to declare, and the command that turns a tuning file of plain constants into live knobs. */
export const EDITOR_TODO_TEXT = `declare the feel values (design/feel.md ## Tuning, design/controls.md) as knobs in defineKnobs (${EDITOR_GUIDE}, §1; entity types, readouts and labelled actions are optional); a tuning file of plain "export const" values: pixelriver editor knobs <file> --write turns it into live knobs`;
/**
 * What a game with the kit gets when src/ holds none of its own code (only the kit copy: the code is elsewhere). The
 * static read sees src/ only, so it cannot tell what the game declares: no refusal and no blocker.
 */
export const EDITOR_UNREAD_TEXT = 'src/ holds no game code to read (only the playtest kit), so what the game declares to the PixelRiver Editor cannot be told here (pixelriver editor reads src/ only; the play window\'s Tweaks tab shows what the running game declares)';

/**
 * What the game declares to the PixelRiver Editor (editor-surface.mts), read once per close: null for a game without
 * the playtest kit (Babylon Lite, a non-Vite game: no editor, so nothing is owed) or with no code in src/ yet. A surface
 * that read no file (`files` 0: src/ holds only the kit copy) tells nothing: EDITOR_UNREAD_TEXT.
 */
export function editorAtClose(root: string): EditorSurface | null {
  if (!projectHasCode(root)) return null;
  const s = editorSurface(root);
  return s.kit ? s : null;
}

/**
 * The `pixelriver editor knobs <file> --write` commands for the files the plain rows are defined in, at most two: a
 * file that already names defineKnobs is left out (editor knobs refuses one).
 */
export function knobsCommands(root: string, rows: readonly PlainFeelRow[]) {
  const files = [...new Set(rows.map((r) => r.at.replace(/:\d+$/, '')))];
  const convertible = files.filter((f) => {
    try {
      return !/\bdefineKnobs\b/.test(readFileSync(path.join(root, ...f.split('/')), 'utf8'));
    } catch {
      return false;
    }
  });
  return convertible.slice(0, 2).map((f) => `pixelriver editor knobs ${f} --write`);
}

/**
 * The feel rows whose values src/ holds as plain constants (lint-editor.mts plainFeelRows), named with where each is
 * defined, and the fix: the `editor knobs` commands (knobsCommands), else declaring them by hand.
 */
export function feelNotKnobText(rows: readonly PlainFeelRow[], commands: readonly string[]) {
  const one = rows.length === 1;
  const list = rows.slice(0, 6).map((r) => `${r.name} (${r.at})`).join(', ') + (rows.length > 6 ? `, … ${rows.length - 6} more` : '');
  const pages = [...new Set(rows.map((r) => r.page))].join(' and ');
  const convert = commands.length ? `${commands.join(', then ')} turns ${commands.length === 1 ? 'that file' : 'those files'} into live knobs (or declare ${one ? 'it' : 'them'} in defineKnobs, read where ${one ? 'it is' : 'they are'} used: ${EDITOR_GUIDE})` : `declare ${one ? 'it' : 'them'} in defineKnobs with a file sink and read ${one ? 'it' : 'each'} where it is used (${EDITOR_GUIDE})`;
  return `${count(rows.length, 'feel value')} of ${pages} ${one ? 'is a plain constant' : 'are plain constants'}, not knobs: ${list}: the owner cannot tune ${one ? 'it' : 'them'} in the play window's Tune tab; ${convert}; a value that must stay a constant: "not a knob: <why>" on its row`;
}

/**
 * The surface as --json gives it: its line (EDITOR_UNREAD_TEXT when it read no file), its counts and lists (the knob
 * schemas' line spans left out), and `extra`.
 */
export function editorData<T extends object>(s: EditorSurface, extra: T) {
  const { spans: _spans, ...rest } = s;
  return { line: s.files ? surfaceText(s) : EDITOR_UNREAD_TEXT, ...rest, ...extra };
}

/** A type's name as words for the owner: "enemyBat" as "enemy bat". */
function kindWords(name: string) {
  return name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[-_\s]+/g, ' ').trim().toLowerCase();
}

/** A type's name as a plural for the owner: "pickup" as "pickups", "enemyBat" as "enemy bats", "body" as "bodies". */
function kindsWord(name: string) {
  const words = kindWords(name);
  if (/[^aeiou]y$/.test(words)) return `${words.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/.test(words)) return `${words}es`;
  return `${words}s`;
}

/** Lint errors the close prints at most: pixelriver wiki lint's own first cut. */
const CLOSE_LINT_MOST = 50;

/**
 * Lint's errors as the close prints them, each line as pixelriver wiki lint prints it, until CLOSE_LINT_MOST are shown or
 * the next would pass `room` characters; then one line with how many are left and the command that lists them by rule,
 * so the close's commit and owner lines stay inside what a host's shell tool shows.
 */
export function lintErrorLines(errors: Issue[], room: number): string[] {
  const lines: string[] = [];
  let left = room;
  for (const f of errors) {
    const line = `ERROR ${f.path}${f.line ? `:${f.line}` : ''} [${f.rule}] ${f.message}`;
    if (lines.length >= CLOSE_LINT_MOST || line.length + 1 > left) break;
    left -= line.length + 1;
    lines.push(line);
  }
  if (lines.length < errors.length) lines.push(`ERROR … ${errors.length - lines.length} more: pixelriver wiki lint lists them by rule`);
  return lines;
}

/**
 * The owner line's sentence of what the play window holds for them, from the surface: "In the play window, Tweaks
 * tunes 24 values and Play | Edit (F8) moves the player and places pickups." Mention only declared operations.
 * Null when nothing is declared that the owner would use.
 */
export function tweaksSentence(s: EditorSurface) {
  if (s.empty) return null;
  const live = [s.actions ? count(s.actions, 'Live button') : '', s.readouts ? count(s.readouts, 'readout') : '', s.panels ? count(s.panels, 'panel') : ''].filter(Boolean);
  const listed = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] ?? '');
  const shown = (list: string[]) => (list.length > 3 ? [...list.slice(0, 3), count(list.length - 3, 'more kind')] : list);
  const tweaks = s.knobs ? `Tweaks tunes ${count(s.knobs, 'value')}` : live.length ? `Tweaks has ${listed(live)}` : '';
  const named = s.types.filter((t) => t.name !== '…');
  const moved = named.filter((t) => !t.create && t.move).map((t) => `the ${kindWords(t.name)}`);
  const placed = named.filter((t) => t.create).map((t) => kindsWord(t.name));
  const verbs = [moved.length ? `moves ${listed(shown(moved))}` : '', placed.length ? `places ${listed(shown(placed))}` : ''].filter(Boolean);
  const edit = s.entities && verbs.length ? `Play | Edit (F8) ${verbs.join(' and ')}` : '';
  const parts = [tweaks, edit].filter(Boolean);
  return parts.length ? `In the play window, ${parts.join(' and ')}.` : null;
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "M3", "m3" or "3" as 3; a usage error otherwise. */
export function milestoneNumber(raw: unknown) {
  const m = /^m?(\d{1,2})$/i.exec(String(raw ?? '').trim());
  if (!m) usage('Usage: pixelriver milestone close M<n> --playable "<what the player can do now>" [--skip-playtest "<why>"] [--skip-target-check "<why>"] [--skip-hitch "<why>"] [--skip-editor "<why>"]');
  return Number(m[1]);
}

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * Did this run report play a production build that loaded (pixelriver playtest on the game folder, playtest script
 * --prod)? A page that loaded but whose capture stalled (captureStalled: no frame from it) does not count.
 */
export function productionRun(report: unknown) {
  if (!report || typeof report !== 'object') return false;
  // the check proves only an object: the fields below are read as the unknowns they may be
  const r = report as { build?: unknown; target?: { kind?: unknown }; buildRecipe?: unknown; servedDir?: unknown; captureStalled?: unknown; loadOk?: unknown; ok?: unknown; degradedBuild?: unknown };
  const prod = Boolean(r.build) || r.target?.kind === 'production-build' || (r.buildRecipe === 'static' && typeof r.servedDir === 'string' && OUTPUT_DIRS.includes(path.basename(r.servedDir)));
  const stalled = Array.isArray(r.captureStalled) && r.captureStalled.length > 0;
  return prod && (r.loadOk === true || r.ok === true) && !r.degradedBuild && !stalled;
}

/** A run's report: its path from the project root, its modified time, the picture it names first, and its JSON (unchecked). */
export type RunReport = { file: string; at: number; shot: string | null; report: unknown };

/** The picture a run report names first (its sheet, else its first screenshot), from the project root; null for none. */
function firstShot(root: string, r: unknown) {
  if (!isRecord(r)) return null;
  const shot = r.sheet ?? r.contactSheet ?? (Array.isArray(r.screenshots) ? r.screenshots[0] : null) ?? null;
  return typeof shot === 'string' ? toPosix(path.isAbsolute(shot) ? path.relative(root, shot) : shot) : null;
}

/** The reports `<dir>/<run>/<name>` of the project at `root` that `ok` accepts, newest first; unreadable ones are left out. */
export function runReports(root: string, dir: string, name: string, ok: (r: unknown) => boolean): RunReport[] {
  const found: RunReport[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(path.join(root, dir));
  } catch {
    return found;
  }
  for (const n of names) {
    const file = path.join(root, dir, n, name);
    let st;
    try {
      st = statSync(file);
    } catch {
      continue;
    }
    const r: unknown = readJson(file);
    if (ok(r)) found.push({ file: toPosix(path.relative(root, file)), at: st.mtimeMs, shot: firstShot(root, r), report: r });
  }
  return found.sort((a, b) => b.at - a.at);
}

/** Where pixelriver playtest and pixelriver playtest script write their run folders. */
export const PLAYTEST_RUNS = path.join('.pixelriver', 'playtest');

/**
 * The newest production playtest that loaded: pixelriver playtest runs (.pixelriver/playtest/<stamp>/report.json) and critic
 * packets (.pixelriver/critic/r<n>/packet.json, a production-path build). `{ file, at, shot }` or null.
 */
export function newestProductionPlaytest(root: string) {
  // packet.json is critic packet's own file: every opening loaded
  const packet = (r: unknown) => isRecord(r) && Array.isArray(r.openings) && r.openings.length > 0 && r.openings.every((o: unknown) => isRecord(o) && Boolean(o.loadOk));
  const found = [...runReports(root, PLAYTEST_RUNS, 'report.json', productionRun), ...runReports(root, path.join('.pixelriver', 'critic'), 'packet.json', packet)].sort((a, b) => b.at - a.at)[0];
  return found ? { file: found.file, at: found.at, shot: found.shot } : null;
}

/** Replace the body of the first section whose heading matches `re` (up to the next heading of its level or higher). */
export function replaceSection(text: string, re: RegExp, body: string[]) {
  const lines = text.split('\n');
  const blanked = fenceBlanked(text);
  let start = -1;
  let level = 0;
  let end = lines.length;
  for (let i = 0; i < blanked.length; i++) {
    const h = HEADING_RE.exec(blanked[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= level) {
      end = i;
      break;
    }
    if (start < 0 && re.test(h[2].replace(/[*_`]/g, '').trim())) [start, level] = [i, h[1].length];
  }
  if (start < 0) return null;
  lines.splice(start + 1, end - start - 1, '', ...body, ...(end < lines.length ? [''] : []));
  return lines.join('\n');
}

/** Rewrite one wiki page in place, its line endings kept; false when the page or section is missing. */
function rewritePage(wikiRoot: string, rel: string, re: RegExp, body: string[]) {
  const file = path.join(wikiRoot, ...rel.split('/'));
  if (!existsSync(file)) return false;
  const raw = readFileSync(file, 'utf8');
  const next = replaceSection(normalizeText(raw), re, body);
  if (next === null) return false;
  writeFileSync(file, styled(next, textStyle(raw)));
  return true;
}

/** plan.md's new Current milestone after M<n> closes. */
export function currentAfterClose(outline: ReturnType<typeof planOutline>, n: number, stamp: string) {
  const c = outline.current;
  if (!c) return `Every milestone and Finishing task is closed (M${n} closed ${stamp}): the done audit, stage=done and the final note remain.`;
  const name = c.id === FINISHING_ID ? 'Finishing' : `${c.id}: ${c.title}`;
  return `${name}: ${c.done} of ${c.total} tasks done; next: ${clip(outline.next ?? '', 160)}. (M${n} closed ${stamp}.)`;
}

/** game.md Current status lines kept through a rewrite: how to start or play the game. */
const KEEP_STATUS_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:how to (?:play|run|start)|play it|run it|start it|url|controls)\b/i;
const STAGE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:current\s+)?stage\b/i;

/** game.md's new Current status: its Stage line, what the player can do now, what is next, and any how-to-play lines. */
function statusAfterClose(game: ReturnType<typeof readWikiPage>, { n, playable, outline, stage }: { n: number; playable: string; outline: ReturnType<typeof planOutline>; stage: unknown }) {
  const lines = (game?.body ?? '').split('\n');
  // headings as replaceSection reads them: a "# line" inside a code fence is none
  const blanked = fenceBlanked(game?.body ?? '');
  const sec = [];
  let inSec = false;
  let level = 0;
  for (const [i, l] of lines.entries()) {
    const h = HEADING_RE.exec(blanked[i] ?? '');
    if (h) {
      if (inSec && h[1].length <= level) break;
      if (!inSec && /^current status\b/i.test(h[2])) [inSec, level] = [true, h[1].length];
      continue;
    }
    if (inSec && l.trim() && !/TODO\(pixelriver\)/.test(l)) sec.push(l);
  }
  const stageLine = sec.find((l) => STAGE_RE.test(l)) ?? `Stage: ${stage === 'finishing' || stage === 'done' ? stage : 'building'}`;
  const c = outline.current;
  const next = c ? ` Next: ${c.id === FINISHING_ID ? 'Finishing' : `${c.id} ${c.title}`}.` : '';
  return [stageLine, '', `M${n} done: ${playable.replace(/[.\s]+$/, '')}.${next}`, ...sec.filter((l) => KEEP_STATUS_RE.test(l) && !STAGE_RE.test(l))];
}

/** One thing a close still owes: what it is, with what to do about it (its skip flag among that), and the command that runs it when one does. */
type OwedItem = { code: string; what: string; run?: string };

/**
 * The refusal of a close: everything it still owes at once, so the agent meets one list and not one refusal after
 * another, and as its fix one command line: the runs among it, then the close again. What a run cannot settle (open
 * tasks, target scores, the editor, the asset pipeline) is done first. A skip flag stays with its own item and is never
 * part of the command line: each needs its own reason.
 */
export function owedRefusal(n: number, owed: readonly OwedItem[], playable: string): CliError {
  const runs = owed.flatMap((x) => (x.run ? [x.run] : []));
  const byHand = owed.flatMap((x, i) => (x.run ? [] : [`(${i + 1})`]));
  const words = /^[^"$`\\]+$/.test(playable) ? playable : '<the same words>';
  const line = [...runs, `pixelriver milestone close M${n} --playable "${words}"`].join(' && ');
  const message = owed.length === 1
    ? `M${n} not closed${/^while\b/.test(owed[0].what) ? ' ' : ': '}${owed[0].what}`
    : `M${n} not closed, ${owed.length} things are owed: ${owed.map((x, i) => `(${i + 1}) ${x.what}`).join('; ')}`;
  const first = byHand.length ? `${owed.length === 1 ? 'that first' : `${byHand.join(', ')} first`}, then in one line: ` : '';
  return new CliError(message, 1, { error: { code: 'milestone-owed', fix: `${first}${line}` }, owed: owed.map(({ code, what, run: command }) => ({ code, what, ...(command ? { run: command } : {}) })) });
}

/**
 * The uncommitted game files of helpers still out on other tracks than the milestone's (the lead's track, and the one its title
 * names: "M4: Sound and music" is the audio track's too): a report older than one of them is no older for the work
 * being closed. Asks git only while such a helper is on the ledger; without git, none.
 */
async function othersChanges(root: string, title: string, env: Record<string, string | undefined> = process.env): Promise<ReturnType<typeof othersWork>> {
  const own = [...new Set([LEAD_TRACK, inferTrack(title.replace(/\s+/g, '-'))])];
  if (!currentHelpers(root).some((h) => !own.includes(h.track))) return [];
  const bin = findGit(root, env);
  if (!bin) return [];
  const list = async (args: string[]) => {
    const r = await runProcess({ cmd: bin, args: [...GIT_GUARD, ...args, '-z', '--', 'index.html', 'src', 'public'], cwd: root, env, timeoutMs: 30_000 });
    return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : null;
  };
  const edited = await list(['ls-files', '-m', '-o', '--exclude-standard']);
  const staged = await list(['diff', '--cached', '--name-only', '--no-renames', '--relative']);
  if (!edited || !staged) return [];
  return othersWork(root, [...new Set([...edited, ...staged])], { own });
}

/** The line a close prints for the files that did not count as a change, when one of them is newer than what did. */
function othersNote(others: ReturnType<typeof othersWork>) {
  const who = [...new Set(others.map((x) => `${x.name} (${x.track} track)`))];
  return `not counted as a change: ${count(others.length, 'uncommitted file')} of ${who.slice(0, 3).join(', ')}${who.length > 3 ? ` and ${who.length - 3} more` : ''}: ${others.slice(0, 3).map((x) => x.path).join(', ')}${others.length > 3 ? ', …' : ''}`;
}

/** Who still works on a file that made a report stale, with the way out: work on something later goes on its own track. */
function stillEditing(root: string, file: string) {
  const [who] = othersWork(root, [file], { own: [] });
  return who ? ` (${who.name}, on the ${who.track} track, works on it: a helper on later work gets its own track, pixelriver agent start <name> --track <word>, and its uncommitted files do not count here)` : '';
}

const str = (flags: Record<string, unknown>, k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]).trim());

/**
 *   `deps.newestGameChange`: a test's walk (a real one is cut short only past MAX_GAME_ENTRIES entries)
 */
export async function run({ argv, flags, cwd, deps }: CommandContext & { deps?: { newestGameChange?: typeof newestGameChange } }) {
  const [sub, id, ...extra] = argv;
  if (sub !== 'close') usage(`pixelriver milestone needs a subcommand: close${sub ? ` (got "${sub}")` : ''}`);
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const n = milestoneNumber(id);
  const playable = str(flags, 'playable');
  if (!playable) usage(`pixelriver milestone close M${n} needs --playable "<what the player can do now>" (it goes into game.md's Current status and the line for the owner)`);
  const placeholder = playableProblem(playable);
  if (placeholder) usage(placeholder);
  const skip = str(flags, 'skip-playtest');
  if (skip !== undefined && skip.length < 3) usage('--skip-playtest needs the reason in words (a game pixelriver playtest cannot run)');
  const skipTargets = str(flags, 'skip-target-check');
  if (skipTargets !== undefined && skipTargets.length < 3) usage('--skip-target-check needs the reason in words');
  const skipHitch = str(flags, 'skip-hitch');
  if (skipHitch !== undefined && skipHitch.length < 3) usage('--skip-hitch needs the reason in words (a machine with no GPU, a game that draws no WebGL)');
  const skipEditor = str(flags, 'skip-editor');
  if (skipEditor !== undefined && skipEditor.length < 3) usage('--skip-editor needs the reason in words (why the first playable build declares nothing to the PixelRiver Editor)');
  const root = findProjectRoot(cwd);
  let project;
  try {
    project = readProject(root);
  } catch (err) {
    fail((err as Error).message, 1); // as Error: not checked; readProject throws only Error
  }
  const wikiRoot = wikiRootFor(root, project);
  const plan = readWikiPage(wikiRoot, 'plan.md');
  if (!plan || plan.error) fail(`${toPosix(path.relative(root, path.join(wikiRoot, 'plan.md')))} ${plan ? 'has a frontmatter error' : 'does not exist'}: fix it, then close again`, 1);
  const outline = planOutline(plan);
  const m = outline.milestones.find((x) => x.n === n);
  if (!m) fail(`plan.md has no milestone M${n} with tasks (it has: ${outline.milestones.map((x) => x.id).join(', ') || 'none'})`, 1);
  // everything the close owes, named at once (owedRefusal)
  const problems: OwedItem[] = [];
  // what the owner asked for since then never holds it: those tasks move to the next milestone
  const later = movableRequests(m);
  const open = openTasks(m.items).filter((x) => !later.includes(x));
  if (open.length) {
    const list = open.slice(0, 3).map((x) => `"${clip(x.claim, 70)}" (plan.md:${x.line})`).join(', ');
    problems.push({ code: 'tasks-open', what: `M${n} has ${count(open.length, 'open task')}: ${list}${open.length > 3 ? ', …' : ''}: tick each with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>) or record it as left open (--gap "<reason>")` });
  }
  const owed = milestoneTargetsOwed(root, n, { hours: budgetOf(project)?.hours ?? null, without: later.map((x) => x.text) });
  if (owed && skipTargets === undefined) problems.push({ code: owed.code, what: `${owed.message}; to close it anyway: --skip-target-check "<why>" (logged)` });
  // the asset pipeline starts before content is built on stand-ins (asset-pipeline.mts)
  const pipeline = assetPipeline(root, project, { wikiRoot });
  if (pipeline.missing.length && !pipeline.later) problems.push({ code: 'asset-pipeline', what: pipelineText(pipeline, '').trim() });
  // a game with the playtest kit is built with the editor from its first playable commit (pixelriver-build
  // references/pixelriver-editor.md): M1 is refused while it declares nothing or a feel row's value is a plain constant
  // (M1's floor: the core feel values are knobs), later closes warn. An onboarded game is warned only (lint-editor.mts
  // keeps its findings warnings too). A surface that read no file (src/ holds only the kit copy) cannot tell: a note.
  // Read before the playtest, which must see the code that declares it
  const editor = editorAtClose(root);
  const editorKnown = editor && editor.files > 0 ? editor : null;
  const editorEmpty = editorKnown?.empty === true;
  const plainFeel = editorKnown && !editorEmpty ? plainFeelRows(root, lintContext(wikiRoot, { root, project: null, pages: [] }).readPage, editorKnown) : [];
  const editorOwed = n === 1 && project.mode !== 'existing' && (editorEmpty || plainFeel.length > 0);
  const convert = plainFeel.length ? knobsCommands(root, plainFeel) : [];
  if (editorOwed && skipEditor === undefined) {
    const why = editorEmpty ? `${EDITOR_EMPTY_TEXT}: ${EDITOR_TODO_TEXT}` : `M1's floor is the core feel values as knobs, and ${feelNotKnobText(plainFeel, convert)}`;
    problems.push({ code: editorEmpty ? 'editor-empty' : 'feel-not-knob', what: `${why}; to close it anyway: --skip-editor "<why>" (logged)` });
  }
  // what other tracks' helpers have not committed does not make a report of this work stale
  const walk = deps?.newestGameChange ?? newestGameChange;
  const others = await othersChanges(root, m.title);
  const newest = walk(root);
  const change = others.length ? walk(root, { ignore: new Set(others.map((x) => x.path)) }) : newest;
  const othersLine = others.length && newest && newest.file !== change?.file ? othersNote(others) : null;
  const partialChange = partialChangeNote(change);
  const played = newestProductionPlaytest(root);
  const playWhy = staleRunWhy(played, change, { what: 'the newest production playtest', none: 'no production playtest has run here' });
  // under a 2-hour budget the close goes on the green scenario gate it prints: the first production playtest is
  // Finishing 3's (pixelriver audit ready lists it as a blocker until a current one exists)
  const playtestOwed = closeNeedsPlaytest(project);
  if (skip === undefined && playtestOwed && playWhy) {
    problems.push({ code: played ? 'playtest-stale' : 'playtest-missing', run: 'pixelriver playtest .', what: `${playWhy}${played && change ? stillEditing(root, change.file) : ''}: run pixelriver playtest . (it builds and plays the production build); for a game pixelriver playtest cannot run: --skip-playtest "<why>"` });
  }
  // a WebGL game's loading and hitches are measured, never read from code (a 3D game: Play froze 7.4-12 s on a GPU while
  // every gate was green): a fresh green pixelriver perf hitch report
  const hitch = isWebglGame(project) ? hitchRefusal(root, change) : null;
  if (hitch && skipHitch === undefined) {
    problems.push({ code: hitch.code, run: 'pixelriver perf hitch', what: `${hitch.why}${hitch.code === 'hitch-stale' && change ? stillEditing(root, change.file) : ''}: run pixelriver perf hitch (a cold GPU run: boot to title, the start input to playable, each scenario with a "hitch" field first use and repeat) and fix what it names; on a machine with no GPU, or for another reason in words: --skip-hitch "<why>" (logged)` });
  }
  if (problems.length) throw owedRefusal(n, problems, playable);
  const now = new Date();
  const stamp = requestStamp(now);
  const moved = later.length ? moveRequests(root, wikiRoot, n) : null;
  const after = moved ? planOutline(readWikiPage(wikiRoot, 'plan.md')) : outline;
  const wasLogged = loggedClosed(readText(path.join(wikiRoot, 'log.md'))).has(n);
  const planWritten = rewritePage(wikiRoot, 'plan.md', /^current milestone\b/i, [currentAfterClose(after, n, stamp)]);
  const game = readWikiPage(wikiRoot, 'game.md');
  const gameWritten = rewritePage(wikiRoot, 'game.md', /^current status\b/i, statusAfterClose(game, { n, playable, outline: after, stage: project.stage }));
  const skipped = [moved ? `${count(moved.tasks.length, 'later request')} moved to ${moved.milestone}` : '', skip !== undefined ? `closed without a production playtest: ${skip}` : '', owed ? `closed without its Game Targets (${owed.code}): ${skipTargets}` : '', hitch ? `closed without a green hitch report (${hitch.code}): ${skipHitch}` : '', editorOwed ? `closed ${editorEmpty ? 'without an editor surface' : 'with feel values as plain constants, not knobs'}: ${skipEditor}` : ''].filter(Boolean).join('; ');
  const logged = wasLogged ? null : appendLog(wikiRoot, `M${n} done: ${playable.replace(/[.\s]+$/, '')}${skipped ? ` (${skipped})` : ''}`, { kind: 'Update' });
  buildIndexes(wikiRoot);
  let lintSummary = null;
  // lint's errors, each printed in full (an ERROR line, as pixelriver wiki lint prints it) so the agent fixes them
  // without a second lint call; the warnings stay a count
  let lintErrors: Issue[] = [];
  try {
    // lintWiki, as pixelriver wiki lint runs it: with the rule modules (plan, drift, budget, inputs, assets, editor)
    const r = await lintWiki(wikiRoot);
    // milestone-uncommitted for M<n> is the commit this close prints next, not a warning to count
    const owedNow = (f: Issue) => f.rule === 'milestone-uncommitted' && f.message.startsWith(`M${n} `);
    lintErrors = r.errors;
    lintSummary = { errors: r.errors.length, warnings: r.warnings.filter((f: Issue) => !owedNow(f)).length, errorList: r.errors.map((f: Issue) => ({ rule: f.rule, path: f.path, line: f.line ?? null, message: f.message })) };
  } catch {
    lintSummary = null;
  }
  const scenarios = existsSync(path.join(root, SCENARIOS_DIR)) && readdirSync(path.join(root, SCENARIOS_DIR)).some((f) => f.endsWith('.json'));
  // the subject goes inside double quotes of a command the agent pastes into bash or PowerShell: no ", $, \ or `
  const message = `M${n}: ${clip(m.title || 'milestone done', 60)}`.replace(/"/g, "'").replace(/[$\\`]/g, '').replace(/\s+/g, ' ').trim();
  const gate = scenarios ? `pixelriver scenario run --all --commit -m "${message}"` : `git add <the game's files> && git commit -m "${message}"`;
  let p = null;
  try {
    p = computeProgress(root, { now, wiki: true });
  } catch {
    p = null;
  }
  let usageNow = null;
  try {
    usageNow = usageText(root);
  } catch {
    usageNow = null;
  }
  // the owner hears the wiki's health at each close and, where the status line recorded readings, the Claude
  // usage so far
  // and what the play window holds for them (the editor surface), in one sentence
  const tweaks = editorKnown ? tweaksSentence(editorKnown) : null;
  const owner = `M${n}${m.title ? ` ${m.title}` : ''} is done: ${playable.replace(/[.\s]+$/, '')}.${tweaks ? ` ${tweaks}` : ''}${p ? ` Now: ${p.line}.` : ''}${p?.wiki?.line ? ` ${capitalize(p.wiki.line)}.` : ''}${usageNow ? ` Claude usage: ${usageNow}.` : ''}${played?.shot && (playtestOwed || !playWhy) ? ` Screenshot: ${played.shot}` : ''}`;
  const rel = toPosix(path.relative(root, wikiRoot)) || '.';
  // a scoped expert pass linked to M<n> that is still open: a warning, never a refusal
  let sceneWarnings: string[] = [];
  try {
    sceneWarnings = milestoneSceneWarnings(root, n);
  } catch {
    sceneWarnings = [];
  }
  // an editor finding lint already printed as an ERROR line (at Finishing) is not said again as a warning, unless the
  // warning carries M1's --skip-editor reason
  const linted = (rule: string) => !editorOwed && lintErrors.some((f) => f.rule === rule);
  const stageLine = stageNotBuildingLine(project.stage);
  // a milestone is a content batch: the look or play check it brings due
  let dueLines: string[];
  try {
    dueLines = checksNow(root, project, { now }).due.map(checkLine);
  } catch (err) {
    dueLines = [`warning: which check is due could not be read (${errorMessage(err)})`];
  }
  const head = [
    `M${n} closed: every task${moved ? ' of its own' : ''} is closed${skip !== undefined ? ` (no production playtest: ${skip})` : played && !playWhy ? `; production playtest ${played.file}` : `; ${PLAYTEST_AT_FINISHING}`}`,
    ...(moved ? [`still open, moved to ${moved.milestone}${moved.created ? ' (new)' : ''} with their stamps: ${count(moved.tasks.length, 'task')} the owner asked for later: ${moved.tasks.map((t) => `"${clip(t, 70)}"`).join(', ')}`] : []),
    planWritten ? `${rel}/plan.md: Current milestone rewritten: ${currentAfterClose(after, n, stamp)}` : `${rel}/plan.md has no ## Current milestone section: add one`,
    gameWritten ? `${rel}/game.md: Current status rewritten from --playable` : `${rel}/game.md has no ## Current status section: add one`,
    logged ? `${rel}/log.md: ${logged.entry}` : `${rel}/log.md already says M${n} done: nothing logged again`,
    lintSummary ? `lint: ${count(lintSummary.errors, 'error')}, ${count(lintSummary.warnings, 'warning')}${lintSummary.warnings ? ' (pixelriver wiki lint lists the warnings)' : ''}` : 'lint: could not run (pixelriver wiki lint)',
  ];
  const tail = [
    ...(editorKnown ? [`editor: ${surfaceText(editorKnown)}`] : editor ? [`note: ${EDITOR_UNREAD_TEXT}`] : []),
    ...(editorEmpty && !linted('editor-empty') ? [`warning: ${EDITOR_EMPTY_TEXT}${editorOwed ? ` (M1 closed with --skip-editor: ${skipEditor})` : ''}: ${EDITOR_TODO_TEXT}`] : []),
    ...(plainFeel.length && !linted('feel-not-knob') ? [`warning: ${feelNotKnobText(plainFeel, convert)}${editorOwed ? ` (M1 closed with --skip-editor: ${skipEditor})` : ''}`] : []),
    // after lint's ERROR lines and near the end, where a piped tail still shows it
    ...dueLines,
    ...(stageLine ? [stageLine] : []),
    ...sceneWarnings.map((w) => `warning: ${w}`),
    ...(partialChange ? [`warning: ${partialChange}`] : []),
    ...(othersLine ? [`note: ${othersLine}`] : []),
    `commit it: ${gate}`,
    `tell the owner: ${owner}`,
  ];
  // the ERROR lines get what the budget leaves after the close's other lines (and the "… more" line, ~100 characters)
  const lines = [...head, ...lintErrorLines(lintErrors, AGENT_OUTPUT_BUDGET - [...head, ...tail].join('\n').length - 100), ...tail];
  return {
    data: { milestone: `M${n}`, title: m.title, closed: true, moved, playtest: played, skipPlaytest: skip ?? null, targetsOwed: owed ?? null, skipTargetCheck: owed ? skipTargets : null, hitch: hitch ? { owed: hitch.code, skipped: skipHitch } : isWebglGame(project) ? { green: latestHitch(root)?.file ?? null } : null, planWritten, gameWritten, logged: logged?.entry ?? null, lint: lintSummary, editor: editor ? editorData(editor, { known: editorKnown !== null, skipped: editorOwed ? skipEditor ?? null : null, plainFeel, owner: tweaks }) : null, gate, owner, progress: p, wiki: p?.wiki?.line ?? null, usage: usageNow, sceneWarnings, gameChange: change ? { file: change.file, partial: change.partial === true } : null, notCounted: othersLine ? others.map((x) => ({ file: x.path, helper: x.name, track: x.track })) : [], stageWarning: stageLine },
    text: lines.join('\n'),
  };
}

function readText(file: string) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
