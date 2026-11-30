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
export type ThreeViewerParts = Readonly<Pick<typeof Three, 'ACESFilmicToneMapping' | 'AnimationMixer' | 'Box3' | 'Clock' | 'Color' | 'LoadingManager' | 'MathUtils' | 'PerspectiveCamera' | 'PMREMGenerator' | 'Scene' | 'Sphere' | 'SRGBColorSpace' | 'Vector3' | 'WebGLRenderer' | 'REVISION'> & {
  GLTFLoader: typeof GLTFLoader;
  OrbitControls: typeof OrbitControls;
  RoomEnvironment: typeof RoomEnvironment;
  MeshoptDecoder: typeof MeshoptDecoder;
}>;
/**
 * The 3D viewer's shared parts (what modelKit returns). T is the parts the viewer publishes as
 * window.__pixelriverThree; the renderer, camera and model a part takes have no type here.
 */
export interface ModelKitParts {
  loadThree(): Promise<ThreeViewerParts>;
  cssVar(name: string): string;
  studioScene(T: unknown, renderer: unknown): Three.Scene;
  loadGltf(T: unknown, f: ModelFile): Promise<GLTF>;
  frameModel(T: unknown, camera: unknown, controls: unknown, obj: unknown): unknown;
  modelStats(obj: unknown, gltf: unknown, size: unknown): ModelStats;
  disposeModel(obj: unknown): void;
  fillThumb(el: HTMLElement, p: string): void;
  wantThumb(f: ModelFile): void;
  dropThumbs(): void;
  stopThumbs(): void;
}
/** modelKit's type, kept outside its text: the function is sent as source text. */
export type ModelKitFn = (K: ReviewKit, nonce: string, urlOf: (f: ModelFile) => string) => ModelKitParts;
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
  swipe?: boolean;
  key?(k: string): boolean;
  goTo?(at: unknown): void;
  select?(a: number, b: number): void;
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
}
/** reviewMedia's type, kept outside its text: the function is sent as source text. */
export type ReviewMediaFn = (K: ReviewKit, M: ModelKitParts, host: ReviewMediaHost) => ReviewMediaParts;
export declare const reviewMedia: ReviewMediaFn;
