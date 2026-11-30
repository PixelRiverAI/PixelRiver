// `pixelriver audio levels [<dir|files>…]` and `pixelriver audio coverage [<report…>] [--dir <game folder>]`: the measured mix (LUFS and true peak per
// file, from the ffmpeg card's program) and the union of the audio several runs started, per build. A game that ships
// no audio file, whose runs fetched none and heard sound made in code, gets from `levels` the mix at the speakers its
// real-time runs on the current source measured (the audio probe's tap, audio-mix.mts), and needs no ffmpeg.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { readProject } from '../project.mts';
import { KINDS, audioLevels, collectAudioFiles, levelsLines, namesBase } from '../audio-levels.mts';
import { ensureLocalDir } from '../build-cache.mts';
import { buildOf, coverageBlock, coverageByBuild, coverageFails, coverageLinesText, currentKeys, fullestMix, gameAudioFiles, gameDirOf, loadReports, mixRuns, parseSince, reportBlocks, runAudioEvidence, scanReports, writeCoverageSection } from '../audio-coverage.mts';
import { cueLines, mixLine } from '../audio-mix.mts';
import type { MixRun } from '../audio-coverage.mts';
import { loadCards } from '../services/cards.mts';
import { pathLookup, untrustedRoots, detectApp } from '../services/detect.mts';
import { projectRootOf } from '../services/extend.mts';
import { pixelriverHome } from '../services/home.mts';
import { appProgram, programFor } from '../services/run.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** Flags that never take a value (registered in commands/index.mts). */
export const AUDIO_BOOLEANS = Object.freeze(['write']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
/** Where the last levels result is kept for the critic packet and the done audit (git-ignored). */
export const LEVELS_FILE = path.join('.pixelriver', 'audio', 'levels.json');

function checkFlags<K extends string>(flags: Record<string, unknown>, { values = [], booleans = [] }: { values?: readonly K[]; booleans?: readonly string[] }, sub: string): asserts flags is Record<string, string | boolean> & Partial<Record<K, string>> {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if ((values as readonly string[]).includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver audio ${sub} does not take --${String(name).slice(0, 40)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ''}`);
  }
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

function requireProject(cwd: string) {
  const root = projectRootOf(cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  return root;
}

/**
 * The ffmpeg program from its provider card (as `pixelriver run --app ffmpeg` finds it: a path recorded with
 * `pixelriver services app-path`, PATH outside the project, then the card's usual install folders). Tests inject `find`
 * (detectApp-shaped), as commands/run.mts takes `deps.detectApp`.
 */
async function ffmpegProgram({ cwd, root, env, find = detectApp }: { cwd: string; root: string | null; env: Record<string, string | undefined>; find?: typeof detectApp }) {
  const home = pixelriverHome(env);
  const exclude = untrustedRoots(cwd);
  const cards = loadCards({ home, projectRoot: root });
  const file = await appProgram('ffmpeg', { cards, env, home, projectRoot: root, platform: process.platform, lookup: pathLookup({ env, exclude }), detectApp: find, exclude, appPathOpts: {} });
  return { file, ...programFor(file, { env }) };
}

type AudioContext = CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> };

async function levels(ctx: AudioContext) {
  checkFlags(ctx.flags, { values: ['kind', 'jobs', 'dir'] }, 'levels');
  const kind = ctx.flags.kind ?? null;
  if (kind !== null && !(KINDS as readonly string[]).includes(kind)) usage(`--kind takes ${KINDS.join(', ')} (it applies to every file of the run)`);
  const jobs = ctx.flags.jobs === undefined ? 4 : Number(ctx.flags.jobs);
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 16) usage('--jobs takes a whole number from 1 to 16');
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const root = projectRootOf(ctx.cwd);
  if (ctx.flags.dir !== undefined && ctx.argv.length) usage('give the files or folders to measure, or --dir <game folder>, not both');
  let files: string[];
  let where: string;
  let runs: ReturnType<typeof loadReports>['reports'] = [];
  let game: string | null = null;
  if (ctx.argv.length) {
    const inputs = ctx.argv.map((p: string) => path.resolve(ctx.cwd, p));
    const found = collectAudioFiles(inputs);
    if (found.rejected.length) usage(`${found.rejected.map((r) => `${toPosix(path.relative(ctx.cwd, r.path)) || r.path}: ${r.reason}`).join('; ')}`);
    files = found.files;
    where = inputs.map((p: string) => toPosix(path.relative(ctx.cwd, p)) || '.').join(', ');
    // named files or folders with no audio in them: the wrong place
    if (!files.length) throw new CliError(`no audio files under ${where}`, 1, { error: { code: 'no-audio', fix: 'name the folder that holds the game\'s sounds, such as public/audio' } });
  } else {
    const inProject: string = root ?? usage('name the audio files or folders to measure: pixelriver audio levels <dir|files>… (inside a game project the default is the game folder\'s public/ and src/)');
    // the game folder as `audio coverage` finds it: --dir, else the one folder the runs' build copies were made in
    runs = loadReports(scanReports(inProject), { root: inProject, cwd: inProject }).reports;
    const dir: string = ctx.flags.dir === undefined ? gameDirOf(runs, inProject) : path.resolve(ctx.cwd, ctx.flags.dir);
    if (!isDir(dir)) usage(`--dir ${String(ctx.flags.dir).slice(0, 80)} is not a folder: it names the game's folder (the one holding its public/ and src/)`);
    game = dir;
    const shipped = gameAudioFiles(dir, inProject);
    files = shipped.files;
    where = shipped.source;
  }
  if (!files.length && root && game) return codeMadeLevels(root, game, where, runs, deps.currentKeys ?? null);
  const ffmpeg = deps.ffmpeg ?? (await ffmpegProgram({ cwd: ctx.cwd, root, env, ...(deps.detectApp ? { find: deps.detectApp } : {}) }));
  const result = await audioLevels({ files, base: namesBase(files, root), ffmpeg, run: deps.runFfmpeg, jobs, kind, env });
  let saved = null;
  if (root) {
    try {
      const out = path.join(root, LEVELS_FILE);
      ensureLocalDir(root); // .pixelriver/ stays git-ignored
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), ...result }, null, 2)}\n`);
      saved = toPosix(LEVELS_FILE);
    } catch {
      // the result is still printed
    }
  }
  const lines = levelsLines(result);
  if (saved) lines.push(`saved: ${saved}`);
  const failing = result.summary.flagged > 0 || result.summary.failed > 0;
  return { data: { ...result, ffmpeg: ffmpeg.file ?? ffmpeg.cmd, saved }, text: lines.join('\n'), exitCode: failing ? 1 : 0 };
}

/** A run as the levels lines name it: "<report>, <time>". */
const runName = (r: MixRun) => `${r.rel}, ${new Date(r.at).toISOString()}`;
/** "1 run" / "3 runs" of a kind ("kit run", "real-time run"). */
const runsOf = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/**
 * `audio levels` on a game folder that holds no audio file. Its sound is taken for code-made only with evidence: no run
 * fetched or started an audio file, and some run heard named sounds, synth starts or a sounding mix. Otherwise it
 * errors, naming the folder it looked in (or the files the runs fetched from elsewhere) and --dir.
 * The mix the speakers got stands in for file levels: the fullest reading (the one that sounded longest) of the
 * real-time runs on the current source (playtest, --prod scripts), and a clipping flag from any of them. Kit runs (the
 * kit steps the game's clock) and runs on builds older than the current source are named and left out. Saved in
 * levels.json (`codeMade: true`) for the critic packet and the done audit. Exit 1 only for a mix that peaks over
 * -1 dBFS in one of the counted runs.
 */
function codeMadeLevels(root: string, game: string, where: string, reports: ReturnType<typeof loadReports>['reports'], current: Set<string> | null) {
  const evidence = runAudioEvidence(reports.flatMap((r) => reportBlocks(r.report)));
  const dirHint = path.relative(root, game) ? '' : ', or point at the game\'s own folder with --dir <game folder>';
  if (evidence.files.length) {
    const shown = evidence.files.slice(0, 5).join(', ');
    throw new CliError(`no audio files in ${where}, yet the runs fetched or started ${evidence.files.length === 1 ? 'an audio file' : `${evidence.files.length} audio files`} (${shown}${evidence.files.length > 5 ? ', …' : ''}): the game keeps its sounds in another folder`, 1, {
      error: { code: 'no-audio', fix: `name the folder that holds them: pixelriver audio levels <folder>${dirHint}` },
    });
  }
  if (!evidence.codeMade) {
    throw new CliError(`no audio files in ${where}`, 1, {
      error: { code: 'no-audio', fix: `name the folder that holds the game's sounds, such as public/audio${dirHint}; if the game makes its sound in code, run pixelriver playtest . first, so a run shows it` },
    });
  }
  const keyed = reports.some((r) => buildOf(r.report).key !== null);
  const all = mixRuns(reports, keyed ? (current ?? currentKeys(game)) : new Set());
  const best = fullestMix(all.current);
  const flagged = all.current.filter((r) => r.mix.flags.length);
  const lines = [`audio levels: no audio files ship (${where}) and no run fetched one: the game's sound is made in code, so there are no files to level (no ffmpeg needed)`];
  if (best) {
    lines.push(`the mix at the speakers, the fullest of ${runsOf(all.current.length, 'real-time run')} on the current source (${runName(best)}): ${mixLine(best.mix)}`);
    const cues = cueLines(best.mix);
    if (cues.length) lines.push(`loudest named sounds while they played: ${cues.join('; ')}`);
    for (const r of flagged) for (const f of r.mix.flags) lines.push(`flag (${r.rel}): ${f.message}`);
    if (!flagged.length) lines.push(`no flags: ${all.current.length === 1 ? 'the mix peaks' : 'the mix of every one of them peaks'} at or below -1 dBFS`);
    lines.push('the tap reads the output after the game\'s own limiter: loudness is approximate (K-weighting by two filters), the peak is a sample peak');
  } else {
    lines.push('no real-time run on the current source has measured the mix yet: run pixelriver playtest . (or a playtest script with --prod), then pixelriver audio levels again');
  }
  if (all.older.length) lines.push(`left out: ${runsOf(all.older.length, 'run')} on builds older than the current source (their code may have changed): ${all.older.slice(-3).map((r) => r.rel).join(', ')}`);
  if (all.stepped.length) lines.push(`left out: ${runsOf(all.stepped.length, 'kit run')} (the kit steps the game's clock, so its mix is not the one a player hears): ${all.stepped.slice(-3).map((r) => r.rel).join(', ')}`);
  const flags = flagged.flatMap((r) => r.mix.flags.map((f) => ({ ...f, from: r.rel })));
  const result = {
    codeMade: true,
    files: [],
    groups: [],
    summary: { files: 0, measured: 0, failed: 0, silent: 0, flagged: flagged.length, byKind: {}, lufs: {}, groupsFlagged: 0 },
    // the fullest reading, carrying every counted run's clipping flag (the packet and the done audit read this one)
    mix: best ? { ...best.mix, flags: flags.map((f) => ({ rule: f.rule, message: f.from === best.rel ? f.message : `${f.message} (${f.from})` })) } : null,
    mixFrom: best?.rel ?? null,
    runs: { current: all.current.length, older: all.older.length, stepped: all.stepped.length },
  };
  let saved = null;
  try {
    const out = path.join(root, LEVELS_FILE);
    ensureLocalDir(root);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), ...result }, null, 2)}\n`);
    saved = toPosix(LEVELS_FILE);
  } catch {
    // the result is still printed
  }
  if (saved) lines.push(`saved: ${saved}`);
  return { data: { ...result, saved }, text: lines.join('\n'), exitCode: flagged.length ? 1 : 0 };
}

async function coverage(ctx: AudioContext) {
  checkFlags(ctx.flags, { values: ['since', 'build', 'dir'], booleans: AUDIO_BOOLEANS }, 'coverage');
  const root = requireProject(ctx.cwd);
  const gameDir = ctx.flags.dir === undefined ? null : path.resolve(ctx.cwd, ctx.flags.dir);
  if (gameDir !== null && !isDir(gameDir)) usage(`--dir ${String(ctx.flags.dir).slice(0, 80)} is not a folder: it names the game's folder (the one holding its public/ and src/)`);
  const since = ctx.flags.since === undefined ? null : parseSince(ctx.flags.since, { cwd: ctx.cwd, now: ctx.deps?.now ?? Date.now() });
  const paths = ctx.argv.length ? ctx.argv : scanReports(root);
  const { reports, skipped } = loadReports(paths, { root, cwd: ctx.cwd, since });
  const shownSkips = ctx.argv.length ? skipped : skipped.filter((s) => s.reason === 'not found' || s.reason.startsWith('not JSON'));
  if (!reports.length) {
    const why = skipped.length ? ` (${skipped.slice(0, 5).map((s) => `${s.rel}: ${s.reason}`).join('; ')}${skipped.length > 5 ? '; …' : ''})` : '';
    throw new CliError(`no report with an audio reading${ctx.argv.length ? '' : ' under .pixelriver/'}${since !== null ? ' since then' : ''}${why}`, 1, {
      error: { code: 'no-reports', fix: 'run a tour first (pixelriver playtest . --audio-coverage, or pixelriver playtest script <steps.json> --preview --audio-coverage), then pass its report.json' },
    });
  }
  // tests pin the last game change (deps.changedAt, ms or null); else it is read from the game's files
  const result = coverageByBuild({ root, reports, build: ctx.flags.build ?? null, current: ctx.deps?.currentKeys ?? null, gameDir, ...(ctx.deps && 'changedAt' in ctx.deps ? { changedAt: ctx.deps.changedAt } : {}) });
  const lines = coverageLinesText(result, { skipped: shownSkips });
  let written = null;
  // the build it read: HEAD's commit and uncommitted game changes, stamped into the record and the block
  const { gameState, wikiRootFor } = await import('../wiki.mts');
  const state = gameState(root);
  if (ctx.flags.write === true) {
    const project = readProject(root);
    written = writeCoverageSection(wikiRootFor(root, project), coverageBlock(result, { now: ctx.deps?.date ?? new Date(), state }));
    lines.push(written.changed ? `wrote the ## Audio coverage section of ${written.page}` : `${written.page}: the ## Audio coverage section is already up to date`);
  } else {
    const same = [ctx.argv.length ? '<the same reports>' : '', ctx.flags.since !== undefined ? '--since <the same time>' : '', ctx.flags.build !== undefined ? `--build ${String(ctx.flags.build).slice(0, 40)}` : '', ctx.flags.dir !== undefined ? `--dir ${String(ctx.flags.dir).slice(0, 80)}` : ''].filter(Boolean).join(' ');
    lines.push(`write it into tech/verification.md: pixelriver audio coverage ${same ? `${same} ` : ''}--write`);
  }
  return { data: { ...result, ...state, skipped, ...(written ? { written } : {}) }, text: lines.join('\n'), exitCode: coverageFails(result) ? 1 : 0 };
}

const SUBCOMMANDS: Readonly<Record<string, (ctx: AudioContext) => Promise<CommandResult>>> = Object.freeze({ levels, coverage });

/** @param ctx */
export async function run(ctx: AudioContext) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing audio subcommand "${String(sub ?? '').slice(0, 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
