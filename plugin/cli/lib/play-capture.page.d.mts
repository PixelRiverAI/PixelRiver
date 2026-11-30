// Types for play-capture.page.mjs (the playtest window's snapshot of the game page, whose text ships into the page).
// ./play-capture.mts re-exports them.

export type CaptureGamePage = (win: (Window & typeof globalThis) | null, opts?: { maxSide?: number }) => Promise<{ url: string; w: number; h: number; method: string; ms: number; elements: number; svgBytes: number; timings: object; notes?: string[]; why?: undefined } | { url: null; why: string; ms?: number; w?: undefined; h?: undefined }>;

/**
 * Snapshot a same-origin game page (`win`: its window) as a PNG data URL at device pixels, the longer side at most
 * `maxSide`. Self-contained (sent as source text): nothing outside this function is in scope when it runs.
 */
export declare const captureGamePage: CaptureGamePage;
