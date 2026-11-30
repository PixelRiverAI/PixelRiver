# Materials and texturing lens

Materials own how every surface answers light: its base color, how rough or polished it is, whether it is metal, and
the history written on it. Without them, correct forms and lighting still read as plastic toys, because light has
nothing true to respond to.

## Critical areas of focus

1. **Albedo in range**: non-metal base colors sit between sRGB 30-50 (darkest, like charcoal or tarmac) and 240
   (fresh snow); nothing at pure 0 or 255. Most dielectrics land in 50-200.
2. **Metal albedo**: metals use their measured reflectance as base color, sRGB 180-255 (iron about 198, aluminum 245,
   gold 255/226/155, copper 250/208/192), never dark; dark metal comes from roughness and dirt, not albedo.
3. **Metalness discipline**: metalness is 0 or 1; gray values only on transition pixels or under a dirt or paint layer
   that covers metal. Rust, paint and grime on metal are non-metal (0).
4. **Roughness storytelling**: roughness varies across every surface (0.1-0.3 polished or wet, 0.4-0.6 worn, 0.7-0.95
   dusty, chalky, rough); touched and worn areas go smoother, dust and dirt go rougher.
5. **Material separation**: neighboring materials (cloth, leather, metal, paint, concrete) differ in at least two of
   value, hue, roughness, or normal frequency, so they read apart under any light.
6. **Tiling breakup**: no tiling texture repeats visibly at the gameplay camera; macro variation exists at 4-10x the
   tile size and detail at 4-8x finer.
7. **Wear that follows form**: edge wear sits on convex edges, grime and AO in cavities and toward the ground, streaks
   run down from sources (bolts, sills, vents) in the direction of gravity.
8. **Decals and graphic marks**: stencils, warning stripes, signs, leaks and scorch marks place story and scale on
   the surfaces the target shows them on.
9. **Wetness**: wet surfaces darken albedo by 20-50% (porous) or barely (sealed), drop roughness to 0.05-0.2, flatten
   the normal on water-filled cavities, and puddles act as mirrors.
10. **Texel density**: one density across props at the gameplay camera (for example 512 px/m third person, 1024 px/m
    first person, 128-256 px/m top-down), within a factor of 2; heroes may go up one step.
11. **Texture budgets**: total GPU texture memory fits the target device (about 256-512 MB desktop browser, 128 MB
    mobile); maps compressed and sized to screen coverage.
12. **Normal map honesty**: normal detail matches the albedo and roughness (a bolt in the normal has a bolt in AO and
    roughness); strength reads but never looks embossed.

## Critical techniques

- **Measured PBR charts**: base color, roughness and F0 from measured values (DONTNOD or Physically Based charts).
  The detail: author in sRGB, and check the albedo values with a picker before any lighting judgment.
- **Roughness as the main storyteller**: paint use, wear, polish and dirt into roughness first, color second. The
  detail: a smoother path where hands and feet touch reads instantly under any specular light.
- **Trim sheets**: a sheet of strips (edges, panels, bolts, grates) shared by many meshes. The detail: one 2K trim at
  consistent density textures a whole kit; pair it with a tiling base material for wall fills.
- **Macro variation**: a low-frequency noise or painted mask (4-10x the base tile) multiplies albedo by 0.85-1.1
  and shifts roughness by plus or minus 0.1. The detail: sample it in world space so it continues across meshes.
- **Detail maps**: a second fine normal or roughness map tiled 4-8x for close range, faded out with distance. The
  detail: keeps a 1K base sharp up close without a 4K texture.
- **Texture bombing / stochastic tiling**: random offset and rotation per cell, or hex-tile blending, to kill grid
  repeats. The detail: blend cells by height or histogram, not linearly, or contrast washes out.
- **Vertex painting and height blending**: blend two or three materials (clean, dirty, mossy) by vertex color, with
  the transition driven by a height map so dirt fills grout first. The detail: a sharp, height-biased edge looks real;
  a linear fade looks like fog.
- **Curvature-driven edge wear**: a baked curvature map (convex positive) thresholded through a noise mask exposes
  base metal or lighter paint on edges. The detail: break the mask with a grunge texture so wear is chipped, not an
  even outline.
- **AO and cavity grime**: baked ambient occlusion and cavity masks drive dirt in crevices and at bases. The detail:
  add a world-space vertical gradient (darker and rougher toward the ground for the bottom 0.3-1 m).
- **Directional streaks**: rust, water and soot streaks under sources, aligned to gravity. The detail: 1-3 streaks at
  a source with varied length read as history; uniform streaks read as a pattern.
- **Decals with channel masks**: decals that write only albedo and roughness (paint) or only normal (cracks). The
  detail: use deferred-style decal blending so a painted stripe takes the underlying normal and wear.
- **Layered materials**: base (metal), coat (paint), wear (edge mask), grime (cavity and gradient), wet (top). The
  detail: build in this order so each layer reveals the one below by a mask.
- **Wetness shader**: darken albedo by porosity, lower roughness, raise specular reflection, ripple normals in
  puddles. The detail: porosity comes from the original roughness, so rough surfaces darken most.
- **Parallax occlusion or relief**: height-driven UV offset for bricks and cobbles at grazing angles. The detail: use
  sparingly on ground near the camera, with 8-32 steps; flat on distant surfaces.
- **Texel density checks**: a checker material across the scene at the gameplay camera. The detail: neighboring props
  with clearly different checker sizes are the bug, not the texture.
- **Compression by channel**: pack AO, roughness, metalness into one ORM map (R, G, B); compress albedo and ORM as
  BC1/BC7 or ASTC through KTX2, normals as BC5. The detail: never pack the normal map with other data.

## How a lead works

1. Sample the target: pick 6-10 surfaces, read their albedo hex in the lit area, and note each one's roughness read
   (sharp highlight, broad sheen, matte) and whether it is metal.
2. Set base materials from measured charts; validate albedo values in a neutral, flat-lit test scene.
3. Set texel density and the texture budget per asset class before making maps.
4. Roughness pass on everything: variation and use before color.
5. Wear, grime and gradient layers by curvature, AO and height masks.
6. Tiling breakup: macro variation, detail maps, vertex blends, decals.
7. Scene-specific state: wetness, dust, snow, scorch.
8. Review habits: check in a neutral gray HDRI and in the scene light; desaturate to check value separation; sweep a
   light across the surface to see roughness variation; view at gameplay distance, not the material preview sphere;
   A/B crops against the target.

## Failure tells

- Plastic look on everything: one roughness value across a whole material.
- Pure black shadows inside materials or blown-white surfaces: albedo outside the 30-240 range.
- Dark, desaturated metal that looks like painted plastic: metal albedo set low or metalness at 0.5.
- A visible grid on large floors and walls: tiling with no macro variation or bombing.
- Even outline of light wear around every edge: curvature used without a breakup mask.
- Grime that floats mid-wall: dirt not tied to cavities, ground or sources.
- Embossed look: normal map too strong or not matching albedo and AO.
- Blurry props next to sharp props: texel density mismatch.
- Rain scene with dry-looking ground: no wetness response (roughness not lowered, no reflections).
- Rust or paint that shines like metal: metalness left at 1 under non-metal layers.
- Banding or blocky artifacts in gradients: wrong compression format or 8-bit normal maps compressed as color.
- Same decal repeated at identical size and angle: decal placement with no variation.

## Judging against the target

Crop with `pixelriver zoom` the same rect from target and capture: (a) the hero asset's main surface, (b) a large
tiling surface (floor or wall) covering about 1/4 frame, (c) an edge where two materials meet, (d) a surface catching
a highlight. Measure: albedo hex in a lit, unshadowed patch of each (within 10-15% of the target value), the
highlight's size and sharpness (roughness read), how many repeats show in the tiling crop (target: none visible),
whether wear and grime sit where the target puts them, and blur differences between neighboring props (texel density).
Score 0-10: 10, a materials lead signs it off beside the target; 7, values and roughness right with thin wear or a
visible tile; 4, materials exist but read wrong in a deciding way (plastic, wrong metal, visible grid, dry in rain);
0, flat colors or default gray. A gap line names the surface, the wrong property with its value, and the fix: "dam
concrete albedo
#9a9a9a vs target #6d6a63, uniform roughness 0.5; darken and warm the albedo, add a vertical grime gradient and
roughness 0.3 on wet streaks".

## Making it in PixelRiver

- **three.js**: `MeshStandardMaterial` (or `MeshPhysicalMaterial` for clearcoat on cars and wet varnish) with
  `map`, `roughnessMap`, `metalnessMap` and `aoMap` from one packed ORM texture (G roughness, B metalness, R AO);
  set `map.colorSpace = SRGBColorSpace` and keep data maps linear. Always set `scene.environment` from a Poly Haven
  HDRI via `PMREMGenerator`; without it metals render black.
- **Macro variation and detail maps**: extend the material with `onBeforeCompile` (or TSL node materials on
  WebGPURenderer) to multiply albedo and offset roughness by a world-space noise texture and add a fine detail normal
  faded by camera distance.
- **Vertex blending**: geometry color attribute as the blend mask between two material sets in a custom shader, with a
  height map biasing the transition.
- **Decals**: `DecalGeometry` from three/addons with a material that has `polygonOffset` and `transparent`; for
  roughness-only decals, use a custom shader.
- **Wetness**: lower `roughness` per material and darken `color` by porosity, plus a puddle mask; reflections from
  `scene.environment` or a `Reflector` plane for big puddles. Screen-space reflections from the postprocessing library
  cost a lot; budget them with `pixelriver perf probe`.
- **Sources**: ambientCG and Poly Haven CC0 PBR sets (pick 1K-2K, check albedo values before use); `pixelriver image`
  with a target surface crop as --ref for unique albedo and decal sheets (generate albedo only, then derive roughness
  by hand-tuned levels, never trust a generated image as a roughness map); Blender by script
  (`pixelriver run --app blender`) to bake curvature, AO and trim sheets.
- **Generated models**: Meshy or Tripo textures arrive baked; keep their full maps (`pixelriver model check` warns
  when maps are cut). Add wear and grime with decals or a shader layer rather than repainting the bake.
- **Budgets**: KTX2 with Basis Universal (`KTX2Loader`) gives GPU compression in the browser; 2K for heroes, 1K for
  props, 512 for small fill, mipmaps on. Confirm texture memory with `pixelriver perf probe`.
- **2D (Phaser or canvas)**: no PBR; paint the material read into sprites (highlight shapes for roughness, edge
  wear, gradients toward the ground) and use Phaser's light pipeline with normal maps only where the target shows
  moving lights.
- **Browser limits**: no virtual texturing or runtime material layering of engine scale; bake layers offline in
  Blender where possible and keep shader layers to 2-3 per material.
