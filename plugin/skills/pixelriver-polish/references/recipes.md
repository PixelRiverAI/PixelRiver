# Polish recipes: starting values and traps

Start from these values, then tune by looking at captures. Keep every tunable in the game's knob set (`defineKnobs`,
tuned live in the play window: pixelriver-build references/pixelriver-editor.md §1-2) and mirror it in
`design/controls.md`. Phaser snippets target Phaser 4 (its API ships in `node_modules/phaser/skills/`). Projects made with
`pixelriver scaffold` already have shake, hit-stop, particles and tweens in `src/core/juice.ts` and synthesized audio in
`src/core/audio.ts` (its data is `AUDIO` in `src/core/constants.ts`).

## Contents

1. Starting values
2. Shake and hit-stop
3. Time: the kit's clock
4. Sound: unlock, and the bar
5. Music
6. Mix, volume and mute

## 1. Starting values

| What | Value |
|---|---|
| Accel / decel to full speed | 0.06-0.12 s / 0.05-0.10 s |
| Coyote time / jump buffer | 80-120 ms / 100-150 ms |
| Fall gravity multiplier / jump-cut on release | 1.5-2.0x / vertical speed x0.5 |
| Dash | 0.12-0.2 s with i-frames and a trail, cooldown on the HUD |
| Hit-stop | 40 ms (light), 80 ms (heavy), 120-150 ms (boss, kill) |
| Shake trauma per event | 0.15 light hit, 0.3 heavy, 0.5-0.7 explosion/death; decay 1.5/s |
| Max shake offset / rotation | 10-16 px / 0.03 rad |
| Damage flash / i-frames | 60-100 ms white / 0.6-1.0 s with 80 ms blink |
| Squash and stretch | 1.2 x 0.8 → 1 over 80-120 ms |
| Camera lerp / look-ahead | 0.08-0.15 per 60 fps frame / 10-20% of screen width |
| Value-change pop | scale 1.3 → 1 over 150-200 ms + flash |
| Popup text | rise 30-40 px over 600 ms, fade from 70% |
| Screen transition / key-beat banner | 200-400 ms / 1.0-1.5 s |
| Particles | hit 6-12, kill 12-30; lifespan 200-600 ms; cap 300-500 live |
| Audio files | music -16 LUFS ± 2; true peak at most -1 dBTP; variants within 4 LU (`pixelriver audio levels`) |

## 2. Shake and hit-stop

**Shake** is a trauma value from 0 to 1 that events add to and time takes away; the offset is trauma squared, so small
hits stay subtle, times the player's reduce-shake setting. Apply it to the camera or a root container, never to gameplay
objects. In the Phaser starter `shakeView(this)` draws it; elsewhere Phaser's own `this.cameras.main.shake(durationMs,
intensity)`, intensity 0.003-0.012 of the view.

**Hit-stop** freezes the simulation and keeps rendering (for a game without the starter's `hitStop()`):

```ts
import { now } from './playtest/index.js';
let freezeFrom = 0, freezeUntil = 0;
export const frozen = () => { const t = now(); return t >= freezeFrom && t < freezeUntil; };
export function hitStop(ms: number) {
  const t = now();
  if (frozen()) freezeUntil = Math.max(freezeUntil, t + ms);   // extend the running freeze
  else { freezeFrom = t; freezeUntil = t + ms; }
}
// In the update loop: if (frozen()) return;   // skip movement, AI, timers; keep drawing
```

Phaser's Arcade physics steps on its own (the starter holds its scenes for you): `this.physics.pause(); this.time.delayedCall(ms, () => this.physics.resume());`
and skip your own update logic while paused.

## 3. Time: the kit's clock

Every gameplay timer (a freeze, coyote time, a jump buffer, i-frames, a banner's hold) reads the kit's `now()`, in game
ms, never `performance.now()`: under `tick(n)` or a fast-forwarded bot wall time barely moves, so a wall-clock timer
outlasts the stepped frames. The clock rewinds on a kit reset or restore: keep a timer's start as well as its end, and
treat a clock before the start as ended. A game without the kit uses its own game-time clock the same way. Clamp the
frame's delta (`Math.min(dt, 1 / 20)`) so a tab switch teleports nothing.

## 4. Sound: unlock, and the bar

A context made before any user gesture starts suspended. Resume it on every key, pointer or touch until it runs:
`pointerup` and `touchend` count as a gesture on a phone, `pointerdown` and `touchstart` do not. A suspended context holds
its clock at 0, so sounds asked for before the gesture would all start together on resume: drop them while
`audio.state !== 'running'`.

```ts
const unlock = () => { if (audio.state !== 'running') void audio.resume(); };
for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click']) addEventListener(ev, unlock);
```

**The bar.** One oscillator beep per event sounds like a prototype. Each important sound has an attack, a body and a tail
(a click or noise burst, a pitched or resonant middle, a decay), all sounds share one room (a short reverb send), and a
sound varies by material and force as well as by [±6%] pitch. The core verb's sound is the one heard most: make it the
best. Check the result with `pixelriver audio levels` and, with a ready judge, `pixelriver listen`
([audio-checks.md](audio-checks.md)). A recorded or generated file often beats synthesis for natural sounds (steps, wood,
water, cloth).

Audio files go in `public/audio/` through a recipe run (a folder of them is one: `pixelriver recipe run custom --file
file=<folder> …`), and play through the same buses; files the game had before: `pixelriver made <file> --brought`.

## 5. Music

Parts enter and leave with the state of play: calm on the title, driving in play, denser under threat, a sting for a win.
Give each scene its own material and vary a loop every 4-8 bars. Schedule procedural notes ahead on the audio clock (a
25 ms timer that fills the next 120 ms), never on frame time. Only sound effects get pitch jitter, never notes.

## 6. Mix, volume and mute

One gain each for master, music and SFX, the settings saved under a key named after the game (never after PixelRiver), M
to mute. Cap the same sound at about 4 at once and duck the music by about 30% under big events. Bus gains balance groups,
not files: level the files first (`pixelriver audio levels` gives each flagged file a volume factor for its play call),
then set the buses.
