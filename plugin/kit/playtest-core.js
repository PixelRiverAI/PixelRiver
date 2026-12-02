// Playtest kit: the engine-agnostic core behind window.__playtest (protocol version 2).
// Plain browser ESM, zero dependencies, no build step. Copied into the game (src/playtest/), where the copy stays Game
// Code, copyright Pixel River Inc., under the licence the notice file and kit.json beside it name: use and change it
// inside this game, never offer it on its own. No file of the kit spells the tool's name (a build may hold kit code).
//
// What it owns: the clock (running / paused, fixed steps, tick, dilate, watch), a seeded RNG with
// a draw counter, the event ring and counters, declared actions / objectives / scenarios / bots, named
// snapshots, and frame-stamped uncaught errors. The binding (index.js for canvas / three /
// hand-rolled loops, phaser.js for Phaser) supplies `advance(dtMs, simTimeMs, frame)` and `render()`.
//
// Dev-only: only index.js imports this file, inside an import.meta.env.DEV (or playtest-mode
// build + URL flag) branch, so production builds tree-shake it away. Keep this module free of
// top-level side effects: nothing may run when it is imported, or a bundler would have to keep it.

export const PROTOCOL_VERSION = 2;

/** Hard limits, shared with the CLI. */
export const LIMITS = {
  /** Most fixed steps one tick() or watch() may run (10 minutes at 60 steps per second). */
  maxSteps: 36000,
  /** dilate() clamps the time scale to 0..maxTimeScale. */
  maxTimeScale: 10,
  /** Game time one animation frame may owe the running clock, after time scaling (a backgrounded tab must not lurch). */
  maxFrameMs: 250,
  /** Event ring size. */
  events: 512,
  /** Errors shown in state().errors.recent. */
  recentErrors: 10,
  /** Errors kept in memory. */
  errorBuffer: 50,
  /** Named snapshots kept per page. */
  snapshots: 32,
  /** Hitches kept (frames or kit calls whose wall time passed hitchMs), and the latest frames' wall times kept. */
  hitches: 32,
  /** A frame (or one step or paint of a kit call) taking this many ms of wall time is a hitch. */
  hitchMs: 50,
};

/**
 * The hitch ring: the real wall time of every animation frame (boot included), and of every step and paint a kit call
 * (tick, watch) runs on a paused clock, where a 6 s shader compile is otherwise just a slow tick. It keeps the latest
 * LIMITS.hitches frame times and the latest LIMITS.hitches hitches, each with what the game was doing: the kit frame,
 * the steps it ran, the time spent stepping and painting, and the events emitted during it. Time that is not the
 * game's never counts as a frame's: the wall time inside window.__playtest calls since the frame before (a batch of
 * cheap ticks blocks the page for seconds) is taken off the next frame's dt, and a frame on a paused clock that ran no
 * steps (the driver's screenshots and waits fill its gap), or the first after the page was hidden or shown, is graded
 * on its own steps and paint.
 */
export class HitchRing {
  /** @param {() => number} now wall clock in ms */
  constructor(now) {
    this.now = now;
    this.clear();
  }

  clear() {
    this.frames = 0;
    this.seq = 0;
    this.recent = [];
    this.list = [];
    this.worst = null;
    this.over = { 50: 0, 100: 0, 250: 0, 1000: 0 };
    this.since = this.now();
  }

  /** The counters of one span: frames seen, the latest frame times, the worst span, the counts over 50-1000 ms. */
  tally(kind, ms, frame, now) {
    if (kind === 'frame' || kind === 'boot') {
      this.frames += 1;
      this.recent.push(Math.round(ms * 10) / 10);
      if (this.recent.length > LIMITS.hitches) this.recent.shift();
    }
    if (ms >= 50) for (const k of Object.keys(this.over)) if (ms >= Number(k)) this.over[k] += 1;
    if (!this.worst || ms > this.worst.ms) this.worst = { ms: Math.round(ms * 10) / 10, kind, frame, at: Math.round(typeof now === 'function' ? now() : this.now()) };
  }

  /** One measured span: a frame (its wall dt since the previous one), or a kit call's worst step or paint. */
  note(entry) {
    const ms = entry.ms;
    this.tally(entry.kind, ms, entry.frame, () => entry.at);
    if (ms < LIMITS.hitchMs) return;
    this.seq += 1;
    const round = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v);
    const out = { seq: this.seq };
    for (const [k, v] of Object.entries(entry)) if (v !== undefined && v !== null) out[k] = Array.isArray(v) ? v.slice(0, 8) : round(v);
    this.list.push(out);
    if (this.list.length > LIMITS.hitches) this.list.splice(0, this.list.length - LIMITS.hitches);
  }

  /** Plain JSON: frames seen, the worst span, counts over 50/100/250/1000 ms, the latest frame times and hitches. */
  read(sinceSeq = 0) {
    const since = Number.isFinite(Number(sinceSeq)) ? Number(sinceSeq) : 0;
    return {
      thresholdMs: LIMITS.hitchMs,
      frames: this.frames,
      forMs: Math.round(this.now() - this.since),
      worst: this.worst ? { ...this.worst } : null,
      over: { ...this.over },
      recent: this.recent.slice(),
      hitches: this.list.filter((h) => h.seq > since).map((h) => ({ ...h, ...(h.events ? { events: h.events.slice() } : {}) })),
      nextSeq: this.seq,
    };
  }
}

const STEP_EPSILON_MS = 1e-6;
const DEF_KEYS = ['actions', 'objectives', 'scenarios', 'events', 'bots', 'state', 'entities', 'snapshot', 'restore', 'reset', 'sound', 'stage'];
const HOOKS = ['state', 'entities', 'snapshot', 'restore', 'reset'];
/** Optional hooks a module may supply once, not listed in discover().hooks: `stage(spec)` places a framing's cast. */
const EXTRA_HOOKS = ['stage'];
/** The largest stage spec (JSON characters): a cast, never a level. */
const MAX_STAGE_JSON = 8000;

/** Seeds are unsigned 32-bit integers. */
export function normalizeSeed(seed) {
  const n = Number(seed);
  if (!Number.isFinite(n)) return 1;
  return Math.floor(Math.abs(n)) >>> 0;
}

/**
 * mulberry32 with its whole state exposed (one uint32), so a snapshot can store the cursor exactly.
 * @param {number} seed
 */
export function makeRng(seed) {
  const rng = {
    state: normalizeSeed(seed),
    next() {
      rng.state = (rng.state + 0x6d2b79f5) | 0;
      let t = Math.imul(rng.state ^ (rng.state >>> 15), 1 | rng.state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
  return rng;
}

/** The built-in bot: no input at all, the baseline (what happens when nobody plays). */
export const IDLE_BOT = 'idle';
const IDLE_SPEC = { describe: 'No input at all: the baseline (what happens when nobody plays).', privileges: { controls: 'none', aim: 'none', info: 'screen' }, start() {}, stop() {} };
/** Reactions faster than this are not a person's: such a bot proves only that a goal can be reached. */
export const HUMAN_REACTION_MS = 150;

/**
 * What a bot run can prove, from its privileges: 'baseline' (no input), 'reachability' (all characters, perfect aim,
 * full information, or reactions under HUMAN_REACTION_MS, also when it declares none: never proof of fun or
 * difficulty) or 'experience' (plays as a person could). Seed words: any other value is allowed and read as a person's.
 * @param {any} privileges
 * @returns {{ proof: 'baseline'|'reachability'|'experience', why: string[] }}
 */
export function botProof(privileges) {
  const p = privileges !== null && typeof privileges === 'object' ? privileges : {};
  const word = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
  if (word(p.controls) === 'none') return { proof: 'baseline', why: ['no input at all'] };
  const why = [];
  if (word(p.controls) === 'all characters') why.push('controls all characters');
  if (word(p.aim) === 'perfect') why.push('perfect aim');
  if (word(p.info) === 'full') why.push('full information');
  if (typeof p.reactionMs !== 'number' || !Number.isFinite(p.reactionMs)) why.push('no reactionMs declared (taken as instant)');
  else if (p.reactionMs < HUMAN_REACTION_MS) why.push(`reacts in ${p.reactionMs} ms (under ${HUMAN_REACTION_MS})`);
  return { proof: why.length ? 'reachability' : 'experience', why };
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function errorMessage(err) {
  if (err instanceof Error) return err.message;
  try {
    return typeof err === 'string' ? err : JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/** JSON round trip: plain data only, never a live reference into the game. */
function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function safeBool(fn) {
  try {
    return Boolean(fn());
  } catch {
    return false;
  }
}

/** "Declared actions: `a`, `b`." — what the caller could have asked for. */
function declaredList(names, what) {
  const sorted = [...names].sort();
  if (!sorted.length) return `This game declares no ${what}.`;
  const shown = sorted.slice(0, 16).map((n) => `\`${n}\``).join(', ');
  return `Declared ${what}: ${shown}${sorted.length > 16 ? `, and ${sorted.length - 16} more` : ''}.`;
}

function refuse(error, extra = {}) {
  return { ok: false, error, ...extra };
}

/**
 * How often a paused, unchanged clock repaints. Every frame made each screenshot of a heavy scene wait behind full
 * repaints in a software renderer (8.7 s on a large 3D scene); a change repaints at once.
 */
export const PAUSED_REPAINT_MS = 250;

export class PlaytestCore {
  /**
   * @param {{ seed?: number, fixedDtMs?: number, startPaused?: boolean, log?: (msg: string) => void }} [opts]
   */
  constructor(opts = {}) {
    const seed = normalizeSeed(opts.seed ?? 1);
    const fixedDtMs = Number(opts.fixedDtMs) > 0 ? Number(opts.fixedDtMs) : 1000 / 60;
    this.clock = { mode: 'running', timeScale: 1, frame: 0, simTimeMs: 0, fixedDtMs, seed };
    this.rng = makeRng(seed);
    this.draws = 0;
    this.owedMs = 0;
    // a paused clock paints only when something changed (a step, a kit call, a resize, invalidate()): a heavy scene
    // repainted every animation frame made each screenshot wait behind full repaints in a software renderer
    this.dirty = true;
    this.pendingPause = Boolean(opts.startPaused);
    this.gameReady = true;
    this.binding = null;
    this.ring = [];
    this.seq = 0;
    this.counters = {};
    this.errors = [];
    this.errorTotal = 0;
    this.edges = new Map();
    this.snapshots = new Map();
    this.def = { actions: {}, objectives: [], scenarios: {}, events: [], bots: {} };
    /**
     * The running bot { id, spec }, humanized inputs waiting for their game time { at, run }, and every humanizer's
     * stream { rng, seed (its own, or null), i, owned (made by the running bot: dropped when it stops) }.
     */
    this.activeBot = null;
    this.later = [];
    this.humans = [];
    this.startingBot = false;
    this.log = typeof opts.log === 'function' ? opts.log : (msg) => globalThis.console?.error?.(msg);
    // the hitch ring and the work of the span being measured (steps, their wall ms, the paint's, the events it emitted)
    const clock = typeof opts.now === 'function' ? opts.now : () => globalThis.performance?.now?.() ?? Date.now();
    this.wallNow = clock;
    this.hitch = new HitchRing(clock);
    this.span = null;
    // since the last animation frame: wall ms spent inside window.__playtest calls (the driver's, not the game's), and
    // whether the page was hidden or shown (no animation frame runs while it is hidden)
    this.callMs = 0;
    this.gapNext = false;
  }

  /** The next animation frame's gap is not the game's (the page was hidden or shown): it is graded on its own work. */
  noteGap() {
    this.gapNext = true;
  }

  /** Start measuring a span of work (an animation frame, a tick, a watch). */
  beginSpan() {
    this.span = { steps: 0, stepMs: 0, worstStepMs: 0, paintMs: 0, events: [] };
    return this.span;
  }

  /**
   * End the span: a frame is graded on its wall dt less the time spent inside kit calls since the frame before
   * (`outside.callMs`), or on its own steps and paint when its gap was not the game's (a paused clock with no step run,
   * the page hidden or shown: `outside.gap`); a kit call on its worst single step and its paint.
   */
  endSpan(kind, wallDtMs, outside = null) {
    const sp = this.span;
    this.span = null;
    if (!sp) return;
    const frameLike = kind === 'frame' || kind === 'boot';
    const dt = Math.max(0, Number(wallDtMs) || 0);
    const callMs = frameLike ? Math.max(0, Number(outside?.callMs) || 0) : 0;
    const own = frameLike && (Boolean(outside?.gap) || (kind === 'frame' && sp.steps === 0 && this.clock.mode === 'paused'));
    const ms = !frameLike ? Math.max(sp.worstStepMs, sp.paintMs) : own ? sp.stepMs + sp.paintMs : Math.max(0, dt - callMs);
    // an ordinary frame only moves the counters (no entry is built: this runs every animation frame)
    if (ms < LIMITS.hitchMs) {
      this.hitch.tally(kind, ms, this.clock.frame, frameLike ? this.wallNow : null);
      return;
    }
    this.hitch.note({
      kind,
      ms,
      at: this.wallNow(),
      frame: this.clock.frame,
      steps: sp.steps,
      workMs: sp.stepMs + sp.paintMs,
      stepMs: sp.stepMs,
      ...(frameLike ? {} : { worstStepMs: sp.worstStepMs }),
      paintMs: sp.paintMs,
      ...(frameLike ? { dtMs: dt, ...(callMs ? { callMs } : {}), graded: own ? 'work' : 'wall' } : {}),
      mode: this.clock.mode,
      ...(sp.events.length ? { events: sp.events } : {}),
    });
  }

  /** The hitch ring (HitchRing.read): `{ since: seq }` for the hitches after one; `{ clear: true }` starts a new window after reading. */
  hitches(opts = {}) {
    const o = isPlainObject(opts) ? opts : {};
    const out = this.hitch.read(o.since ?? 0);
    if (o.clear === true) this.hitch.clear();
    return out;
  }

  // --- binding ---------------------------------------------------------------------------------

  /**
   * Connect the game loop. `advance(dtMs)` runs one fixed step of game logic; `render()` paints the
   * current state without advancing it; `ready()` says the engine can be stepped (Phaser: booted).
   * @param {{ advance: (dtMs: number, simTimeMs: number, frame: number) => void, render?: () => void, ready?: () => boolean }} binding
   */
  attach(binding) {
    if (!binding || typeof binding.advance !== 'function') throw new TypeError('attach() needs advance(dtMs)');
    if (this.binding) throw new Error('A game loop is already attached to the playtest kit (start the loop once).');
    this.binding = {
      advance: binding.advance,
      render: typeof binding.render === 'function' ? binding.render : null,
      ready: typeof binding.ready === 'function' ? binding.ready : () => true,
    };
    this.applyReady();
  }

  /** The game says whether it finished booting (default: ready). */
  setReady(ready) {
    this.gameReady = Boolean(ready);
    this.applyReady();
  }

  isReady() {
    return Boolean(this.binding) && this.gameReady && safeBool(this.binding.ready);
  }

  /** A clock asked to start paused (the CLI's runs) pauses, and reseeds, the moment the game is ready. */
  applyReady() {
    if (!this.pendingPause || !this.isReady()) return;
    this.pendingPause = false;
    this.clock.mode = 'paused';
    this.owedMs = 0;
    this.rng = makeRng(this.clock.seed);
    this.draws = 0;
    this.reseedHumans();
  }

  /**
   * Called once per animation frame with the wall-clock delta. Running: wall time × timeScale is
   * owed and spent in whole fixed steps (at most LIMITS.maxFrameMs of wall time per frame).
   * Paused: nothing advances; the frame is painted at once after a change (a step, a kit call, input, a resize,
   * invalidate()) and otherwise every PAUSED_REPAINT_MS. Errors are recorded, never rethrown.
   */
  frame(wallDtMs) {
    // every animation frame's wall time is kept, boot included (a load that freezes the page is a hitch too), less
    // what was not the game's since the frame before (kit calls, a hidden page)
    const outside = { callMs: this.callMs, gap: this.gapNext };
    this.callMs = 0;
    this.gapNext = false;
    this.beginSpan();
    if (!this.binding || !safeBool(this.binding.ready)) {
      this.endSpan('boot', wallDtMs, outside);
      return;
    }
    try {
      this.frameWork(wallDtMs);
    } finally {
      this.endSpan(this.isReady() ? 'frame' : 'boot', wallDtMs, outside);
    }
  }

  /** The work of one animation frame (frame() measures it). */
  frameWork(wallDtMs) {
    this.applyReady();
    const c = this.clock;
    if (c.mode === 'running' || this.pendingPause) {
      // Capped after scaling: dilate(10) plus a hitch still owes at most maxFrameMs of game time.
      const scaled = Math.max(0, Number(wallDtMs) || 0) * (this.pendingPause ? 1 : c.timeScale);
      this.owedMs += Math.min(scaled, LIMITS.maxFrameMs);
      try {
        while (this.owedMs + STEP_EPSILON_MS >= c.fixedDtMs) {
          this.owedMs = Math.max(0, this.owedMs - c.fixedDtMs);
          this.step();
          if (this.pendingPause) this.applyReady();
          if (c.mode !== 'running' && !this.pendingPause) break;
        }
      } catch (err) {
        this.owedMs = 0;
        this.recordError(err);
        this.log(`[playtest] a game step threw at frame ${c.frame}: ${errorMessage(err)}`);
      }
    } else {
      this.owedMs = 0;
    }
    if (c.mode !== 'running' && !this.dirty) {
      // paused and unchanged: a slow repaint still shows what the kit cannot see (an editor typing a value)
      this.pausedQuietMs = (this.pausedQuietMs ?? 0) + Math.max(0, Number(wallDtMs) || 0);
      if (this.pausedQuietMs < PAUSED_REPAINT_MS) return;
    }
    this.pausedQuietMs = 0;
    this.dirty = false;
    this.paint();
  }

  /** Paint on the next frame even though the clock is paused (a change the kit did not see: the game's own UI). */
  invalidate() {
    this.dirty = true;
    return { ok: true };
  }

  paint() {
    if (!this.binding?.render) return false;
    const t0 = this.span ? this.wallNow() : 0;
    try {
      this.binding.render();
      if (this.span) this.span.paintMs += this.wallNow() - t0;
      return true;
    } catch (err) {
      this.recordError(err);
      this.log(`[playtest] render threw at frame ${this.clock.frame}: ${errorMessage(err)}`);
      return false;
    }
  }

  /**
   * One fixed step: the frame counter moves first, so events emitted during the step carry it. Humanized inputs that
   * are due, then the running bot's update, go before the game's step.
   */
  step() {
    const c = this.clock;
    c.frame += 1;
    c.simTimeMs += c.fixedDtMs;
    this.dirty = true;
    if (this.later.length) this.deliverInputs();
    const t0 = this.span ? this.wallNow() : 0;
    if (this.activeBot?.spec.update) this.activeBot.spec.update(c.fixedDtMs, c.simTimeMs, c.frame);
    this.binding.advance(c.fixedDtMs, c.simTimeMs, c.frame);
    this.evaluateObjectives();
    if (this.span) {
      const ms = this.wallNow() - t0;
      this.span.steps += 1;
      this.span.stepMs += ms;
      if (ms > this.span.worstStepMs) this.span.worstStepMs = ms;
    }
  }

  evaluateObjectives() {
    for (const o of this.def.objectives) {
      const now = safeBool(o.done);
      const was = this.edges.get(o.id) ?? false;
      this.edges.set(o.id, now);
      if (now && !was) this.emit('objective_complete', { id: o.id });
    }
  }

  // --- clock -----------------------------------------------------------------------------------

  clockState() {
    const c = this.clock;
    return { mode: c.mode, timeScale: c.timeScale, frame: c.frame, simTimeMs: Math.round(c.simTimeMs * 1000) / 1000, fixedDtMs: c.fixedDtMs, seed: c.seed };
  }

  pause() {
    this.pendingPause = false;
    this.clock.mode = 'paused';
    this.owedMs = 0;
    return { ok: true, clock: this.clockState() };
  }

  resume() {
    this.pendingPause = false;
    this.clock.mode = 'running';
    return { ok: true, clock: this.clockState() };
  }

  dilate(factor) {
    const f = Number(factor);
    if (typeof factor !== 'number' || !Number.isFinite(f)) return refuse(`dilate(factor) needs a number from 0 to ${LIMITS.maxTimeScale} (got ${JSON.stringify(factor)})`);
    this.clock.timeScale = Math.min(LIMITS.maxTimeScale, Math.max(0, f));
    return { ok: true, clock: this.clockState() };
  }

  /** Validates a step count: an integer 0..LIMITS.maxSteps. */
  checkSteps(n, what) {
    if (!Number.isInteger(n) || n < 0 || n > LIMITS.maxSteps) {
      return `${what} must be an integer from 0 to ${LIMITS.maxSteps} (got ${JSON.stringify(n)})`;
    }
    if (!this.binding) return 'No game loop is attached yet: the game has not called startLoop()/startPhaser().';
    if (!safeBool(this.binding.ready)) return 'The engine has not finished booting yet: wait for state().ready.';
    return null;
  }

  /** Exactly n fixed steps, then one paint; the clock stays paused. */
  tick(n = 1) {
    const bad = this.checkSteps(n, 'tick(n)');
    if (bad) return refuse(bad, { clock: this.clockState() });
    this.beginSpan();
    try {
      return this.tickWork(n);
    } finally {
      this.endSpan('tick');
    }
  }

  /** The steps and paint of tick(n) (tick() measures them). */
  tickWork(n) {
    this.pause();
    let done = 0;
    try {
      for (; done < n; done += 1) this.step();
    } catch (err) {
      this.recordError(err);
      this.paint();
      return refuse(`the game threw during step ${done + 1} of ${n} (frame ${this.clock.frame}): ${errorMessage(err)}`, { frames: done, clock: this.clockState() });
    }
    if (n > 0) this.paint();
    return { ok: true, frames: n, clock: this.clockState() };
  }

  /**
   * Step until the named event fires (during the watch) or the named objective is done, at most
   * maxFrames steps. A miss ({hit:false}) is a normal result. Leaves the clock paused.
   * @param {{ event?: string, objective?: string, maxFrames?: number }} opts
   */
  watch(opts = {}) {
    if (!isPlainObject(opts)) return refuse('watch() needs { event?, objective?, maxFrames? }');
    const unknown = Object.keys(opts).filter((k) => !['event', 'objective', 'maxFrames'].includes(k));
    if (unknown.length) return refuse(`watch() has unknown field(s) ${unknown.join(', ')}; allowed: event, objective, maxFrames`);
    const { event, objective } = opts;
    if (event === undefined && objective === undefined) return refuse('watch() needs an event or an objective to wait for');
    if (event !== undefined && (typeof event !== 'string' || !event)) return refuse('watch({event}) must be a non-empty event name');
    let target = null;
    if (objective !== undefined) {
      target = this.def.objectives.find((o) => o.id === objective) ?? null;
      if (!target) return refuse(`unknown objective '${objective}'. ${declaredList(this.def.objectives.map((o) => o.id), 'objectives')}`, { objectives: this.def.objectives.map((o) => o.id) });
    }
    const maxFrames = opts.maxFrames ?? 600;
    const bad = this.checkSteps(maxFrames, 'watch maxFrames');
    if (bad) return refuse(bad, { clock: this.clockState() });
    this.beginSpan();
    try {
      return this.watchWork(event, target, maxFrames);
    } finally {
      this.endSpan('watch');
    }
  }

  /** The steps and paint of watch() (watch() measures them). */
  watchWork(event, target, maxFrames) {
    this.pause();
    if (target && safeBool(target.done)) return { ok: true, hit: true, frames: 0, clock: this.clockState(), objective: target.id };
    // Only events emitted during the watch count; each step scans just the events it added.
    let checked = this.seq;
    const fired = () => {
      if (!event || this.seq === checked) return undefined;
      let hit;
      for (let i = this.ring.length - 1; i >= 0 && this.ring[i].seq > checked; i -= 1) if (this.ring[i].name === event) hit = this.ring[i];
      checked = this.seq;
      return hit;
    };
    let frames = 0;
    let hit = false;
    let firedEvent;
    try {
      while (frames < maxFrames) {
        this.step();
        frames += 1;
        firedEvent = fired();
        if (firedEvent || (target && safeBool(target.done))) {
          hit = true;
          break;
        }
      }
    } catch (err) {
      this.recordError(err);
      this.paint();
      return refuse(`the game threw during watch step ${frames + 1} (frame ${this.clock.frame}): ${errorMessage(err)}`, { frames, clock: this.clockState() });
    }
    if (frames > 0) this.paint();
    return {
      ok: true,
      hit,
      frames,
      clock: this.clockState(),
      ...(firedEvent ? { firedEvent: cloneJson(firedEvent) } : {}),
      ...(hit && !firedEvent && target ? { objective: target.id } : {}),
    };
  }

  // --- RNG -------------------------------------------------------------------------------------

  /** Deterministic random in [0, 1). Gameplay code draws from this instead of Math.random. */
  random() {
    this.draws += 1;
    return this.rng.next();
  }

  /**
   * Reseed and restart the kit's clock, events, counters, errors and snapshots, then call the game's
   * reset(seed) hook if it declared one.
   */
  reset(seed) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return refuse(`reset(seed) needs an integer from 0 to 4294967295 (got ${JSON.stringify(seed)})`);
    const c = this.clock;
    c.seed = seed;
    c.frame = 0;
    c.simTimeMs = 0;
    this.rng = makeRng(seed);
    this.draws = 0;
    this.owedMs = 0;
    this.ring = [];
    this.seq = 0;
    this.counters = {};
    this.errors = [];
    this.errorTotal = 0;
    this.edges = new Map();
    this.snapshots = new Map();
    this.stopBot();
    this.later = [];
    this.reseedHumans();
    for (const o of this.def.objectives) this.edges.set(o.id, false);
    if (!this.def.reset) return { ok: true, gameReset: false, note: 'This game declares no reset hook: only the kit was reset (clock, RNG, events, counters, errors).', clock: this.clockState() };
    try {
      this.def.reset(seed);
    } catch (err) {
      return refuse(`the game's reset hook threw: ${errorMessage(err)}`, { clock: this.clockState() });
    }
    for (const o of this.def.objectives) this.edges.set(o.id, safeBool(o.done));
    return { ok: true, gameReset: true, clock: this.clockState() };
  }

  // --- events ----------------------------------------------------------------------------------

  /** Record a game event: a ring entry {seq, name, frame, data} and counters[name] += 1. */
  emit(name, data) {
    if (typeof name !== 'string' || !name) throw new TypeError('emit(name, data) needs a non-empty event name');
    let payload;
    if (data !== undefined) {
      try {
        payload = cloneJson(data);
      } catch {
        payload = { unserializable: true };
      }
    }
    this.seq += 1;
    this.ring.push({ seq: this.seq, name, frame: this.clock.frame, ...(payload !== undefined ? { data: payload } : {}) });
    if (this.span && this.span.events.length < 8) this.span.events.push(name);
    if (this.ring.length > LIMITS.events) this.ring.splice(0, this.ring.length - LIMITS.events);
    this.counters[name] = (this.counters[name] ?? 0) + 1;
  }

  /** Events after `sinceSeq`; `dropped` counts ones the 512-entry ring already evicted. */
  events(sinceSeq = 0) {
    const since = Number.isFinite(Number(sinceSeq)) ? Number(sinceSeq) : 0;
    const list = this.ring.filter((e) => e.seq > since);
    const oldest = this.ring.length ? this.ring[0].seq : this.seq + 1;
    return { events: cloneJson(list), nextSeq: this.seq, dropped: Math.max(0, oldest - since - 1) };
  }

  // --- errors ----------------------------------------------------------------------------------

  /** An uncaught error, stamped with the frame it landed on. */
  recordError(e) {
    const isErr = e instanceof Error;
    const message = String((isErr ? e.message : e?.message) ?? errorMessage(e) ?? 'uncaught error').slice(0, 500);
    this.errorTotal += 1;
    this.errors.push({
      message,
      ...(e && !isErr && e.source ? { source: String(e.source) } : {}),
      ...(e && !isErr && Number.isFinite(e.line) ? { line: e.line } : {}),
      frame: this.clock.frame,
    });
    if (this.errors.length > LIMITS.errorBuffer) this.errors.splice(0, this.errors.length - LIMITS.errorBuffer);
  }

  // --- declarations ----------------------------------------------------------------------------

  /**
   * Additive across calls (one call per feature module is fine). Duplicate action, objective or
   * scenario ids throw, and so does a second state/entities/snapshot/restore/reset hook.
   */
  define(def) {
    if (!isPlainObject(def)) throw new TypeError('definePlaytest() needs an object');
    const unknown = Object.keys(def).filter((k) => !DEF_KEYS.includes(k));
    if (unknown.length) throw new TypeError(`definePlaytest(): unknown field(s) ${unknown.join(', ')}; allowed: ${DEF_KEYS.join(', ')}`);
    const actions = def.actions ?? {};
    if (!isPlainObject(actions)) throw new TypeError('definePlaytest({ actions }) must be an object of { id: { params?, legal?(), apply(params) } }');
    for (const [id, a] of Object.entries(actions)) {
      if (!isPlainObject(a) || typeof a.apply !== 'function') throw new TypeError(`action '${id}' needs apply(params)`);
      if (a.legal !== undefined && typeof a.legal !== 'function') throw new TypeError(`action '${id}': legal must be a function`);
      if (a.params !== undefined && !isPlainObject(a.params)) throw new TypeError(`action '${id}': params must be an object { name: "description" }`);
      for (const k of ['label', 'group', 'hint']) if (a[k] !== undefined && typeof a[k] !== 'string') throw new TypeError(`action '${id}': ${k} must be a string`);
      if (Object.hasOwn(this.def.actions, id)) throw new Error(`definePlaytest(): action '${id}' is already declared; ids must be unique across the game`);
      if (this.editor && Object.hasOwn(this.editor.merged.actions, id)) throw new Error(`definePlaytest(): action '${id}' is already declared with defineEditor`);
    }
    const objectives = def.objectives ?? [];
    if (!Array.isArray(objectives)) throw new TypeError('definePlaytest({ objectives }) must be an array of { id, describe, done() }');
    const seen = new Set(this.def.objectives.map((o) => o.id));
    for (const o of objectives) {
      if (!isPlainObject(o) || typeof o.id !== 'string' || !o.id || typeof o.done !== 'function') throw new TypeError('each objective needs { id: string, describe: string, done(): boolean }');
      if (seen.has(o.id)) throw new Error(`definePlaytest(): objective '${o.id}' is already declared; ids must be unique across the game`);
      seen.add(o.id);
    }
    const scenarios = def.scenarios ?? {};
    if (!isPlainObject(scenarios)) throw new TypeError('definePlaytest({ scenarios }) must be an object of { name: () => void }');
    for (const [name, fn] of Object.entries(scenarios)) {
      if (typeof fn !== 'function') throw new TypeError(`scenario '${name}' must be a function`);
      if (Object.hasOwn(this.def.scenarios, name)) throw new Error(`definePlaytest(): scenario '${name}' is already declared; names must be unique across the game`);
    }
    const events = def.events ?? [];
    if (!Array.isArray(events) || events.some((e) => typeof e !== 'string' || !e)) throw new TypeError('definePlaytest({ events }) must be an array of event names');
    const bots = def.bots ?? {};
    if (!isPlainObject(bots)) throw new TypeError('definePlaytest({ bots }) must be an object of { id: { describe, privileges: { controls, reactionMs?, aim?, info?, switching?, notes? }, start(params), stop(), update?(dtMs) } }');
    for (const [id, b] of Object.entries(bots)) {
      if (id === IDLE_BOT) throw new Error(`definePlaytest(): bot '${IDLE_BOT}' is built in (no input at all); give yours another id`);
      if (!isPlainObject(b) || typeof b.start !== 'function' || typeof b.stop !== 'function') throw new TypeError(`bot '${id}' needs start(params) and stop()`);
      if (b.update !== undefined && typeof b.update !== 'function') throw new TypeError(`bot '${id}': update must be a function (called once per fixed step while the bot runs)`);
      const p = b.privileges;
      if (!isPlainObject(p) || typeof p.controls !== 'string' || !p.controls.trim()) throw new TypeError(`bot '${id}' needs privileges: { controls: "active character" | "one character" | "all characters" | …, reactionMs?, aim?, info?, switching?, notes? }`);
      if (p.reactionMs !== undefined && !(typeof p.reactionMs === 'number' && p.reactionMs >= 0)) throw new TypeError(`bot '${id}': privileges.reactionMs must be a number of ms >= 0`);
      if (Object.hasOwn(this.def.bots, id)) throw new Error(`definePlaytest(): bot '${id}' is already declared; ids must be unique across the game`);
    }
    for (const hook of [...HOOKS, ...EXTRA_HOOKS]) {
      if (def[hook] === undefined) continue;
      if (typeof def[hook] !== 'function') throw new TypeError(`definePlaytest({ ${hook} }) must be a function`);
      if (this.def[hook]) throw new Error(`definePlaytest(): the ${hook} hook is already defined; only one module may supply it`);
    }
    if (def.sound !== undefined) {
      if (!isPlainObject(def.sound) || typeof def.sound.muted !== 'function' || typeof def.sound.mute !== 'function') throw new TypeError('definePlaytest({ sound }) must be { muted(): boolean, mute(on: boolean) }: the mute the game has, read and set');
      if (this.def.sound) throw new Error('definePlaytest(): the sound hook is already defined; only one module may supply it');
    }
    // All checks passed: merge.
    Object.assign(this.def.actions, actions);
    for (const o of objectives) {
      this.def.objectives.push({ id: o.id, describe: String(o.describe ?? ''), done: o.done });
      this.edges.set(o.id, false);
    }
    Object.assign(this.def.scenarios, scenarios);
    for (const e of events) if (!this.def.events.includes(e)) this.def.events.push(e);
    for (const [id, b] of Object.entries(bots)) this.def.bots[id] = { ...b, describe: String(b.describe ?? ''), privileges: cloneJson(b.privileges) };
    for (const hook of [...HOOKS, ...EXTRA_HOOKS]) if (def[hook]) this.def[hook] = def[hook];
    if (def.sound) this.def.sound = { muted: def.sound.muted, mute: def.sound.mute };
  }

  // --- introspection ---------------------------------------------------------------------------

  objectives() {
    return this.def.objectives.map((o) => ({ id: o.id, describe: o.describe, done: safeBool(o.done) }));
  }

  actions() {
    const text = (v) => typeof v === 'string' && v !== '';
    return Object.entries(this.def.actions).map(([id, a]) => ({
      id,
      ...(a.params ? { params: cloneJson(a.params) } : {}),
      legal: a.legal ? safeBool(a.legal) : true,
      ...(text(a.label) ? { label: a.label } : {}),
      ...(text(a.group) ? { group: a.group } : {}),
      ...(text(a.hint) ? { hint: a.hint } : {}),
    }));
  }

  gameState() {
    if (!this.def.state) return null;
    try {
      return cloneJson(this.def.state()) ?? null;
    } catch (err) {
      return { error: `state() threw: ${errorMessage(err)}` };
    }
  }

  state() {
    let entities;
    if (this.def.entities) {
      try {
        entities = cloneJson(this.def.entities()) ?? [];
      } catch (err) {
        entities = [{ id: 'error', error: `entities() threw: ${errorMessage(err)}` }];
      }
    }
    return {
      ready: this.isReady(),
      clock: this.clockState(),
      game: this.gameState(),
      ...(entities !== undefined ? { entities } : {}),
      objectives: this.objectives(),
      counters: { ...this.counters },
      errors: { total: this.errorTotal, recent: this.errors.slice(-LIMITS.recentErrors).map((e) => ({ ...e })) },
    };
  }

  discover() {
    const seenEvents = new Set([...this.def.events, ...Object.keys(this.counters)]);
    return {
      version: PROTOCOL_VERSION,
      ready: this.isReady(),
      clock: this.clockState(),
      actions: this.actions(),
      objectives: this.objectives(),
      scenarios: Object.keys(this.def.scenarios),
      events: [...seenEvents],
      snapshots: [...this.snapshots.keys()],
      hooks: Object.fromEntries(HOOKS.map((h) => [h, Boolean(this.def[h])])),
      bots: this.bots(),
      activeBot: this.activeBot?.id ?? null,
      rngDraws: this.draws,
      limits: { ...LIMITS },
    };
  }

  // --- bots ------------------------------------------------------------------------------------

  /** Every bot (idle first) with its privileges and proof label. */
  bots() {
    return [[IDLE_BOT, IDLE_SPEC], ...Object.entries(this.def.bots)].map(([id, b]) => ({
      id, describe: b.describe, privileges: cloneJson(b.privileges), ...botProof(b.privileges), ...(b === IDLE_SPEC ? { builtIn: true } : {}),
    }));
  }

  /** Start a bot (stopping the one running), or stop it with null. start(params) runs once, update(dtMs) every fixed step. */
  bot(id, params) {
    if (id === null || id === undefined) return { ok: true, stopped: this.stopBot(), clock: this.clockState() };
    const spec = id === IDLE_BOT ? IDLE_SPEC : typeof id === 'string' && Object.hasOwn(this.def.bots, id) ? this.def.bots[id] : null;
    const ids = [IDLE_BOT, ...Object.keys(this.def.bots)];
    if (!spec) return refuse(`unknown bot '${id}'. ${declaredList(ids, 'bots')}`, { bots: ids });
    if (params !== undefined && params !== null && !isPlainObject(params)) return refuse(`bot '${id}': params must be an object`);
    this.stopBot();
    this.startingBot = true;
    try {
      spec.start(cloneJson(params ?? {}));
    } catch (err) {
      this.humans = this.humans.filter((h) => !h.owned);
      return refuse(`bot '${id}' threw in start(): ${errorMessage(err)}`);
    } finally {
      this.startingBot = false;
    }
    this.activeBot = { id, spec };
    return { ok: true, id, privileges: cloneJson(spec.privileges), ...botProof(spec.privileges), clock: this.clockState() };
  }

  /**
   * Stop the running bot (an error in its stop() is recorded); returns its id, or null when none ran. Its humanized
   * inputs still waiting never arrive, and the humanizers it made are forgotten.
   */
  stopBot() {
    const a = this.activeBot;
    if (!a) return null;
    this.activeBot = null;
    this.later = [];
    this.humans = this.humans.filter((h) => !h.owned);
    try {
      a.spec.stop();
    } catch (err) {
      this.recordError(err);
    }
    return a.id;
  }

  /**
   * A bot's input function made human: a call is dropped with probability dropRate, numeric `aim` / `angle` fields of
   * its first argument move by up to ±aimJitter, and it reaches `fn` reactionMs of game time later. Seeded with its own
   * stream (opts.seed, else from the clock seed and its place), so the game's draws stay the same; reset(seed) restarts
   * it and snapshots keep it. A drop returns false.
   * @param {(...args: any[]) => void} fn
   * @param {{ reactionMs?: number, dropRate?: number, aimJitter?: number, seed?: number }} [opts]
   */
  humanize(fn, opts) {
    if (typeof fn !== 'function') throw new TypeError('humanize(fn, { reactionMs?, dropRate?, aimJitter?, seed? }) needs a function');
    opts ??= {};
    const num = (v, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(0, Number(v))) : 0);
    const reactionMs = num(opts.reactionMs, 60_000);
    const dropRate = num(opts.dropRate, 1);
    const aimJitter = num(opts.aimJitter, Number.MAX_VALUE);
    const h = { seed: opts.seed ?? null, i: this.humans.length + 1, owned: this.startingBot || Boolean(this.activeBot) };
    h.rng = makeRng(this.humanSeed(h));
    this.humans.push(h);
    const stats = { calls: 0, dropped: 0, delivered: 0 };
    const deliver = (args) => {
      stats.delivered += 1;
      fn(...args);
    };
    const wrapped = (...args) => {
      stats.calls += 1;
      if (dropRate > 0 && h.rng.next() < dropRate) {
        stats.dropped += 1;
        return false;
      }
      if (aimJitter > 0 && isPlainObject(args[0])) {
        const a = { ...args[0] };
        for (const k of ['aim', 'angle']) if (typeof a[k] === 'number') a[k] += (h.rng.next() * 2 - 1) * aimJitter;
        args = [a, ...args.slice(1)];
      }
      if (reactionMs > 0) this.later.push({ at: this.clock.simTimeMs + reactionMs, run: () => deliver(args) });
      else deliver(args);
      return true;
    };
    wrapped.stats = stats;
    return wrapped;
  }

  /** A humanizer's seed: its own, else the clock seed and its place among the humanizers. */
  humanSeed(h) {
    return h.seed ?? this.clock.seed + 0x9e3779b9 * h.i;
  }

  /** Every humanizer back to the start of its stream (the clock seed changed or restarted). */
  reseedHumans() {
    for (const h of this.humans) h.rng = makeRng(this.humanSeed(h));
  }

  /** Hand the humanized inputs whose game time has come to the game, in the order they were made. */
  deliverInputs() {
    const now = this.clock.simTimeMs + STEP_EPSILON_MS;
    const due = this.later.filter((x) => x.at <= now);
    if (!due.length) return;
    this.later = this.later.filter((x) => x.at > now);
    for (const x of due) x.run();
  }

  // --- driving ---------------------------------------------------------------------------------

  /** Run a declared action; unknown or illegal ones are refused with what exists. */
  act(id, params = {}) {
    const a = typeof id === 'string' ? this.def.actions[id] : undefined;
    const ids = Object.keys(this.def.actions);
    if (!a || !Object.hasOwn(this.def.actions, id)) return refuse(`unknown action '${id}'. ${declaredList(ids, 'actions')}`, { actions: ids });
    if (params !== undefined && params !== null && !isPlainObject(params)) return refuse(`action '${id}': params must be an object`);
    if (a.legal && !safeBool(a.legal)) {
      const game = this.gameState();
      const text = game === null ? '' : JSON.stringify(game).slice(0, 300);
      return refuse(
        `action '${id}' is not legal right now.${text ? ` Game state: ${text}` : ' This game publishes no state() hook, so the refusal cannot say why.'}`,
        { actions: this.actions().filter((x) => x.legal).map((x) => x.id) },
      );
    }
    try {
      a.apply(params ?? {});
    } catch (err) {
      return refuse(`action '${id}' threw: ${errorMessage(err)}`);
    }
    return { ok: true };
  }

  /** Run a declared setup scenario (jump to a boss, a level, the ending). */
  inject(name) {
    const names = Object.keys(this.def.scenarios);
    if (typeof name !== 'string' || !Object.hasOwn(this.def.scenarios, name)) return refuse(`unknown scenario '${name}'. ${declaredList(names, 'scenarios')}`, { scenarios: names });
    try {
      this.def.scenarios[name]();
    } catch (err) {
      return refuse(`scenario '${name}' threw: ${errorMessage(err)}`);
    }
    return { ok: true, clock: this.clockState() };
  }

  /**
   * Place a framing's cast (a `{"stage": {...}}` script step): the game's stage hook gets the spec as plain JSON (by
   * convention { player: { x, y, facing, pose }, enemies: [{ id, x, y, facing }], only: true, camera: { x, y, view } })
   * and moves things itself; the kit only checks it is plain data and that the game registered a hook.
   */
  stage(spec) {
    if (!this.def.stage) return refuse('This game registers no stage hook: definePlaytest({ stage(spec) { … } }) places the player, poses, stages enemies by id and holds the camera for a framing (the playtest kit page: staging a framing).');
    if (!isPlainObject(spec)) return refuse('stage(spec) needs an object, e.g. { "player": { "x": 52.5 }, "enemies": [{ "id": "shield-1", "x": 60.2 }], "only": true }');
    let text;
    try {
      text = JSON.stringify(spec);
    } catch {
      return refuse('stage(spec) takes plain JSON');
    }
    if (text.length > MAX_STAGE_JSON) return refuse(`stage(spec) is ${text.length} characters of JSON: at most ${MAX_STAGE_JSON} (a cast, not a level)`);
    let r;
    try {
      r = this.def.stage(JSON.parse(text));
    } catch (err) {
      return refuse(`the game's stage hook threw: ${errorMessage(err)}`);
    }
    if (isPlainObject(r) && r.ok === false) return refuse(typeof r.error === 'string' ? r.error : 'the game\'s stage hook refused the spec');
    return { ok: true, clock: this.clockState(), ...(isPlainObject(r) && r.ok !== false ? { staged: cloneJson(r) } : {}) };
  }

  /**
   * The game's own mute (its sound hook): `sound()` reads it, `sound({ muted })` sets it as the game's own mute control
   * does (its settings, its save, its HUD) and reads it back. The Play window keeps its Mute and the game's in step
   * with it; a game without the hook is muted by the window alone.
   */
  sound(set) {
    if (!this.def.sound) return refuse('This game registers no sound hook: definePlaytest({ sound: { muted: () => …, mute: (on) => … } }) lets the Play window\'s Mute and the game\'s own mute follow each other.');
    if (set !== undefined) {
      if (!isPlainObject(set) || typeof set.muted !== 'boolean') return refuse('sound(set) takes { muted: true } or { muted: false }');
      try {
        this.def.sound.mute(set.muted);
      } catch (err) {
        return refuse(`the game's sound hook threw: ${errorMessage(err)}`);
      }
    }
    let muted;
    try {
      muted = this.def.sound.muted();
    } catch (err) {
      return refuse(`the game's sound hook threw: ${errorMessage(err)}`);
    }
    if (typeof muted !== 'boolean') return refuse('the game\'s sound hook gave no boolean: muted() must say true or false');
    return { ok: true, muted };
  }

  /** The game's blob (its snapshot hook) plus the kit's clock, counters, errors, events and RNG cursors (humanizers too). */
  snapshot(name) {
    if (typeof name !== 'string' || !name) return refuse('snapshot(name) needs a non-empty name');
    if (!this.def.snapshot || !this.def.restore) return refuse('This game declares no snapshot and restore hooks (definePlaytest({ snapshot, restore })).');
    if (!this.snapshots.has(name) && this.snapshots.size >= LIMITS.snapshots) return refuse(`At most ${LIMITS.snapshots} named snapshots; reuse a name.`);
    let game;
    try {
      game = cloneJson(this.def.snapshot());
    } catch (err) {
      return refuse(`the game's snapshot hook failed: ${errorMessage(err)}`);
    }
    this.snapshots.set(name, {
      game,
      core: {
        clock: { ...this.clock },
        rngState: this.rng.state,
        humanStates: this.humans.map((h) => h.rng.state),
        draws: this.draws,
        counters: { ...this.counters },
        errors: this.errors.map((e) => ({ ...e })),
        errorTotal: this.errorTotal,
        ring: this.ring.map((e) => cloneJson(e)),
        seq: this.seq,
        edges: [...this.edges],
      },
    });
    return { ok: true, clock: this.clockState() };
  }

  /** Put back the kit's half first, then hand the game its blob (the game's hook runs last). */
  restore(name) {
    if (!this.def.snapshot || !this.def.restore) return refuse('This game declares no snapshot and restore hooks (definePlaytest({ snapshot, restore })).');
    const entry = this.snapshots.get(name);
    if (!entry) return refuse(`unknown snapshot '${name}'. ${declaredList([...this.snapshots.keys()], 'snapshots')}`);
    const k = entry.core;
    const { mode } = this.clock;
    this.clock = { ...k.clock, mode, timeScale: this.clock.timeScale };
    this.rng = makeRng(this.clock.seed);
    this.rng.state = k.rngState;
    k.humanStates.forEach((state, i) => {
      if (this.humans[i]) this.humans[i].rng.state = state;
    });
    this.draws = k.draws;
    this.counters = { ...k.counters };
    this.errors = k.errors.map((e) => ({ ...e }));
    this.errorTotal = k.errorTotal;
    this.ring = k.ring.map((e) => cloneJson(e));
    this.seq = k.seq;
    this.edges = new Map(k.edges);
    this.owedMs = 0;
    this.later = [];
    try {
      this.def.restore(cloneJson(entry.game));
    } catch (err) {
      return refuse(`the game's restore hook threw: ${errorMessage(err)}`, { clock: this.clockState() });
    }
    this.paint();
    return { ok: true, clock: this.clockState() };
  }

  // --- the window.__playtest surface -----------------------------------------------------------

  /** Plain JSON in and out; every method is safe to call from page.evaluate. */
  api() {
    // the wall time of a call from outside the game's own frame work (the driver's page.evaluate) is the driver's: it is
    // taken off the next animation frame's dt (endSpan)
    const timed = (fn) => (...args) => {
      if (this.span) return fn(...args);
      const t0 = this.wallNow();
      try {
        return fn(...args);
      } finally {
        this.callMs += Math.max(0, this.wallNow() - t0);
      }
    };
    // every call that can change what is on screen marks the frame for a paint, also while paused
    const changes = (fn) => timed((...args) => {
      this.dirty = true;
      return fn(...args);
    });
    return {
      version: PROTOCOL_VERSION,
      state: timed(() => this.state()),
      discover: timed(() => this.discover()),
      pause: changes(() => this.pause()),
      resume: changes(() => this.resume()),
      tick: changes((n = 1) => this.tick(n)),
      dilate: changes((f) => this.dilate(f)),
      watch: changes((opts) => this.watch(opts ?? {})),
      random: timed(() => this.random()),
      reset: changes((seed) => this.reset(seed)),
      emit: timed((name, data) => this.emit(name, data)),
      events: timed((sinceSeq = 0) => this.events(sinceSeq)),
      act: changes((id, params) => this.act(id, params ?? {})),
      inject: changes((name) => this.inject(name)),
      stage: changes((spec) => this.stage(spec)),
      // a read is cheap (the window polls it); a change may redraw the game's HUD, so it marks the frame for a paint
      sound: timed((set) => {
        if (set !== undefined) this.dirty = true;
        return this.sound(set);
      }),
      snapshot: timed((name) => this.snapshot(name)),
      restore: changes((name) => this.restore(name)),
      definePlaytest: changes((def) => this.define(def)),
      bot: changes((id, params) => this.bot(id, params)),
      setReady: changes((ready) => this.setReady(ready)),
      invalidate: timed(() => this.invalidate()),
      hitches: timed((opts) => this.hitches(opts ?? {})),
    };
  }
}

/** Window property that remembers the error listeners (registered once per window; HMR-safe). */
const LISTENING = '__playtestErrors';

/**
 * Create the core and publish it as window.__playtest.
 * @param {{ seed?: number, fixedDtMs?: number, startPaused?: boolean, target?: any }} [opts]
 */
export function installPlaytest(opts = {}) {
  const target = opts.target ?? globalThis;
  const core = new PlaytestCore(opts);
  const api = core.api();
  target.__playtest = api;
  if (typeof target.addEventListener === 'function') {
    if (!target[LISTENING]) {
      const state = { core };
      target[LISTENING] = state;
      try {
        target.addEventListener('error', (ev) => {
          state.core.recordError({ message: ev?.message || errorMessage(ev?.error) || 'uncaught error', source: ev?.filename || undefined, line: ev?.lineno || undefined });
        });
        target.addEventListener('unhandledrejection', (ev) => {
          state.core.recordError({ message: `unhandled rejection: ${errorMessage(ev?.reason)}` });
        });
        // a resized or re-shown page repaints even while the clock is paused
        for (const name of ['resize', 'visibilitychange', 'pointermove', 'pointerdown', 'keydown']) target.addEventListener(name, () => state.core.invalidate());
        // no animation frame runs while the page is hidden: the gap before the next one is not the game's
        target.addEventListener('visibilitychange', () => state.core.noteGap());
      } catch {
        // best effort: never break the game's boot
      }
    } else {
      target[LISTENING].core = core;
    }
  }
  return core;
}
