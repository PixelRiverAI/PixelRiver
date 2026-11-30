// Types for three-hold.js (holding one object in a hand: markers, the hand's frame, the socket, game.holds).
import type { Bone, BufferAttribute, Object3D, Vector3 } from 'three';
import type { Joint, Quat, QuatSlot, Vec3, VecSlot, Worlded, WorldUpdatable } from './three-pose.js';

// The members of three's objects the .js reads (it is duck-typed on them, as three-pose.js is): a real Object3D,
// Bone or SkinnedMesh fits, and so does a stand-in that has only these.
/** A node findMarkers() walks: its name, whether it is a mesh or a bone (never a marker), its children. */
export interface MarkerNode {
  name: string;
  isMesh?: boolean;
  isBone?: boolean;
  children?: readonly MarkerNode[];
}
/** A node heldExtent() visits: its world matrix and, on a mesh, the geometry's bounds (computed when missing). */
export interface ExtentNode extends Worlded {
  isMesh?: boolean;
  geometry?: { boundingBox?: { min: Pick<Vector3, 'x' | 'y' | 'z'>; max: Pick<Vector3, 'x' | 'y' | 'z'> } | null; computeBoundingBox?(): void } | null;
}
/** An object heldExtent() measures: its world matrix, and every node under it visited by traverse(). */
export type MeasuredNode = Worlded & WorldUpdatable & { traverse(callback: (object: ExtentNode) => void): void };
/** The object attachHeld() hangs from the hand: walked for its markers, then posed under it (scale, position, quaternion). */
export type HeldNode = MarkerNode & Worlded & WorldUpdatable & { scale: VecSlot; position: VecSlot; quaternion: QuatSlot };
/** A skin attribute as handFrame() reads it: getComponent() when it has one, else array and itemSize. */
export type SkinAttribute = Pick<BufferAttribute, 'count' | 'itemSize'> & { array: ArrayLike<number>; getComponent?(index: number, component: number): number };
/** A bone of the skeleton handFrame() reads: its name and its parent (the bones under the hand). */
export interface SkinBone {
  name: string;
  parent: object | null;
}
/**
 * A skinned mesh as handFrame() reads it: the skeleton's bones and inverse bind matrices, bindMatrix, and the geometry's
 * position, skinIndex and skinWeight attributes (a record by name, as three types a geometry's attributes).
 */
export interface SkinnedLike {
  skeleton: { bones: readonly SkinBone[]; boneInverses: ReadonlyArray<{ elements: ArrayLike<number> }> };
  bindMatrix?: { elements: ArrayLike<number> } | null;
  geometry: { attributes: Readonly<Record<string, SkinAttribute>> };
}

export interface Markers {
  grip?: Object3D;
  muzzle?: Object3D;
  support?: Object3D;
}
export interface HandFrame {
  bone: Bone;
  /** In the hand bone's space. */
  palm: Vec3;
  long: Vec3;
  across: Vec3;
  normal: Vec3;
  /** Bones under the hand: 0 means it cannot close on a grip. */
  fingerJoints: number;
  vertices: number;
}
export interface HoldReport {
  /** Metres, in the world. */
  gripToPalm: number | null;
  /** Degrees off the knuckle line (0 = across the palm). */
  palmVsGrip: number | null;
  /** The held object's drawn length (m, its longest side); null when it has no mesh with a geometry. */
  lengthM: number | null;
  /** The held object's world scale and the hand bone's (0.01 on a Meshy or Mixamo armature). */
  worldScale: number;
  handScale: number;
  fingerJoints: number;
  aimOrigin?: Vec3;
  aimDir?: Vec3;
  twoHanded: boolean;
  supportGap?: number | null;
}
export declare function markerKind(name: string): 'grip' | 'muzzle' | 'support' | null;
export declare function findMarkers(held: MarkerNode): Markers;
/** Add the grip / muzzle / fore empties a model lacks, at points in its own space. */
export declare function addMarkers(held: MarkerNode & { add(object: Object3D): unknown }, points: { grip?: Vec3 | number[]; gripUp?: Vec3 | number[]; muzzle?: Vec3 | number[]; support?: Vec3 | number[] }, opts?: { Object3D?: new () => Object3D }): Markers;
export declare function boreOf(held: MarkerNode & Worlded & WorldUpdatable, markers?: Markers, bore?: Vec3 | number[] | null): Vec3;
/** The hand's palm and axes in the hand bone's space (its own units: cm on a 0.01-scaled armature), from its skinned vertices in the bind pose. */
export declare function handFrame(skinned: SkinnedLike, hand: SkinBone | string): HandFrame;
/**
 * Hang `held` from the hand bone with its grip marker on the palm (+Y along `up`, the bore along `forward`). The hand
 * bone's world scale is cancelled (0.01 on a Meshy or Mixamo armature): the held object keeps the world size it had
 * before the call; `offset` is in metres.
 */
export declare function attachHeld<H extends HeldNode>(hand: Worlded & WorldUpdatable & { add(object: H): unknown }, held: H, opts: { palm: Vec3 | number[]; up: Vec3 | number[]; forward: Vec3 | number[]; bore?: Vec3 | number[] | null; flip?: boolean; offset?: Vec3 | number[] }): { grip: Object3D; muzzle: Object3D | null; support: Object3D | null; handScale: number };
/** The bounds of the held object's meshes in its own space: size, longest side and its axis (0 x, 1 y, 2 z). */
export declare function heldExtent(held: MeasuredNode): { size: Vec3; length: number; axis: 0 | 1 | 2 } | null;
export interface Holds {
  add(id: string, spec: { hand: Worlded; held: MarkerNode & MeasuredNode; frame: Pick<HandFrame, 'palm' | 'across' | 'fingerJoints'>; bore?: Vec3 | number[]; support?: { upper: Joint; lower: Joint; hand: Joint; frame?: Pick<HandFrame, 'palm'>; rest?: ReadonlyMap<Joint, Quat>; pole?: Vec3 | number[] } }): Holds;
  remove(id: string): Holds;
  /** Reach the support hand to the fore marker by IK (after the clip and the aim layer, before rendering). */
  solveSupport(id: string): { error: number; moved: number[] } | null;
  /** game.holds: every hold measured now. */
  state(): Record<string, HoldReport>;
}
export declare function createHolds(): Holds;
