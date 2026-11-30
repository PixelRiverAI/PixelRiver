# Camera and framing lens

The camera owns what the player can see, where the action sits in the frame and how the view moves. A wrong lens,
height or follow makes a well-built scene look like a different game and makes play feel blind or seasick.

## Critical areas of focus

1. **Lens and FOV.** Perspective strength matches the target: same convergence of parallel lines and the same size
   ratio between a near and a far object of known size (within about 10%).
2. **Camera height and pitch.** Horizon and play plane sit on the same thirds as the target; pitch within 3-5
   degrees of it.
3. **Player size in frame.** The player's height is the target's fraction of frame height within 10% (common bands:
   1/8-1/6 for action side-on, 1/4-1/3 for third person over the shoulder).
4. **Lead room.** The player sits on the trailing third, with about two thirds of the width ahead in the travel or
   aim direction.
5. **Look-ahead.** The view shifts toward velocity or aim by 15-25% of screen width, easing in over 0.3-0.6 s, so
   threats are visible before they reach the player.
6. **Dead zone.** Small player motions do not move the camera: a window of about 10-20% of width and 15-25% of
   height around the focus point.
7. **Smoothing.** Follow is frame-rate independent and settles without overshoot in 0.2-0.5 s; no jitter at any fps.
8. **Vertical behavior.** Jumps do not bob the camera; vertical follow snaps to the landing platform or eases only
   when the player leaves a vertical window.
9. **Parallax.** Each background layer moves at the rate its depth implies, and foreground occluders move faster
   than the play plane, covering no more than 10-15% of the frame and never the player.
10. **Framing changes.** Swings, room framing and rail moves blend in 0.6-1.2 s with ease-in-out, keep controls
    stable and never cut mid-input without a motivated reason.
11. **Shake and impulses.** Shake scales with event weight, decays in 0.1-0.5 s, uses smooth noise, and never moves
    the aim point or hides a telegraph.
12. **Aspect handling.** Landscape, portrait and ultrawide show the play space the design needs; the horizontal
    gameplay view never shrinks below the design minimum.

## Critical techniques

- **Focal length to FOV**: three.js `fov` is vertical. On a 35 mm frame (24 mm tall) vertical FOV = 2 atan(12 / f):
  24 mm = 53 degrees, 35 mm = 38, 50 mm = 27, 85 mm = 16, 135 mm = 10. Match the target's convergence, then name
  the lens.
- **Telephoto 2.5D**: for side-on games, a long lens (vertical FOV 15-30 degrees) far back flattens perspective so
  the play plane stays undistorted while background depth still parallaxes. Orthographic loses that parallax.
- **Constant horizontal FOV**: on aspect change, keep horizontal FOV fixed and derive vertical:
  vFov = 2 atan(tan(hFov / 2) / aspect). Portrait then gains height instead of losing width.
- **Camera window**: the camera moves only when the focus leaves a box (the dead zone).
- **Position snapping and platform snapping**: vertical follow updates only when the player lands, so jumps keep the
  ground fixed. Named in Itay Keren's GDC talk "Scroll Back", which catalogs side-scroller camera patterns.
- **Dual forward focus**: look-ahead flips only after the player commits to the new direction for 0.2-0.4 s or
  crosses a threshold, so turning in place does not swing the view.
- **Target focus and cue focus**: frame between the player and a point of interest (a boss, a door) with a weight,
  or pull toward designer-placed cue volumes.
- **Frame-rate independent damping**: `pos = lerp(pos, goal, 1 - exp(-k * dt))` with k 4-12, or a critically damped
  spring; plain `lerp(pos, goal, 0.1)` per frame changes feel with fps.
- **Camera rails**: a spline the camera dollies along, parameterized by the player's progress (nearest point on a
  guide spline), with separate look-at and position splines.
- **Swings into depth**: blend between authored camera setups with smootherstep; keep the input frame (what "right"
  means) unchanged until the blend completes and the stick is released.
- **180-degree rule**: never cross the line of action in a blend; the player's screen direction stays constant.
- **Trauma-based shake**: events add trauma (0-1), shake = trauma^2 or ^3, trauma decays linearly at about 1 per
  second, offsets sampled from Perlin or simplex noise at 15-30 Hz. 3D: rotation first (max 1-3 degrees), small
  translation; 2D: max offset 4-12 px at 1080p.
- **Directional impulses**: a kick along the hit or recoil direction (2-6 px, recovering in 80-150 ms) reads better
  than random shake for weapons.
- **Parallax by depth**: a layer at distance d from the camera, with the play plane at p, scrolls at p / d of the
  play plane rate. 2D scroll factors: sky 0-0.05, far mountains 0.1-0.2, midground 0.3-0.6, near background
  0.7-0.9, foreground 1.2-1.6.
- **Bounds and room framing**: clamp the camera to room bounds so it never shows outside the level; ease the clamp
  edge rather than hitting it.

## How a lead works

1. Read the target: estimate lens (convergence and near-far size ratio), camera height, pitch, horizon line, player
   size fraction and lead room. Write them as numbers.
2. Block the camera in an empty scene with stand-in boxes of known size; match the target's framing exactly.
3. Lock aspect rules: the design view, safe area and behavior for portrait and ultrawide.
4. Build the follow: dead zone, damping, look-ahead, vertical rule. Tune with the player running, jumping, turning.
5. Add parallax layers and foreground occluders; check speed per layer against depth.
6. Author framing changes: rails, swings, room framing, boss framing; each blend timed and eased.
7. Add shake and impulses last, scaled per event, with a reduce-motion setting.
8. Review habits: play at speed for 2 minutes and watch only the camera; record and scrub frame by frame for jitter;
   overlay a thirds grid on capture and target; A/B the same framing against the target; test at 30, 60 and 144 fps.

## Failure tells

- Wide-angle distortion on the play plane (stretched edges): default FOV 75 used for a side-on target.
- Player dead center at all times: camera locked to the player, no lead room or look-ahead.
- The view bobs with every jump: vertical follow with no platform snap or vertical window.
- Jitter on a moving player: camera updated before physics, or lerp per frame at a variable dt.
- Look-ahead that whips on each turn: no commit delay on direction changes.
- Parallax layers moving at arbitrary rates, or the far background moving faster than the mid: factors guessed.
- Foreground occluders hiding the player or a threat: no occlusion check, too large.
- Shake that is white noise and never stops: random per frame, no decay, no trauma curve.
- Swing that flips the controls: input frame changed with the camera mid-blend.
- Portrait mode crops the action: vertical FOV kept fixed across aspects.
- Camera shows the void past the level edge: no bounds clamp.

## Judging against the target

- Use one capture at the target's exact framing (a setup scenario placing camera, player and actors), plus a 3-5 s
  motion capture for follow behavior.
- Crop with `pixelriver zoom`: the player with one body height of margin, the horizon band, and the two frame edges
  where lines converge.
- Measure: player height as a fraction of frame height; horizon y as a fraction from the top; lead room as the
  player's x fraction; the slope of two parallel lines (convergence); the size ratio of a near and a far object.
- From `pixelriver compare <capture.png> <target.png>`, check that the layouts align before judging anything else.
- Motion (from `pixelriver playtest` shots in sequence): camera offset during a jump, look-ahead distance at run
  speed, settle time after a stop, and shake decay after a hit.
- Score 0-10: 10, a camera lead signs it off beside the target; 7, framing right with visible gaps (player 15% too
  small, look-ahead slightly late); 4, present but wrong in a deciding way (wrong lens strength, horizon on the
  wrong third, player centered with no lead room); 0, a default camera with no relation to the target.
- A gap line names the measure in both images (player 0.11 vs 0.17 of height), the technique (telephoto with
  vertical FOV 22 and camera pulled back) and the code change that makes it.

## Making it in PixelRiver

- **three.js**: `PerspectiveCamera(fov, aspect, near, far)` with `fov` vertical; recompute `fov` from a fixed
  horizontal FOV on resize and call `updateProjectionMatrix()`. Keep `near` as large as possible (0.1-1) for depth
  precision with telephoto setups. Update the camera after the physics step and before render, using the playtest
  kit's deterministic clock dt.
- **Rails in three.js**: `CatmullRomCurve3` for position and look-at; find the player's progress with `getPointAt`
  sampling or a precomputed lookup table, then damp toward it.
- **Phaser**: `camera.startFollow(target, false, lerpX, lerpY)` (lerp 0.05-0.15), `setDeadzone(w, h)`,
  `setFollowOffset(x, y)` for look-ahead (tween the offset), `setBounds(...)`, `shake(durationMs, intensity)` for
  quick shake, and `setScrollFactor(f)` per layer for parallax. Set `roundPixels: true` for pixel art.
- **Canvas or DOM**: keep the camera as a transform (x, y, zoom) applied once with `ctx.setTransform`; draw each
  parallax layer with its own offset times its factor; round to whole pixels for pixel art.
- **Shake**: implement trauma in your camera module, with offsets from a seeded noise function (deterministic for
  playtests). Expose a shake scale in settings (0, 50, 100%) for accessibility.
- **Backgrounds for parallax**: generate separate layers with `pixelriver image --transparent` and a target crop as
  `--ref`, one prompt per depth band, wide enough for the scroll range at that factor.
- **Proving it**: write a `pixelriver scenario run` scenario that runs, jumps and turns, and capture frames at fixed
  times; compare framing with `pixelriver compare` and lay the motion frames out with `pixelriver sheet`.
- **Does not work in a browser**: physical lens effects (true anamorphic squeeze, real focus breathing). Stand-in:
  match convergence with FOV and leave lens character to the post lens.
