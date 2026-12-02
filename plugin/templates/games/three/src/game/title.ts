// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// TEMPLATE PLACEHOLDER: show the game's own world here.
// Title backdrop (attract mode) behind the DOM title screen: floating pickups and mines, the ball
// cruising around and a slow camera sway. No input here; core/flow.ts starts the game. Cosmetic, so its
// randomness is fxRand (never the seeded random()).

import * as THREE from 'three';
import { fxRand } from '../core/juice';
import { makePickup, makeHazard, makePlayer, sizeHazard, sizePickup, sizePlayer, type PlayerModel } from './models';
import type { World } from './world';

interface Floater {
  obj: THREE.Object3D;
  base: THREE.Vector3;
  phase: number;
  spin: number;
  /** Its size from the live TUNING radius (models.ts). */
  size: (obj: THREE.Object3D) => void;
}

export class TitleBackdrop {
  private readonly root = new THREE.Group();
  private readonly hero: PlayerModel;
  /** The hero's light (a pool light: on while the title shows, intensity 0 otherwise, never hidden). */
  private readonly light: THREE.PointLight | null;
  private floaters: Floater[] = [];
  private t = 0;

  constructor(private readonly world: World) {
    this.hero = makePlayer();
    this.root.add(this.hero.group);
    this.root.visible = false;
    world.scene.add(this.root);
    this.light = world.lights.acquire();
  }

  /** One of each object the title shows later (the warm-up links their programs at boot). */
  effects(): THREE.Object3D[] {
    return [makeHazard(), makePickup()];
  }

  show(): void {
    this.hide();
    this.root.visible = true;
    if (this.light) this.light.intensity = 6;
    this.t = 0;
    const { x: hx, z: hz } = this.world.half;
    for (let i = 0; i < 14; i++) {
      const mine = i % 3 === 0;
      const obj = mine ? makeHazard() : makePickup();
      const base = new THREE.Vector3(fxRand(-hx + 1, hx - 1), fxRand(0.8, 1.8), fxRand(-hz + 1, hz - 1));
      obj.position.copy(base);
      this.root.add(obj);
      this.floaters.push({ obj, base, phase: fxRand(0, Math.PI * 2), spin: fxRand(-1.5, 1.5), size: mine ? sizeHazard : (o) => sizePickup(o) });
    }
  }

  hide(): void {
    for (const f of this.floaters) this.root.remove(f.obj);
    this.floaters = [];
    this.root.visible = false;
    if (this.light) this.light.intensity = 0;
    this.world.yaw = 0;
  }

  update(dt: number): void {
    if (!this.root.visible) return;
    this.t += dt;
    for (const f of this.floaters) {
      f.size(f.obj);
      f.obj.position.y = f.base.y + Math.sin(this.t * 1.6 + f.phase) * 0.25;
      f.obj.rotation.y += f.spin * dt;
      f.obj.rotation.x += f.spin * 0.5 * dt;
    }
    const { x: hx, z: hz } = this.world.half;
    const g = this.hero.group;
    sizePlayer(this.hero);
    const x = Math.cos(this.t * 0.55) * hx * 0.6;
    const z = Math.sin(this.t * 1.1) * hz * 0.55;
    g.rotation.y = Math.atan2(-(z - g.position.z), x - g.position.x);
    g.position.set(x, 0, z);
    this.light?.position.set(x, 0.9, z);
    this.hero.ring.rotation.z += dt * 2;
    this.world.yaw = Math.sin(this.t * 0.2) * 0.3;
  }
}
