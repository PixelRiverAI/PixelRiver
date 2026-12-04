// Holding graded (the failure it catches: a gun posed on the aim line beside an open hand). A hold readout is measured
// from the posed hand-mesh vertices and the held mesh (hold-probe.mts measureHold). The game's own game.holds only
// lends what the probe cannot see (where shots start: aimOrigin, aimDir) and is graded only when the probe measured
// nothing; its numbers never replace a measure. Each metric has a tolerance; an unmeasured hold never passes. Pure
// functions: the hold check, the scenario expect `holds` and the tests agree.
//   gripToPalm   the grip's centroid to the main hand's vertex centroid (m)
//   palmVsGrip   the grip axis against the hand's knuckle line (its middle principal axis in the bind pose, carried by
//                the hand bone): a hand wrapped on a grip has the grip running across the palm, 0 deg (0-90)
//   muzzleAngle  the bore against the aim direction (deg), and muzzleOff the muzzle point off the aim ray (m): both pass
//                by construction when the weapon is posed on the aim line apart from the hand, so they prove nothing alone
//   supportGap   the support palm to its target (a `support` marker, the grip of a short weapon, else the nearest
//                point of the held mesh) when the hold is two-handed (m)
//   inside       the share of each hand's vertices inside the held mesh (a ray-parity test, majority of three axes);
//                `box` (inside its bounding box) is reported beside it, never graded: fingers in a trigger guard are in
//                the box and outside the mesh
//   handAxisVsGrip  reported, not graded: the wrist-to-fingers axis against the grip's down axis (a simpler
//                measure: 41-74 deg on a bad hold); a closed fist on a grip reads 70-90 there, so it cannot tell good from bad

import { count } from './output.mts';
import { field, isRecord } from './guards.mts';
import type { HoldCandidate, HoldReadout } from './hold-probe.page.mjs';
export const HOLD_TOLERANCES = Object.freeze({ gripToPalm: 0.025, palmVsGrip: 25, muzzleAngle: 3, muzzleOff: 0.04, supportGap: 0.06, inside: 0.05 });

/** The tolerance names (the keys of HOLD_TOLERANCES). */
export type HoldToleranceKey = keyof typeof HOLD_TOLERANCES;
/** Every tolerance, as a grade uses them. */
export type HoldTolerances = Record<HoldToleranceKey, number>;
/** A scenario's or a caller's own tolerances: any of them. */
export type HoldTolerancesPartial = Partial<HoldTolerances>;

// the readout as measureHold makes it (hold-probe.page.mjs, page code): its types live in hold-probe.page.d.mts
export type { HoldCandidate, HoldInside, HoldReadout } from './hold-probe.page.mjs';
/** An entry of game.holds with its string id. */
export type GameHold = HoldReadout & { id: string };

/** One graded metric of a hold. */
export type HoldCheck = { metric: string; label: string; value: number; limit: number; ok: boolean; text: string };

type HoldMetric = { label: string; unit: string; scale: number } & ({ key: 'gripToPalm' | 'palmVsGrip' | 'muzzleAngle' | 'muzzleOff' | 'supportGap'; tol?: undefined } | { key: 'insideMain' | 'insideSupport'; tol: 'inside' });

const METRICS: ReadonlyArray<HoldMetric> = Object.freeze([
  { key: 'gripToPalm', label: 'grip-palm', unit: 'cm', scale: 100 },
  { key: 'palmVsGrip', label: 'palm vs grip', unit: 'deg', scale: 1 },
  { key: 'muzzleAngle', label: 'muzzle angle', unit: 'deg', scale: 1 },
  { key: 'muzzleOff', label: 'muzzle off the aim ray', unit: 'cm', scale: 100 },
  { key: 'supportGap', label: 'support gap', unit: 'cm', scale: 100 },
  { key: 'insideMain', label: 'main hand inside', unit: '%', scale: 100, tol: 'inside' },
  { key: 'insideSupport', label: 'support hand inside', unit: '%', scale: 100, tol: 'inside' },
]);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fmt = (m: HoldMetric, v: number) => `${Math.round(v * m.scale * 10) / 10}${m.unit === '%' ? '%' : ` ${m.unit}`}`;

/** The graded values of a readout (a probe readout or one entry of game.holds), keyed like METRICS. */
export function holdValues(r: HoldReadout | null | undefined) {
  return {
    gripToPalm: num(r?.gripToPalm),
    palmVsGrip: num(r?.palmVsGrip),
    muzzleAngle: num(r?.muzzleAngle),
    muzzleOff: num(r?.muzzleOff),
    supportGap: r?.twoHanded === false ? null : num(r?.supportGap),
    insideMain: num(field(r?.inside?.main, 'mesh') ?? r?.insideMain ?? r?.inside?.main),
    insideSupport: num(field(r?.inside?.support, 'mesh') ?? r?.insideSupport ?? r?.inside?.support),
  };
}

/**
 * Grade one readout. A metric the readout does not carry is skipped, except grip-palm and palm vs grip: a hold without
 * them is unmeasured (never a pass).
 */
export function gradeHold(readout: HoldReadout | null | undefined, tolerances: HoldTolerancesPartial = {}): { ok: boolean; unmeasured?: string; checks: HoldCheck[] } {
  const tol = { ...HOLD_TOLERANCES, ...tolerances };
  if (!readout || readout.found === false) return { ok: false, unmeasured: readout?.reason ?? 'not measured', checks: [] };
  const v = holdValues(readout);
  if (v.gripToPalm === null || v.palmVsGrip === null) return { ok: false, unmeasured: 'no grip-to-palm or palm-vs-grip value', checks: [] };
  const checks: HoldCheck[] = [];
  for (const m of METRICS) {
    const value = v[m.key];
    if (value === null) continue;
    const limit = tol[m.tol ?? m.key];
    checks.push({ metric: m.key, label: m.label, value, limit, ok: value <= limit, text: `${m.label} ${fmt(m, value)} (<= ${fmt(m, limit)})` });
  }
  return { ok: checks.every((c) => c.ok), checks };
}

/**
 * A sweep of readouts (one per aim pose) summarized: per metric the range and how many poses miss.
 */
export function summarizeHolds(readouts: HoldReadout[], tolerances: HoldTolerancesPartial = {}) {
  const tol = { ...HOLD_TOLERANCES, ...tolerances };
  const graded = readouts.map((r) => ({ r, g: gradeHold(r, tol) }));
  const measured = graded.filter((x) => !x.g.unmeasured);
  const metrics = [];
  for (const m of METRICS) {
    // filter(Boolean) drops the undefined of a metric a pose did not grade
    const vals = measured.map((x) => x.g.checks.find((c) => c.metric === m.key)).filter(Boolean) as HoldCheck[];
    if (!vals.length) continue;
    const lo = Math.min(...vals.map((c) => c.value));
    const hi = Math.max(...vals.map((c) => c.value));
    const limit = tol[m.tol ?? m.key];
    metrics.push({ metric: m.key, label: m.label, min: lo, max: hi, limit, misses: vals.filter((c) => !c.ok).length, poses: vals.length, range: lo === hi ? fmt(m, lo) : `${fmt(m, lo).replace(/ ?(cm|deg|%)$/, '')}-${fmt(m, hi)}`, limitText: fmt(m, limit) });
  }
  const box = (side: 'main' | 'support') => {
    const vals = measured.map((x) => num(field(x.r?.inside?.[side], 'box'))).filter((n) => n !== null);
    return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null;
  };
  const info = (key: 'handAxisVsGrip') => {
    const vals = measured.map((x) => num(x.r?.[key])).filter((n) => n !== null);
    return vals.length ? { min: Math.min(...vals), max: Math.max(...vals) } : null;
  };
  return {
    ok: graded.length > 0 && graded.every((x) => x.g.ok),
    poses: graded.length,
    measured: measured.length,
    unmeasured: graded.filter((x) => x.g.unmeasured).map((x) => ({ deg: x.r?.deg ?? null, reason: x.g.unmeasured })),
    failing: graded.filter((x) => !x.g.ok && !x.g.unmeasured).length,
    metrics,
    box: { main: box('main'), support: box('support') },
    handAxisVsGrip: info('handAxisVsGrip'),
    tolerances: tol,
  };
}

/** The one `holds:` line (a hold check, a scenario run). */
export function formatHoldsLine(summary: ReturnType<typeof summarizeHolds> | null | undefined, { what = null }: { what?: string | null } = {}) {
  if (!summary || !summary.poses) return 'holds: not measured (no holder with a held object found)';
  const head = `holds: ${summary.ok ? 'PASS' : 'FAIL'}${what ? ` ${what}` : ''} over ${count(summary.poses, 'pose')}`;
  if (!summary.measured) return `${head}: none measured (${summary.unmeasured[0]?.reason ?? 'not found'}); an unmeasured hold never passes`;
  const parts = summary.metrics.map((m) => `${m.label} ${m.range} (<= ${m.limitText})${m.misses ? ` x${m.misses}` : ''}`);
  const pct = (b: { min: number; max: number } | null) => (b ? `${Math.round(b.min * 100)}-${Math.round(b.max * 100)}%` : null);
  const boxes = [summary.box.main && `main ${pct(summary.box.main)}`, summary.box.support && `support ${pct(summary.box.support)}`].filter(Boolean);
  const extra = [boxes.length ? `inside the bounding box: ${boxes.join(', ')}` : null, summary.handAxisVsGrip ? `hand axis vs grip ${Math.round(summary.handAxisVsGrip.min)}-${Math.round(summary.handAxisVsGrip.max)} deg` : null].filter(Boolean);
  return `${head}: ${parts.join(', ')}${summary.unmeasured.length ? `; ${count(summary.unmeasured.length, 'pose')} unmeasured` : ''}${extra.length ? ` [${extra.join('; ')}]` : ''}`;
}

/** What to change for each metric that misses (the hold check and the scenario expect print it under a FAIL). */
export const HOLD_REMEDIES: Readonly<Record<string, string>> = Object.freeze({
  gripToPalm: "put the grip at the palm's centre: parent the held object to the hand bone and offset it by the palm's vertex centroid (not a fixed socket offset, not a pivot on the aim line)",
  palmVsGrip: 'turn the held object about the hand so its grip runs across the palm, along the knuckle line (the grip axis at 0 deg to it)',
  muzzleAngle: 'aim the bore along the aim direction: turn the wrist (or the hand bone) with the aim so the barrel follows it, not a separate weapon pivot',
  muzzleOff: "start shots at the muzzle (its marker), or pose the weapon onto the game's aim ray",
  supportGap: 'drive the support palm to the support marker (a node named support or fore on the held model): two-bone IK on the off arm to that node each frame',
  insideMain: 'keep the fingers out of the held mesh: close the hand onto the grip surface (a loose fist pose or finger IK), or move the grip out of the palm',
  insideSupport: 'keep the support fingers out of the held mesh: rest the palm on the surface at the support marker, not through it',
});

/**
 * The fix lines for a failing hold: one per metric that misses (`failing`: metric keys), and the finger-bone remedy
 * when the holding hand has no joints below it (an open rest-pose hand can never close on a grip).
 * @param [readout] a probe readout (its hand bone and fingerJoints)
 */
export function holdRemedies(failing: string[], readout: HoldReadout | null = null) {
  const out: string[] = [];
  if (readout?.fingerJoints?.main === 0 && failing.some((m) => ['gripToPalm', 'palmVsGrip', 'insideMain'].includes(m))) {
    out.push(`${readout.hand ?? 'the hand'} has no finger joints (the rig stops at the wrist): an open hand cannot close on the grip, so socket offsets cannot pass. Re-rig with finger bones (a Meshy model: Meshy rigging with include_fingers: true; else pixelriver run --app blender, AccuRIG or Mixamo), give the clip loose fists and fit the grip to the fist, or swap in a hand-holding-the-object mesh (pixelriver model check warns no-finger-bones)`);
  }
  for (const m of failing) if (HOLD_REMEDIES[m] && !out.includes(HOLD_REMEDIES[m])) out.push(HOLD_REMEDIES[m]);
  return out;
}

/** The scenario expect arm `holds`, parsed. */
export type HoldsExpect = { all?: true; ids?: string[]; tolerances?: HoldTolerancesPartial; holder?: string; holderAt?: number[] | string; hand?: 'right' | 'left'; hands?: 1 | 2 };

/**
 * The scenario expect arm `holds`: `true` (every hold, default tolerances), or `{ "ids"?, "tolerances"?, "holder"?,
 * "holderAt"?, "hand"?, "hands"? }` with at least one of them. `holder` is a rig id (char1#2) or a pattern over the ids
 * and mesh names; `holderAt` the rig nearest [x, y, z] or a kit state path to a point (game.player.pos); `hand` right or
 * left; `hands` 1 or 2 (one- or two-handed; unset, a hold is two-handed when the other palm is within 35 cm of the held
 * object). `false`, `{}` and an empty id list are refused: they would always pass.
 * @param [fail] the spec parser's refusal (SpecError)
 */
export function parseHoldsExpect(v: unknown, at = 'expect.holds', fail: (msg: string) => never = (msg) => {
  throw new Error(msg);
}): HoldsExpect {
  const FIELDS = ['ids', 'tolerances', 'holder', 'holderAt', 'hand', 'hands'];
  if (v === true) return { all: true };
  if (!isRecord(v)) fail(`${at} must be true or { "ids"?: ["<holder>:<held>"], "holder"?: "<rig id or pattern>", "holderAt"?: [x, y, z] or "<state path>", "hand"?: "right"|"left", "hands"?: 1|2, "tolerances"?: { ${Object.keys(HOLD_TOLERANCES).join(', ')} } }`);
  for (const k of Object.keys(v)) if (!FIELDS.includes(k)) fail(`${at} has unknown field "${k}"; allowed: ${FIELDS.join(', ')}`);
  const out: HoldsExpect = {};
  if (v.ids !== undefined) {
    if (!Array.isArray(v.ids) || !v.ids.length || !v.ids.every((x) => typeof x === 'string' && x.trim())) fail(`${at}.ids must be a non-empty array of hold ids (an empty list would always pass)`);
    out.ids = [...v.ids];
  }
  if (v.tolerances !== undefined) {
    if (!isRecord(v.tolerances)) fail(`${at}.tolerances must be an object`);
    for (const [k, n] of Object.entries(v.tolerances)) {
      if (!Object.hasOwn(HOLD_TOLERANCES, k)) fail(`${at}.tolerances has unknown metric "${k}"; allowed: ${Object.keys(HOLD_TOLERANCES).join(', ')}`);
      if (typeof n !== 'number' || !(n > 0)) fail(`${at}.tolerances.${k} must be a positive number`);
    }
    out.tolerances = { ...v.tolerances } as HoldTolerancesPartial;
  }
  if (v.holder !== undefined) {
    if (typeof v.holder !== 'string' || !v.holder.trim()) fail(`${at}.holder must be a rig id (char1#2) or a pattern`);
    try {
      new RegExp(v.holder, 'i');
    } catch {
      fail(`${at}.holder is not a valid pattern: ${v.holder}`);
    }
    out.holder = v.holder;
  }
  if (v.holderAt !== undefined) {
    const point = Array.isArray(v.holderAt) && v.holderAt.length === 3 && v.holderAt.every((n) => typeof n === 'number' && Number.isFinite(n));
    if (!point && !(typeof v.holderAt === 'string' && v.holderAt.trim())) fail(`${at}.holderAt must be [x, y, z] or a kit state path to a point (e.g. "game.player.pos")`);
    // the check above: three finite numbers, else a non-empty string
    out.holderAt = (Array.isArray(v.holderAt) ? [...v.holderAt] : v.holderAt) as number[] | string;
  }
  if (v.hand !== undefined) {
    if (v.hand !== 'right' && v.hand !== 'left') fail(`${at}.hand must be "right" or "left"`);
    out.hand = v.hand;
  }
  if (v.hands !== undefined) {
    if (v.hands !== 1 && v.hands !== 2) fail(`${at}.hands must be 1 (one-handed) or 2 (two-handed)`);
    out.hands = v.hands;
  }
  if (!Object.keys(out).length) fail(`${at} must name ids, holder, holderAt, hand, hands or tolerances (or be true): an empty holds expectation would always pass`);
  if (!out.ids) out.all = true;
  return out;
}

/** game.holds as a list with string ids (an object keyed by id, or an array with id; an entry without one is hold<n>). */
export function gameHolds(state: unknown): GameHold[] {
  const g = field(field(state, 'game'), 'holds');
  if (!g || typeof g !== 'object') return [];
  return Array.isArray(g) ? g.map((h, i) => ({ ...h, id: String(h?.id ?? `hold${i + 1}`) })) : Object.entries(g).map(([id, h]) => ({ ...h, id }));
}

/**
 * The holds a run has. The probe's measured readouts always come first (each with the game's own entry for the same
 * id beside it, if any); game.holds is graded only when the probe measured nothing (a game the probe cannot see into),
 * labelled as the game's own report. A game's numbers never stand in for a measure.
 */
export function holdsOf(state: unknown, probe?: HoldReadout | Array<HoldReadout | null> | null) {
  const game = gameHolds(state);
  // filter(Boolean) drops the null readouts
  const p = (Array.isArray(probe) ? probe : probe ? [probe] : []).filter(Boolean) as HoldReadout[];
  const found = p.filter((r) => r.found !== false);
  const candidates = p.find((r) => Array.isArray(r.candidates) && r.candidates.length)?.candidates ?? [];
  const reason = p.find((r) => r.reason)?.reason ?? null;
  if (found.length) {
    const list = found.map((r) => {
      const id = r.id ?? 'hold';
      return { ...r, id, game: game.find((x) => x.id === id) ?? (game.length === 1 ? game[0] : null) };
    });
    return { source: 'probe', list, game, candidates, reason };
  }
  const graded = game.filter((x) => holdValues(x).gripToPalm !== null || holdValues(x).palmVsGrip !== null);
  if (graded.length) return { source: 'game.holds', list: graded, game, candidates, reason };
  return { source: null, list: [], game, candidates, reason };
}

const pt = (a: unknown) => (Array.isArray(a) ? `(${a.map((n) => Math.round(n * 100) / 100).join(', ')})` : '?');
/** The armed rigs the probe saw, for a missing id: where each stands, what it holds, why it was passed over. */
export function formatCandidates(candidates?: HoldCandidate[] | null) {
  return (candidates ?? []).slice(0, 8).map((c) => `${c.holder} at ${pt(c.at)}${c.held ? ` holding ${c.held}` : ' holding nothing'}${c.down ? `, ${c.down}` : ''}${c.chosen ? ', picked' : ''}`).join('; ');
}

/** The game's own numbers for a hold where they differ from the probe's measure by over a fifth of the tolerance. */
function disagreement(measured: HoldReadout, reported: HoldReadout | null | undefined, tol: HoldTolerances) {
  if (!reported) return null;
  const a = holdValues(measured);
  const b = holdValues(reported);
  const diffs = [];
  for (const m of METRICS) {
    const av = a[m.key];
    const bv = b[m.key];
    if (av === null || bv === null) continue;
    if (Math.abs(av - bv) > 0.2 * tol[m.tol ?? m.key]) diffs.push(`${m.label} ${fmt(m, bv)}`);
  }
  return diffs.length ? diffs.join(', ') : null;
}

/**
 * Grade the `holds` arm against a run's state and the probe's readouts.
 */
export function gradeHoldsExpect(expect: HoldsExpect, { state, probe }: { state?: unknown; probe?: HoldReadout | Array<HoldReadout | null> | null } = {}): Array<{ expectation: string; ok: boolean; observed: string }> {
  const tol = { ...HOLD_TOLERANCES, ...(expect.tolerances ?? {}) };
  const { source, list, reason, candidates } = holdsOf(state, probe);
  const seen = candidates.length ? `; armed rigs: ${formatCandidates(candidates)}` : '';
  if (!source) {
    return [{ expectation: 'holds measured', ok: false, observed: `no hold measured: the three probe found no holder with a held object${reason ? ` (${reason})` : ''}${seen}; an unmeasured hold never passes` }];
  }
  const want = expect.ids ? expect.ids.map((id) => list.find((h) => h.id === id) ?? { id, missing: true }) : list;
  return want.map((h) => {
    const label = `hold ${h.id} within tolerances`;
    if (h.missing) return { expectation: label, ok: false, observed: `not measured (${source} has: ${list.map((x) => x.id).join(', ')})${seen}` };
    const g = gradeHold(h, expect.tolerances);
    if (g.unmeasured) return { expectation: label, ok: false, observed: `unmeasured: ${g.unmeasured}` };
    const misses = g.checks.filter((c) => !c.ok);
    const head = source === 'probe' ? 'probe' : 'game.holds (the game\'s own report: the three probe measured nothing here)';
    const says = source === 'probe' ? disagreement(h, h.game, tol) : null;
    const fix = misses.length ? holdRemedies(misses.map((c) => c.metric), source === 'probe' ? h : null)[0] : null;
    // the probe guessed two hands (the other palm near the held object) where no support marker says so
    const guessed = source === 'probe' && expect.hands === undefined && h.estimated?.support && misses.some((c) => c.metric === 'supportGap');
    return {
      expectation: label,
      ok: g.ok,
      observed: `${head}: ${(misses.length ? misses : g.checks).map((c) => c.text).join(', ')}${says ? `; game.holds reports ${says} (the probe's measure is graded)` : ''}${fix ? `; fix: ${fix}` : ''}${guessed ? '; a one-handed hold: "hands": 1 in the expect' : ''}`,
    };
  });
}
