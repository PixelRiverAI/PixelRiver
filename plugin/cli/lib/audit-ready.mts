// `pixelriver audit ready`: the blockers of the done audit PixelRiver already knows, listed before an auditor is spent on
// them. Each one fails a done-audit check as surely as the auditor would find it (references/done-audit.md):
//   - check 8: the newest `pixelriver perf hitch` report is not green, or older than the last change to the game's
//     files; a WebGL game with no measured report (none, or one on a software renderer) unless the wiki log has a
//     milestone closed with --skip-hitch. A --prod run that left the game's hitch scenarios out never stands for them:
//     the newest report that played them is the one read, and with none, its absence is the blocker;
//   - check 16: a shipped file whose receipt does not check (receipt damaged), whose recipe run is not sealed, or is
//     sealed and still owes its record, or that no longer matches its receipt with no recorded step between (edited
//     after its approval, a hand record in its place counted so), or whose result was set aside after its approval:
//     the rows of `pixelriver audit receipts` (recipes/shipped.mts), read once, so the two never disagree. One
//     blocker per run and kind, and one line for a kind with more than three runs. A file made outside a run, files made
//     before receipts and receipts not on this machine never block; an asset file in the game that no run, receipt or
//     record names (the "no record" files of `audit receipts`) does, once for all of them, with the commands that
//     settle it, and so does one handed in to a run that is open, with that run; one made again since `pixelriver made`
//     recorded it is a note with its one command. A shipped file no plan clears for commercial use (pixelriver services licenses) blocks too;
//   - checks 8 and 6: the lead's long runs, the production playtest (`pixelriver playtest .` on the production build)
//     and the `--prod` behaviour run (pixelriver/audit/behaviour.json when the game has it, else any `--prod` script run
//     but touch.json), are missing, none started after the last game change (a run dates from its run folder's stamp,
//     taken before it builds: its report is written when it ends), or the runs that did miss a size `--sizes auto`
//     names (run one size at a time, each run counts for its sizes: a playtest size that loaded and captured, though
//     another size of that run stalled or failed to load; a behaviour size whose steps passed). A game with touch
//     controls (it has pixelriver/audit/touch.json, as the starters ship it) owes check 6 the `--prod` run of that touch
//     path too, at the phone sizes of the recorded orientation (the touch controls show only on touch devices); one
//     without them deletes that file. A behaviour run that stands but gives no input for IDLE_ROUND_MS after its last
//     Play tap (a round of waits) is no full run: check 6 again, or a note for the auditor to judge when its script
//     says why its player rightly gives no input that long (its top-level "idle" field). A note
//     instead when a milestone was closed with --skip-playtest (for a game pixelriver playtest cannot run) and no
//     production run, of any code, has loaded and captured here (a playtest size, or a behaviour size whose steps
//     passed); once one has, the skip excuses none of them. The runs that stand are listed for the auditor;
//   - check 7 (and 9): a ticked item cites a committed picture of the game older than its last change (lint
//     evidence-picture-stale: a showcase or store shot of an older build); an item marked "(as of <sha>)" is history
//     (lint keeps it a warning even at done), never a blocker;
//   - check 2: the audio coverage over the runs is short on the current source: a shipped file never started or started
//     only on an older build, a named sound never played or played only on older sources;
// A game with the playtest kit that declares nothing to the PixelRiver Editor (editor-surface.mts: the owner's play window
// shows an empty Tweaks tab) gets a note, never a blocker: lint-editor.mts warns of it.
// Read-only: it runs no browser and writes nothing.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { hitchName, latestHitch, newestGameChange, scenarioList } from './hitch-report.mts';
import type { GameChange } from './hitch-report.mts';
import { coverageByBuild, coverageFails, coverageHeadline, loadReports, scanReports } from './audio-coverage.mts';
import { stampForPath } from './dates.mts';
import { shortTime } from './evidence.mts';
import { AUDIT_CHECKS } from './audit-checks.mts';
import { lint, projectHasCode, wikiRootFor } from './wiki.mts';
import { readProject } from './project.mts';
import { argWord, CliError, count } from './output.mts';
import { EDITOR_EMPTY_TEXT, EDITOR_TODO_TEXT, EDITOR_UNREAD_TEXT, isWebglGame, PLAYTEST_RUNS, runReports, staleRunWhy } from './commands/milestone.mts';
import type { RunReport } from './commands/milestone.mts';
import { editorSurface } from './editor-surface.mts';
import { isRecord } from './guards.mts';
import { OUTPUT_DIRS, scriptOf } from './playtest.mts';
import { handInWords } from './recipes/hand-in-words.mts';
import { CUSTOM_RECIPE } from './recipes/recipe-file.mts';
import { TAKE_OUT, moveLine, recordWays, notCleared, shippedFiles, unclearedText } from './recipes/shipped.mts';
import type { ShippedMatch, ShippedRow } from './recipes/shipped.mts';
import { staleLines } from './recipes/stale-records.mts';
import { DEFAULT_VIEWPORT, defaultSizes, phoneSizesFor } from './viewports.mts';

/** A blocker: the done-audit check it fails (number and name), what PixelRiver knows, and what to do first. */
export type AuditBlocker = { check: number; name: string; what: string; fix: string };
/**
 * The readiness: `ready` while no blocker is known; `notes` say what was not checked and why; `runs` are the lead's run
 * reports of the current code that the auditor reads instead of running them again.
 */
export type AuditReadiness = { ready: boolean; blockers: AuditBlocker[]; notes: string[]; runs: string[] };

/** The done-audit checks this reads, by number (audit-checks.mts names them). */
const CHECK = Object.freeze({ sounds: 2, run: 6, asked: 7, ship: 8, licenses: 16 });
const checkName = (id: number) => AUDIT_CHECKS.find((c) => c.id === id)?.name ?? '';

/** The words milestone close logs for a milestone closed with --skip-hitch (commands/milestone.mts). */
const SKIP_HITCH_LOGGED = 'closed without a green hitch report';
/** The words milestone close logs for a milestone closed with --skip-playtest (commands/milestone.mts). */
const SKIP_PLAYTEST_LOGGED = 'closed without a production playtest';
/**
 * The behaviour script the starters ship, and the touch script beside it (no behaviour run: its own run of the touch
 * controls, at the phone sizes only).
 */
const BEHAVIOUR_SCRIPT = 'pixelriver/audit/behaviour.json';
const TOUCH_SCRIPT = 'pixelriver/audit/touch.json';

/** Did a capture stall (a list of stalls, or one): no frame came from it. */
const stalledIn = (v: unknown) => (Array.isArray(v) ? v.length > 0 : Boolean(v));
/** A production playtest's size (or a run without sizes) that loaded and captured. */
const playtestSizeOk = (b: Record<string, unknown>) => b.loadOk === true && !stalledIn(b.stalled) && !stalledIn(b.captureStalled);
/** A behaviour run's size (or a run without sizes) whose steps passed with nothing stalled. */
const behaviourSizeOk = (b: Record<string, unknown>) => b.ok === true && !stalledIn(b.captureStalled);

/**
 * A `pixelriver playtest .` report of the production build (built, or a dist/, build/ or out/ served as it is; never a
 * degraded build or a script run), whatever its sizes did: playtestSizeOk judges each size, so a --sizes auto run where
 * one size stalled or failed to load still counts for the sizes that loaded and captured. productionRun, the close's
 * test, takes the run whole: its loadOk is every size's, its captureStalled any size's.
 */
function productionPlaytest(r: unknown) {
  if (!isRecord(r) || scriptOf(r) !== null || r.degradedBuild) return false;
  return Boolean(r.build) || (isRecord(r.target) && r.target.kind === 'production-build') || (r.buildRecipe === 'static' && typeof r.servedDir === 'string' && OUTPUT_DIRS.includes(path.basename(r.servedDir)));
}

/** A run folder's name as makeRunDir stamps it (stampForPath: local time to the second; "-2" for a second run that second). */
const RUN_STAMP_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?$/;

/**
 * When a run started (ms), from its run folder's stamp: pixelriver playtest and playtest script name the folder before
 * they build, so it dates the code the run played, while the report's time is when the run ended (a game file changed
 * during a 4-6 minute run is newer than the build it played). Floored to the second, so a change in the second the run
 * started counts as during it. Null for a folder that is no stamp (one --out named).
 */
function runStart(r: RunReport): number | null {
  const name = path.posix.basename(path.posix.dirname(r.file));
  const m = RUN_STAMP_RE.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const at = new Date(y, mo - 1, d, h, mi, s);
  // a stamp no clock shows (month 13, a time a daylight-saving change skips) is no start
  return stampForPath(at) === name.slice(0, 15) ? at.getTime() : null;
}

/**
 * Why the newest run, which ended after the last game change, does not stand for the current code when no run started
 * after it: it started before the change, or its start is not known.
 */
function startedBeforeWhy(newest: RunReport, change: GameChange, what: string) {
  const start = runStart(newest);
  if (start === null) return `the newest ${what} (${newest.file}) ended after the last game change (${change.file}) but its folder is no run stamp (one --out named), so when it started is not known`;
  return `the newest ${what} (${newest.file}) started at ${shortTime(start)}, before the last game change (${change.file}, ${shortTime(change.at)}), and ended after it: it ran on the code before that change`;
}

/** The sizes a run report went through as `ok` asks: each size block's id, or the default size for a run without sizes. */
function runSizes(report: unknown, ok: (block: Record<string, unknown>) => boolean): string[] {
  if (!isRecord(report)) return [];
  if (!Array.isArray(report.sizes)) return ok(report) ? [DEFAULT_VIEWPORT.id] : [];
  return report.sizes.flatMap((s: unknown) => (isRecord(s) && isRecord(s.size) && typeof s.size.id === 'string' && ok(s) ? [s.size.id] : []));
}

/**
 * The newest of `runs` (those of the current code) that together go through every size in `want` (as `ok` asks): each
 * run used, newest first, with the sizes it adds, and the sizes no such run went through.
 */
function sizeCover(runs: RunReport[], want: string[], ok: (block: Record<string, unknown>) => boolean) {
  const used: Array<{ file: string; sizes: string[] }> = [];
  const left = new Set(want);
  for (const r of runs) {
    if (!left.size) break;
    const adds = runSizes(r.report, ok).filter((s) => left.has(s));
    if (!adds.length) continue;
    adds.forEach((s) => left.delete(s));
    used.push({ file: r.file, sizes: adds });
  }
  return { used, missing: [...left] };
}

/**
 * A long run the lead owes before the auditor (the production playtest: check 8; the --prod behaviour run and the
 * touch run: check 6): missing, none started after the last game change, or the runs that did short of a size `want`
 * names (`--sizes auto`, or the touch run's phone sizes: `sizes` says which in the blocker). The blocker, or the runs
 * that stand. `otherwise` ends the fix with what to do when the run is not owed at all (a game without touch controls).
 */
function leadRun(runs: RunReport[], change: GameChange | null, want: string[], { what, none, command, did, ok, sizes = { flag: '--sizes auto', label: '--sizes auto' }, otherwise = '' }: { what: string; none: string; command: string; did: string; ok: (block: Record<string, unknown>) => boolean; sizes?: { flag: string; label: string }; otherwise?: string }) {
  const newest = runs[0] ?? null;
  // the runs of the current code: started after the last game change (with no game file yet, every run)
  const fresh = change ? runs.filter((r) => (runStart(r) ?? -Infinity) >= change.at) : runs;
  const stale = staleRunWhy(newest, change, { what: `the newest ${what}`, none }) ?? (newest && change && !fresh.length ? startedBeforeWhy(newest, change, what) : null);
  const oneAtATime = want.length > 1 ? `; on a slow machine one size at a time (${want.map((s) => `--sizes ${s}`).join(', then ')}): each run counts for its sizes` : '';
  const end = otherwise ? `; ${otherwise}` : '';
  if (stale) return { blocker: { what: stale, fix: `run ${command} ${sizes.flag} on the audited commit, alone (never beside another browser run)${oneAtATime}${end}` } };
  const cover = sizeCover(fresh, want, ok);
  if (cover.missing.length) {
    const went = cover.used.flatMap((u) => u.sizes);
    const done = went.length ? `${did} ${went.join(', ')}, not ${cover.missing.join(', ')}` : `${did} none of ${cover.missing.join(', ')}`;
    return { blocker: { what: `${change ? `since the last game change (${change.file}) ` : ''}the ${what} ${done} (${sizes.label})`, fix: `run ${command} --sizes ${cover.missing.join(',')} on the audited commit (a size that failed: fix what its report names first)${end}` } };
  }
  return { runs: cover.used };
}

/** A stretch of a behaviour run's last round this long with no input in it leaves the player idle: no full run (check 6). */
export const IDLE_ROUND_MS = 15_000;
/** A run report's step that taps or clicks the starters' Play button (`[data-action="play"]`), by its step text. */
const PLAY_STEP_RE = /^(?:tap|click)\b.*\[\s*data-action\s*=\s*(["']?)play\1\s*\]/i;
/** The step kinds that give the game no input: they wait, look, read or hide the page. */
const NO_INPUT_KINDS: ReadonlySet<string> = new Set(['wait', 'screenshot', 'storage', 'state', 'blur', 'visibility', 'until', 'watch', 'tick', 'motion', 'expect']);

/**
 * The longest stretch of a run's steps (a report's `steps`: kind, step text, ms) after its last tap or click on Play
 * that gives the game no input (a pad release or disconnect and a pointer up give none either): its wall time and its
 * first and last step numbers (1-based). Null when no step taps Play or none follows it.
 */
export function idleAfterPlay(steps: unknown): { ms: number; from: number; to: number } | null {
  if (!Array.isArray(steps)) return null;
  const text = (s: unknown) => (isRecord(s) && typeof s.step === 'string' ? s.step : '');
  const play = steps.findLastIndex((s) => isRecord(s) && (s.kind === 'tap' || s.kind === 'click') && PLAY_STEP_RE.test(text(s)));
  if (play < 0 || play === steps.length - 1) return null;
  const noInput = (s: unknown) => isRecord(s) && typeof s.kind === 'string' && (NO_INPUT_KINDS.has(s.kind) || (s.kind === 'pad' && /^pad (?:release|disconnect)\b/.test(text(s))) || (s.kind === 'pointer' && /^pointer up\b/.test(text(s))));
  const num = (s: unknown, i: number) => (isRecord(s) && typeof s.i === 'number' ? s.i + 1 : i + 1);
  let best = { ms: 0, from: num(steps[play + 1], play + 1), to: num(steps[play + 1], play + 1) };
  // the stretch of no-input steps so far: its wall time and its first step (null between stretches)
  let runMs = 0;
  let runFrom: number | null = null;
  for (let i = play + 1; i < steps.length; i++) {
    const s: unknown = steps[i];
    if (!noInput(s)) {
      runMs = 0;
      runFrom = null;
      continue;
    }
    const ms = isRecord(s) && typeof s.ms === 'number' && Number.isFinite(s.ms) ? s.ms : isRecord(s) && typeof s.waitedMs === 'number' ? s.waitedMs : 0;
    runMs += ms;
    runFrom ??= num(s, i);
    if (runMs > best.ms) best = { ms: runMs, from: runFrom, to: num(s, i) };
  }
  return best;
}

/**
 * The first size of a behaviour run whose last round gives no input for IDLE_ROUND_MS or longer (idleAfterPlay): the
 * size (null for a run without sizes) and the stretch; null when every size plays.
 */
function idleRound(report: unknown): { size: string | null; ms: number; from: number; to: number } | null {
  if (!isRecord(report)) return null;
  const blocks: Array<{ size: string | null; steps: unknown }> = Array.isArray(report.sizes)
    ? report.sizes.flatMap((b: unknown) => (isRecord(b) ? [{ size: isRecord(b.size) && typeof b.size.id === 'string' ? b.size.id : null, steps: b.steps }] : []))
    : [{ size: null, steps: report.steps }];
  for (const b of blocks) {
    const idle = idleAfterPlay(b.steps);
    if (idle && idle.ms >= IDLE_ROUND_MS) return { size: b.size, ...idle };
  }
  return null;
}

/** A behaviour script's top-level field that says why its player rightly gives no input for IDLE_ROUND_MS or longer. */
export const IDLE_FIELD = 'idle';
/** The longest idle reason a note quotes. */
const IDLE_REASON_MAX = 200;

/**
 * Why a run's script says its player gives no input that long: its top-level IDLE_FIELD, read from the script file the
 * report names (its path from the project root), clipped; null when the run names no script, the file is gone or not
 * JSON, or it gives no reason.
 */
function idleReason(root: string, report: unknown): string | null {
  const key = isRecord(report) ? scriptOf(report)?.key : undefined;
  if (key === undefined) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.isAbsolute(key) ? key : path.join(root, ...key.split(/[\\/]/)), 'utf8').replace(/^﻿/, ''));
  } catch {
    return null; // no such script now, or not JSON: no reason given
  }
  const why = isRecord(raw) ? raw[IDLE_FIELD] : undefined;
  if (typeof why !== 'string' || !why.trim()) return null;
  const t = why.replace(/\s+/g, ' ').trim();
  return t.length > IDLE_REASON_MAX ? `${t.slice(0, IDLE_REASON_MAX - 1)}…` : t;
}

/**
 * What of `pixelriver audit receipts` blocks the done audit, in the order the blockers are listed: four matches, and a
 * result the person set aside after its approval (the row's `setAsideAfter`, whatever its match).
 */
const RECEIPT_BLOCKERS = Object.freeze(['receipt damaged', 'run open', 'record owed', 'changed', 'set aside'] as const);
type ReceiptBlocker = (typeof RECEIPT_BLOCKERS)[number];
/** Most paths a shipped-file blocker names, and most runs of one kind listed one line each, before they are counted. */
const MAX_PATHS = 3;
const MAX_RUNS = 3;

/** The blocker kinds of one row (none for a row that blocks nothing). */
function blockerKinds(r: ShippedRow): ReceiptBlocker[] {
  const kinds: ReceiptBlocker[] = [];
  const m: ShippedMatch = r.match;
  if (m === 'receipt damaged' || m === 'run open' || m === 'record owed' || m === 'changed') kinds.push(m);
  if (r.setAsideAfter !== null) kinds.push('set aside');
  return kinds;
}

/**
 * The check 16 blockers of the shipped files (the rows of recipes/shipped.mts): one per run and kind (RECEIPT_BLOCKERS,
 * then by run), saying how many files and which, and what to run; a kind of more than MAX_RUNS runs is one line, with
 * the count, the first paths and the fix once. Rows of any other match block nothing.
 */
function receiptBlockers(rows: readonly ShippedRow[]): Array<{ what: string; fix: string }> {
  const groups = new Map<string, { kind: ReceiptBlocker; run: string; files: ShippedRow[] }>();
  for (const r of rows) {
    if (r.run === null) continue;
    for (const kind of blockerKinds(r)) {
      const key = `${kind}\n${r.run}`;
      const g = groups.get(key) ?? { kind, run: r.run, files: [] };
      g.files.push(r);
      groups.set(key, g);
    }
  }
  const pathsOf = (files: readonly ShippedRow[]) => `${files.slice(0, MAX_PATHS).map((f) => f.path).join(', ')}${files.length > MAX_PATHS ? ` and ${files.length - MAX_PATHS} more (pixelriver audit receipts lists them)` : ''}`;
  // the words of each kind: `of` names the run (or, `many`, counts the runs), `run` and `recipe` go in the fix
  const words = (kind: ReceiptBlocker, of: string, many: boolean, n: string, paths: string, run: string, recipe: string, agent: { step: string; result: string; path: string } | null = null, parts: readonly string[] | null = null) => {
    const [is, it] = many ? ['are', 'they'] : ['is', 'it'];
    if (kind === 'receipt damaged') return { what: `the receipt${many ? 's' : ''} of ${of} ${many ? 'do' : 'does'} not verify (a log or header was changed or cut), so ${many ? 'they vouch' : 'it vouches'} for nothing, and the game ships ${n} ${it} shipped: ${paths}`, fix: `pixelriver receipt verify ${run} says what is wrong; restore pixelriver/receipts/${run}/ as git has it (and .pixelriver/recipes/runs/${run}/ from a backup on the machine that made it); pixelriver recipe advance never repairs a receipt` };
    if (kind === 'run open') return { what: `${of} ${is} not sealed, and the game ships ${n} ${it} shipped: ${paths}`, fix: `pixelriver recipe status ${run} says what it still waits on (a result to approve or set aside, a path, a pick); once that is answered, pixelriver recipe advance ${run} seals it; a run that should not ship: pixelriver recipe cancel ${run} --why "<reason>", then pixelriver provenance retire <file>… for what it shipped` };
    if (kind === 'record owed') return { what: `${of} ${is} sealed and still owe${many ? '' : 's'} the provenance record of ${n} ${it} shipped: ${paths}`, fix: `pixelriver recipe advance ${run} writes it and commits the run's receipt` };
    if (kind === 'set aside') return { what: `the person set aside after its approval what ${of} shipped, and the game still ships ${n} of it: ${paths}`, fix: `have it made again and approved: pixelriver recipe fork ${run} --at <step>, or a new pixelriver recipe run ${recipe} --input <name>=<value>…, its result approved over the file with pixelriver recipe approve <new run> --by person --out <result>=<path> --replace; or take the file and its record out of the game: pixelriver provenance retire <file>…` };
    // a result an agent step made (the custom recipe's): no step reads a file to bring the edit to, so the edited file is
    // handed in to a fork at that step, and approved over the file
    if (agent !== null) {
      const p = argWord(agent.path);
      return { what: `${n} that ${of} shipped changed since, with no recorded step between (edited after its approval): ${paths}`, fix: `to keep the edit, hand the edited file in to a fork of the run and approve it over the file: pixelriver recipe fork ${run} --at ${agent.step}, then pixelriver recipe submit <fork> ${agent.step} --file <output>=${p} --how "<what the edit did>" (pixelriver recipe status <fork> names the output), then pixelriver recipe approve <fork> --result ${agent.result} --by person --replace (or --by agent under the game's rule); else make it again from that run: pixelriver recipe fork ${run} --at ${agent.step}` };
    }
    // several of the custom recipe's: they go in again together
    if (parts !== null) return { what: `${n} that ${of} shipped changed since, with no recorded step between (edited after its approval): ${paths}`, fix: `to keep the edits, ${many ? 'run by run, ' : ''}${handInWords(parts)}, then pixelriver recipe approve <new run> --all --replace --by person (or --by agent under the game's rule); else make one again from its run: pixelriver recipe fork ${run} --at <step>` };
    return { what: `${n} that ${of} shipped changed since, with no recorded step between (edited after its approval): ${paths}`, fix: `to keep the edit, bring the edited file into a run and have its result approved: pixelriver recipe run ${recipe} --input <name>=<value>… --from <step> --bring <input>=<path> --out <result>=<path>, then pixelriver recipe approve <new run> --by person --out <result>=<path> --replace (the approval replaces the file there); else make it again from that run: pixelriver recipe fork ${run} --at <step>` };
  };
  const byRun = (a: { run: string }, b: { run: string }) => (a.run < b.run ? -1 : a.run > b.run ? 1 : 0);
  return RECEIPT_BLOCKERS.flatMap((kind) => {
    const of = [...groups.values()].filter((g) => g.kind === kind).sort(byRun);
    if (of.length > MAX_RUNS) {
      const files = of.flatMap((g) => g.files);
      const custom = files.every((f) => f.recipe?.id === CUSTOM_RECIPE);
      return [words(kind, count(of.length, 'run'), true, count(files.length, 'file'), pathsOf(files), '<run>', '<recipe>', null, custom ? of[0].files.map((f) => f.path) : null)];
    }
    return of.map(({ run, files }) => {
      const recipe = files[0].recipe;
      // the step that made the result: an agent step (no step type) of this run, for one file
      const last = files.length === 1 ? files[0].steps.at(-1) : undefined;
      const agent = last && last.type === null && last.run === run && files[0].shipped ? { step: last.step, result: files[0].shipped.result, path: files[0].path } : null;
      return words(kind, `run ${run}${recipe ? ` (recipe ${recipe.id} r${recipe.revision})` : ''}`, false, count(files.length, 'file'), pathsOf(files), run, recipe?.id ?? '<recipe>', agent, recipe?.id === CUSTOM_RECIPE ? files.map((f) => f.path) : null);
    });
  });
}

/**
 * The done-audit blockers PixelRiver already knows for the game at `root` (see the top of this file). `env` names the
 * PixelRiver home whose provider cards give a shipped file's licence, as `pixelriver audit receipts` reads them.
 */
export function auditReadiness(root: string, { env = process.env }: { env?: Readonly<Record<string, string | undefined>> } = {}): AuditReadiness {
  const blockers: AuditBlocker[] = [];
  const notes: string[] = [];
  let project: Record<string, unknown> | null = null;
  try {
    project = readProject(root);
  } catch (err) {
    throw new CliError(`pixelriver/project.json could not be read: ${err instanceof Error ? err.message : String(err)}`, 1);
  }
  const wikiRoot = wikiRootFor(root, project);
  const block = (key: keyof typeof CHECK, what: string, fix: string) => blockers.push({ check: CHECK[key], name: checkName(CHECK[key]), what, fix });

  // check 8: the hitch report
  const change = newestGameChange(root);
  const hitch = latestHitch(root);
  const webgl = isWebglGame(project);
  const log = (() => {
    try {
      return readFileSync(path.join(wikiRoot, 'log.md'), 'utf8');
    } catch {
      return '';
    }
  })();
  const skipped = log.includes(SKIP_HITCH_LOGGED);
  const verdict: unknown = hitch?.report?.verdict;
  // a newer --prod run left the hitch scenarios out: the newest report that played them is the one read (latestHitch)
  const name = hitch ? hitchName(hitch) : '';
  if (hitch && verdict === 'not-green') {
    const failures = Array.isArray(hitch.report.failures) ? hitch.report.failures.filter((f: unknown): f is string => typeof f === 'string') : [];
    const cause = Array.isArray(hitch.report.causes) && typeof hitch.report.causes[0]?.text === 'string' ? hitch.report.causes[0].text : null;
    block('ship', `${name} is NOT green${failures.length ? `: ${failures.slice(0, 2).join('; ')}` : ''}${cause ? `; its first cause: ${cause.slice(0, 300)}` : ''}`, 'fix what its causes name and run pixelriver perf hitch again until it reads green (a red report fails check 8, never a known gap)');
  } else if (hitch?.unplayed) {
    block('ship', `no hitch report played the hitch scenarios ${scenarioList(hitch.unplayed)}: the newest (${hitch.file}) is a --prod run (boot, the title and Play only), so it never stands for them`, 'run pixelriver perf hitch without --prod (it plays them on a playtest-mode preview build) until it reads green');
  } else if (hitch && change && change.at > hitch.at) {
    block('ship', `${name}, of ${shortTime(hitch.at)}, is older than the last game change (${change.file}, ${shortTime(change.at)}): it measured an older build`, `run pixelriver perf hitch${hitch.skippedNewer ? ' without --prod' : ''} on the audited commit`);
  } else if (webgl && !skipped && (!hitch || verdict === 'not-measured')) {
    block('ship', hitch ? `${name} is not measured (a software or unknown renderer), and this WebGL game has no milestone closed with --skip-hitch` : 'this WebGL game has no pixelriver perf hitch report, and no milestone closed with --skip-hitch', 'run pixelriver perf hitch on a machine with a GPU; with none, the hitch check is a known gap only with the reason in the log');
  } else if (hitch && verdict === 'not-measured') {
    notes.push(`${name} is not measured (a software or unknown renderer): frame times are not checked here`);
  }
  if (hitch?.skippedNewer) notes.push(`the newer hitch report ${hitch.skippedNewer.file} is a --prod run that did not play the hitch scenarios ${scenarioList(hitch.skippedNewer.scenarios)}, so check 8 reads ${hitch.file}, the newest that played them`);
  if (change?.partial) notes.push(`the last game change was read from the first files of index.html, src/ and public/ only (${change.file}): a newer one may exist`);

  // check 16: the shipped files against their receipts, as pixelriver audit receipts lists them (one read)
  const shipped = shippedFiles(root, { env });
  const held = new Set(shipped.waiting.map((w) => w.path));
  for (const b of receiptBlockers(shipped.rows.filter((r) => !held.has(r.path)))) block('licenses', b.what, b.fix);
  // a file no plan clears for commercial use, as pixelriver services licenses names it
  const uncleared = notCleared(root, project ?? {}, env);
  if (uncleared.length) block('licenses', `the game has ${count(uncleared.length, 'license problem')}: ${unclearedText(uncleared)}`, `make each again on a plan or a source that is cleared, or ${TAKE_OUT} (pixelriver services licenses lists them)`);
  // and the asset files nothing records: how each was made is said by no run, receipt or record
  // a recorded file moved by hand: its record follows it (the file the record pins, at a path no record names)
  const moved = shipped.moved;
  if (moved.length) {
    const first = moved[0];
    block('licenses', `${count(moved.length, 'asset file')} ${moved.length === 1 ? 'was' : 'were'} moved by hand, so ${moved.length === 1 ? 'its record names' : 'their records name'} where ${moved.length === 1 ? 'it was' : 'they were'}: ${moved.slice(0, MAX_PATHS).map((m) => `${m.from} is now ${m.to}`).join(', ')}${moved.length > MAX_PATHS ? ` and ${moved.length - MAX_PATHS} more (pixelriver audit receipts lists them)` : ''}`, `carry each record to its file: ${moveLine(first.from, first.to)}${moved.length > 1 ? ', and the same for each' : ''}`);
  }
  const bare = shipped.unrecorded.filter((f) => !moved.some((m) => m.to === f));
  if (bare.length) {
    const paths = `${bare.slice(0, MAX_PATHS).join(', ')}${bare.length > MAX_PATHS ? ` and ${bare.length - MAX_PATHS} more (pixelriver audit receipts lists them)` : ''}`;
    block('licenses', `${count(bare.length, 'asset file')} in the game ${bare.length === 1 ? 'has' : 'have'} no record: no run, receipt or provenance record says how ${bare.length === 1 ? 'it was' : 'they were'} made: ${paths}`, recordWays(bare));
  }
  // handed in to a run that is open: its answer records them, so they are never handed in again
  if (shipped.waiting.length) {
    const files = shipped.waiting;
    const runs = [...new Set(files.map((w) => w.run))];
    const one = files.length === 1;
    block('licenses', `${count(files.length, 'asset file')} in the game ${one ? 'waits' : 'wait'} in a run that is open, so no record fits ${one ? 'it' : 'them'} yet: ${files.slice(0, MAX_PATHS).map((w) => `${w.path} (run ${w.run})`).join(', ')}${files.length > MAX_PATHS ? ` and ${files.length - MAX_PATHS} more (pixelriver audit receipts lists them)` : ''}`, `pixelriver recipe status ${runs[0]} says what it waits on${runs.length > 1 ? ', and the same for each run' : ''}`);
  }
  // recorded, and made again since: said with the one command, never a blocker (what a run shipped is one, above)
  notes.push(...staleLines(shipped.stale.filter((g) => g.recipe === null)));
  if (shipped.problems.length) notes.push(`${count(shipped.problems.length, 'problem')} reading the receipts and records of the shipped files (pixelriver audit receipts names them): what could not be read is not checked here`);

  // checks 8 and 6: the lead's production playtest and --prod behaviour run of the current code, at every size
  // --sizes auto names, so the auditor reads them and never spends its box on a 4-6 minute run
  const want = defaultSizes(project).map((v) => v.id);
  const behaviourScript = existsSync(path.join(root, ...BEHAVIOUR_SCRIPT.split('/')));
  const isBehaviour = (r: unknown) => {
    const sc = scriptOf(isRecord(r) ? r : null);
    if (!sc || !isRecord(r) || !isRecord(r.target) || r.target.kind !== 'production-build' || r.target.degradedBuild === true) return false;
    return behaviourScript ? sc.key === BEHAVIOUR_SCRIPT : sc.key !== TOUCH_SCRIPT;
  };
  const playtests = runReports(root, PLAYTEST_RUNS, 'report.json', productionPlaytest);
  const behaviours = runReports(root, PLAYTEST_RUNS, 'report.json', isBehaviour);
  const play = leadRun(playtests, change, want, { what: 'production playtest', none: 'no pixelriver playtest . of the production build has loaded and captured here', command: 'pixelriver playtest .', did: 'loaded and captured', ok: playtestSizeOk });
  const script = behaviourScript ? BEHAVIOUR_SCRIPT : '<steps.json>';
  const behave = leadRun(behaviours, change, want, { what: `--prod behaviour run${behaviourScript ? ` of ${BEHAVIOUR_SCRIPT}` : ''}`, none: `no --prod behaviour run${behaviourScript ? ` of ${BEHAVIOUR_SCRIPT}` : ' (pixelriver playtest script <steps.json> --prod: references/playtest-kit.md §6)'} has run here`, command: `pixelriver playtest script ${script} --prod --audio-coverage`, did: 'passed', ok: behaviourSizeOk });
  // a game with touch controls (the touch path the starters ship): its --prod run at the phone sizes of the recorded
  // orientation, the only sizes that show the touch controls (desktop has none)
  const phones = phoneSizesFor(project).map((v) => v.id);
  const isTouch = (r: unknown) => isRecord(r) && scriptOf(r)?.key === TOUCH_SCRIPT && isRecord(r.target) && r.target.kind === 'production-build' && r.target.degradedBuild !== true;
  // a game that dropped its touch controls (the scaffold's touch.json kept, its selectors gone) owes no touch run: the
  // fix says so, as the blocker would otherwise stand for good
  const touch = existsSync(path.join(root, ...TOUCH_SCRIPT.split('/')))
    ? leadRun(runReports(root, PLAYTEST_RUNS, 'report.json', isTouch), change, phones, { what: `--prod run of ${TOUCH_SCRIPT}`, none: `no --prod run of ${TOUCH_SCRIPT} (the touch controls) has run here`, command: `pixelriver playtest script ${TOUCH_SCRIPT} --prod`, did: 'passed', ok: behaviourSizeOk, sizes: { flag: `--sizes ${phones.join(',')}`, label: 'the phone sizes of the recorded orientation' }, otherwise: `a game without touch controls: delete ${TOUCH_SCRIPT} (lint audit-control-missing names its steps whose controls the game does not show), and no touch run is owed` })
    : null;
  // --skip-playtest is for a game pixelriver playtest cannot run: a run of its production build that loaded and captured
  // a size here (a behaviour size whose steps passed), of any code, shows it can, so a skip logged for one close (a
  // stalled capture since run again, a hurried close) excuses neither check. A run whose sizes all failed to load or
  // stalled shows nothing of the kind: the skip stands
  const playtestSkipped = log.includes(SKIP_PLAYTEST_LOGGED);
  const ranHere = playtestSkipped ? (playtests.find((r) => runSizes(r.report, playtestSizeOk).length) ?? behaviours.find((r) => runSizes(r.report, behaviourSizeOk).length) ?? null) : null;
  for (const [key, r] of [['ship', play], ['run', behave], ['run', touch]] as const) {
    if (!r?.blocker) continue;
    if (playtestSkipped && !ranHere) notes.push(`${r.blocker.what}; a milestone was closed with --skip-playtest (for a game pixelriver playtest cannot run) and no production run has loaded and captured here (a playtest size, or a behaviour size whose steps passed), so the auditor checks ${CHECK[key]} its own way`);
    else block(key, r.blocker.what, r.blocker.fix);
  }
  if (ranHere && (play.blocker || behave.blocker || touch?.blocker)) notes.push(`a milestone was closed with --skip-playtest, but pixelriver playtest has run this game's production build here (${ranHere.file}), so it excuses neither check ${CHECK.ship} nor check ${CHECK.run}`);
  // a behaviour run that stands but plays its last round with waits alone (keys swapped for waits): it passes and proves
  // no input, so it is no full run
  for (const u of behave.runs ?? []) {
    const report = behaviours.find((b) => b.file === u.file)?.report;
    const idle = idleRound(report);
    if (!idle) continue;
    const one = idle.from === idle.to;
    const what = `the --prod behaviour run ${u.file} plays its last round with waits alone: after its last Play tap, ${one ? `step ${idle.from}` : `steps ${idle.from}-${idle.to}`}${idle.size ? ` (${idle.size})` : ''} ${one ? 'gives' : 'give'} no input for ${Math.round(idle.ms / 1000)} s`;
    // a game whose player rightly gives no input that long says why in its script: the auditor judges that reason
    const why = idleReason(root, report);
    if (why) notes.push(`${what}; its script says why ("${IDLE_FIELD}": "${why}"): the auditor judges that reason under check ${CHECK.run} (${checkName(CHECK.run)})`);
    else block('run', `${what}, so the player stands idle and it is no full run`, `play that round in ${script} with held keys and the game's actions between short waits ({"keys": {"down": ["ArrowRight"], "frames": 40}}, then the action), to the game's ending, then run pixelriver playtest script ${script} --prod --sizes auto --audio-coverage again (a game whose player rightly gives no input that long, such as a puzzle that waits: say why in the script's top-level "${IDLE_FIELD}" field, "${IDLE_FIELD}": "<why>", and this is a note the auditor judges instead)`);
    break;
  }
  const runs = [...(play.runs ?? []).map((u) => ({ ...u, kind: 'pixelriver playtest .' })), ...(behave.runs ?? []).map((u) => ({ ...u, kind: 'behaviour run --prod' })), ...(touch?.runs ?? []).map((u) => ({ ...u, kind: 'touch run --prod' }))];
  if (runs.length) notes.push(`runs of the current code for the auditor: ${runs.map((u) => `${u.file} (${u.kind}, ${u.sizes.join(', ')})`).join('; ')}`);

  // check 7: ticked items citing a picture of an older build (lint evidence-picture-stale, at Finishing: a warning there,
  // an error at done). An item marked "(as of <sha>)" is history, not the current build: lint keeps it a warning even at
  // done, and it blocks nothing here
  if (existsSync(wikiRoot)) {
    const issues = lint(wikiRoot, { finishing: true });
    const stale = [...issues.errors, ...issues.warnings].filter((i) => i.rule === 'evidence-picture-stale' && !i.historical);
    for (const i of stale) block('asked', `${i.path}${i.line ? `:${i.line}` : ''}: ${String(i.message).slice(0, 500)}`, 'take the picture again on the current build, look at it, commit it and tick the item again');
  } else {
    notes.push(`no wiki at ${path.relative(root, wikiRoot) || '.'}: cited pictures not checked`);
  }

  // check 2: audio coverage on the current source
  const { reports } = loadReports(scanReports(root), { root, cwd: root });
  if (!reports.length) {
    notes.push('no run recorded audio yet: run the behaviour script with --audio-coverage, then pixelriver audio coverage --write (check 2 reads it)');
  } else {
    const c = coverageByBuild({ root, reports });
    if (coverageFails(c)) block('sounds', `audio coverage (${count(reports.length, 'report')}): ${coverageHeadline(c)}`, 'reach the missing sounds on the current source with a tour (pixelriver playtest script <steps.json> --preview --audio-coverage), then pixelriver audio coverage --write');
  }

  // no check: what the game declares to the PixelRiver Editor (a static read of src/, the kit copy left out), for the lead
  if (projectHasCode(root)) {
    const surface = editorSurface(root);
    if (surface.kit && !surface.files) notes.push(EDITOR_UNREAD_TEXT);
    else if (surface.kit && surface.empty) notes.push(`${EDITOR_EMPTY_TEXT}${project?.mode === 'existing' ? ' (an onboarded game)' : `: ${EDITOR_TODO_TEXT}`}; never a blocker`);
  }
  return { ready: blockers.length === 0, blockers, notes, runs: runs.map((u) => u.file) };
}

/** The readiness as text: the verdict line, a line per blocker, the notes, and what to do next. */
export function formatAuditReadiness(r: AuditReadiness): string {
  const lines = [r.ready ? 'audit ready: yes: no done-audit blocker PixelRiver knows of (the lead\'s production playtest and --prod behaviour run started after the last game change at every size, and the touch run at the phone sizes for a game with pixelriver/audit/touch.json, or a milestone closed with --skip-playtest and no production run that loaded and captured here; hitch report green and current, every shipped file of a recipe run sealed with its record and still what it shipped or made from it by recorded steps, cited pictures current, every sound started on the current source)' : `audit ready: NO: ${count(r.blockers.length, 'blocker')} the auditor would fail the audit on, already known`];
  for (const b of r.blockers) lines.push(`- check ${b.check} (${b.name}): ${b.what}: ${b.fix}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  if (!r.ready) lines.push('next: fix these first, then pixelriver audit ready again; an auditor started now spends its box failing them');
  return lines.join('\n');
}
