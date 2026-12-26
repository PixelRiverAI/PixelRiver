// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// THE GAME GOES HERE. What stands here is a placeholder, not a game and not a start for one: a grey box every device
// moves and presses. Ten presses win, the edge loses. Replace all of it, and keep what core/flow.ts and main.ts call.
// Put the game's rules in a file of their own that knows no canvas (README.md, Rules apart from the picture): this file
// then reads the devices, steps the rules and draws what they say.

import { play } from '../core/audio';
import { TUNING } from '../core/constants';
import { flow, type Game } from '../core/flow';
import { input } from '../core/input';
import { frozen, hitStop, shake } from '../core/juice';
import { emit } from '../core/kit';
import { getView, toLogical } from '../core/scale';
import type { Box } from '../ui/focus';
import type { Stage } from './stage';

export class PlaceholderGame implements Game {
  presses = 0;
  /** The box's middle, from the middle of the view, in cells. */
  private readonly box = { x: 0, y: 0 };
  private hop = 0;
  /** The run has ended: how it went, and the seconds until its end screen. */
  private end: { won: boolean; left: number } | null = null;

  constructor(private readonly stage: Stage) {
    stage.background = '#444';
    // a mouse gives no action in play: here it presses the box, as a finger does, and leads it while held (input.axis). A
    // recording replays this, never a listener of the game's own
    input.onPointer(stage.canvas, (p) => {
      if (p.type !== 'down' || p.button !== 0 || flow.screen !== 'play' || this.end) return;
      const at = toLogical(p.x, p.y);
      const b = this.at();
      if (at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h) this.press();
    });
  }

  /** The length the knobs count in (their u), in game units. */
  get cell(): number {
    const { w, h } = getView();
    return Math.min(w, h) / 12;
  }

  /** Where the box is drawn, in game units. */
  private at(): Box {
    const { w, h } = getView();
    const size = this.cell * (2 + Math.sin((this.hop / TUNING.box.hop) * Math.PI) * 0.6);
    return { x: w / 2 + this.box.x * this.cell - size / 2, y: h / 2 + this.box.y * this.cell - size / 2, w: size, h: size };
  }

  title(): void {
    this.start();
  }

  start(): void {
    this.presses = this.hop = 0;
    this.end = null;
    Object.assign(this.box, { x: 0, y: 0 });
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
  }

  private move(dt: number): void {
    const { x, y } = input.axis(this.stage.boxOf(this.at()));
    this.box.x += x * TUNING.box.speed * dt;
    this.box.y += y * TUNING.box.speed * dt;
    if (input.pressed('action')) this.press();
    const { w, h } = getView();
    if (!this.end && (Math.abs(this.box.x * this.cell) > w / 2 || Math.abs(this.box.y * this.cell) > h / 2)) this.finish(false);
  }

  private press(): void {
    this.presses += 1;
    this.hop = TUNING.box.hop;
    hitStop(TUNING.feel.hitStopMs);
    shake.add(TUNING.feel.shake);
    const { x, y, w, h } = this.at();
    this.stage.particles.burst(x + w / 2, y + h / 2, { color: '#ccc', speed: [w, w * 3], size: [w / 20, w / 8] });
    play('act');
    emit('pressed', { presses: this.presses });
    if (this.presses >= 10) this.finish(true);
  }

  finish(won: boolean): void {
    this.end ??= { won, left: Math.max(0.001, TUNING.feel.endDelayMs / 1000) };
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const { x, y, w, h } = this.at();
    ctx.fillStyle = '#999';
    ctx.fillRect(x, y, w, h);
  }

  snapshot(): Record<string, unknown> {
    return { presses: this.presses, over: this.over(), box: { ...this.box } };
  }
}
