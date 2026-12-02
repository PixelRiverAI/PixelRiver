// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The 3D stage: renderer, scene, lights, arena (floor + glowing rim), a camera that fits the
// arena on any screen shape, screenshake, the particle renderer and floating score text.
// Every light is made here at boot and never added, removed or hidden afterwards: the light count is part of
// every lit shader program, so changing it mid-play relinks them all (a freeze of seconds). Point lights come from
// `lights` (acquire one, set its intensity; release turns it to 0).
// Game coordinates: x right, z toward the camera (screen down), y up.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { FONTS, PALETTE, VIEW, WORLD } from '../core/constants';
import { clamp, Particles, shake } from '../core/juice';
import { toLogical, type View } from '../core/scale';
import { floorTexture } from './models';
import { lightPool, type LightPool } from '../playtest/three-warmup.js';

const MAX_PARTICLES = 400;
/** How long a "+10" text rises and fades, in game seconds. */
const FLOAT_TEXT_S = 0.65;

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly particles = new Particles(MAX_PARTICLES);
  /** Arena half extents in world units. */
  readonly half = { x: 13, z: 7.5 };
  /** Extra camera yaw (title screen sway). */
  yaw = 0;
  /** Every point light: the ball's (title or play) and explosion flashes. Never hide one: set its intensity. */
  readonly lights: LightPool<THREE.PointLight>;
  /** Frames drawn per second of wall time, smoothed: the editor's fps readout (play.ts). */
  fps = 0;

  private readonly sun: THREE.DirectionalLight;
  private readonly floor: THREE.Mesh;
  private readonly floorTex: THREE.CanvasTexture;
  private readonly rim = new THREE.Group();
  private readonly rimMat = new THREE.MeshStandardMaterial({ color: PALETTE.rim, emissive: PALETTE.rim, emissiveIntensity: 1.4 });
  private readonly sparks: THREE.InstancedMesh;
  private readonly floaters: HTMLElement;
  /** The "+10" texts in flight and their age in game seconds (updateFloatText). */
  private readonly floating: Array<{ el: HTMLElement; t: number }> = [];
  private distance = 20;
  private targetZ = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly ray = new THREE.Raycaster();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** performance.now() at the last render (the fps meter). */
  private lastPaint = 0;

  constructor(parent: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    parent.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(PALETTE.bg);
    this.scene.fog = new THREE.Fog(PALETTE.bg, 40, 110);
    // Image-based light: glossy and metallic PBR materials (generated glTF models above all) reflect it;
    // without it they reflect black. Lower the intensity rather than removing it.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();
    this.camera = new THREE.PerspectiveCamera(WORLD.fov, window.innerWidth / window.innerHeight, 0.1, 300);

    this.scene.add(new THREE.HemisphereLight(PALETTE.sky, PALETTE.ground, 1.3));
    this.sun = new THREE.DirectionalLight(PALETTE.sun, 2.4);
    this.sun.position.set(8, 22, 12);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);
    this.lights = lightPool(this.scene, { count: 3, make: () => new THREE.PointLight(PALETTE.player, 0, 6, 1.6) });

    this.floorTex = floorTexture();
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ map: this.floorTex, roughness: 0.92, metalness: 0.05 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor, this.rim);

    const apron = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: PALETTE.bgAlt, roughness: 1 }));
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.02;
    this.scene.add(apron);

    this.sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_PARTICLES);
    this.sparks.frustumCulled = false;
    this.sparks.count = 0;
    this.sparks.setColorAt(0, this.tmpColor.set('#ffffff'));
    this.scene.add(this.sparks);

    this.floaters = document.createElement('div');
    this.floaters.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;overflow:hidden';
    document.body.appendChild(this.floaters);
  }

  /** Size the renderer and arena to the view and refit the camera. */
  resize(view: View): void {
    // view.dpr is measured again on every resize: a browser zoom or a move to another monitor changes it
    this.renderer.setPixelRatio(Math.min(view.dpr, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const unit = WORLD.arenaShortSide / VIEW.shortSide;
    this.half.x = (view.w * unit) / 2;
    this.half.z = (view.h * unit) / 2;
    this.floor.scale.set(this.half.x * 2, this.half.z * 2, 1);
    this.floorTex.repeat.set(this.half.x, this.half.z);
    this.buildRim();
    const cam = this.sun.shadow.camera;
    const reach = Math.max(this.half.x, this.half.z) + 2;
    cam.left = -reach;
    cam.right = reach;
    cam.top = reach;
    cam.bottom = -reach;
    cam.far = 80;
    cam.updateProjectionMatrix();
    this.fitCamera();
  }

  /** Mouse steering: where a client-space point hits the floor (null if it misses). */
  pick(clientX: number, clientY: number): THREE.Vector3 | null {
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    return this.ray.ray.intersectPlane(this.ground, new THREE.Vector3());
  }

  /** A world point on screen in game units (core/scale.ts), e.g. to keep it clear of the touch controls. */
  screenPoint(x: number, y: number, z: number): { x: number; y: number } {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return toLogical(((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight);
  }

  /**
   * "+10" text that rises from a world position (DOM, crisp at any resolution). It moves on game time
   * (updateFloatText from the game step), never on wall time: a paused or kit-stepped game shows it where play left it.
   */
  floatText(pos: THREE.Vector3, text: string, color: string = PALETTE.highlight): void {
    const p = pos.clone().project(this.camera);
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText =
      `position:absolute;left:${((p.x + 1) / 2) * 100}%;top:${((1 - p.y) / 2) * 100}%;transform:translate(-50%,-50%) scale(1.3);` +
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

  /** Draw a frame (paint only: shake.update(dt) runs in the game step); shake offsets are world units. */
  render(): void {
    const t = performance.now();
    if (this.lastPaint > 0) this.fps += (1000 / Math.max(1, t - this.lastPaint) - this.fps) * 0.1;
    this.lastPaint = t;
    const s = shake.offset;
    const off = new THREE.Vector3(0, Math.sin(WORLD.tilt), Math.cos(WORLD.tilt)).multiplyScalar(this.distance);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.camera.position.copy(off).add(new THREE.Vector3(s.x, s.y, this.targetZ));
    this.camera.lookAt(s.x * 0.5, 0, this.targetZ);
    this.camera.rotateZ(s.angle);

    const list = this.particles.list;
    const n = Math.min(list.length, MAX_PARTICLES);
    for (let i = 0; i < n; i++) {
      const p = list[i];
      const k = p.life / p.maxLife;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.life * 7, p.life * 5, 0);
      this.dummy.scale.setScalar(p.size * (0.3 + 0.7 * k));
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(i, this.dummy.matrix);
      this.sparks.setColorAt(i, this.tmpColor.set(p.color));
    }
    this.sparks.count = n;
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;

    this.renderer.render(this.scene, this.camera);
  }

  private buildRim(): void {
    for (const child of [...this.rim.children]) {
      this.rim.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
    const t = 0.18;
    const h = 0.35;
    const { x, z } = this.half;
    const bars: [number, number, number, number][] = [
      [0, -z - t / 2, x * 2 + t * 2, t],
      [0, z + t / 2, x * 2 + t * 2, t],
      [-x - t / 2, 0, t, z * 2],
      [x + t / 2, 0, t, z * 2],
    ];
    for (const [cx, cz, w, d] of bars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.rimMat);
      bar.position.set(cx, h / 2, cz);
      this.rim.add(bar);
    }
  }

  /**
   * Pull the camera back until every arena corner fits inside the WORLD.fit* margins, and slide
   * the look-at point so the arena sits centered in the allowed band.
   */
  private fitCamera(): void {
    this.camera.updateProjectionMatrix();
    const corners = [-1, 1].flatMap((sx) => [-1, 1].flatMap((sz) => [0, 1.2].map((y) => new THREE.Vector3(sx * this.half.x, y, sz * this.half.z))));
    const dir = new THREE.Vector3(0, Math.sin(WORLD.tilt), Math.cos(WORLD.tilt));
    const bounds = (d: number, tz: number): { minX: number; maxX: number; minY: number; maxY: number; behind: boolean } => {
      this.camera.position.copy(dir).multiplyScalar(d).add(new THREE.Vector3(0, 0, tz));
      this.camera.lookAt(0, 0, tz);
      this.camera.updateMatrixWorld();
      const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, behind: false };
      for (const c of corners) {
        const p = c.clone().project(this.camera);
        b.minX = Math.min(b.minX, p.x);
        b.maxX = Math.max(b.maxX, p.x);
        b.minY = Math.min(b.minY, p.y);
        b.maxY = Math.max(b.maxY, p.y);
        b.behind ||= p.z >= 1;
      }
      return b;
    };
    const fits = (d: number, tz: number): boolean => {
      const b = bounds(d, tz);
      return !b.behind && b.maxX <= WORLD.fitX && b.minX >= -WORLD.fitX && b.maxY <= WORLD.fitTop && b.minY >= -WORLD.fitBottom;
    };
    const mid = (b: { minY: number; maxY: number }): number => (b.minY + b.maxY) / 2;
    const want = (WORLD.fitTop - WORLD.fitBottom) / 2;
    let tz = 0;
    let d = 20;
    for (let pass = 0; pass < 4; pass++) {
      let lo = 2;
      let hi = 400;
      for (let i = 0; i < 32; i++) {
        const m = (lo + hi) / 2;
        if (fits(m, tz)) hi = m;
        else lo = m;
      }
      d = hi;
      const have = mid(bounds(d, tz));
      const slope = (mid(bounds(d, tz + 0.5)) - have) / 0.5;
      if (Math.abs(slope) > 1e-4) tz = clamp(tz + (want - have) / slope, -this.half.z, this.half.z);
    }
    this.distance = d;
    this.targetZ = tz;
  }
}
