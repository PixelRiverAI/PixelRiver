// `pixelriver sweep <script.json> [game dir] [--seeds 10 | 1-10 | 3,7,9] [--parallel N] [--win "<path> <op> <value>"]
//    [--band 30-60] [--summary game.endKind,game.score] [--name <band>] [--check] [--reuse-build] [--url U]`
//
// A seeded difficulty sweep: one playtest script (a bot run to its end) once per seed, several at once, on a frozen
// playtest-mode preview build (.pixelriver/preview-build/<inputs hash>/, so source edits made meanwhile never reload a run),
// with the win rate's 95% binomial (Wilson) interval. `.pixelriver/sweeps/<name>.json` is rewritten as seeds finish (one
// line per seed). Each sweep of a band is a tuning pass counted against the budget's `tuningPasses`, except a check:
// `--check` (a re-measure after a change that was not tuning) or a re-run of the same build. Once its options are
// checked it takes its turn at the game's browser (browser-run.mts): it waits while the scenario gate or another browser
// run of the game runs (up to 15 min, then refused: browser-busy), so neither run starves the other, and records itself
// until its browser closes.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { capsOf } from '../budget.mts';
import { inBrowserTurn } from '../browser-run.mts';
import type { BrowserWaitSeams } from '../browser-run.mts';
import { GATE_RUN_ENV } from '../gate-run.mts';
import { ensureLocalDir } from '../build-cache.mts';
import { field, isFiniteNumber, isInt } from '../guards.mts';
import { BABYLON_LITE_NA, isBabylonLiteGame, KIT_NA_BABYLON } from '../kit.mts';
import { checkKitTarget, launchBrowser, resolveKitTarget, runScript, startLimit } from '../kit-driver.mts';
import { CliError, count as countOf, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { makeRunDir } from '../playtest.mts';
import { findProjectRoot } from '../project.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from '../resolve-playwright.mts';
import { gradePredicate, parseJsonText, parsePredicateText, parseScript, resolvePath, SpecError } from '../scenario-spec.mts';
import { projectOrNull } from '../scenarios.mts';
import { writeFileAtomic } from '../services/fsutil.mts';
import { pagesAtOnce } from '../pool.mts';
import type { CommandContext } from './index.mts';

export const SWEEPS_DIR = path.join('.pixelriver', 'sweeps');
/** Seeds per sweep when neither --seeds nor the budget's sweepSeeds says (5 seeds are noise: the same build gives 1/5 and 5/5). */
export const DEFAULT_SEEDS = 10;
export const MAX_SEEDS = 1000;
export const MAX_PARALLEL = 16;
const NAME_RE = /^[A-Za-z0-9][\w.-]{0,63}$/;

type Env = Record<string, string | undefined>;
/** One seed's line of the sweep file. */
type SeedLine = { seed: number; ok: boolean; ms: number; error?: string; frame?: unknown; win?: boolean; winUnread?: string; summary?: Record<string, unknown>; uncaught?: unknown };
/** The part of a script run that a seed's line is made from. */
type SweepRun = {
  ok: boolean; durationMs: number; error?: string | null;
  steps: Array<{ ok?: boolean; i?: number; step?: string; error?: unknown }>;
  final?: { clock?: { frame?: unknown } | null; errors?: { total?: unknown } | null } | null;
};
/** Numbers: their spread; anything else: how often each value came up. */
type Summary = { kind: 'number'; n: number; min: number; median: number; max: number; mean: number } | { kind: 'values'; n: number; counts: Record<string, number> };
type Interval = [number, number];
type Band = [number, number];
/** The sweep file's record, and what formatSweep reads of it. */
type SweepRecord = {
  name: string; script: string; kind: string; pass?: number; checkOf?: number; why?: string | null; cap: number | null; status: string;
  target: { url: string; kind: string; servedDir?: string; build?: unknown }; win?: string; band?: number[]; seedsPlanned: number; parallel: number; at: string; runs: string;
  seeds: SeedLine[]; error?: string; ms?: number; n?: number; errors?: number; wins?: number | null; rate?: number | null; interval?: number[] | null;
  bandVerdict?: ReturnType<typeof bandVerdict>; summary?: Record<string, Summary>; notes?: string[];
};
type SweepView = Omit<SweepRecord, 'seeds' | 'at' | 'runs' | 'status' | 'cap'> & { seeds: Array<Partial<SeedLine> & { seed: number }>; cap?: number | null; file: string; report: string };

// --- pure helpers ------------------------------------------------------------------------------------------

/**
 * `--seeds`: "10" (seeds 1-10), "1-10", "3,7,9" or a mix ("1-5,9"); each seed 0-4294967295, at most MAX_SEEDS.
 */
export function parseSeeds(spec: unknown): number[] {
  const text = String(spec ?? '').trim();
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (n < 1 || n > MAX_SEEDS) throw new SpecError(`--seeds ${text}: a count from 1 to ${MAX_SEEDS} (seeds 1..N), a range such as 1-10, or a list such as 3,7,9`);
    return Array.from({ length: n }, (_, i) => i + 1);
  }
  const out: number[] = [];
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new SpecError(`--seeds: "${part}" is not a seed or a range (write 10, 1-10 or 3,7,9)`);
    const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
    if (b < a || b > 0xffffffff) throw new SpecError(`--seeds: "${part}" must go up, with seeds from 0 to 4294967295`);
    for (let s = a; s <= b; s++) {
      if (!out.includes(s)) out.push(s);
      if (out.length > MAX_SEEDS) throw new SpecError(`--seeds: at most ${MAX_SEEDS} seeds`);
    }
  }
  if (!out.length) throw new SpecError('--seeds is empty: write 10, 1-10 or 3,7,9');
  return out;
}

/**
 * The Wilson score interval of a binomial rate (95% by default): [low, high] in 0..1, or null with no trials. Unlike
 * p ± 1.96·√(p(1-p)/n) it stays inside 0..1 and is honest at 0/10 and 10/10.
 */
export function wilson(k: number, n: number, z = 1.96): Interval | null {
  if (!Number.isInteger(n) || n <= 0) return null;
  const p = k / n;
  const z2 = z * z;
  const d = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** `--band 30-60`: a target win-rate band in percent → [0.3, 0.6]. */
export function parseBand(spec: unknown): Band {
  const m = /^\s*(\d{1,3})\s*-\s*(\d{1,3})\s*%?\s*$/.exec(String(spec ?? ''));
  if (!m || Number(m[1]) > Number(m[2]) || Number(m[2]) > 100) throw new SpecError(`--band "${spec}": a win-rate band in percent such as 30-60`);
  return [Number(m[1]) / 100, Number(m[2]) / 100];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Where a measured rate sits against a target band: `inside`, `above` or `below` (the point estimate), and whether the
 * interval settles it (lies wholly inside or wholly outside the band).
 */
export function bandVerdict(rate: number, interval: number[] | null, band: number[]) {
  const [lo, hi] = band;
  const where = rate < lo ? 'below' : rate > hi ? 'above' : 'inside';
  const settled = interval ? (where === 'inside' ? interval[0] >= lo && interval[1] <= hi : interval[1] < lo || interval[0] > hi) : false;
  return { band: [lo, hi], where, settled };
}

/** Numbers: min, median, max and mean; anything else: how often each value came up. */
export function summarize(values: unknown[]): Summary {
  const present = values.filter((v) => v !== undefined);
  if (present.length && present.every(isFiniteNumber)) {
    const s = [...present].sort((a, b) => a - b);
    const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    const r = (n: number) => Math.round(n * 1000) / 1000;
    return { kind: 'number', n: s.length, min: s[0], median: r(mid), max: s[s.length - 1], mean: r(s.reduce((a, b) => a + b, 0) / s.length) };
  }
  const counts: Record<string, number> = {};
  for (const v of present) {
    const k = typeof v === 'string' ? v : JSON.stringify(v);
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return { kind: 'values', n: present.length, counts };
}

/**
 * Whether this sweep is a tuning pass or a check, and which pass: `--check` and a re-run of the build the band's last
 * sweep used are checks (they measure nothing new); every other sweep of the band is the next tuning pass.
 * @param log earlier sweeps (log.jsonl)
 */
export function passKind(log: Array<{ name?: unknown; kind?: unknown; build?: unknown }>, name: string, { check = false, build = null }: { check?: boolean; build?: unknown } = {}) {
  const mine = log.filter((e) => e?.name === name);
  const tuning = mine.filter((e) => e.kind === 'tuning').length;
  if (check) return { kind: 'check', pass: tuning, why: '--check' };
  const last = mine.at(-1);
  if (build && last?.build === build) return { kind: 'check', pass: tuning, why: 'the same build as the last sweep of this band' };
  return { kind: 'tuning', pass: tuning + 1, why: null };
}

/** The sweep file's text: the record with its `seeds` one line each. */
export function sweepFileText(record: { seeds: unknown[] }) {
  const head = JSON.stringify({ ...record, seeds: '__SEEDS__' }, null, 2);
  const seeds = record.seeds.length ? `[\n${record.seeds.map((s) => `    ${JSON.stringify(s)}`).join(',\n')}\n  ]` : '[]';
  return `${head.replace('"__SEEDS__"', seeds)}\n`;
}

/** The sweep log's entries, and how many of its lines could not be read (`bad`: they count toward no pass). */
function readLog(file: string) {
  let lines: string[];
  try {
    lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  } catch {
    return { entries: [], bad: 0 };
  }
  const entries: Array<{ name?: unknown; kind?: unknown; build?: unknown }> = [];
  let bad = 0;
  for (const l of lines) {
    try {
      const e = JSON.parse(l);
      if (e && typeof e === 'object') entries.push(e);
      else bad += 1;
    } catch {
      bad += 1;
    }
  }
  return { entries, bad };
}

/** Run `tasks` with at most `jobs` at once; results in task order. */
async function pool<T>(tasks: Array<() => Promise<T>>, jobs: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, tasks.length)) }, worker));
  return results;
}

/**
 * One seed's line: its outcome by the --win predicate, its --summary values, its last frame. A run with no final state
 * is an error, never a loss.
 */
export function seedLine(seed: number, run: SweepRun, { win, paths }: { win: ReturnType<typeof parsePredicateText> | null; paths: string[] }) {
  const failed = run.steps.filter((s) => !s.ok);
  const line: SeedLine = { seed, ok: run.ok, ms: run.durationMs };
  if (run.error || failed.length) line.error = run.error ?? `step ${failed[0].i} (${failed[0].step}) failed: ${String(failed[0].error ?? '').slice(0, 200)}`;
  const final = run.final;
  if (final) {
    line.frame = final.clock?.frame ?? null;
    if (win) {
      const g = gradePredicate(final, win);
      line.win = g.ok;
      // `missing`: the path names nothing in the final state (the predicate was not read), not a wrong value
      if (!g.ok && g.missing) line.winUnread = g.observed;
    }
    if (paths.length) {
      line.summary = {};
      for (const p of paths) {
        const r = resolvePath(final, p);
        line.summary[p] = r.ok ? r.value : null;
      }
    }
    if (final.errors?.total) line.uncaught = final.errors.total;
  } else if (!line.error) line.error = 'no final state was read';
  return line;
}

// --- the run -----------------------------------------------------------------------------------------------

export async function runSweep(opts: {
    cwd: string; file: string; dir?: string; seeds?: number[]; parallel?: number; win?: string; band?: string;
    summary?: string[]; name?: string; check?: boolean; reuseBuild?: boolean; url?: string; env?: Env; now?: Date;
    resolvePlaywright?: (dir: string, o?: object) => any; say?: (line: string) => void; browserWait?: BrowserWaitSeams;
  }) {
  const { cwd, file, env = process.env, now = new Date() } = opts;
  const root = findProjectRoot(cwd);
  const gameDir = opts.dir ? path.resolve(cwd, opts.dir) : root;
  if (isBabylonLiteGame(root, gameDir)) throw new CliError(BABYLON_LITE_NA, 1, { kit: KIT_NA_BABYLON });
  const abs = path.resolve(cwd, file);
  if (!existsSync(abs)) throw new CliError(`Script not found: ${abs}`, 1);
  const shown = toPosix(path.relative(cwd, abs)) || abs;
  const spec = <T,>(what: string, parse: () => T): T => {
    try {
      return parse();
    } catch (err) {
      if (err instanceof SpecError) throw new CliError(`Invalid ${what}: ${err.message}`, 2);
      throw err;
    }
  };
  const script = spec('script', () => parseScript(parseJsonText(readFileSync(abs, 'utf8'), shown), shown));
  const win = opts.win ? spec('--win', () => parsePredicateText(opts.win, '--win')) : null;
  const project = projectOrNull(root);
  const caps = capsOf(project);
  const seeds = opts.seeds ?? Array.from({ length: caps.sweepSeeds ?? DEFAULT_SEEDS }, (_, i) => i + 1);
  // four seeds at once by default, one at a time on a machine with fewer than 4 logical CPUs (pagesAtOnce)
  const parallel = Math.max(1, Math.min(MAX_PARALLEL, opts.parallel ?? Math.min(4, pagesAtOnce(), seeds.length)));
  const name = opts.name ?? path.basename(abs).replace(/\.json$/i, '');
  if (!NAME_RE.test(name)) {
    throw new CliError(opts.name === undefined
      ? `the script's file name "${name}" is not a file-safe band name (letters, digits, . _ -; up to 64): pass --name <band>, e.g. --name early-levels`
      : `--name "${name}": a file-safe band name (letters, digits, . _ -; up to 64), e.g. early-levels`, 2);
  }
  const band = opts.band ? parseBand(opts.band) : null;
  const paths = opts.summary ?? [];

  const pw = (opts.resolvePlaywright ?? resolvePlaywright)(gameDir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  // the frozen build: a playtest-mode preview build in its own folder (or the --url given); what that target refuses
  // with nothing served (a --url that is not http(s), a --dir that is not there, ...) is refused at once, never after
  // the wait
  const where = { dir: opts.dir, url: opts.url, preview: !opts.url };
  checkKitTarget(cwd, where);
  return inBrowserTurn(root, { command: 'pixelriver sweep' }, () => sweep(), { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, ...opts.browserWait });

  /** The sweep in its turn at the game's browser, its options checked: the frozen build, the seeds and the files. */
  async function sweep() {
    ensureLocalDir(root);
    const sweepsDir = path.join(root, SWEEPS_DIR);
    mkdirSync(sweepsDir, { recursive: true });
    const outFile = path.join(sweepsDir, `${name}.json`);
    const logFile = path.join(sweepsDir, 'log.jsonl');
    const runDir = makeRunDir({ cwd, now, kind: path.join('sweeps', 'runs') });
    const started = Date.now();

    const target = await resolveKitTarget({ cwd, ...where, reuseBuild: opts.reuseBuild, env });
    const build = field(target.build, 'key') ?? null;
    const log = readLog(logFile);
    const pass = passKind(log.entries, name, { check: opts.check === true, build });
    const record: SweepRecord = {
      name,
      script: shown,
      kind: pass.kind,
      ...(pass.kind === 'tuning' ? { pass: pass.pass } : { checkOf: pass.pass, why: pass.why }),
      cap: caps.tuningPasses ?? null,
      status: 'running',
      target: { url: target.url, kind: target.kind, ...(target.servedDir ? { servedDir: toPosix(path.relative(root, target.servedDir)) } : {}), ...(build ? { build } : {}) },
      ...(win ? { win: `${win.path} ${win.op} ${JSON.stringify(win.value)}` } : {}),
      ...(band ? { band: band.map((x) => Math.round(x * 100)) } : {}),
      seedsPlanned: seeds.length,
      parallel,
      at: now.toISOString(),
      runs: toPosix(path.relative(root, runDir)),
      seeds: [],
    };
    const write = () => writeFileAtomic(outFile, sweepFileText(record));
    write();
    let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
    const runs: Array<Awaited<ReturnType<typeof runScript>> | undefined> = new Array(seeds.length);
    try {
      browser = await launchBrowser(pw, gameDir);
      const readyMs = startLimit(root);
      await pool(
        seeds.map((seed, i) => async () => {
          // set on the line before the pool starts (launchBrowser returns a browser or throws) and never reassigned
          const run = await runScript(browser!, target.url, script, { outDir: runDir, seed, shotSuffix: `-s${seed}`, audio: false, readyMs });
          runs[i] = run;
          record.seeds.push(seedLine(seed, run, { win, paths }));
          record.seeds.sort((a, b) => a.seed - b.seed);
          write();
        }),
        parallel,
      );
    } catch (err) {
      // the file says the sweep stopped, never "running"
      Object.assign(record, { status: 'aborted', error: String(field(err, 'message') ?? err).split('\n')[0].slice(0, 300), ms: Date.now() - started });
      try {
        write();
      } catch {
        // the write itself may be what failed: the original error is the one to report
      }
      throw err;
    } finally {
      if (browser) await browser.close().catch(() => {});
      await target.stop().catch(() => {});
    }
    const ran = record.seeds.filter((s) => !s.error);
    const wins = win ? ran.filter((s) => s.win).length : null;
    const interval = wins !== null ? wilson(wins, ran.length) : null;
    const finished = Object.assign(record, {
      status: 'done',
      ms: Date.now() - started,
      n: ran.length,
      errors: record.seeds.length - ran.length,
      ...(win && wins !== null ? { wins, rate: ran.length ? Math.round((wins / ran.length) * 1000) / 1000 : null, interval: interval ? interval.map((x) => Math.round(x * 1000) / 1000) : null } : {}),
      ...(win && wins !== null && band && ran.length ? { bandVerdict: bandVerdict(wins / ran.length, interval, band) } : {}),
      ...(paths.length ? { summary: Object.fromEntries(paths.map((p) => [p, summarize(ran.map((s) => s.summary?.[p] ?? undefined))])) } : {}),
      notes: [...target.notes, ...sweepNotes(record, caps), ...(log.bad ? [`${toPosix(path.relative(root, logFile))}: ${countOf(log.bad, 'line')} could not be read, so ${log.bad === 1 ? 'it counts' : 'they count'} toward no tuning pass`] : [])],
    });
    write();
    writeFileSync(path.join(runDir, 'report.json'), `${JSON.stringify({ ...record, seedRuns: runs.map((r, i) => ({ seed: seeds[i], ...(r ?? {}) })) }, null, 2)}\n`);
    appendFileSync(logFile, `${JSON.stringify({ name, kind: record.kind, at: record.at, build, n: finished.n, wins: finished.wins ?? null, file: toPosix(path.relative(root, outFile)) })}\n`);
    return { ...finished, file: outFile, report: path.join(runDir, 'report.json') };
  }
}

/**
 * The pass and cap notes: past the budget's tuningPasses, a band is a known gap with its numbers; seeds left out; a
 * --win path that no seed that ran to the end had in its final state.
 */
export function sweepNotes(r: { kind: string; pass?: number; name: string; errors?: number; seeds: Array<{ error?: unknown; winUnread?: unknown }>; win?: string }, caps: Record<string, unknown>) {
  const notes: string[] = [];
  const passes = caps.tuningPasses;
  if (r.kind === 'tuning' && isInt(passes) && r.pass !== undefined && r.pass > passes) {
    notes.push(`tuning pass ${r.pass} is past the budget's tuningPasses (${passes}): stop tuning "${r.name}" and record it as a known gap with its numbers ("left open: <measured> after ${passes} passes"); a re-measure after a change that was not tuning is pixelriver sweep … --check`);
  }
  if (r.errors) notes.push(`${countOf(r.errors, 'seed')} did not run to the end (a failed step or an error): ${r.errors === 1 ? 'it is' : 'they are'} left out of the rate; fix the script or the game and sweep again`);
  const ran = r.seeds.filter((s) => !s.error);
  if (r.win && ran.length && ran.every((s) => s.winUnread)) notes.push(`the --win path was never in the final state (${ran[0].winUnread}): check the path against pixelriver playtest script output (final.game)`);
  return notes;
}

// --- text and command ----------------------------------------------------------------------------------------

export function formatSweep(r: SweepView, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const where = r.target.kind === 'preview-build' ? `the frozen preview build (${r.target.servedDir ?? 'its own folder'})` : r.target.url;
  const lines = [`sweep ${r.name}: ${countOf(r.seedsPlanned, 'seed')} of ${r.script} on ${where}, ${r.parallel} at once, ${((r.ms ?? 0) / 1000).toFixed(1)} s`];
  for (const s of r.seeds) {
    const outcome = s.error ? 'ERROR' : s.win === undefined ? 'ran' : s.win ? 'win' : 'loss';
    const values = s.summary ? Object.entries(s.summary).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ') : '';
    lines.push(`  seed ${String(s.seed).padStart(3)}  ${outcome.padEnd(5)}${s.frame !== undefined && s.frame !== null ? `  frame ${s.frame}` : ''}${values ? `  ${values}` : ''}${s.error ? `  ${s.error}` : ''}`);
  }
  if (r.win) {
    // !: with a --win predicate and r.n seeds that ran, runSweep sets rate (a number when any ran) and interval (wilson of r.n > 0 trials)
    lines.push(r.n ? `wins: ${r.wins}/${r.n} = ${pct(r.rate!)} (95% interval ${Math.round(r.interval![0] * 100)}-${pct(r.interval![1])}) for ${r.win}` : `wins: no seed ran to the end, so there is no rate for ${r.win}`);
    if (r.bandVerdict) {
      const b = r.bandVerdict;
      // !: runSweep sets bandVerdict only with a band and seeds that ran, where rate is a number
      lines.push(`band ${r.band![0]}-${r.band![1]}%: ${b.where} (${pct(r.rate!)})${b.settled ? '' : `; the interval overlaps ${b.where === 'inside' ? 'the band edges' : 'the band'}: more seeds would settle it`}`);
    }
  } else lines.push('wins: no --win predicate (e.g. --win "game.endKind == win"), so no win rate');
  for (const [p, s] of Object.entries(r.summary ?? {})) {
    if (s.kind === 'number') lines.push(`${p}: min ${s.min}, median ${s.median}, max ${s.max}, mean ${s.mean} (${s.n} seeds)`);
    else lines.push(`${p}: ${Object.entries(s.counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'never set'}`);
  }
  lines.push(r.kind === 'tuning'
    ? `tuning pass ${r.pass}${r.cap !== null ? ` of ${r.cap} (budget tuningPasses)` : ''} for "${r.name}"; re-measuring after a change that was not tuning: add --check`
    : `check, not a tuning pass (${r.why}): ${r.checkOf} tuning pass(es) of "${r.name}" so far`);
  for (const n of r.notes ?? []) lines.push(`note: ${n}`);
  lines.push(`written: ${rel(r.file)} (one line per seed); runs: ${rel(r.report)}`);
  return lines.join('\n');
}

const str = (flags: Record<string, string | boolean>, k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));

/** @param ctx */
export async function run({ argv, flags, cwd, env, stderr }: CommandContext & { env?: Env }) {
  const [file, dir, ...extra] = argv;
  if (!file) usage('pixelriver sweep needs a playtest script: pixelriver sweep <script.json> [game dir] --seeds 10 --win "game.endKind == win"');
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  if (flags.prod === true || flags.preview === true || flags.cmd !== undefined) usage('pixelriver sweep always runs on a frozen playtest-mode preview build (or --url): drop --prod, --preview and --cmd');
  let seeds: number[] | undefined;
  let parallel: number | undefined;
  try {
    if (str(flags, 'seeds') !== undefined) seeds = parseSeeds(str(flags, 'seeds'));
    if (str(flags, 'band') !== undefined) parseBand(str(flags, 'band'));
  } catch (err) {
    if (err instanceof SpecError) usage(err.message);
    throw err;
  }
  if (str(flags, 'parallel') !== undefined) {
    parallel = Number(str(flags, 'parallel'));
    if (!Number.isInteger(parallel) || parallel < 1 || parallel > MAX_PARALLEL) usage(`--parallel must be an integer from 1 to ${MAX_PARALLEL}`);
  }
  const summary = str(flags, 'summary')?.split(',').map((s) => s.trim()).filter(Boolean);
  const r = await runSweep({
    cwd,
    file,
    dir: dir ?? str(flags, 'dir'),
    seeds,
    parallel,
    win: str(flags, 'win'),
    band: str(flags, 'band'),
    summary,
    name: str(flags, 'name'),
    check: flags.check === true,
    reuseBuild: flags['reuse-build'] === true,
    url: str(flags, 'url'),
    ...(env ? { env } : {}),
    // its wait for the game's browser says so on stderr
    say: (line) => stderr?.write(`${line}\n`),
  });
  return { data: r, text: formatSweep(r, cwd), exitCode: r.n > 0 && !r.errors ? 0 : 1 };
}
