// Types for hitch.page.mjs (the hitch sampler's page code, whose text ships into the page): what each function takes
// and gives, the long-animation-frame row the sampler keeps, the resource record the page reports (hitch.mts
// re-exports both) and the window global the sampler creates. The functions' own bodies stay untyped there: their
// text ships as it is.
import type { LoadingVisibleFn } from './gl-programs.page.mjs';

// The hitch sampler's global (hitchSampler, an init script before the game's code), typed for the functions this file
// sends into pages. Every page those functions run in has it: hitchSession adds the script to the context first.
declare global {
  interface Window {
    __pixelriverHitch: {
      now(): number;
      /** The first Canvas 2D draw's time, null before it. */
      first2d(): number | null;
      mark(name: string): number;
      seen(name: string, since: number): boolean;
      call(method: string, args: unknown[]): unknown;
      settled(from: number, holdMs: number): { t: number | null; now: number; last: number | null; frames: number };
      take(): { frames: number[][]; marks: Array<[number, string, number | null]>; long: number[][]; calls: number[][]; loaf: LoafRow[]; loafOn: boolean; now: number };
    };
  }
}

/**
 * A long animation frame as the sampler keeps it (the page's long-animation-frame entries, frames over 50 ms of main-thread
 * work): its start and duration, when rendering began and when style and layout began (0: no rendering in it), the time
 * its scripts took and the style and layout they forced, and its longest script (a label) with that script's time.
 */
export type LoafRow = [start: number, duration: number, renderStart: number, styleStart: number, scriptMs: number, forcedMs: number, top: string | null, topMs: number];

/** A fetched resource: its URL, bytes, and start and end (ms on the page's clock). */
export type HitchResource = { name: string; bytes: number; start: number; end: number };

export type SettledAtFn = (ts: number[], fromT: number, n?: number, ms?: number, holdMs?: number, longMs?: number) => number | null;

/**
 * The start of the first run of `n` frames under `ms` after `fromT` (frame times `ts`, rAF timestamps), held: when a
 * frame over `longMs` comes within `holdMs` of it, the search starts again after that frame. null when there is none
 * (yet). Self-contained: the hitch sampler stringifies it into the page so the run waits the same way it reports.
 */
export declare const settledAt: SettledAtFn;

export type HitchSamplerFn = (settle: SettledAtFn, shows: LoadingVisibleFn, LOADING: string) => void;

/**
 * In the page (an init script, before the game's code): every animation frame's time and the GL probe's running counts
 * (programs, compile wait, texture uploads), whether a loading state shows, the JS heap in use (MB; -1 where the browser
 * has no performance.memory), and the kit's events as they are seen. The browser's long-animation-frame entries (each
 * frame with over 50 ms of main-thread work: its scripts, the style and layout they forced, when rendering began) are
 * kept for the spike causes; `loafOn` says whether the browser reports them at all.
 * `settle` is settledAt and `shows` gl-programs.mts loadingVisible (both stringified in), `LOADING` the loading
 * selectors. Self-contained; exposes window.__pixelriverHitch.
 */
export declare const hitchSampler: HitchSamplerFn;

/** In the page: a kit call of the driver's through the sampler (hitch.mts hitchCall), `{ __kit: 'absent' }` without it. */
export declare const hitchCallProbe: (call: [method: string, args: unknown[]]) => unknown;

/** In the page: what the page fetched (its resource entries: name, bytes, start and end). */
export declare const resourcesProbe: () => HitchResource[];
