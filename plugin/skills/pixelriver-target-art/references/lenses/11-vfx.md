# VFX lens

VFX owns everything that is energy, matter in motion or weather: muzzle flashes, impacts, explosions, magic, rain,
mist, dust and the telegraphs that warn the player. Without it actions have no consequence, the world has no air,
and danger arrives unannounced.

## Critical areas of focus

1. **Layering.** Every effect is built from 3-6 layers (core, glow, sparks, smoke, distortion, decal, light), each
   with its own timing. One sprite is never an effect.
2. **Timing curves.** Fast in, slow out: the brightest frame within the first 1-3 frames (16-50 ms), then a long
   decay. Total life matches the event: muzzle flash 40-80 ms, hit spark 100-250 ms, explosion fireball 0.3-0.8 s,
   smoke 2-5 s.
3. **Shape language.** Sharp, angular, streaked shapes for hits, electricity and speed; round, soft, billowing
   shapes for smoke, mist and healing. The shape tells the player harm or help before color does.
4. **Value and color hierarchy.** Hot cores near white (but never clipped flat), mid tones carrying the hue, cool
   or dark smoke grounding it. Gameplay colors stay reserved: red for harm, the player's accent for the player.
5. **Scale and readability.** Effects read at gameplay distance: an impact spark at least 1-2% of frame height,
   a telegraph covering its full hit area. Nothing obscures the player or an enemy wind-up for more than a few
   frames.
6. **Integration with the scene.** Particles do not cut hard lines into geometry (soft particles), smoke takes the
   scene's light and fog, and effects cast light on their surroundings when they are bright.
7. **Environmental FX.** Rain, mist, dust, steam, embers, falling leaves and insects give the scene air and depth.
   They run in 2-3 depth layers and react to the scene's lights.
8. **Impact library.** A distinct impact per surface (metal, concrete, wood, dirt, water, glass, flesh or armor)
   with matching decal and sound.
9. **Gameplay telegraphs.** Every damaging area or attack shows its shape and timing before it hurts: lead time
   400-1000 ms for normal threats, a fill or countdown that ends exactly at the damage frame.
10. **Overdraw and performance.** Particle fill stays inside budget: average overdraw under about 3-4 layers on
    mobile and 6-8 on desktop in the worst frame; particle counts capped per effect and globally.
11. **Persistence.** Decals, scorch marks, shell casings and debris stay long enough to show history (10-60 s or a
    capped pool), then fade, never pop.
12. **Consistency of style.** All effects share one rendering style (painted, realistic, pixel, toon) and one
    exaggeration level, matched to the target.

## Critical techniques

- **Core-glow-sparks-smoke-distortion-decal stack**: build effects in this order. Core sets the shape, glow sells
  the heat (additive, larger, softer), sparks give scale and direction, smoke gives aftermath, distortion gives
  pressure, the decal gives memory. A dynamic light for the first 50-150 ms ties it to the world.
- **Curves over lifetime**: drive size, alpha, color and velocity with curves, not linear lerps. Typical: size
  ease-out to 100% by 20% life, alpha hold then fade over the last 60%, color from white-hot to hue to dark.
- **Velocity stretch and streaks**: stretch spark and rain billboards along velocity (length = speed x 1-2
  frames). It reads as motion blur and makes 20 sparks look like 200.
- **Flipbooks and texture sheets**: 4x4 or 8x8 frames in one atlas (1024-2048 px) for fire, smoke and explosions.
  Randomize the start frame and rotation per particle so repeats hide. Pack masks into RGBA channels.
- **Motion-vector flipbook blending**: a second texture of per-frame flow lets the shader blend frames smoothly,
  so a 16-frame sheet plays like 64. Without it, cross-fade between frames, not hard steps.
- **Erosion and alpha-threshold dissolve**: animate a threshold over a noise or gradient mask (alpha erosion) so
  smoke and fire burn away from the edges instead of fading uniformly.
- **UV-scrolled noise**: panning two noise textures at different speeds and multiplying them gives living fire,
  energy and water on simple meshes or quads. Cheap and resolution-free.
- **Mesh-based effects**: shockwave rings, slash arcs, beams and cones as simple meshes with scrolling textures.
  Sharper and cheaper than many particles for directional shapes.
- **Soft particles and depth fade**: fade alpha where the particle nears scene depth: fade = clamp((sceneDepth -
  particleDepth) / distance, 0, 1), distance 0.2-1 m. Removes the hard line where smoke meets the floor.
- **Camera fade**: fade particles within 0.5-2 m of the camera so near-plane smoke does not fill the screen.
- **Lit vs unlit particles**: unlit additive for emissive energy (fire, sparks, magic); lit for matter (smoke,
  dust, steam). Cheap lit smoke uses a normal map on the sprite or 6-way lightmaps (light from six directions
  baked into two textures and blended by light direction).
- **Premultiplied alpha**: one blend mode that does both additive (alpha 0) and over (alpha 1) in the same
  texture, so a fire-into-smoke flipbook needs one material and sorts once.
- **Environmental layering**: near rain streaks, mid rain sheets, far rain as a scrolling haze texture; splashes
  and ripple decals on the ground; drips under edges. Mist and steam as large, slow, low-alpha soft cards.
- **Lit weather**: particles brighten inside light cones and near lamps (sample light, or tint by a cheap
  distance-to-light term). Rain is visible where light hits it and nearly invisible elsewhere, as in life.
- **Surface impact table**: metal = white-yellow sparks plus a brief glint, concrete = gray dust puff plus chips,
  wood = splinters plus brown dust, dirt = clod spray, water = splash crown plus rings, glass = shards plus glints.
  Each with its decal and sound.
- **Telegraph language**: ground decal outline, then a fill that grows over the wind-up, then a flash on the damage
  frame; pulse at 2-4 Hz in the last 300 ms. Use the shape of the real hit area, never a generic circle.
- **Quad trimming**: fit particle quads to the texture's opaque area (8-vertex shrink-wrapped cards or tight UV
  crops). It cuts fill by 30-50% on soft round sprites.

## How a lead works

1. List effects by gameplay importance: telegraphs and hit feedback first, then player actions, then ambience.
2. Block each effect in gray: shape, size and timing only, played in game at gameplay speed with the real action.
3. Add layers in order: core, glow, sparks, smoke, distortion, decal, light. Time each layer separately.
4. Color and value pass against the scene's grade; reserve gameplay colors.
5. Integration: soft particles, lighting on matter, fog, collisions with the floor.
6. Environmental pass: weather and air in depth layers, reacting to lights.
7. Performance pass: overdraw view, particle counts, pooling, LOD (fewer particles and no distortion when far).
- Review habits: play at speed, then at 10-25% speed, step frame by frame through the first 6 frames, view with the
  rest of the scene in grayscale, check the effect over its brightest and darkest backgrounds, play 10 at once to
  find overdraw, and A/B against reference footage.

## Failure tells

- One sprite that scales and fades linearly: no layering, no curves.
- Hard intersection lines where smoke touches the ground or walls: no soft particles.
- Additive white blowout over bright backgrounds: additive used for matter, or no value control in the core.
- Flipbook frames visibly stepping or every explosion identical: no frame blending, no random start or rotation.
- Smoke glowing in a dark room: unlit material on matter that should take light.
- Rain falling straight and uniform, no splashes, same density near and far: one emitter, no depth layers.
- Every impact looks the same on metal, wood and water: no surface lookup.
- Damage arriving before the telegraph finishes, or a generic circle on a cone attack: telegraph not tied to the
  hit frame or hit shape.
- Frame drops when effects stack: no overdraw budget, no pooling, particle counts unbounded.
- Decals popping out of existence: no fade, hard cap without age-out.
- Effects in a different style from the art (photo smoke in a toon game): textures from mixed sources.
- Hit sparks too small to see at gameplay distance: authored up close in an editor, never checked in game.

## Judging against the target

Crop every effect in the target (`pixelriver zoom`) and capture the game at the same framing and the same moment (fire
the shot, trigger the impact, start the rain) with a setup scenario. Measure: effect size as a fraction of frame,
the core's hex value and the falloff colors, number of visible layers, spark and streak counts, rain density
(streaks per 100 px square) and streak length, mist opacity per depth layer. For timing, capture a frame strip
with `pixelriver playtest` and `pixelriver sheet`, then count the frames to peak and to fade-out.

Score 0-10. 10: a VFX lead signs it off beside the target; layers, shape, color and density match, integrated
with soft edges and light. 7: right effects with visible gaps (a missing layer, flat smoke, sparse rain). 4:
present but wrong in a deciding way (single sprites, wrong shape language, telegraphs unreadable, blowout). 0: no
effect where the target has one.

A gap line names the effect, the missing or wrong layer, the measurement and the technique, for example: "Rain:
target shows about 40 lit streaks per 100 px square near the floodlight, game shows 8 uniform ones; add a near
streak layer stretched by velocity and brighten particles inside the light cone, plus ripple decals on the ground."

## Making it in PixelRiver

- **three.js particles**: `THREE.Points` with a custom `ShaderMaterial` for simple sprites (size attenuation,
  per-particle alpha and frame index), or an `InstancedMesh` of camera-facing quads for stretched and lit cards.
  three.quarks is a ready particle system for three.js when the game can take the dependency.
- **Soft particles in three.js**: render the scene depth once (`WebGLRenderTarget` with a `DepthTexture`), pass
  it to the particle shader, compare with `gl_FragCoord.z` after linearizing both, and fade by the formula above.
  Set `depthWrite: false` and sort transparent groups back to front.
- **Blending**: `THREE.AdditiveBlending` for energy; for premultiplied alpha use `premultipliedAlpha: true` with
  `CustomBlending`, `OneFactor` and `OneMinusSrcAlphaFactor`.
- **Decals**: `DecalGeometry` (three/addons/geometries/DecalGeometry.js) for projected impact and scorch decals on
  meshes, pooled to a fixed count with an alpha fade; flat ground decals as quads with `polygonOffset`.
- **Distortion**: a screen-space refraction pass (postprocessing custom `Effect` sampling the input buffer with an
  offset from a normal texture), only around the effect, only for big events.
- **Flash light**: a pooled `PointLight` with intensity curved to 0 over 50-150 ms; keep the pool small (2-4)
  because each live light costs every lit material.
- **Phaser**: `this.add.particles(x, y, key, { lifespan, speed, scale: { start, end, ease }, alpha, blendMode:
  'ADD', frequency, quantity })` with per-property easing; emitter zones for rain; frames from an atlas for
  flipbooks; Phaser 4 filters for glow and bloom in WebGL mode (`enableFilters().filters.internal.addGlow`,
  `Phaser.Actions.AddEffectBloom`: code-art.md section 2).
- **Textures**: `pixelriver image` with the target's effect crop as --ref for spark or smoke sprites on a black
  (additive) or transparent background. Flipbooks up to 16 frames: `pixelriver image --out fx.gif --frames 16` (`--ref
  <still.png>` animates a still), then `pixelriver sprite frames fx.gif --out fx-sheet.png --cols 4` writes an
  even-cell 4x4 sheet and `fx-sheet.json` (separately made stills: `pixelriver sprite frames a.png b.png … --out
  fx-sheet.png`, in order, `--frame-ms N`). `pixelriver sheet` makes
  labelled review sheets with gaps, never a game atlas. Simulate fluid smoke and explosions in Blender (Mantaflow) by
  script (`pixelriver run --app blender`) and render 8x8 flipbooks with a fixed orthographic camera. CC0 particle
  packs (Kenney) suit stylized games.
- **Telegraphs**: a ground mesh in the true hit shape with a shader uniform `progress` 0 to 1 driven by the attack
  timer, so the fill ends on the damage frame by construction.
- **Budget check**: run `pixelriver perf probe` with the heaviest effect stack (all impacts plus weather plus an
  explosion) and keep the frame inside budget; record what worked with `pixelriver wiki learn` and dead ends with
  `pixelriver wiki tried`.
