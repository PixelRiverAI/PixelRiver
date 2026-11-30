// Types for three-pose.js (pose helpers for three.js rigs: twist limits, two-bone IK, spread lean, clips by speed band).
import type { AnimationClip, Object3D, Quaternion, Vector3 } from 'three';

export type Quat = [number, number, number, number];
export type Vec3 = [number, number, number];

// The members of three's objects the .js reads (it is duck-typed on them): a real Object3D or Bone fits, and so does a
// stand-in that has only these.
/** A position or scale the helpers read and set (three's Vector3: x, y, z, set()). */
export type VecSlot = Pick<Vector3, 'x' | 'y' | 'z'> & { set(x: number, y: number, z: number): unknown };
/** A rotation the helpers read and set (three's Quaternion: x, y, z, w, set()). */
export type QuatSlot = Pick<Quaternion, 'x' | 'y' | 'z' | 'w'> & { set(x: number, y: number, z: number, w: number): unknown };
/** An object whose world matrix is read: its column-major elements. */
export interface Worlded {
  matrixWorld: { elements: ArrayLike<number> };
}
/** An object updateWorld() brings up to date: updateWorldMatrix(true, true), else updateMatrixWorld(true), else nothing. */
export type WorldUpdatable = Partial<Pick<Object3D, 'updateWorldMatrix' | 'updateMatrixWorld'>>;
/** An object whose local rotation is read and set. */
export interface Rotatable {
  quaternion: QuatSlot;
}
/** What boneAxis() reads of a bone: its children (the first bone among them, else the first) and their positions. */
export interface AxisSource {
  children?: ReadonlyArray<{ isBone?: boolean; position: Pick<Vector3, 'x' | 'y' | 'z'> }>;
}
/** A bone of the chain twoBoneIK() turns (upper, lower and end), and a key of its rest map. */
export type Joint = Worlded & WorldUpdatable & Rotatable & AxisSource & { parent: Worlded | null; position: Pick<Vector3, 'x' | 'y' | 'z'> };
/** What clipGroundSpeed() reads of the model: names and children down to the hips, and the hips' parent's world matrix. */
export interface SpeedNode {
  name: string;
  children?: readonly SpeedNode[];
  parent?: { matrixWorld?: { elements: ArrayLike<number> } } | null;
}

export declare function qMul(a: Quat, b: Quat): Quat;
export declare function qConj(q: Quat): Quat;
export declare function qNorm(q: Quat | number[]): Quat;
export declare function qAxis(axis: Vec3 | number[], rad: number): Quat;
export declare function qRotate(q: Quat, v: Vec3 | number[]): Vec3;
export declare function qFromTo(a: Vec3 | number[], b: Vec3 | number[]): Quat;
export declare function vNorm(v: Vec3 | number[]): Vec3;
export declare function quatOfMatrix(m: ArrayLike<number>): Quat;
/** The inverse of a column-major 4x4, or null when it is singular. */
export declare function mInv(m: ArrayLike<number>): number[] | null;
export declare function mMul(a: ArrayLike<number>, b: ArrayLike<number>): number[];
/** The scale along each local axis of a column-major 4x4 (an object's world scale from its matrixWorld). */
export declare function colScales(m: ArrayLike<number>): Vec3;
/** q = swing * twist; twistDeg is the signed roll about the axis (-180..180). */
export declare function swingTwist(q: Quat, axis: Vec3 | number[]): { swing: Quat; twist: Quat; twistDeg: number };
export declare function updateWorld(o: WorldUpdatable): void;
export declare function worldPos(o: Worlded): Vec3;
export declare function worldQuat(o: Worlded): Quat;
export declare function setWorldQuat(o: Rotatable & { parent: Worlded | null }, q: Quat): void;
/** The bone's own axis in its local space: towards its child joint. */
export declare function boneAxis(bone: AxisSource, child?: { position: Pick<Vector3, 'x' | 'y' | 'z'> } | null): Vec3;
/** The bind-pose local rotation of every bone (from the inverse bind matrices). Take it once at load. */
export declare function restPose<B extends Rotatable & { parent: object | null }>(skeleton: { bones: readonly B[]; boneInverses?: ReadonlyArray<{ elements: ArrayLike<number> | null }> }): Map<B | Object3D, Quat>;
/** Set a bone's roll about its own axis; `into` (the next bone) keeps its world rotation, so nothing below moves. */
export declare function setTwist(bone: Rotatable & AxisSource, deg: number, opts: { rest: Quat; axis?: Vec3; into?: Rotatable | null }): { before: number; after: number };
/** Clamp a bone's roll to +-maxDeg (default 60) against its rest rotation, handing the excess to `into`. */
export declare function limitTwist(bone: Rotatable & AxisSource, opts: { rest: Quat; axis?: Vec3; maxDeg?: number; into?: Rotatable | null }): { twistDeg: number; keptDeg: number; movedDeg: number };
/** After an IK or aim layer, give the bone back the clip's roll (clipQ: its local rotation before the layer). */
export declare function keepClipTwist(bone: Rotatable & AxisSource, clipQ: Quat, opts: { rest: Quat; axis?: Vec3; into?: Rotatable | null; maxDeg?: number }): { before: number; after: number };
/** Two-bone IK with the roll limits (upper 60, lower 80 by default) applied down the chain. */
export declare function twoBoneIK(upper: Joint, lower: Joint, end: Joint, target: Vec3 | number[], opts: { rest: ReadonlyMap<Joint, Quat>; pole?: Vec3 | number[] | null; twistDeg?: [number, number] }): { error: number; moved: number[] };
/** Spread a bend of `deg` over every spine bone (each turns by its share about `axis`, default +X). */
export declare function spreadLean(bones: readonly Rotatable[], deg: number, opts?: { axis?: Vec3; weights?: number[] | null }): void;
export declare const RATE_BAND: readonly [number, number];
/** The clip for a body speed by speed band, its rate clamped to 0.8-1.25x; `slide` is the foot slide left (m/s). */
export declare function pickClip(bands: Array<{ clip: string; speed: number }>, speed: number, opts?: { current?: string | null; hysteresis?: number; standBelow?: number | null }): { clip: string | null; rate: number; slide: number; inBand: boolean };
/**
 * A clip's own ground speed from its hips' root motion (m/s in the game's world), or null for a clip in place. Pass
 * `root` (the model as placed): the track is in the hips' parent's units (0.01-scaled armature, cm bones on Meshy or
 * Mixamo rigs). Without it, `scale` is the world scale of the hips bone's parent.
 */
export declare function clipGroundSpeed(clip: Pick<AnimationClip, 'duration'> & { tracks: ReadonlyArray<{ name: string; values: ArrayLike<number> }> }, opts?: { root?: (SpeedNode & WorldUpdatable) | null; hips?: RegExp; scale?: number }): number | null;
