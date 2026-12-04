// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// EXAMPLE CORE LOOP — REPLACE IT ENTIRELY with the game (rules, shapes, names): move the disc,
// grab pickups, dodge hazards that fly in from the edges after a warning, dash (Space / action
// button) for a burst of speed with invulnerability. 3 lives; TUNING.pickups.toWin pickups win.
// Keep the wiring: flow.hud() for the HUD, flow.gameOver()/flow.victory() to end the run,
// snapshot() for the playtest state, input.endFrame() after each simulated frame, shake/hit-stop
// from core/juice.ts, sounds from core/audio.ts, random() (never Math.random) for anything that
// changes the game (a tween on a physics sprite moves its body, so its randomness is seeded too),
// fxRand for cosmetic randomness that never moves a body (bursts, spin), fadeIn() (wall time, never
// camera.fadeIn) and emit() for every game event a scenario should see.
// The editor surface (declareEditor, development builds only): the player and the pickups are entity types the
// playtest window's Scene tab and Play | Edit pick and move, each with the verbs the owner would use on one of them
// (items); fps and the player's speed are Live readouts. Declare each placed kind of thing of the game the same way, in
// the edit that adds it.

import Phaser from 'phaser';
import { FONTS, PALETTE, TUNING, VIEW } from '../core/constants';
import { flow, type RunResult } from '../core/flow';
import { input } from '../core/input';
import { play } from '../core/audio';
import { approach, clamp, frozen, fxRand, hitStop, lerp, Particles, rand, shake } from '../core/juice';
import { toLogical } from '../core/scale';
import { underTouch } from '../ui/touch';
import { col, drawArena, fitSprite, TEX } from './art';
import { fadeIn, fitCamera, onResize, renderZoom, viewSize } from './view';
import { defineEditor, EDITOR_BUILD, emit, now, random, removeEditor } from '../playtest/index.js';
import type { EntityBox } from '../playtest/index.js';

type Sprite = Phaser.Types.Physics.Arcade.ImageWithDynamicBody;

const P = TUNING.player;
const G = TUNING.pickups;
const H = TUNING.hazards;
const F = TUNING.feel;

interface Run {
  score: number;
  pickups: number;
  lives: number;
  time: number;
  hits: number;
  spawnIn: number;
  invuln: number;
  dash: number;
  dashCooldown: number;
  streak: number;
  streakTimer: number;
  bestStreak: number;
  over: boolean;
}

interface Warning {
  x: number;
  y: number;
  t: number;
}

interface Ring {
  x: number;
  y: number;
  t: number;
  color: string;
}

const freshRun = (): Run => ({
  score: 0,
  pickups: 0,
  lives: TUNING.lives,
  time: 0,
  hits: 0,
  spawnIn: H.graceSeconds,
  invuln: 0,
  dash: 0,
  dashCooldown: 0,
  streak: 0,
  streakTimer: 0,
  bestStreak: 0,
  over: false,
});

const formatTime = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class PlayScene extends Phaser.Scene {
  /** Playtest setup applied by the next create() (set by the 'near-win' scenario in main.ts). */
  static setup: 'near-win' | null = null;
  private run = freshRun();
  private player!: Sprite;
  private pickups!: Phaser.Physics.Arcade.Group;
  private hazards!: Phaser.Physics.Arcade.Group;
  private arena!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private particles = new Particles(400);
  private rings: Ring[] = [];
  private warnings: Warning[] = [];
  private dashDir = { x: 1, y: 0 };
  /** The last pickup id handed out this run (pickup-1, pickup-2, ...): each pickup keeps its id as its name. */
  private pickupSeq = 0;
  /** Each pickup's resting y by id (its bob tween moves the sprite up to 6 units above it). */
  private homeY = new Map<string, number>();

  constructor() {
    super('Play');
  }

  create(): void {
    this.run = freshRun();
    this.pickupSeq = 0;
    this.homeY.clear();
    this.particles.clear();
    this.rings = [];
    this.warnings = [];
    fitCamera(this);
    const { w, h } = viewSize();
    this.arena = this.add.graphics();
    drawArena(this.arena, w, h);
    this.physics.world.setBounds(0, 0, w, h);
    this.pickups = this.physics.add.group();
    this.hazards = this.physics.add.group();
    this.player = fitSprite(this.physics.add.image(w / 2, h / 2, 'player').setDepth(10), P.radius);
    this.player.setCollideWorldBounds(true);
    this.fx = this.add.graphics().setDepth(20);
    for (let i = 0; i < G.onField; i++) this.spawnPickup();
    if (PlayScene.setup === 'near-win') this.nearWin();
    PlayScene.setup = null;
    this.physics.add.overlap(this.player, this.pickups, (_p, item) => this.collect(item as unknown as Sprite));
    this.physics.add.overlap(this.player, this.hazards, (_p, hz) => this.hurt(hz as unknown as Sprite));
    onResize(this, (nw, nh) => this.layout(nw, nh));
    this.declareEditor();
    fadeIn(this, 250);
    input.endFrame();
    this.pushHud();
    const how = input.touch ? 'Tap Dash to dodge' : input.lastSource === 'gamepad' ? 'Ⓐ to dash' : 'Space to dash';
    flow.banner(`Collect ${G.toWin}! ${how}`, 2400);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 1 / 20);
    const s = shake.update(dt);
    const view = viewSize();
    this.cameras.main.centerOn(view.w / 2 + s.x, view.h / 2 + s.y).setRotation(s.angle);
    const stopped = frozen();
    if (stopped !== this.physics.world.isPaused) {
      if (stopped) this.physics.pause();
      else this.physics.resume();
    }
    if (!stopped) {
      this.step(dt);
      this.particles.update(dt);
      input.endFrame();
    }
    this.draw(dt);
  }

  /** Read-only state for the dev test hook. */
  snapshot(): Record<string, unknown> {
    const r = this.run;
    return {
      score: r.score,
      pickups: r.pickups,
      lives: r.lives,
      level: 1,
      time: Math.round(r.time * 10) / 10,
      player: this.player ? { x: Math.round(this.player.x), y: Math.round(this.player.y) } : null,
      hazards: this.hazards ? this.hazards.countActive() : 0,
      entities: (this.hazards?.countActive() ?? 0) + (this.pickups?.countActive() ?? 0),
      dashReady: r.dashCooldown <= 0,
      over: r.over,
    };
  }

  /**
   * A run is on and not ended yet: the Win and Lose test actions (main.ts) are legal. Once it ends, the end card
   * follows after F.endDelayMs and pause waits for it (the flow adapter's runOver in main.ts).
   */
  get running(): boolean {
    return !this.run.over;
  }

  /** The Win and Lose test actions (main.ts): end the run the game's own way. */
  end(outcome: 'win' | 'lose'): void {
    if (this.run.over) return;
    if (outcome === 'win') this.win();
    else this.die();
  }

  /** Playtest setup: one pickup short of the win, the last one a short run to the right, no hazards yet. */
  private nearWin(): void {
    const run = this.run;
    run.pickups = G.toWin - 1;
    run.score = run.pickups * G.points;
    run.spawnIn = 999;
    for (const obj of [...this.pickups.getChildren()]) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    this.homeY.clear();
    this.addPickup(this.player.x + 150, this.player.y);
  }

  private step(dt: number): void {
    const run = this.run;
    run.time += dt;
    run.invuln = Math.max(0, run.invuln - dt);
    run.dashCooldown = Math.max(0, run.dashCooldown - dt);
    run.streakTimer -= dt;
    if (run.streakTimer <= 0) run.streak = 0;
    this.updateHazards(dt);
    if (!run.over) this.movePlayer(dt);
  }

  private movePlayer(dt: number): void {
    const run = this.run;
    const body = this.player.body;
    let { x: ax, y: ay } = input.axis();
    if (input.pointer.down && ax === 0 && ay === 0) {
      // Mouse: hold the button to steer toward the cursor.
      const ptr = toLogical(input.pointer.x, input.pointer.y);
      const dx = ptr.x - this.player.x;
      const dy = ptr.y - this.player.y;
      const d = Math.hypot(dx, dy);
      if (d > 10) {
        const k = Math.min(1, d / 90) / d;
        ax = dx * k;
        ay = dy * k;
      }
    }
    if (input.pressed('action') && run.dashCooldown <= 0) {
      const len = Math.hypot(ax, ay);
      const vlen = Math.hypot(body.velocity.x, body.velocity.y);
      if (len > 0.1) this.dashDir = { x: ax / len, y: ay / len };
      else if (vlen > 1) this.dashDir = { x: body.velocity.x / vlen, y: body.velocity.y / vlen };
      run.dash = P.dashTime;
      run.dashCooldown = P.dashCooldown;
      emit('dash');
      play('jump', 1.15);
      shake.add(0.08);
      this.particles.burst(this.player.x, this.player.y, {
        count: 10,
        color: [PALETTE.player, PALETTE.playerCore],
        speed: [60, 220],
        life: [0.2, 0.4],
      });
    }
    if (run.dash > 0) {
      run.dash -= dt;
      body.setVelocity(this.dashDir.x * P.dashSpeed, this.dashDir.y * P.dashSpeed);
      this.particles.burst(this.player.x, this.player.y, {
        count: 2,
        color: PALETTE.player,
        speed: [10, 40],
        life: [0.15, 0.3],
        size: [5, 9],
        drag: 6,
      });
    } else {
      const moving = ax !== 0 || ay !== 0;
      const rate = (P.maxSpeed / (moving ? P.accelTime : P.decelTime)) * dt;
      body.setVelocity(approach(body.velocity.x, ax * P.maxSpeed, rate), approach(body.velocity.y, ay * P.maxSpeed, rate));
    }
    if (Math.hypot(body.velocity.x, body.velocity.y) > 20) this.player.setRotation(Math.atan2(body.velocity.y, body.velocity.x));
    this.player.setAlpha(run.invuln > 0 && Math.floor(run.invuln * 14) % 2 === 0 ? 0.35 : 1);
  }

  private ramp(): number {
    return clamp((this.run.time - H.graceSeconds) / H.rampSeconds, 0, 1);
  }

  private updateHazards(dt: number): void {
    const run = this.run;
    const { w, h } = viewSize();
    if (!run.over) {
      run.spawnIn -= dt;
      if (run.spawnIn <= 0) {
        run.spawnIn = lerp(H.spawnEveryStart, H.spawnEveryEnd, this.ramp());
        this.warnings.push({ x: rand(40, w - 40), y: rand(40, h - 40), t: H.warningTime });
        const wv = this.warnings[this.warnings.length - 1];
        // Snap the warning to a random edge.
        const side = Math.floor(random() * 4);
        if (side === 0) wv.x = 0;
        else if (side === 1) wv.x = w;
        else if (side === 2) wv.y = 0;
        else wv.y = h;
      }
    }
    for (let i = this.warnings.length - 1; i >= 0; i--) {
      const wv = this.warnings[i];
      wv.t -= dt;
      if (wv.t > 0) continue;
      this.warnings.splice(i, 1);
      if (!run.over) this.spawnHazard(wv.x, wv.y);
    }
    for (const obj of [...this.hazards.getChildren()]) {
      const hz = obj as unknown as Sprite;
      if (hz.x < -90 || hz.x > w + 90 || hz.y < -90 || hz.y > h + 90) hz.destroy();
    }
  }

  private spawnHazard(edgeX: number, edgeY: number): void {
    const { w, h } = viewSize();
    const out = 36;
    const x = edgeX <= 0 ? -out : edgeX >= w ? w + out : edgeX;
    const y = edgeY <= 0 ? -out : edgeY >= h ? h + out : edgeY;
    const hz = fitSprite(this.hazards.create(x, y, 'hazard') as Sprite, H.radius);
    const aim = Math.atan2(this.player.y - y, this.player.x - x) + (random() - 0.5) * 2 * H.aimJitter;
    const speed = lerp(H.speedStart, H.speedEnd, this.ramp());
    hz.body.setVelocity(Math.cos(aim) * speed, Math.sin(aim) * speed);
    hz.body.setAngularVelocity(fxRand(-260, 260));
  }

  private spawnPickup(): void {
    const { w, h } = viewSize();
    const m = G.edgeMargin;
    let x = w / 2;
    let y = h / 2;
    for (let i = 0; i < 30; i++) {
      x = rand(m, w - m);
      y = rand(Math.min(h / 2, m + G.hudMargin), h - m);
      // Never under a touch control (ui/touch.ts): the player could not see it there.
      if (underTouch(x, y, G.radius * 2)) continue;
      if (!this.player || Math.hypot(x - this.player.x, y - this.player.y) >= G.minPlayerDistance) break;
    }
    const item = this.addPickup(x, y);
    item.setScale(0);
    this.tweens.add({ targets: item, scale: 1 / TEX, duration: 320, ease: 'Back.easeOut' });
    this.bob(item, y);
  }

  /** A pickup resting at (x, y), named with its id (pickup-<n>, stable while it lives). */
  private addPickup(x: number, y: number): Sprite {
    this.pickupSeq += 1;
    const item = fitSprite(this.pickups.create(x, y, 'pickup') as Sprite, G.radius + 4).setName(`pickup-${this.pickupSeq}`);
    this.homeY.set(item.name, y);
    return item;
  }

  /** The idle bob of a pickup resting at `y`. */
  private bob(item: Sprite, y: number): void {
    // Seeded, not fxRand: the bob moves the sprite and its Arcade body follows (where a grab connects).
    this.tweens.add({ targets: item, y: y - 6, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: rand(0, 400) });
  }

  private pickupList(): Sprite[] {
    return this.pickups.getChildren() as Sprite[];
  }

  private pickupById(id: string | number): Sprite | null {
    return this.pickupList().find((item) => item.name === String(id)) ?? null;
  }

  private collect(item: Sprite): void {
    const run = this.run;
    if (run.over || !item.active) return;
    const { x, y } = item;
    this.tweens.killTweensOf(item);
    this.homeY.delete(item.name);
    item.destroy();
    run.pickups += 1;
    run.streak += 1;
    run.streakTimer = G.streakWindow;
    run.bestStreak = Math.max(run.bestStreak, run.streak);
    const mult = Math.min(run.streak, 5);
    const pts = G.points * mult;
    run.score += pts;
    emit('pickup', { pickups: run.pickups, score: run.score, x: Math.round(x), y: Math.round(y) });
    play('pickup', 1 + (Math.min(run.streak, 8) - 1) * 0.06);
    shake.add(F.traumaPickup);
    this.particles.burst(x, y, { count: 14, color: [PALETTE.pickup, PALETTE.pickupLight], speed: [120, 380], life: [0.25, 0.6], size: [2, 5], drag: 3.5 });
    this.rings.push({ x, y, t: 0, color: PALETTE.pickup });
    this.popText(x, y - 22, mult > 1 ? `+${pts} x${mult}` : `+${pts}`);
    this.pushHud();
    if (run.pickups >= G.toWin) this.win();
    else this.spawnPickup();
  }

  private hurt(hz: Sprite): void {
    const run = this.run;
    if (run.over || !hz.active || run.invuln > 0 || run.dash > 0) return;
    const away = Math.atan2(this.player.y - hz.y, this.player.x - hz.x);
    this.explode(hz.x, hz.y, 18);
    hz.destroy();
    this.takeHit(away);
  }

  /** A life lost (a hazard, or the editor's "Take a hit"): knocked back along `away` (radians), or the run ends. */
  private takeHit(away: number): void {
    const run = this.run;
    run.lives -= 1;
    run.hits += 1;
    run.streak = 0;
    emit('hit', { lives: run.lives });
    this.pushHud();
    if (run.lives <= 0) {
      this.die();
      return;
    }
    run.invuln = P.iframes;
    play('hit');
    play('hurt');
    shake.add(F.traumaHit);
    hitStop(F.hitStopMs);
    flow.flash(PALETTE.danger);
    this.player.body.setVelocity(Math.cos(away) * P.knockback, Math.sin(away) * P.knockback);
    if (run.lives === 1) flow.banner('Last life!', 1200);
  }

  private die(): void {
    const run = this.run;
    run.over = true;
    emit('death', { time: Math.round(run.time * 10) / 10 });
    const { x, y } = this.player;
    this.explode(x, y, 40, [PALETTE.player, PALETTE.playerCore, PALETTE.hazard]);
    this.rings.push({ x, y, t: 0, color: PALETTE.player });
    this.player.disableBody(true, true);
    play('explosion');
    shake.add(F.traumaDeath);
    hitStop(F.deathStopMs);
    flow.flash(PALETTE.danger, 260);
    this.time.delayedCall(F.endDelayMs, () => flow.gameOver(this.result()));
  }

  private win(): void {
    const run = this.run;
    run.over = true;
    run.invuln = 999;
    this.player.body.setVelocity(0, 0);
    this.warnings = [];
    this.hazards.getChildren().forEach((obj, i) => {
      const hz = obj as unknown as Sprite;
      this.time.delayedCall(i * 70, () => {
        if (!hz.active) return;
        this.explode(hz.x, hz.y, 16);
        play('hit');
        hz.destroy();
      });
    });
    for (let i = 0; i < 4; i++) {
      this.time.delayedCall(i * 140, () =>
        this.particles.burst(this.player.x + fxRand(-60, 60), this.player.y + fxRand(-60, 60), {
          count: 18,
          color: [PALETTE.pickup, PALETTE.player, PALETTE.pickupLight],
          speed: [140, 420],
          life: [0.4, 0.9],
        }),
      );
    }
    flow.banner('Clear!', 900);
    this.time.delayedCall(F.endDelayMs, () => flow.victory(this.result()));
  }

  private result(): RunResult {
    const r = this.run;
    return {
      score: r.score,
      stats: [
        { label: 'Score', value: r.score },
        { label: 'Pickups', value: `${r.pickups} / ${G.toWin}` },
        { label: 'Best streak', value: r.bestStreak },
        { label: 'Time', value: formatTime(r.time) },
      ],
    };
  }

  private explode(x: number, y: number, count: number, colors: string[] = [PALETTE.hazard, PALETTE.hazardDark, PALETTE.highlight]): void {
    this.particles.burst(x, y, { count, color: colors, speed: [100, 420], life: [0.3, 0.8], size: [2, 6], drag: 3 });
    this.rings.push({ x, y, t: 0, color: PALETTE.hazard });
  }

  private popText(x: number, y: number, text: string): void {
    // Pixel art: the bitmap font at 16 px (two canvas pixels a font pixel) at whole positions, a hard shadow one font
    // pixel down in place of the stroke, and no scale pop: a stroke or a fractional scale blurs or breaks its pixels.
    const pixel = VIEW.pixelArt;
    const t = this.add
      .text(Math.round(x), Math.round(y), text, {
        fontFamily: FONTS.display,
        fontSize: pixel ? '16px' : '26px',
        fontStyle: FONTS.displayWeight === '400' ? 'normal' : 'bold',
        color: PALETTE.highlight,
        ...(pixel ? { shadow: { offsetX: 2, offsetY: 2, color: PALETTE.bg, blur: 0, fill: true } } : { stroke: PALETTE.bg, strokeThickness: 5 }),
        resolution: renderZoom(),
      })
      .setOrigin(0.5)
      .setDepth(30);
    this.tweens.add({
      targets: t,
      y: Math.round(y) - 40,
      alpha: { from: 1, to: 0 },
      ...(pixel ? {} : { scale: { from: 1.3, to: 1 } }),
      duration: 650,
      ease: 'Cubic.easeOut',
      ...(pixel ? { onUpdate: () => t.setY(Math.round(t.y)) } : {}),
      onComplete: () => t.destroy(),
    });
  }

  private pushHud(): void {
    const r = this.run;
    flow.hud({ score: r.score, lives: r.lives, maxLives: TUNING.lives, goal: { value: r.pickups, max: G.toWin } });
  }

  private draw(dt: number): void {
    const g = this.fx;
    g.clear();
    const pulse = 0.5 + 0.5 * Math.sin(now() / 45);
    const { w, h } = viewSize();
    for (const wv of this.warnings) {
      const x = clamp(wv.x, 18, w - 18);
      const y = clamp(wv.y, 18, h - 18);
      const a = Math.atan2(h / 2 - y, w / 2 - x);
      const tip = 22;
      g.fillStyle(col(PALETTE.danger), 0.35 + 0.55 * pulse);
      g.fillTriangle(
        x + Math.cos(a) * tip,
        y + Math.sin(a) * tip,
        x + Math.cos(a + 2.4) * 14,
        y + Math.sin(a + 2.4) * 14,
        x + Math.cos(a - 2.4) * 14,
        y + Math.sin(a - 2.4) * 14,
      );
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      ring.t += dt;
      const k = ring.t / 0.4;
      if (k >= 1) {
        this.rings.splice(i, 1);
        continue;
      }
      g.lineStyle(5 * (1 - k), col(ring.color), 1 - k).strokeCircle(ring.x, ring.y, 14 + k * 48);
    }
    for (const p of this.particles.list) {
      const a = p.life / p.maxLife;
      g.fillStyle(col(p.color), a).fillCircle(p.x, p.y, p.size * (0.4 + 0.6 * a));
    }
    const run = this.run;
    if (!run.over && run.dashCooldown > 0) {
      const k = 1 - run.dashCooldown / P.dashCooldown;
      g.lineStyle(3, col(PALETTE.player), 0.6);
      g.beginPath();
      g.arc(this.player.x, this.player.y, P.radius + 12, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
      g.strokePath();
    }
  }

  private layout(w: number, h: number): void {
    this.physics.world.setBounds(0, 0, w, h);
    drawArena(this.arena, w, h);
    this.player.setPosition(clamp(this.player.x, P.radius, w - P.radius), clamp(this.player.y, P.radius, h - P.radius));
    for (const item of [...this.pickupList()]) {
      if (item.x > w - G.edgeMargin || item.y > h - G.edgeMargin) {
        this.tweens.killTweensOf(item);
        this.homeY.delete(item.name);
        item.destroy();
        this.spawnPickup();
      }
    }
  }

  /**
   * The PixelRiver Editor's view of this scene, declared per run under the name 'play' and removed when the scene shuts
   * down. Development builds only: EDITOR_BUILD is a constant false in a production build, so all of it below the
   * first line leaves the bundle there. Every hook acts at once, also while the game is paused (Edit mode pauses it):
   * set moves the sprite, which the next paint draws, and list() reports what set changed.
   */
  private declareEditor(): void {
    if (!EDITOR_BUILD) return;
    const canvas = (): HTMLCanvasElement => this.game.canvas;
    // Paints in the last second, for the fps readout (wall time: the kit's game clock stops while paused).
    const paints: number[] = [];
    const onPaint = (): void => {
      paints.push(performance.now());
      if (paints.length > 240) paints.shift();
    };
    this.events.on(Phaser.Scenes.Events.RENDER, onPaint);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.RENDER, onPaint);
      removeEditor('play');
    });
    const notOver = (): true | string => (this.run.over ? 'Not now: the run is over.' : true);
    defineEditor({
      name: 'play',
      // The camera shows 0..w x 0..h game units over the whole canvas (scenes/view.ts) at any size, device pixel ratio
      // or pixel-art zoom, so the canvas box on the page maps game units to page pixels.
      view: {
        kind: 'custom',
        canvas,
        toScreen: (p) => {
          const r = canvas().getBoundingClientRect();
          const { w, h } = viewSize();
          return r.width > 0 && r.height > 0 ? { x: r.left + (p.x / w) * r.width, y: r.top + (p.y / h) * r.height } : null;
        },
        toWorld: (s) => {
          const r = canvas().getBoundingClientRect();
          const { w, h } = viewSize();
          return r.width > 0 && r.height > 0 ? { x: ((s.x - r.left) / r.width) * w, y: ((s.y - r.top) / r.height) * h } : null;
        },
      },
      types: {
        player: {
          label: 'Player',
          color: PALETTE.player,
          shape: 'circle',
          transform: { move: true },
          create: false,
          remove: false,
          duplicate: false,
          items: [
            {
              id: 'hit',
              label: 'Take a hit',
              hint: 'As if a hazard touched it: a life lost, the flash, shake, hit-stop and knockback.',
              whilePaused: false,
              legal: () => (this.run.over ? 'Not now: the run is over.' : this.run.invuln > 0 ? 'Not now: still invulnerable from the last hit.' : true),
              apply: () => this.takeHit(this.player.rotation + Math.PI),
            },
          ],
        },
        pickup: {
          label: 'Pickup',
          color: PALETTE.pickup,
          shape: 'circle',
          transform: { move: true },
          items: [
            {
              id: 'collect',
              label: 'Collect',
              hint: 'As if the player touched it: the points, the sound and a new pickup.',
              legal: notOver,
              apply: (id) => {
                const item = this.pickupById(id);
                if (!item) throw new Error(`no pickup ${String(id)} on the field`);
                this.collect(item);
              },
            },
          ],
          create: (at) => {
            // no pop-in: a pickup placed while paused shows at once
            const item = this.addPickup(at.x, at.y);
            this.bob(item, at.y);
            return item.name;
          },
        },
      },
      entities: {
        list: () => {
          const out: EntityBox[] = [];
          const d = P.radius * 2;
          if (this.player.active) out.push({ id: 'player', type: 'player', label: 'Player', x: this.player.x, y: this.player.y, w: d, h: d });
          const pd = (G.radius + 4) * 2;
          for (const item of this.pickupList()) {
            out.push({ id: item.name, type: 'pickup', label: item.name.replace('pickup-', 'Pickup '), x: item.x, y: this.homeY.get(item.name) ?? item.y, w: pd, h: pd });
          }
          return out;
        },
        set: (id, patch) => {
          const { w, h } = viewSize();
          if (id === 'player') {
            const x = clamp(patch.x ?? this.player.x, P.radius, w - P.radius);
            const y = clamp(patch.y ?? this.player.y, P.radius, h - P.radius);
            this.player.setPosition(x, y);
            this.player.body.stop();
            this.player.body.updateFromGameObject();
            return;
          }
          const item = this.pickupById(id);
          if (!item) throw new Error(`no pickup ${String(id)} on the field`);
          const x = patch.x ?? item.x;
          const y = patch.y ?? this.homeY.get(item.name) ?? item.y;
          this.tweens.killTweensOf(item);
          item.setScale(1 / TEX).setPosition(x, y);
          item.body.updateFromGameObject();
          this.homeY.set(item.name, y);
          this.bob(item, y);
        },
        remove: (id) => {
          const item = this.pickupById(id);
          if (!item) throw new Error(`no pickup ${String(id)} on the field`);
          this.tweens.killTweensOf(item);
          this.homeY.delete(item.name);
          item.destroy();
        },
      },
      readouts: {
        fps: {
          get: () => {
            const t = performance.now();
            return paints.filter((at) => t - at <= 1000).length;
          },
          label: 'FPS',
          unit: 'fps',
          graph: true,
          min: 0,
        },
        speed: {
          get: () => Math.round(Math.hypot(this.player.body.velocity.x, this.player.body.velocity.y)),
          label: 'Player speed',
          unit: 'u/s',
          graph: true,
          min: 0,
        },
      },
    });
  }
}
