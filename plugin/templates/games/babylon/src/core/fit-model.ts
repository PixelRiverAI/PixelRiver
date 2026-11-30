// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Fit an imported model (glTF from a generator, Blender or a library) to the game: bounds measured in world space on
// the posed (skinned) meshes with computeMaxExtents, then scaled to a target height and stood on y = 0. Use it on every
// loaded model: a rig exported with a 0.01 armature scale measures 100x off when its size is read from one mesh's local
// boundMin/boundMax (raw geometry, before the node chain), and the model lands giant or off-screen. The CLI's model check
// reports the same rigs (armature-scale, height-off, not-grounded).
//
//   const container = await loadGltf(engine, 'models/hero.glb');
//   fitModel(container, { height: 1.6 });   // before addToScene and registerScene
//   addToScene(scene, container);

import { computeMaxExtents, getContainerMeshes, type AssetContainer, type SceneNode } from '@babylonjs/lite';

export interface FitOptions {
  /** The model's height in world units after fitting (feet to the top of the head in its current pose). */
  height: number;
  /** Stand the lowest point on y = 0 (default true). */
  ground?: boolean;
  /** Centre it on x = 0, z = 0 (default true). */
  center?: boolean;
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface FitResult {
  /** The factor the root's scaling was multiplied by. */
  scale: number;
  /** World-space bounds after fitting. */
  bounds: Bounds;
}

/** World-space bounds of every mesh of a loaded container in its current pose (skinning and morphs included). */
export function modelBounds(container: AssetContainer): Bounds {
  const out: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const e of computeMaxExtents(getContainerMeshes(container))) {
    for (let i = 0; i < 3; i++) {
      if (Number.isFinite(e.minimum[i])) out.min[i] = Math.min(out.min[i], e.minimum[i]);
      if (Number.isFinite(e.maximum[i])) out.max[i] = Math.max(out.max[i], e.maximum[i]);
    }
  }
  return out;
}

/** The container's root node (glTF loads one root TransformNode). */
function rootOf(container: AssetContainer): SceneNode {
  const root = container.entities.find((e): e is SceneNode => 'scaling' in e && 'children' in e);
  if (!root) throw new Error('fitModel: the container has no root node');
  return root;
}

/**
 * Scale the container's root so its posed height is `height`, then ground and centre it (moves the root's position).
 * Call it after loadGltf, before the game parents or moves the root. Throws on a model with no measurable height, so a
 * broken file fails loudly instead of rendering nothing.
 */
export function fitModel(container: AssetContainer, { height, ground = true, center = true }: FitOptions): FitResult {
  const root = rootOf(container);
  const before = modelBounds(container);
  const h = before.max[1] - before.min[1];
  if (!(height > 0) || !(h > 1e-6) || !Number.isFinite(h)) {
    throw new Error(`fitModel: "${root.name || 'model'}" has no measurable height (${h}); check its scale and bounds in a glTF viewer`);
  }
  const scale = height / h;
  root.scaling.set(root.scaling.x * scale, root.scaling.y * scale, root.scaling.z * scale);
  const b = modelBounds(container);
  const p = root.position;
  p.set(p.x + (center ? -(b.min[0] + b.max[0]) / 2 : 0), p.y + (ground ? -b.min[1] : 0), p.z + (center ? -(b.min[2] + b.max[2]) / 2 : 0));
  return { scale, bounds: modelBounds(container) };
}
