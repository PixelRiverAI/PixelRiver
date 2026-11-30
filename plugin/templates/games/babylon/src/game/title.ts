// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// TEMPLATE PLACEHOLDER: show the game's own world here.
// Title backdrop (attract mode) behind the DOM title screen: crates rain onto the platform, pile
// up and tumble off the edges while the camera orbits slowly. Same fixed step as play (tick = one
// step). No input here; core/flow.ts starts the game.

import { PhysicsShapeType, setPhysicsBodyAngularVelocity } from '@babylonjs/lite';
import { TUNING, WORLD } from '../core/constants';
import { rand } from '../core/juice';
import { makeCrates } from './models';
import { BodyPool } from './pool';
import type { World } from './world';

const C = TUNING.crates;

export class TitleBackdrop {
  private readonly crates: BodyPool;
  private shown = false;
  private t = 0;
  private dropIn = 0;

  constructor(private readonly world: World) {
    this.crates = new BodyPool(world.physics, makeCrates(world.engine, world.scene, 14), PhysicsShapeType.BOX, {
      mass: C.mass,
      friction: C.friction,
      restitution: 0.1,
      extents: { x: C.size, y: C.size, z: C.size },
    });
  }

  show(): void {
    this.hide();
    this.shown = true;
    this.t = 0;
    this.world.zoom = WORLD.titleZoom;
    this.world.setFocus(0, 0, 0);
    for (let i = 0; i < 6; i++) this.drop(rand(2, 12));
  }

  hide(): void {
    this.crates.clear();
    this.shown = false;
    this.world.zoom = 1;
    this.world.yaw = 0;
    this.world.particles.clear();
    this.world.collisions.length = 0;
    this.world.triggers.length = 0;
  }

  tick(dt: number): void {
    if (!this.shown) return;
    this.t += dt;
    this.dropIn -= dt;
    if (this.dropIn <= 0) {
      this.dropIn = 0.5;
      this.drop(rand(C.dropHeight[0], C.dropHeight[1]));
    }
    this.world.step();
    this.world.collisions.length = 0;
    this.world.triggers.length = 0;
    for (const s of [...this.crates.active]) if (s.mesh.position.y < -12) this.crates.despawn(s);
    this.world.particles.update(dt);
    this.world.yaw = this.t * WORLD.titleOrbitSpeed;
  }

  private drop(y: number): void {
    const { x: hx, z: hz } = this.world.half;
    const c = this.crates.spawn(rand(-hx * 0.8, hx * 0.8), y, rand(-hz * 0.8, hz * 0.8), rand(0, Math.PI));
    setPhysicsBodyAngularVelocity(this.world.physics, c.body, { x: rand(-2, 2), y: rand(-2, 2), z: rand(-2, 2) });
  }
}
