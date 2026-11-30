// `pixelriver wave [status] | start "<items>" [--scene <s>] [--base <png|run folder>] | check [--capture <png|run folder>]
//   [--noise <png|folder>] [--accept <cell>="<why>"]… [--grid 6x4] [--shot <name>] [--all] | keep [--files <a,b> | --staged]
//   [-m "<message>"] [--all-tracked] [--wiki-unchanged "<page|all>: <why>"] [--no-learnings "<why>"] [--jobs N]
//   [--preview | --url U | --cmd "<dev cmd>" --port N] [--dir <game dir>] | revert [--files <a,b>] [--dry-run]
//   [--why "<words>"] | cadence [<n>] [--scene <s>] [--why "<words>"]`: short look waves (../waves.mts).
import path from 'node:path';
import { field } from '../guards.mts';
import { collectRepeated, parseArgs } from '../args.mts';
import { CliError, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { findProjectRoot } from '../project.mts';
import { parseAccepts, parseGrid, regressScene, regressText } from '../scene-regress.mts';
import { ensureScratch } from '../services/ledger.mts';
import { visibleText } from '../services/pages.mts';
import { helperHeldPaths } from '../editing-helpers.mts';
import {
  WAVE_AIM, cadenceOf, cadenceText, captureTime, checkLines, findWave, git, indexTree, openWave, ownerLine, readWaves, recordCheck, restoreIndex, revertWave, setCadence, staleAgainst, staleCheck, startWave, statusLines, waveFiles, waveForGate, waveScene,
} from '../waves.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** Flags that never take a value (kept in step with WAVE_BOOLEANS in ./index.mts). */
export const WAVE_BOOLEANS = Object.freeze(['staged', 'all-tracked', 'dry-run', 'preview', 'reuse-build', 'all']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
type WaveContext = CommandContext & { env?: Record<string, string | undefined> };

const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);

/** A flag that some wave subcommand takes a value for (no flag is a value flag in one subcommand and a boolean in another). */
type ValueFlag = 'accept' | 'base' | 'capture' | 'cmd' | 'dir' | 'files' | 'grid' | 'jobs' | 'message' | 'no-learnings' | 'noise' | 'out' | 'port' | 'scene' | 'shot' | 'url' | 'why' | 'wiki-unchanged';
/** The flags once checkFlags has passed them: a value flag that is given is a non-empty string. */
type CheckedFlags = Record<string, string | boolean> & Partial<Record<ValueFlag, string>>;

/** Refuses a flag the subcommand does not take, and a value flag given without a value. */
function checkFlags(flags: Record<string, string | boolean>, { values = [], booleans = [] }: { values?: string[]; booleans?: string[] }, sub: string): asserts flags is CheckedFlags {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver wave ${sub} does not take --${plain(name, 40)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ' (only --json)'}`);
  }
}

function rootOf(ctx: { cwd: string }) {
  const root = findProjectRoot(ctx.cwd);
  try {
    ensureScratch(root);
  } catch {
    // read-only: the writes say so
  }
  return root;
}

/** `-m <msg>`, `--no-learnings <why>`: the shared parser reads them as a boolean and a positional; read them again. */
const VALUE_SPELLINGS: Readonly<Record<string, string>> = Object.freeze({ '-m': 'message', '--no-learnings': 'no-learnings' });
function withValueFlags(ctx: WaveContext): WaveContext {
  const raw = ctx.rawArgv;
  if (!Array.isArray(raw) || !raw.some((a) => Object.hasOwn(VALUE_SPELLINGS, a))) return ctx;
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (Object.hasOwn(VALUE_SPELLINGS, raw[i]) && i + 1 < raw.length) {
      out.push(`--${VALUE_SPELLINGS[raw[i]]}=${raw[i + 1]}`);
      i += 1;
    } else out.push(raw[i]);
  }
  const again = parseArgs(out, { boolean: WAVE_BOOLEANS });
  return again._[0] === 'wave' ? { ...ctx, argv: again._.slice(2), flags: again.flags } : ctx;
}

// ----------------------------------------------------------------------------------------------------- start

async function cmdStart(ctx: WaveContext) {
  checkFlags(ctx.flags, { values: ['scene', 'base'] }, 'start');
  if (!ctx.argv.length) usage('usage: pixelriver wave start "<item>; <item>[; <item>[; <item>]]" [--scene <s>] [--base <png|run folder>] (2-4 items)');
  const root = rootOf(ctx);
  const r = await startWave(root, { items: ctx.argv, scene: ctx.flags.scene ?? null, base: ctx.flags.base ?? null, cwd: ctx.cwd, env: ctx.env ?? process.env });
  const w = r.wave;
  const already = w.start.length;
  const lines = [
    `wave ${w.n} started: ${w.items.length} items, scene ${w.scene}, base ${w.base.commit.slice(0, 7)}${already ? ` (${already} file${already === 1 ? '' : 's'} already changed: copied as they are now, so a revert puts them back the same)` : ''}`,
    ...w.items.map((it: string, i: number) => `  w${w.n}.${i + 1} ${it}`),
    `base capture: ${w.base.capture}/ (${w.base.picked ? `${w.base.picked}, ` : ''}copied from ${w.base.from}${w.base.renderer ? `, ${w.base.renderer}` : ''})`,
    ...r.notes.map((n) => `note: ${n}`),
    `aim ${WAVE_AIM[0]}-${WAVE_AIM[1]} min; then capture the scene (pixelriver playtest script ${waveScene(root, w.scene).scene.capture?.script ?? '<recipe>'}), pixelriver wave check (the regression check against this base), and pixelriver wave keep or pixelriver wave revert`,
    cadenceText(r.cadence),
  ];
  return { data: { wave: w, notes: r.notes, cadence: r.cadence }, text: lines.join('\n') };
}

// ----------------------------------------------------------------------------------------------------- check

async function cmdCheck(ctx: WaveContext) {
  checkFlags(ctx.flags, { values: ['capture', 'noise', 'accept', 'grid', 'shot', 'out'], booleans: ['all'] }, 'check');
  if (ctx.argv.length) usage('usage: pixelriver wave check [--capture <png|run folder>] [--noise <png|folder>] [--accept <cell>="<why>"]… [--grid 6x4] [--shot <name>] [--all] [--out <dir>]');
  const root = rootOf(ctx);
  const env = ctx.env ?? process.env;
  const data = readWaves(root);
  const w = openWave(data);
  if (!w) usage('no open wave to check: pixelriver wave start "<items>" first');
  const raw = collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], 'accept');
  const accept = raw.length ? raw : typeof ctx.flags.accept === 'string' ? [ctx.flags.accept] : [];
  const f = ctx.flags;
  const result = regressScene(root, w.scene, {
    cwd: ctx.cwd,
    since: path.join(root, w.base.capture),
    capture: typeof f.capture === 'string' ? f.capture : null,
    noise: typeof f.noise === 'string' ? f.noise : null,
    shot: typeof f.shot === 'string' ? f.shot : null,
    grid: parseGrid(f.grid),
    accept: parseAccepts(accept),
    out: typeof f.out === 'string' ? path.resolve(ctx.cwd, f.out) : 'default',
  });
  // a wave file saved after the capture: the check compares a tree without it (keep refuses it)
  const atNow = new Date();
  const stale = await staleAgainst(root, w, { at: atNow.toISOString(), captureMs: captureTime(root, result), env });
  const check = recordCheck(root, w, result, { now: atNow, stale: stale?.path ?? null });
  const { files, ...rest } = result;
  return { data: { wave: w.n, check, regress: rest }, text: [regressText(result, { all: f.all === true }), '', ...checkLines(w, check)].join('\n'), exitCode: check.stale || check.failedRun ? 1 : result.exitCode };
}

// ------------------------------------------------------------------------------------------------------ keep

/** Stage `paths` (literal, never globs) through waves.mts git: found outside the project, no fsmonitor hook. */
async function gitAdd(root: string, paths: string[], env: Record<string, string | undefined>) {
  const r = await git(root, ['add', '-A', '--', ...paths], { env });
  if (r.code !== 0) throw new CliError(`NOT committed: git add failed: ${plain(r.stderr || r.error, 200)}`, 1);
}

const listed = (paths: string[], max = 8) => `${paths.slice(0, max).join(', ')}${paths.length > max ? `, and ${paths.length - max} more` : ''}`;

async function cmdKeep(ctx0: WaveContext) {
  const ctx = withValueFlags(ctx0);
  checkFlags(ctx.flags, { values: ['message', 'wiki-unchanged', 'no-learnings', 'jobs', 'url', 'cmd', 'port', 'dir', 'files'], booleans: ['staged', 'all-tracked', 'preview', 'reuse-build'] }, 'keep');
  if (ctx.argv.length) usage('usage: pixelriver wave keep [--files <a,b> | --staged] [-m "<message>"] [--all-tracked] [--wiki-unchanged "<page|all>: <why>"] [--no-learnings "<why>"] [--jobs N] [--preview [--reuse-build] | --url U | --cmd "<dev cmd>" --port N] [--dir <game dir>]');
  if (typeof ctx.flags.files === 'string' && (ctx.flags.staged === true || ctx.flags['all-tracked'] === true)) usage('--files names what keep stages: not with --staged or --all-tracked');
  const root = rootOf(ctx);
  const env = ctx.env ?? process.env;
  const data = readWaves(root);
  const w = openWave(data);
  if (!w) usage('no open wave to keep: pixelriver wave start "<items>" first');
  // refused before anything is staged: no check, a check with regressions, or files changed after its capture
  waveForGate(root, String(w.n), { commit: true });
  const stale = await staleCheck(root, w, { env });
  if (stale) {
    // !: staleCheck returns null when the wave has no last check, so a stale result has one
    const check = w.checks.at(-1)!;
    throw new CliError(`NOT committed: ${stale.path} changed after ${stale.after === 'capture' ? `the capture wave ${w.n}'s last check compared (${check.capture})` : `wave ${w.n}'s last check`}, which does not show it: capture the scene and run pixelriver wave check again; the gate was not run`, 1);
  }
  const lines = [];
  // what keep staged and the index before it: a gate that does not commit puts the index back
  let staged = null;
  if (ctx.flags.staged !== true && ctx.flags['all-tracked'] !== true) {
    const { files, skipped } = await waveFiles(root, w, { env });
    let pick = files;
    let heldLine = null;
    if (typeof ctx.flags.files === 'string') {
      const only = ctx.flags.files.split(',').map((s) => toPosix(s.trim())).filter(Boolean);
      const unknown = only.filter((p) => !files.some((f) => f.path === p));
      if (!only.length || unknown.length) throw new CliError(`NOT committed: --files: ${unknown.join(', ') || '(none)'} ${unknown.length === 1 ? 'is' : 'are'} not changed by wave ${w.n} (it changed ${files.map((f) => f.path).join(', ') || 'nothing'}); the gate was not run`, 1);
      pick = files.filter((f) => only.includes(f.path));
    } else {
      // helpers editing now: the files they hold (tracks' per-helper ownership: what each edited as the hooks recorded
      // it, or claimed with --files) stay out of the wave; a helper whose files cannot be told still stops keep
      const { held, blind } = helperHeldPaths(root, files.map((f) => f.path));
      if (blind.length) {
        throw new CliError(`NOT committed: ${blind.length} helper${blind.length === 1 ? '' : 's'} editing now whose files PixelRiver cannot tell (${blind.slice(0, 3).map((h) => h.name).join(', ')}${blind.length > 3 ? ', …' : ''}: started by hand with no --files, so no hook records their edits), so the files changed since the wave started may hold their half-done edits: name the wave's own files, pixelriver wave keep --files <a,b> (changed: ${listed(files.map((f) => f.path), 12)}), or stage them yourself and run pixelriver wave keep --staged (a helper that finished: pixelriver agent done <name>; one still working: pixelriver agent start <name> --files <its globs>); nothing was staged and the gate was not run`, 1);
      }
      if (held.size) {
        pick = files.filter((f) => !held.has(f.path));
        heldLine = `not staged (held by helpers still out, their edits or --files claims; --files <a,b> takes one anyway): ${listed([...held].map(([p, who]) => `${p} (${who.slice(0, 2).join(', ')})`), 6)}`;
        if (!pick.length) throw new CliError(`NOT committed: every file wave ${w.n} changed is held by a helper still out (${listed([...held].map(([p, who]) => `${p} (${who.slice(0, 2).join(', ')})`), 6)}): wait for them (pixelriver agent done <name> once one finished), or name the wave's own with --files <a,b>; nothing was staged and the gate was not run`, 1);
      }
    }
    if (!pick.length) throw new CliError(`NOT committed: wave ${w.n} changed no file (pixelriver wave revert closes it)`, 1);
    const before = await indexTree(root, env);
    if (!before) throw new CliError('NOT committed: git could not write the index as a tree (unmerged paths: a merge, rebase or cherry-pick is in progress); nothing was staged and the gate was not run', 1);
    const paths = pick.map((x) => x.path);
    await gitAdd(root, paths, env);
    staged = { before, paths };
    lines.push(`staged the wave's ${paths.length} file${paths.length === 1 ? '' : 's'}: ${listed(paths)} (--staged commits only what you staged)`);
    if (heldLine) lines.push(heldLine);
    else if (pick.length < files.length) lines.push(`not staged (not named in --files): ${listed(files.filter((f) => !pick.includes(f)).map((f) => f.path))}`);
    if (skipped.length) lines.push(`not staged (a wave never stages them): ${listed(skipped.map((s) => `${s.path} (${s.why})`), 4)}`);
  }
  // a gate that does not commit leaves the index as it was before keep: nothing of the wave stays staged
  const unstage = async () => {
    if (!staged) return '';
    const refused = await restoreIndex(root, staged.before, staged.paths, env);
    return refused.length ? `git could not unstage ${refused.join(', ')}: check git status before the next commit` : `unstaged the wave's ${staged.paths.length} file${staged.paths.length === 1 ? '' : 's'} again: the index is as it was before keep`;
  };
  const flags: Record<string, string | boolean> = { all: true, commit: true, wave: String(w.n) };
  for (const k of ['message', 'wiki-unchanged', 'no-learnings', 'jobs', 'url', 'cmd', 'port', 'dir']) if (typeof ctx.flags[k] === 'string') flags[k] = ctx.flags[k];
  for (const k of ['all-tracked', 'preview', 'reuse-build']) if (ctx.flags[k] === true) flags[k] = true;
  const scenario = await import('./scenario.mts');
  let r;
  try {
    r = await scenario.run({ ...ctx, argv: ['run'], rawArgv: [], flags });
  } catch (err) {
    const undone = await unstage().catch(() => 'the wave\'s files may still be staged: check git status');
    if (undone && err instanceof Error) err.message = `${err.message}\n${[...lines, undone].join('\n')}`;
    throw err;
  }
  const undone = field(field(field(r, 'data'), 'commit'), 'committed') ? '' : await unstage();
  return { ...r, text: [...lines, r.text, undone].filter(Boolean).join('\n') };
}

// ---------------------------------------------------------------------------------------------------- revert

async function cmdRevert(ctx: WaveContext) {
  checkFlags(ctx.flags, { values: ['files', 'why'], booleans: ['dry-run'] }, 'revert');
  if (ctx.argv.length) usage('usage: pixelriver wave revert [--files <a,b>] [--dry-run] [--why "<what the eye saw>"]');
  const root = rootOf(ctx);
  const only = typeof ctx.flags.files === 'string' ? ctx.flags.files.split(',').map((s) => toPosix(s.trim())).filter(Boolean) : null;
  const r = await revertWave(root, { only, dryRun: ctx.flags['dry-run'] === true, why: ctx.flags.why ?? null, env: ctx.env ?? process.env });
  const how: Record<string, string> = { base: `from ${r.wave.base.commit.slice(0, 7)}`, 'start-copy': 'as it was when the wave started', remove: 'removed' };
  const list = r.files.map((f) => `  ${f.path}: ${how[f.how]} (${f.why})`);
  // what a revert never touches unless named: the records written during the wave, and folders it cannot copy
  const alone = [
    ...(r.leftAlone.length ? [`left alone (records written during the wave; revert one with --files <path>): ${r.leftAlone.map((f) => f.path).join(', ')}`] : []),
    ...(r.skipped.length ? [`left alone (a wave never reverts them): ${r.skipped.map((s) => `${s.path} (${s.why})`).join(', ')}`] : []),
  ];
  if (r.dryRun) return { data: { wave: r.wave.n, files: r.files, leftAlone: r.leftAlone, skipped: r.skipped, dryRun: true }, text: [`wave ${r.wave.n} would revert ${r.files.length} file${r.files.length === 1 ? '' : 's'}:`, ...list, ...alone, 'nothing changed (--dry-run); run without it to revert, or --files <a,b> for some of them'].join('\n') };
  const lines = [`wave ${r.wave.n}: ${r.partial ? `reverted ${r.files.length} of its files` : 'reverted'}; ${r.files.length} file${r.files.length === 1 ? '' : 's'} put back (their wave versions are kept in ${r.kept}/):`, ...list, ...alone, ...r.notes.map((n) => `note: ${n}`)];
  if (r.partial) lines.push(`still changed by the wave: ${r.left.map((f) => f.path).join(', ')}; the wave stays open (pixelriver wave check, then keep or revert)`);
  else lines.push(`tell the owner: ${ownerLine(r.wave)}`, cadenceText(cadenceOf(root, r.wave.scene)));
  return { data: { wave: r.wave, files: r.files, kept: r.kept, partial: r.partial, leftAlone: r.leftAlone, skipped: r.skipped }, text: lines.join('\n') };
}

// --------------------------------------------------------------------------------------------- cadence, status

function cmdCadence(ctx: WaveContext) {
  checkFlags(ctx.flags, { values: ['scene', 'why'] }, 'cadence');
  const [n, ...extra] = ctx.argv;
  if (extra.length) usage('usage: pixelriver wave cadence [<waves>] [--scene <s>] [--why "<the owner\'s words>"]');
  const root = rootOf(ctx);
  // no --scene: the scene of the open (or latest) wave, else the only scene
  const waves = readWaves(root);
  const { id } = waveScene(root, ctx.flags.scene ?? (openWave(waves) ?? waves.waves.at(-1))?.scene ?? null);
  if (n !== undefined) {
    const every = Number(n);
    const review = setCadence(root, id, every, { why: ctx.flags.why ?? null });
    const c = cadenceOf(root, id);
    return { data: { scene: id, review, cadence: c }, text: [`${id}: a full scene review every ${review.every} kept wave${review.every === 1 ? '' : 's'}${review.why ? ` ("${plain(review.why, 160)}")` : ''} (in pixelriver/targets/scenes.json)`, cadenceText(c)].join('\n') };
  }
  if (ctx.flags.why !== undefined) usage('--why goes with a cadence: pixelriver wave cadence <waves> --why "<words>"');
  const c = cadenceOf(root, id);
  return { data: { cadence: c }, text: [`${id}: a full scene review every ${c.every} kept wave${c.every === 1 ? '' : 's'}${c.own ? '' : ' (the default; pixelriver wave cadence <n> --why "<the owner\'s words>" sets the scene\'s own)'}`, cadenceText(c)].join('\n') };
}

function cmdStatus(ctx: WaveContext) {
  checkFlags(ctx.flags, {}, 'status');
  const [spec, ...extra] = ctx.argv;
  if (extra.length) usage('usage: pixelriver wave [status [<n>]]');
  const root = rootOf(ctx);
  const data = readWaves(root);
  if (spec !== undefined) {
    const w = findWave(data, spec);
    if (!w) usage(`no wave ${plain(spec, 20)}`);
    return { data: { wave: w }, text: [ownerLine(w), ...w.items.map((it: string, i: number) => `  w${w.n}.${i + 1} ${it}`)].join('\n') };
  }
  return { data: { waves: data.waves.slice(-10), open: openWave(data) }, text: statusLines(root, data).join('\n') };
}

const SUBCOMMANDS = Object.freeze({ start: cmdStart, check: cmdCheck, keep: cmdKeep, revert: cmdRevert, cadence: cmdCadence, status: cmdStatus });

/** @param ctx */
export async function run(ctx: WaveContext): Promise<CommandResult & { text: string }> {
  const [sub, ...rest] = ctx.argv;
  if (sub === undefined) return cmdStatus({ ...ctx, argv: [] });
  const fn = Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub as keyof typeof SUBCOMMANDS] : null;
  if (!fn) usage(`Unknown wave subcommand "${plain(sub, 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
