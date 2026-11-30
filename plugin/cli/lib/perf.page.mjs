// The perf probe's page code, a function whose text ships into the page: perf.mts passes startSampler to page.evaluate,
// which ships its toString(). Node strips a .mts file's types by blanking them with spaces, so a typed function would
// ship the gaps: it stays JavaScript, typed by perf.page.d.mts beside it and checked by tsconfig.page.json as page code.
// Its text is the one perf.mts shipped before it moved here, byte for byte, but for one comment in step (a JSDoc type
// naming the GL probe's counts, which the fallback without the probe gives only in part: a comment, so the code that
// runs is the same).
/** @import { GlCounts } from './page-watch.page.mjs' */

/**
 * In the page: sample every animation frame (its time, and the GL probe's draw and triangle totals) and the long tasks
 * (main-thread work over 50 ms). Self-contained (stringified into the page).
 */
export function startSampler() {
  if (window.__pixelriverPerf) return;
  const frames = [];
  const long = { count: 0, ms: 0 };
  const gl = () => (window.__pixelriverGl ? window.__pixelriverGl.counts() : { draws: 0, triangles: 0 });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        long.count += 1;
        long.ms += e.duration;
      }
    }).observe({ type: 'longtask', buffered: false });
  } catch (e) {}
  const t0 = performance.now();
  let dropped = 0;
  const step = (t) => {
    /** @type {Partial<GlCounts>} */
    const c = gl();
    if (frames.length < 20000) frames.push([t, c.draws, c.triangles, c.programs || 0, c.waitMs || 0]);
    else dropped += 1;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  window.__pixelriverPerf = { take: () => ({ frames: frames.slice(), dropped, long: { count: long.count, ms: Math.round(long.ms) }, ms: performance.now() - t0 }) };
}
