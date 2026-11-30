// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The 3D stage on Babylon.js Lite (WebGPU) + Havok: engine, scene, lights, the platform, the
// physics world, the follow camera with screenshake, particles and floating score text.
//
// Verified layout: Havok lives on a headless null-engine scene that the game steps itself with a
// fixed step (stepScene); its bodies drive meshes of the rendered WebGPU scene. A frame is drawn
// only on demand: resizeEngine() then renderFrame(engine, 0) (renderFrame never resizes; startEngine
// would, but it also runs its own rAF loop, so the game never calls it).
// GPU device loss: Lite rebuilds the scene on a new device (enableDeviceLostSceneRecovery); while the
// device is gone the game neither steps nor renders, and if recovery fails the game says so.
// Coordinates: x right, y up, +z away from the camera (Babylon is left-handed). Metres.

import HavokPhysics from '@babylonjs/havok';
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url';
import {
  addToScene,
  createBox,
  createDirectionalLight,
  createEngine,
  createFreeCamera,
  createGround,
  createHavokWorld,
  createHemisphericLight,
  createNullEngine,
  createPhysicsAggregate,
  createPickingRay,
  createSceneContext,
  enableDeviceLostSceneRecovery,
  enableThinInstanceDynamicDrawCount,
  getViewMatrix,
  getViewProjectionMatrix,
  onEngineDeviceLost,
  onPhysicsCollision,
  onPhysicsTriggerBodies,
  PhysicsShapeType,
  physicsRaycast,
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
  type PhysicsCollisionInfo,
  type PhysicsTriggerBodyInfo,
  type PhysicsWorld,
  type RaycastResult,
  type ScreenProjectionResult,
  type SceneContext,
  type Vec3,
} from '@babylonjs/lite';
import { FONTS, PALETTE, PHYSICS, TUNING, WORLD } from '../core/constants';
import { damp, Particles, shake } from '../core/juice';
import { toLogical } from '../core/scale';
import { underTouch } from '../ui/touch';
import { material, rgb } from './models';
import { WebGPUStartError } from './webgpu';

const MAX_PARTICLES = 400;
/** How long a "+10" text rises and fades, in game seconds. */
const FLOAT_TEXT_S = 0.65;
const GRID_STEP = 2;
/** Objective arrow: keep the target this far inside the screen edges (CSS px; the top leaves room for the HUD). */
const EDGE = { side: 44, top: 96, bottom: 44 };

/** What the game does when the GPU device goes away (see watchDevice). */
export interface DeviceEvents {
  /** The device is gone: stop the simulation (pause the run). */
  lost(): void;
  /** Lite rebuilt the scene on a new device: rendering is back. */
  recovered(): void;
  /** No new device: tell the player (reload). */
  failed(detail: string): void;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class World {
  readonly particles = new Particles(MAX_PARTICLES);
  /** Physics events from the last step(s). Game code reads them after world.step() and clears them. */
  readonly collisions: PhysicsCollisionInfo[] = [];
  readonly triggers: PhysicsTriggerBodyInfo[] = [];
  /** Fixed steps and drawn frames since load (paused = no steps and no frames). */
  readonly stats = { steps: 0, renders: 0 };
  /** Platform half extents in metres. */
  readonly half = { x: WORLD.width / 2, z: WORLD.depth / 2 };
  /** Camera orbit angle around the focus (title sway) and distance multiplier. */
  yaw = 0;
  zoom = 1;
  /** True from a GPU device loss until Lite recovers it: no steps, no frames. */
  gpuLost = false;
  /** Where the objective is for the player: on screen, shown by the edge arrow, or none set. */
  objective: 'none' | 'on-screen' | 'arrow' = 'none';

  private readonly focus = { x: 0, y: 0, z: 0 };
  private distance: number = WORLD.distance;
  private pitch: number = WORLD.pitch;
  private dirty = true;
  /** Thin-instanced meshes (rebuilt after a device loss, see rebuildInstanced). */
  private grid: Mesh;
  private sparks: Mesh;
  private readonly sparkMatrices = new Float32Array(MAX_PARTICLES * 16);
  private readonly sparkColors = new Float32Array(MAX_PARTICLES * 4);
  private readonly floaters: HTMLElement;
  /** The "+10" texts in flight and their age in game seconds (updateFloatText). */
  private readonly floating: Array<{ el: HTMLElement; t: number }> = [];
  private readonly arrow: HTMLElement;
  private target: Vec3 | null = null;

  private constructor(
    readonly canvas: HTMLCanvasElement,
    readonly engine: EngineContext,
    readonly scene: SceneContext,
    private readonly physEngine: EngineContext,
    private readonly physScene: SceneContext,
    readonly physics: PhysicsWorld,
    readonly camera: FreeCamera,
    device: DeviceEvents,
  ) {
    shake.maxOffset = TUNING.feel.shakeOffset;
    this.buildPlatform();
    this.grid = this.buildGrid();
    this.sparks = this.buildSparks();
    this.floaters = document.createElement('div');
    this.floaters.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;overflow:hidden';
    document.body.appendChild(this.floaters);
    // Edge arrow toward an off-screen objective: a CSS triangle pointing up, rotated toward the target.
    this.arrow = document.createElement('div');
    this.arrow.setAttribute('aria-hidden', 'true');
    this.arrow.style.cssText =
      `position:fixed;left:0;top:0;width:0;height:0;display:none;pointer-events:none;z-index:5;opacity:.9;` +
      `border-left:14px solid transparent;border-right:14px solid transparent;border-bottom:26px solid ${PALETTE.ink};` +
      `filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))`;
    document.body.appendChild(this.arrow);
    this.watchDevice(device);
    // Physics events arrive during stepScene (a post-step drain). Queue them; the game handles them
    // right after its step, outside the physics callback.
    onPhysicsCollision(physics, (info) => {
      if (info.type === 'STARTED') this.collisions.push(info);
    });
    onPhysicsTriggerBodies(physics, (info) => this.triggers.push(info));
  }

  /** WebGPU engine + scene, and Havok on a headless null-engine scene. Throws if the engine cannot start. */
  static async create(parent: HTMLElement, device: DeviceEvents): Promise<World> {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none';
    parent.appendChild(canvas);
    let engine: EngineContext;
    try {
      engine = await createEngine(canvas, { maxDevicePixelRatio: 2, msaaSamples: 4 });
    } catch (err) {
      // No usable WebGPU device: the "needs WebGPU" message, not a generic start failure.
      throw new WebGPUStartError(`WebGPU could not start: ${errorText(err)}`);
    }
    const scene = createSceneContext(engine);
    const [r, g, b] = rgb(PALETTE.bg);
    scene.clearColor = { r, g, b, a: 1 };

    const hemi = createHemisphericLight([0, 1, 0], 0.75);
    hemi.diffuseColor = rgb(PALETTE.sky);
    hemi.groundColor = rgb(PALETTE.ground);
    addToScene(scene, hemi);
    const sun = createDirectionalLight([-0.45, -1, 0.35], 0.9);
    sun.diffuse = rgb(PALETTE.sun);
    addToScene(scene, sun);

    const camera = createFreeCamera({ x: 0, y: 10, z: -12 }, { x: 0, y: 0, z: 0 });
    camera.fov = WORLD.fov;
    camera.nearPlane = 0.1;
    camera.farPlane = 250;
    scene.camera = camera;

    // Havok: the WASM URL comes from Vite (?url), so dev and production builds both find it.
    const hk = await HavokPhysics({ locateFile: () => havokWasmUrl });
    const physEngine = createNullEngine();
    const physScene = createSceneContext(physEngine, { defaultRenderTask: false });
    const physics = createHavokWorld(physScene, hk, { x: 0, y: PHYSICS.gravity, z: 0 });
    return new World(canvas, engine, scene, physEngine, physScene, physics, camera, device);
  }

  /**
   * Device loss. Lite's recovery rebuilds registered scenes on a replacement device for real losses;
   * an explicit device.destroy() ("destroyed") is final and Lite does not recover it, so a loss that
   * no recovery picks up within the same task is reported as failed.
   */
  private watchDevice(device: DeviceEvents): void {
    let recovering = false;
    enableDeviceLostSceneRecovery(this.engine, {
      onLost: () => {
        recovering = true;
      },
      onRecovered: () => {
        recovering = false;
        this.rebuildInstanced();
        this.gpuLost = false;
        this.dirty = true;
        device.recovered();
      },
      onRecoveryFailed: (err) => {
        recovering = false;
        device.failed(errorText(err));
      },
    });
    onEngineDeviceLost(this.engine, (info) => {
      this.gpuLost = true;
      device.lost();
      setTimeout(() => {
        if (this.gpuLost && !recovering) device.failed(info.message || `The device was ${info.reason}.`);
      }, 0);
    });
  }

  /** Build the GPU side once, after every (pooled) mesh was added: registerScene comes last. */
  async register(): Promise<void> {
    await registerScene(this.scene);
  }

  /** One fixed physics step (PHYSICS.stepMs, milliseconds). Events land in collisions / triggers. */
  step(): void {
    stepScene(this.physEngine, this.physScene, PHYSICS.stepMs);
    this.stats.steps += 1;
    this.dirty = true;
  }

  /**
   * Straight-down ray (the jump check). Trigger volumes are skipped by default, and a ray that starts
   * inside a body's shape does not hit that body, so a ray from the ball's centre sees what is below it.
   */
  rayDown(from: Vec3, length: number): RaycastResult {
    return physicsRaycast(this.physics, from, { x: from.x, y: from.y - length, z: from.z });
  }

  /** Recompute the camera distance for the screen shape: portrait screens pull the camera back. */
  resize(): void {
    const aspect = Math.max(0.1, this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight));
    const need = WORLD.viewHalfWidth / (Math.tan(WORLD.fov / 2) * aspect);
    this.distance = Math.min(WORLD.maxDistance, Math.max(WORLD.distance, need));
    this.pitch = aspect < 1 ? WORLD.portraitPitch : WORLD.pitch;
    this.dirty = true;
  }

  /** Smoothly move the camera focus toward a point (call once per step). */
  follow(x: number, y: number, z: number, dt: number): void {
    const k = WORLD.followSharpness;
    this.focus.x = damp(this.focus.x, x, k, dt);
    this.focus.y = damp(this.focus.y, y, k, dt);
    this.focus.z = damp(this.focus.z, z, k, dt);
  }

  /** Jump the camera focus (respawn, new run). */
  setFocus(x: number, y: number, z: number): void {
    this.focus.x = x;
    this.focus.y = y;
    this.focus.z = z;
    this.dirty = true;
  }

  /** Render on demand: something moved, the view resized, or the camera is still shaking. */
  needsRender(paused: boolean): boolean {
    return !this.gpuLost && (this.dirty || (!paused && shake.trauma > 0));
  }

  /** The objective the edge arrow points to (null hides it). */
  setTarget(pos: Vec3 | null): void {
    this.target = pos ? { x: pos.x, y: pos.y, z: pos.z } : null;
    this.dirty = true;
  }

  /** Draw one frame. `dt` (seconds) drives the shake; pass 0 while paused to hold it still. */
  render(dt: number): void {
    if (this.gpuLost) return;
    const s = shake.update(dt);
    const d = this.distance * this.zoom;
    const flat = Math.cos(this.pitch) * d;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Right vector of the camera (for the shake offset); the camera sits behind the focus (-z at yaw 0).
    const rx = cos;
    const rz = -sin;
    const f = this.focus;
    this.camera.position.set(f.x - sin * flat + rx * s.x, f.y + Math.sin(this.pitch) * d + s.y, f.z - cos * flat + rz * s.x);
    this.camera.target.set(f.x + rx * s.x * 0.5, f.y + s.y * 0.5, f.z + rz * s.x * 0.5);
    this.drawParticles();
    resizeEngine(this.engine);
    renderFrame(this.engine, 0);
    this.updateArrow();
    this.stats.renders += 1;
    this.dirty = false;
  }

  /** A world point in canvas CSS pixels (null before the canvas has a size). */
  private project(pos: Vec3): ScreenProjectionResult | null {
    const c = this.canvas;
    if (!c.width || !c.height) return null;
    return projectWorldToScreen(pos, getViewMatrix(this.camera), getViewProjectionMatrix(this.camera, c.width / c.height), {
      viewport: { x: 0, y: 0, width: c.width, height: c.height },
      backingWidth: c.width,
      backingHeight: c.height,
      cssWidth: c.clientWidth,
      cssHeight: c.clientHeight,
    });
  }

  /** Hide the arrow while the objective is on screen; otherwise pin it to the screen edge, pointing at it. */
  private updateArrow(): void {
    const p = this.target ? this.project(this.target) : null;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const inside = (x: number, y: number): boolean => x >= EDGE.side && x <= w - EDGE.side && y >= EDGE.top && y <= h - EDGE.bottom;
    if (!p || !this.target) {
      this.objective = 'none';
      this.arrow.style.display = 'none';
      return;
    }
    if (!p.behindCamera && inside(p.cssX, p.cssY) && !this.underControls(p.cssX, p.cssY)) {
      this.objective = 'on-screen';
      this.arrow.style.display = 'none';
      return;
    }
    // Direction from the screen centre (mirrored when the point is behind the camera), clipped to the inset box.
    const cx = w / 2;
    const cy = h / 2;
    const flip = p.behindCamera ? -1 : 1;
    const dx = (p.cssX - cx) * flip;
    const dy = (p.cssY - cy) * flip;
    const tx = dx > 0 ? (w - EDGE.side - cx) / dx : dx < 0 ? (EDGE.side - cx) / dx : Infinity;
    const ty = dy > 0 ? (h - EDGE.bottom - cy) / dy : dy < 0 ? (EDGE.top - cy) / dy : Infinity;
    const t = Math.max(0, Math.min(tx, ty));
    const rect = this.canvas.getBoundingClientRect();
    const x = rect.left + cx + dx * t;
    const y = rect.top + cy + dy * t;
    const angle = Math.atan2(dy, dx) + Math.PI / 2;
    this.arrow.style.transform = `translate(${x - 14}px, ${y - 13}px) rotate(${angle}rad)`;
    this.arrow.style.display = 'block';
    this.objective = 'arrow';
  }

  /** True when a canvas point (CSS px) lies under a touch control (touchInsets()): the edge arrow points to it then. */
  private underControls(cssX: number, cssY: number): boolean {
    const r = this.canvas.getBoundingClientRect();
    const p = toLogical(r.left + cssX, r.top + cssY);
    return underTouch(p.x, p.y);
  }

  /**
   * "+10" text that rises from a world position (DOM, crisp at any resolution). It moves on game time
   * (updateFloatText from the game step), never on wall time: a paused or kit-stepped game shows it where play left it.
   */
  floatText(pos: Vec3, text: string, color: string = PALETTE.highlight): void {
    const p = this.project(pos);
    if (!p || p.offscreen) return;
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText =
      `position:absolute;left:${p.cssX}px;top:${p.cssY}px;transform:translate(-50%,-50%) scale(1.3);` +
      `font:${FONTS.displayWeight} 24px ${FONTS.display};color:${color};text-shadow:0 2px 0 ${PALETTE.bg},0 0 12px rgba(0,0,0,.6);white-space:nowrap`;
    this.floaters.appendChild(el);
    this.floating.push({ el, t: 0 });
  }

  /** Move the "+10" texts on by one game step (dt seconds): each rises and fades out over FLOAT_TEXT_S. */
  updateFloatText(dt: number): void {
    let keep = 0;
    for (const f of this.floating) {
      f.t += dt;
      if (f.t >= FLOAT_TEXT_S) {
        f.el.remove();
        continue;
      }
      const e = 1 - (1 - f.t / FLOAT_TEXT_S) ** 3;
      f.el.style.transform = `translate(-50%,${-50 - 110 * e}%) scale(${1.3 - 0.3 * e})`;
      f.el.style.opacity = String(1 - e);
      this.floating[keep++] = f;
    }
    this.floating.length = keep;
  }

  /** Remove every "+10" text (back to the title). */
  clearFloatText(): void {
    for (const f of this.floating) f.el.remove();
    this.floating.length = 0;
  }

  /** Mouse steering: where a client-space point hits the floor plane (y = 0), or null. */
  pick(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const vp = getViewProjectionMatrix(this.camera, rect.width / rect.height);
    const ray = createPickingRay(clientX - rect.left, clientY - rect.top, vp, rect.width, rect.height);
    if (!ray || Math.abs(ray.direction[1]) < 1e-6) return null;
    const t = -ray.origin[1] / ray.direction[1];
    if (t < 0) return null;
    return { x: ray.origin[0] + ray.direction[0] * t, z: ray.origin[2] + ray.direction[2] * t };
  }

  /** The floor (createGround is a flat plane: its collider needs explicit extents), slab and rim. */
  private buildPlatform(): void {
    const { engine, scene } = this;
    const W = WORLD.width;
    const D = WORLD.depth;
    const ground = createGround(engine, { width: W, height: D });
    ground.material = material(PALETTE.floor, { specular: 0.05 });
    ground.name = 'ground';
    addToScene(scene, ground);
    createPhysicsAggregate(this.physics, ground, PhysicsShapeType.BOX, {
      mass: 0,
      friction: 0.8,
      restitution: 0.05,
      extents: { x: W, y: 1, z: D },
      center: { x: 0, y: -0.5, z: 0 },
    });

    const slab = createBox(engine, { width: W, height: 1.2, depth: D });
    slab.position.set(0, -0.62, 0);
    slab.material = material(PALETTE.floorSide, { specular: 0 });
    addToScene(scene, slab);

    const rimMat = material(PALETTE.rim, { unlit: true });
    const t = 0.12;
    const bars: [number, number, number, number][] = [
      [0, -D / 2, W + t, t],
      [0, D / 2, W + t, t],
      [-W / 2, 0, t, D],
      [W / 2, 0, t, D],
    ];
    for (const [x, z, w, d] of bars) {
      const bar = createBox(engine, { width: w, height: 0.05, depth: d });
      bar.position.set(x, 0.02, z);
      bar.material = rimMat;
      addToScene(scene, bar);
    }

  }

  /** Floor grid lines as thin instances of one unit box: one draw call for the whole grid. */
  private buildGrid(): Mesh {
    const W = WORLD.width;
    const D = WORLD.depth;
    const lines: number[][] = [];
    for (let x = -W / 2 + GRID_STEP; x < W / 2 - 0.01; x += GRID_STEP) lines.push([x, 0, 0.04, D]);
    for (let z = -D / 2 + GRID_STEP; z < D / 2 - 0.01; z += GRID_STEP) lines.push([0, z, W, 0.04]);
    const grid = createBox(this.engine, 1);
    grid.name = 'grid';
    // The unit box is the instances' prototype: widen its bounds to the platform so it is never culled.
    grid.boundMin = [-W / 2, -0.1, -D / 2];
    grid.boundMax = [W / 2, 0.1, D / 2];
    const m = new Float32Array(lines.length * 16);
    lines.forEach(([x, z, sx, sz], i) => writeMatrix(m, i, x, 0.004, z, sx, 0.008, sz));
    setThinInstances(grid, m, lines.length);
    grid.material = material(PALETTE.grid, { unlit: true });
    addToScene(this.scene, grid);
    return grid;
  }

  /**
   * Lite 1.34's device-loss recovery rebuilds meshes and materials but leaves thin-instance buffers on
   * the lost device (every frame then fails validation). Replace the thin-instanced meshes with fresh
   * ones; meshes added after registerScene are built on the fly.
   */
  private rebuildInstanced(): void {
    removeFromScene(this.scene, this.grid);
    removeFromScene(this.scene, this.sparks);
    this.grid = this.buildGrid();
    this.sparks = this.buildSparks();
  }

  /** Particle renderer: thin instances of a small cube, per-instance color and alpha (life fade). */
  private buildSparks(): Mesh {
    const mesh = createBox(this.engine, 1);
    mesh.name = 'sparks';
    // Instances move anywhere: give the prototype mesh a wide box so it is never frustum-culled.
    mesh.boundMin = [-60, -20, -60];
    mesh.boundMax = [60, 40, 60];
    setThinInstances(mesh, this.sparkMatrices, MAX_PARTICLES);
    setThinInstanceColors(mesh, this.sparkColors);
    enableThinInstanceDynamicDrawCount(mesh);
    mesh.material = material('#ffffff', { unlit: true });
    addToScene(this.scene, mesh);
    return mesh;
  }

  private drawParticles(): void {
    const list = this.particles.list;
    const n = Math.min(list.length, MAX_PARTICLES);
    for (let i = 0; i < n; i++) {
      const p = list[i];
      const k = p.life / p.maxLife;
      const size = p.size * (0.3 + 0.7 * k);
      writeMatrix(this.sparkMatrices, i, p.x, p.y, p.z, size, size, size);
      const [r, g, b] = rgb(p.color);
      this.sparkColors.set([r, g, b, Math.min(1, k * 1.5)], i * 4);
    }
    setThinInstanceCount(this.sparks, n);
    setThinInstanceColors(this.sparks, this.sparkColors);
  }
}

/** Column-major TRS matrix (no rotation) into slot `i` of a thin-instance buffer. */
function writeMatrix(m: Float32Array, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): void {
  const o = i * 16;
  m.fill(0, o, o + 16);
  m[o] = sx;
  m[o + 5] = sy;
  m[o + 10] = sz;
  m[o + 12] = x;
  m[o + 13] = y;
  m[o + 14] = z;
  m[o + 15] = 1;
}
