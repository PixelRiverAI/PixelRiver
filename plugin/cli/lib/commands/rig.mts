// `pixelriver rig check [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>]
//    [--state <inject>] [--script <steps.json>] [--frames 90] [--seed N] [--anim <id>] [--gpu] [--closeups all] [--out dir]`
// The runtime rig check on the three probe (rig-probe.mts). It reads bones, not pixels, so it runs on
// SwiftShader too; --gpu (or PIXELRIVER_PLAYTEST_GPU=1) only makes the close-ups faster. A page that loads again under
// the check (a dev-server restart, the game's own reload), no rig read (the probe missing, nothing skinned drawn) or a
// stop on an error fails the check (exit 1); warnings never do. With --anim <id> the character the game drives with the
// kit's animation runtime is judged too (rig-probe.mts judgeAnim): no game.anim[id], a state never entered or an anim-*
// error the runtime threw fails the check.
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage } from '../guards.mts';
import { count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { openProbeRun, reloadLine, tickFrames, tickUntil } from '../probe-page.mts';
import { animEndProbe, animWatchScript, formatRigLine, judgeAnim, readRig, RIG_FRAMES, RIG_LIMITS, RIG_READ_MS, rigName, takeRigCloseups } from '../rig-probe.mts';
import type { AnimJudgement } from '../rig-probe.mts';
import { capped } from '../three-probe.mts';
import { targetRecord } from '../scenarios.mts';
import { targetFlags } from './playtest.mts';
import type { CommandContext } from './index.mts';

/** `pixelriver rig` flags that never take a value (kept in step with the rig entry in ./index.mts). */
export const RIG_BOOLEANS = Object.freeze(['reuse-build', 'preview', 'gpu']);
const ALLOWED = ['url', 'cmd', 'port', 'preview', 'reuse-build', 'dir', 'out', 'state', 'script', 'frames', 'seed', 'gpu', 'closeups', 'load-ms', 'anim', 'json', 'cwd', 'help'];

/** Remove close-ups written while the page was loading again (a fresh game's pose, not the setup's). */
const removeFiles = (files: string[]) => {
  for (const f of files) rmSync(f, { force: true });
};

const str = (flags: Record<string, string | boolean>, k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));
function intFlag(flags: Record<string, string | boolean>, k: string, min: number, max: number, dflt: number | undefined) {
  const v = str(flags, k);
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!/^\d+$/.test(v.trim()) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max}`);
  return n;
}

/** What rigCheck takes: openProbeRun's options but its `kind`, the frames to sample, the load wait and the close-ups. */
type RigCheckOptions = Omit<Parameters<typeof openProbeRun>[0], 'kind' | 'initScripts'> & {
  frames?: number; loadMs?: number; closeups?: boolean | 'all'; openRun?: typeof openProbeRun;
  /** The character the game drives with the kit's animation runtime (game.anim[id]), judged too. */
  anim?: string | null;
};

/**
 * Serve the game, open it with the probe, inject --state, run --script, wait for a skinned rig, tick `frames` single
 * frames (each sampled) and read the rigs; writes report.json and the close-ups to .pixelriver/rig/<time>/ (or --out).
 * `openRun` (tests): what opens the page, default openProbeRun.
 */
export async function rigCheck(opts: RigCheckOptions) {
  const started = Date.now();
  const frames = opts.frames ?? RIG_FRAMES;
  const loadMs = opts.loadMs ?? 20_000;
  // every run openProbeRun returns has its page, reloaded and stop set (probe-page.mts: it sets run.stop before its
  // try, and run.page and run.reloaded in it before any `return run`; a failed setup throws): the `!`s below rest on
  // that
  const animId = opts.anim ?? null;
  const run = await (opts.openRun ?? openProbeRun)({ ...opts, kind: 'rig', ...(animId !== null ? { initScripts: [animWatchScript(animId)] } : {}) });
  let report = null;
  let reloaded = null;
  let stopped = false;
  let anim: AnimJudgement | null = null;
  const notes = [];
  try {
    const page = run.page!;
    // a load during the --state/--script setup (openProbeRun) ends the check before any sampling
    reloaded = await run.reloaded!();
    const ready = reloaded ? false : await tickUntil(page, () => Boolean(window.__pixelriverThree && window.__pixelriverThree.rig.recs.size), { maxMs: loadMs });
    reloaded ??= await run.reloaded!();
    if (!ready && !reloaded) notes.push(`no skinned mesh was drawn within ${Math.round(loadMs / 1000)} s of the setup (not three.js, nothing skinned on screen, the models still loading, or a game step stalling the page: add a wait step or --load-ms)`);
    if (frames > 0 && !reloaded) {
      // every call is capped: a game step that never returns ends the sampling, not the command
      const r = await tickFrames(page, frames, { maxMs: Math.max(30_000, frames * 500) });
      reloaded = await run.reloaded!();
      if (r && r.ok === false && !reloaded) notes.push(`the frame-by-frame sampling stopped after ${r.frames ?? 0} of ${frames} frames: ${r.error}`);
    }
    // a fresh game's samples are not the setup's: after a reload no rig is read and no close-up kept. The rigs are read
    // first, the close-ups taken only while the document is still the check's, and any written under a reload removed.
    if (!reloaded) {
      report = await readRig(page, { closeups: false });
      reloaded = await run.reloaded!();
      if (!reloaded && animId !== null) {
        // the character's end report and the watch's record, read before the close-ups (judgeAnim names each finding's
        // state and leaves a down character's feet ungraded, which picks the close-ups)
        const end = await capped(page.evaluate(animEndProbe, animId).catch(() => null), RIG_READ_MS, null);
        reloaded = await run.reloaded!();
        if (!reloaded) anim = judgeAnim(animId, end?.anim ?? null, end?.watch ?? null, [...(run.watch?.pageErrors ?? []), ...(end?.errors ?? []), ...notes], report);
      }
      if (!reloaded && report && !report.error && (opts.closeups ?? true)) {
        const shots = await takeRigCloseups(page, report, { outDir: run.outDir, all: opts.closeups === 'all' });
        reloaded = await run.reloaded!();
        if (reloaded) removeFiles(shots);
      }
      if (reloaded) report = null;
      else if (!report) notes.push('the three probe is not on the page (it did not install, or the page reloaded)');
      else if (report.error) notes.push(report.error);
    }
  } catch (err) {
    reloaded ??= await run.reloaded!().catch(() => null);
    stopped = true;
    if (!reloaded) notes.push(`the check stopped: ${String(errorMessage(err) ?? err).split('\n')[0]}`);
  } finally {
    await run.stop!();
  }
  // the check passes only when it read at least one rig (its warnings never fail it): a reload, a stop on an error, a
  // probe that is not on the page or no skinned rig drawn measured nothing
  const measured = !reloaded && !stopped && Boolean(report && !report.error && report.rigs?.length);
  const animFailed = measured && anim !== null && anim.failed.length > 0;
  const rigLine = (measured && formatRigLine(report)) || 'rig: FAIL not measured (no skinned rig was read; the notes say why)';
  const result = {
    at: new Date().toISOString(),
    target: targetRecord(run.target),
    renderer: run.gpu ? 'gpu' : 'default',
    setup: run.setup,
    frames,
    revision: report?.summary?.revision ?? null,
    observed: report?.summary?.observed ?? null,
    samples: report?.summary?.samples ?? 0,
    limits: RIG_LIMITS,
    rigs: (report?.rigs ?? []).map((r) => ({ ...r.rig, findings: r.findings, closeup: r.closeup })),
    warnings: report?.warnings ?? 0,
    measured,
    ok: measured && !animFailed,
    ...(anim ? { anim } : {}),
    ...(reloaded ? { reloaded: { by: reloaded.by, why: reloaded.why, ...(reloaded.step ? { step: reloaded.step } : {}) } } : {}),
    line: reloaded
      ? reloadLine('rig', reloaded)
      : stopped
        ? 'rig: FAIL the check stopped on an error (the notes say why)'
        : animFailed
          ? `rig: FAIL "${anim!.id}": ${[...new Set(anim!.failed.map((f) => f.code))].map((c) => `${c}${c === 'anim-state-unseen' ? ` (${anim!.unseen.join(', ')})` : ''}`).join(', ')}; ${rigLine.replace(/^rig: /, '')}`
          : rigLine,
    errors: report?.summary?.errors ?? [],
    pageErrors: run.watch?.pageErrors ?? [],
    notes,
    durationMs: Date.now() - started,
    outDir: run.outDir,
  };
  writeFileSync(path.join(run.outDir, 'report.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

// a measure of the probe's summary, not checked here: Math.round coerces it, so a null one shows as 0 deg
const deg = (v: number | null | undefined) => `${Math.round(v as number)} deg`;

/** The rig check as text: the `rig:` line, then per rig its measures and findings, the close-ups and the report. */
export function formatRigCheck(r: Awaited<ReturnType<typeof rigCheck>>, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const lines = [`rig check on ${r.target.url} (${r.target.kind}${r.renderer === 'gpu' ? ', GPU' : ''}): ${r.setup.length ? `${r.setup.join(', ')}, then ` : ''}${r.frames} frames sampled one by one; three r${r.revision ?? '?'}, ${count(r.observed?.mixers ?? 0, 'mixer')}, ${r.samples} samples`];
  lines.push(r.line);
  for (const rig of r.rigs) {
    const tw = rig.twist?.[0];
    const ov = rig.override?.[0];
    const rate = rig.rates?.length ? rig.rates.map((x) => `${x.clip} ${x.median}x`).join(', ') : 'no looping clip';
    const lean = rig.lean ? `chest ${deg(rig.lean.chest)} from vertical (clip ${deg(rig.lean.clipChest)}; layers add up to ${deg(rig.lean.deg)}${rig.crank ? `, head back ${deg(rig.crank.back)}` : ''})` : 'lean not measured (no clip pose to compare)';
    lines.push(`  ${rigName(rig)}${rig.down ? ` [down: ${rig.down}; feet not graded]` : ''}: ${rig.samples} samples, clip ${rig.clip ?? '-'}; max twist ${tw ? `${tw.bone} ${deg(tw.deg)}${typeof tw.clipDeg === 'number' ? ` (clip ${deg(tw.clipDeg)})` : ''}` : '-'}, max off clip ${ov ? `${ov.bone} ${deg(ov.deg)}` : '-'}, ${lean}, ${rate}, feet ${rig.feet ? `${rig.feet.slide} m/s planted over ${rig.feet.stances ?? '?'} ${rig.feet.stances === 1 ? 'stance' : 'stances'} (p90 ${rig.feet.p90}; ${rig.feet.mode === 'moving' ? `body moving at ${rig.feet.body} m/s` : 'body standing'})` : 'not measured (no planted stance of 4+ frames)'}`);
    for (const f of rig.findings) lines.push(`    WARN ${f.code}: ${f.message}`);
    if (rig.closeup?.files?.length) lines.push(`    close-ups (body ${Math.round((rig.closeup.share ?? 0) * 100)}% of the frame height${rig.closeup.at?.frame != null ? `, worst at frame ${rig.closeup.at.frame}` : ''}): ${rig.closeup.files.map(rel).join(', ')}`);
    else if (rig.closeup?.error) lines.push(`    close-ups not taken: ${rig.closeup.error}`);
  }
  if (r.anim) {
    const a = r.anim;
    const entered = a.end ? Object.entries(a.end.entered).map(([s, n]) => `${s} ${n}`).join(', ') : '-';
    lines.push(`  character "${a.id}": ${a.end ? `state ${a.end.state} (clip ${a.end.clip})${a.end.ended ? ', ended' : ''}; entered ${entered}` : 'not reported by the game'}`);
    for (const f of a.failed) lines.push(`    FAIL ${f.code}: ${f.message}`);
  }
  for (const n of r.notes) lines.push(`note: ${n}`);
  for (const e of r.errors.slice(0, 3)) lines.push(`probe error: ${e}`);
  lines.push(`report: ${rel(path.join(r.outDir, 'report.json'))}`);
  return lines.join('\n');
}

/** @param ctx */
export async function run({ argv, flags, cwd, stderr, env, deps }: CommandContext & { env?: Record<string, string | undefined>; deps?: { resolvePlaywright?: Parameters<typeof openProbeRun>[0]['resolvePlaywright']; browserWait?: Parameters<typeof openProbeRun>[0]['browserWait'] } }) {
  const [sub, ...extra] = argv;
  if (sub !== 'check') usage(`pixelriver rig needs a subcommand: check${sub ? ` (got "${String(sub).slice(0, 40)}")` : ''}`);
  if (extra.length) usage(`pixelriver rig check takes no positional arguments (got "${String(extra[0]).slice(0, 40)}"): the game folder goes in --dir`);
  for (const k of Object.keys(flags)) if (!ALLOWED.includes(k)) usage(`pixelriver rig check takes --url, --cmd/--port, --preview, --reuse-build, --dir, --state, --script, --frames, --seed, --anim, --gpu, --closeups all, --load-ms and --out (got --${k})`);
  for (const k of RIG_BOOLEANS) if (flags[k] !== undefined && typeof flags[k] !== 'boolean') usage(`--${k} takes no value`);
  const closeups = str(flags, 'closeups');
  if (closeups !== undefined && closeups !== 'all') usage('--closeups takes "all" (close-ups of every rig); by default the followed rig and one rig per distinct finding get them');
  const target = targetFlags(flags);
  if (target.prod) usage('pixelriver rig check needs the playtest kit: --prod is not allowed');
  const r = await rigCheck({
    cwd,
    ...(env ? { env } : {}),
    ...target,
    state: str(flags, 'state'),
    script: str(flags, 'script'),
    frames: intFlag(flags, 'frames', 0, 3600, RIG_FRAMES),
    seed: intFlag(flags, 'seed', 0, 0xffffffff, undefined),
    loadMs: intFlag(flags, 'load-ms', 0, 300_000, undefined),
    gpu: flags.gpu === true ? true : undefined,
    closeups: closeups === 'all' ? 'all' : true,
    anim: str(flags, 'anim') ?? null,
    // its wait for the game's other browser runs (probe-page.mts openProbeRun) says so on stderr
    say: (line) => stderr?.write(`${line}\n`),
    ...(deps?.resolvePlaywright ? { resolvePlaywright: deps.resolvePlaywright } : {}),
    ...(deps?.browserWait ? { browserWait: deps.browserWait } : {}),
  });
  return { data: r, text: formatRigCheck(r, cwd), ...(r.ok ? {} : { exitCode: 1 }) };
}
