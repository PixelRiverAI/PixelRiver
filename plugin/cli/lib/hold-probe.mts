// The hold readout on the three probe: find the holder (a visible skinned mesh with hand bones) and the held
// object (the nearest visible non-skinned mesh to a hand, or --held), then measure the contact from the posed hand-mesh
// vertices and the held mesh's own geometry (hold-math.mts names the metrics). Grip, muzzle and support points come
// from marker nodes named grip / muzzle / support (or fore) near the held mesh when it has them (a grip marker's +Y
// runs up the grip), else they are estimated from its shape: the longest local axis is the bore, its end away from the
// holder's shoulders the muzzle; the narrower third along the next axis is the grip; the grip is its outer 40% in the
// rear 45%. Holders are named by the rig check's ids (char1, char1#2: rigs that share a mesh name are told apart); the
// holder is the one asked for (an id, a pattern, the rig nearest a point), else the armed rig standing nearest the
// middle of the frame (a body lying down or playing a knocked-out clip is passed over); every armed rig is listed.
// measureHold is self-contained and stringified into the page; the tests run it in Node on duck-typed objects. It and
// composeSheet live in hold-probe.page.mjs (page code: their text ships), typed by hold-probe.page.d.mts.
import type { Page } from 'playwright';
import { errorMessage, field } from './guards.mts';
import { gameHolds } from './hold-math.mts';
import { capped } from './three-probe.mts';
import { resolvePath } from './scenario-spec.mts';
import { composeSheet, measureHold } from './hold-probe.page.mjs';
import type { HoldOpts } from './hold-probe.page.mjs';

export type { HoldOpts, HoldState, SheetTile } from './hold-probe.page.mjs';
export { composeSheet, measureHold };

/** The cap on one hold read (a game step that stalls the page must not hold the run). */
export const HOLD_READ_MS = 5000;

/**
 * The probe's hold readout on the page as it is (muzzle metrics only with an aim: `deg`, or `aimDir`). Never throws and
 * never waits past `timeoutMs`: null without the probe, { found: false, reason } when it failed or timed out.
 */
export async function readHolds(page: Page, opts: HoldOpts = {}, timeoutMs = HOLD_READ_MS): Promise<unknown> {
  const secs = Math.round(timeoutMs / 100) / 10;
  return capped(
    page.evaluate(measureHoldCall({ ...opts, tile: false })).catch((err) => ({ found: false, reason: `the hold probe failed: ${String(errorMessage(err) ?? err).split('\n')[0]}` })),
    timeoutMs,
    () => ({ found: false, reason: `the page did not answer the hold read within ${secs} s (a game step still running)` }),
  );
}

/**
 * A world point from a scenario or a flag: [x, y, z], { x, y, z }, or a kit state path to one (game.player.pos).
 */
export function pointIn(v: unknown, state: unknown): { ok: true; point: number[] } | { ok: false; error: string } {
  const asPoint = (x: unknown): number[] | null => {
    if (Array.isArray(x) && x.length === 3 && x.every((n) => typeof n === 'number' && Number.isFinite(n))) return x.slice();
    if (x && typeof x === 'object' && ['x', 'y', 'z'].every((k) => typeof field(x, k) === 'number' && Number.isFinite(field(x, k)))) return [field(x, 'x'), field(x, 'y'), field(x, 'z')] as number[];
    return null;
  };
  const direct = asPoint(v);
  if (direct) return { ok: true, point: direct };
  if (typeof v !== 'string' || !v.trim()) return { ok: false, error: 'not a point: [x, y, z] or a kit state path' };
  const r = resolvePath(state, v.trim());
  if (!r.ok) return { ok: false, error: `${v}: ${r.observed}` };
  const p = asPoint(r.value);
  return p ? { ok: true, point: p } : { ok: false, error: `${v} is ${JSON.stringify(r.value)?.slice(0, 60)}, not [x, y, z] or { x, y, z }` };
}

/**
 * The game's own aim for a hold, from game.holds in the kit state (the probe cannot see where shots start):
 * game.holds = { "<holder>:<held>": { aimOrigin: [x, y, z], aimDir?: [x, y, z] } } (or an array of { id, ... }).
 * The entry for `holder` (an id's holder part), else the only entry.
 */
export function gameAim(state: unknown, holder: string | null = null) {
  const list = gameHolds(state);
  // the only entry stands for any holder unless its id names another one
  const sole = list.length === 1 && (!holder || !list[0].id.includes(':')) ? list[0] : null;
  const e = (holder ? list.find((h) => h.id === holder || h.id.startsWith(`${holder}:`)) : null) ?? sole;
  if (!e) return {};
  const o = pointIn(e.aimOrigin, null);
  const d = pointIn(e.aimDir, null);
  return { ...(o.ok ? { aimOrigin: o.point } : {}), ...(d.ok ? { aimDir: d.point } : {}) };
}

/**
 * The readouts the scenario expect `holds` grades (kit-driver: an expect step and a scenario's end): one per holder its
 * ids name (`char1#2:<held>`), else one for the arm's `holder` / `holderAt` / `hand` / `hands` (or the default choice), each
 * with the game's aim from game.holds when it publishes one. All reads together stay within `timeoutMs`.
 * @param [expect] the parsed arm
 * @param [state] the kit state read with it
 */
export async function readHoldsFor(page: Page, expect: { ids?: string[]; holder?: string; holderAt?: number[] | string; hand?: 'right' | 'left'; hands?: 1 | 2 } = {}, state: unknown = null, timeoutMs = HOLD_READ_MS) {
  const base: HoldOpts = { ...(expect.hand ? { hand: expect.hand } : {}), ...(expect.hands ? { hands: expect.hands } : {}) };
  if (expect.holderAt !== undefined) {
    const p = pointIn(expect.holderAt, state);
    if (!p.ok) return [{ found: false, reason: `holderAt: ${p.error}` }];
    base.holderAt = p.point;
  }
  const holders = expect.ids ? [...new Set(expect.ids.map((id) => String(id).split(':')[0]))] : [null];
  const until = Date.now() + timeoutMs;
  const out: Array<Awaited<ReturnType<typeof readHolds>>> = [];
  for (const h of holders) {
    const who = h ? { holderId: h } : expect.holder ? { holder: expect.holder } : {};
    out.push(await readHolds(page, { ...base, ...who, ...gameAim(state, h) }, Math.max(1, until - Date.now())));
  }
  return out;
}

/**
 * The page expression for one measure: a string, so Playwright evaluates it through CDP (no eval in the page, which a
 * content security policy may refuse). null without the probe.
 */
export const measureHoldCall = (opts: object) => `window.__pixelriverThree ? (${measureHold.toString()})(window.__pixelriverThree, ${JSON.stringify(opts)}) : null`;

/** The page expression that composes the captioned sheet (composeSheet) from the kept tiles. */
export const composeSheetCall = (tiles: unknown, opts: object = {}) => `(${composeSheet.toString()})(${JSON.stringify(tiles)}, ${JSON.stringify(opts)})`;
