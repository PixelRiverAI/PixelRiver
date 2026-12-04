// `pixelriver scene fit <scene> --config <file.json> [--gpu] [--dir <game dir>] [--reuse-build] [--url U]`
// fits editor knobs to the scene's lead and writes a proposal; `pixelriver scene fit <scene> --apply <proposal.json>`
// applies an eligible one (../scene-fit.mts). The two modes never combine. Loaded by ./scene.mts.
import { gpuWanted, CLEANUP_SIGNALS } from '../playtest.mts';
import { usage } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import { appliedText, applyFitProposal, fitExitCode, fitText, runFit } from '../scene-fit.mts';
import { visibleText } from '../services/pages.mts';
import { targetFlags } from './playtest.mts';
import type { BrowserWaitSeams } from '../browser-run.mts';
import type { resolvePlaywright } from '../resolve-playwright.mts';
import type { CommandContext } from './index.mts';

/** Flags of `scene fit` that never take a value (also in SCENE_BOOLEANS: ./scene.mts). */
export const FIT_BOOLEANS = Object.freeze(['gpu', 'reuse-build']);
const VALUES = Object.freeze(['config', 'apply', 'url', 'dir']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
export const FIT_USAGE = 'usage: pixelriver scene fit <scene> --config <fit.json> [--gpu] [--dir <game dir>] [--reuse-build] [--url U], or pixelriver scene fit <scene> --apply <proposal.json>';
const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);
/**
 * The command's context: `env`, `signal` and `deps` are test seams (the environment; a cancellation; the fit's
 * Playwright and its wait for the game's browser).
 */
type FitContext = CommandContext & {
  env?: Record<string, string | undefined>; signal?: AbortSignal; deps?: { resolvePlaywright?: typeof resolvePlaywright; browserWait?: BrowserWaitSeams };
};

function checkFlags(flags: Record<string, string | boolean>): asserts flags is Record<string, string | boolean> & Partial<Record<'config' | 'apply' | 'url' | 'dir', string>> {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (FIT_BOOLEANS.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (VALUES.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    usage(`pixelriver scene fit does not take --${plain(name, 40)} (it takes ${[...VALUES, ...FIT_BOOLEANS].map((f) => `--${f}`).join(', ')} and --json)`);
  }
}

/** @param ctx */
export async function cmdFit(ctx: FitContext) {
  checkFlags(ctx.flags);
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage(FIT_USAGE);
  const f = ctx.flags;
  if (f.apply !== undefined && f.config !== undefined) usage('--config runs a fit and --apply applies one: give one of them');
  if (f.apply === undefined && f.config === undefined) usage(`name the fit: --config <fit.json> (or --apply <proposal.json>)\n${FIT_USAGE}`);
  const root = findProjectRoot(ctx.cwd);
  if (typeof f.apply === 'string') {
    for (const k of ['gpu', 'reuse-build', 'url', 'dir']) if (f[k] !== undefined) usage(`--${k} goes with --config: --apply writes the proposal's values and starts no browser`);
    const a = applyFitProposal(root, ctx.cwd, id, f.apply);
    return { data: a, text: appliedText(a) };
  }
  // the shared launch validation; --cmd, --port, --preview and --prod are no flags of this command (refused above)
  const target = targetFlags(f);
  const env = ctx.env ?? process.env;
  // Ctrl+C: the run stops at its next step and writes its incomplete report, setting the knobs back where the page is
  // still there (where the console sends Ctrl+C to the browser too, the page is gone with it)
  const abort = new AbortController();
  const onSignal = () => abort.abort();
  const signals = ctx.signal ? [] : CLEANUP_SIGNALS;
  for (const s of signals) process.once(s, onSignal);
  ctx.signal?.addEventListener('abort', onSignal, { once: true });
  try {
    // --config: a string past checkFlags and the checks above. The fit waits its turn at the game's browser (its lines
    // on stderr; a Ctrl+C in the wait ends it, nothing run), and --apply above never waits
    const rep = await runFit({ root, cwd: ctx.cwd, id, configFile: f.config as string, gpu: f.gpu === true || gpuWanted(env), target: { url: target.url ?? null, dir: target.dir ?? null, reuseBuild: target.reuseBuild }, env, signal: abort.signal, say: (line) => ctx.stderr?.write(`${line}\n`), resolvePw: ctx.deps?.resolvePlaywright, browserWait: ctx.deps?.browserWait });
    return { data: rep, text: fitText(rep), exitCode: fitExitCode(rep.outcome) };
  } finally {
    for (const s of signals) process.removeListener(s, onSignal);
  }
}
