// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// EXAMPLE CORE LOOP — REPLACE IT ENTIRELY with the game (rules, models, names): steer the ball
// around the arena, grab pickups, dodge spiked mines that roll in from the edges after a warning
// ring, dash (Space / action button) for a burst of speed with invulnerability. 3 lives;
// TUNING.pickups.toWin pickups win.
// Keep the wiring: flow.hud() for the HUD, flow.gameOver()/flow.victory() to end the run,
// snapshot() for the playtest state, input.endFrame() after each simulated frame, shake/hit-stop
// from core/juice.ts, sounds from core/audio.ts, random() (never Math.random) for anything that
// changes the game, fxRand for cosmetic randomness (bursts, bob) and emit() for every game event a
// scenario should see.
// The PixelRiver Editor (dev builds): every number comes from the live TUNING knobs (core/constants.ts), read where it
// is used, and a run declares its editor surface (declareEditor below: pickups as an entity type the owner picks, moves,
// adds, deletes and Collects in the playtest window's Play | Edit, plus readouts). Keep that shape when you replace
// the loop: each kind of thing the game places (enemies, crates, platforms) becomes an entity type with its items, in
// the same edit that adds it.

import * as THREE from 'three';
import { PALETTE, TUNING } from '../core/constants';
import { flow, type RunResult } from '../core/flow';
import { input } from '../core/input';
import { play } from '../core/audio';
import { approach, clamp, ease, frozen, fxRand, hitStop, lerp, rand, shake, Tweens } from '../core/juice';
import { makeFloorRing, makePickup, makeGlow, makeHazard, makePlayer, sizeHazard, sizePickup, sizePlayer, type PlayerModel } from './models';
import { underTouch } from '../ui/touch';
import type { World } from './world';
import { defineEditor, EDITOR_BUILD, emit, random, removeEditor } from '../playtest/index.js';

// aliases of the live knob groups (never of a value: P.maxSpeed is read where it is used)
const P = TUNING.player;
const G = TUNING.pickups;
const H = TUNING.hazards;
const F = TUNING.feel;
/** The run's editor declaration (removeEditor when the run ends). */
const EDITOR = 'play';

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
  /** Seconds from the end of the run to its end card (TUNING.feel.endDelayMs, 0 included: the card shows at once). */
  endIn: number;
  /** The end card was asked for: true once, so the countdown never asks twice. */
  ended: boolean;
  won: boolean;
}

interface Pickup {
  /** Stable for the pickup's life: the editor names it by this. */
  id: number;
  mesh: THREE.Mesh;
  glow: THREE.Mesh;
  x: number;
  z: number;
  t: number;
  /** The spawn pop, 0 to 1 (its size is TUNING.pickups.radius times this). */
  grow: number;
}

interface Hazard {
  mesh: THREE.Group;
  x: number;
  z: number;
  vx: number;
  vz: number;
}

interface Warning {
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  x: number;
  z: number;
  t: number;
}

interface Burst {
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  t: number;
}

/** A pool light lit for an explosion (world.ts lights): it fades to 0 and goes back, never removed or hidden. */
interface Flash {
  light: THREE.PointLight;
  t: number;
}

const FLASH_TIME = 0.25;
const FLASH_INTENSITY = 30;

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
  endIn: 0,
  ended: false,
  won: false,
});

const formatTime = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class Play {
  private run = freshRun();
  private readonly root = new THREE.Group();
  private readonly player: PlayerModel;
  private pos = { x: 0, z: 0 };
  private vel = { x: 0, z: 0 };
  private dashDir = { x: 1, z: 0 };
  private pickups: Pickup[] = [];
  private hazards: Hazard[] = [];
  private warnings: Warning[] = [];
  private bursts: Burst[] = [];
  private flashes: Flash[] = [];
  /** The ball's light (a pool light: on during a run, intensity 0 otherwise, never hidden). */
  private readonly light: THREE.PointLight | null;
  private readonly tweens = new Tweens();
  private active = false;
  private nextPickupId = 1;

  constructor(private readonly world: World) {
    this.player = makePlayer();
    this.root.add(this.player.group);
    this.root.visible = false;
    world.scene.add(this.root);
    this.light = world.lights.acquire();
  }

  /**
   * One of each object a run shows later (spawned pickups, mines, warning and burst rings, glows): the warm-up in
   * main.ts links their programs at boot, so the first mine or burst never freezes a frame. Add every new effect here.
   */
  effects(): THREE.Object3D[] {
    return [makePickup(), makeGlow(PALETTE.pickup, 1), makeHazard(), makeFloorRing(PALETTE.danger, 0.45, 0.7)];
  }

  /** Start a fresh run. */
  reset(): void {
    this.clear();
    this.run = freshRun();
    this.active = true;
    this.root.visible = true;
    this.pos = { x: 0, z: 0 };
    this.vel = { x: 0, z: 0 };
    this.player.group.visible = true;
    this.player.group.position.set(0, 0, 0);
    if (this.light) this.light.intensity = 6;
    for (let i = 0; i < G.onField; i++) this.spawnPickup();
    input.endFrame();
    this.pushHud();
    const how = input.touch ? 'Tap Dash to dodge' : input.lastSource === 'gamepad' ? 'Ⓐ to dash' : 'Space to dash';
    flow.banner(`Collect ${G.toWin}! ${how}`, 2400);
    this.declareEditor();
  }

  /** Remove every entity (back to title). */
  clear(): void {
    removeEditor(EDITOR);
    for (const g of [...this.pickups]) this.removePickup(g);
    for (const h of this.hazards) this.root.remove(h.mesh);
    for (const w of this.warnings) this.disposeRing(w.ring);
    for (const b of this.bursts) this.disposeRing(b.ring);
    for (const f of this.flashes) this.world.lights.release(f.light);
    this.flashes = [];
    if (this.light) this.light.intensity = 0;
    this.pickups = [];
    this.hazards = [];
    this.warnings = [];
    this.bursts = [];
    this.tweens.clear();
    this.world.particles.clear();
    this.world.clearFloatText();
    this.active = false;
    this.root.visible = false;
  }

  /** Keep entities inside the arena after a resize or rotation. */
  onResize(): void {
    const { x: hx, z: hz } = this.world.half;
    this.pos.x = clamp(this.pos.x, -hx + P.radius, hx - P.radius);
    this.pos.z = clamp(this.pos.z, -hz + P.radius, hz - P.radius);
    for (const g of [...this.pickups]) {
      if (Math.abs(g.x) > hx - G.edgeMargin || Math.abs(g.z) > hz - G.edgeMargin) {
        this.removePickup(g);
        this.spawnPickup();
      }
    }
  }

  update(dt: number): void {
    if (!this.active) return;
    if (frozen()) return;
    const run = this.run;
    run.time += dt;
    run.invuln = Math.max(0, run.invuln - dt);
    run.dashCooldown = Math.max(0, run.dashCooldown - dt);
    run.streakTimer -= dt;
    if (run.streakTimer <= 0) run.streak = 0;
    this.tweens.update(dt);
    this.world.particles.update(dt);
    this.world.updateFloatText(dt);
    this.updateEffects(dt);
    this.updateHazards(dt);
    this.updatePickups(dt);
    if (!run.over) this.movePlayer(dt);
    else if (!run.ended) {
      // the end card's countdown, once: a delay of 0 shows the card on this step (a guard on endIn > 0 never would)
      run.endIn -= dt;
      if (run.endIn <= 0) {
        run.ended = true;
        // the run is over: the window stops listing its pickups and readouts
        removeEditor(EDITOR);
        if (run.won) flow.victory(this.result());
        else flow.gameOver(this.result());
      }
    }
    input.endFrame();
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
      player: { x: Math.round(this.pos.x * 100) / 100, z: Math.round(this.pos.z * 100) / 100 },
      hazards: this.hazards.length,
      entities: this.hazards.length + this.pickups.length,
      dashReady: r.dashCooldown <= 0,
      over: r.over,
    };
  }

  /** A run is on and not over yet (the test actions' and the Collect item's legal()). */
  get live(): boolean {
    return this.active && !this.run.over;
  }

  /** The run has ended (the last hit or the last pickup): its end card follows, and pause waits for it. */
  get over(): boolean {
    return this.active && this.run.over;
  }

  /** Test action: end the run now, won (every pickup collected) or lost (every life gone); the end card follows. */
  endNow(won: boolean): void {
    if (!this.live) return;
    const run = this.run;
    if (won) {
      run.pickups = G.toWin;
      this.pushHud();
      this.win();
    } else {
      run.lives = 0;
      this.pushHud();
      this.die();
    }
  }

  /**
   * Put the knobs and the pickups' places back on the meshes without advancing time. The editor calls it after a change
   * while the game is paused (Edit mode), so a moved pickup or a new radius shows at once.
   */
  refresh(): void {
    sizePlayer(this.player);
    for (const g of this.pickups) this.placePickup(g);
    for (const h of this.hazards) {
      sizeHazard(h.mesh);
      h.mesh.position.y = H.radius;
    }
  }

  /**
   * The run's editor surface (dev builds: the playtest window's Tweaks tab and Play | Edit). Pickups are an entity type
   * on the floor plane seen through the camera (gameplay y is world z): the owner picks, moves, adds and deletes them,
   * and Collect (the type's item, in its object menu) collects one where it stands. Readouts: fps and the ball's speed.
   * Declared when a run starts, removed when it ends (the window never lists what is gone). Inside if (EDITOR_BUILD),
   * so none of it reaches a production bundle.
   */
  private declareEditor(): void {
    if (EDITOR_BUILD) {
      defineEditor({
        name: EDITOR,
        // the pickups' mid-height, so their outlines sit on what the player sees
        view: { kind: '3d-plane', camera: () => this.world.camera, plane: 'xz', offset: 0.9 },
        types: {
          pickup: {
            label: 'Pickup',
            hint: 'Collected on touch: points, and the next one appears',
            color: PALETTE.pickup,
            icon: '◆',
            shape: 'circle',
            transform: { move: true },
            items: [
              {
                id: 'collect',
                label: 'Collect',
                hint: 'Collect it where it stands, as if the ball touched it: points, the streak, the sound and the next pickup.',
                legal: () => (this.live ? true : 'Not now: the run is over.'),
                apply: (id) => {
                  const g = this.pickupById(id);
                  if (g) this.collect(g);
                },
              },
            ],
            create: (at) => this.spawnPickup({ x: at.x, z: at.y }, false).id,
          },
        },
        entities: {
          list: () => this.pickups.map((g) => ({ id: g.id, type: 'pickup', x: g.x, y: g.z, w: G.radius * 2.4, h: G.radius * 2.4 })),
          set: (id, patch) => {
            const g = this.pickupById(id);
            if (!g) throw new Error(`no pickup ${id}`);
            const at = this.inArena(patch.x ?? g.x, patch.y ?? g.z);
            g.x = at.x;
            g.z = at.z;
            this.placePickup(g);
          },
          remove: (id) => {
            const g = this.pickupById(id);
            if (g) this.removePickup(g);
          },
        },
        readouts: {
          fps: { get: () => Math.round(this.world.fps), label: 'FPS', unit: 'fps', graph: true, min: 0 },
          speed: { get: () => Math.round(Math.hypot(this.vel.x, this.vel.z) * 10) / 10, label: 'Ball speed', unit: 'u/s', graph: true, min: 0 },
        },
        refresh: () => this.refresh(),
      });
    }
  }

  /** A pickup by the id the editor's list gave it. */
  private pickupById(id: string | number): Pickup | undefined {
    return this.pickups.find((g) => String(g.id) === String(id));
  }

  /** A place kept inside the arena, as the spawner keeps it (the editor's moves and adds). */
  private inArena(x: number, z: number): { x: number; z: number } {
    const { x: hx, z: hz } = this.world.half;
    const m = G.radius;
    return { x: clamp(x, -hx + m, hx - m), z: clamp(z, -hz + m, hz - m) };
  }

  private ramp(): number {
    return clamp((this.run.time - H.graceSeconds) / H.rampSeconds, 0, 1);
  }

  private movePlayer(dt: number): void {
    const run = this.run;
    const { x: hx, z: hz } = this.world.half;
    const axis = input.axis();
    let ax = axis.x;
    let az = axis.y;
    if (input.pointer.down && ax === 0 && az === 0) {
      // Mouse: hold the button to steer toward the cursor on the floor.
      const hit = this.world.pick(input.pointer.x, input.pointer.y);
      if (hit) {
        const dx = hit.x - this.pos.x;
        const dz = hit.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.25) {
          const k = Math.min(1, d / 2) / d;
          ax = dx * k;
          az = dz * k;
        }
      }
    }
    if (input.pressed('action') && run.dashCooldown <= 0) {
      const len = Math.hypot(ax, az);
      const vlen = Math.hypot(this.vel.x, this.vel.z);
      if (len > 0.1) this.dashDir = { x: ax / len, z: az / len };
      else if (vlen > 0.1) this.dashDir = { x: this.vel.x / vlen, z: this.vel.z / vlen };
      run.dash = P.dashTime;
      run.dashCooldown = P.dashCooldown;
      emit('dash');
      play('jump', 1.15);
      shake.add(0.08);
      this.world.particles.burst(this.pos.x, 0.4, { count: 10, color: [PALETTE.player, PALETTE.playerCore], speed: [2, 6], life: [0.2, 0.4], size: [0.06, 0.14], plane: 'xz', up: [1, 4], gravity: -12 }, this.pos.z);
    }
    if (run.dash > 0) {
      run.dash -= dt;
      this.vel.x = this.dashDir.x * P.dashSpeed;
      this.vel.z = this.dashDir.z * P.dashSpeed;
      this.world.particles.burst(this.pos.x, 0.5, { count: 2, color: PALETTE.player, speed: [0.2, 1], life: [0.15, 0.3], size: [0.12, 0.2], plane: 'xz', drag: 6 }, this.pos.z);
    } else {
      const moving = ax !== 0 || az !== 0;
      const rate = (P.maxSpeed / (moving ? P.accelTime : P.decelTime)) * dt;
      this.vel.x = approach(this.vel.x, ax * P.maxSpeed, rate);
      this.vel.z = approach(this.vel.z, az * P.maxSpeed, rate);
    }
    this.pos.x = clamp(this.pos.x + this.vel.x * dt, -hx + P.radius, hx - P.radius);
    this.pos.z = clamp(this.pos.z + this.vel.z * dt, -hz + P.radius, hz - P.radius);
    const g = this.player.group;
    sizePlayer(this.player);
    g.position.set(this.pos.x, 0, this.pos.z);
    this.light?.position.set(this.pos.x, P.radius * 2, this.pos.z);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 0.5) g.rotation.y = Math.atan2(-this.vel.z, this.vel.x);
    const stretch = clamp(speed / P.dashSpeed, 0, 1) * 0.35;
    this.player.body.scale.set(1 + stretch, 1 - stretch * 0.5, 1 - stretch * 0.5);
    this.player.body.visible = !(run.invuln > 0 && Math.floor(run.invuln * 14) % 2 === 0);
    this.player.ring.rotation.z += dt * 2;
    (this.player.ring.material as THREE.MeshBasicMaterial).opacity = run.dashCooldown > 0 ? 0.25 : 0.75;
  }

  private updateHazards(dt: number): void {
    const run = this.run;
    const { x: hx, z: hz } = this.world.half;
    if (!run.over) {
      run.spawnIn -= dt;
      if (run.spawnIn <= 0) {
        run.spawnIn = lerp(H.spawnEvery.start, H.spawnEvery.end, this.ramp());
        const side = Math.floor(random() * 4);
        const x = side === 0 ? -hx : side === 1 ? hx : rand(-hx + 1, hx - 1);
        const z = side === 2 ? -hz : side === 3 ? hz : rand(-hz + 1, hz - 1);
        const ring = makeFloorRing(PALETTE.danger, 0.45, 0.7);
        ring.position.set(x, 0.04, z);
        this.root.add(ring);
        this.warnings.push({ ring, x, z, t: H.warningTime });
      }
    }
    for (const w of [...this.warnings]) {
      w.t -= dt;
      const pulse = 0.5 + 0.5 * Math.sin(run.time * 30);
      w.ring.material.opacity = 0.35 + 0.6 * pulse;
      w.ring.scale.setScalar(1 + (1 - w.t / H.warningTime) * 0.6);
      if (w.t > 0) continue;
      this.disposeRing(w.ring);
      this.warnings = this.warnings.filter((x) => x !== w);
      if (!run.over) this.spawnHazard(w.x, w.z);
    }
    for (const h of [...this.hazards]) {
      h.x += h.vx * dt;
      h.z += h.vz * dt;
      sizeHazard(h.mesh);
      h.mesh.position.set(h.x, H.radius, h.z);
      h.mesh.rotation.x += h.vz * dt / H.radius;
      h.mesh.rotation.z -= h.vx * dt / H.radius;
      if (Math.abs(h.x) > hx + 3 || Math.abs(h.z) > hz + 3) this.removeHazard(h);
      else if (!run.over && Math.hypot(h.x - this.pos.x, h.z - this.pos.z) < H.radius + P.radius) this.hurt(h);
    }
  }

  private spawnHazard(edgeX: number, edgeZ: number): void {
    const { x: hx, z: hz } = this.world.half;
    const out = 1;
    const x = edgeX <= -hx ? -hx - out : edgeX >= hx ? hx + out : edgeX;
    const z = edgeZ <= -hz ? -hz - out : edgeZ >= hz ? hz + out : edgeZ;
    const aim = Math.atan2(this.pos.z - z, this.pos.x - x) + (random() - 0.5) * 2 * H.aimJitter;
    const speed = lerp(H.speed.start, H.speed.end, this.ramp());
    const mesh = makeHazard();
    mesh.position.set(x, H.radius, z);
    this.root.add(mesh);
    this.hazards.push({ mesh, x, z, vx: Math.cos(aim) * speed, vz: Math.sin(aim) * speed });
  }

  private removeHazard(h: Hazard): void {
    this.root.remove(h.mesh);
    this.hazards = this.hazards.filter((x) => x !== h);
  }

  /** Playtest setup: one pickup short of the win, the last one a short run to the right, no hazards yet. */
  nearWin(): void {
    const run = this.run;
    run.pickups = G.toWin - 1;
    run.score = run.pickups * G.points;
    run.spawnIn = 999;
    for (const g of [...this.pickups]) this.removePickup(g);
    this.spawnPickup({ x: this.pos.x + 3.5, z: this.pos.z });
    this.pushHud();
  }

  /** A new pickup: at a random free place, or at `at` (kept in the arena); `pop` grows it in (the editor's adds do not). */
  private spawnPickup(at?: { x: number; z: number }, pop = true): Pickup {
    const { x: hx, z: hz } = this.world.half;
    const m = G.edgeMargin;
    const placed = at ? this.inArena(at.x, at.z) : null;
    let x = placed?.x ?? 0;
    let z = placed?.z ?? 0;
    for (let i = 0; i < 30 && !at; i++) {
      x = rand(-hx + m, hx - m);
      z = rand(-hz + m + 1, hz - m);
      // Never under a touch control (ui/touch.ts): the player could not see it there.
      const s = this.world.screenPoint(x, 0.9, z);
      if (underTouch(s.x, s.y, 40)) continue;
      if (Math.hypot(x - this.pos.x, z - this.pos.z) >= G.minPlayerDistance) break;
    }
    const mesh = makePickup();
    const glow = makeGlow(PALETTE.pickup, 1);
    this.root.add(mesh, glow);
    const pickup: Pickup = { id: this.nextPickupId++, mesh, glow, x, z, t: fxRand(0, Math.PI * 2), grow: pop ? 0.001 : 1 };
    this.pickups.push(pickup);
    this.placePickup(pickup);
    if (pop) {
      this.tweens.add({
        duration: 0.32,
        ease: 'outBack',
        onUpdate: (k) => {
          pickup.grow = Math.max(0.001, k);
        },
      });
    }
    return pickup;
  }

  /** A pickup's meshes where it is, at the size the knob says: every step, and after an edit while paused. */
  private placePickup(g: Pickup): void {
    g.mesh.position.set(g.x, 0.9 + Math.sin(g.t * 3) * 0.15, g.z);
    g.glow.position.set(g.x, 0.02, g.z);
    sizePickup(g.mesh, g.grow, g.glow);
  }

  private updatePickups(dt: number): void {
    for (const g of [...this.pickups]) {
      g.t += dt;
      g.mesh.rotation.y += dt * 2.2;
      this.placePickup(g);
      (g.glow.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.15 * Math.sin(g.t * 3);
      if (!this.run.over && Math.hypot(g.x - this.pos.x, g.z - this.pos.z) < G.radius + P.radius + 0.2) this.collect(g);
    }
  }

  private removePickup(g: Pickup): void {
    this.root.remove(g.mesh, g.glow);
    g.glow.geometry.dispose();
    (g.glow.material as THREE.Material).dispose();
    this.pickups = this.pickups.filter((x) => x !== g);
  }

  private collect(g: Pickup): void {
    const run = this.run;
    this.removePickup(g);
    run.pickups += 1;
    run.streak += 1;
    run.streakTimer = G.streakWindow;
    run.bestStreak = Math.max(run.bestStreak, run.streak);
    const mult = Math.min(run.streak, 5);
    const pts = G.points * mult;
    run.score += pts;
    // where it was taken: a scenario proves a pickup the editor moved is collected at its new place
    emit('pickup', { pickups: run.pickups, score: run.score, x: Math.round(g.x * 100) / 100, z: Math.round(g.z * 100) / 100 });
    play('pickup', 1 + (Math.min(run.streak, 8) - 1) * 0.06);
    shake.add(F.traumaPickup);
    this.world.particles.burst(g.x, 0.9, { count: 16, color: [PALETTE.pickup, PALETTE.pickupLight], speed: [2, 6], life: [0.3, 0.7], size: [0.06, 0.14], plane: 'xz', up: [2, 6], gravity: -14, drag: 2 }, g.z);
    this.addBurst(g.x, g.z, PALETTE.pickup);
    this.world.floatText(new THREE.Vector3(g.x, 1.6, g.z), mult > 1 ? `+${pts} x${mult}` : `+${pts}`);
    this.pushHud();
    if (run.pickups >= G.toWin) this.win();
    else this.spawnPickup();
  }

  private hurt(h: Hazard): void {
    const run = this.run;
    if (run.invuln > 0 || run.dash > 0) return;
    const away = Math.atan2(this.pos.z - h.z, this.pos.x - h.x);
    this.explode(h.x, h.z, 18);
    this.removeHazard(h);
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
    this.vel.x = Math.cos(away) * P.knockback;
    this.vel.z = Math.sin(away) * P.knockback;
    if (run.lives === 1) flow.banner('Last life!', 1200);
  }

  private die(): void {
    const run = this.run;
    run.over = true;
    emit('death', { time: Math.round(run.time * 10) / 10 });
    run.endIn = F.endDelayMs / 1000;
    this.explode(this.pos.x, this.pos.z, 40, [PALETTE.player, PALETTE.playerCore, PALETTE.hazard]);
    this.player.group.visible = false;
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
    for (const w of this.warnings) this.disposeRing(w.ring);
    this.warnings = [];
    this.hazards.forEach((h, i) => {
      this.tweens.add({
        duration: 0.01,
        delay: i * 0.07,
        onUpdate: () => undefined,
        onComplete: () => {
          if (!this.hazards.includes(h)) return;
          this.explode(h.x, h.z, 16);
          play('hit');
          this.removeHazard(h);
        },
      });
    });
    for (let i = 0; i < 4; i++) {
      this.tweens.add({
        duration: 0.01,
        delay: i * 0.14,
        onUpdate: () => undefined,
        onComplete: () =>
          this.world.particles.burst(this.pos.x + fxRand(-1.2, 1.2), 1, { count: 18, color: [PALETTE.pickup, PALETTE.player, PALETTE.pickupLight], speed: [3, 8], life: [0.4, 0.9], size: [0.06, 0.16], plane: 'xz', up: [3, 8], gravity: -14 }, this.pos.z + fxRand(-1.2, 1.2)),
      });
    }
    flow.banner('Clear!', 900);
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

  private explode(x: number, z: number, count: number, colors: string[] = [PALETTE.hazard, PALETTE.hazardDark, PALETTE.highlight]): void {
    this.world.particles.burst(x, 0.6, { count, color: colors, speed: [2, 8], life: [0.3, 0.8], size: [0.07, 0.18], plane: 'xz', up: [1, 7], gravity: -16, drag: 2 }, z);
    this.addBurst(x, z, PALETTE.hazard);
    // a flash from the light pool (none free: no flash); never new THREE.PointLight() here
    const light = this.world.lights.acquire();
    if (light) {
      light.color.set(colors[0]);
      light.position.set(x, 1, z);
      light.intensity = FLASH_INTENSITY;
      this.flashes.push({ light, t: 0 });
    }
  }

  private addBurst(x: number, z: number, color: string): void {
    const ring = makeFloorRing(color, 0.35, 0.55);
    ring.position.set(x, 0.05, z);
    this.root.add(ring);
    this.bursts.push({ ring, t: 0 });
  }

  private updateEffects(dt: number): void {
    for (const f of [...this.flashes]) {
      f.t += dt;
      f.light.intensity = FLASH_INTENSITY * Math.max(0, 1 - f.t / FLASH_TIME);
      if (f.t < FLASH_TIME) continue;
      this.world.lights.release(f.light);
      this.flashes = this.flashes.filter((x) => x !== f);
    }
    for (const b of [...this.bursts]) {
      b.t += dt;
      const k = b.t / 0.45;
      if (k >= 1) {
        this.disposeRing(b.ring);
        this.bursts = this.bursts.filter((x) => x !== b);
        continue;
      }
      b.ring.scale.setScalar(1 + ease.outCubic(k) * 3);
      b.ring.material.opacity = 1 - k;
    }
  }

  private disposeRing(ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>): void {
    this.root.remove(ring);
    ring.geometry.dispose();
    ring.material.dispose();
  }

  private pushHud(): void {
    const r = this.run;
    flow.hud({ score: r.score, lives: r.lives, maxLives: TUNING.lives, goal: { value: r.pickups, max: G.toWin } });
  }
}
