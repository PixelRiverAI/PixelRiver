// `pixelriver hold check [--url U | --cmd "<dev cmd>" --port N | --preview [--reuse-build]] [--dir <game dir>] [--state <inject>]
//    [--script <steps.json>] [--aim aim] [--param deg] [--angles 0,20,45,...] [--ticks 40] [--holder <id|re>]
//    [--holder-at x,y,z|<state path>] [--held <re>] [--hand right|left] [--hands 1|2] [--aim-origin x,y,z|<state path>]
//    [--tolerance gripToPalm=0.02,...] [--seed N] [--load-ms N] [--gpu] [--out dir]`.
// Picks the holder whose held object turns with the game's declared aim action (the player, not a guard or a body on
// the ground), sweeps the aim across both facings and measures the hold at each angle from the posed hand-mesh
// vertices and the held mesh (hold-probe.mts), graded against tolerances (hold-math.mts), with a captioned close-up
// tile per angle and what to change for each miss. Writes .pixelriver/holds/<time>/ (report.json, tiles, holds-sheet.png) and
// .pixelriver/holds/latest.json. Every page call is capped: a stalled game step ends the check with a note, not a hang.
// A page that loads again under the check (a dev-server restart, the game's own reload) stops the sweep and
// fails the check with a line naming it, instead of measuring a fresh game.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { usage } from '../output.mts';
import { errorMessage } from '../guards.mts';
import { toPosix } from '../paths.mts';
import { findProjectRoot } from '../project.mts';
import { callKit, KitTimeout } from '../kit-driver.mts';
import { openProbeRun, PAGE_CALL_MS, reloadLine, tickUntil } from '../probe-page.mts';
import type { Reload } from '../probe-page.mts';
import { formatCandidates, formatHoldsLine, gradeHold, HOLD_TOLERANCES, holdRemedies, summarizeHolds } from '../hold-math.mts';
import type { HoldCandidate, HoldReadout, HoldTolerancesPartial } from '../hold-math.mts';
import type { HoldOpts } from '../hold-probe.mts';
import { composeSheetCall, gameAim, measureHoldCall, pointIn, readHolds } from '../hold-probe.mts';
import { capped, probeMath, writeDataUrl } from '../three-probe.mts';
import { targetRecord } from '../scenarios.mts';
import { targetFlags } from './playtest.mts';
import type { CommandContext } from './index.mts';

/** Both facings of a side view (0 right, 90 up, 180 left), as a playtest's hold was measured. */
export const DEFAULT_ANGLES = Object.freeze([0, 20, 45, 80, -20, -45, -80, 100, 135, 180, -135, -100]);
export const HOLD_TICKS = 40;
/** A held object must turn this far between two aims for its holder to count as the one aiming. */
export const AIM_TURN_DEG = 20;
/** The cap on one measure with its close-up tile, and on composing the sheet. */
const TILE_MS = 10_000;
/** `pixelriver hold` flags that never take a value (kept in step with the hold entry in ./index.mts). */
export const HOLD_BOOLEANS = Object.freeze(['reuse-build', 'preview', 'gpu']);
const ALLOWED = ['url', 'cmd', 'port', 'preview', 'reuse-build', 'dir', 'out', 'state', 'script', 'aim', 'param', 'angles', 'ticks', 'holder', 'holder-at', 'held', 'hand', 'hands', 'aim-origin', 'tolerance', 'seed', 'gpu', 'load-ms', 'json', 'cwd', 'help'];
const M = probeMath();

/** What holdCheck takes: the target (as playtest's targetFlags names it), the aim, the holder and the tolerances. */
type HoldCheckOptions = {
  cwd: string; env?: Record<string, string | undefined>; url?: string; cmd?: string; port?: number; preview?: boolean; reuseBuild?: boolean;
  dir?: string; out?: string; state?: string; script?: string; seed?: number; gpu?: boolean; resolvePlaywright?: Parameters<typeof openProbeRun>[0]['resolvePlaywright'];
  aim?: string; param?: string; angles?: number[]; ticks?: number; tolerances?: HoldTolerancesPartial; loadMs?: number;
  holder?: string; holderAt?: number[] | string; aimOrigin?: number[] | string; held?: string; hand?: 'right' | 'left'; hands?: number;
  say?: Parameters<typeof openProbeRun>[0]['say']; browserWait?: Parameters<typeof openProbeRun>[0]['browserWait'];
  /** Tests: what opens the page, default openProbeRun. */
  openRun?: typeof openProbeRun;
};

const str = (flags: CommandContext['flags'], k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));
function intFlag(flags: CommandContext['flags'], k: string, min: number, max: number, dflt: number | undefined) {
  const v = str(flags, k);
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!/^-?\d+$/.test(v.trim()) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max}`);
  return n;
}

/** --tolerance gripToPalm=0.02,palmVsGrip=20 */
export function parseTolerances(text: unknown) {
  const out: Record<string, number> = {};
  for (const part of String(text).split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^([A-Za-z]+)=(\d+(?:\.\d+)?)$/.exec(part);
    if (!m || !Object.hasOwn(HOLD_TOLERANCES, m[1]) || !(Number(m[2]) > 0)) usage(`--tolerance takes metric=value pairs, metrics: ${Object.keys(HOLD_TOLERANCES).join(', ')} (got "${part}")`);
    out[m[1]] = Number(m[2]);
  }
  return out;
}

/** --holder-at / --aim-origin: "x,y,z" (metres, world) or a kit state path to a point ("game.player.pos"). */
export function parsePointFlag(text: unknown, flag: string) {
  const parts = String(text).split(',').map((s) => s.trim());
  if (parts.length === 3 && parts.every((s) => /^-?\d+(\.\d+)?$/.test(s))) return parts.map(Number);
  if (parts.length === 1 && /^[A-Za-z_$#][\w$#.-]*$/.test(parts[0])) return parts[0];
  return usage(`--${flag} takes x,y,z (world metres) or a kit state path to a point, e.g. game.player.pos (got "${String(text).slice(0, 40)}")`);
}

const cm = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 1000) / 10} cm`);
const pc = (v: number | null | undefined) => (v === null || v === undefined ? '-' : `${Math.round(v * 100)}%`);
const dg = (v) => (v === null || v === undefined ? '-' : `${Math.round(v)} deg`);
const firstLine = (err: unknown) => String(errorMessage(err) ?? err).split('\n')[0];

/** A tile's two caption lines. */
export function holdCaption(r: HoldReadout | null | undefined) {
  if (!r?.found) return `aim ${r?.deg ?? '?'}: not measured\n${r?.reason ?? ''}`;
  return `aim ${r.deg}: grip-palm ${cm(r.gripToPalm)}, palm vs grip ${dg(r.palmVsGrip)}, muzzle ${dg(r.muzzleAngle)}${r.muzzleOff !== null && r.muzzleOff !== undefined ? ` / ${cm(r.muzzleOff)} off` : ''}\ninside: main ${pc(r.inside?.main?.mesh)} (box ${pc(r.inside?.main?.box)})${r.inside?.support ? `, support ${pc(r.inside.support.mesh)} (box ${pc(r.inside.support.box)})` : ''}${r.twoHanded ? `, support gap ${cm(r.supportGap)}` : ''}`;
}

/**
 * Which armed rig aims: the one whose held object turns most between two aims (guards and bodies on the ground do
 * not turn with the player's aim). `before` and `after` are the candidate lists of two readouts.
 */
export function pickAimingHolder(before: Array<HoldCandidate & { heldQ?: unknown }> | null | undefined, after: Array<HoldCandidate & { heldQ?: unknown }> | null | undefined, minTurn = AIM_TURN_DEG): { holder: string; turn: number } | null {
  let best = null;
  for (const a of before ?? []) {
    const b = (after ?? []).find((x) => x.holder === a.holder);
    if (!a.heldQ || !b?.heldQ) continue;
    const turn = M.qAngle(M.qNorm(a.heldQ), M.qNorm(b.heldQ));
    if (!best || turn > best.turn) best = { holder: a.holder, turn: Math.round(turn * 10) / 10 };
  }
  return best && best.turn >= minTurn ? best : null;
}

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Serve the game, set it up, pick the holder that aims, and measure the hold at each aim angle. */
export async function holdCheck(opts: HoldCheckOptions) {
  const started = Date.now();
  const angles = opts.angles ?? [...DEFAULT_ANGLES];
  const aim = opts.aim ?? 'aim';
  const param = opts.param ?? 'deg';
  const ticks = opts.ticks ?? HOLD_TICKS;
  const tolerances = opts.tolerances ?? {};
  const find: HoldOpts = { held: opts.held, hand: opts.hand, hands: opts.hands, ...(opts.holder ? { holder: opts.holder } : {}) };
  const run = await (opts.openRun ?? openProbeRun)({ ...opts, kind: 'holds' });
  const poses: HoldReadout[] = [];
  const notes: string[] = [];
  const holder: { id: string | null; how: string | null; candidates: HoldCandidate[] } = { id: null, how: null, candidates: [] };
  let sheet = null;
  let reloaded = null as Reload | null;
  // a fresh game is not the setup: once the page has loaded again, the sweep stops (openProbeRun returns a run only
  // after it set run.reloaded: probe-page.mts sets it in its try, before any `return run`)
  const moved = async () => (reloaded = reloaded ?? (await run.reloaded!()));
  try {
    // openProbeRun returns a run only after it opened its page (probe-page.mts sets run.page in its try, before any
    // `return run`)
    const page = run.page!;
    const loadMs = opts.loadMs ?? 20_000;
    // a state read the page did not answer within its cap ends the check, as act() does (below)
    const state = () =>
      capped(
        callKit(page, 'state', [], PAGE_CALL_MS).catch((err) => {
          if (err instanceof KitTimeout) throw err;
          return null;
        }),
        PAGE_CALL_MS + 100,
        null,
      );
    // a load during the --state/--script setup (openProbeRun) ends the check before any measure
    if (await moved()) throw new Error('reloaded');
    if (opts.holderAt !== undefined) {
      const p = pointIn(opts.holderAt, typeof opts.holderAt === 'string' ? await state() : null);
      if (!p.ok) throw new Error(`--holder-at ${p.error}`);
      find.holderAt = p.point;
    }
    const ready = await tickUntil(page, `(() => { const r = ${measureHoldCall({ ...find, tile: false })}; return Boolean(r && r.found); })()`, { maxMs: loadMs });
    if (await moved()) throw new Error('reloaded');
    if (!ready) notes.push(`no holder with a held object within 0.45 m of a hand was drawn within ${Math.round(loadMs / 1000)} s of the setup (--holder / --held narrow the search; --state names an armed setup)`);
    // An act() the page did not answer within its cap ends the check, as a tick() or a state read that times out does: a
    // game step is still running, and every later call would wait out its own cap (one per aim) on the same stalled page.
    const act = async (deg: number): Promise<{ ok: boolean; error?: string }> => {
      const a = await callKit(page, 'act', [aim, { [param]: deg }]).catch((err) => {
        if (err instanceof KitTimeout) throw err;
        return { ok: false, error: firstLine(err) };
      });
      if (a?.ok === false) return a;
      await callKit(page, 'tick', [ticks]);
      return { ok: true };
    };
    // the holder: named (--holder, --holder-at), else the armed rig whose held object turns with the aim
    if (find.holder || find.holderAt) {
      const r = await readHolds(page, find, PAGE_CALL_MS);
      // the hold probe's readout or its failure record: its shape is not validated here
      holder.candidates = (r as HoldReadout | null)?.candidates ?? [];
      holder.id = holder.candidates.find((c) => c.chosen)?.holder ?? null;
      holder.how = find.holder ? `named (--holder ${find.holder})` : `the armed rig nearest ${Array.isArray(opts.holderAt) ? `(${opts.holderAt.join(', ')})` : opts.holderAt}`;
    } else if (ready) {
      const a0 = angles[0];
      const a1 = angles.find((a) => Math.abs(wrap180(a - a0)) >= 60) ?? wrap180(a0 + 90);
      const reads: Array<HoldReadout | null> = [];
      for (const deg of [a0, a1]) {
        const a = await act(deg);
        if (a.ok === false) {
          notes.push(`the holder pick could not act ${aim} {"${param}": ${deg}}: ${a.error}`);
          break;
        }
        // the hold probe's readout or its failure record: its shape is not validated (read with ?. below)
        reads.push((await readHolds(page, find, PAGE_CALL_MS)) as HoldReadout | null);
      }
      holder.candidates = reads[0]?.candidates ?? [];
      const turned = reads.length === 2 ? pickAimingHolder(reads[0]?.candidates, reads[1]?.candidates) : null;
      if (turned) {
        holder.id = turned.holder;
        holder.how = `its held object turned ${Math.round(turned.turn)} deg between aim ${a0} and ${a1}`;
      } else {
        holder.id = (reads.at(-1)?.candidates ?? []).find((c) => c.chosen)?.holder ?? null;
        holder.how = 'nearest the middle of the frame';
        if (holder.candidates.filter((c) => c.held).length > 1) notes.push(`no armed rig's held object turned ${AIM_TURN_DEG}+ deg between aim ${a0} and ${a1}: the holder is the armed rig nearest the middle of the frame (name it with --holder <id> or --holder-at x,y,z)`);
      }
    }
    if (await moved()) throw new Error('reloaded');
    if (holder.id) find.holderId = holder.id;
    // the aim origin (where shots start), for the muzzle offset: --aim-origin, else game.holds in the kit state
    const aimFlag = opts.aimOrigin;
    const fromGame = aimFlag === undefined && Object.keys(gameAim(await state(), holder.id)).length > 0;
    const aimAt = async () => {
      if (Array.isArray(aimFlag)) return { aimOrigin: aimFlag };
      if (typeof aimFlag === 'string') {
        const p = pointIn(aimFlag, await state());
        if (!p.ok) notes.push(`--aim-origin ${p.error}`);
        return p.ok ? { aimOrigin: p.point } : {};
      }
      // the game's origin only: the aim direction stays the commanded angle in the camera's plane
      const g = fromGame ? gameAim(await state(), holder.id) : {};
      return g.aimOrigin ? { aimOrigin: g.aimOrigin } : {};
    };
    let first = true;
    for (const deg of angles) {
      if (await moved()) throw new Error('reloaded');
      const a = await act(deg);
      if (a.ok === false) {
        poses.push({ found: false, deg, reason: `act ${aim} {"${param}": ${deg}} failed: ${a.error}` });
        continue;
      }
      const lock = find.holderId ? {} : first ? { lock: true } : { useLock: true };
      const aimed = await aimAt();
      // the hold probe's readout or its failure record: its shape is not validated
      const r =
        ((await capped(
          page.evaluate(measureHoldCall({ ...find, ...lock, ...aimed, deg, tile: true, fill: 0.6 })).catch((err) => ({ found: false, reason: firstLine(err) })),
          TILE_MS,
          () => ({ found: false, reason: `the page did not answer within ${TILE_MS / 1000} s (a game step still running)` }),
        )) as HoldReadout | null) ?? { found: false, reason: 'the three probe is not on the page' };
      first = false;
      r.deg = deg;
      if (r.tile) {
        const file = path.join(run.outDir, `hold-aim${deg}.png`);
        if (writeDataUrl(file, r.tile)) r.tileFile = file;
        delete r.tile;
      }
      poses.push(r);
    }
    if (await moved()) throw new Error('reloaded');
    await callKit(page, 'act', [aim, {}]).catch(() => null);
    const tiles = poses.map((r) => ({ index: r.tileIndex, caption: holdCaption(r), ok: gradeHold(r, tolerances).ok }));
    if (tiles.some((t) => Number.isInteger(t.index))) {
      const url = await capped(page.evaluate(composeSheetCall(tiles)).catch(() => null), TILE_MS, null);
      const file = path.join(run.outDir, 'holds-sheet.png');
      if (url && writeDataUrl(file, url)) sheet = file;
    }
  } catch (err) {
    if (!(await moved().catch(() => null))) notes.push(`the check stopped: ${firstLine(err)}`);
  } finally {
    // openProbeRun sets run.stop before it can return (probe-page.mts sets it before its try, before any `return run`)
    await run.stop!();
  }
  // measures taken before a reload are kept in the report, but the check fails: the setup was not measured through
  const summary = summarizeHolds(poses, tolerances);
  const first = poses.find((r) => r.found);
  const what = first ? `${first.held} in ${first.hand}${first.holder ? ` (${first.holder})` : ''}` : null;
  const failing = summary.metrics.filter((m) => m.misses).map((m) => m.metric);
  const result = {
    at: new Date().toISOString(),
    target: targetRecord(run.target),
    renderer: run.gpu ? 'gpu' : 'default',
    setup: run.setup,
    aim: { action: aim, param, angles, ticks },
    id: first?.id ?? null,
    holder,
    ok: summary.ok && !reloaded,
    ...(reloaded ? { reloaded: { by: reloaded.by, why: reloaded.why, ...(reloaded.step ? { step: reloaded.step } : {}) } } : {}),
    line: reloaded ? reloadLine('holds', reloaded) : formatHoldsLine(summary, { what }),
    summary,
    fixes: summary.ok || reloaded ? [] : holdRemedies(failing, first),
    poses: poses.map(({ tileIndex, candidates, ...r }) => ({ ...r, grade: gradeHold(r, tolerances) })),
    sheet,
    notes,
    pageErrors: run.watch?.pageErrors ?? [],
    durationMs: Date.now() - started,
    outDir: run.outDir,
  };
  writeFileSync(path.join(run.outDir, 'report.json'), JSON.stringify(result, null, 2) + '\n');
  try {
    const dir = path.join(findProjectRoot(opts.cwd), '.pixelriver', 'holds');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ ...result, report: path.join(run.outDir, 'report.json') }, null, 2) + '\n');
  } catch (err) {
    notes.push(`.pixelriver/holds/latest.json not written: ${errorMessage(err)}`);
  }
  return result;
}

export function formatHoldCheck(r: Awaited<ReturnType<typeof holdCheck>>, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const lines = [`hold check on ${r.target.url} (${r.target.kind}${r.renderer === 'gpu' ? ', GPU' : ''}): ${r.setup.length ? `${r.setup.join(', ')}, then ` : ''}act ${r.aim.action} {"${r.aim.param}": a} and ${r.aim.ticks} frames at each of ${r.aim.angles.join(', ')}`];
  lines.push(r.line);
  if (r.holder?.id) {
    const others = (r.holder.candidates ?? []).filter((c) => c.holder !== r.holder.id && c.held);
    lines.push(`holder: ${r.holder.id} (${r.holder.how})${others.length ? `; also armed: ${formatCandidates(others)}` : ''}`);
  }
  for (const p of r.poses) {
    if (!p.found) {
      lines.push(`  aim ${p.deg}: not measured: ${p.reason}`);
      continue;
    }
    const miss = p.grade.checks.filter((c) => !c.ok).map((c) => c.label);
    lines.push(`  aim ${p.deg}: ${holdCaption(p).replace('\n', '; ').replace(/^aim [^:]+: /, '')}; hand axis vs grip ${dg(p.handAxisVsGrip)}${miss.length ? `  -> FAIL ${miss.join(', ')}` : '  -> ok'}`);
  }
  for (const f of r.fixes ?? []) lines.push(`fix: ${f}`);
  const first = r.poses.find((p) => p.found);
  if (first) {
    // a found readout is measureHold's, which always sets estimated (hold-probe.page.mjs:395)
    const est = Object.entries(first.estimated!).filter(([, v]) => v).map(([k]) => k);
    const seen = first.emptyNodes?.length ? ` (empty nodes beside it: ${first.emptyNodes.join(', ')})` : '';
    if (est.length) lines.push(`note: no ${est.join(', ')} marker node on the held model${seen}: ${est.join(' and ')} estimated from its shape (the bore along its longest axis, the grip the narrower end below it); empty nodes named grip (its +Y up the grip), muzzle and support (or fore) beside the mesh are read instead`);
    if (first.muzzleMarkerToFront !== null) lines.push(`note: the muzzle marker sits ${cm(first.muzzleMarkerToFront)} from the model's front`);
  }
  lines.push('note: the muzzle angle passes by construction when the weapon is posed on the aim line apart from the hand: the hand metrics are the proof');
  if (first && !r.poses.some((p) => typeof p.muzzleOff === 'number')) lines.push('note: the muzzle offset was not measured: pass --aim-origin x,y,z (where the game\'s shots start) or a kit state path to it (--aim-origin game.player.aimOrigin), or publish game.holds = { "<holder>:<held>": { "aimOrigin": [x, y, z] } } in the kit state');
  for (const n of r.notes) lines.push(`note: ${n}`);
  if (r.sheet) lines.push(`tiles: ${rel(r.sheet)}`);
  lines.push(`report: ${rel(path.join(r.outDir, 'report.json'))}`);
  return lines.join('\n');
}

/** @param ctx */
export async function run({ argv, flags, cwd, stderr, env, deps }: CommandContext & { env?: Record<string, string | undefined>; deps?: { resolvePlaywright?: HoldCheckOptions['resolvePlaywright']; browserWait?: HoldCheckOptions['browserWait'] } }) {
  const [sub, ...extra] = argv;
  if (sub !== 'check') usage(`pixelriver hold needs a subcommand: check${sub ? ` (got "${String(sub).slice(0, 40)}")` : ''}`);
  if (extra.length) usage(`pixelriver hold check takes no positional arguments (got "${String(extra[0]).slice(0, 40)}"): the game folder goes in --dir`);
  for (const k of Object.keys(flags)) if (!ALLOWED.includes(k)) usage(`pixelriver hold check takes ${ALLOWED.filter((f) => !['json', 'cwd', 'help'].includes(f)).map((f) => `--${f}`).join(', ')} (got --${k})`);
  for (const k of HOLD_BOOLEANS) if (flags[k] !== undefined && typeof flags[k] !== 'boolean') usage(`--${k} takes no value`);
  const target = targetFlags(flags);
  if (target.prod) usage('pixelriver hold check needs the playtest kit: --prod is not allowed');
  const anglesText = str(flags, 'angles');
  const angles = anglesText === undefined ? undefined : anglesText.split(',').map((s) => s.trim()).filter(Boolean).map((s) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s) : usage(`--angles takes degrees separated by commas (got "${s}")`)));
  if (angles && !angles.length) usage('--angles needs at least one angle');
  const hand = str(flags, 'hand');
  if (hand !== undefined && hand !== 'right' && hand !== 'left') usage('--hand is right or left');
  for (const k of ['holder', 'held']) {
    const v = str(flags, k);
    if (v !== undefined) {
      try {
        new RegExp(v, 'i');
      } catch {
        usage(`--${k} is a rig id or a regular expression (got "${v}")`);
      }
    }
  }
  const holderAt = str(flags, 'holder-at');
  const aimOrigin = str(flags, 'aim-origin');
  const r = await holdCheck({
    cwd,
    ...(env ? { env } : {}),
    ...target,
    state: str(flags, 'state'),
    script: str(flags, 'script'),
    aim: str(flags, 'aim'),
    param: str(flags, 'param'),
    angles,
    ticks: intFlag(flags, 'ticks', 1, 600, HOLD_TICKS),
    holder: str(flags, 'holder'),
    ...(holderAt !== undefined ? { holderAt: parsePointFlag(holderAt, 'holder-at') } : {}),
    ...(aimOrigin !== undefined ? { aimOrigin: parsePointFlag(aimOrigin, 'aim-origin') } : {}),
    held: str(flags, 'held'),
    hand,
    hands: intFlag(flags, 'hands', 1, 2, undefined),
    tolerances: flags.tolerance !== undefined ? parseTolerances(str(flags, 'tolerance')) : {},
    seed: intFlag(flags, 'seed', 0, 0xffffffff, undefined),
    loadMs: intFlag(flags, 'load-ms', 0, 300_000, undefined),
    gpu: flags.gpu === true ? true : undefined,
    // its wait for the game's other browser runs (probe-page.mts openProbeRun) says so on stderr
    say: (line) => stderr?.write(`${line}\n`),
    ...(deps?.resolvePlaywright ? { resolvePlaywright: deps.resolvePlaywright } : {}),
    ...(deps?.browserWait ? { browserWait: deps.browserWait } : {}),
  });
  return { data: r, text: formatHoldCheck(r, cwd), exitCode: r.ok ? 0 : 1 };
}
