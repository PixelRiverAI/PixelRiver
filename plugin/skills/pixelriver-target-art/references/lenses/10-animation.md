# Animation lens

Animation owns how every body moves: weight, timing, contact with the ground and the readable shape of each action.
A scene with still-correct models and bad animation reads as a prototype in one second, because motion is the first
thing the eye tracks and gameplay timing lives in the frames.

## Critical areas of focus

1. **Foot contact.** Planted feet do not slide: less than 2-3 cm of drift per contact at the gameplay camera. Stride
   playback rate matches ground speed at every speed in the blend.
2. **Weight and balance.** The center of mass sits over the support foot; the pelvis drops 2-5 cm on contact and
   rises on passing. Heavy characters hold their downs longer.
3. **Locomotion coverage.** Idle, start, walk, jog, run, stop, turn-in-place (90/180), pivot, and strafe in 8
   directions where the camera allows strafing. No gaps that the blend must fake.
4. **Transitions.** No visible pops. Crossfades of 0.1-0.25 s for locomotion, 0.05-0.1 s into attacks, inertial or
   sync-marker blends so feet stay in phase.
5. **Aim and look.** Upper body follows the aim through the full yaw and pitch range (often +/-90 yaw, +/-60
   pitch) while legs keep their own clip; the weapon stays on the aim line within a few degrees.
6. **Action timing for gameplay.** Every attack has a startup, active and recovery window, measured in frames at 60
   fps, that matches the design's tuning and reads before it lands.
7. **Telegraph readability.** Enemy wind-ups are held, posed and visible at gameplay distance for at least 300-600
   ms on normal attacks (shorter only for fast, learnable threats).
8. **Hit reactions.** Directional (front, back, left, right), scaled by damage (flinch, stagger, knockdown), and
   layered so a flinch does not cancel locomotion.
9. **Idles and secondary motion.** Breathing, weight shifts, weapon sway, cloth, hair and gear follow-through.
   Nothing is perfectly still for more than about a second.
10. **Arcs and spacing.** Hands, heads and weapon tips travel on arcs; spacing shows ease in and out. Linear
    interpolation between keys is visible as robotic motion.
11. **Silhouette of key poses.** Each action's key pose reads as a black shape: limbs off the body, clear line of
    action.
12. **Consistency of style.** Every clip shares one timing language (snappy or floaty), one exaggeration level and
    one frame rate feel, even when clips came from different sources.

## Critical techniques

- **The 12 principles in games**: anticipation (the wind-up is the telegraph), squash and stretch (impact frames,
  even subtle 3-5% on stylized rigs), staging (key pose toward the camera), straight ahead vs pose to pose (games
  use pose to pose), follow-through and overlap, slow in/out, arcs, secondary action, timing, exaggeration, solid
  drawing (volume preserved), appeal.
- **Anticipation and recovery budgets**: a light attack is roughly 4-8 frames startup, 2-4 active, 10-20 recovery
  at 60 fps; a heavy is 15-30 startup, 4-8 active, 20-40 recovery. Animation timing serves these numbers; never
  stretch startup for beauty if design needs it fast.
- **Hit-stop and smear frames**: freeze attacker and target 50-120 ms on contact (scale with damage) and use a
  stretched or blurred frame on the fastest swing frame so a 2-frame swing still registers.
- **Blend spaces**: 1D by speed (idle, walk, jog, run) or 2D by speed and direction for strafing. Sample clips at
  their authored speeds; set playback rate = actual speed / clip speed so feet stay planted between samples.
- **Sync markers and phase matching**: blend locomotion clips by normalized phase (left foot down at 0, right at
  0.5) so a walk-to-run blend never puts both feet in the air.
- **Root motion vs in-place**: root motion (the clip moves the character) for attacks, dodges, vaults and paired
  moves where distance must match the pose exactly; in-place clips with code-driven velocity for locomotion where
  responsiveness wins. Extract root translation from the hips track and apply it to the capsule.
- **Foot IK and pelvis adjustment**: raycast down from each foot, move the foot to the hit point with a two-bone IK
  (hip-knee-ankle), rotate it to the surface normal, then lower the pelvis by the larger of the two offsets so the
  lower leg can reach. Blend IK weight by a foot-contact curve so swinging feet stay free.
- **Aim offsets as additive layers**: author 5-9 static poses (center, up, down, left, right and corners) as
  additive deltas from a base pose; blend by aim yaw and pitch on spine and arms only, masked from the legs.
- **Layered and masked blending**: lower body runs locomotion, upper body runs the action, with a spine mask that
  ramps over 2-3 spine bones to avoid a hard break at the waist.
- **Additive hit reactions and breathing**: small additive clips over any base pose: flinches, recoil, breathing,
  so they never interrupt the main state.
- **Paired animations**: takedowns, grabs, finishers. Both clips are authored together; snap or blend the victim to
  a stored offset (position and facing) over 0.1-0.2 s before the pair plays, then let root motion carry both.
- **Procedural animation**: look-at on head and eyes, procedural lean into turns (bank 5-15 degrees with lateral
  acceleration), spring-damper weapon sway, ragdoll or physical blend on death.
- **Inertialization**: instead of crossfading, carry the pose offset from the old state and decay it with a
  critically damped curve over 0.1-0.2 s. It avoids the mushy middle of two poses blended.
- **Retargeting**: map source bones to the target skeleton by name, match the rest pose (A vs T) first, keep
  translation only on the hips, and scale hip height by leg-length ratio or the feet slide.
- **Secondary motion**: spring bones (damped harmonic, stiffness and damping per chain) for hair, straps, pouches,
  antennas; 1-3 frame delay on overlapping parts.
- **Turn anticipation**: lead with the head and eyes, then chest, then hips, 2-4 frames apart. It is what makes a
  180-degree turn look intentional.

## How a lead works

1. List every state the design needs (locomotion, actions, reactions, deaths, idles) and each action's frame budget.
2. Blocking: key poses only, stepped interpolation, timed against the gameplay budget. Review in game, not alone.
3. Silhouette check each key pose; fix the line of action before any polish.
4. Splining: arcs, ease, overlap. Check arcs with a motion trail on hands, head and weapon tip.
5. Locomotion set and blend tuning in engine: playback rate per speed, foot sliding check on a grid floor.
6. Layers: aim offsets, additive breathing, hit reactions; masks; foot IK.
7. Secondary and procedural passes last: spring bones, lean, look-at.
- Review habits: play at speed and at 25% speed, step frame by frame through contacts, watch with the sound off,
  watch feet only, watch the silhouette only, flip horizontal, and A/B against reference footage.

## Failure tells

- Feet skate on the floor: playback rate not tied to velocity, or in-place clip moved at the wrong speed.
- Instant pose pops between states: no crossfade or a crossfade from a frame with the opposite foot down.
- Weapon points away from the aim at high or low angles: no aim offset, only a whole-body rotation.
- Upper body snaps back when a hit lands: hit reaction played as a full-body override instead of additive.
- Enemy attacks land before they read: startup too short for distance, or wind-up not posed or held.
- Floaty, weightless jumps and landings: no anticipation squat or landing compression of 3-6 frames.
- Robot arms: linear interpolation on rotation, no arcs, no overlap between shoulder, elbow and wrist.
- Characters hover above or sink into slopes and stairs: no foot IK or pelvis adjustment.
- Every character idles in sync: same clip started at time 0; offset start times and rates (0.9-1.1).
- Stretched or bent limbs after retarget: rest pose mismatch or translation tracks left on non-hip bones.
- Mixed-quality clips side by side (mocap walk next to a stiff keyed attack): no shared timing pass.
- Death that stops dead and freezes: no follow-through, ragdoll blend or settle.
- A flat pale sheet across a shoulder or back that comes with an IK or aim layer: a candy-wrapped upper arm (rolled
  past 90 degrees about its own axis), not a rim light. A creep clip fast-forwarded past about 1.4x reads as frantic
  legs. `pixelriver rig check` measures twist, bends, layers overriding the clip, foot slide and loop rate, with
  close-ups.
- A gun on the aim line beside an open hand: weapon line vs aim line proves nothing when the weapon is posed apart
  from the hand. The hand makes the contact: `pixelriver hold check` measures grip to palm, palm vs grip, the support
  hand and hand inside the held mesh across the aim sweep.

## Judging against the target

A still target shows poses, not motion, so judge the poses and the implied motion. Crop each character
(`pixelriver zoom`) in the target and in a game capture taken at the same moment type (idle, mid-run, attack apex).
Measure: line of action angle, limb separation from the body, foot placement against the ground (gap or overlap in
px), weapon line vs aim line in degrees. For motion, capture a frame strip of one action with `pixelriver playtest`
and lay it out with `pixelriver sheet`; count frames for startup, active and recovery and compare to the design
budget.

Score 0-10. 10: an animation lead signs it off; poses match the target's attitude, feet planted, timing on budget,
no pops. 7: correct poses and timing with visible gaps (some sliding, a pop on one transition, missing aim range).
4: present but wrong in a deciding way (feet skate everywhere, attacks unreadable, A-pose idle). 0: no animation.

A gap line names the clip or state, the frame range, the measured difference and the technique, for example:
"Grunt heavy swing: 6-frame startup, budget says 18; hold the wind-up pose 12 frames with a 3-degree tremble, add
a 70 ms hit-stop on contact."

## Making it in PixelRiver

- **three.js runtime** (a character without a states file): `AnimationMixer` per character,
  `AnimationAction.crossFadeTo(next, 0.15, true)` for warped crossfades, `action.setEffectiveTimeScale(speed /
  clipSpeed)` for stride matching, and `action.setEffectiveWeight` to drive blend spaces by hand (three has no
  blend-space asset).
- **Animation states (the kit's `three-anim.js`)**: a character with a states file plays through `createAnimator`,
  which blends the clips itself, starts a walk-to-run change in step and is the only `mixer.update` for that
  character (no `crossFadeTo` on its clips). The file sits beside the model as `<model>.anim.json`; clip names are
  the model's, exactly; band speeds are each clip's own ground speed from `pixelriver model check`:

  ```json
  { "schema": 1, "default": "move", "fade": 0.15,
    "states": { "move": { "bands": [{ "clip": "Idle", "speed": 0 }, { "clip": "Walk", "speed": 1.4 }] },
                "attack": { "clip": "Slash", "once": true, "then": "move" },
                "dead": { "clip": "Die", "once": true } },
    "transitions": [{ "on": "attack", "from": "move", "to": "attack" }, { "on": "die", "from": "*", "to": "dead" }] }
  ```

  The game owns the speed and fires the triggers:

  ```js
  import { createAnimator } from './playtest/three-anim.js';
  const states = await (await fetch('/models/guard.anim.json')).json();
  // throws here, naming the clip, when the file and the model disagree
  const anim = createAnimator({ mixer: new THREE.AnimationMixer(gltf.scene), clips: gltf.animations, states });
  function update(dt) {                                    // seconds, from the kit's fixed step
    if (guard.wantsAttack && anim.fire('attack')) startSwing(guard);   // false: not taken from this state
    anim.update(dt, { speed: guard.speed });               // ground speed in m/s
  }
  definePlaytest({ state: () => ({ anim: { guard: anim.state() } }) });   // scenarios read game.anim.guard
  ```

  A one-shot (`"once": true`) blends back to its `then` state as its clip ends, or stays on its last frame (a
  death); its blends in and back each take at most a quarter of its clip, so it is in full view for at least half
  of it. A trigger the current state does not take returns false, and so does one that would start a one-shot again
  while its last play still blends out; an unknown trigger throws. The default state's clip plays from the moment
  the animator is made; `reset()` snaps back to it at full weight (a respawn). Slow motion is a smaller `dt`, never
  `mixer.timeScale`. An upper-body layer is not part of it: an attack over walking legs is still a hand-built layer
  (below).
- **Additive layers**: `THREE.AnimationUtils.makeClipAdditive(clip)` and `action.blendMode =
  THREE.AdditiveAnimationBlendMode` for aim offsets, breathing and flinches. Mask by filtering the clip's tracks to
  spine and arm bones (`clip.tracks.filter(...)`) before creating the action.
- **Root motion**: three has none built in. Read the hips position track, store its per-frame delta, strip its X/Z
  from the clip and move the object by the delta in code. For locomotion, use in-place clips.
- **Foot IK**: `CCDIKSolver` (three/addons/animation/CCDIKSolver.js) or a 40-line analytic two-bone solver run
  after `mixer.update`, using `Raycaster` against the ground. Lower the hips bone by the larger foot offset.
- **Procedural**: head look-at by slerping the neck bone quaternion after the mixer; spring bones as a damped
  spring per bone chain; lean by rotating the root on lateral acceleration.
- **Clips from Meshy**: Meshy rigging via `pixelriver http` returns basic walk and run clips; its animation library
  adds more actions on the same skeleton. Check clip names, joint count, limb twist and ground speed per clip with
  `pixelriver model check`.
- **Clips from Mixamo**: Mixamo has no API; clips the user downloads (FBX, 30 fps, "In Place" for locomotion,
  without skin) go through Blender. Bone names arrive in three as `mixamorigHips` (the colon is stripped).
- **Retargeting**: `SkeletonUtils.retargetClip(target, source, clip, options)` from three/addons/utils, or in
  Blender by script (`pixelriver run --app blender`): match rest poses, copy rotations per bone map, keep hip location
  only, bake actions, then export GLB with all actions (in a recipe run's step: the file ships as its result).
- **2D (Phaser, canvas)**: sprite sheets via `this.anims.create({ frames, frameRate })`; set frameRate from speed
  for walk cycles; hold anticipation frames with per-frame `duration`; smear frames for swings. Generate key poses
  with the `animated-sprite` recipe (`pixelriver guide asset-recipes`: the sheet, its frame data, and how Phaser plays
  it); `pixelriver sprite frames` packs a strip, a GIF or frames into a sheet, `pixelriver sheet` only makes review
  sheets.
- **Verify in motion**: record a scenario that runs each state (`pixelriver scenario run`), capture frame strips with
  `pixelriver playtest`, and step through contacts. Record timing that felt right with `pixelriver wiki learn` and
  dead ends with `pixelriver wiki tried`.
