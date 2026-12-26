// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// THE GAME GOES HERE. What stands here is a placeholder, not a game and not a start for one: a grey box every device
// moves and presses. Ten presses win, the edge loses. Replace all of it, and keep what core/flow.ts and main.ts call.
// Movement and contact are Phaser's: Arcade bodies in physics groups, with colliders and overlaps. What decides more than
// that (waves, scoring, an economy) goes into a file of its own that imports no engine (README.md, Rules apart from the
// picture), and this scene shows what it says.

import Phaser from 'phaser';
import { play } from '../core/audio';
import { TUNING, VIEW } from '../core/constants';
import { flow, type Game } from '../core/flow';
import { input } from '../core/input';
import { hitStop, shake } from '../core/juice';
import { emit } from '../core/kit';
import { boxOf, fitView, shakeView, viewSize, warmBatches, worldAt } from './view';

/** The box's side in game units; the stock knobs count in it. */
export const BOX = (VIEW.pixelArt ? VIEW.pixelShort : VIEW.shortSide) / 8;

export class PlaceholderGame extends Phaser.Scene implements Game {
  presses = 0;
  private box!: Phaser.Types.Physics.Arcade.ImageWithDynamicBody;
  private burst!: Phaser.GameObjects.Particles.ParticleEmitter;
  /** The run has ended: how it went, and the milliseconds until its end screen. */
  private end: { won: boolean; left: number } | null = null;

  constructor() {
    super('game');
  }

  title(): void {
    this.start();
  }

  /** A fresh run: its numbers now, and create() anew on the next step, so no body, timer or tween of the last one is left. */
  start(): void {
    this.presses = 0;
    this.end = null;
    this.scene.restart();
  }

  over(): boolean {
    return this.end !== null;
  }

  create(): void {
    const { w, h } = viewSize();
    // the edges of the physics world in game units: left alone they are the canvas's device pixels
    const edges = this.physics.world.setBounds(0, 0, w, h).bounds;
    fitView(this, (nw, nh) => {
      edges.setSize(nw, nh);
      this.box.setPosition(Math.min(this.box.x, nw), Math.min(this.box.y, nh));
    });
    shakeView(this);
    this.box = this.physics.add.image(w / 2, h / 2, '__WHITE').setDisplaySize(BOX, BOX).setTint(0x999999);
    this.burst = this.add.particles(0, 0, '__WHITE', { emitting: false, speed: { min: BOX * 2, max: BOX * 6 }, lifespan: 500, scale: { start: BOX / 24, end: 0 }, tint: 0xcccccc });
    // A mouse gives no action in play: here it presses the box, as a finger does, and leads it while held (input.axis).
    const unhear = input.onPointer(this.game.canvas, (p) => {
      const at = worldAt(this, p.x, p.y);
      if (p.type === 'down' && p.button === 0 && flow.screen === 'play' && !this.end && this.box.getBounds().contains(at.x, at.y)) this.press();
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, unhear);
    // Once, behind the loading text: draw one of each effect a run shows only later (a light, a filter, a Graphics shape).
    if (flow.screen === 'boot') {
      warmBatches(this);
      this.burst.explode(1);
    }
  }

  /** One game step, on the title, in play and behind the end screens; never while the run is paused or in a hit-stop. */
  override update(_time: number, ms: number): void {
    if (this.end) {
      // the end beat, then its screen, once
      const before = this.end.left;
      this.end.left -= ms;
      if (before > 0 && this.end.left <= 0) flow[this.end.won ? 'victory' : 'gameOver']({ score: this.presses });
    } else if (flow.screen === 'play') this.move();
  }

  private move(): void {
    const { x, y } = input.axis(boxOf(this.box));
    this.box.setVelocity(x * TUNING.box.speed * BOX, y * TUNING.box.speed * BOX);
    if (input.pressed('action')) this.press();
    if (this.presses >= 10) this.finish(true);
    else if (!this.physics.world.bounds.contains(this.box.x, this.box.y)) this.finish(false);
  }

  private press(): void {
    this.presses += 1;
    hitStop(TUNING.feel.hitStopMs);
    shake.add(TUNING.feel.shake);
    this.tweens.killTweensOf(this.box);
    this.box.setDisplaySize(BOX, BOX);
    this.tweens.add({ targets: this.box, displayWidth: BOX * 1.4, displayHeight: BOX * 1.4, duration: TUNING.box.hop * 500, yoyo: true });
    this.burst.explode(12, this.box.x, this.box.y);
    play('act');
    emit('pressed', { presses: this.presses });
  }

  finish(won: boolean): void {
    this.end ??= { won, left: Math.max(1, TUNING.feel.endDelayMs) };
    this.box.setVelocity(0);
  }

  snapshot(): Record<string, unknown> {
    return { presses: this.presses, over: this.over(), box: this.box && { x: this.box.x, y: this.box.y } };
  }
}
