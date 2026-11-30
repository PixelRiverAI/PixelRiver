// Playtest kit binding for Phaser 4 (verified against Phaser 4.2.1).
//
//   const game = new Phaser.Game(config);
//   startPhaser(game);            // right after constructing the game
//
// Under the kit, Phaser's own TimeStep never schedules a frame: the kit's loop calls
// game.headlessStep(time, dt) once per fixed step (Phaser's public update-only step: scenes,
// physics, timers) with the kit's game time, and paints with the render half of Game.step
// (renderer.preRender, game.scene.render, renderer.postRender) once per animation frame, also
// while paused. So tick(n) advances exactly n steps, a long tick or watch costs one paint, and
// restore/reset rewind scene time with the kit clock.
// - game.loop mirrors the kit clock each step (time, now, delta, rawDelta, lastTime, frame), so
//   InputManager.time, keyboard.checkDown(key, ms) and Key.getDuration() count game time.
// - Keyboard, mouse, touch and pointer events are stamped with game time (event.timeStamp) before
//   Phaser sees them, so a key or pointer held for n ticks lasts n steps; while paused,
//   already-processed events are cleared from the keyboard queue so a later keydown does not
//   re-dispatch earlier ones.
// - Phaser 4.2.1 tweens read Date.now() (TweenManager.getDelta), so each scene's TweenManager is
//   switched to a monotonic game-time counter.
// In a production build (kit off) Phaser runs its own loop untouched.

import { addGameTime, attachBinding, kitClock } from './index.js';

/**
 * @param {any} game a Phaser.Game, just constructed
 * @param {{ update?: (dtMs: number) => void, fixedDtMs?: number }} [opts]
 */
export function startPhaser(game, opts = {}) {
  const update = typeof opts.update === 'function' ? opts.update : null;
  const loop = game.loop;
  /** The kit's game time after the latest step (rewinds on restore/reset). */
  let simMs = 0;
  /** Monotonic game time for tween deltas (never rewinds). */
  let tweenMs = 0;
  const patched = new WeakSet();

  const useGameTimeForTweens = () => {
    for (const scene of game.scene?.scenes ?? []) {
      const tm = scene?.sys?.tweens ?? scene?.tweens;
      if (!tm || typeof tm.getDelta !== 'function' || patched.has(tm)) continue;
      patched.add(tm);
      let last = null;
      tm.getDelta = function () {
        const prev = last === null ? tweenMs : last;
        last = tweenMs;
        let delta = tweenMs - prev;
        if (delta > this.maxLag) delta = this.lagSkip;
        this.time = tweenMs / 1000;
        return delta;
      };
    }
  };

  const attached = attachBinding({
    fixedDtMs: opts.fixedDtMs,
    // Game.start() sets isRunning once textures are ready and the renderer has a context; stepping
    // before that crashes the renderer, so the engine is "ready" exactly then.
    ready: () => game.isRunning === true,
    advance: (dtMs, simTimeMs) => {
      if (update) update(dtMs);
      simMs = simTimeMs;
      tweenMs += dtMs;
      if (loop) {
        loop.now = simMs;
        loop.time = simMs;
        loop.rawDelta = dtMs;
        loop.delta = dtMs;
      }
      useGameTimeForTweens();
      game.headlessStep(simMs, dtMs);
      if (loop) {
        loop.lastTime = simMs;
        loop.frame = (Number(loop.frame) || 0) + 1;
      }
    },
    render: () => {
      const renderer = game.renderer;
      if (!renderer || game.isRunning !== true || game.pendingDestroy || game.isPaused) return;
      renderer.preRender();
      game.scene.render(renderer);
      renderer.postRender();
    },
    // Re-asserted every frame: TimeStep.wake() or setFPSLimit() would restart Phaser's own frames.
    beforeFrame: () => {
      if (loop?.running) loop.stop();
    },
  });

  if (!attached) {
    game.events.on('step', (_time, delta) => {
      addGameTime(delta);
      if (update) update(delta);
    });
    return;
  }
  if (loop) {
    // Game.start() calls loop.start(game.step): keep the callback, schedule nothing.
    loop.start = function start(callback) {
      this.callback = callback;
      this.started = true;
      return this;
    };
    if (loop.running) loop.stop();
  }
  // Capture phase on the window runs before Phaser's own listeners (keyboard on the window, mouse and
  // touch on the canvas and window), so Key.timeDown and Pointer.downTime/upTime/moveTime are game
  // time and getDuration() (hold-to-charge, long-press) counts ticks as in production.
  const stamp = (event) => {
    const clock = kitClock();
    if (!clock) return null;
    try {
      Object.defineProperty(event, 'timeStamp', { value: clock.simTimeMs, configurable: true });
    } catch {
      // a frozen event keeps its wall-clock stamp
    }
    return clock;
  };
  const stampKey = (event) => {
    const clock = stamp(event);
    const keyboard = game.input?.keyboard;
    if (clock?.mode === 'paused' && keyboard && Array.isArray(keyboard.queue)) keyboard.queue.length = 0;
  };
  if (typeof globalThis.addEventListener === 'function') {
    for (const type of KEY_EVENTS) globalThis.addEventListener(type, stampKey, true);
    for (const type of POINTER_EVENTS) globalThis.addEventListener(type, stamp, true);
  }
}

const KEY_EVENTS = ['keydown', 'keyup'];
const POINTER_EVENTS = [
  'pointerdown', 'pointerup', 'pointermove',
  'mousedown', 'mouseup', 'mousemove',
  'touchstart', 'touchend', 'touchmove', 'touchcancel',
];
