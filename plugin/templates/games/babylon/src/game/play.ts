// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// EXAMPLE CORE LOOP — REPLACE IT ENTIRELY with the game (rules, models, names): roll the ball
// (WASD / arrows / touch stick, or hold the mouse button to steer toward the cursor), jump (Space /
// Jump button; a raycast checks the ball is standing on something), reach the glowing pad (a Havok
// trigger volume) to score, dodge the boulders that roll in from the edges after a warning disc,
// and do not fall off the platform. A crate drops from the sky for every pad. 3 lives;
// TUNING.pads.toWin pads win.
// Keep the wiring: tick(dt) is ONE fixed step (game logic → world.step() → physics events), then
// flow.hud() for the HUD, flow.gameOver()/flow.victory() to end the run, snapshot() for the dev
// test hook, input.endFrame() at the end of each tick, shake/hit-stop from core/juice.ts and sounds
// from core/audio.ts. Physics calls take the world first (applyPhysicsImpulse(world, body, …)).

import {
  applyPhysicsImpulse,
  createPhysicsAggregate,
  getPhysicsBodyLinearVelocity,
  markMaterialUboDirty,
  PhysicsShapeType,
  releasePhysicsShape,
  removePhysicsBody,
  setPhysicsBodyAngularVelocity,
  setPhysicsBodyCollisionEventsEnabled,
  setPhysicsBodyLinearVelocity,
  setPhysicsShapeIsTrigger,
  type Mesh,
  type PhysicsAggregate,
  type StandardMaterialProps,
} from '@babylonjs/lite';
import { PALETTE, TUNING, WORLD } from '../core/constants';
import { flow, type RunResult } from '../core/flow';
import { input } from '../core/input';
import { play } from '../core/audio';
import { clamp, fxRand, hitStop, lerp, rand, shake, Tweens } from '../core/juice';
import { makeBoulders, makeCrates, makePad, makePlayer, makeWarnings, show, type PadModel, type PlayerModel } from './models';
import { BodyPool, type Spawned } from './pool';
import type { World } from './world';

const P = TUNING.player;
const G = TUNING.pads;
const C = TUNING.crates;
const B = TUNING.boulders;
const F = TUNING.feel;

interface Run {
  score: number;
  pads: number;
  lives: number;
  time: number;
  hits: number;
  falls: number;
  spawnIn: number;
  invuln: number;
  streak: number;
  streakTimer: number;
  bestStreak: number;
  over: boolean;
  /** Seconds from the end of the run to its end card (TUNING.feel.endDelayMs, 0 included: the card shows at once). */
  endIn: number;
  /** The end card was asked for (flow.gameOver() or flow.victory()). */
  ended: boolean;
  won: boolean;
}

interface Warning {
  mesh: Mesh;
  mat: StandardMaterialProps;
  x: number;
  z: number;
  t: number;
}

const freshRun = (): Run => ({
  score: 0,
  pads: 0,
  lives: TUNING.lives,
  time: 0,
  hits: 0,
  falls: 0,
  spawnIn: B.graceSeconds,
  invuln: 0,
  streak: 0,
  streakTimer: 0,
  bestStreak: 0,
  over: false,
  endIn: 0,
  ended: false,
  won: false,
});

const formatTime = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const round = (n: number): number => Math.round(n * 100) / 100;

export class Play {
  private run = freshRun();
  private readonly player: PlayerModel;
  private ball: PhysicsAggregate | null = null;
  private readonly crates: BodyPool;
  private readonly boulders: BodyPool;
  private readonly warningPool: Warning[];
  private warnings: Warning[] = [];
  private readonly pad: PadModel;
  private padBody: PhysicsAggregate | null = null;
  private padT = 0;
  private grounded = false;
  private jumpBuffer = 0;
  /** Vertical speed at the previous step (a hard landing plays a thud). */
  private lastVy = 0;
  private readonly tweens = new Tweens();
  private active = false;

  constructor(private readonly world: World) {
    const { engine, scene, physics } = world;
    this.player = makePlayer(engine, scene);
    this.crates = new BodyPool(physics, makeCrates(engine, scene, C.max), PhysicsShapeType.BOX, {
      mass: C.mass,
      friction: C.friction,
      restitution: 0.1,
      extents: { x: C.size, y: C.size, z: C.size },
    });
    this.boulders = new BodyPool(physics, makeBoulders(engine, scene, B.max), PhysicsShapeType.SPHERE, {
      mass: B.mass,
      friction: 0.6,
      restitution: 0.2,
      radius: B.radius,
    });
    this.warningPool = makeWarnings(engine, scene, B.max).map((w) => ({ ...w, x: 0, z: 0, t: 0 }));
    this.pad = makePad(engine, scene);
  }

  /** Start a fresh run. */
  reset(): void {
    this.clear();
    this.run = freshRun();
    this.active = true;
    this.spawnBall(0, 2, -3);
    for (let i = 0; i < C.atStart; i++) this.dropCrate();
    this.movePad();
    this.world.setFocus(0, 0, -3);
    input.endFrame();
    this.pushHud();
    const how = input.touch ? 'Tap Jump to clear boulders' : input.lastSource === 'gamepad' ? 'Ⓐ jumps' : 'Space jumps';
    flow.banner(`Roll onto the pads! ${how}`, 2400);
  }

  /** Remove every body and hide every mesh (back to title). */
  clear(): void {
    this.removeBall();
    this.crates.clear();
    this.boulders.clear();
    for (const w of this.warnings) show(w.mesh, false);
    this.warnings = [];
    this.removePad();
    this.tweens.clear();
    this.world.particles.clear();
    this.world.clearFloatText();
    this.world.collisions.length = 0;
    this.world.triggers.length = 0;
    this.active = false;
  }

  /** One fixed step (TUNING times are seconds; dt = PHYSICS.stepMs / 1000). */
  tick(dt: number): void {
    if (!this.active) return;
    const run = this.run;
    run.time += dt;
    run.invuln = Math.max(0, run.invuln - dt);
    run.streakTimer -= dt;
    if (run.streakTimer <= 0) run.streak = 0;
    this.tweens.update(dt);
    this.world.particles.update(dt);
    this.world.updateFloatText(dt);

    // 1. Game logic before the step: steering, jump, spawns.
    if (!run.over) this.steer(dt);
    this.updateBoulders(dt);
    // 2. Physics.
    this.world.step();
    // 3. After the step: events, falls, camera, visuals.
    this.handleEvents();
    this.afterStep(dt);

    if (run.over && !run.ended) {
      // the end card's countdown, once: a delay of 0 shows the card on this step (a guard on endIn > 0 never would)
      run.endIn -= dt;
      if (run.endIn <= 0) {
        run.ended = true;
        if (run.won) flow.victory(this.result());
        else flow.gameOver(this.result());
      }
    }
    input.endFrame();
  }

  /** Read-only state for the dev test hook. */
  snapshot(): Record<string, unknown> {
    const r = this.run;
    const p = this.player.ball.position;
    return {
      score: r.score,
      pads: r.pads,
      lives: r.lives,
      level: 1,
      time: Math.round(r.time * 10) / 10,
      player: { x: round(p.x), y: round(p.y), z: round(p.z) },
      grounded: this.grounded,
      crates: this.crates.active.length,
      crateHeights: this.crates.active.map((c) => round(c.mesh.position.y)),
      boulders: this.boulders.active.length,
      entities: this.crates.active.length + this.boulders.active.length,
      // The current pad (null between runs) and the life losses by cause.
      pad: this.padBody ? { x: round(this.pad.column.position.x), z: round(this.pad.column.position.z) } : null,
      hits: r.hits,
      falls: r.falls,
      invulnerable: r.invuln > 0,
      over: r.over,
    };
  }

  /** The run has ended (the last life or the last pad): its end card follows, and pause waits for it. */
  get over(): boolean {
    return this.active && this.run.over;
  }

  // --- player ---------------------------------------------------------------------------------

  private spawnBall(x: number, y: number, z: number): void {
    this.removeBall();
    const { ball } = this.player;
    ball.position.set(x, y, z);
    ball.rotation.set(0, 0, 0);
    show(ball, true);
    this.ball = createPhysicsAggregate(this.world.physics, ball, PhysicsShapeType.SPHERE, {
      mass: P.mass,
      friction: P.friction,
      restitution: 0.1,
      radius: P.radius,
    });
    // Collision events are off by default: enable them on the ball to hear about boulder hits.
    setPhysicsBodyCollisionEventsEnabled(this.world.physics, this.ball.body, true);
    this.grounded = false;
    this.jumpBuffer = 0;
    this.lastVy = 0;
  }

  private removeBall(): void {
    if (this.ball) {
      removePhysicsBody(this.world.physics, this.ball.body);
      releasePhysicsShape(this.world.physics, this.ball.shape);
      this.ball = null;
    }
    show(this.player.ball, false);
    show(this.player.shadow, false);
  }

  private steer(dt: number): void {
    if (!this.ball) return;
    const physics = this.world.physics;
    const p = this.player.ball.position;
    const axis = input.axis();
    // Screen right is +x; screen up is +z (away from the camera), so the axis' y (down) maps to -z.
    let ax = axis.x;
    let az = -axis.y;
    if (input.pointer.down && ax === 0 && az === 0) {
      // Mouse: hold the button to steer toward the cursor on the floor.
      const hit = this.world.pick(input.pointer.x, input.pointer.y);
      if (hit) {
        const dx = hit.x - p.x;
        const dz = hit.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.3) {
          const k = Math.min(1, d / 2) / d;
          ax = dx * k;
          az = dz * k;
        }
      }
    }
    // Jump check: a short ray down from the ball's centre (it does not hit the ball itself).
    const wasGrounded = this.grounded;
    this.grounded = this.world.rayDown({ x: p.x, y: p.y, z: p.z }, P.radius + P.groundProbe).hasHit;
    this.jumpBuffer = input.pressed('action') ? P.jumpBuffer : Math.max(0, this.jumpBuffer - dt);
    if (this.grounded && !wasGrounded && this.lastVy < -4) {
      play('land', clamp(-this.lastVy / 10, 0.7, 1.3));
      this.world.particles.burst(p.x, p.y - P.radius + 0.05, { count: 6, color: PALETTE.grid, speed: [1, 2.5], life: [0.2, 0.35], size: [0.05, 0.1], plane: 'xz', up: [0.3, 1], gravity: -8 }, p.z);
    }

    const v = getPhysicsBodyLinearVelocity(physics, this.ball.body);
    const grip = 1 - Math.exp(-(this.grounded ? P.grip : P.airGrip) * dt);
    let vy = v.y;
    if (this.jumpBuffer > 0 && this.grounded) {
      vy = P.jumpSpeed;
      this.jumpBuffer = 0;
      play('jump');
      this.world.particles.burst(p.x, p.y - P.radius + 0.05, { count: 8, color: PALETTE.player, speed: [1, 3], life: [0.2, 0.4], size: [0.06, 0.12], plane: 'xz', up: [0.5, 2], gravity: -10 }, p.z);
    }
    setPhysicsBodyLinearVelocity(physics, this.ball.body, {
      x: v.x + (ax * P.maxSpeed - v.x) * grip,
      y: vy,
      z: v.z + (az * P.maxSpeed - v.z) * grip,
    });
    this.lastVy = vy;
  }

  // --- boulders -------------------------------------------------------------------------------

  private ramp(): number {
    return clamp((this.run.time - B.graceSeconds) / B.rampSeconds, 0, 1);
  }

  private updateBoulders(dt: number): void {
    const run = this.run;
    const { x: hx, z: hz } = this.world.half;
    if (!run.over && run.time > B.graceSeconds) {
      run.spawnIn -= dt;
      const free = this.warningPool.find((w) => !this.warnings.includes(w));
      if (run.spawnIn <= 0 && free) {
        run.spawnIn = lerp(B.spawnEvery[0], B.spawnEvery[1], this.ramp());
        const side = Math.floor(rand(0, 4));
        const m = 0.9;
        free.x = side === 0 ? -hx + m : side === 1 ? hx - m : rand(-hx + m, hx - m);
        free.z = side === 2 ? -hz + m : side === 3 ? hz - m : rand(-hz + m, hz - m);
        free.t = B.warningTime;
        free.mesh.position.set(free.x, 0.03, free.z);
        show(free.mesh, true);
        this.warnings.push(free);
      }
    }
    for (const w of [...this.warnings]) {
      w.t -= dt;
      const k = 1 - w.t / B.warningTime;
      w.mesh.scaling.set(0.6 + k * 0.6, 1, 0.6 + k * 0.6);
      w.mat.alpha = 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(run.time * 30));
      markMaterialUboDirty(w.mat); // material edits after registerScene need this
      if (w.t > 0) continue;
      show(w.mesh, false);
      this.warnings = this.warnings.filter((x) => x !== w);
      if (!run.over) this.rollBoulder(w.x, w.z);
    }
  }

  private rollBoulder(x: number, z: number): void {
    const p = this.player.ball.position;
    const aim = Math.atan2(p.z - z, p.x - x) + rand(-B.aimJitter, B.aimJitter);
    const speed = lerp(B.speed[0], B.speed[1], this.ramp());
    const b = this.boulders.spawn(x, B.radius + 0.02, z);
    setPhysicsBodyLinearVelocity(this.world.physics, b.body, { x: Math.cos(aim) * speed, y: 0, z: Math.sin(aim) * speed });
  }

  // --- crates and the pad ---------------------------------------------------------------------

  private dropCrate(): void {
    const { x: hx, z: hz } = this.world.half;
    const c = this.crates.spawn(rand(-hx + 1.5, hx - 1.5), rand(C.dropHeight[0], C.dropHeight[1]), rand(-hz + 1.5, hz - 1.5), rand(0, Math.PI));
    setPhysicsBodyAngularVelocity(this.world.physics, c.body, { x: rand(-2, 2), y: rand(-2, 2), z: rand(-2, 2) });
  }

  /**
   * Put the pad somewhere new: a static box flagged as a trigger (no collision response, only events).
   * It prefers a spot the follow camera shows (beside and ahead of the ball), so the objective is in
   * view; anywhere else on the platform, the HUD's edge arrow points to it (world.setTarget).
   */
  private movePad(): void {
    this.removePad();
    const { x: hx, z: hz } = this.world.half;
    const p = this.player.ball.position;
    const m = G.edgeMargin;
    const clampX = (v: number): number => clamp(v, -hx + m, hx - m);
    const clampZ = (v: number): number => clamp(v, -hz + m, hz - m);
    let x = 0;
    let z = 0;
    for (let i = 0; i < 40; i++) {
      const inView = i < 30;
      x = inView ? clampX(p.x + rand(-G.inView.x, G.inView.x)) : rand(-hx + m, hx - m);
      z = inView ? clampZ(p.z + rand(G.inView.z[0], G.inView.z[1])) : rand(-hz + m, hz - m);
      if (Math.hypot(x - p.x, z - p.z) >= G.minPlayerDistance) break;
    }
    const { column, plate } = this.pad;
    column.position.set(x, 0.8, z);
    plate.position.set(x, 0.02, z);
    show(column, true);
    show(plate, true);
    // Explicit extents (never scaled by mesh.scaling, so the pop-in tween below is visual only).
    this.padBody = createPhysicsAggregate(this.world.physics, column, PhysicsShapeType.BOX, {
      mass: 0,
      extents: { x: G.size, y: 1.6, z: G.size },
    });
    // The aggregate option isTriggerShape is ignored by Lite: flag the shape itself.
    setPhysicsShapeIsTrigger(this.world.physics, this.padBody.shape, true);
    this.world.setTarget({ x, y: 0.4, z });
    this.tweens.add({
      duration: 0.35,
      ease: 'outBack',
      onUpdate: (k) => {
        column.scaling.set(Math.max(0.01, k), Math.max(0.01, k), Math.max(0.01, k));
        plate.scaling.set(Math.max(0.01, k), 1, Math.max(0.01, k));
      },
    });
  }

  private removePad(): void {
    if (this.padBody) {
      removePhysicsBody(this.world.physics, this.padBody.body);
      releasePhysicsShape(this.world.physics, this.padBody.shape);
      this.padBody = null;
    }
    show(this.pad.column, false);
    show(this.pad.plate, false);
    this.world.setTarget(null);
  }

  // --- events ---------------------------------------------------------------------------------

  private handleEvents(): void {
    const ballBody = this.ball?.body ?? null;
    const padBody = this.padBody?.body ?? null;
    for (const t of this.world.triggers) {
      if (t.type !== 'ENTERED' || !ballBody || !padBody) continue;
      const pair = (t.bodyA === padBody && t.bodyB === ballBody) || (t.bodyB === padBody && t.bodyA === ballBody);
      if (pair && !this.run.over) {
        this.scorePad();
        break;
      }
    }
    for (const c of this.world.collisions) {
      if (!ballBody) break;
      const other = c.collider === ballBody ? c.collidedAgainst : c.collidedAgainst === ballBody ? c.collider : null;
      const boulder = this.boulders.find(other);
      if (boulder) this.hitBy(boulder);
    }
    this.world.triggers.length = 0;
    this.world.collisions.length = 0;
  }

  private scorePad(): void {
    const run = this.run;
    const { x, z } = this.pad.column.position;
    run.pads += 1;
    run.streak += 1;
    run.streakTimer = G.streakWindow;
    run.bestStreak = Math.max(run.bestStreak, run.streak);
    const mult = Math.min(run.streak, 5);
    const pts = G.points * mult;
    run.score += pts;
    play('pickup', 1 + (Math.min(run.streak, 8) - 1) * 0.06);
    shake.add(F.traumaPickup);
    this.world.particles.burst(x, 0.6, { count: 20, color: [PALETTE.pickup, PALETTE.pickupLight], speed: [2, 6], life: [0.3, 0.7], size: [0.08, 0.16], plane: 'xz', up: [2, 7], gravity: -14, drag: 2 }, z);
    this.world.floatText({ x, y: 1.8, z }, mult > 1 ? `+${pts} x${mult}` : `+${pts}`);
    this.pushHud();
    if (run.pads >= G.toWin) this.win();
    else {
      this.movePad();
      this.dropCrate();
    }
  }

  private hitBy(b: Spawned): void {
    const run = this.run;
    if (run.over || run.invuln > 0 || !this.ball) return;
    const p = this.player.ball.position;
    const bx = b.mesh.position.x;
    const bz = b.mesh.position.z;
    this.explode(bx, b.mesh.position.y, bz, 18);
    this.boulders.despawn(b);
    // Knockback: an impulse is mass × Δv.
    const away = Math.atan2(p.z - bz, p.x - bx);
    applyPhysicsImpulse(this.world.physics, this.ball.body, { x: Math.cos(away) * P.knockback * P.mass, y: 3 * P.mass, z: Math.sin(away) * P.knockback * P.mass });
    run.hits += 1;
    this.loseLife();
  }

  private loseLife(): void {
    const run = this.run;
    run.lives -= 1;
    run.streak = 0;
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
    if (run.lives === 1) flow.banner('Last life!', 1200);
  }

  private die(): void {
    const run = this.run;
    const p = this.player.ball.position;
    run.over = true;
    run.endIn = F.endDelayMs / 1000;
    this.world.setTarget(null);
    this.explode(p.x, p.y, p.z, 40, [PALETTE.player, PALETTE.playerCore, PALETTE.hazard]);
    this.removeBall();
    play('explosion');
    shake.add(F.traumaDeath);
    hitStop(F.deathStopMs);
    flow.flash(PALETTE.danger, 260);
  }

  private win(): void {
    const run = this.run;
    run.over = true;
    run.won = true;
    run.endIn = F.endDelayMs / 1000;
    for (const w of this.warnings) show(w.mesh, false);
    this.warnings = [];
    this.removePad();
    this.boulders.active.forEach((b, i) => {
      this.tweens.add({
        duration: 0.01,
        delay: i * 0.07,
        onUpdate: () => undefined,
        onComplete: () => {
          if (!this.boulders.active.includes(b)) return;
          this.explode(b.mesh.position.x, b.mesh.position.y, b.mesh.position.z, 16);
          play('hit');
          this.boulders.despawn(b);
        },
      });
    });
    const p = this.player.ball.position;
    for (let i = 0; i < 4; i++) {
      this.tweens.add({
        duration: 0.01,
        delay: i * 0.14,
        onUpdate: () => undefined,
        onComplete: () =>
          this.world.particles.burst(p.x + fxRand(-1.2, 1.2), 1, { count: 18, color: [PALETTE.pickup, PALETTE.player, PALETTE.pickupLight], speed: [3, 8], life: [0.4, 0.9], size: [0.08, 0.18], plane: 'xz', up: [3, 8], gravity: -14 }, p.z + fxRand(-1.2, 1.2)),
      });
    }
    flow.banner('Clear!', 900);
  }

  // --- after the step -------------------------------------------------------------------------

  private afterStep(dt: number): void {
    const run = this.run;
    const { ball, shadow } = this.player;
    const p = ball.position;
    if (this.ball) {
      // Fell off the platform: lose a life and drop back in at the centre.
      if (p.y < P.fallY && !run.over) {
        run.falls += 1;
        play('fall');
        this.loseLife();
        if (!run.over) this.spawnBall(0, 4, 0);
      }
    }
    // Props that fell off are gone for good.
    for (const s of [...this.crates.active]) if (s.mesh.position.y < -12) this.crates.despawn(s);
    for (const s of [...this.boulders.active]) if (s.mesh.position.y < -12) this.boulders.despawn(s);

    if (this.ball) {
      const blink = run.invuln > 0 && Math.floor(run.invuln * 14) % 2 === 0;
      show(ball, !blink);
      const onFloor = Math.abs(p.x) < this.world.half.x && Math.abs(p.z) < this.world.half.z && p.y > -0.2;
      show(shadow, onFloor);
      const s = clamp(1 - (p.y - P.radius) / 5, 0.35, 1);
      shadow.position.set(p.x, 0.015, p.z);
      shadow.scaling.set(s, 1, s);
      const v = getPhysicsBodyLinearVelocity(this.world.physics, this.ball.body);
      this.world.follow(p.x + v.x * WORLD.lookAhead, Math.max(0, p.y - P.radius) * 0.5, p.z + v.z * WORLD.lookAhead, dt);
    }

    if (this.padBody) {
      this.padT += dt;
      this.pad.columnMat.alpha = 0.16 + 0.1 * (0.5 + 0.5 * Math.sin(this.padT * 4));
      markMaterialUboDirty(this.pad.columnMat);
    }
  }

  private result(): RunResult {
    const r = this.run;
    return {
      score: r.score,
      stats: [
        { label: 'Score', value: r.score },
        { label: 'Pads', value: `${r.pads} / ${G.toWin}` },
        { label: 'Best streak', value: r.bestStreak },
        { label: 'Time', value: formatTime(r.time) },
      ],
    };
  }

  private explode(x: number, y: number, z: number, count: number, colors: string[] = [PALETTE.hazard, PALETTE.hazardDark, PALETTE.highlight]): void {
    this.world.particles.burst(x, Math.max(0.3, y), { count, color: colors, speed: [2, 8], life: [0.3, 0.8], size: [0.08, 0.2], plane: 'xz', up: [1, 7], gravity: -16, drag: 2 }, z);
  }

  private pushHud(): void {
    const r = this.run;
    flow.hud({ score: r.score, lives: r.lives, maxLives: TUNING.lives, goal: { value: r.pads, max: G.toWin } });
  }
}
