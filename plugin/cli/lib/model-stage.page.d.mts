// Types for model-stage.page.mjs (the model stage's page code, whose text ships into the page): what each function
// takes and gives, and the stage the page keeps between calls (window.__pixelriverStage). Imports only page-safe files:
// tsconfig.page.json checks this file.
import type * as Three from 'three';
import type { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RigSummary } from './three-probe.page.mjs';

/** A box as the page measures it: its corners, [x, y, z] each. */
export interface StageBox {
  min: number[];
  max: number[];
}
/** One clip of the model: its name and length in seconds. */
export interface StageClip {
  name: string;
  seconds: number;
}
/** A marker node of the model to draw (model-stage.mts markerNodes): its node index in the file and its name. */
export interface StageMarker {
  node: number;
  name: string;
}
/** What stageLoadProbe gives: the model's clips and meshes and the names of the marker nodes it found, or the reason it did not load. */
export type StageLoaded = { clips: StageClip[]; meshes: number; skinned: number; markers: string[] } | { error: string };
/** What stageFrameProbe gives: nothing to measure, or the bounds at rest on the turntable's axis and over every turn. */
export type StageFramed = { empty: true } | { empty: false; own: StageBox; box: StageBox };
/** One view of the picture: its cell in pixels, its name and the model's turn in degrees; in a strip, its time on the plan's clip. */
export interface StageCell {
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  turn: number;
  at?: number;
}
/** The camera every view shares. */
export interface StageCamera {
  fov: number;
  aspect: number;
  near: number;
  far: number;
  position: number[];
  target: number[];
}
/** One part of the height bar: up to `to` metres, in `colour`, labelled at its top. */
export interface StageBarPart {
  to: number;
  colour: string;
  label: string;
}
/** What stageDrawProbe draws (model-stage.mts stagePlan). */
export interface StagePlan {
  width: number;
  height: number;
  cells: StageCell[];
  camera: StageCamera;
  /** `half`: the grid's half width in metres, `step` its square; `floor`: the solid ground's half width. */
  ground: { half: number; step: number; floor: number };
  bar: { x: number; z: number; width: number; parts: StageBarPart[] };
  marks: Array<{ x: number; z: number; text: string }>;
  colours: { ground: string; grid: string; axis: string; text: string; halo: string; border: string; warn: string; marker: string };
  font: { big: number; small: number };
  /** A strip's clip: each cell poses the model on it at its `at` (null: the pose the model is in). */
  clip: string | null;
  /** A line said along the picture's foot (whether its front was named), `warn` drawn in the warning colour; null: none. */
  caption: { text: string; warn: boolean } | null;
  /** Whether each marker node the stage found is drawn at its place and named, in every cell. */
  markers: boolean;
}
/** One step of the way to a state: fire a trigger, or wait for a one-shot's return to `until`; `speed` meanwhile. */
export type StageChainStep = { fire: string; speed: number } | { until: string; speed: number };
/** How the clip check reaches and plays one state: its chain from the default state, then each part's speed and seconds. */
export interface StageStatePlan {
  state: string;
  chain: StageChainStep[];
  play: Array<{ speed: number; seconds: number }>;
}
/** One state (or clip) played: the clip it ended on, why it was not reached, the frames played, the probe's summary. */
export interface StageStateResult {
  state: string;
  clip: string;
  refused: string | null;
  frames: number;
  summary: RigSummary | null;
}
/** What stageClipProbe gives: the runtime's entered counts and each state's result, or the error it stopped on. */
export type StageClipRun = { entered: Record<string, number>; results: StageStateResult[] } | { error: string; code?: string | null };

/**
 * The parts of the vendored three.js bundle the stage uses (vendor/three-viewer/entry.mjs publishes them as
 * window.__pixelriverThree once it loads), typed by three.js's own declarations.
 */
export type StageThree = Readonly<Pick<typeof Three, 'ACESFilmicToneMapping' | 'AnimationMixer' | 'Box3' | 'BoxGeometry' | 'Color' | 'GridHelper' | 'Group' | 'Mesh' | 'MeshBasicMaterial' | 'MeshStandardMaterial' | 'PerspectiveCamera' | 'PlaneGeometry' | 'PMREMGenerator' | 'Scene' | 'SRGBColorSpace' | 'Vector3' | 'WebGLRenderer'> & {
  GLTFLoader: typeof GLTFLoader;
  RoomEnvironment: typeof RoomEnvironment;
  MeshoptDecoder: typeof MeshoptDecoder;
}>;
/** The stage the page keeps between calls. */
export interface StageState {
  T: StageThree;
  renderer: Three.WebGLRenderer;
  scene: Three.Scene;
  turn: Three.Group;
  offset: Three.Group;
  root: Three.Object3D;
  gltf: GLTF;
  mixer: Three.AnimationMixer | null;
  props: Three.Group | null;
  /** The marker nodes found at load, each with its name. */
  markers: Array<{ n: Three.Object3D; name: string }>;
  /** Each node's own transform as the file has it, kept the first time a clip is posed for a strip (stagePosesProbe). */
  rest?: Array<{ n: Three.Object3D; p: Three.Vector3; q: Three.Quaternion; s: Three.Vector3 }>;
}
declare global {
  interface Window {
    /** The model stage's scene, model and renderer (model-stage.page.mjs); only the stage's own page has it. */
    __pixelriverStage?: StageState;
  }
}

/** In the page: load the bundle and the model and set up the stage. */
export declare const stageLoadProbe: (o: { lib: string; model: string; background: string; markers: StageMarker[] }) => Promise<StageLoaded>;
/** In the page: pose the model, centre it on the turntable's axis and measure its bounds at each turn. */
export declare const stageFrameProbe: (o: { clip: string | null; at: number; turns: number[] }) => StageFramed;
/** In the page: pose the model on `clip` at each of `times` (its place on the axis kept) and measure its bounds over them at `turn`. */
export declare const stagePosesProbe: (o: { clip: string; times: number[]; turn: number }) => StageFramed;
/** In the page: draw the plan; the picture as a PNG data URL. */
export declare const stageDrawProbe: (o: StagePlan) => { png: string };
/** In the page, with the probe: play the states (or every clip) and read the rig measures after each. */
export declare const stageClipProbe: (o: { runtime: string; states: unknown; plans: StageStatePlan[]; dt: number; maxFrames: number }) => Promise<StageClipRun>;
