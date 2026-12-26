// The types of ./review-media.page.mjs (the browser code of ./review-media.mts, sent as source text) and the page-facing
// types of ./review-media.mts, which re-exports them. Imports only page-safe files: tsconfig.page.json checks this file.
import type * as Three from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ReviewKit } from './review-kit.page.mjs';

/**
 * A model file modelKit previews or opens: its path (a preview's key) and its address when it names one; strip marks a
 * review strip's preview (nothing here reads it).
 */
export interface ModelFile {
  readonly path: string;
  readonly url?: string | null;
  readonly strip?: boolean;
}
/** A model's facts (modelStats): its meshes, triangles, materials, textures, clip names and size. */
export interface ModelStats {
  meshes: number;
  triangles: number;
  materials: number;
  textures: number;
  animations: string[];
  size?: number[];
}
/**
 * The parts of three.js the vendored viewer publishes as window.__pixelriverThree once m/three-viewer.mjs has loaded
 * (vendor/three-viewer/entry.mjs names them), typed by three.js's own declarations.
 */
export type ThreeViewerParts = Readonly<Pick<typeof Three, 'ACESFilmicToneMapping' | 'AnimationMixer' | 'Box3' | 'Clock' | 'Color' | 'GridHelper' | 'LoadingManager' | 'MathUtils' | 'PerspectiveCamera' | 'PMREMGenerator' | 'Scene' | 'Sphere' | 'SRGBColorSpace' | 'Vector3' | 'WebGLRenderer' | 'REVISION'> & {
  GLTFLoader: typeof GLTFLoader;
  OrbitControls: typeof OrbitControls;
  RoomEnvironment: typeof RoomEnvironment;
  MeshoptDecoder: typeof MeshoptDecoder;
}>;
/**
 * What the weights view counts on a mesh (weightPaint): its vertices, those the joint moves, each fault, and those not
 * checked for faults (the file's own weights were not kept).
 */
export interface WeightCounts { vertices: number; moved: number; unweighted: number; offSum: number; unchecked: number }
/**
 * What the weights view paints, once per geometry a model's skinned meshes draw (skinWeights): the meshes that draw it,
 * four joints and weights per vertex, the weights three moves the mesh by, and the file's own where keepWeights kept
 * them (else null).
 */
export interface SkinWeights {
  readonly geometry: Three.BufferGeometry;
  readonly meshes: Three.SkinnedMesh[];
  readonly joints: Float32Array;
  readonly weights: Float32Array;
  readonly file: Float32Array | null;
}
/**
 * The 3D viewer's shared parts (what modelKit returns). T is the parts the viewer publishes as
 * window.__pixelriverThree; the renderer, camera and model a part takes have no type here.
 */
export interface ModelKitParts {
  /** Have the loader keep each file's skin weights as the file gives them, before three scales them to add up to 1. */
  keepWeights(loader: GLTFLoader): void;
  /** What the weights view paints, per geometry the loaded model's skinned meshes draw. */
  skinWeights(gltf: GLTF): SkinWeights[];
  /**
   * A skinned mesh's colours for the weights view: by the weight a joint moves each vertex by (joint: its index in the
   * skeleton, -2 for one it lacks), or with -1 the file's faults; three values per vertex written into out.
   */
  weightPaint(s: { readonly joints: ArrayLike<number>; readonly weights: ArrayLike<number>; readonly file: ArrayLike<number> | null }, joint: number, out: { [i: number]: number }): WeightCounts;
  /** The weights view's colours (red, green, blue, 0 to 1), for its key: the ramp's stops, the two faults' and unchecked's. */
  readonly weightKey: { readonly ramp: readonly number[][]; readonly unweighted: readonly number[]; readonly offSum: readonly number[]; readonly unchecked: readonly number[] };
  /** A clip's or joint's name from a model's file as a note may send it (one a recipe request takes), else null. */
  sentName(v: unknown): string | null;
  /**
   * What a note says the viewer showed: the view and the picked joint by its file's name; nothing when a joint is picked
   * in the weights view but its name cannot be sent (without it, the note would read as the faults view).
   */
  noteSeen(view: 'skeleton' | 'weights' | null, picked: boolean, name: unknown): { modelView?: 'skeleton' | 'weights'; modelJoint?: string };
  /**
   * Show a clip on a model's mixer (null: the rest pose), paused at `time` or playing from its start; its action. A clip
   * of no length is held paused at 0, as three's loop would make its time NaN.
   */
  startClip(mixer: Three.AnimationMixer, clip: Three.AnimationClip | null, time?: number | null): Three.AnimationAction | null;
  /** The markers a held model carries (its empties named grip, muzzle, support or fore), by the names its file gives them. */
  markerNodes(gltf: GLTF): Array<{ readonly object: Three.Object3D; readonly name: string }>;
  loadThree(): Promise<ThreeViewerParts>;
  cssVar(name: string): string;
  studioScene(T: unknown, renderer: unknown): Three.Scene;
  loadGltf(T: unknown, f: ModelFile): Promise<GLTF>;
  frameModel(T: unknown, camera: unknown, controls: unknown, obj: unknown): unknown;
  modelStats(obj: unknown, gltf: unknown, size: unknown): ModelStats;
  disposeModel(obj: unknown): void;
  /** Fill `el` with the preview of the model at path `p` (a cube until it is made). */
  fillThumb(el: HTMLElement, p: string): void;
  /**
   * Make the preview of `f` in its turn; once made, every element whose `data-model` is its path is filled and gets the
   * event `pixelriver-still`.
   */
  wantThumb(f: ModelFile): void;
  /** The facts of the model whose preview is made (its triangles and size), else null. */
  thumbStats(p: string): ModelStats | null;
  dropThumbs(): void;
  /**
   * Stop making previews and give their renderer back: a preview being made is dropped unmarked (a later wantThumb makes
   * it), and nothing begun before the stop opens a renderer after it.
   */
  stopThumbs(): void;
}
/** modelKit's type, kept outside its text: the function is sent as source text. */
export type ModelKitFn = (K: Pick<ReviewKit, 'h' | 'ic' | 'fill'>, nonce: string, urlOf: (f: ModelFile) => string) => ModelKitParts;
export declare const modelKit: ModelKitFn;

/** What the page gives reviewMedia; ground: the colour of the stage behind a model (default: the stage token). */
export type ReviewMediaHost = {
  url: (n: number) => string; frameUrl: (im: object, k: number) => string; name: (im: object) => string;
  word: (im: object) => string; strip: () => Element | null; grounds: { light: string[]; dark: string[] };
  ground?: () => string;
};
/** One item's view (reviewMedia's VIEWS[kind](im)): its stage element, its row of controls and what it answers. */
export interface ReviewView {
  n: number;
  kind: string;
  el: HTMLElement;
  ctl: HTMLElement | null;
  stop(): void;
  layout?(): void;
  /** Request the Workshop playback controls before the model opens. */
  enableClipReview?(tools: HTMLElement, note: (() => void) | null, actions: HTMLElement): void;
  showPose?(clip: string, ms: number): void;
  /** Pause a model at its current pose and capture its canvas, or null if unavailable. */
  freezePose?(): { url: string; w: number; h: number; modelClip?: string; modelTimeMs?: number; modelView?: 'skeleton' | 'weights'; modelJoint?: string } | null;
  swipe?: boolean;
  key?(k: string): boolean;
  goTo?(at: unknown): void;
  select?(a: number, b: number): void;
  /**
   * What it shows now: `loaded` once its item has loaded and, for a model, a video or a font, `failed` once it cannot
   * (the viewer or the browser refused it), so a caller waiting for it to load stops waiting.
   */
  state(): unknown;
  snap(): unknown;
}
/** What reviewMedia returns. */
export interface ReviewMediaParts {
  VIEWS: Readonly<Partial<Record<string, (im: object) => ReviewView>>>;
  KIND_WORD: Readonly<Partial<Record<string, string>>>;
  KIND_ICON: Readonly<Partial<Record<string, string>>>;
  kindOf(im: object | null | undefined): string;
  pngOf(c: HTMLCanvasElement): string | null;
  thumbEl(im: object): HTMLElement;
  paintWaveThumb(im: object): void;
  hasWave(n: number): boolean;
  /** How the times of a sound of this length (in seconds) are said, wherever they are named. */
  soundTimes(d: number): SoundTimes;
  /** How many of a model's clips any page offers: the viewer's list and a page's own clip buttons alike. */
  clipMost: number;
  /**
   * A lean model view of the .glb at `src`, for a page that is no review: marks without words, no light presets or facts
   * line, turned by the arrow keys too, and stopped by itself once its page drops it. Its state() adds `playing`; when it
   * cannot open the model its element gets `data-failed` and a "viewfail" event.
   */
  modelAt(src: string): ReviewView;
  /** A sound at an address, outside a review: its waveform, play, loop and time. */
  soundAt(src: string): SoundView;
}
/** A sound's view: its picture is the waveform (null while its length is not known); its element gets a "viewplay" event as it starts, so a page with several pauses the others. */
export interface SoundView extends ReviewView { pause(): void; key(k: string): boolean; snap(): { readonly url: string | null; readonly w: number; readonly h: number } | null }
/**
 * The times of one sound, said one way: `at` a moment's number ("12"), `text` it with its unit ("12 ms"), `span` a
 * range whose ends never read alike ("10–14 ms"), `unit` the unit after the number (" ms", " s", or none for a clock).
 */
export interface SoundTimes {
  unit: string;
  at(t: number): string;
  text(t: number): string;
  span(t0: number, t1: number): string;
}
/** reviewMedia's type, kept outside its text: the function is sent as source text. */
export type ReviewMediaFn = (K: ReviewKit, M: ModelKitParts, host: ReviewMediaHost) => ReviewMediaParts;
export declare const reviewMedia: ReviewMediaFn;
