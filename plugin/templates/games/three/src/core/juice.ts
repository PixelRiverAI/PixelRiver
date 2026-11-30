// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Game feel helpers, engine-agnostic: screenshake (trauma model), hit-stop, particle bursts,
// tweens and easing. Update them once per frame and draw what they expose with your renderer.
// Gameplay randomness comes from the playtest kit's seeded random() and hit-stop runs on game time
// (now()), so paused, ticked and fast-forwarded runs replay exactly. Cosmetic randomness (fxRand, fxPick: particles,
// sparkle, drift, screenshake) is Math.random and moves no body or hit test, so it never shifts a seeded run.

import { now, random } from '../playtest/index.js';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Frame-rate independent smoothing toward a target; `sharpness` is roughly 1 / seconds. */
export const damp = (current: number, target: number, sharpness: number, dt: number): number =>
  lerp(current, target, 1 - Math.exp(-sharpness * dt));
/** Move toward a target by at most maxDelta. */
export const approach = (current: number, target: number, maxDelta: number): number =>
  current < target ? Math.min(current + maxDelta, target) : Math.max(current - maxDelta, target);
/**
 * Gameplay randomness (spawns, aim, drops, rolls): anything that changes the game or moves a body (a tween on a
 * physics sprite) uses these, never fxRand.
 */
export const rand = (lo: number, hi: number): number => lo + random() * (hi - lo);
export const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
/**
 * Cosmetic randomness: particles, sparkle offsets, attract-mode drift, the bob phase of a mesh or image without a body.
 * Never for anything that changes the game or moves a body or a hit test; adding or removing an effect then never
 * changes what a seeded run does.
 */
export const fxRandom = (): number => Math.random();
export const fxRand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
export const fxPick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];
/** Game time in ms: the clock hit-stop and input.grace() count. */
export const gameTime = (): number => now();

export const ease = {
  linear: (t: number): number => t,
  inQuad: (t: number): number => t * t,
  outQuad: (t: number): number => 1 - (1 - t) * (1 - t),
  outCubic: (t: number): number => 1 - Math.pow(1 - t, 3),
  inOutSine: (t: number): number => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t: number): number => {
    const c1 = 1.70158;
    return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  outElastic: (t: number): number =>
    t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin(((t * 10 - 0.75) * (2 * Math.PI)) / 3) + 1,
};
export type EaseName = keyof typeof ease;

// --- screenshake --------------------------------------------------------------------------------

export interface ShakeOffset {
  x: number;
  y: number;
  angle: number;
}

/** Trauma-based shake: add trauma per event, read an offset each frame and apply it to the camera. */
export class Shake {
  trauma = 0;
  /** 1 = full, lower for the "reduced shake" setting (set by flow.ts from the settings). */
  scale = 1;
  maxOffset = 14;
  maxAngle = 0.03;
  decayPerSecond = 1.5;
  private last: ShakeOffset = { x: 0, y: 0, angle: 0 };

  add(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** This frame's offset (what the last update() returned); read it while painting. */
  get offset(): ShakeOffset {
    return this.last;
  }

  /** Advance by dt and return this frame's offset; dt = 0 (paused) holds the last offset still. */
  update(dt: number): ShakeOffset {
    if (dt <= 0) return this.last;
    this.trauma = Math.max(0, this.trauma - this.decayPerSecond * dt);
    const s = this.trauma * this.trauma * this.scale;
    const r = (): number => Math.random() * 2 - 1;
    this.last = s <= 0 ? { x: 0, y: 0, angle: 0 } : { x: this.maxOffset * s * r(), y: this.maxOffset * s * r(), angle: this.maxAngle * s * r() };
    return this.last;
  }

  reset(): void {
    this.trauma = 0;
    this.last = { x: 0, y: 0, angle: 0 };
  }
}

export const shake = new Shake();

// --- hit-stop -----------------------------------------------------------------------------------

/** The running hit-stop: game time it started and ends (a clock rewound before its start, a reset or restore, ends it). */
let freezeFrom = 0;
let freezeUntil = 0;
/** Freeze the simulation for `ms` (keep rendering). 40 light, 80 heavy, 120-150 kill/boss. */
export function hitStop(ms: number): void {
  const t = now();
  if (frozen()) {
    freezeUntil = Math.max(freezeUntil, t + ms);
  } else {
    freezeFrom = t;
    freezeUntil = t + ms;
  }
}
export function frozen(): boolean {
  const t = now();
  return t >= freezeFrom && t < freezeUntil;
}

// --- particles ----------------------------------------------------------------------------------

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  drag: number;
  gravity: number;
}

export interface BurstOptions {
  count?: number;
  color?: string | readonly string[];
  /** Speed range (units per second). */
  speed?: readonly [number, number];
  /** Lifetime range (seconds). */
  life?: readonly [number, number];
  size?: readonly [number, number];
  /** Added to vy per second: positive falls down in 2D (y down); use negative in 3D (y up). */
  gravity?: number;
  /** Velocity damping per second. */
  drag?: number;
  /** Center direction (radians) and spread; default is a full circle. */
  angle?: number;
  spread?: number;
  /** 3D: emit in the x/z plane with this vertical speed range instead of x/y. */
  plane?: 'xy' | 'xz';
  up?: readonly [number, number];
}

/** A capped particle pool (cosmetic: fxRand, never the seeded random). Call update(dt) each frame and draw `list` (alpha = life / maxLife). */
export class Particles {
  readonly list: Particle[] = [];
  private pool: Particle[] = [];

  constructor(public cap = 400) {}

  burst(x: number, y: number, o: BurstOptions = {}, z = 0): void {
    const colors = typeof o.color === 'string' ? [o.color] : (o.color ?? ['#ffffff']);
    const [s0, s1] = o.speed ?? [80, 260];
    const [l0, l1] = o.life ?? [0.25, 0.6];
    const [z0, z1] = o.size ?? [2, 5];
    const spread = o.spread ?? Math.PI * 2;
    const center = o.angle ?? 0;
    for (let i = 0; i < (o.count ?? 12); i++) {
      if (this.list.length >= this.cap) return;
      const p = this.pool.pop() ?? ({} as Particle);
      const a = center + (fxRandom() - 0.5) * spread;
      const sp = fxRand(s0, s1);
      p.x = x;
      p.y = y;
      p.z = z;
      if (o.plane === 'xz') {
        p.vx = Math.cos(a) * sp;
        p.vz = Math.sin(a) * sp;
        p.vy = o.up ? fxRand(o.up[0], o.up[1]) : 0;
      } else {
        p.vx = Math.cos(a) * sp;
        p.vy = Math.sin(a) * sp;
        p.vz = 0;
      }
      p.maxLife = p.life = fxRand(l0, l1);
      p.size = fxRand(z0, z1);
      p.color = fxPick(colors);
      p.drag = o.drag ?? 2.5;
      p.gravity = o.gravity ?? 0;
      this.list.push(p);
    }
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.list[i] = this.list[this.list.length - 1];
        this.list.pop();
        this.pool.push(p);
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vz *= k;
      p.vy = p.vy * k + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }
  }

  clear(): void {
    this.pool.push(...this.list);
    this.list.length = 0;
  }
}

// --- tweens -------------------------------------------------------------------------------------

export interface TweenOptions {
  /** Seconds. */
  duration: number;
  delay?: number;
  ease?: EaseName | ((t: number) => number);
  /** Called with the eased progress 0..1. */
  onUpdate: (k: number) => void;
  onComplete?: () => void;
}

interface RunningTween {
  o: TweenOptions;
  t: number;
  ease: (t: number) => number;
}

/** Minimal tween runner: add() returns a cancel function; update(dt) once per frame. */
export class Tweens {
  private list: RunningTween[] = [];

  add(o: TweenOptions): () => void {
    const tw: RunningTween = { o, t: -(o.delay ?? 0), ease: typeof o.ease === 'function' ? o.ease : ease[o.ease ?? 'outCubic'] };
    this.list.push(tw);
    return () => {
      this.list = this.list.filter((x) => x !== tw);
    };
  }

  update(dt: number): void {
    if (!this.list.length) return;
    const done: RunningTween[] = [];
    for (const tw of [...this.list]) {
      tw.t += dt;
      if (tw.t < 0) continue;
      const k = Math.min(1, tw.t / Math.max(tw.o.duration, 1e-6));
      tw.o.onUpdate(tw.ease(k));
      if (k >= 1) done.push(tw);
    }
    if (done.length) {
      this.list = this.list.filter((x) => !done.includes(x));
      for (const tw of done) tw.o.onComplete?.();
    }
  }

  clear(): void {
    this.list = [];
  }
}
