// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Three.js and the page: the renderer, its size on every window, a lost WebGL context, the pool of point lights, the
// particles of core/juice.ts, and the way between the screen and the scene (pick, boxOf). Nothing here is the game's
// look: set the lights, fog, tone mapping and camera from the art direction, here or in the game's own files.
// Every light is made at boot and none is added, removed or hidden after it: the light count is part of every lit shader,
// so a change links them all again and freezes the frame. Point lights come from `lights`; set their intensity.
// x is right, y up, z toward the camera (input.axis().y is +z on a floor).

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Particles, shake } from '../core/juice';
import type { View } from '../core/scale';
import type { Box } from '../ui/focus';
import { lightPool, type LightPool } from '../playtest/three-warmup.js';

const MAX_PARTICLES = 400;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);
  readonly particles = new Particles(MAX_PARTICLES);
  readonly lights: LightPool<THREE.PointLight>;
  /** Half the width and height of the world the camera shows at the point it looks at (frame()). */
  readonly half = { x: 1, y: 1 };
  /** The graphics context went away (true) or is back (false): pause the run, then warm the shaders again. */
  onLost: (lost: boolean) => void = () => undefined;

  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly sparks: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly colour = new THREE.Color();
  private readonly ray = new THREE.Raycaster();

  constructor(parent: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const canvas = this.renderer.domElement;
    parent.appendChild(canvas);
    canvas.addEventListener('webglcontextlost', () => this.onLost(true));
    canvas.addEventListener('webglcontextrestored', () => {
      this.lightRoom(); // drawn on the graphics card, so it went with the context
      this.onLost(false);
    });
    this.lightRoom();
    this.lights = lightPool(this.scene, { count: 3, make: () => new THREE.PointLight('#fff', 0, 8, 1.6) });

    this.sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_PARTICLES);
    this.sparks.frustumCulled = false;
    this.sparks.count = 0;
    this.sparks.setColorAt(0, this.colour.set('#fff'));
    this.scene.add(this.sparks);
  }

  /** Image-based light: without it glossy and metallic materials (generated glTF models above all) reflect black. */
  private lightRoom(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5; // lower it for a dark scene, never remove it
    pmrem.dispose();
  }

  /** On every resize and turn (core/scale.ts): the pixel ratio too, which a zoom or another monitor changes. */
  resize(view: View): void {
    this.renderer.setPixelRatio(Math.min(view.dpr, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.updateProjectionMatrix();
  }

  /**
   * The one way to move the camera, since render() puts it here every frame: it looks at `look` from the direction `from`, far
   * enough back that a world of w by h units fits the window whatever its shape. Call it again after resize(). A camera that
   * follows, or flies to things of a menu, calls it in every step with a `share` of the way to go, 0..1.
   */
  frame(w: number, h: number, from: THREE.Vector3, look = new THREE.Vector3(), share = 1): void {
    const up = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(h / 2 / up, w / 2 / (up * this.camera.aspect));
    this.half.y = distance * up;
    this.half.x = this.half.y * this.camera.aspect;
    this.eye.lerp(from.clone().setLength(distance).add(look), share);
    this.look.lerp(look, share);
    this.aim();
  }

  private aim(): void {
    const s = shake.offset;
    this.camera.position.set(this.eye.x + s.x, this.eye.y + s.y, this.eye.z);
    this.camera.lookAt(this.look.x + s.x * 0.5, this.look.y, this.look.z);
    this.camera.rotateZ(s.angle);
    this.camera.updateMatrixWorld(); // pick() and boxOf() are right before the next frame is drawn
  }

  /** What stands under a point of the window: the nearest hit of `objects`, or null. */
  pick(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Intersection | null {
    this.ray.setFromCamera(new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, 1 - (clientY / window.innerHeight) * 2), this.camera);
    return this.ray.intersectObjects(objects)[0] ?? null;
  }

  /** Where an object is on the screen now, in CSS pixels, for menu.over(); null while it is hidden or behind the camera. */
  boxOf(object: THREE.Object3D): Box | null {
    for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return null;
    object.updateWorldMatrix(true, false);
    const bounds = new THREE.Box3().setFromObject(object);
    const lo = new THREE.Vector2(Infinity, Infinity);
    const hi = new THREE.Vector2(-Infinity, -Infinity);
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z).project(this.camera);
      if (p.z > 1) return null;
      const at = new THREE.Vector2(((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight);
      lo.min(at);
      hi.max(at);
    }
    return { x: lo.x, y: lo.y, w: hi.x - lo.x, h: hi.y - lo.y };
  }

  /** Draw one frame. The shake and the particles move in the game's step, never here. */
  render(): void {
    this.aim();
    this.particles.list.forEach((p, i) => {
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.life * 7, p.life * 5, 0);
      this.dummy.scale.setScalar(p.size * (p.life / p.maxLife));
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(i, this.dummy.matrix);
      this.sparks.setColorAt(i, this.colour.set(p.color));
    });
    this.sparks.count = this.particles.list.length;
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
}
