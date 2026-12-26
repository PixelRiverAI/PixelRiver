// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The playtest kit has no binding for Babylon.js Lite yet, so this file stands in for it under the kit's own names: a game
// clock that only the loop moves, random numbers, knobs as their plain values, and in a dev build the game's state on
// window.__pixelriver, which `pixelriver playtest` reads. A script of your own can run any action or setup scenario of main.ts:
// window.__pixelriver.run('win'); state().events counts what emit() named; ?sounds=all plays every declared sound on the first
// key or tap. A production build drops all of that (import.meta.env.DEV): name the hook in no other file.

interface Playtest {
  state(): Record<string, unknown>;
  actions?: Record<string, { apply(params: Record<string, unknown>): unknown; [other: string]: unknown }>;
  scenarios?: Record<string, () => unknown>;
  /** What only the kit reads: objectives, sound. */
  [other: string]: unknown;
}

declare global {
  interface Window {
    __pixelriver?: { version: 1; state: () => Record<string, unknown>; run: (id: string, params?: Record<string, unknown>) => void };
  }
}

type Wide<V> = V extends number ? number : V extends boolean ? boolean : V extends string ? string : V;
type Knobs<S> = { [K in keyof S]: S[K] extends { value: infer V } ? Wide<V> : S[K] extends readonly unknown[] ? S[K] : S[K] extends object ? Knobs<S[K]> : Wide<S[K]> };

let clock = 0;
const events: Record<string, number> = {};

/** Game time in ms: it moves only with the loop's steps. */
export const now = (): number => clock;
/** Randomness of play, 0..1. Rules that need a seed keep one in their own state (README.md). */
export const random = (): number => Math.random();
/** Name something that happened, for a test to count. */
export const emit = (name: string, _data?: unknown): void => {
  if (import.meta.env.DEV) events[name] = (events[name] ?? 0) + 1;
};
export const setReady = (_ready: boolean): void => undefined;

/** The loop: `update` once per fixed step (Havok wants one length), `render` once per frame, at most 250 ms owed. */
export function startLoop({ update, render, fixedDtMs = 1000 / 60 }: { update: (dtMs: number) => void; render: () => void; fixedDtMs?: number }): void {
  let last = performance.now();
  let owed = 0;
  const frame = (): void => {
    requestAnimationFrame(frame);
    const at = performance.now();
    owed += Math.min(Math.max(0, at - last), 250);
    last = at;
    for (; owed + 1e-6 >= fixedDtMs; owed = Math.max(0, owed - fixedDtMs)) {
      clock += fixedDtMs;
      update(fixedDtMs);
    }
    render();
  };
  requestAnimationFrame(frame);
}

const isGroup = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The knobs as plain values, with what tuning.json keeps for the set laid over them; no window moves them live here. */
export function defineKnobs<S extends object>(schema: S, opts: { name?: string; saved?: Record<string, unknown>; [other: string]: unknown } = {}): Knobs<S> {
  const plain = (group: object, saved: unknown): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(group).map(([name, knob]: [string, unknown]) => {
        const kept = isGroup(saved) ? saved[name] : undefined;
        if (isGroup(knob) && !('value' in knob)) return [name, plain(knob, kept)];
        const own = isGroup(knob) ? knob.value : knob;
        return [name, typeof kept === typeof own ? kept : own];
      }),
    );
  return plain(schema, opts.saved?.[opts.name ?? 'tuning']) as Knobs<S>;
}

/** The game's state, its test actions and setup scenarios, for a dev build's checks. */
export function definePlaytest(def: Playtest): void {
  if (import.meta.env.DEV) {
    const run = (id: string, params: Record<string, unknown> = {}): void => {
      const does = def.actions?.[id]?.apply ?? def.scenarios?.[id];
      if (!does) throw new Error(`no action or setup scenario "${id}": there are ${[...Object.keys(def.actions ?? {}), ...Object.keys(def.scenarios ?? {})].join(', ')}`);
      does(params);
    };
    window.__pixelriver = { version: 1, state: () => ({ ...def.state(), events: { ...events } }), run };
    if (new URLSearchParams(window.location.search).get('sounds') === 'all') {
      const first = new AbortController();
      for (const type of ['keydown', 'pointerdown'] as const) {
        window.addEventListener(type, () => { first.abort(); run('play-every-sound'); }, { capture: true, signal: first.signal });
      }
    }
  }
}

/** The PixelRiver Editor needs the kit: nothing to declare here yet. */
export const EDITOR_BUILD: boolean = false;
export const defineEditor = (_def: object): void => undefined;
export const removeEditor = (_name?: string): void => undefined;
