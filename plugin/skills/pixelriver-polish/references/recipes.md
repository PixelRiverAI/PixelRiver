# Polish recipes: proven values and code patterns

Engine-agnostic TypeScript unless noted. Start from these values, then tune by looking at captures.
Keep every tunable in the game's knob set (`defineKnobs`, read where it is used, tuned live in the play window:
pixelriver-build references/pixelriver-editor.md §1-2) and mirror it in `design/controls.md`. Phaser snippets
target Phaser 4 (the canonical v4 API ships in `node_modules/phaser/skills/`). Projects made with
`pixelriver scaffold` already have shake, hit-stop, particles and tweens in `src/core/juice.ts` and the
audio below as data (`AUDIO` in `src/core/constants.ts`, played by `src/core/audio.ts`).

## Contents

1. Starting values
2. Screenshake (trauma model)
3. Hit-stop
4. Platformer feel
5. Camera follow
6. Easing and UI pops
7. Web Audio SFX synthesis
8. Music loops
9. Mix, volume and mute
10. Transitions
11. Pooling and frame time

## 1. Starting values

| What | Value |
|---|---|
| Accel / decel to full speed | 0.06-0.12 s / 0.05-0.10 s |
| Coyote time / jump buffer | 80-120 ms / 100-150 ms |
| Fall gravity multiplier / jump-cut on release | 1.5-2.0x / vertical speed x0.5 |
| Hit-stop | 40 ms (light), 80 ms (heavy), 120-150 ms (boss, kill) |
| Shake trauma per event | 0.15 light hit, 0.3 heavy, 0.5-0.7 explosion/death; decay 1.5/s |
| Max shake offset / rotation | 10-16 px / 0.03 rad |
| Damage flash / i-frames | 60-100 ms white / 0.6-1.0 s with 80 ms blink |
| Squash and stretch | 1.2 x 0.8 → 1 over 80-120 ms |
| Camera lerp / look-ahead | 0.08-0.15 per 60 fps frame / 10-20% of screen width |
| UI hover / press | scale 1.05-1.08 over 100 ms ease-out / 0.95 |
| Value-change pop | scale 1.3 → 1 over 150-200 ms + flash |
| Popup text | rise 30-40 px over 600 ms, fade from 70% |
| Screen transition / key-beat banner | 200-400 ms / 1.0-1.5 s |
| Particles | hit 6-12, kill 12-30; lifespan 200-600 ms; cap 300-500 live |
| Audio files | music -16 LUFS ± 2; true peak at most -1 dBTP; variants within 4 LU (`pixelriver audio levels`) |

## 2. Screenshake (trauma model)

```ts
let trauma = 0;                                     // 0..1
export const addTrauma = (amount: number) => { trauma = Math.min(1, trauma + amount); };

export function shakeOffset(dt: number, shakeScale: number) {   // shakeScale from settings (0 = off)
  trauma = Math.max(0, trauma - 1.5 * dt);
  const s = trauma * trauma * shakeScale;                        // squared: small hits stay subtle
  const r = () => Math.random() * 2 - 1;
  return { x: 14 * s * r(), y: 14 * s * r(), angle: 0.03 * s * r() };
}
// Apply to the camera (or a root container) every frame; never move gameplay objects themselves.
```

Phaser shortcut: `this.cameras.main.shake(durationMs, intensity)` with intensity 0.003-0.012
(fraction of the view); scale it by the reduce-shake setting.

## 3. Hit-stop

Freeze the simulation, keep rendering. Time the freeze on the game clock (the kit's `now()`, in
game ms), never `performance.now()`: under `tick(n)` or a fast-forwarded bot wall time barely
moves, so a wall-clock freeze outlasts the stepped frames. A game without the kit uses its own
game-time clock the same way. That clock rewinds on a kit reset or restore, so keep the freeze's
start as well as its end: a clock before the start ends the freeze.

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

Phaser (Arcade physics steps on its own): `this.physics.pause(); this.time.delayedCall(ms, () => this.physics.resume());`
and skip your own update logic while paused.

## 4. Platformer feel

```ts
const C = { maxSpeed: 260, accelTime: 0.08, decelTime: 0.06, jumpVel: 520, gravity: 1400,
            fallMult: 1.7, jumpCut: 0.5, maxFall: 900, coyoteMs: 100, bufferMs: 120 };
let lastGrounded = -Infinity, lastJumpPress = -Infinity;

function updatePlayer(p: Body, input: Input, dt: number, now: number) {
  const target = input.axisX * C.maxSpeed;
  const rate = C.maxSpeed / (target !== 0 ? C.accelTime : C.decelTime);
  p.vx += Math.sign(target - p.vx) * Math.min(Math.abs(target - p.vx), rate * dt);

  if (p.grounded) lastGrounded = now;
  if (input.jumpPressed) lastJumpPress = now;
  if (now - lastJumpPress <= C.bufferMs && now - lastGrounded <= C.coyoteMs) {
    p.vy = -C.jumpVel; lastJumpPress = lastGrounded = -Infinity;   // consume both
  }
  if (input.jumpReleased && p.vy < 0) p.vy *= C.jumpCut;           // variable height
  const g = p.vy > 0 ? C.gravity * C.fallMult : C.gravity;
  p.vy = Math.min(p.vy + g * dt, C.maxFall);
}
```

Pass the game clock as `now` (the kit's `now()`), not `performance.now()`, so coyote time and
the jump buffer step with `tick(n)`.

Top-down: same acceleration model on both axes (normalize diagonals); dashes 0.12-0.2 s with
i-frames and a trail, cooldown shown on the HUD.

## 5. Camera follow

```ts
const k = 1 - Math.pow(1 - 0.12, dt * 60);          // frame-rate independent lerp
const lookX = Math.sign(player.vx) * viewWidth * 0.15;
cam.x += (player.x + lookX - cam.x) * k;
cam.y += (player.y - cam.y) * k;
```

Phaser: `this.cameras.main.startFollow(player, true, 0.12, 0.12)` plus `setFollowOffset` /
`setDeadzone` for look-ahead and stability.

## 6. Easing and UI pops

```ts
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeOutBack = (t: number) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
```

Phaser value pop: `this.tweens.add({ targets: scoreText, scale: { from: 1.3, to: 1 }, duration: 180, ease: 'Back.easeOut' })`
plus a tint or color swap for 100 ms. DOM: toggle a class with
`@keyframes pop { from { transform: scale(1.3); filter: brightness(1.6); } to { transform: none; } }`.

## 7. Web Audio SFX synthesis

A context made before any user gesture starts suspended, so resume it on every key, pointer or
touch until it runs (`pointerup` and `touchend` count as a gesture on a phone; `pointerdown` and
`touchstart` do not). A suspended context holds its clock at 0, so a sound scheduled before the
gesture would wait and all of them would start together on resume: `tone` and `noise` return
early until the context runs, which drops those sounds.

```ts
export const audio = new AudioContext();
export const master = audio.createGain(); master.connect(audio.destination);
export const sfxBus = audio.createGain(); sfxBus.connect(master);
export const musicBus = audio.createGain(); musicBus.gain.value = 0.5; musicBus.connect(master);
const unlock = () => { if (audio.state !== 'running') void audio.resume(); };
for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click']) addEventListener(ev, unlock);

const vary = (f: number) => f * (1 + (Math.random() - 0.5) * 0.12);   // +/-6% pitch

export function tone(freq: number, freqEnd: number, dur: number, type: OscillatorType = 'square',
                     vol = 0.25, when = audio.currentTime, bus: AudioNode = sfxBus, jitter = true) {
  if (audio.state !== 'running') return;
  const osc = audio.createOscillator();
  const g = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(jitter ? vary(freq) : freq, when);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, jitter ? vary(freqEnd) : freqEnd), when + dur);
  g.gain.setValueAtTime(vol, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + dur);
  osc.connect(g).connect(bus);
  osc.start(when);
  osc.stop(when + dur + 0.02);
}

export function noise(dur: number, vol = 0.35, cutoff = 1500, when = audio.currentTime,
                      bus: AudioNode = sfxBus) {
  if (audio.state !== 'running') return;
  const len = Math.floor(audio.sampleRate * dur);
  const buf = audio.createBuffer(1, len, audio.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = audio.createBufferSource();
  src.buffer = buf;
  const filter = audio.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, when);
  const g = audio.createGain();
  g.gain.setValueAtTime(vol, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + dur);
  src.connect(filter).connect(g).connect(bus);
  src.start(when);
}
```

| Sound | Recipe |
|---|---|
| Jump | `tone(300, 620, 0.12, 'square', 0.18)` |
| Land | `noise(0.06, 0.2, 700)` |
| Shoot | `tone(900, 220, 0.08, 'sawtooth', 0.12)` |
| Hit | `noise(0.07, 0.3, 2500)` + `tone(220, 90, 0.09, 'square', 0.15)` |
| Explosion | `noise(0.5, 0.5, 600)` + `tone(120, 40, 0.4, 'sine', 0.3)` |
| Pickup | `tone(660, 880, 0.07, 'triangle')`, then `tone(990, 1320, 0.09, 'triangle')` 70 ms later |
| Hurt | `tone(420, 110, 0.25, 'sawtooth', 0.22)` |
| Power-up | 4 rising triangle notes, 60 ms apart (C5 E5 G5 C6) |
| UI hover / confirm / back | `tone(1200, 1260, 0.03, 'sine', 0.06)` / `tone(600, 900, 0.09, 'triangle', 0.14)` / `tone(500, 300, 0.09, 'triangle', 0.12)` |
| Game over | 3 falling triangle notes, 180 ms apart, last one long |

Audio files the user supplies or that are licensed go in `public/audio/`, each recorded as it lands
(`pixelriver made <file> --tool <its source> --what "<words>" --by person`, or `--brought` when no one knows its
source); play them through the same buses.

## 8. Music loops

A small lookahead step sequencer keeps procedural music in time:

```ts
const BPM = 110, STEP = 60 / BPM / 4;                       // 16th notes
const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const bass = [45, 0, 45, 0, 48, 0, 43, 0, 45, 0, 45, 0, 52, 0, 50, 0];   // MIDI, 0 = rest
const lead = [69, 0, 72, 0, 76, 0, 0, 0, 74, 0, 72, 0, 69, 0, 0, 0];
let nextTime = 0, step = 0, timer = 0;

export function startMusic() {
  nextTime = audio.currentTime + 0.05;
  timer = window.setInterval(() => {
    while (nextTime < audio.currentTime + 0.12) {
      const i = step % 16;
      if (bass[i]) tone(mtof(bass[i]), mtof(bass[i]), STEP * 1.8, 'triangle', 0.16, nextTime, musicBus, false);
      if (lead[i]) tone(mtof(lead[i]), mtof(lead[i]), STEP * 0.9, 'square', 0.05, nextTime, musicBus, false);
      if (i % 4 === 0) noise(0.04, 0.08, 6000, nextTime, musicBus);   // hat on the beat
      nextTime += STEP; step++;
    }
  }, 25);
}
export const stopMusic = () => window.clearInterval(timer);
```

Give each scene its own pattern (title calm, gameplay driving, boss faster and lower, victory
major-key flourish). Vary every 4-8 bars (swap lead pattern, add a counter-melody) so loops do not
grate. Music notes pass `jitter = false`; only sound effects get random pitch variation.

## 9. Mix, volume and mute

```ts
const KEY = '<game-slug>-settings';   // named after the game, never after PixelRiver
type Settings = { master: number; music: number; sfx: number; muted: boolean; shake: number };
export const settings: Settings = { master: 0.8, music: 0.5, sfx: 0.9, muted: false, shake: 1,
  ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
export function applySettings() {
  master.gain.value = settings.muted ? 0 : settings.master;
  musicBus.gain.value = settings.music;
  sfxBus.gain.value = settings.sfx;
  localStorage.setItem(KEY, JSON.stringify(settings));
}
window.addEventListener('keydown', (e) => { if (e.code === 'KeyM') { settings.muted = !settings.muted; applySettings(); } });
```

Cap simultaneous instances of the same sound (e.g. 4) and duck music by ~30% under big events.
Bus gains balance groups, not files: level the files first (`pixelriver audio levels` gives each flagged
file a volume factor for its play call), then set the buses ([audio-checks.md](audio-checks.md)).

## 10. Transitions

Phaser fade between scenes:

```ts
this.cameras.main.fadeOut(250, 16, 23, 26);   // palette RGB
this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start('Play'));
// in the new scene's create(): this.cameras.main.fadeIn(250, 16, 23, 26);
```

DOM/Three.js: a full-screen overlay div with `transition: opacity 250ms` (or a clip-path wipe),
switch state at full cover, then fade out. Banners ("WAVE 3") slide or scale in with
`easeOutBack`, hold ~0.8 s, fade out.

## 11. Pooling and frame time

```ts
class Pool<T> {
  private free: T[] = [];
  constructor(private make: () => T) {}
  get(): T { return this.free.pop() ?? this.make(); }
  release(item: T) { this.free.push(item); }
}
```

Phaser: `this.physics.add.group({ classType, maxSize, runChildUpdate: true })` and
`group.get(x, y)`; deactivate with `setActive(false).setVisible(false)` instead of destroying.

Clamp delta time (`dt = Math.min(dt, 1 / 20)`) so a tab switch does not teleport objects; step
physics at a fixed 1/60 s when determinism matters. Dev-only FPS readout: count frames per second
behind `import.meta.env.DEV`.
