// Types for probe-page.page.mjs (the probe page's page code, whose text ships into the page): what tickFramesProbe
// takes and gives. window.__playtest, which it reads, is declared by the playtest kit's playtest-core.d.ts.
import type { PlaytestApi } from '../../kit/playtest-core.js';

/** What the kit's tick gives. */
type Tick = ReturnType<PlaytestApi['tick']>;

/**
 * In the page: tick `count` single frames through the playtest kit, yielding a microtask after each so every frame's
 * paint is its own probe burst; a refused tick comes back with `done`, the frames done before it.
 */
export declare const tickFramesProbe: (count: number) => Promise<Extract<Tick, { ok: true }> | (Extract<Tick, { ok: false }> & { done: number }) | null>;
