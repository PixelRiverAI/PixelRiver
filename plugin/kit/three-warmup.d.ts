// Types for three-warmup.js (link every program before play; a fixed light pool).
import type { Camera, Light, Object3D, Scene, WebGLProgram, WebGLRenderer, WebGLRenderTarget } from 'three';

// The members of three's objects lightCounts(), lightPool() and relinkWatch() read (the .js is duck-typed on them): a
// real Scene, Light or WebGLRenderer fits, and so does a stand-in that has only these. warmUp() reads most of a
// renderer and takes three's own types.
/** A node lightCounts() walks: hidden ones (and all under them) are skipped; a light counts by its kind. */
export interface LightNode {
  visible?: boolean;
  isLight?: boolean;
  isPointLight?: boolean;
  isSpotLight?: boolean;
  isDirectionalLight?: boolean;
  isHemisphereLight?: boolean;
  isRectAreaLight?: boolean;
  castShadow?: boolean;
  children?: readonly LightNode[];
}
/** A light lightPool() makes and hands out: only its intensity and visibility are set. */
export type PoolLight = Pick<Light, 'intensity' | 'visible'>;
/** A linked program as relinkWatch() keys and names it: by id (else cacheKey), named by its type and name when it has them. */
export type ProgramLike = Pick<WebGLProgram, 'id' | 'cacheKey' | 'name'> & { type?: string };

export interface LightCounts {
  point: number;
  spot: number;
  directional: number;
  hemisphere: number;
  rectArea: number;
  shadows: number;
  /** Set when the counts after the warm-up differ from before it. */
  changedDuringWarmUp?: true;
}
export interface WarmUpReport {
  ms: number;
  /** renderer.info.programs after the warm-up, and how many it linked. */
  programs: number | null;
  linked: number | null;
  textures: number;
  /** Hidden objects shown for it. */
  shown: number;
  effects: number;
  lights: LightCounts;
}
export declare function lightCounts(scene: LightNode): LightCounts;
export interface LightPool<L extends PoolLight = Light> {
  lights: L[];
  acquire(): L | null;
  release(light: L): void;
  readonly free: number;
}
// NoInfer (TypeScript 5.4 or newer) takes L from make() alone, so a three.js Scene, whose add() takes any Object3D, holds
// a pool of PointLights and acquire() hands back a PointLight.
/** Lights made once at boot and never added, removed or hidden after it: acquire() / release() set intensity only. */
export declare function lightPool<L extends PoolLight>(parent: { add(light: NoInfer<L>): unknown }, opts: { count: number; make: () => L }): LightPool<L>;
export interface GlState {
  /** renderer.info.programs now (three drops a program when its last material is disposed). */
  programs: number;
  /** Programs warmed (linked by warmUp); null before the first warm-up. */
  warmed: number | null;
  /** Programs linked after the warm-up (by identity: disposed ones still count); null before the first warm-up. */
  relinked: number | null;
  /** "none", or the late programs' material types (and names), e.g. 'MeshPhysicalMaterial x2'; a link that came with a light-count change says so: 'MeshStandardMaterial (light count changed: point 3 -> 4) x3'. */
  late: string | null;
}
export interface RelinkWatch {
  /** Every program linked now is warmed (warmUp calls it with { scene }: its light counts are kept to name a light-count change). */
  mark(opts?: { scene?: LightNode }): number;
  /** Note programs linked since the warm-up: call it after every render. */
  sample(): void;
  /** game.gl */
  state(): GlState;
}
/** The programs linked after the warm-up, by identity (game.gl): a disposal never reads as a fix, a relink always counts. */
export declare function relinkWatch(renderer: { info: { programs: readonly ProgramLike[] | null } }, opts?: { names?: number }): RelinkWatch;
/**
 * Link every program the game will draw (hidden objects and `effects` too, lights as they are), before play. Load every
 * model first; after a later load await it again with the same `watch`.
 */
export declare function warmUp(renderer: WebGLRenderer, scene: Scene, camera: Camera, opts?: { target?: WebGLRenderTarget | null; effects?: Object3D[]; draw?: boolean; textures?: boolean; watch?: RelinkWatch | null }): Promise<WarmUpReport>;
