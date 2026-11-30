// The playtest kit's hitch ring as the CLI reads it: window.__playtest.hitches() keeps the real
// wall time of every animation frame (boot included) and of each step and paint a kit call runs on a paused clock
// (plugin/kit/playtest-core.js HitchRing). pixelriver perf hitch reads it beside its own frame sampler (the kit says which
// game step or paint took the time and which events fired in it); a scenario run reads it after its steps, where a
// slow tick is otherwise invisible.

/** Page calls are capped: a stalled page must not hold the run. */
import type { Hitch, HitchReport } from '../../kit/playtest-core.js';
// the kit read, whose text ships into the page (page.evaluate sends its toString()), typed by kit-hitches.page.d.mts
import { pageRead } from './kit-hitches.page.mjs';

export const KIT_HITCH_READ_MS = 3000;

/**
 * The kit's hitch report, or null (no kit, an older kit without the ring, a page that did not answer in time).
 * @param page a Playwright page
 */
export async function readKitHitches(page: { evaluate: Function }, opts: { since?: number; clear?: boolean } = {}, timeoutMs = KIT_HITCH_READ_MS): Promise<HitchReport | null> {
  let timer;
  const read = page
    .evaluate(pageRead, opts)
    .catch(() => null);
  const cap = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const r = await Promise.race([read, cap]);
  clearTimeout(timer);
  return r && typeof r === 'object' && Number.isFinite(r.frames) && Array.isArray(r.hitches) && r.over ? r : null;
}

const ms = (v: number) => `${Math.round(v)} ms`;
const secs = (v: number) => (v >= 10_000 ? `${Math.round(v / 1000)} s` : `${Math.round(v / 100) / 10} s`);

/** One hitch as text: where, how long, what the game spent, what fired. */
function hitchText(h: Hitch) {
  const parts = [];
  if (h.kind === 'frame' || h.kind === 'boot') {
    // the kit calls before it (the driver's page.evaluate) are already taken off: say so, so the number reads right
    // a frame graded on its wall time that the game's own work does not explain: the time went outside the kit's view
    // (the GPU finishing a shader compile or an upload, the compositor), never into nothing
    const outside = h.graded !== 'work' ? h.ms - (h.paintMs ?? 0) - (h.stepMs ?? 0) : 0;
    const gpu = outside >= Math.max(30, h.ms / 2)
      ? `${ms(outside)} outside paint and steps: ${h.kind === 'boot' ? "the game's boot code (loading, a warm-up)" : 'code outside the game loop'}, the GPU or the compositor (a shader compile or a texture upload finishing)`
      : null;
    const work = [h.paintMs || gpu ? `paint ${ms(h.paintMs ?? 0)}` : null, h.stepMs || gpu ? `steps ${ms(h.stepMs ?? 0)}` : null, gpu, h.callMs ? `${ms(h.callMs)} of kit calls before it not counted` : null].filter(Boolean).join(', ');
    parts.push(`${h.kind === 'boot' ? 'boot frame' : 'frame'} ${h.frame} ${ms(h.ms)}${work ? ` (${work})` : ''}`);
  } else {
    // a true comparison proves worstStepMs a number (undefined >= n is false, so the undefined test before it changes
    // no outcome: it only lets the checker see it)
    const what = h.worstStepMs !== undefined && h.worstStepMs >= h.paintMs ? `worst step ${ms(h.worstStepMs!)} of ${h.steps}` : `paint ${ms(h.paintMs)} after ${h.steps} steps`;
    parts.push(`${h.kind} at frame ${h.frame} ${ms(h.ms)} (${what})`);
  }
  if (h.events?.length) parts.push(`during ${h.events.join(', ')}`);
  return parts.join(' ');
}

/**
 * What formatKitHitches reads of a hitch report: the kit's (HitchReport), a scenario run's play spans
 * (scenarioKitFrames) or the cold sessions' rings merged (hitch.mts mergeKitFrames), which carry no `recent` or `nextSeq`.
 */
export type KitHitchesIn = Pick<HitchReport, 'frames' | 'hitches'> & { forMs?: number; thresholdMs?: number; over?: Record<string, number>; worst?: Pick<NonNullable<HitchReport['worst']>, 'ms' | 'frame'> | null };

/**
 * The `kit frames:` line: frames seen, how many spans reached 50 ms, the worst, and the latest hitches (at most 4).
 */
export function formatKitHitches(h: KitHitchesIn | null, { max = 4 } = {}) {
  if (!h) return 'kit frames: not read (no playtest kit, or an older kit without the hitch ring: pixelriver kit add updates it)';
  const head = `kit frames: ${h.frames} frames over ${secs(h.forMs ?? 0)}`;
  const n = h.over?.[50] ?? 0;
  if (!n) return `${head}, none at or over ${h.thresholdMs ?? 50} ms${h.worst ? ` (worst ${ms(h.worst.ms)})` : ''}`;
  const worst = h.worst ? ` (worst ${ms(h.worst.ms)} at kit frame ${h.worst.frame})` : '';
  const list = [...h.hitches].sort((a, b) => b.ms - a.ms).slice(0, max).sort((a, b) => a.seq - b.seq).map(hitchText);
  return `${head}, ${n} at or over ${h.thresholdMs ?? 50} ms${worst}; ${list.join('; ')}`;
}

/**
 * What a scenario run notes from the ring: the play's own spans (frames after the kit was ready, ticks, watches), never
 * the boot frames before it (the loader's: a warm-up behind it is what a starter should do, and perf hitch times the
 * title), with their counts, the worst and the line; null when none reached 50 ms.
 */
export function scenarioKitFrames(h: HitchReport | null) {
  const play = (h?.hitches ?? []).filter((x) => x.kind !== 'boot');
  if (!play.length) return null;
  const over: Record<string, number> = { 50: 0, 100: 0, 250: 0, 1000: 0 };
  for (const x of play) for (const k of Object.keys(over)) if (x.ms >= Number(k)) over[k] += 1;
  const w = play.reduce((a, b) => (b.ms > a.ms ? b : a));
  const worst = { ms: w.ms, kind: w.kind, frame: w.frame };
  // play is not empty, so h is not null (play is h?.hitches filtered)
  return { frames: h!.frames, over, worst, hitches: play.slice(-8), line: formatKitHitches({ ...h!, over, worst, hitches: play }) };
}
