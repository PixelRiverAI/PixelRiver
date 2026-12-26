// The rig check (a candy-wrapped arm, a hunched torso, sliding feet). It reads bones, not
// pixels, from the three probe (three-probe.mts) over a run: each skinned rig's limb twist about the bone's own axis
// against the bind pose (from the inverse bind matrices) and how much of it the mixer's own pose carries, spine/neck/
// head bends and knees or elbows bent backwards, the torso lean the layers add past the clip and a head cranked back
// against it, the final rotation against the playing clip (a procedural layer overriding it), how fast planted feet
// slide, and the rate looping clips play at. At the worst sampled pose of the rig the camera follows and of one rig per
// distinct finding it renders a lit and a grey close-up with the body filling at least 60% of the frame height. A
// scenario run prints the one `rig:` line; `pixelriver rig check` runs a setup and a script, samples frame by frame and
// writes .pixelriver/rig/<time>/report.json with the close-ups.
import path from 'node:path';
import type { Page } from 'playwright';
import { errorMessage, isRecord } from './guards.mts';
import { capped, NOT_DRAWN, slugOf, writeDataUrl } from './three-probe.mts';
import type { RigCloseupShot, RigEntry, RigJoint, RigSummary, RigWorstAt } from './three-probe.mts';
import { count as countOf } from './output.mts';
import { animEndProbe, animWatchInstall, rigCloseupProbe } from './rig-probe.page.mjs';
import type { AnimWatch } from './rig-probe.page.mjs';

export { animEndProbe };
export type { AnimWatch };

/**
 * Warn limits (degrees, m/s, playback rate). Calibrated on a twisted arm at 147 against a sound one at <= 49,
 * and on the lean and crank of a hunched build against a fixed one.
 */
export const RIG_LIMITS = Object.freeze({ twist: 90, spine: 35, neck: 60, head: 60, override: 90, lean: 15, crank: 10, footSlide: 0.15, rateMin: 0.6, rateMax: 1.6 });
/** Samples a loop needs before its median rate is graded (a start-up ramp alone is not a finding). */
export const RATE_SAMPLES = 10;
/** Frames sampled one at a time after the setup and steps (foot slide needs consecutive frames). */
export const RIG_FRAMES = 90;
/** At most this many rigs get close-ups in one run (the followed rig first, then one per distinct finding). */
export const MAX_CLOSEUPS = 4;
/** The body's share of the close-up's height the framing aims for (the check is >= 60%). */
export const CLOSEUP_FILL = 0.75;
/** Caps on the page calls of a rig read (a stalled game step holds the page: the run must still end). */
export const RIG_READ_MS = 3000;
export const CLOSEUP_MS = 10_000;

/** The warn limits by name, as a run may override them. */
export type RigLimits = Record<keyof typeof RIG_LIMITS, number>;
/** Where a sample was taken: a frame number or a time. */
type RigAt = { frame?: unknown; t?: unknown } | null | undefined;
/** How many samples went over the limit, of how many. */
type RigSamples = { over?: unknown; n?: unknown };
/** One finding of a rig. */
export type RigFinding = { level: 'warning'; code: string; bone?: string; clip?: string | null; state?: string; value: number | null; limit: number | number[]; short: string; message: string };
/** The close-up files of a rig and how they were framed. */
export type RigCloseup = { files: string[]; share: number | null; at: RigWorstAt | null; error?: string; greyError?: string };
/** A rig with its findings and, once taken, its close-up. */
export type RigFlag = { id: string; rig: RigEntry; findings: RigFinding[]; closeup?: RigCloseup | null };
/** What readRig returns. */
export type RigReport = { summary: RigSummary | null; rigs: RigFlag[]; warnings: number; line?: string | null; error?: string };

// a measure of the probe's summary, not checked here: Math.round coerces it, so a null one shows as 0 deg
const deg = (v: number | null | undefined) => `${Math.round(v as number)} deg`;

/**
 * The file-name prefix of a kit run's rig close-ups: the run's shot prefix ("core-loop-", "core-loop-r2-") and its size
 * or GPU suffix ("-phone-portrait", "-gpu-retake") joined by single dashes, so a close-up is
 * core-loop-phone-portrait-rig-char1-lit.png.
 */
export function closeupPrefix(prefix = '', suffix = '') {
  const parts = [prefix, suffix].map((x) => String(x ?? '').replace(/^-+|-+$/g, '')).filter(Boolean);
  return parts.length ? `${parts.join('-')}-` : '';
}
const share = (e: RigSamples) => (Number.isInteger(e?.over) && Number.isInteger(e?.n) ? `, over the limit in ${e.over} of ${e.n} samples` : '');
const at = (a: RigAt) => (a?.frame !== null && a?.frame !== undefined ? ` at frame ${a.frame}` : a?.t !== null && a?.t !== undefined ? ` at t ${a.t} s` : '');

/**
 * The findings of one rig from the probe's summary: warnings with a code, the value, the limit and the fix.
 * @param rig one entry of `summary.rigs`
 */
export function rigFindings(rig: RigEntry, limits: Partial<RigLimits> = {}): RigFinding[] {
  const L = { ...RIG_LIMITS, ...limits };
  const out: RigFinding[] = [];
  // every `deg` of the summary is r1 of a running maximum, which bump sets from a number (three-probe.page.mjs:631,
  // :1087 and :1092), and r1 gives null only for null or undefined: the `!`s on them below rest on that
  for (const t of rig.twist ?? []) {
    if (!(t.deg! > L.twist)) continue;
    // the mixer's own pose at that sample already rolls the bone past the limit: the clip carries the twist
    const fromClip = typeof t.clipDeg === 'number' && t.clipDeg > L.twist && Boolean(t.clip);
    const clipSays = typeof t.clipDeg === 'number' && t.clip ? ` while the clip "${t.clip}" alone rolls it ${deg(t.clipDeg)}` : '';
    out.push({
      level: 'warning',
      code: 'rig-twist',
      bone: t.bone,
      ...(fromClip ? { clip: t.clip } : {}),
      value: t.deg,
      limit: L.twist,
      short: `${t.bone} twist ${deg(t.deg)} (${L.twist})${fromClip ? ` in clip ${t.clip}` : ''}`,
      message: fromClip
        ? `${t.bone} twisted ${deg(t.deg)} about its own axis from the bind pose (limit ${L.twist})${at(t.at)}${share(t)}: the clip "${t.clip}" itself rolls it ${deg(t.clipDeg)} (no layer needed), so the skin candy-wraps. Fix or replace the clip: re-export it with the roll kept under about 60 deg (or on twist bones), or retarget it to this rig`
        : `${t.bone} twisted ${deg(t.deg)} about its own axis from the bind pose (limit ${L.twist})${at(t.at)}${share(t)}${clipSays}: an IK or aim layer swung it without keeping its roll, so the skin candy-wraps (a flat pale sheet across the shoulder reads as a rim light). Keep the clip's twist (split the change into swing and twist and keep the twist under about 60 deg), or add twist bones`,
    });
  }
  for (const b of rig.bend ?? []) {
    // a bend maximum carries its joint's kind, head, neck or spine (three-probe.page.mjs:894, bump(rec.bend, ..., j.kind))
    const limit = L[b.kind as RigJoint['kind']] ?? L.spine;
    if (!(b.deg! > limit)) continue;
    out.push({
      level: 'warning', code: 'rig-bend', bone: b.bone, value: b.deg, limit, short: `${b.bone} bend ${deg(b.deg)} (${limit})`,
      message: `${b.bone} (${b.kind}) bent ${deg(b.deg)} from the bind pose (limit ${limit})${at(b.at)}: the bend kinks at one joint; spread a lean over every spine bone`,
    });
  }
  const lean = rig.lean;
  if (lean && lean.deg! > L.lean) {
    out.push({
      level: 'warning',
      code: 'rig-lean',
      ...(lean.clip ? { clip: lean.clip } : {}),
      value: lean.deg,
      limit: L.lean,
      short: `chest pitched ${deg(lean.deg)} past clip ${lean.clip ?? '?'} (${L.lean})`,
      message: `the layers pitch the chest ${deg(lean.deg)} past the clip "${lean.clip ?? '?'}" (the chest ${deg(lean.chest)} from vertical, the clip ${deg(lean.clipChest)}; hips to neck ${deg(lean.torso)}, the clip ${deg(lean.clipTorso)}; limit ${L.lean})${at(lean.at)}${share(lean)}: an aim or stalk layer curls the upper spine on top of a clip that already poses it, so the body hunches; take the lean from the clip (a crouched or aiming clip) or cap the layers' pitch on the spine`,
    });
  }
  const crank = rig.crank;
  if (crank && crank.deg! > L.crank) {
    out.push({
      level: 'warning',
      code: 'rig-crank',
      bone: 'head',
      value: crank.deg,
      limit: L.crank,
      short: `head cranked back ${deg(crank.back)} against ${deg(crank.lean)} of chest pitch (${L.crank})`,
      message: `the head turns back ${deg(crank.back)} against the chest's ${deg(crank.lean)} of layer pitch, ${deg(crank.deg)} more than the chest pitched (limit ${L.crank})${at(crank.at)}${share(crank)}: a look layer cranks the neck back up while the spine pitches forward; let the look layer turn the head back no more than the aim layer pitched the chest (or drop both)`,
    });
  }
  for (const b of rig.backwards ?? []) {
    out.push({
      level: 'warning', code: 'rig-backwards', bone: b.bone, value: b.deg, limit: 0, short: `${b.bone} bent backwards ${deg(b.deg)}`,
      message: `${b.bone} (${b.kind === 'knee' ? 'a knee' : 'an elbow'}) bent ${deg(b.deg)} the wrong way${at(b.at)}: an IK pole or a target behind the joint flipped it; give the IK a pole in front of the ${b.kind}`,
    });
  }
  for (const o of rig.override ?? []) {
    if (!(o.deg! > L.override)) continue;
    out.push({
      level: 'warning', code: 'rig-override', bone: o.bone, clip: o.kind, value: o.deg, limit: L.override, short: `${o.bone} ${deg(o.deg)} off clip ${o.kind ?? '?'} (${L.override})`,
      message: `${o.bone} ends ${deg(o.deg)} from what the playing clip "${o.kind ?? '?'}" poses (limit ${L.override})${at(o.at)}${share(o)}: a procedural layer overrides the clip instead of adding to it; layer on the clip's pose, or pick a clip already close to the pose`,
    });
  }
  for (const r of rig.rates ?? []) {
    // a rate's max is r2 of a number (three-probe.page.mjs:748, :752 and :1113): never null
    const med = r.median ?? r.max!;
    if (!(r.samples >= RATE_SAMPLES && (med > L.rateMax || med < L.rateMin))) continue;
    const fast = med > L.rateMax;
    out.push({
      level: 'warning', code: 'rig-rate', clip: r.clip, value: med, limit: [L.rateMin, L.rateMax], short: `${r.clip} at ${med}x (${L.rateMin}-${L.rateMax})`,
      message: `"${r.clip}" loops at ${r.median}x (median; ${r.min}-${r.max}x, ${Math.round((100 * r.outside) / r.samples)}% of ${r.samples} samples outside 0.6-1.6x; band ${L.rateMin}-${L.rateMax}x): ${fast ? 'a clip fast-forwarded to cover the speed reads as frantic legs' : 'a clip slowed this far reads as wading'}; switch clips by speed band (walk, jog, run) and keep the rate within 0.8-1.25x`,
    });
  }
  // a body that is down (knocked out, dying) is not walking: its feet are not graded
  // a foot summary is only made from 6 or more speeds, so its slide (their quantile) is never null (three-probe.page.mjs:1052)
  if (rig.feet && rig.feet.slide! > L.footSlide && !rig.down) {
    const stances = Number.isInteger(rig.feet.stances) ? ` over ${countOf(rig.feet.stances!, 'stance')}` : '';
    out.push({
      level: 'warning', code: 'rig-foot-slide', value: rig.feet.slide, limit: L.footSlide, short: `feet slide ${rig.feet.slide} m/s (${L.footSlide})`,
      message: `planted feet slide at ${rig.feet.slide} m/s (median of ${rig.feet.pairs} planted frame pairs${stances}, p90 ${rig.feet.p90}, ${rig.feet.mode === 'standing' ? 'the body standing' : `the body moving at ${rig.feet.body ?? '?'} m/s`}; limit ${L.footSlide}): match the clip rate to the ground speed (rate = speed / the clip's own speed, inside its band), and re-solve leg IK only to the clip's own foot contacts`,
    });
  }
  // every finding's value is one of the measures above, none of them null
  return out.sort((a, b) => Number(b.code === 'rig-twist') - Number(a.code === 'rig-twist') || b.value! - a.value!);
}

/** A rig's display name: its id and where it stands (several guards in one game share one name). */
export const rigName = (rig: RigEntry) => `${rig.id}${rig.pos ? ` (x ${rig.pos[0]}${rig.followed ? ', followed' : ''})` : rig.followed ? ' (followed)' : ''}`;

/** What a rig's findings say, without the numbers: rigs alike (seven guards in one clip) share it. */
export const findingKey = (findings: RigFinding[]) => findings.map((f) => `${f.code}:${f.bone ?? ''}:${f.clip ?? ''}`).sort().join('|');

/**
 * The flagged rigs grouped by what their findings say (the followed rig's group first, then the larger and worse).
 */
export function groupFlagged(rigs: RigFlag[]) {
  const groups = new Map<string, RigFlag[]>();
  for (const r of rigs) {
    if (!r.findings.length) continue;
    const k = findingKey(r.findings);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const score = (g: RigFlag[]) => Math.max(...g.map((r) => r.rig.worst?.score ?? 0));
  return [...groups.values()].sort((a, b) => Number(b.some((r) => r.rig.followed)) - Number(a.some((r) => r.rig.followed)) || b.length - a.length || score(b) - score(a));
}

/**
 * The one `rig:` line a scenario run prints (null when the probe saw no skinned rig: not three.js, or none on screen).
 * Rigs whose findings say the same (seven guards in one knocked-out clip) share one entry.
 * @param report the result of readRig
 */
export function formatRigLine(report: RigReport | null) {
  if (!report?.summary || !report.rigs?.length) return null;
  const groups = groupFlagged(report.rigs);
  const flagged = groups.reduce((n, g) => n + g.length, 0);
  const clean = report.rigs.length - flagged;
  if (!flagged) return `rig: ${countOf(report.rigs.length, 'rig')} clean over ${report.summary.samples} samples (twist, bends, lean, clip override, foot slide, loop rate)`;
  const shots = (g: RigFlag[]) => {
    const files = g.flatMap((r) => r.closeup?.files ?? []);
    return files.length ? ` [${files.map((f) => path.basename(f)).join(', ')}]` : '';
  };
  const who = (g: RigFlag[]) => (g.length === 1 ? rigName(g[0].rig) : `${g.length} rigs alike (${g.slice(0, 2).map((r) => rigName(r.rig)).join(', ')}${g.length > 2 ? ', ...' : ''})`);
  const parts = groups.slice(0, 3).map((g) => {
    const f = g[0].findings;
    return `${who(g)}: ${f.slice(0, 4).map((x) => x.short).join(', ')}${f.length > 4 ? `, +${f.length - 4}` : ''}${shots(g)}`;
  });
  const rest = groups.slice(3).reduce((n, g) => n + g.length, 0);
  return `rig: WARN ${parts.join('; ')}${rest ? `; ${rest} more flagged` : ''}${clean ? `; ${clean} clean` : ''}`;
}

/**
 * The compact record a scenario result keeps (`outcome.rig` in runScenario): the line, the warning count and, per
 * flagged rig, its findings and close-ups. null without the probe or a skinned rig.
 */
export function rigRecord(report: RigReport | null | undefined) {
  if (!report || !report.rigs?.length) return null;
  const flagged = report.rigs.filter((r) => r.findings.length);
  return {
    line: report.line,
    warnings: report.warnings,
    samples: report.summary?.samples ?? 0,
    rigs: flagged.map((r) => ({ id: r.id, findings: r.findings.map(({ code, bone, clip, value, limit, short }) => ({ code, ...(bone ? { bone } : {}), ...(clip ? { clip } : {}), value, limit, short })), closeup: r.closeup })),
  };
}

/** One scenario result as the gate reads it: its name and rig record. */
export type GateResult = { name?: unknown; rig?: { warnings?: unknown; line?: unknown } | null };
/** The rig warnings of a scenario run's results (each result's `rig` record), for the gate's checks.jsonl. */
export function rigGateWarnings(results: Array<GateResult | null | undefined> | null | undefined) {
  return (results ?? []).filter((x) => x?.rig?.warnings).map((x) => ({ scenario: x!.name, line: x!.rig!.line }));
}

const TIMED_OUT = Object.freeze({ timedOut: true });
/** Whether a capped page call gave TIMED_OUT (the page did not answer). */
const isTimedOut = (v: unknown): v is typeof TIMED_OUT => v === TIMED_OUT;
/** A close-up's answer once it is not TIMED_OUT: the probe's shot, the error its page call failed with, or null. */
type Shot = RigCloseupShot | null;

/** The summary as read from the page: null without the probe or three.js, TIMED_OUT when the page did not answer. */
export async function readRigSummary(page: Pick<Page, 'evaluate'>, timeoutMs = RIG_READ_MS) {
  return capped(page.evaluate(() => (window.__pixelriverThree && window.__pixelriverThree.rig ? window.__pixelriverThree.rig.summary() : null)).catch(() => null), timeoutMs, TIMED_OUT);
}

/**
 * Which rigs get close-ups: the followed rig (when flagged, or any with `all`) first, then the worst rig of each
 * distinct finding (every rig with `all`), up to `max`. Rigs alike share one pair of close-ups.
 */
export function pickCloseups(rigs: RigFlag[], { all = false, max = MAX_CLOSEUPS }: { all?: boolean; max?: number } = {}) {
  const pool = rigs.filter((r) => all || r.findings.length);
  const out: RigFlag[] = [];
  const followed = pool.find((r) => r.rig.followed);
  if (followed) out.push(followed);
  const seen = new Set(followed ? [findingKey(followed.findings)] : []);
  const rest = pool.filter((r) => r !== followed).sort((a, b) => (b.rig.worst?.score ?? 0) - (a.rig.worst?.score ?? 0));
  for (const r of rest) {
    const k = findingKey(r.findings);
    if (seen.has(k) && !all) continue;
    seen.add(k);
    out.push(r);
  }
  return out.slice(0, max);
}

/**
 * Read the probe's rig summary from a page, grade it and (with `outDir`) write lit and grey close-ups (pickCloseups) at
 * each one's worst sampled pose: `<prefix>rig-<id>-lit.png` and `-grey.png`. For a kit run's end (runScenario) and for
 * `pixelriver rig check`. Never throws and never waits on a stalled page past its caps (`timeoutMs` for the read,
 * `closeupMs` per close-up, the rest skipped after one times out): a page without the probe gives null; a page that does
 * not answer gives { error } with no rigs.
 */
export async function readRig(page: Pick<Page, 'evaluate'>, { outDir, prefix = '', closeups = true, limits = {}, maxCloseups = MAX_CLOSEUPS, timeoutMs = RIG_READ_MS, closeupMs = CLOSEUP_MS }: { outDir?: string; prefix?: string; closeups?: boolean | 'all'; limits?: Partial<RigLimits>; maxCloseups?: number; timeoutMs?: number; closeupMs?: number } = {}) {
  const summary = await readRigSummary(page, timeoutMs);
  if (isTimedOut(summary)) return { summary: null, rigs: [], warnings: 0, line: null, error: `the page did not answer the rig read within ${Math.round(timeoutMs / 100) / 10} s (a game step still running): the rigs were not read` };
  if (!summary) return null;
  const rigs = (summary as RigSummary).rigs.map((rig) => ({ id: rig.id, rig, findings: rigFindings(rig, limits), closeup: null }));
  const report: RigReport = { summary, rigs, warnings: rigs.reduce((n, r) => n + r.findings.length, 0) };
  report.line = formatRigLine(report);
  if (outDir && closeups) await takeRigCloseups(page, report, { outDir, prefix, all: closeups === 'all', max: maxCloseups, closeupMs });
  return report;
}

/**
 * The close-ups of a report readRig made without them (`closeups: false`): pickCloseups' rigs get their `closeup`, a
 * close-up that times out sets `report.error` and skips the rest, and `report.line` names the files. `pixelriver rig check`
 * reads first and takes them only while the page is still the check's own document. Never throws.
 * @returns the files written
 */
export async function takeRigCloseups(page: Pick<Page, 'evaluate'>, report: RigReport, { outDir, prefix = '', all = false, max = MAX_CLOSEUPS, closeupMs = CLOSEUP_MS }: { outDir?: string; prefix?: string; all?: boolean; max?: number; closeupMs?: number } = {}): Promise<string[]> {
  const written: string[] = [];
  if (!outDir || !report?.rigs?.length) return written;
  for (const r of pickCloseups(report.rigs, { all, max })) {
    const shot = await capped(
      Promise.resolve()
        .then(() => page.evaluate(rigCloseupProbe, [r.id, CLOSEUP_FILL] as const))
        .catch((err: unknown) => ({ error: String(errorMessage(err) ?? err).split('\n')[0] })),
      closeupMs,
      TIMED_OUT,
    );
    if (shot === TIMED_OUT) {
      report.error = `a close-up did not render within ${Math.round(closeupMs / 1000)} s: the rest were skipped`;
      r.closeup = { files: [], share: null, at: null, error: 'timed out' };
      break;
    }
    if ((shot as Shot)?.drawn === false) {
      r.closeup = { files: [], share: (shot as RigCloseupShot).share ?? null, at: (shot as RigCloseupShot).at ?? null, error: NOT_DRAWN };
      continue;
    }
    const files: string[] = [];
    const base = `${prefix}rig-${slugOf(r.id)}`;
    if ((shot as Shot)?.lit && writeDataUrl(path.join(outDir, `${base}-lit.png`), (shot as RigCloseupShot).lit)) files.push(path.join(outDir, `${base}-lit.png`));
    if ((shot as Shot)?.grey && writeDataUrl(path.join(outDir, `${base}-grey.png`), (shot as RigCloseupShot).grey)) files.push(path.join(outDir, `${base}-grey.png`));
    written.push(...files);
    r.closeup = { files, share: (shot as Shot)?.share ?? null, at: (shot as Shot)?.at ?? null, ...((shot as Shot)?.error ? { error: (shot as RigCloseupShot).error } : {}), ...((shot as Shot)?.greyError ? { greyError: (shot as RigCloseupShot).greyError } : {}) };
  }
  report.line = formatRigLine(report);
  return written;
}

/**
 * The init script of `rig check --anim <id>` (animWatchInstall): installed after the three probe, it counts which state
 * of the character `id` played which clip, from the playtest state's game.anim[id] after each mixer update.
 */
export const animWatchScript = (id: string) => `(${animWatchInstall.toString()})(window, ${JSON.stringify(id)});`;

/** The animator's report at the end of a check (game.anim[id]), as far as the judge reads it. */
export type AnimEnd = { state: string; clip: string; ended: boolean; entered: Record<string, number> };
/** One reason `rig check --anim` fails: its code, the state it is about, and the sentence. */
export type AnimFailure = { code: string; state?: string; message: string };
/** What judgeAnim gives: the animator as read, each state's clips as seen, and why it fails. */
export type AnimJudgement = { id: string; end: AnimEnd | null; states: Record<string, string[]>; unseen: string[]; down: string[]; failed: AnimFailure[] };

/** The animator's report as the game wrote it, read only as far as its state, clip, ended flag and entered counts. */
function animEnd(value: unknown): AnimEnd | null {
  if (!isRecord(value) || typeof value.state !== 'string' || typeof value.clip !== 'string') return null;
  const entered: Record<string, number> = {};
  if (isRecord(value.entered)) for (const [k, n] of Object.entries(value.entered)) if (typeof n === 'number' && Number.isFinite(n)) entered[k] = n;
  return { state: value.state, clip: value.clip, ended: value.ended === true, entered };
}

/**
 * Judge the character `id` of `rig check --anim` from its report at the end (`end`, game.anim[id] as the page gave it),
 * the watch's record of which state played which clip, and the page's errors. It fails when the game reports no such
 * character (anim-missing), for each state of its file never entered (anim-state-unseen: the entered counts at the end)
 * and for each anim-* error the runtime threw in the page (`pageErrors`: the page's uncaught errors and those the kit
 * caught from the game's steps). It changes `report` in place: each finding on a clip names
 * the state that played it, and a rig that plays this character's clips while its state has ended (a one-shot that
 * stays: knocked out, dead) is down, so its feet are not graded.
 */
export function judgeAnim(id: string, end: unknown, watch: AnimWatch | null, pageErrors: readonly unknown[], report: RigReport | null): AnimJudgement {
  const a = animEnd(end);
  const failed: AnimFailure[] = [];
  if (!a) failed.push({ code: 'anim-missing', message: `the game reports no animated character "${id}": its playtest state() has no game.anim.${id} with a state and a clip (report the animator's state() there: anim: { ${id}: animator.state() })` });
  const unseen = a ? Object.keys(a.entered).filter((k) => !(a.entered[k] > 0)) : [];
  for (const s of unseen) failed.push({ code: 'anim-state-unseen', state: s, message: `the state "${s}" of "${id}" was never entered during the check: add the steps that reach it to --script, or drop the state` });
  const thrown = new Set<string>();
  for (const e of pageErrors) {
    const text = String(isRecord(e) && typeof e.message === 'string' ? e.message : e);
    const code = /\b(anim-[a-z]+(?:-[a-z]+)*)\b/.exec(text)?.[1];
    if (!code || thrown.has(code)) continue;
    thrown.add(code);
    failed.push({ code, message: `the animation runtime threw in the page: ${text.split('\n').slice(0, 2).join(' ').slice(0, 300)}` });
  }
  // the states each clip played in, as the watch saw them
  const pairs = watch?.pairs ?? {};
  const states: Record<string, string[]> = {};
  for (const [clip, by] of Object.entries(pairs)) states[clip] = Object.keys(by).sort((x, y) => by[y] - by[x]);
  const own = new Set(Object.keys(states));
  const down: string[] = [];
  if (report) {
    const mine = report.rigs.filter((r) => r.rig.clip !== null && own.has(String(r.rig.clip)));
    const rigs = mine.length ? mine : report.rigs.length === 1 ? report.rigs : [];
    for (const r of report.rigs) {
      for (const f of r.findings) {
        const played = f.clip ? states[f.clip] : undefined;
        if (!played?.length) continue;
        f.state = played.join('/');
        f.short = `${f.short} in state ${f.state}`;
        f.message = `${f.message} (state "${f.state}" of "${id}")`;
      }
    }
    if (a?.ended) {
      for (const r of rigs) {
        r.findings = r.findings.filter((f) => f.code !== 'rig-foot-slide');
        r.rig.down ??= `the state "${a.state}" of "${id}" has ended`;
        down.push(r.id);
      }
    }
    report.warnings = report.rigs.reduce((n, r) => n + r.findings.length, 0);
    report.line = formatRigLine(report);
  }
  return { id, end: a, states, unseen, down, failed };
}
