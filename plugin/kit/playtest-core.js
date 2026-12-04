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
const DEF_KEYS = ['actions', 'objectives', 'scenarios', 'events', 'bots', 'state', 'entities', 'snapshot', 'restore', 'reset', 'sound', 'input', 'motion', 'stage'];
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
    // the game's motion signals (definePlaytest({ motion })), the running motion trace (null: nothing is sampled) and
    // the last one stopped (kept for motion.read())
    /** @type {Record<string, { unit: string, read: () => unknown, identity: (() => unknown) | null }>} */
    this.motionSignals = {};
    /** @type {MotionTrace | null} */
    this.trace = null;
    /** @type {MotionTrace | null} */
    this.traceDone = null;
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
    // input recording (Recorder, below): a page opened with the record flag records from the fresh run's boundary, where
    // the RNG is reseeded as the game becomes ready (as a paused start does), so a replay draws the same numbers
    this.recorder = new Recorder(this, { record: opts.record, now: clock, target: opts.target });
    this.freshAtReady = Boolean(opts.record);
    /** The frame the game became ready on (null until then): a recording's and a replay's frame 0. */
    this.readyFrame = null;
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
    if (this.readyFrame === null && this.isReady()) {
      // the fresh run's boundary: the frame the game became ready on (a game that boots over a few frames steps through
      // them on wall time, so a recording counts its frames from here)
      this.readyFrame = this.clock.frame;
      if (this.freshAtReady && !this.pendingPause) {
        this.freshAtReady = false;
        this.rng = makeRng(this.clock.seed);
        this.draws = 0;
        this.reseedHumans();
      }
    }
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
    const rec = this.recorder;
    // a recording checks its boundaries here; a replay hands over the inputs of the frame that just completed
    if (rec.state !== 'off') rec.beforeStep();
    if (this.trace) this.trace.beforeStep();
    c.frame += 1;
    c.simTimeMs += c.fixedDtMs;
    this.dirty = true;
    if (this.later.length) this.deliverInputs();
    const t0 = this.span ? this.wallNow() : 0;
    if (this.activeBot?.spec.update) this.activeBot.spec.update(c.fixedDtMs, c.simTimeMs, c.frame);
    rec.inStep = true;
    try {
      this.binding.advance(c.fixedDtMs, c.simTimeMs, c.frame);
    } finally {
      rec.inStep = false;
    }
    this.evaluateObjectives();
    if (rec.state !== 'off') rec.afterStep();
    if (this.span) {
      const ms = this.wallNow() - t0;
      this.span.steps += 1;
      this.span.stepMs += ms;
      if (ms > this.span.worstStepMs) this.span.worstStepMs = ms;
    }
    // a running motion trace samples after the step and the events it emitted
    if (this.trace) this.trace.afterStep();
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
   * Run a setup (reset, restore, inject, stage) with the running motion trace told: the events it emits are the
   * setup's, and a new segment starts after it (no measurement spans a setup).
   * @template T
   * @param {string} kind
   * @param {() => T} fn
   * @returns {T}
   */
  asSetup(kind, fn) {
    const t = this.trace;
    if (t) t.setup = kind;
    try {
      return fn();
    } finally {
      if (t) t.endSetup(kind);
    }
  }

  /**
   * Reseed and restart the kit's clock, events, counters, errors and snapshots, then call the game's
   * reset(seed) hook if it declared one.
   * @param {number} seed
   */
  reset(seed) {
    return this.asSetup('reset', () => this.resetWork(seed));
  }

  /** @param {number} seed */
  resetWork(seed) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return refuse(`reset(seed) needs an integer from 0 to 4294967295 (got ${JSON.stringify(seed)})`);
    this.recorder.boundary('reset');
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
    if (this.trace) this.trace.event(name, this.clock.frame, this.seq);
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
    if (def.input !== undefined && def.input !== null) {
      const bad = adapterProblem(def.input);
      if (bad) throw new TypeError(bad);
      if (this.recorder.adapter) throw new Error('definePlaytest(): the input adapter is already defined; only one module may supply it');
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
    const motion = def.motion === undefined ? {} : motionSignalsOf(def.motion, this.motionSignals);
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
    Object.assign(this.motionSignals, motion);
    // last: attaching may start a recording, which reads the game's settings and fingerprint
    if (def.input) this.recorder.attach(def.input);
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
      // optional capabilities: a client checks for one before it uses it
      capabilities: { inputRecording: { version: RECORDING_VERSION, adapter: this.recorder.adapter?.name ?? null, state: this.recorder.state } },
      motionSignals: { version: MOTION_VERSION, signals: this.motionSignalList() },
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
    this.recorder.boundary('bot');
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
    this.recorder.boundary('act');
    try {
      a.apply(params ?? {});
    } catch (err) {
      return refuse(`action '${id}' threw: ${errorMessage(err)}`);
    }
    return { ok: true };
  }

  /** Run a declared setup scenario (jump to a boss, a level, the ending). */
  inject(name) {
    return this.asSetup('inject', () => this.injectWork(name));
  }

  injectWork(name) {
    const names = Object.keys(this.def.scenarios);
    if (typeof name !== 'string' || !Object.hasOwn(this.def.scenarios, name)) return refuse(`unknown scenario '${name}'. ${declaredList(names, 'scenarios')}`, { scenarios: names });
    this.recorder.boundary('inject');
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
    return this.asSetup('stage', () => this.stageWork(spec));
  }

  stageWork(spec) {
    if (!this.def.stage) return refuse('This game registers no stage hook: definePlaytest({ stage(spec) { … } }) places the player, poses, stages enemies by id and holds the camera for a framing (the playtest kit page: staging a framing).');
    if (!isPlainObject(spec)) return refuse('stage(spec) needs an object, e.g. { "player": { "x": 52.5 }, "enemies": [{ "id": "shield-1", "x": 60.2 }], "only": true }');
    let text;
    try {
      text = JSON.stringify(spec);
    } catch {
      return refuse('stage(spec) takes plain JSON');
    }
    if (text.length > MAX_STAGE_JSON) return refuse(`stage(spec) is ${text.length} characters of JSON: at most ${MAX_STAGE_JSON} (a cast, not a level)`);
    this.recorder.boundary('stage');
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
    return this.asSetup('restore', () => this.restoreWork(name));
  }

  restoreWork(name) {
    if (!this.def.snapshot || !this.def.restore) return refuse('This game declares no snapshot and restore hooks (definePlaytest({ snapshot, restore })).');
    const entry = this.snapshots.get(name);
    if (!entry) return refuse(`unknown snapshot '${name}'. ${declaredList([...this.snapshots.keys()], 'snapshots')}`);
    this.recorder.boundary('restore');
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

  // --- motion traces ---------------------------------------------------------------------------

  /** The declared motion signals: key, unit and whether an identity callback names the subject. */
  motionSignalList() {
    return Object.entries(this.motionSignals).map(([key, s]) => ({ key, unit: s.unit, identity: Boolean(s.identity) }));
  }

  /**
   * Start the one motion trace: `{ signals: [keys], events?: [names], maxFrames? }`. It samples the signals now (the
   * baseline at the current frame), then after every fixed step, and records each named event as it is emitted. A
   * refusal (a trace already running, an unknown signal, a cap) keeps nothing.
   */
  motionStart(opts) {
    if (this.trace) return refuse('a motion trace is already running: stop it first (one trace at a time)', { code: 'active' });
    if (!isPlainObject(opts)) return refuse('motion.start() needs { signals: ["<key>", …], events?: ["<event>", …], maxFrames?: n }');
    const unknown = Object.keys(opts).filter((k) => !['signals', 'events', 'maxFrames'].includes(k));
    if (unknown.length) return refuse(`motion.start() has unknown field(s) ${unknown.join(', ')}; allowed: signals, events, maxFrames`);
    const keys = opts.signals;
    if (!Array.isArray(keys) || !keys.length || keys.some((k) => typeof k !== 'string')) return refuse('motion.start({ signals }) needs a non-empty array of signal keys');
    const wanted = [...new Set(keys)];
    if (wanted.length > MOTION_LIMITS.signals) return refuse(`motion.start(): at most ${MOTION_LIMITS.signals} signals in one trace (asked for ${wanted.length})`, { code: 'cap' });
    const missing = wanted.filter((k) => !Object.hasOwn(this.motionSignals, k));
    if (missing.length) return refuse(`motion.start(): this game declares no motion signal ${missing.map((k) => `'${k}'`).join(', ')}. ${declaredList(Object.keys(this.motionSignals), 'motion signals')}`, { code: 'unknown-signal', signals: this.motionSignalList() });
    const events = opts.events ?? [];
    if (!Array.isArray(events) || events.some((e) => typeof e !== 'string' || !e || e.length > 100)) return refuse('motion.start({ events }) must be an array of event names');
    const maxFrames = opts.maxFrames ?? MOTION_LIMITS.frames;
    if (!Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > MOTION_LIMITS.frames) return refuse(`motion.start({ maxFrames }) must be an integer from 1 to ${MOTION_LIMITS.frames} (got ${JSON.stringify(maxFrames)})`, { code: 'cap' });
    this.traceDone = null;
    this.trace = new MotionTrace(this, wanted.map((key) => ({ key, ...this.motionSignals[key] })), events, maxFrames);
    return { ok: true, version: MOTION_VERSION, signals: this.trace.descriptors(), frame: this.clock.frame, clock: this.clockState() };
  }

  /** Stop the running motion trace (it stays readable until the next start). */
  motionStop() {
    const t = this.trace;
    if (!t) return refuse('no motion trace is running');
    t.stop();
    this.trace = null;
    this.traceDone = t;
    return { ok: true, samples: t.samples.length, events: t.log.length, truncated: t.truncated, dropped: t.dropped, clock: this.clockState() };
  }

  /** The running (or last stopped) trace from the cursors `{ samples, events }` on: plain JSON. */
  motionRead(opts) {
    const t = this.trace ?? this.traceDone;
    if (!t) return refuse('no motion trace: motion.start() first');
    return t.read(opts);
  }

  /** A setup the kit cannot see (an editor operation) begins: the events the running trace records are the setup's. */
  motionSetup(kind) {
    const t = this.trace;
    if (!t) return { ok: true, active: false };
    t.setup = typeof kind === 'string' && kind ? kind.slice(0, 40) : 'setup';
    return { ok: true, active: true };
  }

  /** That setup is done (or one ran that the kit cannot see): the running trace starts a new segment. */
  motionBoundary(reason) {
    const t = this.trace;
    if (!t) return { ok: true, active: false };
    t.endSetup(typeof reason === 'string' && reason ? reason.slice(0, 40) : 'boundary');
    return { ok: true, active: true, segment: t.seg };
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
      // input recording and replay (Recorder, below): an optional capability, listed by discover().capabilities
      recording: {
        status: timed(() => this.recorder.info()),
        start: timed((opts) => this.recorder.start(opts ?? {})),
        freeze: timed(() => this.recorder.freeze()),
        discard: timed(() => this.recorder.discard()),
        replay: changes((trace, opts) => this.recorder.replay(trace, opts ?? {})),
        observed: timed((since) => this.recorder.observed(since)),
        finish: changes(() => this.recorder.finish()),
        stop: changes(() => this.recorder.stop()),
      },
      motion: {
        start: timed((opts) => this.motionStart(opts ?? {})),
        stop: timed(() => this.motionStop()),
        read: timed((opts) => this.motionRead(opts ?? {})),
        setup: timed((kind) => this.motionSetup(kind)),
        boundary: timed((reason) => this.motionBoundary(reason)),
      },
    };
  }
}

/** Window property that remembers the error listeners (registered once per window; HMR-safe). */
const LISTENING = '__playtestErrors';

/**
 * Create the core and publish it as window.__playtest. `record`: record the game's input from the fresh run's boundary
 * (Recorder; the game's input adapter starts it).
 * @param {{ seed?: number, fixedDtMs?: number, startPaused?: boolean, record?: boolean, target?: any }} [opts]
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

// --- input recording and replay: the optional capability `inputRecording` (version 1) -------------------------------
//
// A game opts in by giving definePlaytest({ input }) an input adapter (InputAdapter in playtest-core.d.ts): the one
// place where its keyboard, pointer, touch, pad and menu input changes game state. A page opened with
// ?playtest-record=1 records from the fresh run's boundary (frame 0; the RNG is reseeded when the game is ready) every
// input the adapter reports, immediately before it changes anything, stamped with the frame it lands on and its phase:
//   0, between-steps: after frame F completed and before frame F+1 begins (also while the clock is paused);
//   1, before-step: read by the game's own step F+1 before its update (the pad sampled at the top of update), kept as F.
// Every checkpointEvery frames (after the step) and at freeze() it reads the adapter's fingerprint: a small projection
// of stable observations (screen, positions, counters) with per-field numeric tolerances. Whatever a replay could not
// reproduce ends the recording with a reason (a reset, an injected setup, an action or bot, a live edit, a resize, a
// limit); a game without an adapter, or an older kit, records nothing and says so.
// replay(trace), on a page opened paused at frame 0, ignores live input and hands each recorded input to the same
// handler at the same boundary, so tick(n) of any size injects at every step; observed() and finish() return the
// fingerprints at the same checkpoints for the caller to compare.

export const RECORDING_VERSION = 1;

/** Hard limits of a recording (the same numbers on the CLI side, which checks a trace again before it keeps it). */
export const RECORDING_LIMITS = {
  /** Simulation frames from the boundary (10 minutes at 60 steps per second). */
  maxFrames: 36000,
  maxEvents: 50000,
  /** Serialized bytes of the whole trace (events, checkpoints, manifest). */
  maxBytes: 2 * 1024 * 1024,
  /** Wall time from the boundary: a paused game never records forever. */
  maxWallMs: 30 * 60 * 1000,
  /** A fingerprint is read after every step whose frame is a multiple of this. */
  checkpointEvery: 60,
  fingerprintFields: 64,
  stringLength: 200,
  payloadKeys: 16,
  listLength: 32,
  kinds: 32,
  settings: 32,
};

const BETWEEN = 0;
const BEFORE = 1;
const KIND_RE = /^[a-z][a-z0-9-]{0,15}$/;
const KEY_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** A value the trace may hold: a finite number, a short string, a boolean or null; undefined for anything else. */
function cleanValue(v) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') return v.length <= RECORDING_LIMITS.stringLength ? v : undefined;
  return undefined;
}

/**
 * An input's payload as the trace keeps it: at most payloadKeys keys, each value a primitive or a short list of them;
 * null when it is not one (the recording then ends: the adapter sent something it cannot replay).
 */
export function cleanPayload(p) {
  if (!isPlainObject(p)) return null;
  const keys = Object.keys(p);
  if (keys.length > RECORDING_LIMITS.payloadKeys) return null;
  const out = {};
  for (const k of keys) {
    if (!KEY_RE.test(k)) return null;
    const v = p[k];
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      if (v.length > RECORDING_LIMITS.listLength) return null;
      const list = v.map(cleanValue);
      if (list.some((x) => x === undefined)) return null;
      out[k] = list;
    } else {
      const c = cleanValue(v);
      if (c === undefined) return null;
      out[k] = c;
    }
  }
  return out;
}

/**
 * A fingerprint as the trace keeps it: nested plain objects flattened to dotted keys (four levels), primitives only
 * (a non-finite number is refused, never rounded), at most fingerprintFields fields.
 * @returns {{ ok: true, fp: Record<string, unknown> } | { ok: false, error: string }}
 */
export function flattenFingerprint(v) {
  if (!isPlainObject(v)) return { ok: false, error: 'the fingerprint is not an object' };
  const fp = {};
  let n = 0;
  const walk = (obj, prefix, depth) => {
    for (const [k, val] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (!KEY_RE.test(key)) return `the fingerprint field "${String(key).slice(0, 40)}" is not a plain name`;
      if (isPlainObject(val)) {
        if (depth >= 4) return `the fingerprint nests deeper than four levels at "${key}"`;
        const bad = walk(val, key, depth + 1);
        if (bad) return bad;
        continue;
      }
      if (val === undefined) continue;
      const c = cleanValue(val);
      if (c === undefined) return `the fingerprint field "${key}" is not a finite number, a short string, a boolean or null`;
      n += 1;
      if (n > RECORDING_LIMITS.fingerprintFields) return `the fingerprint has more than ${RECORDING_LIMITS.fingerprintFields} fields`;
      fp[key] = c;
    }
    return null;
  };
  const bad = walk(v, '', 1);
  return bad ? { ok: false, error: bad } : { ok: true, fp };
}

/** JSON with sorted keys: the same value always gives the same text. */
function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (isPlainObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** A short hash of a value (two FNV-1a 32-bit passes): what the trace keeps of the adapter's control mapping. */
export function mapHash(v) {
  const text = stableJson(v);
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ ((c * 31) & 0xffff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** What is wrong with an input adapter, or null (definePlaytest({ input }) throws it). */
export function adapterProblem(a) {
  if (!isPlainObject(a)) return 'definePlaytest({ input }) needs an input adapter object';
  if (a.version !== RECORDING_VERSION) return `the input adapter's version must be ${RECORDING_VERSION}`;
  if (typeof a.name !== 'string' || !/^[\w.-]{1,40}$/.test(a.name)) return 'the input adapter needs a name (letters, digits, . _ -, up to 40)';
  if (!Array.isArray(a.kinds) || !a.kinds.length || a.kinds.length > RECORDING_LIMITS.kinds || a.kinds.some((k) => typeof k !== 'string' || !KIND_RE.test(k))) return `the input adapter's kinds must be 1-${RECORDING_LIMITS.kinds} short lowercase names`;
  if (a.sampled !== undefined && (!Array.isArray(a.sampled) || a.sampled.some((k) => !a.kinds.includes(k)))) return 'the input adapter\'s sampled kinds must be among its kinds';
  for (const fn of ['subscribe', 'seen', 'dispatch', 'replaying', 'reset']) if (typeof a[fn] !== 'function') return `the input adapter needs ${fn}()`;
  if (a.coalesce !== undefined && typeof a.coalesce !== 'function') return 'the input adapter\'s coalesce must be a function';
  if (!isPlainObject(a.fingerprint) || typeof a.fingerprint.read !== 'function') return 'the input adapter needs fingerprint: { read() } (the stable observations a replay compares)';
  const tol = a.fingerprint.tolerance;
  if (tol !== undefined && (!isPlainObject(tol) || Object.entries(tol).some(([k, v]) => !KEY_RE.test(k) || typeof v !== 'number' || !Number.isFinite(v) || v < 0))) return 'the input adapter\'s fingerprint.tolerance must map field names to numbers >= 0';
  if (a.settings !== undefined) {
    const s = a.settings;
    if (!isPlainObject(s) || !isPlainObject(s.schema) || typeof s.read !== 'function' || typeof s.apply !== 'function') return 'the input adapter\'s settings must be { schema, read(), apply(values) }';
    const keys = Object.keys(s.schema);
    if (keys.length > RECORDING_LIMITS.settings) return `the input adapter declares more than ${RECORDING_LIMITS.settings} settings`;
    for (const k of keys) if (!KEY_RE.test(k) || settingProblem(s.schema[k], undefined, k, true)) return `the input adapter's setting "${k}" needs { type: 'boolean' | 'number' (min, max) | 'enum' (values) }`;
  }
  return null;
}

/** What is wrong with a setting's value (or, `specOnly`, with its spec), or null. */
function settingProblem(spec, value, key, specOnly = false) {
  if (!isPlainObject(spec)) return `setting "${key}" has no spec`;
  if (spec.type === 'boolean') return specOnly || typeof value === 'boolean' ? null : `setting "${key}" must be true or false`;
  if (spec.type === 'number') {
    if (typeof spec.min !== 'number' || typeof spec.max !== 'number' || !(spec.min <= spec.max)) return `setting "${key}" needs min <= max`;
    return specOnly || (typeof value === 'number' && Number.isFinite(value) && value >= spec.min && value <= spec.max) ? null : `setting "${key}" must be a number from ${spec.min} to ${spec.max}`;
  }
  if (spec.type === 'enum') {
    if (!Array.isArray(spec.values) || !spec.values.length || spec.values.some((x) => typeof x !== 'string')) return `setting "${key}" needs values`;
    return specOnly || spec.values.includes(value) ? null : `setting "${key}" must be one of ${spec.values.join(', ')}`;
  }
  return `setting "${key}" has an unknown type`;
}

/** The boundaries that end a recording: what the kit did that a replay of the inputs alone cannot reproduce. */
const BOUNDARY_WORDS = {
  reset: 'the kit reset the game (reset(seed))',
  inject: 'a setup scenario was injected',
  act: 'a test action ran (act)',
  bot: 'a bot played',
  stage: 'a stage step placed things',
  restore: 'a snapshot was restored',
  edit: 'a live edit changed the game (a knob, an entity or an item)',
  viewport: 'the game view was resized',
};

export class Recorder {
  /**
   * @param {PlaytestCore} core the core it records for
   * @param {{ record?: boolean, now?: () => number, target?: { innerWidth?: number, innerHeight?: number, devicePixelRatio?: number, addEventListener?: Function, removeEventListener?: Function } }} [opts] record: the page asked for a recording
   */
  constructor(core, opts = {}) {
    this.core = core;
    this.wanted = Boolean(opts.record);
    this.now = typeof opts.now === 'function' ? opts.now : () => globalThis.performance?.now?.() ?? Date.now();
    this.target = opts.target ?? globalThis;
    this.adapter = null;
    /** off | recording | ended | replaying | replayed (the replay ran to its end: the game takes live input again) */
    this.state = 'off';
    this.inStep = false;
    this.clear();
  }

  clear() {
    this.status = null;
    this.reason = null;
    this.events = [];
    this.checkpoints = [];
    this.seq = 0;
    this.bytes = 0;
    this.manifest = null;
    this.startWall = 0;
    this.limits = { ...RECORDING_LIMITS };
    this.mathRandom = 0;
    this.unsub = null;
    this.onResize = null;
    this.restoreRandom = null;
    this.editRev = 0;
    this.queue = [];
    this.pos = 0;
    this.endMark = null;
    this.observedList = [];
    this.fault = null;
    this.lastSeq = 0;
  }

  /**
   * Frame `frame` counted from the fresh run's boundary: the frame the game became ready on (a game that boots over a
   * few frames steps through them on wall time, a different number each load). 0 before the game is ready.
   */
  rel(frame) {
    const b = this.core.readyFrame;
    return b === null || b === undefined ? 0 : frame - b;
  }

  /** The run has gone past its fresh boundary: the game is ready and has stepped since. */
  pastBoundary() {
    const b = this.core.readyFrame;
    return b !== null && b !== undefined && this.core.clock.frame !== b;
  }

  /** The game's adapter, from definePlaytest({ input }) (checked there). A page asked to record starts now. */
  attach(adapter) {
    this.adapter = adapter;
    if (this.wanted && this.state === 'off') this.begin();
  }

  /** Where the recording stands (what the window shows and the CLI reads). */
  info() {
    const a = this.adapter;
    return {
      version: RECORDING_VERSION,
      adapter: a ? a.name : null,
      state: this.state,
      ...(this.status ? { status: this.status, reason: this.reason } : {}),
      frame: this.rel(this.core.clock.frame),
      seq: this.seq,
      events: this.events.length,
      bytes: this.bytes,
      ...(this.state === 'off' && !a ? { reason: 'This game defines no input adapter (definePlaytest({ input })), so its input is not recorded.' } : {}),
    };
  }

  /** Start recording now: only at a fresh run's boundary (before the ready game stepped, before any input reached it). */
  start(opts = {}) {
    if (!this.adapter) return refuse('This game defines no input adapter (definePlaytest({ input })), so nothing can be recorded.');
    if (this.state !== 'off') return refuse(`The recorder is ${this.state}: a recording starts once per page load.`);
    if (this.pastBoundary()) return refuse(`A recording starts at a fresh run; this run is ${this.rel(this.core.clock.frame)} frames past it. Reload the page with the record flag instead.`);
    const o = isPlainObject(opts) ? opts : {};
    for (const k of ['maxFrames', 'maxEvents', 'maxBytes', 'maxWallMs']) {
      if (o[k] === undefined) continue;
      if (!Number.isInteger(o[k]) || o[k] < 1 || o[k] > RECORDING_LIMITS[k]) return refuse(`start({ ${k} }) must be a whole number from 1 to ${RECORDING_LIMITS[k]}`);
    }
    this.begin(o);
    return this.state === 'recording' ? { ok: true, ...this.info() } : refuse(this.reason ?? 'the recording could not start', this.info());
  }

  /** The fresh boundary: the manifest, the adapter's subscription, and what ends a recording on its own. */
  begin(limits = {}) {
    this.clear();
    this.limits = { ...RECORDING_LIMITS, ...limits };
    const a = this.adapter;
    const core = this.core;
    if (this.pastBoundary()) return this.end('incomplete', `the recording would start ${this.rel(core.clock.frame)} frames after the game had become ready: its beginning is missing`);
    let seen = 0;
    try {
      seen = Number(a.seen()) || 0;
    } catch {
      seen = 0;
    }
    if (seen > 0) return this.end('incomplete', 'input reached the game before the recording started: its beginning is missing');
    let settings = null;
    if (a.settings) {
      try {
        settings = this.checkedSettings(a.settings.read());
      } catch (err) {
        settings = { error: `settings.read() threw: ${errorMessage(err)}` };
      }
      if (settings.error) return this.end('unsupported', settings.error);
    }
    const t = this.target;
    this.manifest = {
      version: RECORDING_VERSION,
      adapter: { name: a.name, version: a.version, kinds: [...a.kinds], sampled: [...(a.sampled ?? [])], map: mapHash(a.map ?? null) },
      seed: core.clock.seed,
      fixedDtMs: core.clock.fixedDtMs,
      viewport: { w: Math.round(Number(t.innerWidth) || 0), h: Math.round(Number(t.innerHeight) || 0), dpr: Number(t.devicePixelRatio) || 1 },
      settings: settings ? settings.values : {},
      tolerance: { ...(a.fingerprint.tolerance ?? {}) },
      limits: { maxFrames: this.limits.maxFrames, maxEvents: this.limits.maxEvents, maxBytes: this.limits.maxBytes, maxWallMs: this.limits.maxWallMs, checkpointEvery: RECORDING_LIMITS.checkpointEvery },
    };
    this.bytes = JSON.stringify(this.manifest).length;
    this.startWall = this.now();
    this.editRev = this.editorRev();
    this.state = 'recording';
    try {
      this.unsub = a.subscribe((kind, payload) => this.onInput(kind, payload), (reason) => this.onFault(reason));
    } catch (err) {
      return this.end('unsupported', `the input adapter's subscribe() threw: ${errorMessage(err)}`);
    }
    if (typeof t.addEventListener === 'function') {
      this.onResize = () => {
        const w = Math.round(Number(t.innerWidth) || 0);
        const h = Math.round(Number(t.innerHeight) || 0);
        if (this.state === 'recording' && (w !== this.manifest.viewport.w || h !== this.manifest.viewport.h)) this.end('unsupported', `${BOUNDARY_WORDS.viewport} (${this.manifest.viewport.w}x${this.manifest.viewport.h} to ${w}x${h})`);
      };
      t.addEventListener('resize', this.onResize);
    }
    this.countMathRandom();
  }

  /** Math.random is not the kit's seeded RNG: calls of it during steps are counted and reported, never changed. */
  countMathRandom() {
    const M = globalThis.Math;
    const orig = M.random;
    const self = this;
    const counted = function random() {
      if (self.inStep) self.mathRandom += 1;
      return orig.call(M);
    };
    try {
      M.random = counted;
      this.restoreRandom = () => {
        if (M.random === counted) M.random = orig;
      };
    } catch {
      this.restoreRandom = null;
    }
  }

  editorRev() {
    const e = this.core.editor;
    return e && typeof e.valueRev === 'number' ? e.valueRev : 0;
  }

  /** The adapter's settings, checked against its schema: `{ values }` or `{ error }`. */
  checkedSettings(raw) {
    const schema = this.adapter.settings.schema;
    if (!isPlainObject(raw)) return { error: 'settings.read() gave no object' };
    const values = {};
    for (const [k, spec] of Object.entries(schema)) {
      const bad = settingProblem(spec, raw[k], k);
      if (bad) return { error: `the game's ${bad} (settings.read() gave ${JSON.stringify(raw[k]) ?? 'nothing'})` };
      values[k] = raw[k];
    }
    return { values };
  }

  /** The recording ends here: what it kept stays for freeze() to say why. */
  end(status, reason) {
    if (this.state === 'recording' || this.state === 'off') {
      this.state = 'ended';
      this.status = status;
      this.reason = String(reason).slice(0, 300);
    }
    this.detach();
    // nothing of an ended recording is replayable: drop its inputs
    this.events = [];
    this.checkpoints = [];
    return null;
  }

  detach() {
    if (this.unsub) {
      try {
        this.unsub();
      } catch {
        // the adapter's own problem
      }
      this.unsub = null;
    }
    if (this.onResize && typeof this.target.removeEventListener === 'function') this.target.removeEventListener('resize', this.onResize);
    this.onResize = null;
    if (this.restoreRandom) this.restoreRandom();
    this.restoreRandom = null;
  }

  /** What the kit did that ends a recording (reset, inject, act, bot, stage, restore). */
  boundary(what) {
    if (this.state === 'recording') this.end('unsupported', BOUNDARY_WORDS[what] ?? what);
  }

  onFault(reason) {
    if (this.state === 'recording') this.end('unsupported', typeof reason === 'string' && reason ? reason : 'the input adapter met an input it cannot record');
  }

  /** One live input from the adapter, before it changes the game. */
  onInput(kind, payload) {
    if (this.state !== 'recording') return;
    const a = this.adapter;
    // before the game is ready every input lands at the boundary (between steps, frame 0): the boot's own steps run on
    // wall time and are not part of the run
    const ready = this.core.readyFrame !== null && this.core.readyFrame !== undefined;
    const phase = this.inStep && ready ? BEFORE : BETWEEN;
    if (!a.kinds.includes(kind)) return this.end('unsupported', `the input adapter sent an undeclared input kind "${String(kind).slice(0, 20)}"`);
    if (phase === BEFORE && !(a.sampled ?? []).includes(kind)) return this.end('unsupported', `a ${kind} input arrived during the game's update, so its timing cannot be replayed`);
    const clean = cleanPayload(payload);
    if (!clean) return this.end('unsupported', `the input adapter sent a ${kind} input the trace cannot hold`);
    if (this.now() - this.startWall > this.limits.maxWallMs) return this.end('incomplete', `the recording reached its ${Math.round(this.limits.maxWallMs / 60000)}-minute limit`);
    const frame = ready ? this.rel(this.core.clock.frame) - (phase === BEFORE ? 1 : 0) : 0;
    const last = this.events[this.events.length - 1];
    if (last && last[1] === frame && last[2] === phase && last[3] === kind && a.coalesce) {
      let same = false;
      try {
        same = Boolean(a.coalesce(last[4], clean, kind));
      } catch {
        same = false;
      }
      if (same) {
        this.bytes += JSON.stringify(clean).length - JSON.stringify(last[4]).length;
        last[4] = clean;
        return;
      }
    }
    this.seq += 1;
    const rec = [this.seq, frame, phase, kind, clean];
    this.events.push(rec);
    this.bytes += JSON.stringify(rec).length + 1;
    if (this.events.length > this.limits.maxEvents) return this.end('incomplete', `the recording reached its limit of ${this.limits.maxEvents} inputs`);
    if (this.bytes > this.limits.maxBytes) return this.end('incomplete', `the recording reached its ${Math.round(this.limits.maxBytes / 1024)} KB limit`);
  }

  /** The fingerprint now: `{ fp }` or `{ error }`. */
  readFingerprint() {
    let raw;
    try {
      raw = this.adapter.fingerprint.read();
    } catch (err) {
      return { error: `fingerprint.read() threw: ${errorMessage(err)}` };
    }
    const r = flattenFingerprint(raw);
    return r.ok ? { fp: r.fp } : { error: r.error };
  }

  /** Called by the core before every step (frame F completed, F+1 about to begin). */
  beforeStep() {
    if (this.state === 'recording') {
      if (this.editorRev() !== this.editRev) return this.end('unsupported', BOUNDARY_WORDS.edit);
      // a loading step (the game not ready yet) after an input: what the input did during it ran on wall time
      if ((this.core.readyFrame === null || this.core.readyFrame === undefined) && this.events.length) return this.end('incomplete', 'input reached the game while it was still loading, and the loading went on after it: its beginning cannot be replayed');
      if (this.now() - this.startWall > this.limits.maxWallMs) return this.end('incomplete', `the recording reached its ${Math.round(this.limits.maxWallMs / 60000)}-minute limit`);
      return;
    }
    if (this.state === 'replaying') this.deliver(this.rel(this.core.clock.frame), true);
  }

  /** Called by the core after every step (frame F completed). */
  afterStep() {
    // the boot's steps before the game is ready are no part of the run
    if (this.core.readyFrame === null || this.core.readyFrame === undefined) return;
    const frame = this.rel(this.core.clock.frame);
    if (this.state === 'recording') {
      if (frame > this.limits.maxFrames) return this.end('incomplete', `the recording reached its limit of ${this.limits.maxFrames} frames`);
      if (frame % RECORDING_LIMITS.checkpointEvery !== 0) return;
      const r = this.readFingerprint();
      if (r.error) return this.end('unsupported', r.error);
      const cp = { f: frame, s: this.seq, fp: r.fp };
      this.checkpoints.push(cp);
      this.bytes += JSON.stringify(cp).length + 1;
      if (this.bytes > this.limits.maxBytes) return this.end('incomplete', `the recording reached its ${Math.round(this.limits.maxBytes / 1024)} KB limit`);
      return;
    }
    if (this.state === 'replaying' && frame % RECORDING_LIMITS.checkpointEvery === 0) {
      const r = this.readFingerprint();
      this.observedList.push({ f: frame, s: this.lastSeq, ...(r.error ? { error: r.error } : { fp: r.fp }) });
    }
  }

  /**
   * The trace so far, frozen: a copy that later input never changes. `status` is available (a complete run from the
   * boundary to now, with a final fingerprint), incomplete or unsupported (with the reason); only an available trace
   * carries its inputs and checkpoints.
   */
  freeze() {
    const core = this.core;
    const base = { ok: true, version: RECORDING_VERSION, frame: this.rel(core.clock.frame), seq: this.seq };
    if (this.state === 'off') return { ...base, status: 'unsupported', reason: this.adapter ? 'Input recording was not started for this run (the page was not opened with the record flag).' : 'This game defines no input adapter (definePlaytest({ input })), so its input is not recorded.' };
    if (this.state === 'replaying') return { ...base, status: 'unsupported', reason: 'This page is replaying a recording.' };
    if (this.state === 'replayed') return { ...base, status: 'unsupported', reason: 'This page replayed a recording.' };
    if (this.state === 'ended') return { ...base, status: this.status, reason: this.reason };
    if (this.editorRev() !== this.editRev) {
      this.end('unsupported', BOUNDARY_WORDS.edit);
      return { ...base, status: this.status, reason: this.reason };
    }
    const r = this.readFingerprint();
    if (r.error) return { ...base, status: 'unsupported', reason: r.error };
    if (!Object.keys(r.fp).length) return { ...base, status: 'unsupported', reason: 'the game\'s fingerprint is empty: a replay would have nothing to compare' };
    const trace = {
      ...base,
      status: 'available',
      reason: null,
      // start: the page's own frame of the boundary (the frame the game became ready on)
      manifest: { ...JSON.parse(JSON.stringify(this.manifest)), start: core.readyFrame ?? core.clock.frame },
      events: this.events.map((e) => [e[0], e[1], e[2], e[3], JSON.parse(JSON.stringify(e[4]))]),
      checkpoints: this.checkpoints.map((c) => ({ f: c.f, s: c.s, fp: { ...c.fp } })),
      final: { f: this.rel(core.clock.frame), s: this.seq, fp: r.fp },
      ...(this.mathRandom ? { limitations: [`the game called Math.random ${this.mathRandom} times during its steps (not the kit's seeded random)`] } : {}),
    };
    const bytes = JSON.stringify(trace).length;
    if (bytes > this.limits.maxBytes) return { ...base, status: 'incomplete', reason: `the recording is ${Math.round(bytes / 1024)} KB, over its ${Math.round(this.limits.maxBytes / 1024)} KB limit` };
    return trace;
  }

  /** Stop recording and drop what was kept (the window's own choice, never the game's). */
  discard() {
    if (this.state === 'recording') this.end('incomplete', 'the recording was discarded');
    return { ok: true, ...this.info() };
  }

  // --- replay ----------------------------------------------------------------------------------

  /**
   * Replay `trace` (a frozen trace, checked by the caller) on this page, opened paused (so it stops the moment the game is
   * ready, at the fresh run's boundary) and not stepped since: the adapter goes into
   * replay mode (live input and hardware ignored), the declared settings are applied, and each input is dispatched at
   * its frame boundary from the next step on. `allowControls`: a different control mapping is reported, not refused
   * (a change investigation on a newer build).
   */
  replay(trace, opts = {}) {
    const a = this.adapter;
    if (!a) return refuse('This game defines no input adapter (definePlaytest({ input })), so it cannot replay a recording.', { status: 'unsupported' });
    if (this.state === 'recording' || this.state === 'replaying') return refuse(`The recorder is ${this.state}: open a fresh page (paused, without the record flag) to replay.`, { status: 'incomplete' });
    const core = this.core;
    if (core.readyFrame === null || core.readyFrame === undefined) return refuse('A replay starts once the game is ready: this page\'s game is not ready yet.', { status: 'incomplete' });
    if (this.pastBoundary()) return refuse(`A replay starts at the fresh run's boundary (the frame the game became ready on); this page has stepped ${this.rel(core.clock.frame)} frames past it.`, { status: 'incomplete' });
    if (!isPlainObject(trace) || !isPlainObject(trace.manifest) || !Array.isArray(trace.events) || !isPlainObject(trace.final)) return refuse('replay(trace) needs a frozen trace (manifest, events, final).', { status: 'incomplete' });
    const m = trace.manifest;
    const ma = isPlainObject(m.adapter) ? m.adapter : {};
    if (ma.name !== a.name || ma.version !== a.version) return refuse(`The recording was made with the input adapter "${ma.name}" v${ma.version}; this build has "${a.name}" v${a.version}.`, { status: 'unsupported' });
    const notes = [];
    if (ma.map !== mapHash(a.map ?? null)) {
      if (!opts.allowControls) return refuse('This build maps its controls differently from the recorded one (its keys, buttons or touch controls changed).', { status: 'unsupported' });
      notes.push('the controls are mapped differently from the recorded build');
    }
    const kinds = new Set(trace.events.map((e) => e[3]));
    const unknown = [...kinds].filter((k) => !a.kinds.includes(k));
    if (unknown.length) return refuse(`The recording holds input kinds this build's adapter does not take: ${unknown.join(', ')}.`, { status: 'unsupported' });
    if (m.seed !== core.clock.seed) return refuse(`The recording ran with seed ${m.seed}; this page runs seed ${core.clock.seed}.`, { status: 'unsupported' });
    if (m.fixedDtMs !== core.clock.fixedDtMs) return refuse(`The recording stepped ${m.fixedDtMs} ms; this page steps ${core.clock.fixedDtMs} ms.`, { status: 'unsupported' });
    const t = this.target;
    const vp = isPlainObject(m.viewport) ? m.viewport : {};
    const w = Math.round(Number(t.innerWidth) || 0);
    const h = Math.round(Number(t.innerHeight) || 0);
    if (vp.w !== w || vp.h !== h) return refuse(`The recording's game view was ${vp.w}x${vp.h}; this page is ${w}x${h}.`, { status: 'unsupported' });
    const want = isPlainObject(m.settings) ? m.settings : {};
    const keys = Object.keys(want);
    if (keys.length) {
      const schema = a.settings?.schema ?? {};
      const missing = keys.filter((k) => !Object.hasOwn(schema, k));
      if (missing.length) return refuse(`The recording needs settings this build does not declare: ${missing.join(', ')}.`, { status: 'unsupported' });
      for (const k of keys) {
        const bad = settingProblem(schema[k], want[k], k);
        if (bad) return refuse(`The recording's ${bad}.`, { status: 'unsupported' });
      }
      try {
        a.settings.apply({ ...want });
      } catch (err) {
        return refuse(`The game's settings.apply() threw: ${errorMessage(err)}`, { status: 'unsupported' });
      }
    }
    try {
      a.reset();
      a.replaying(true);
    } catch (err) {
      return refuse(`The input adapter could not enter replay mode: ${errorMessage(err)}`, { status: 'unsupported' });
    }
    this.clear();
    this.queue = trace.events;
    this.endMark = { f: trace.final.f, s: trace.final.s };
    this.state = 'replaying';
    this.countMathRandom();
    return { ok: true, events: this.queue.length, end: { ...this.endMark }, ...(notes.length ? { notes } : {}) };
  }

  /**
   * Hand the recorded inputs of frame `frame` to the game: the between-steps ones now, in order; with `step` (a step is
   * about to begin) the before-step ones are staged for the step's own sampling.
   */
  deliver(frame, step) {
    const a = this.adapter;
    while (this.pos < this.queue.length && !this.fault) {
      const e = this.queue[this.pos];
      if (e[1] > frame || (e[1] === frame && e[2] === BEFORE && !step)) break;
      if (e[1] < frame) {
        this.fault = `input ${e[0]} of frame ${e[1]} was never delivered (the replay skipped its boundary)`;
        break;
      }
      this.pos += 1;
      try {
        a.dispatch(e[3], e[4], e[2] === BEFORE ? 'before-step' : 'between-steps');
      } catch (err) {
        this.fault = `the game threw while replaying input ${e[0]} (${e[3]}) at frame ${e[1]}: ${errorMessage(err)}`;
      }
      this.lastSeq = e[0];
    }
  }

  /** The checkpoints the replay has read since index `since`, and what stopped it, if anything. */
  observed(since = 0) {
    const from = Number.isInteger(since) && since >= 0 ? since : 0;
    return { ok: true, list: this.observedList.slice(from), next: this.observedList.length, frame: this.rel(this.core.clock.frame), seq: this.lastSeq, fault: this.fault };
  }

  /**
   * At the recorded end frame: the last between-steps inputs, then the final fingerprint. The replay is over: what it
   * still held is let go, the game takes live input again (a script's later key, pad, click or visibility step acts on
   * it), and the page records nothing.
   */
  finish() {
    if (this.state !== 'replaying') return refuse('Nothing is replaying: call replay(trace) first.');
    const frame = this.rel(this.core.clock.frame);
    if (frame !== this.endMark.f) return refuse(`The replay is at frame ${frame}; its recording ends at frame ${this.endMark.f}.`, { frame });
    this.deliver(frame, false);
    const left = this.queue.length - this.pos;
    const r = this.readFingerprint();
    const stuck = this.leaveReplay();
    if (stuck) this.fault ??= stuck;
    return { ok: true, frame, seq: this.lastSeq, left, fault: this.fault, ...(r.error ? { error: r.error } : { fp: r.fp }), ...(this.mathRandom ? { mathRandom: this.mathRandom } : {}) };
  }

  /**
   * End a replay before its recorded end (its driver stopped: a fault, a refused step, the time out): the inputs left
   * are never delivered, what it held is let go, and the game takes live input again.
   */
  stop() {
    if (this.state !== 'replaying') return refuse('Nothing is replaying.');
    const stuck = this.leaveReplay();
    if (stuck) return refuse(stuck);
    return { ok: true, frame: this.rel(this.core.clock.frame), seq: this.lastSeq, left: this.queue.length - this.pos };
  }

  /**
   * The replay is over: Math.random is the game's again, the adapter lets go of everything held (a direction held at the
   * recording's end steers no further) and leaves replay mode. Returns why it could not, or null.
   */
  leaveReplay() {
    if (this.restoreRandom) this.restoreRandom();
    this.restoreRandom = null;
    this.state = 'replayed';
    const a = this.adapter;
    let stuck = null;
    try {
      a.reset();
    } catch (err) {
      stuck = `the input adapter could not let go of the replay's input: ${errorMessage(err)}`;
    }
    try {
      a.replaying(false);
    } catch (err) {
      stuck ??= `the input adapter could not leave replay mode: ${errorMessage(err)}`;
    }
    return stuck;
  }
}

// --- motion traces --------------------------------------------------------------------------------
// A game declares named numeric signals (definePlaytest({ motion: { signals } })); a scenario's {"motion": …} step
// starts one trace of some of them. Nothing runs and nothing is kept while no trace is running.

/** Motion trace limits, shared with the CLI: signals one trace samples, samples it keeps, its JSON size, events it keeps. */
export const MOTION_LIMITS = { signals: 8, frames: 36000, bytes: 8 * 1024 * 1024, events: 4096 };
/**
 * The units a motion signal may declare: world units, pixels, continuous (unwrapped) degrees, their speeds per second
 * of game time, and 1 for a plain scalar. A game converts its own per-frame velocities before exposing them.
 */
export const MOTION_UNITS = ['wu', 'px', 'deg', 'wu/s', 'px/s', 'deg/s', '1'];
/** The version of the motionSignals capability (discover().motionSignals, the motion.* calls). */
export const MOTION_VERSION = 1;
const MOTION_KEY = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const MOTION_IDENTITY_CHARS = 128;

/**
 * A definition's motion block checked: `{ signals: { "<key>": { unit, read(), identity?() } } }` as the signals to add.
 * @param {unknown} motion
 * @param {Record<string, unknown>} have the signals declared before
 */
function motionSignalsOf(motion, have) {
  const shape = 'definePlaytest({ motion }) must be { signals: { "<key>": { unit, read(), identity?() } } }';
  if (!isPlainObject(motion) || !isPlainObject(motion.signals)) throw new TypeError(shape);
  const extra = Object.keys(motion).filter((k) => k !== 'signals');
  if (extra.length) throw new TypeError(`definePlaytest({ motion }): unknown field(s) ${extra.join(', ')}; allowed: signals`);
  /** @type {Record<string, { unit: string, read: () => unknown, identity: (() => unknown) | null }>} */
  const out = {};
  for (const [key, s] of Object.entries(motion.signals)) {
    if (!MOTION_KEY.test(key)) throw new TypeError(`motion signal '${key}': a key is letters, digits, _ . and - (up to 64, not starting with a digit)`);
    if (!isPlainObject(s) || typeof s.read !== 'function') throw new TypeError(`motion signal '${key}' needs { unit, read() }`);
    const bad = Object.keys(s).filter((k) => !['unit', 'read', 'identity'].includes(k));
    if (bad.length) throw new TypeError(`motion signal '${key}': unknown field(s) ${bad.join(', ')}; allowed: unit, read, identity`);
    if (typeof s.unit !== 'string' || !MOTION_UNITS.includes(s.unit)) throw new TypeError(`motion signal '${key}': unit must be one of ${MOTION_UNITS.join(', ')} (got ${JSON.stringify(s.unit)}; wu/s is world units per second of game time, never per frame)`);
    if (s.identity !== undefined && typeof s.identity !== 'function') throw new TypeError(`motion signal '${key}': identity must be a function (the subject's id)`);
    if (Object.hasOwn(have, key) || Object.hasOwn(out, key)) throw new Error(`definePlaytest(): motion signal '${key}' is already declared; keys must be unique across the game`);
    out[key] = { unit: s.unit, read: /** @type {() => unknown} */ (s.read), identity: typeof s.identity === 'function' ? /** @type {() => unknown} */ (s.identity) : null };
  }
  return out;
}

/**
 * One motion trace: the selected signals sampled at the start (the baseline) and after every fixed step, after the
 * step's events; the events the trace was started for, each with the order it was emitted in (`n`), its frame and
 * whether it came during a step or between steps (a kit call, input on a paused clock); a new segment after every
 * setup (reset, restore, inject, stage, an editor operation). A read that throws or gives a value that is not a finite
 * number or null invalidates that signal in its segment. Past a cap the trace is truncated: it keeps what it had.
 */
class MotionTrace {
  /**
   * @param {PlaytestCore} core
   * @param {Array<{ key: string, unit: string, read: () => unknown, identity: (() => unknown) | null }>} signals
   * @param {string[]} events
   * @param {number} maxFrames
   */
  constructor(core, signals, events, maxFrames) {
    this.core = core;
    this.signals = signals;
    this.events = new Set(events);
    this.maxFrames = maxFrames;
    /** @type {Array<{ f: number, t: number, g: number, v: Array<number | null>, i?: Array<string | number | null> }>} */
    this.samples = [];
    /** @type {Array<{ n: number, name: string, frame: number, seq: number, seg: number, phase: 'step' | 'between', setup?: string }>} */
    this.log = [];
    this.seg = 0;
    /** @type {Array<{ id: number, frame: number, reason: string }>} */
    this.segments = [{ id: 0, frame: core.clock.frame, reason: 'start' }];
    /** @type {Array<{ signal: string, seg: number, frame: number, error: string }>} */
    this.invalid = [];
    this.bytes = 0;
    /** @type {null | 'frames' | 'bytes' | 'events'} */
    this.truncated = null;
    this.dropped = 0;
    this.active = true;
    this.inStep = false;
    /** @type {string | null} */
    this.setup = null;
    this.startFrame = core.clock.frame;
    this.endFrame = core.clock.frame;
    this.sample();
  }

  descriptors() {
    return this.signals.map((s) => ({ key: s.key, unit: s.unit, identity: Boolean(s.identity) }));
  }

  /** A step begins; a step before it that never finished (it threw) left no sample: what follows is a new segment. */
  beforeStep() {
    if (this.inStep) this.boundary('step threw');
    this.inStep = true;
  }

  afterStep() {
    this.inStep = false;
    this.sample();
  }

  /**
   * @param {string} name
   * @param {number} frame
   * @param {number} seq
   */
  event(name, frame, seq) {
    if (!this.active || !this.events.has(name)) return;
    if (this.truncated || this.log.length >= MOTION_LIMITS.events) {
      this.truncated ??= 'events';
      this.dropped += 1;
      return;
    }
    this.log.push({ n: this.log.length, name, frame, seq, seg: this.seg, phase: this.inStep ? 'step' : 'between', ...(this.setup ? { setup: this.setup } : {}) });
  }

  /** @param {string} kind */
  endSetup(kind) {
    this.setup = null;
    this.boundary(kind);
  }

  /** A new segment from here, with a sample of the state as it is now. @param {string} reason */
  boundary(reason) {
    if (!this.active) return;
    this.inStep = false;
    this.seg += 1;
    this.segments.push({ id: this.seg, frame: this.core.clock.frame, reason });
    this.sample();
  }

  /**
   * @param {{ key: string }} s
   * @param {string} error
   * @returns {null}
   */
  invalidate(s, error) {
    if (!this.invalid.some((x) => x.signal === s.key && x.seg === this.seg)) this.invalid.push({ signal: s.key, seg: this.seg, frame: this.core.clock.frame, error: error.slice(0, 300) });
    return null;
  }

  /**
   * @param {{ key: string, read: () => unknown }} s
   * @returns {number | null}
   */
  value(s) {
    let v;
    try {
      v = s.read();
    } catch (err) {
      return this.invalidate(s, `read() threw: ${errorMessage(err)}`);
    }
    if (v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) return this.invalidate(s, `read() gave ${typeof v === 'number' ? String(v) : v === undefined ? 'undefined' : typeof v}, not a finite number or null`);
    return v;
  }

  /**
   * @param {{ key: string, identity: (() => unknown) | null }} s
   * @returns {string | number | null}
   */
  identityOf(s) {
    if (!s.identity) return null;
    let id;
    try {
      id = s.identity();
    } catch (err) {
      return this.invalidate(s, `identity() threw: ${errorMessage(err)}`);
    }
    if (id === null) return null;
    if (typeof id === 'string' && id.length <= MOTION_IDENTITY_CHARS) return id;
    if (typeof id === 'number' && Number.isInteger(id)) return id;
    return this.invalidate(s, `identity() gave ${typeof id === 'string' ? `a string of ${id.length} characters` : typeof id}, not a string of up to ${MOTION_IDENTITY_CHARS} characters, an integer or null`);
  }

  /** One sample of every selected signal at the current completed frame. */
  sample() {
    if (!this.active) return;
    if (this.truncated || this.samples.length >= this.maxFrames) {
      this.truncated ??= 'frames';
      this.dropped += 1;
      return;
    }
    const c = this.core.clock;
    const v = this.signals.map((s) => this.value(s));
    const ids = this.signals.some((s) => s.identity) ? this.signals.map((s) => this.identityOf(s)) : null;
    const row = { f: c.frame, t: c.simTimeMs, g: this.seg, v, ...(ids ? { i: ids } : {}) };
    const size = JSON.stringify(row).length + 1;
    if (this.bytes + size > MOTION_LIMITS.bytes) {
      this.truncated = 'bytes';
      this.dropped += 1;
      return;
    }
    this.bytes += size;
    this.samples.push(row);
    this.endFrame = c.frame;
  }

  stop() {
    this.active = false;
    this.inStep = false;
  }

  /** The trace as plain JSON from the cursors `{ samples, events }` on (what a reader has not taken yet). @param {unknown} opts */
  read(opts) {
    const o = isPlainObject(opts) ? opts : {};
    const from = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
    return {
      ok: /** @type {true} */ (true),
      version: /** @type {1} */ (MOTION_VERSION),
      active: this.active,
      signals: this.descriptors(),
      fixedDtMs: this.core.clock.fixedDtMs,
      maxFrames: this.maxFrames,
      startFrame: this.startFrame,
      endFrame: this.endFrame,
      samples: this.samples.slice(from(o.samples)).map((r) => ({ ...r, v: r.v.slice(), ...(r.i ? { i: r.i.slice() } : {}) })),
      events: this.log.slice(from(o.events)).map((e) => ({ ...e })),
      nextSamples: this.samples.length,
      nextEvents: this.log.length,
      segments: this.segments.map((s) => ({ ...s })),
      invalid: this.invalid.map((x) => ({ ...x })),
      truncated: this.truncated,
      dropped: this.dropped,
      bytes: this.bytes,
    };
  }
}
