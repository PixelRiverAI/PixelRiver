// `pixelriver scene variants <scene> --knob <set.path>=<v1>,<v2>[,...] [--knob ...] [--max <n>] [--gpu] [--ticks <n>]
//   [--script <file.json> --shot <name>] [--seed <n>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]]
//   [--dir <game dir>] [--out <dir>]`: tuning variants of a scene in one page load, ranked against its lead
// (../scene-variants.mts). Loaded by ./scene.mts.
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { gpuWanted } from '../playtest.mts';
import { usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { findProjectRoot } from '../project.mts';
import { ensureScene, loadScenes, setScene } from '../scene-store.mts';
import { DEFAULT_MAX_VARIANTS, MAX_TICKS, MAX_VARIANTS, parseKnobSpec, runVariants, variantsText } from '../scene-variants.mts';
import { visibleText } from '../services/pages.mts';
import { targetFlags } from './playtest.mts';
import type { BrowserWaitSeams } from '../browser-run.mts';
import type { resolvePlaywright } from '../resolve-playwright.mts';
import type { CommandContext } from './index.mts';

/** Flags of `scene variants` that never take a value (also in SCENE_BOOLEANS: ./scene.mts, ./index.mts). */
export const VARIANTS_BOOLEANS = Object.freeze(['gpu', 'preview', 'reuse-build']);
const VALUES = Object.freeze(['knob', 'max', 'ticks', 'script', 'shot', 'seed', 'url', 'cmd', 'port', 'dir', 'out', 'hide', 'bisect', 'shots']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
/**
 * The command's context: `env` and `deps` are test seams (the environment the dev server and Playwright are found in;
 * the run's Playwright and its wait for the game's browser).
 */
type VariantsContext = CommandContext & { env?: Record<string, string | undefined>; deps?: { resolvePlaywright?: typeof resolvePlaywright; browserWait?: BrowserWaitSeams } };
const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);
/** A flag of `scene variants` that takes a value (kept in step with VALUES). */
type ValueFlag = 'knob' | 'max' | 'ticks' | 'script' | 'shot' | 'seed' | 'url' | 'cmd' | 'port' | 'dir' | 'out' | 'hide' | 'bisect' | 'shots';
/** The flags once checkFlags has passed them: a value flag that is given is a non-empty string. */
type CheckedFlags = Record<string, string | boolean> & Partial<Record<ValueFlag, string>>;
export const VARIANTS_USAGE = 'usage: pixelriver scene variants <scene> --knob <set.path>=<v1>,<v2>[,...] [--knob ...] [--max <n>] [--gpu] [--ticks <n>] [--script <file.json> --shot <name>] [--seed <n>] [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--out <dir>] (quote a --knob whose values hold # or a space: --knob "look.falls.foam=#b4bdc6,#a8b1ba"); three.js games: --hide "<name or path>[,...]" [--hide ...] or --bisect <region|frame> [--shots <n>] in place of --knob';

function checkFlags(flags: Record<string, string | boolean>): asserts flags is CheckedFlags {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (VARIANTS_BOOLEANS.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (VALUES.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    usage(`pixelriver scene variants does not take --${plain(name, 40)} (it takes ${[...VALUES, ...VARIANTS_BOOLEANS].map((f) => `--${f}`).join(', ')} and --json)`);
  }
}

const whole = (flags: Record<string, string | boolean>, k: string, min: number, max: number) => {
  if (flags[k] === undefined) return null;
  const n = Number(flags[k]);
  if (!Number.isInteger(n) || n < min || n > max) usage(`--${k} must be a whole number from ${min} to ${max}`);
  return n;
};

/** @param ctx */
export async function cmdVariants(ctx: VariantsContext) {
  checkFlags(ctx.flags);
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage(VARIANTS_USAGE);
  const f = ctx.flags;
  const raw = collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], 'knob');
  const specs = raw.length ? raw : typeof f.knob === 'string' ? [f.knob] : [];
  // hide and measure (../scene-hide.mts), three.js games
  const hideRaw = collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], 'hide');
  const hides = (hideRaw.length ? hideRaw : typeof f.hide === 'string' ? [f.hide] : []);
  if (hides.length || f.bisect !== undefined) return cmdHide(ctx, { hides, knobs: specs.length });
  if (f.shots !== undefined) usage('--shots goes with --bisect (the most shots its search takes)');
  if (!specs.length) usage(`name the knobs to try: --knob <set.path>=<v1>,<v2> (repeatable; every combination is one variant)\n${VARIANTS_USAGE}`);
  const knobs = specs.map(parseKnobSpec);
  const max = whole(f, 'max', 1, MAX_VARIANTS) ?? DEFAULT_MAX_VARIANTS;
  const ticks = whole(f, 'ticks', 0, MAX_TICKS);
  const seed = whole(f, 'seed', 0, 4294967295);
  // checkFlags takes no --prod: every run has the playtest kit
  const target = targetFlags(f);
  const root = findProjectRoot(ctx.cwd);
  const lines = [];
  const data = loadScenes(root);
  let scene = data.scenes[id] ?? ensureScene(root, data, id).scene;
  if (typeof f.script === 'string' || typeof f.shot === 'string') {
    const script = typeof f.script === 'string' ? toPosix(path.relative(root, path.resolve(ctx.cwd, f.script))) : null;
    const had = scene.capture?.script && scene.capture?.shot;
    if (!had) {
      // the first variants run given a recipe remembers it for the scene
      const r = setScene(root, id, { script, shot: f.shot ?? null });
      scene = r.scene;
      // setScene sets the scene's capture whenever a script or a shot is given (scene-store.mts:369-388), and the test
      // above gave one of them
      lines.push(`remembered: ${id} is captured by ${scene.capture!.script}, shot ${scene.capture!.shot}`);
    } else {
      scene = { ...scene, capture: { script: script ?? scene.capture!.script, shot: f.shot ?? scene.capture!.shot } };
      lines.push(`this run: ${scene.capture!.script}, shot ${scene.capture!.shot} (the scene keeps ${data.scenes[id]?.capture?.script}, shot ${data.scenes[id]?.capture?.shot}: pixelriver scene set ${id} --script/--shot changes it)`);
    }
  }
  const gpu = f.gpu === true || gpuWanted(ctx.env ?? process.env);
  // its wait for the game's other browser runs says so on stderr
  const rep = await runVariants({ root, cwd: ctx.cwd, id, scene, knobs, max, gpu, ticks, seed, target, out: typeof f.out === 'string' ? path.resolve(ctx.cwd, f.out) : null, env: ctx.env ?? process.env, say: (line) => ctx.stderr?.write(`${line}\n`), resolvePw: ctx.deps?.resolvePlaywright, browserWait: ctx.deps?.browserWait });
  const text = [...lines, variantsText(rep)].join('\n');
  return { data: rep, text, exitCode: rep.ok ? 0 : 1 };
}

/** `--hide` / `--bisect` (../scene-hide.mts): one page load of the recipe, objects of the three.js scene hidden and measured. */
async function cmdHide(ctx: VariantsContext, { hides, knobs }: { hides: string[]; knobs: number }) {
  // cmdHide's only caller, cmdVariants, ran checkFlags(ctx.flags) on these flags before it called cmdHide
  const f = ctx.flags as CheckedFlags;
  const [id] = ctx.argv;
  if (knobs) usage('--hide and --bisect measure objects of the scene, --knob tunes values: give one of them per run');
  if (hides.length && f.bisect !== undefined) usage('--hide names what to hide; --bisect <region> finds it: give one of them');
  for (const k of ['max', 'ticks']) if (f[k] !== undefined) usage(`--${k} goes with --knob`);
  if (f.shots !== undefined && f.bisect === undefined) usage('--shots goes with --bisect (the most shots its search takes)');
  const { parseHide, runHide, hideText, MAX_SHOTS } = await import('../scene-hide.mts');
  // --shots: the bisect's budget (MAX_BISECT_SHOTS by default); a run out of shots says what it did not check
  const maxShots = whole(f, 'shots', 2, MAX_SHOTS);
  const target = targetFlags(f);
  const root = findProjectRoot(ctx.cwd);
  const lines = [];
  const data = loadScenes(root);
  let scene = data.scenes[id] ?? ensureScene(root, data, id).scene;
  if (typeof f.script === 'string' || typeof f.shot === 'string') {
    const script = typeof f.script === 'string' ? toPosix(path.relative(root, path.resolve(ctx.cwd, f.script))) : null;
    // the first run given a recipe remembers it for the scene, as --knob runs do
    if (!(scene.capture?.script && scene.capture?.shot)) {
      scene = setScene(root, id, { script, shot: f.shot ?? null }).scene;
      // setScene sets the scene's capture whenever a script or a shot is given (scene-store.mts:369-388), and the test
      // above gave one of them
      lines.push(`remembered: ${id} is captured by ${scene.capture!.script}, shot ${scene.capture!.shot}`);
    } else scene = { ...scene, capture: { script: script ?? scene.capture.script, shot: f.shot ?? scene.capture.shot } };
  }
  const seed = whole(f, 'seed', 0, 4294967295);
  const rep = await runHide({ root, cwd: ctx.cwd, id, scene, hides: hides.map(parseHide), bisect: typeof f.bisect === 'string' ? f.bisect : null, gpu: f.gpu === true || gpuWanted(ctx.env ?? process.env), seed, target, out: typeof f.out === 'string' ? path.resolve(ctx.cwd, f.out) : null, env: ctx.env ?? process.env, ...(maxShots ? { maxShots } : {}), say: (line) => ctx.stderr?.write(`${line}\n`), resolvePw: ctx.deps?.resolvePlaywright, browserWait: ctx.deps?.browserWait });
  return { data: rep, text: [...lines, hideText(rep)].join('\n'), exitCode: rep.ok ? 0 : 1 };
}
