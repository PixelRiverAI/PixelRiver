# Lighting lens

Lighting owns where light comes from, what it reveals and what it hides: mood, depth, material read and the path
the player follows. Unlit or flat-lit scenes look unfinished however good the assets are, and the player loses
threats in the murk.

## Critical areas of focus

1. **Motivated sources.** Every light has a visible or implied source (sun, moon, lamp, window, screen, fire), and
   its direction, color and falloff agree with that source.
2. **Key direction.** One dominant key per scene, matching the target's direction within about 15 degrees, so form
   shadows fall the same way on every object.
3. **Key-to-fill ratio.** The shadow side sits at the target's ratio: 2:1 (soft, 1 stop), 4:1 (dramatic, 2 stops),
   8:1 or more (noir, 3+ stops). Shadows are never pure black unless the target is.
4. **Rim and separation.** Characters and interactives separate from the background by a rim or backlight on the
   silhouette edge, typically as bright as the key or up to 1 stop brighter on the edge.
5. **Practicals.** Lamps, signs and screens in frame emit (emissive surface) and light their surroundings (a real
   light or a baked pool), with a hot spot and a falloff shape (cone, dome, strip).
6. **Color temperature contrast.** Warm and cool sources oppose on purpose: tungsten 2700-3200 K or sodium 2000-
   2200 K against moonlight or sky fill at 7000-10000 K (rendered blue). One temperature dominates.
7. **Shadow quality.** Direction and softness match the source size; contact shadows under feet and props; ambient
   occlusion in creases and corners; no acne, no peter-panning.
8. **Ambient and bounce.** Shadow color carries the environment (cool sky fill outside, warm bounce off a lit floor),
   not a neutral gray ambient.
9. **Volumetrics.** Shafts, halos and lit fog or rain appear where the target has them, anchored to real sources,
   with density that falls off with distance from the light.
10. **Light for gameplay.** The critical path and interactives sit 1-2 stops brighter than their surroundings or in
    a distinct temperature; enemies are never darker than the background behind them.
11. **Exposure.** Mean scene luminance and contrast range match the target; middle gray lands near 18% after the
    tone curve; highlights roll off instead of clipping in large areas.
12. **Budget.** Shadow casters and dynamic lights fit the frame time: on a mid-range laptop at 60 fps, about one
    shadowed directional plus 2-4 shadowed spots, with the rest baked or unshadowed. A light count is part of every
    lit program: never add, remove or hide a light mid-play (a gap method that adds one names the count it lands
    on); set its intensity to 0, and fake extra practicals with emissive plus a light-pool decal.

## Critical techniques

- **Motivated light**: place each light where a source could be, then cheat its intensity and angle for
  composition, never its direction against the source.
- **Three-point lighting (key, fill, rim)**: key for form, fill to set the ratio, rim to cut the silhouette. In games
  the fill is often the sky or bounce, and the rim is a practical behind the action.
- **Practicals**: emissive geometry plus a matching light (or baked pool). The emissive face and the pool it casts
  must share color and timing (flicker both together).
- **Light linking**: a light affects only chosen objects (a rim light on the hero only). Use it to cheat
  separation without lighting the set.
- **Cookies and gobos**: a texture projected through a spot (window frames, foliage, fan blades) breaks up flat
  pools and implies off-screen geometry. A slow-scrolling cookie gives moving cloud or leaf shadow.
- **IES profiles**: measured angular falloff of a real fixture; gives realistic scallops on walls under lamps.
- **Inverse square falloff**: physical decay (decay = 2) with a finite range; pools then have a bright core and a
  long soft tail rather than a flat disc.
- **Area and strip lights**: large soft sources for windows, signs and screens; softer shadows and broad highlights.
- **Bounce cards and fake bounce**: a dim, unshadowed light under a lit surface, colored like that surface, to fake
  global illumination where none is computed.
- **Pools of light and darkness**: alternate lit and unlit zones along the path; contrast creates depth and rhythm.
- **Light as guidance**: warm or bright light at the exit or objective; the eye and the player go toward light.
- **Silhouette lighting**: backlight a subject against a bright background for drama and instant shape read.
- **Exposure in EV**: know the scene: sunny 15, overcast 12, bright interior 8-9, dim interior 5-7, night street
  3-5, moonlight -2 to 0. Set intensities relative to the scene's EV, then expose to taste.
- **Baked vs dynamic split**: static lights and static geometry bake (lightmaps plus AO); moving lights and
  characters use real-time lights and light probes. Mixed lighting keeps dynamic shadows from the key only.
- **Light probes and environment lighting**: an irradiance probe or image-based light gives dynamic objects the
  ambient and bounce of their location; without one, characters look pasted in.
- **Shadow cascades**: split a directional shadow into 2-4 cascades so near shadows stay sharp and far ones exist.
- **Flicker and pulse**: noise-driven intensity at 0.5-8 Hz with a floor of 60-80% for fire; on-off flicker for
  failing fluorescents; never sine-wave regularity.

## How a lead works

1. Clay pass: override all materials with a neutral gray (albedo about 0.5, roughness 0.7) and turn post off.
2. Value check: with only the key, the squinted frame must show the target's value map and focal point.
3. Key: set direction, color temperature and shadow softness; lock the key-to-fill ratio with the sky or fill.
4. Practicals: add each motivated source with its emissive surface; set falloff, cookies and flicker.
5. Rim and separation: add rims or linked lights for characters and interactives; check silhouettes.
6. Gameplay pass: walk the critical path; brighten or warm what the player must find; check enemy contrast.
7. Bounce, AO and volumetrics: add fake bounce, contact shadows, shafts and halos.
8. Restore materials and color; re-balance temperatures; then hand off to post for exposure and grade.
9. Review habits: squint test, grayscale view, flip horizontally, clay toggle (lighting vs texture faults), play
   the path at speed, A/B against the target at the same framing, check the luminance histogram.

## Failure tells

- Flat, even lighting with gray ambient: only an ambient light plus a weak directional; no key plan.
- Light from nowhere: a pool with no source, or a lamp that lights nothing; sources placed for brightness.
- Pure black shadow sides: no fill or environment light; ratio far beyond the target's.
- Characters pasted on: no light probe or environment map, no contact shadow, no rim.
- Everything the same color temperature: neutral white lights everywhere.
- Shadow acne, striping or floating objects: bias wrong or shadow frustum too large for the map size.
- Blurry, blocky shadows on the play plane: one 1024 map stretched over the whole level.
- Emissive signs that light nothing around them: no matching light or baked pool.
- Volumetric fog everywhere at one density: haze used as a filter, not lit by sources.
- Enemies dark against a dark background: lighting set for mood, never checked for gameplay.
- Regular sine flicker: fire faked with a single oscillator.
- Frame rate drops near lamps: shadow-casting point lights (6 shadow renders each) used as decoration.

## Judging against the target

- Crop with `pixelriver zoom` at the same rects: the player with a body height of margin (key side, shadow side, rim),
  each lit pool with its source, the floor under the player (contact shadow), one shadow region, one bright region.
- Sample hex values in both images: the key-side and shadow-side of the player (ratio in stops = log2 of the
  luminance ratio), the core and the tail of one pool, and the hue of the shadows (cool or warm). Compare the light
  colors' temperatures by hue.
- Count the motivated sources in each image; list missing ones. Note the key direction from shadow angles.
- Use `pixelriver compare <capture.png> <target.png>` for overall brightness and contrast, then the histogram by eye.
- Score 0-10: 10, a lighting lead signs it off beside the target; 7, right key, ratio and sources with visible gaps
  (a weak rim, one missing pool); 4, present but wrong in a deciding way (key from the wrong side, flat ratio,
  wrong dominant temperature, player not separated); 0, default or ambient-only lighting.
- A gap line names the region, both measurements (shadow side 1.2 vs 2.5 stops below key), the technique (rim from
  the floodlight via a linked spot), and how it is made (a SpotLight in code, a baked lightmap, a cookie texture).

## Making it in PixelRiver

- **three.js lights**: since r155, lights are physical: `PointLight` and `SpotLight` intensity in candela (or
  `power` in lumens), `decay = 2`, set a `distance` to cap range. `SpotLight.angle` and `penumbra` (0.3-0.7) shape
  the cone. `RectAreaLight` (after `RectAreaLightUniformsLib.init()`) for windows and signs; it casts no shadows.
- **Cookies**: `spotLight.map = texture` projects a gobo; it requires `castShadow = true`. Scroll the texture's
  `offset` for moving leaf or cloud shadow.
- **IES**: WebGL three.js has no IES lights (the WebGPU renderer has `IESSpotLight`). Stand-in: a cookie texture
  painted from the fixture's falloff, or penumbra and decay tuned against a reference photo.
- **Light linking**: none per object in WebGL three.js. Stand-ins: a fresnel rim term added to the character
  material with `onBeforeCompile`, or a short-range spot placed so it only reaches the character.
- **Ambient and probes**: `scene.environment` from `PMREMGenerator` (an HDRI from Poly Haven or `RoomEnvironment`)
  with `scene.environmentIntensity` for fill; `LightProbe` with `LightProbeGenerator` for per-area ambient.
- **Shadows**: `renderer.shadowMap.type = THREE.PCFShadowMap`, already soft (`PCFSoftShadowMap` is gone from
  three.js), or `VSMShadowMap` for a wide blur; directional map 2048-4096 with the shadow camera fitted tightly to
  the play area and following the player; `shadow.bias` -0.0001 to -0.001 and `shadow.normalBias` 0.01-0.05; the
  `CSM` addon for cascades. Avoid shadowed `PointLight`s.
- **Baking**: bake lightmaps and AO in Blender (Cycles bake to a second UV set) by script with `pixelriver run --app
  blender`; load as `material.lightMap` and `aoMap` with `texture.channel = 1`. Contact shadows for characters:
  a blurred dark decal under the feet if shadow maps are too coarse.
- **Volumetrics**: no froxel fog at web budgets. Stand-ins: additive cone meshes with a fresnel and distance fade
  for shafts, `GodRaysEffect` from postprocessing for a sun or lamp, billboarded halo sprites on lamps, and rain
  particles brightened inside light cones.
- **Phaser**: `this.lights.enable().setAmbientColor(...)`, `this.lights.addLight(x, y, radius, color, intensity)`,
  sprites with normal maps and `setLighting(true)` (default cap 10 lights, `render.maxLights`). Canvas 2D: a darkness
  layer with radial gradients composited `multiply`, and glows with `lighter`.
- **Measure and log**: check frame time with `pixelriver perf probe` after adding lights; record lighting recipes that
  worked with `pixelriver wiki learn` and failed ones with `pixelriver wiki tried`.
