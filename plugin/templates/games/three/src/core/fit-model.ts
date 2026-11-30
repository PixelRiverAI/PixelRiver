// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Fit an imported model (glTF from a generator, Blender or a library) to the game: every world matrix updated first,
// bounds measured on the posed (skinned) vertices, then scaled to a target height and stood on y = 0. Use it on every
// loaded model instead of Box3.setFromObject on its own: a rig exported with a 0.01 armature scale measures 100x off
// when the bounds come from the raw geometry or from bone matrices that were never updated, and the model lands giant
// or off-screen. The CLI's model check reports the same rigs (armature-scale, height-off, not-grounded).

import * as THREE from 'three';

export interface FitOptions {
  /** The model's height in world units after fitting (feet to the top of the head in its current pose). */
  height: number;
  /** Stand the lowest point on y = 0 (default true). */
  ground?: boolean;
  /** Centre it on x = 0, z = 0 (default true). */
  center?: boolean;
}

export interface FitResult {
  /** The factor the model's scale was multiplied by. */
  scale: number;
  /** World-space bounds after fitting. */
  box: THREE.Box3;
}

/**
 * World-space bounds of a model in its current pose: world matrices updated from the top of its tree down, and every
 * skinned mesh measured through its bones (Box3 precise mode reads each vertex through the skeleton).
 */
export function modelBounds(root: THREE.Object3D, target = new THREE.Box3()): THREE.Box3 {
  root.updateWorldMatrix(true, false); // its parents
  // its subtree through updateMatrixWorld, never updateWorldMatrix alone: only updateMatrixWorld refreshes a skinned
  // mesh's bindMatrixInverse, and a stale one counts the root's scale twice
  root.updateMatrixWorld(true);
  return target.setFromObject(root, true);
}

/**
 * Scale `root` so its posed height is `height`, then ground and centre it (moves `root.position`). Call it after the
 * model is loaded (and posed, e.g. its idle clip's first frame) and before the game moves it. Throws on a model with
 * no measurable height, so a broken file fails loudly instead of rendering nothing.
 */
export function fitModel(root: THREE.Object3D, { height, ground = true, center = true }: FitOptions): FitResult {
  const box = modelBounds(root);
  const size = box.getSize(new THREE.Vector3());
  if (!(height > 0) || !(size.y > 1e-6) || !Number.isFinite(size.y)) {
    throw new Error(`fitModel: "${root.name || 'model'}" has no measurable height (${size.y}); check its scale and bounds in a glTF viewer`);
  }
  const scale = height / size.y;
  root.scale.multiplyScalar(scale);
  modelBounds(root, box);
  // move by the world-space offset, expressed in the parent's space (the root itself when it has no parent)
  const offset = new THREE.Vector3(center ? -(box.min.x + box.max.x) / 2 : 0, ground ? -box.min.y : 0, center ? -(box.min.z + box.max.z) / 2 : 0);
  const world = root.getWorldPosition(new THREE.Vector3()).add(offset);
  if (root.parent) root.parent.worldToLocal(world);
  root.position.copy(world);
  modelBounds(root, box);
  return { scale, box };
}
