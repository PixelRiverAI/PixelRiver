// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Babylon.js Lite (WebGPU), Havok and the page: the engine and its size on every window, the physics world, a lost graphics
// device, the particles of core/juice.ts, and the way between the screen and the scene (pick, boxOf). Nothing here is the
// game's look: set the lights, clear colour and camera from the art direction, here or in the game's own files.
// Havok's world lives on a scene of its own without graphics, which step() moves by one fixed step; its bodies move the
// meshes of the drawn scene. Never startEngine(): it runs a loop of its own. Every mesh is made before open().
// x is right, y up, z away from the camera (input.axis().y is -z on a floor). Metres, kilograms, seconds.

import HavokPhysics from '@babylonjs/havok';
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url';
import {
  addToScene,
  createBox,
  createEngine,
  createFreeCamera,
  createHavokWorld,
  createNullEngine,
  createPickingRay,
  createSceneContext,
  createStandardMaterial,
  enableDeviceLostSceneRecovery,
  enableThinInstanceDynamicDrawCount,
  getViewMatrix,
  getViewProjectionMatrix,
  onEngineDeviceLost,
  pickMeshesWithRay,
  projectWorldToScreen,
  registerScene,
  removeFromScene,
  renderFrame,
  resizeEngine,
  setThinInstanceColors,
  setThinInstanceCount,
  setThinInstances,
  stepScene,
  type EngineContext,
  type FreeCamera,
  type Mesh,
  type PhysicsWorld,
  type PickingInfo,
  type SceneContext,
  type Vec3,
} from '@babylonjs/lite';
import { Particles, shake } from '../core/juice';
import type { Box } from '../ui/focus';

const MAX_PARTICLES = 400;
const GRAVITY = -9.81;

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** '#rrggbb' as Lite's colours have it: [r, g, b], 0..1. */
export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Why this browser cannot run the game, or null: Lite draws with WebGPU only, and throws without it. */
export async function webgpuProblem(): Promise<string | null> {
  if (!('gpu' in navigator) || !navigator.gpu) return window.isSecureContext ? 'This browser does not support WebGPU.' : 'WebGPU needs a secure page: open the game over https:// or from localhost.';
  try {
    return (await navigator.gpu.requestAdapter()) ? null : 'WebGPU is supported but no graphics adapter is available (it may be disabled or blocklisted).';
  } catch (err) {
    return `WebGPU could not start: ${reason(err)}`;
  }
}

export class Stage {
  readonly particles = new Particles(MAX_PARTICLES);
  /** Half the width and height of the world the camera shows at the point it looks at (frame()). */
  readonly half = { x: 1, y: 1 };
  /** The graphics device went away (true) or is back (false). While it is away nothing steps or draws. */
  gpuLost = false;
  onLost: (lost: boolean) => void = () => undefined;
  /** It is gone for good. */
  onFailed: (detail: string) => void = () => undefined;

  private readonly eye = { x: 0, y: 0, z: -1 };
  private readonly look = { x: 0, y: 0, z: 0 };
  private sparks: Mesh;
  private readonly matrices = new Float32Array(MAX_PARTICLES * 16);
  private readonly colours = new Float32Array(MAX_PARTICLES * 4);

  private constructor(
    readonly canvas: HTMLCanvasElement,
    readonly engine: EngineContext,
    readonly scene: SceneContext,
    readonly camera: FreeCamera,
    readonly physics: PhysicsWorld,
    private readonly bodies: { engine: EngineContext; scene: SceneContext },
  ) {
    this.sparks = this.makeSparks();
    this.watchDevice();
  }

  /** The engine, an empty scene and the physics world. Throws when one of them cannot start. */
  static async create(parent: HTMLElement): Promise<Stage> {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:100%';
    parent.append(canvas);
    const engine = await createEngine(canvas, { maxDevicePixelRatio: 2, msaaSamples: 4 });
    const scene = createSceneContext(engine);
    const camera = createFreeCamera({ x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 0 });
    camera.fov = 0.73;
    camera.nearPlane = 0.1;
    camera.farPlane = 300;
    scene.camera = camera;
    // the WASM's address comes from Vite (?url), so the dev server and a build both find it
    const havok = await HavokPhysics({ locateFile: () => havokWasmUrl });
    const still = createNullEngine();
    const bodies = { engine: still, scene: createSceneContext(still, { defaultRenderTask: false }) };
    return new Stage(canvas, engine, scene, camera, createHavokWorld(bodies.scene, havok, { x: 0, y: GRAVITY, z: 0 }), bodies);
  }

  /** Build the graphics side of every mesh made so far (hidden ones too), before the title. */
  async open(): Promise<void> {
    await registerScene(this.scene);
  }

  /** One fixed step of the bodies. What touched what comes back inside it: keep it in a list and act on it in update(). */
  step(dtMs: number): void {
    stepScene(this.bodies.engine, this.bodies.scene, dtMs);
  }

  /**
   * The one way to move the camera, since render() puts it here every frame: it looks at `look` from the direction `from`, far
   * enough back that a world of w by h units fits the window whatever its shape. Call it again on every resize. A camera that
   * follows, or flies to things of a menu, calls it in every step with a `share` of the way to go, 0..1.
   */
  frame(w: number, h: number, from: Vec3, look: Vec3 = { x: 0, y: 0, z: 0 }, share = 1): void {
    const up = Math.tan(this.camera.fov / 2);
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const distance = Math.max(h / 2 / up, w / 2 / (up * aspect));
    this.half.y = distance * up;
    this.half.x = this.half.y * aspect;
    const k = distance / Math.hypot(from.x, from.y, from.z);
    for (const axis of ['x', 'y', 'z'] as const) {
      this.eye[axis] += (look[axis] + from[axis] * k - this.eye[axis]) * share;
      this.look[axis] += (look[axis] - this.look[axis]) * share;
    }
    this.aim();
  }

  private aim(): void {
    const { x, y } = shake.offset;
    this.camera.position.set(this.eye.x + x, this.eye.y + y, this.eye.z);
    this.camera.target.set(this.look.x + x * 0.5, this.look.y, this.look.z);
  }

  /** What stands under a point of the window: the nearest of `meshes` by their boxes, or null. */
  pick(clientX: number, clientY: number, meshes: Mesh[]): PickingInfo | null {
    const { innerWidth: w, innerHeight: h } = window;
    const ray = createPickingRay(clientX, clientY, getViewProjectionMatrix(this.camera, w / h), w, h);
    const hit = ray && pickMeshesWithRay(meshes.filter((m) => m.visible !== false), ray);
    return hit?.hit ? hit : null;
  }

  /** Where a thing is on the screen now, in CSS pixels, for menu.over(); null while it is hidden or behind the camera. */
  boxOf(...meshes: Mesh[]): Box | null {
    const { innerWidth: w, innerHeight: h } = window;
    const view = getViewMatrix(this.camera);
    const projection = getViewProjectionMatrix(this.camera, w / h);
    const to = { viewport: { x: 0, y: 0, width: w, height: h }, backingWidth: w, backingHeight: h, cssWidth: w, cssHeight: h };
    const xs: number[] = [];
    const ys: number[] = [];
    for (const { visible, boundMin: lo, boundMax: hi, worldMatrix: m } of meshes) {
      if (visible === false || !lo || !hi) continue;
      for (let i = 0; i < 8; i++) {
        const [x, y, z] = [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
        const at = { x: m[0] * x + m[4] * y + m[8] * z + m[12], y: m[1] * x + m[5] * y + m[9] * z + m[13], z: m[2] * x + m[6] * y + m[10] * z + m[14] };
        const p = projectWorldToScreen(at, view, projection, to);
        if (p.behindCamera) return null;
        xs.push(p.cssX);
        ys.push(p.cssY);
      }
    }
    if (!xs.length) return null;
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  /** Draw one frame. The shake and the particles move in the game's step, never here. */
  render(): void {
    if (this.gpuLost) return;
    this.aim();
    this.particles.list.forEach((p, i) => {
      const left = p.life / p.maxLife;
      const size = p.size * left;
      this.matrices.set([size, 0, 0, 0, 0, size, 0, 0, 0, 0, size, 0, p.x, p.y, p.z, 1], i * 16);
      this.colours.set([...rgb(p.color), 1], i * 4);
    });
    setThinInstanceCount(this.sparks, this.particles.list.length);
    setThinInstanceColors(this.sparks, this.colours);
    resizeEngine(this.engine); // renderFrame does not
    renderFrame(this.engine, 0);
  }

  private makeSparks(): Mesh {
    const mesh = createBox(this.engine, 1);
    // the copies go anywhere: a wide box keeps the one they are made of from being left out of the picture
    mesh.boundMin = [-100, -100, -100];
    mesh.boundMax = [100, 100, 100];
    setThinInstances(mesh, this.matrices, MAX_PARTICLES);
    setThinInstanceColors(mesh, this.colours);
    enableThinInstanceDynamicDrawCount(mesh);
    const unlit = createStandardMaterial();
    unlit.disableLighting = true;
    unlit.emissiveColor = [1, 1, 1];
    mesh.material = unlit;
    addToScene(this.scene, mesh);
    return mesh;
  }

  /**
   * Lite builds the scene again on a new device, but for thin instances: make those anew, the game's own in onLost(false).
   * A device that was destroyed is not recovered, and nothing says so but the silence after the loss.
   */
  private watchDevice(): void {
    let recovering = false;
    enableDeviceLostSceneRecovery(this.engine, {
      onLost: () => { recovering = true; },
      onRecovered: () => {
        recovering = false;
        removeFromScene(this.scene, this.sparks);
        this.sparks = this.makeSparks();
        this.gpuLost = false;
        this.onLost(false);
      },
      onRecoveryFailed: (err) => {
        recovering = false;
        this.onFailed(reason(err));
      },
    });
    onEngineDeviceLost(this.engine, (info) => {
      this.gpuLost = true;
      this.onLost(true);
      setTimeout(() => {
        if (this.gpuLost && !recovering) this.onFailed(info.message || `The device was ${info.reason}.`);
      }, 0);
    });
  }
}
