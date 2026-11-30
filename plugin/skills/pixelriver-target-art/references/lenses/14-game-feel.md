# Game feel and combat readability lens

Game feel owns the loop between a press and what the player sees, hears and feels back, and whether every threat is
readable before it hurts. A scene that matches its target as a still fails in motion when inputs feel late, hits feel
weightless, or the player dies without knowing why.

## Critical areas of focus

1. **Input latency.** Press to first visible response under 100 ms end to end (under 67 ms for action games at
   60 Hz: 4 frames). The response starts on the frame after the press, even if the full action plays later.
2. **Forgiveness windows.** Input buffer 100-150 ms (6-9 frames), coyote time 80-120 ms (5-7 frames), ledge and corner
   correction of a few pixels. The player never loses an input they made on time by their own judgment.
3. **Hit confirmation.** Every landed hit answers in at least four layers in the same frame: flash, hit-stop, sound,
   and one of spark, knockback, stagger or number. A miss reads as a miss (whiff sound, no flash).
4. **Weight and impact scale.** Light, heavy and finishing hits differ in hit-stop length, shake strength, sound and
   knockback. Feedback size tracks game significance, never constant.
5. **Telegraph, attack, recovery.** Normal enemies wind up 300-600 ms (18-36 frames) before damage, bosses 600-1000 ms
   or more; active frames short (2-6); recovery long enough to punish (400-800 ms).
6. **Threat readability.** Enemies and projectiles separate from the background in value at all times (at least 30%
   luminance difference, or a rim or outline), in every lighting zone of the scene.
7. **Danger color language.** One harm color (usually red or orange), used only for harm: telegraphs, hazard zones,
   enemy projectiles. Player projectiles and pickups never use it.
8. **Camera response.** Shake, kick and FOV punch read the action's direction and size, decay fast, and never hide a
   threat. Shake amplitude stays under about 2% of screen height for routine hits.
9. **Player-favoring hitboxes.** Player hurtbox smaller than the sprite or mesh (about 70-80%), player attack hitboxes
   slightly generous, enemy projectile hitboxes smaller than their glow.
10. **Fair deaths.** After any death the player can name the cause; damage direction is shown; i-frames after a hit
    (0.5-1.0 s, with flicker) stop chain damage.
11. **Difficulty readability.** Enemy tiers read at a glance (size, silhouette, color accent); the player can tell how
    hurt an enemy is (stagger, damage states, bar) and when a pattern changes.
12. **Juice budget.** Total feedback stays readable in the busiest moment: the threat is still the clearest thing on
    screen with 10 enemies dying at once.

## Critical techniques

- **Fixed timestep with accumulator**: simulate at 60 Hz, render interpolated; timings in frames stay the same on
  120 Hz screens and in tests. Read input at the start of the simulation step.
- **Input buffering**: store presses with a timestamp; consume the newest valid one within the window when the action
  becomes possible (landing, recovery end). Buffer jump, attack and dodge; never buffer pause or menu.
- **Coyote time**: allow a jump for 80-120 ms after leaving a ledge; also after a wall release for wall jumps.
- **Jump shaping**: variable height by cutting upward velocity (multiply by 0.4-0.5) on release, apex hang (half
  gravity while vertical speed is under a small threshold), fall gravity 1.5-2.5x rise gravity, terminal velocity cap.
- **Hit-stop (hit freeze)**: freeze attacker and victim 3-6 frames (50-100 ms) for light hits, 8-12 for heavy, 15-20
  for kills and parries. Keep particles, shake and sound running; shake the victim 2-4 px during the freeze.
- **Trauma-based shake**: each event adds trauma (0-1, clamped); offset = max * trauma^2 (or ^3) * noise(t). Use
  smooth noise (Perlin or simplex), not per-frame random; decay trauma linearly at about 1-1.5 per second. Rotation
  max 1-3 degrees.
- **Shake grammar**: directional shake along the hit vector for impacts, uniform for explosions, low-frequency rumble
  for heavy footfalls or bosses, none for the player's routine actions. Large shakes reserved for rare events.
- **Camera kick and FOV punch**: recoil pitches the camera 0.5-2 degrees, recovering on a critically damped spring in
  100-200 ms; a 2-5 degree FOV punch on dash or big hits, out in 50 ms, back in 200-300 ms.
- **Hit flash**: the victim's material goes full white (or the harm color) for 1-3 frames; an additive overlay or
  emissive boost, not a texture swap.
- **Knockback and stagger**: knockback along the hit direction with ease-out over 100-200 ms; stagger interrupts the
  enemy's attack only on heavy hits or after a poise meter breaks, so light hits stay readable.
- **Squash and stretch on response**: 10-20% squash on land and jump, 1.2x scale pop on pickup, settling on a spring.
- **Attack tokens**: only 1-3 enemies may attack the player at once; others circle, reposition or telegraph longer.
  This keeps fights readable and fair at any crowd size.
- **Readable telegraphs**: a pose change plus a light or color flash plus a sound, starting at telegraph start; area
  attacks draw their footprint on the ground and fill it over the wind-up.
- **Rim and outline for threats**: a rim light, Fresnel term or 1-2 px outline on enemies so they hold against any
  background; a brighter core on enemy projectiles than on any background element.
- **Aim assist**: magnetism (gentle pull toward targets near the reticle) and friction (slower aim over a target) for
  gamepad and touch; off or minimal for mouse.
- **Rumble layering**: short strong pulses (50-100 ms) for hits, long weak ones for engines and rumble beds.
- **Accessibility toggles**: shake scale (0-100%), flash reduction (no more than 3 flashes a second, always), hit-stop
  stays on because it carries timing, not decoration.

## How a lead works

1. Write the feel contract: every verb with its numbers (startup, active, recovery frames; buffer and coyote windows;
   speeds, gravity, hit-stop per hit class). Tune numbers, not vibes.
2. Make the verbs responsive in grey-box: input latency, buffering, jump shaping. Nothing else until moving feels
   right.
3. Add hit confirmation in layers, one at a time: flash, hit-stop, sound, spark, knockback, then shake. Test each by
   toggling it off; a layer that changes nothing is noise.
4. Build enemy telegraphs and timing; check every attack is dodgeable with 250-300 ms human reaction.
5. Readability pass in final art and lighting: enemies and projectiles against every background in the scene.
6. Scale pass: compare light vs heavy vs kill feedback; the ladder must be obvious.
7. Busy-moment pass: the worst crowd, all effects on; the threat must still win the eye.
8. Review habits: play at full speed, then frame-step the same moment; play with sound off (visual feedback must stand
   alone) and with picture squinted (motion must still read); watch a fresh player's first death and ask them why.

## Failure tells

- The character moves a few frames after the press: input read after simulation, or animation gates movement.
- Jumps lost at ledge edges and attacks lost during recovery: no coyote time, no buffer.
- Floaty jump that rises and falls at the same speed: one gravity value, no jump cut.
- Hits with no pause, no flash, no sound: damage applied silently to a number.
- Every hit shakes the screen equally: shake with no scale ladder, often the engine default.
- Jittery random shake that blurs the view: per-frame random offsets instead of smooth noise and decay.
- Enemies that vanish in shadow or against similar colors: no rim, outline or value plan for threats.
- Deaths from off-screen or under particles: no off-screen indicators, effects drawn over threats.
- Red used for decoration, pickups or the player's own shots: no danger color language.
- All enemies attacking at once: no attack tokens.
- Chain damage that kills from full health: no i-frames.
- Juice so heavy the screen strobes: every effect on every event, no budget.

## Judging against the target

- A still target shows readability, not timing. Crop each threat, projectile and hazard in the target and the capture
  at the same framing (`pixelriver zoom <capture.png> --rect x,y,w,h`) and compare with `pixelriver compare`.
- Measure on the still: luminance of each enemy vs its local background (sample hex, convert to relative luminance),
  presence of rim or outline, the harm color's hex and where it appears, telegraph poses and ground markers present.
- Measure in motion: run a setup scenario of the target's combat moment with `pixelriver scenario run`, and capture a
  frame sequence with `pixelriver playtest`; count frames from press to response, telegraph length, hit-stop length,
  shake decay.
- Score 0-10: 10, a combat designer signs it off beside the target (threats read in every zone, harm color exclusive,
  all confirmation layers, timings in contract); 7, readable with gaps (one layer missing, one zone where an enemy
  sinks); 4, present but wrong in a deciding way (enemies lost in the background, no hit-stop, late input); 0,
  missing.
- A gap line names the moment, the measurement ("ranger luminance 0.11 on a 0.09 wall, no rim; target has a cyan
  visor glow and rim"), the technique and the PixelRiver method.

## Making it in PixelRiver

- **Timing**: the playtest kit's deterministic clock and fixed step make frame counts exact; state the feel contract
  numbers in frames and assert them in committed scenarios (`pixelriver scenario run`).
- **Input**: poll the Gamepad API every frame (it has no events); timestamp keyboard and pointer events and drain them
  at the start of the step. A canvas created with `{ desynchronized: true }` can cut a frame of latency where
  supported.
- **Phaser**: hit-stop by skipping the update of frozen bodies for N steps (keep rendering); the built-in
  `cameras.main.shake` is per-frame random, so drive `camera.setScroll` offsets from a trauma value and noise instead;
  white flash for 1-3 frames with `setTint(0xffffff).setTintMode(Phaser.TintModes.FILL)`.
- **three.js**: apply shake and kick as an offset on a child of the follow rig so gameplay never sees it; flash via an
  emissive uniform; rims with a Fresnel term in `onBeforeCompile` or the postprocessing `OutlineEffect`.
- **Rumble**: `gamepad.vibrationActuator.playEffect('dual-rumble', { duration, strongMagnitude, weakMagnitude })`
  where available; feature-detect and skip silently.
- **Assets**: telegraph decals, hit sparks and flash sprites with `pixelriver image` using a crop of the target's
  effect as `--ref`; impact and whiff sounds with ElevenLabs via `pixelriver http elevenlabs`.
- **Evidence**: check performance in the busiest fight with `pixelriver perf probe` (a dropped frame is felt latency);
  log each tuning that helped with `pixelriver wiki learn` and each that failed with `pixelriver wiki tried`.
- Does not work in a browser: reliable rumble on iOS, and true sub-frame input timing; use visual and audio
  confirmation as the primary layers and treat rumble as a bonus.
