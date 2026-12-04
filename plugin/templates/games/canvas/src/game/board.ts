// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// EXAMPLE CORE LOOP — REPLACE IT ENTIRELY with the game (rules, pieces, names): a turn-based grid. Each step (arrows/WASD, click or
// tap a cell, on-screen d-pad) is one turn; Space / Wait passes a turn. After every turn the
// chasers step toward you (their next step is telegraphed with a small arrow). Grab
// TUNING.pickups.toWin pickups to win; 3 hits and it is over. On the title screen the same board plays
// itself as an attract demo.
// Keep the wiring: flow.hud() for the HUD, flow.gameOver()/flow.victory() to end the run,
// snapshot() for the playtest state, input.endFrame() after each simulated frame, shake/hit-stop
// from core/juice.ts, sounds from core/audio.ts, random() (never Math.random) for anything that
// changes the game, and emit() for every game event a scenario should see. Keep the editor surface too, made the
// game's: every number read live from TUNING (knobs), and each kind of placed thing an entity type with its items
// (the pickups here: the editor hooks below, declared by main.ts's defineEditor).

import { FONTS, PALETTE, TUNING, VIEW } from '../core/constants';
import { flow, type RunResult } from '../core/flow';
import { input, type Action } from '../core/input';
import { play } from '../core/audio';
import { drawPixelTextCentered } from '../core/pixel-font';
import { ease, frozen, hitStop, lerp, Particles, shake } from '../core/juice';
import { getView, toLogical } from '../core/scale';
import { touchInsets } from '../ui/touch';
import { emit, random } from '../playtest/index.js';
import { roundRect, withAlpha } from './stage';

interface Dir {
  dc: number;
  dr: number;
}

const DIRS: Record<'left' | 'right' | 'up' | 'down', Dir> = {
  left: { dc: -1, dr: 0 },
  right: { dc: 1, dr: 0 },
  up: { dc: 0, dr: -1 },
  down: { dc: 0, dr: 1 },
};
const DIR_KEYS = Object.keys(DIRS) as (keyof typeof DIRS)[];

type Move = Dir | 'wait';

interface Piece {
  c: number;
  r: number;
  /** Animated position in cells (slides from fx,fy to c,r). */
  x: number;
  y: number;
  fx: number;
  fy: number;
  t: number;
  /** 0..1 spawn pop-in. */
  pop: number;
}

interface Pickup extends Piece {
  /** Stable for the pickup's life: the editor's handle on it (entities in main.ts). */
  id: number;
}

/** A pickup as the editor lists it: the cell's centre in board units (x column, y row: a cell is 1 across). */
export interface PickupBox {
  id: number;
  type: 'pickup';
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Chaser extends Piece {
  sleep: number;
  next: Dir | null;
}

interface Floater {
  x: number;
  y: number;
  text: string;
  t: number;
  color: string;
}

interface Run {
  score: number;
  pickups: number;
  lives: number;
  turn: number;
  hits: number;
  over: boolean;
  won: boolean;
  /** Seconds from the end of the run to its end card (TUNING.feel.endDelayMs, 0 included: the card shows at once). */
  endIn: number;
  /** The end card (or the demo's next board) was asked for: true once, so the countdown never asks twice. */
  ended: boolean;
}

const G = TUNING.pickups;
const H = TUNING.chasers;
const F = TUNING.feel;

const freshRun = (): Run => ({ score: 0, pickups: 0, lives: TUNING.lives, turn: 0, hits: 0, over: false, won: false, endIn: 0, ended: false });
const piece = (c: number, r: number): Piece => ({ c, r, x: c, y: r, fx: c, fy: r, t: 1, pop: 0 });

export class Board {
  cols = 11;
  rows = 7;
  private demo = true;
  private run = freshRun();
  private player: Piece & { face: Dir; squash: number; dead: boolean } = { ...piece(0, 0), face: DIRS.right, squash: 0, dead: false };
  private pickups: Pickup[] = [];
  private nextId = 1;
  private chasers: Chaser[] = [];
  private floaters: Floater[] = [];
  private readonly particles = new Particles(300);
  private anim = 0;
  private queued: Move | null = null;
  private hold: { dir: keyof typeof DIRS | null; t: number } = { dir: null, t: 0 };
  private hover: { c: number; r: number } | null = null;
  private demoTimer = 0;
  private time = 0;

  /** Start a run (`demo` = the self-playing title backdrop: no sound, HUD or flow calls). */
  reset(demo: boolean): void {
    this.demo = demo;
    const { cols, rows } = getView().portrait ? TUNING.board.portrait : TUNING.board.landscape;
    this.cols = cols;
    this.rows = rows;
    this.run = freshRun();
    this.player = { ...piece(Math.floor(cols / 2), Math.floor(rows / 2)), face: DIRS.right, squash: 0, dead: false, pop: 1 };
    this.pickups = [];
    this.chasers = [];
    this.floaters = [];
    this.particles.clear();
    this.anim = 0;
    this.queued = null;
    this.hold = { dir: null, t: 0 };
    this.hover = null;
    for (let i = 0; i < H.start; i++) this.addChaser();
    for (let i = 0; i < G.onBoard; i++) this.spawnPickup();
    this.planChasers();
    if (!demo) {
      input.endFrame();
      this.pushHud();
      const how = input.touch ? 'Tap a cell or the arrows to move' : input.lastSource === 'gamepad' ? 'D-pad to move, Ⓐ to wait' : 'Arrows / WASD to move, Space to wait';
      flow.banner(how, 2400);
    }
  }

  /** Read-only state for the dev test hook. */
  snapshot(): Record<string, unknown> {
    const r = this.run;
    return {
      score: r.score,
      pickups: r.pickups,
      lives: r.lives,
      level: 1,
      turn: r.turn,
      player: { c: this.player.c, r: this.player.r },
      chasers: this.chasers.length,
      entities: this.chasers.length + this.pickups.length,
      board: `${this.cols}x${this.rows}`,
      over: r.over,
    };
  }

  update(dt: number): void {
    this.time += dt;
    if (frozen()) return;
    this.animate(dt);
    const run = this.run;
    if (run.over) {
      // the end card's countdown, once: a delay of 0 shows the card on this step (a guard on endIn > 0 never would)
      if (!run.ended) {
        run.endIn -= dt;
        if (run.endIn <= 0) {
          run.ended = true;
          if (this.demo) this.reset(true);
          else if (run.won) flow.victory(this.result());
          else flow.gameOver(this.result());
        }
      }
    } else if (this.demo) {
      this.demoTimer -= dt;
      if (this.demoTimer <= 0 && this.anim <= 0) {
        this.demoTimer = TUNING.demoStep;
        this.turn(this.demoMove());
      }
    } else {
      this.readInput(dt);
    }
    if (!this.demo) input.endFrame();
  }

  /** Playtest action: one turn in a direction (left, right, up, down) or 'wait'. */
  command(dir: string): void {
    if (this.demo || this.run.over) return;
    if (dir === 'wait') this.submit('wait');
    else if (dir in DIRS) this.submit(DIRS[dir as keyof typeof DIRS]);
    else throw new Error(`move: dir must be left, right, up, down or wait (got ${dir})`);
  }

  /** Playtest setup: one pickup short of the win, the last one right of the player, chasers asleep. */
  nearWin(): void {
    const run = this.run;
    const p = this.player;
    run.pickups = G.toWin - 1;
    run.score = run.pickups * G.points;
    const c = p.c + 1 < this.cols ? p.c + 1 : p.c - 1;
    this.chasers = this.chasers.filter((h) => !(h.c === c && h.r === p.r));
    for (const h of this.chasers) {
      h.sleep = 99;
      h.next = null;
    }
    this.pickups = [this.newPickup(c, p.r, 1)];
    this.pushHud();
  }

  /** Test actions (Win and Lose in Live): end the run now, as the last pickup or the last hit would. */
  finish(won: boolean): void {
    if (this.demo || this.run.over) return;
    if (won) {
      this.win();
      return;
    }
    this.run.lives = 0;
    this.pushHud();
    this.die();
  }

  // --- the PixelRiver Editor (main.ts declares these hooks in defineEditor while a run is on) --------------------

  /** True from the last hit or the last pickup on: no more turns, the end card follows (and pause waits for it). */
  get over(): boolean {
    return this.run.over;
  }

  /** Pickups collected this run (a readout in the editor's Live tab). */
  get collected(): number {
    return this.run.pickups;
  }

  /** The pickups for the editor's entities.list(): ids, and cell centres in board units. */
  pickupBoxes(): PickupBox[] {
    return this.pickups.map((g) => ({ id: g.id, type: 'pickup', x: g.c, y: g.r, w: 0.8, h: 0.8 }));
  }

  /** The centres a pickup may take (the editor's move limits): the board's cells. */
  cellBounds(): { x0: number; y0: number; x1: number; y1: number } {
    return { x0: 0, y0: 0, x1: this.cols - 1, y1: this.rows - 1 };
  }

  /** Editor: the pickup to the free cell nearest `to` (a coordinate left out stays), at once (no slide), so the paused board draws it there. */
  movePickup(id: number, to: { x?: number; y?: number }): void {
    const g = this.pickupById(id);
    const { c, r } = this.freeCell(to.x ?? g.c, to.y ?? g.r, g);
    Object.assign(g, piece(c, r), { pop: 1 });
  }

  /** Editor: a new pickup on the free cell at (x, y); returns its id. On the player's cell, the next turn collects it. */
  addPickup(x: number, y: number): number {
    const { c, r } = this.freeCell(x, y, null);
    const g = this.newPickup(c, r, 1);
    this.pickups.push(g);
    return g.id;
  }

  /** Editor: take a pickup off the board (no score, no new one). */
  removePickup(id: number): void {
    const g = this.pickupById(id);
    this.pickups = this.pickups.filter((x) => x !== g);
  }

  /** The pickup's Collect item: the player gets it where it lies, as a step onto it would (score, sound, a new one). */
  collectPickup(id: number): void {
    const g = this.pickupById(id);
    this.collectAt(g.c, g.r);
  }

  /** Is the Collect item possible now: true, or why not. */
  collectLegal(): true | string {
    return this.demo || this.run.over ? 'Not now: the run is over.' : true;
  }

  /** Editor view: a board point (x column, y row; a cell's centre is a whole number) in page pixels. */
  toPage(x: number, y: number): { x: number; y: number } {
    const { cell, ox, oy } = this.layout();
    const v = getView();
    return { x: (ox + (x + 0.5) * cell) * v.scale + v.left, y: (oy + (y + 0.5) * cell) * v.scale + v.top };
  }

  /** Editor view: page pixels to a board point (toPage's inverse). */
  fromPage(px: number, py: number): { x: number; y: number } {
    const { cell, ox, oy } = this.layout();
    const p = toLogical(px, py);
    return { x: (p.x - ox) / cell - 0.5, y: (p.y - oy) / cell - 0.5 };
  }

  private pickupById(id: number): Pickup {
    if (this.demo || this.run.over) throw new Error('the run is over: pickups change only during a run');
    const g = this.pickups.find((x) => x.id === id);
    if (!g) throw new Error(`no pickup ${id} on the board`);
    return g;
  }

  /** The cell nearest (x, y) on the board, refused when a chaser or another pickup holds it. */
  private freeCell(x: number, y: number, self: Pickup | null): { c: number; r: number } {
    if (this.demo || this.run.over) throw new Error('the run is over: pickups change only during a run');
    const c = Math.min(this.cols - 1, Math.max(0, Math.round(x)));
    const r = Math.min(this.rows - 1, Math.max(0, Math.round(y)));
    if (this.chasers.some((h) => h.c === c && h.r === r)) throw new Error(`cell ${c},${r} holds a chaser`);
    if (this.pickups.some((g) => g !== self && g.c === c && g.r === r)) throw new Error(`cell ${c},${r} holds another pickup`);
    return { c, r };
  }

  /** Click or tap on the board: step toward that cell (on the player: wait). */
  tap(clientX: number, clientY: number): void {
    if (this.demo || this.run.over) return;
    const cell = this.cellAt(clientX, clientY);
    if (!cell) return;
    this.submit(this.moveToward(cell.c, cell.r));
  }

  /** Mouse hover: highlight the cell a click would step into. */
  pointerMove(clientX: number, clientY: number): void {
    const cell = this.cellAt(clientX, clientY);
    if (!cell || this.demo) {
      this.hover = null;
      return;
    }
    const m = this.moveToward(cell.c, cell.r);
    this.hover = m === 'wait' ? { c: this.player.c, r: this.player.r } : { c: this.player.c + m.dc, r: this.player.r + m.dr };
  }

  // --- rules ------------------------------------------------------------------------------------

  private readInput(dt: number): void {
    let move: Move | null = null;
    const pressed = DIR_KEYS.find((k) => input.pressed(k as Action));
    if (pressed) {
      move = DIRS[pressed];
      this.hold = { dir: pressed, t: 0 };
    } else if (input.pressed('action')) {
      move = 'wait';
    } else if (this.hold.dir && input.isDown(this.hold.dir)) {
      this.hold.t += dt;
      if (this.hold.t >= TUNING.repeatDelay) {
        move = DIRS[this.hold.dir];
        this.hold.t = TUNING.repeatDelay - TUNING.repeatEvery;
      }
    } else {
      this.hold.dir = null;
    }
    if (move) this.submit(move);
    else if (this.queued && this.anim <= 0) {
      const q = this.queued;
      this.queued = null;
      this.turn(q);
    }
  }

  private submit(move: Move): void {
    if (this.anim > 0) this.queued = move;
    else this.turn(move);
  }

  private turn(move: Move): void {
    const run = this.run;
    const p = this.player;
    run.turn += 1;
    this.anim = TUNING.moveTime;
    if (!this.demo) emit('turn', { turn: run.turn, move: move === 'wait' ? 'wait' : 'step' });
    if (move === 'wait') {
      p.squash = 0.6;
      if (!this.demo) play('blip', 0.8);
      // a pickup put under the player (the editor's Scene tab, Edit mode) is collected by the next turn
      this.collectAt(p.c, p.r);
    } else {
      p.face = move;
      const c = p.c + move.dc;
      const r = p.r + move.dr;
      if (!this.inside(c, r)) {
        p.squash = 1;
        if (!this.demo) {
          play('blip', 0.6);
          shake.add(F.traumaBump);
        }
      } else {
        this.slide(p, c, r);
        p.squash = 0.8;
        if (!this.demo) play('blip', 1.25);
        const h = this.chasers.find((x) => x.c === c && x.r === r);
        if (h) this.hit(h);
        else this.collectAt(c, r);
      }
    }
    if (run.over) return;
    for (const h of this.chasers) {
      if (h.sleep > 0) {
        h.sleep -= 1;
        continue;
      }
      const step = this.plan(h);
      if (!step) continue;
      this.slide(h, h.c + step.dc, h.r + step.dr);
      if (h.c === p.c && h.r === p.r) {
        this.hit(h);
        if (run.over) return;
      }
    }
    this.planChasers();
  }

  /** Greedy chase: the axis with the larger gap first, never onto another chaser. */
  private plan(h: Chaser): Dir | null {
    const dx = this.player.c - h.c;
    const dy = this.player.r - h.r;
    const horiz: Dir | null = dx ? { dc: Math.sign(dx), dr: 0 } : null;
    const vert: Dir | null = dy ? { dc: 0, dr: Math.sign(dy) } : null;
    const order = Math.abs(dx) >= Math.abs(dy) ? [horiz, vert] : [vert, horiz];
    for (const d of order) {
      if (!d) continue;
      const c = h.c + d.dc;
      const r = h.r + d.dr;
      if (!this.chasers.some((o) => o !== h && o.c === c && o.r === r)) return d;
    }
    return null;
  }

  private planChasers(): void {
    for (const h of this.chasers) h.next = h.sleep > 0 ? null : this.plan(h);
  }

  private collectAt(c: number, r: number): void {
    const pickup = this.pickups.find((g) => g.c === c && g.r === r);
    if (!pickup) return;
    const run = this.run;
    this.pickups = this.pickups.filter((g) => g !== pickup);
    run.pickups += 1;
    run.score += G.points;
    const { px, py } = this.center(c, r);
    this.particles.burst(px, py, { count: 16, color: [PALETTE.pickup, PALETTE.pickupLight], speed: [80, 300], life: [0.25, 0.6], size: [2, 5], drag: 3 });
    if (!this.demo) {
      emit('pickup', { pickups: run.pickups, score: run.score });
      play('pickup', 1 + ((run.pickups - 1) % 5) * 0.08);
      shake.add(F.traumaPickup);
      this.floaters.push({ x: c, y: r, text: `+${G.points}`, t: 0, color: PALETTE.highlight });
      this.pushHud();
    }
    if (run.pickups >= G.toWin) {
      this.win();
      return;
    }
    this.spawnPickup();
    if (run.pickups % H.addEvery === 0 && this.chasers.length < H.max) {
      this.addChaser();
      if (!this.demo) flow.banner('Another chaser wakes up!', 1300);
    }
  }

  private hit(h: Chaser): void {
    const run = this.run;
    const p = this.player;
    const { px, py } = this.center(p.c, p.r);
    this.particles.burst(px, py, { count: 18, color: [PALETTE.chaser, PALETTE.chaserDark, PALETTE.highlight], speed: [100, 360], life: [0.3, 0.7], size: [2, 6], drag: 3 });
    // The chaser vanishes and reappears, asleep, in the corner farthest from the player.
    const spot = this.farthestFree();
    Object.assign(h, piece(spot.c, spot.r), { sleep: H.sleepTurns, next: null });
    if (this.demo) return;
    run.lives -= 1;
    run.hits += 1;
    emit('hit', { lives: run.lives });
    this.pushHud();
    if (run.lives <= 0) {
      this.die();
      return;
    }
    play('hit');
    play('hurt');
    shake.add(F.traumaHit);
    hitStop(F.hitStopMs);
    flow.flash(PALETTE.danger);
    this.floaters.push({ x: p.c, y: p.r, text: '-1', t: 0, color: PALETTE.highlight });
    if (run.lives === 1) flow.banner('Last life!', 1200);
  }

  private die(): void {
    const run = this.run;
    const p = this.player;
    run.over = true;
    run.endIn = F.endDelayMs / 1000;
    p.dead = true;
    emit('death', { turn: run.turn });
    const { px, py } = this.center(p.c, p.r);
    this.particles.burst(px, py, { count: 40, color: [PALETTE.player, PALETTE.playerCore, PALETTE.chaser], speed: [120, 460], life: [0.4, 0.9], size: [2, 7], drag: 2.5 });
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
    for (const h of this.chasers) {
      const { px, py } = this.center(h.c, h.r);
      this.particles.burst(px, py, { count: 16, color: [PALETTE.chaser, PALETTE.highlight], speed: [80, 320], life: [0.3, 0.8] });
    }
    this.chasers = [];
    if (this.demo) return;
    play('explosion');
    flow.banner('Board clear!', 900);
  }

  private result(): RunResult {
    const r = this.run;
    return {
      score: r.score,
      stats: [
        { label: 'Score', value: r.score },
        { label: 'Pickups', value: `${r.pickups} / ${G.toWin}` },
        { label: 'Turns', value: r.turn },
        { label: 'Hits taken', value: r.hits },
      ],
    };
  }

  private pushHud(): void {
    const r = this.run;
    flow.hud({ score: r.score, lives: r.lives, maxLives: TUNING.lives, goal: { value: r.pickups, max: G.toWin } });
  }

  /** Title demo: head for the nearest pickup, keep away from awake chasers. */
  private demoMove(): Move {
    const p = this.player;
    const options: Move[] = ['wait', ...Object.values(DIRS)];
    let best: Move = 'wait';
    let bestScore = Infinity;
    for (const m of options) {
      const c = m === 'wait' ? p.c : p.c + m.dc;
      const r = m === 'wait' ? p.r : p.r + m.dr;
      if (!this.inside(c, r)) continue;
      const pickup = Math.min(...this.pickups.map((g) => Math.abs(g.c - c) + Math.abs(g.r - r)), 99);
      const danger = this.chasers.reduce((n, h) => {
        const d = Math.abs(h.c - c) + Math.abs(h.r - r);
        return n + (h.sleep > 0 ? 0 : d === 0 ? 50 : d === 1 ? 20 : 0);
      }, 0);
      const score = pickup + danger + random() * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  // --- helpers ----------------------------------------------------------------------------------

  private inside(c: number, r: number): boolean {
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows;
  }

  private occupied(c: number, r: number): boolean {
    return (
      (this.player.c === c && this.player.r === r) ||
      this.pickups.some((g) => g.c === c && g.r === r) ||
      this.chasers.some((h) => h.c === c && h.r === r)
    );
  }

  private slide(p: Piece, c: number, r: number): void {
    p.fx = p.x;
    p.fy = p.y;
    p.c = c;
    p.r = r;
    p.t = 0;
  }

  private spawnPickup(): void {
    const free: { c: number; r: number }[] = [];
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.rows; r++) {
        const near = Math.abs(c - this.player.c) + Math.abs(r - this.player.r) <= 1;
        if (!near && !this.occupied(c, r)) free.push({ c, r });
      }
    }
    if (!free.length) return;
    const spot = free[Math.floor(random() * free.length)];
    this.pickups.push(this.newPickup(spot.c, spot.r));
  }

  private newPickup(c: number, r: number, pop = 0): Pickup {
    return { ...piece(c, r), pop, id: this.nextId++ };
  }

  private farthestFree(): { c: number; r: number } {
    let best = { c: 0, r: 0 };
    let bestD = -1;
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.rows; r++) {
        if (this.occupied(c, r)) continue;
        const d = Math.abs(c - this.player.c) + Math.abs(r - this.player.r) + random() * 0.5;
        if (d > bestD) {
          bestD = d;
          best = { c, r };
        }
      }
    }
    return best;
  }

  private addChaser(): void {
    const spot = this.farthestFree();
    this.chasers.push({ ...piece(spot.c, spot.r), sleep: H.sleepTurns, next: null });
  }

  private moveToward(c: number, r: number): Move {
    const dx = c - this.player.c;
    const dy = r - this.player.r;
    if (!dx && !dy) return 'wait';
    return Math.abs(dx) >= Math.abs(dy) ? { dc: Math.sign(dx), dr: 0 } : { dc: 0, dr: Math.sign(dy) };
  }

  // --- layout and drawing -----------------------------------------------------------------------

  /**
   * Board rectangle in logical units, leaving room for the HUD and the touch controls (touchInsets(): below the
   * board in portrait, beside it in landscape; kept behind pause and the end cards, so the board never jumps).
   */
  private layout(): { cell: number; ox: number; oy: number } {
    const v = getView();
    const px = (n: number): number => n / v.scale;
    const pad = this.demo ? null : touchInsets();
    // portrait: a band under the HUD for the banner and the notices, so they do not lie on the top row
    let top = px(this.demo ? 24 : v.portrait ? 136 : 92);
    let bottom = px(20);
    let left = px(20);
    let right = px(20);
    if (pad && pad.rects.length && v.portrait) bottom = Math.max(bottom, pad.bottom + px(16));
    else if (pad && pad.rects.length) {
      left = Math.max(left, pad.left + px(16));
      right = Math.max(right, pad.right + px(16));
      top = px(84);
    }
    const availW = v.w - left - right;
    const availH = v.h - top - bottom;
    const cell = Math.max(8, Math.floor(Math.min(availW / this.cols, availH / this.rows)));
    return { cell, ox: left + (availW - cell * this.cols) / 2, oy: top + (availH - cell * this.rows) / 2 };
  }

  private center(x: number, y: number): { px: number; py: number } {
    const { cell, ox, oy } = this.layout();
    return { px: ox + (x + 0.5) * cell, py: oy + (y + 0.5) * cell };
  }

  private cellAt(clientX: number, clientY: number): { c: number; r: number } | null {
    const { cell, ox, oy } = this.layout();
    const p = toLogical(clientX, clientY);
    const c = Math.floor((p.x - ox) / cell);
    const r = Math.floor((p.y - oy) / cell);
    return this.inside(c, r) ? { c, r } : null;
  }

  private animate(dt: number): void {
    const step = (p: Piece): void => {
      p.t = Math.min(1, p.t + dt / TUNING.moveTime);
      const k = ease.outCubic(p.t);
      p.x = lerp(p.fx, p.c, k);
      p.y = lerp(p.fy, p.r, k);
      p.pop = Math.min(1, p.pop + dt * 4);
    };
    step(this.player);
    for (const g of this.pickups) step(g);
    for (const h of this.chasers) step(h);
    this.player.squash = Math.max(0, this.player.squash - dt * 6);
    this.anim = Math.max(0, this.anim - dt);
    this.particles.update(dt);
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < 0.7);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const { cell, ox, oy } = this.layout();
    const w = cell * this.cols;
    const h = cell * this.rows;
    const pad = Math.max(6, cell * 0.12);

    // Board panel and cells.
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = PALETTE.boardEdge;
    roundRect(ctx, ox - pad, oy - pad, w + pad * 2, h + pad * 2, pad * 1.6);
    ctx.fill();
    ctx.restore();
    const gap = Math.max(2, cell * 0.06);
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.rows; r++) {
        ctx.fillStyle = (c + r) % 2 ? PALETTE.cellB : PALETTE.cellA;
        roundRect(ctx, ox + c * cell + gap / 2, oy + r * cell + gap / 2, cell - gap, cell - gap, cell * 0.16);
        ctx.fill();
      }
    }
    if (this.hover && this.inside(this.hover.c, this.hover.r) && !this.run.over) {
      ctx.fillStyle = PALETTE.hover;
      roundRect(ctx, ox + this.hover.c * cell + gap / 2, oy + this.hover.r * cell + gap / 2, cell - gap, cell - gap, cell * 0.16);
      ctx.fill();
    }

    for (const g of this.pickups) this.drawPickup(ctx, g, cell, ox, oy);
    for (const hu of this.chasers) this.drawChaser(ctx, hu, cell, ox, oy);
    if (!this.player.dead) this.drawPlayer(ctx, cell, ox, oy);

    for (const p of this.particles.list) {
      const a = p.life / p.maxLife;
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.floaters) {
      const k = f.t / 0.7;
      ctx.globalAlpha = 1 - k;
      const size = cell * 0.36 * (1 + 0.3 * (1 - ease.outCubic(Math.min(1, k * 3))));
      const x = ox + (f.x + 0.5) * cell;
      const y = oy + (f.y + 0.2) * cell - k * cell * 0.6;
      ctx.fillStyle = f.color;
      // pixel art: the bitmap font as whole pixels (8 px a font scale step) with a one-pixel outline; fillText blurs there
      if (VIEW.pixelArt) {
        drawPixelTextCentered(ctx, f.text, x, y, size / 8, PALETTE.bg);
        continue;
      }
      ctx.font = `${FONTS.displayWeight} ${Math.round(size)}px ${FONTS.display}`;
      ctx.lineWidth = 5;
      ctx.strokeStyle = PALETTE.bg;
      ctx.strokeText(f.text, x, y);
      ctx.fillText(f.text, x, y);
    }
    ctx.globalAlpha = 1;
  }

  private drawPickup(ctx: CanvasRenderingContext2D, g: Piece, cell: number, ox: number, oy: number): void {
    const s = cell * 0.3 * ease.outBack(g.pop);
    const cx = ox + (g.x + 0.5) * cell;
    const cy = oy + (g.y + 0.5) * cell + Math.sin(this.time * 3 + g.c + g.r) * cell * 0.04;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 1.9);
    glow.addColorStop(0, withAlpha(PALETTE.pickup, 0.38));
    glow.addColorStop(1, withAlpha(PALETTE.pickup, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 1.9, 0, Math.PI * 2);
    ctx.fill();
    const tri = (ax: number, ay: number, bx: number, by: number, color: string): void => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx, cy - s * 1.25);
      ctx.lineTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.closePath();
      ctx.fill();
    };
    tri(cx - s, cy, cx, cy + s * 1.25, PALETTE.pickupDark);
    tri(cx + s, cy, cx, cy + s * 1.25, PALETTE.pickup);
    ctx.fillStyle = PALETTE.pickupLight;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s * 1.25);
    ctx.lineTo(cx - s * 0.55, cy - s * 0.2);
    ctx.lineTo(cx, cy - s * 0.1);
    ctx.closePath();
    ctx.fill();
    const tw = (Math.sin(this.time * 4 + g.c * 1.7) + 1) / 2;
    ctx.globalAlpha = tw;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx + s * 0.45, cy - s * 0.65, s * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  private drawChaser(ctx: CanvasRenderingContext2D, h: Chaser, cell: number, ox: number, oy: number): void {
    const cx = ox + (h.x + 0.5) * cell;
    const cy = oy + (h.y + 0.5) * cell;
    const r = cell * 0.32 * ease.outBack(h.pop);
    const asleep = h.sleep > 0;
    ctx.globalAlpha = asleep ? 0.55 : 1;
    ctx.fillStyle = PALETTE.chaser;
    ctx.beginPath();
    const spikes = 7;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2 + this.time * (asleep ? 0.3 : 1.2);
      const rr = i % 2 === 0 ? r * 1.15 : r * 0.82;
      ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = PALETTE.chaserDark;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
    ctx.fill();
    // Eyes: slits when asleep, glaring toward the player when awake.
    const look = h.next ?? { dc: 0, dr: 0 };
    ctx.fillStyle = PALETTE.highlight;
    for (const side of [-1, 1]) {
      const ex = cx + side * r * 0.26 + look.dc * r * 0.12;
      const ey = cy - r * 0.05 + look.dr * r * 0.12;
      if (asleep) ctx.fillRect(ex - r * 0.12, ey, r * 0.24, r * 0.05);
      else {
        ctx.beginPath();
        ctx.arc(ex, ey, r * 0.11, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    if (asleep) {
      ctx.fillStyle = PALETTE.inkDim;
      const zx = cx + r * 0.9;
      const zy = cy - r * 0.9 - Math.sin(this.time * 3) * cell * 0.04;
      if (VIEW.pixelArt) drawPixelTextCentered(ctx, 'z', zx, zy, (cell * 0.22) / 8);
      else {
        ctx.font = `${FONTS.displayWeight} ${Math.round(cell * 0.22)}px ${FONTS.body}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('z', zx, zy);
      }
    } else if (h.next && !this.run.over) {
      // Telegraph: a small arrow toward the cell this chaser steps into next turn.
      const ax = cx + h.next.dc * cell * 0.5;
      const ay = cy + h.next.dr * cell * 0.5;
      const ang = Math.atan2(h.next.dr, h.next.dc);
      const pulse = 0.55 + 0.45 * Math.sin(this.time * 8);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = PALETTE.danger;
      ctx.beginPath();
      ctx.moveTo(ax + Math.cos(ang) * cell * 0.1, ay + Math.sin(ang) * cell * 0.1);
      ctx.lineTo(ax + Math.cos(ang + 2.5) * cell * 0.1, ay + Math.sin(ang + 2.5) * cell * 0.1);
      ctx.lineTo(ax + Math.cos(ang - 2.5) * cell * 0.1, ay + Math.sin(ang - 2.5) * cell * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, cell: number, ox: number, oy: number): void {
    const p = this.player;
    const cx = ox + (p.x + 0.5) * cell;
    const cy = oy + (p.y + 0.5) * cell;
    const r = cell * 0.33;
    const sq = p.squash * 0.18;
    const sx = 1 + sq * (p.face.dc ? 1 : -0.6);
    const sy = 1 + sq * (p.face.dr ? 1 : -0.6);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, sy);
    ctx.fillStyle = withAlpha(PALETTE.player, 0.18);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.player;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.playerCore;
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
    ctx.stroke();
    const ex = p.face.dc * r * 0.38;
    const ey = p.face.dr * r * 0.38;
    ctx.fillStyle = PALETTE.playerCore;
    ctx.beginPath();
    ctx.arc(ex, ey, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.bg;
    ctx.beginPath();
    ctx.arc(ex + p.face.dc * r * 0.1, ey + p.face.dr * r * 0.1, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
