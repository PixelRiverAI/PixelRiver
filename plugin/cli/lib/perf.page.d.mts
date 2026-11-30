// Types for perf.page.mjs (the perf probe's page code, whose text ships into the page): what startSampler takes and
// gives, and the window global it creates. Its own body stays untyped there: its text ships as it is.

// The frame sampler's global (startSampler, sent into the page), typed for the functions perf.mts sends into pages:
// absent until the sampler ran, and gone after the game navigated to another page.
declare global {
  interface Window {
    __pixelriverPerf?: {
      /** The frames so far (`[t, drawsTotal, trianglesTotal, programs, waitMs]`), the frames past the cap, the long tasks and the ms since the start. */
      take(): { frames: number[][]; dropped: number; long: { count: number; ms: number }; ms: number };
    };
  }
}

/**
 * In the page: sample every animation frame (its time, and the GL probe's draw and triangle totals) and the long tasks
 * (main-thread work over 50 ms). Self-contained (stringified into the page).
 */
export declare function startSampler(): void;
