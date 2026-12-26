// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// THE GAME GOES HERE. What stands here is a placeholder, not a game and not a start for one: a grey box every device
// moves and presses. Ten presses win, the edge loses. Replace all of it, and keep what core/flow.ts and main.ts call.
// Put the game's rules in a file of their own that imports no engine (README.md, Rules apart from the picture): this
// file then reads the devices, steps the rules and shows what they say.

import * as THREE from 'three';
import { play } from '../core/audio';
import { TUNING } from '../core/constants';
import { flow, type Game } from '../core/flow';
import { input } from '../core/input';
import { frozen, hitStop, shake } from '../core/juice';
import { emit } from '../core/kit';
import type { Stage } from './stage';

export class PlaceholderGame implements Game {
  presses = 0;
  private readonly box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#999' }));
  private hop = 0;
  /** The run has ended: how it went, and the seconds until its end screen. */
  private end: { won: boolean; left: number } | null = null;

  constructor(private readonly stage: Stage) {
    stage.scene.background = new THREE.Color('#444');
    stage.scene.add(this.box, new THREE.DirectionalLight('#fff', 2));
    // a mouse gives no action in play: here it presses the box, as a finger does, and leads it while held (input.axis)
    input.onPointer(stage.renderer.domElement, (p) => {
      if (p.type === 'down' && p.button === 0 && flow.screen === 'play' && !this.end && stage.pick(p.x, p.y, [this.box])) this.press();
    });
    this.onResize();
  }

  onResize(): void {
    this.stage.frame(10, 6, new THREE.Vector3(0, 0.6, 1));
  }

  title(): void {
    this.start();
  }

  start(): void {
    this.presses = this.hop = 0;
    this.end = null;
    this.box.position.set(0, 0, 0);
  }

  over(): boolean {
    return this.end !== null;
  }

  /** One game step of dt seconds, on the title, in play and behind the end screens; never while the run is paused. */
  update(dt: number): void {
    if (this.end) {
      // the end beat, then its screen, once
      const before = this.end.left;
      this.end.left -= dt;
      if (before > 0 && this.end.left <= 0) flow[this.end.won ? 'victory' : 'gameOver']({ score: this.presses });
    } else if (flow.screen === 'play' && !frozen()) this.move(dt);
    this.hop = Math.max(0, this.hop - dt);
    this.box.scale.setScalar(1 + Math.sin((this.hop / TUNING.box.hop) * Math.PI) * 0.4);
  }

  private move(dt: number): void {
    const { x, y } = input.axis(this.stage.boxOf(this.box));
    this.box.position.x += x * TUNING.box.speed * dt;
    this.box.position.y -= y * TUNING.box.speed * dt;
    if (input.pressed('action')) this.press();
    const { half } = this.stage;
    if (this.presses >= 10) this.finish(true);
    else if (Math.abs(this.box.position.x) > half.x || Math.abs(this.box.position.y) > half.y) this.finish(false);
  }

  private press(): void {
    this.presses += 1;
    this.hop = TUNING.box.hop;
    hitStop(TUNING.feel.hitStopMs);
    shake.add(TUNING.feel.shake);
    this.stage.particles.burst(this.box.position.x, this.box.position.y, { color: '#ccc', speed: [2, 6], size: [0.05, 0.15] });
    play('act');
    emit('pressed', { presses: this.presses });
  }

  finish(won: boolean): void {
    this.end ??= { won, left: Math.max(0.001, TUNING.feel.endDelayMs / 1000) };
  }

  snapshot(): Record<string, unknown> {
    return { presses: this.presses, over: this.over(), box: { x: this.box.position.x, y: this.box.position.y } };
  }

  /** One of each effect that a run shows only later, for the boot's warm-up (none hidden here). */
  effects(): THREE.Object3D[] {
    return [];
  }
}
