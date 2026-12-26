// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// THE GAME GOES HERE. What stands here is a placeholder, not a game and not a start for one: a grey box on a slab, which
// every device moves and presses. Ten presses win, falling off loses. Replace all of it, and keep what core/flow.ts and
// main.ts call. Havok owns movement and contact; put the rules above them (a deck, waves, a score) in a file of their own
// that imports no engine (README.md, Rules apart from the picture).

import {
  addToScene, createBox, createDirectionalLight, createHemisphericLight, createPhysicsAggregate, createStandardMaterial,
  getPhysicsBodyLinearVelocity, lockPhysicsBodyRotationAxes, PhysicsShapeType, setPhysicsBodyLinearVelocity, setPhysicsBodyTransform,
  type Mesh, type PhysicsBody, type Vec3,
} from '@babylonjs/lite';
import { play } from '../core/audio';
import { TUNING } from '../core/constants';
import { flow, type Game } from '../core/flow';
import { input } from '../core/input';
import { frozen, hitStop, shake } from '../core/juice';
import { emit } from '../core/kit';
import { rgb, type Stage } from './stage';

const SLAB = { x: 10, y: 0.4, z: 6 };
const BOX = { x: 1, y: 1, z: 1 };

export class PlaceholderGame implements Game {
  presses = 0;
  private readonly box: Mesh;
  private readonly body: PhysicsBody;
  /** The run has ended: how it went, and the seconds until its end screen. */
  private end: { won: boolean; left: number } | null = null;

  constructor(private readonly stage: Stage) {
    const { scene, physics } = stage;
    scene.clearColor = { r: 0.25, g: 0.25, b: 0.25, a: 1 };
    addToScene(scene, createHemisphericLight([0, 1, 0], 0.6));
    addToScene(scene, createDirectionalLight([-0.4, -1, 0.5], 0.8));
    createPhysicsAggregate(physics, this.make('#666666', SLAB, -SLAB.y / 2), PhysicsShapeType.BOX, { mass: 0, extents: SLAB });
    this.box = this.make('#aaaaaa', BOX, 0.5);
    this.body = createPhysicsAggregate(physics, this.box, PhysicsShapeType.BOX, { mass: 1, friction: 0, extents: BOX }).body;
    lockPhysicsBodyRotationAxes(physics, this.body, ['x', 'y', 'z']);
    // a mouse gives no action in play: here it presses the box, as a finger does, and leads it while held (input.axis)
    input.onPointer(stage.canvas, (p) => {
      if (p.type === 'down' && p.button === 0 && flow.screen === 'play' && !this.end && stage.pick(p.x, p.y, [this.box])) this.press();
    });
    this.onResize();
  }

  private make(colour: string, size: Vec3, y: number): Mesh {
    const mesh = createBox(this.stage.engine, { width: size.x, height: size.y, depth: size.z });
    mesh.position.set(0, y, 0);
    mesh.material = Object.assign(createStandardMaterial(), { diffuseColor: rgb(colour) });
    addToScene(this.stage.scene, mesh);
    return mesh;
  }

  onResize(): void {
    this.stage.frame(SLAB.x + 2, SLAB.z + 2, { x: 0, y: 1.2, z: -1 });
  }

  title(): void {
    this.start();
  }

  start(): void {
    this.presses = 0;
    this.end = null;
    setPhysicsBodyTransform(this.stage.physics, this.body, { x: 0, y: 0.5, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    setPhysicsBodyLinearVelocity(this.stage.physics, this.body, { x: 0, y: 0, z: 0 });
  }

  over(): boolean {
    return this.end !== null;
  }

  /** One game step, before the bodies' own; never while the run is paused. */
  update(dt: number): void {
    if (this.end) {
      const before = this.end.left; // the end beat, then its screen, once
      this.end.left -= dt;
      if (before > 0 && this.end.left <= 0) flow[this.end.won ? 'victory' : 'gameOver']({ score: this.presses });
    } else if (flow.screen === 'play' && !frozen()) this.move();
  }

  private move(): void {
    const { x, y } = input.axis(this.stage.boxOf(this.box));
    this.fling({ x: x * TUNING.box.speed, z: -y * TUNING.box.speed });
    if (input.pressed('action')) this.press();
    if (this.presses >= 10) this.finish(true);
    else if (this.box.position.y < -2) this.finish(false);
  }

  private fling(to: Partial<Vec3>): void {
    const { x, y, z } = getPhysicsBodyLinearVelocity(this.stage.physics, this.body);
    setPhysicsBodyLinearVelocity(this.stage.physics, this.body, { x, y, z, ...to });
  }

  private press(): void {
    this.presses += 1;
    this.fling({ y: 9.81 * TUNING.box.hop });
    hitStop(TUNING.feel.hitStopMs);
    shake.add(TUNING.feel.shake);
    const { x, y, z } = this.box.position;
    this.stage.particles.burst(x, y - 0.5, { color: '#cccccc', speed: [2, 5], size: [0.08, 0.2], plane: 'xz', up: [1, 4], gravity: -12 }, z);
    play('act');
    emit('pressed', { presses: this.presses });
  }

  finish(won: boolean): void {
    this.end ??= { won, left: Math.max(0.001, TUNING.feel.endDelayMs / 1000) };
  }

  snapshot(): Record<string, unknown> {
    const { x, y, z } = this.box.position;
    return { presses: this.presses, over: this.over(), box: { x, y, z } };
  }
}
