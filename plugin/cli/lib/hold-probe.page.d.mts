// Types for hold-probe.page.mjs (the hold probe's page code, whose text ships into the page): what measureHold and
// composeSheet take and give, the readout measureHold makes (hold-math.mts re-exports it) and what measureHold keeps on
// the probe. hold-probe.mts re-exports these, so its importers name them there as before.
import type { ThreeProbe } from './three-probe.page.mjs';

/** One armed rig the probe saw (formatCandidates prints it); `heldQ`: the held object's world turn, a quaternion the probe made. */
export type HoldCandidate = { holder?: unknown; at?: unknown; held?: unknown; heldQ?: number[]; down?: unknown; chosen?: unknown };

/** One hand's share inside the held object, as hold-probe.mts measureHold builds it: its vertices, the share in the box and in the mesh. */
export type HoldInside = { n?: number; box?: number | null; mesh?: number | null };

/**
 * A hold readout: what the hold probe measured, or one entry of game.holds. The fields this module and the hold
 * check, the close-ups and the scenario expect read are named (the probe's as hold-probe.mts measureHold builds them,
 * with the tile the hold check writes); the rest of a readout passes through untouched.
 */
export type HoldReadout = {
  found?: unknown; reason?: string; id?: unknown; deg?: unknown; missing?: unknown;
  gripToPalm?: unknown; palmVsGrip?: unknown; muzzleAngle?: unknown; muzzleOff?: unknown; supportGap?: unknown; twoHanded?: unknown;
  inside?: { main?: HoldInside; support?: HoldInside }; insideMain?: unknown; insideSupport?: unknown; handAxisVsGrip?: unknown;
  hand?: unknown; fingerJoints?: { main?: unknown }; estimated?: { support?: unknown };
  candidates?: HoldCandidate[]; game?: HoldReadout | null; aimOrigin?: unknown; aimDir?: unknown;
  holder?: string; held?: string; emptyNodes?: string[]; muzzleMarkerToFront?: number | null; heldLength?: unknown;
  tile?: string | null; tileIndex?: number; tileError?: string; tileFile?: string;
};

/** What one hold readout is asked for: the holder, the held object, the hand, the aim, and whether it draws a tile. */
export type HoldOpts = {
  holder?: string; holderId?: string; holderAt?: number[]; held?: string; hand?: 'right' | 'left'; hands?: number; deg?: number | null;
  aimOrigin?: number[]; aimDir?: number[]; tile?: boolean; fill?: number; lock?: boolean; useLock?: boolean;
};
/** One inside grid of a held geometry (measureHold's gridFor): the two axes across the ray, its cells' triangles and the cell of a coordinate. */
type HeldGrid = { ua: number; va: number; N: number; cells: number[][]; cu: (x: number) => number; cv: (x: number) => number };
/** One held geometry as measureHold reads it: its local points and box, its triangles' vertex indices and its inside grids. */
type HeldGeo = { pts: number[][]; lo: number[]; hi: number[]; tri: unknown[]; grids: HeldGrid[] };
/**
 * What measureHold keeps on the probe (P.hold): each geometry it read, each skeleton's bind-pose hand axes by hand bone,
 * the holder a sweep locked, and the tiles it drew (composeSheet reads them).
 */
export type HoldState = { geo: WeakMap<object, HeldGeo>; pca: WeakMap<object, Map<number, number[][] | null>>; locked?: { skeleton: unknown }; tiles?: string[] };
declare module './three-probe.page.mjs' {
  interface ThreeProbe {
    /** The hold readout's state, once measureHold has run. */
    hold?: HoldState;
  }
}
/** measureHold's type, kept outside its text: the function is stringified into the page. `P` is the probe (three-probe.mts ThreeProbe). */
type MeasureHoldFn = (P: ThreeProbe, opts?: HoldOpts) => HoldReadout;
/**
 * In the page: one hold readout. `P` is window.__pixelriverThree.
 */
export declare const measureHold: MeasureHoldFn;

/** One tile of the sheet: an index into the probe's kept hold tiles or a data URL, its caption, and whether it passed. */
export type SheetTile = { index?: number; url?: string; caption?: unknown; ok?: unknown };
/** composeSheet's type, kept outside its text: the function is stringified into the page. */
type ComposeSheetFn = (tiles: readonly SheetTile[], opts?: { cols?: number; width?: number }) => Promise<string>;
/**
 * In the page: captioned tiles in a grid on a 2D canvas, as a PNG data URL. Each tile is { index (into the probe's
 * kept hold tiles) | url, caption, ok }. Self-contained.
 */
export declare const composeSheet: ComposeSheetFn;
