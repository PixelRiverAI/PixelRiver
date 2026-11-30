// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// TEMPLATE PLACEHOLDER: greybox meshes and materials made in code. Rebuild them to the art
// direction (or load glTF from public/ with loadGltf + addToScene).
// Babylon Lite: mesh factories take the ENGINE, every mesh needs a material and addToScene, and
// all of it must exist before registerScene. Pool what you spawn (removeFromScene disposes a mesh
// for good) and toggle it with show(), i.e. setSubtreeVisible: assigning mesh.visible after
// registration does not re-record the cached render bundles, so a hidden mesh can stay hidden.
// Colors are [r, g, b] tuples in 0..1.

import {
  addToScene,
  createBox,
  createCylinder,
  createSphere,
  createStandardMaterial,
  setParent,
  setSubtreeVisible,
  type EngineContext,
  type Mesh,
  type SceneContext,
  type StandardMaterialProps,
} from '@babylonjs/lite';
import { PALETTE, TUNING } from '../core/constants';

/** '#rrggbb' → [r, g, b] in 0..1. */
export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export interface MaterialOptions {
  emissive?: string;
  /** Below 1 the material is alpha-blended. */
  alpha?: number;
  /** Specular strength 0..1 (greys). */
  specular?: number;
  /** Skip lighting: the output is emissive × diffuse (× thin-instance color), so unlit defaults emissive to white. */
  unlit?: boolean;
}

export function material(color: string, o: MaterialOptions = {}): StandardMaterialProps {
  const m = createStandardMaterial();
  m.diffuseColor = rgb(color);
  const s = o.specular ?? 0.15;
  m.specularColor = [s, s, s];
  if (o.emissive) m.emissiveColor = rgb(o.emissive);
  else if (o.unlit) m.emissiveColor = [1, 1, 1];
  if (o.alpha !== undefined) m.alpha = o.alpha;
  if (o.unlit) m.disableLighting = true;
  return m;
}

/** Show or hide a mesh and its children (bumps Lite's visibility epoch so cached draws update). */
export function show(mesh: Mesh, on: boolean): void {
  setSubtreeVisible(mesh, on);
}

/** Name, material and add to the scene, shown or hidden (`mesh.visible` is read-only: Lite sets it). */
function add(scene: SceneContext, mesh: Mesh, mat: StandardMaterialProps, name: string, visible = true): Mesh {
  mesh.material = mat;
  mesh.name = name;
  setSubtreeVisible(mesh, visible);
  addToScene(scene, mesh);
  return mesh;
}

export interface PlayerModel {
  ball: Mesh;
  /** A dark dot that rolls with the ball, so spin and direction read at a glance. */
  dot: Mesh;
  /** Blob shadow on the floor under the ball (depth cue for jumps). */
  shadow: Mesh;
}

export function makePlayer(engine: EngineContext, scene: SceneContext): PlayerModel {
  const r = TUNING.player.radius;
  const ball = add(scene, createSphere(engine, { diameter: r * 2, segments: 24 }), material(PALETTE.player, { specular: 0.5 }), 'player', false);
  const dot = createSphere(engine, { diameter: r * 0.55, segments: 12 });
  dot.position.set(0, r * 0.62, -r * 0.55);
  add(scene, dot, material(PALETTE.playerDot), 'player-dot', false);
  // setParent (not dot.parent = …) also links ball.children, so show(ball) reaches the dot.
  setParent(dot, ball);
  const shadow = add(scene, createCylinder(engine, { diameter: r * 2.2, height: 0.01, tessellation: 24 }), material(PALETTE.shadow, { alpha: 0.35, unlit: true }), 'player-shadow', false);
  return { ball, dot, shadow };
}

/** Pooled props: created hidden before registerScene, shown when spawned. */
export function makeCrates(engine: EngineContext, scene: SceneContext, count: number): Mesh[] {
  const mats = [material(PALETTE.crate), material(PALETTE.crateDark)];
  return Array.from({ length: count }, (_, i) => add(scene, createBox(engine, TUNING.crates.size), mats[i % 2], `crate${i}`, false));
}

export function makeBoulders(engine: EngineContext, scene: SceneContext, count: number): Mesh[] {
  const mat = material(PALETTE.hazardDark, { specular: 0.4 });
  return Array.from({ length: count }, (_, i) => add(scene, createSphere(engine, { diameter: TUNING.boulders.radius * 2, segments: 16 }), mat, `boulder${i}`, false));
}

/** Flat discs that warn where a boulder will roll in; each has its own material so it can pulse. */
export function makeWarnings(engine: EngineContext, scene: SceneContext, count: number): { mesh: Mesh; mat: StandardMaterialProps }[] {
  return Array.from({ length: count }, (_, i) => {
    const mat = material(PALETTE.danger, { alpha: 0.6, unlit: true });
    const mesh = add(scene, createCylinder(engine, { diameter: 1.6, height: 0.02, tessellation: 32 }), mat, `warning${i}`, false);
    return { mesh, mat };
  });
}

export interface PadModel {
  /** Translucent column: the trigger volume's mesh. */
  column: Mesh;
  plate: Mesh;
  columnMat: StandardMaterialProps;
}

export function makePad(engine: EngineContext, scene: SceneContext): PadModel {
  const s = TUNING.pads.size;
  const columnMat = material(PALETTE.pickupLight, { alpha: 0.22, unlit: true });
  const column = add(scene, createBox(engine, { width: s, height: 1.6, depth: s }), columnMat, 'pad', false);
  const plate = add(scene, createBox(engine, { width: s * 0.92, height: 0.04, depth: s * 0.92 }), material(PALETTE.pickup, { unlit: true }), 'pad-plate', false);
  return { column, plate, columnMat };
}
