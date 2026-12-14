# Environment art and set dressing lens

Environment art owns every surface the player stands in and looks across: the big forms, the kit they are built
from, the props that dress them and the far layers that close the view. Without it the scene is a gray box with a
character in it, and no light, grade or VFX can hide the missing world.

## Critical areas of focus

1. **Primary forms and proportion**: the 3-5 biggest masses (walls, floor, cliff, structure) match the target's
   silhouette and size as a fraction of frame within about 10%, before any detail exists.
2. **Scale to the player**: doors 2.1-2.4 m, railings 1.0-1.1 m, steps 15-18 cm rise, counters 0.9 m, ceilings 2.7-4 m
   interior; at least one human-scale cue sits within one player height of the player in every framing.
3. **Kit integrity**: modular pieces snap on one grid (0.5, 1, 2, 4 m), seams sit on trims or corners, and no single
   piece reads as a repeat more than twice in one view.
4. **Hero vs filler split**: 1-3 hero assets per view carry unique detail and the best texel density; everything else
   is kit and filler that supports them and never competes in contrast.
5. **Edge and silhouette detail**: every edge that catches light has a bevel (2-10 mm at prop scale, 2-5 cm on
   architecture); long straight skylines are broken by trims, railings, pipes, cables or vents every 1-3 m.
6. **Set dressing clusters**: props sit in purposeful groups of 3-7 (primary, secondary, small-fill), with 60-70% of
   the floor left open; density rises at work spots and thins in walkways.
7. **Ground plane**: the floor has 3+ detail tiers (curbs and edges, mid detail like drains and paint lines, micro
   like cracks, leaves, gravel) and never reads as one flat tiled texture.
8. **Contact and grounding**: every object meets the ground with a seat (sunk 1-5 cm, debris or grass at the base,
   a contact shadow or AO decal); nothing floats or slices cleanly into terrain.
9. **Depth layering**: foreground, play plane, midground, background and sky each have their own detail level; detail
   per square meter drops by about half per layer outward.
10. **Vista simplification**: far layers are silhouettes, cards or low-poly forms with 2-3 values, lit and fogged to
    sit back; they hold the target's skyline shape exactly.
11. **Repetition breakup**: rotation, scale (plus or minus 10-20%), mirroring, variant swaps and decals stop any
    pattern from reading within a 20-30 degree view cone.
12. **Natural placement**: rocks bury 20-40% of their height, foliage clumps at edges and bases (walls, rocks, paths),
    and density gradients follow water, light and foot traffic.

## Critical techniques

- **Blockout first**: build the space from boxes at final metrics, play it and frame the target shot before modeling.
  The detail: lock the camera framing on the blockout; changing proportion later costs ten times as much.
- **Modular kit on a grid**: walls, floors, corners, trims and caps authored to one snap grid with pivots at grid
  corners. The detail: design pieces in sets (straight, inner and outer corner, end cap, transition) so no gap needs
  a one-off.
- **Trim sheets**: one texture of horizontal strips (molding, panel edge, bolt row, pipe) mapped onto many meshes by
  UV. Use for long architectural edges. The detail: model the bevel into the geometry and lay the trim's normal strip
  across it so the highlight lands where the edge is.
- **Kitbashing**: build heroes and variants by combining existing kit and prop parts, intersecting freely. The detail:
  hide intersections with a trim, a decal or a dirt cluster, and vary the silhouette, not just the surface.
- **Hero asset framing**: place the hero on a focal line of the target and give it the strongest silhouette and the
  most unique texture. The detail: filler nearby uses lower contrast and simpler forms so the hero wins at a squint.
- **Silhouette breakup**: add secondary forms (railings, antennae, cables, gutters, broken edges) along skylines and
  roof lines. The detail: vary spacing (not every 1.0 m) so the rhythm reads as built, not generated.
- **Clustering (primary, secondary, tertiary)**: one big anchor prop, 2-3 medium props leaning on it, small props
  filling gaps. The detail: overlap and touch; cluster props share a story (a crate, a tarp over it, tools on top).
- **Scale cues**: doors, stairs, railings, light switches, signs and vehicles placed near the player and in the
  distance. The detail: repeat a known object at two depths so the eye reads distance from its size.
- **Vista cards and impostors**: far forms as alpha-cut planes or 8-16 view impostors. The detail: paint or bake them
  under the scene's own light direction and fog color, or they glow out of the scene.
- **Detail falloff**: geometry and texture detail falls with distance; far mountains get silhouettes, not crevices.
  The detail: keep the edge shape exact while removing interior detail.
- **Decal layering**: cracks, stains, puddles, paint lines and leaks laid over kit. The detail: decals break seams
  and repeats more cheaply than new meshes; place them at seams, bases and corners.
- **Rock and foliage rules**: bury rocks deep, group in odd numbers with one big, two medium, several small; cluster
  foliage at bases. The detail: align rock strata in one direction across a cluster so it reads as one formation.
- **Vertex-color and blend masks on terrain**: paint dirt, moss and wet patches by vertex color or a splat map. The
  detail: follow logic (moss on the shaded, wet side; dirt where feet walk; sand pooled in low spots).
- **Leading lines in the build**: curbs, pipes, cables and floor markings run toward the goal or focal point. The
  detail: environment art carries the composition; agree the lines with level design before dressing.
- **Gameplay-safe dressing**: keep walkable zones clear and collision simple. The detail: dress the edges of the play
  space heavily and the center lightly, so it looks rich and plays clean.

## How a lead works

1. Study the target: list primary forms, the hero assets, the kit pieces it implies and the dressing clusters; mark
   the scale cues and depth layers.
2. Blockout at final metrics; match the target framing with the blockout alone; squint both side by side.
3. Kit plan: list the modular pieces and trims that build 80% of the space; build them once at final quality.
4. Assemble the space from kit; hide seams; check repeats from the gameplay camera, not the editor camera.
5. Heroes next: model or generate the 1-3 hero assets and place them on the target's focal points.
6. Dress in clusters from big to small: anchors, secondary, fill; then ground-plane detail; then decals.
7. Vista: build the far layers as silhouettes and cards, lit and fogged to sit behind the play plane.
8. Breakup pass: rotate, scale, swap variants, add decals wherever a pattern reads.
9. Review habits: squint test (forms and value only), flip horizontal (fresh eyes on balance), gray-material pass
   (does the form read without texture), play-through at speed (does dressing block movement), and an A/B against the
   target crop by crop.

## Failure tells

- Floating props or rocks sitting on terrain like marbles: no burying or contact seat.
- Visible tiling grid on floors and walls: no macro variation, decals or vertex blending.
- One prop copied in a straight row at identical rotation: no variants or jitter.
- Even scatter across the whole floor: dressing placed by area, not by story or use.
- Perfectly sharp 90-degree edges on everything: no bevels, so no highlights catch.
- Doors, steps or railings at the wrong size for the player: no metrics set at blockout.
- A flat horizon or empty sky band where the target has a skyline: vista skipped.
- Background detail as busy as the foreground: no detail falloff, so the player plane does not read.
- Hero asset lost in noise: filler as detailed and contrasty as the hero.
- Unhidden kit seams and z-fighting on overlaps: pieces not on a shared grid or trims missing.
- Foliage as single lollipop plants in open ground: no clumping at bases and edges.
- A clean, empty floor plane between walls: ground plane never got its detail tiers.

## Judging against the target

Crop with `pixelriver zoom` at the same rect from the target and the capture: (a) the hero asset, (b) a skyline or
roof edge, (c) a 1/4-frame patch of ground plane at the player's feet, (d) the densest dressing cluster, (e) the far
background band. Measure: the primary forms' bounding boxes as fractions of frame width and height; the count of props
per cluster; the count of scale cues near the player; whether a repeat is visible in the ground crop; the background's
value range (sample darkest and lightest hex). Score 0-10: 10, an environment lead signs off beside the target (forms,
scale, clusters and vista all match); 7, forms and scale right but dressing or ground detail thin; 4, the space exists
but a deciding element is wrong (scale off, flat ground, no skyline, hero missing); 0, a gray box. A gap line names
the region, the missing element and the technique: "ground at player's feet: one tiled concrete, no curb or drains;
add a curb trim, a drain decal and a vertex-blended dirt mask".

## Making it in PixelRiver

- **Painted vista cards** (side-on and 2.5D games): capture your own backdrop plate (play strip and HUD hidden, wide
  over the section's scroll range), then one `pixelriver image --purpose asset` card per depth layer (sky, far mass,
  falls, cliff, near piers) with transparency, the plate as the composition `--ref` and the target as a style
  reference only: target images never ship, not even cropped or traced. Animate on top (ribbon-shader water over
  painted falls, spray cards, halos on the painted lamps); keep 3D only where light and play touch it. Bake the cards
  off against the 3D backdrop: code-built backdrops rarely reach the target's composition and environment.
- **Blockout**: three.js `BoxGeometry` at real meters (1 unit = 1 m) or Phaser tile rectangles at the target's tile
  size; capture the target framing with a setup scenario and `pixelriver compare` before any art.
- **Kit and heroes in 3D**: Blender by script (`pixelriver run --app blender`) for modular kit on a grid, bevel
  modifier (width 0.02-0.05, 2-3 segments) and export to glTF in a `custom` run's step; Meshy or Tripo image-to-3D
  (the `object-3d` recipe) for heroes and unique props from a concept that used a target crop as reference. Do not
  decimate generated models locally (`pixelriver model check` flags it); pick a lower-poly generation setting instead.
- **CC0 kit and props**: Kenney kits for stylized modular pieces, Poly Haven models and HDRIs, ambientCG textures.
  Rescale every import to meters and seat it on y = 0.
- **Repetition in three.js**: `InstancedMesh` for filler (rocks, crates, grass clumps) with per-instance random yaw,
  scale 0.85-1.15 and variant meshes; `BatchedMesh` when variants differ in geometry. Keep draw calls in budget with
  `pixelriver perf probe`.
- **Decals**: `DecalGeometry` from three/addons for cracks, stains and paint at seams; or alpha-blended planes offset
  1-2 mm with `polygonOffset` to avoid z-fighting.
- **Vista**: alpha-cut planes or a painted backdrop from `pixelriver image` (target crop as --ref) placed at the far
  layer, with `scene.fog` (`Fog` or `FogExp2`) colored from a hex sampled in the target's horizon.
- **2D (Phaser or canvas)**: tilemaps with 3-6 variants per tile and random flips, a separate decal layer, parallax
  layers by `setScrollFactor` (0.1-0.6 for backgrounds), and dressing sprites placed in clusters with depth sorting.
- **Batch making**: one asset family per kit (walls and trims, props, foliage and rocks, vista), on Claude Code
  `/pixelriver:asset-fanout`, elsewhere the host's own agents (pixelriver-build references/orchestration.md).
- **Browser limits**: no runtime foliage painting tools or engine-level HLOD; precompute placement in code (seeded
  random with Poisson-disk spacing) and switch far meshes for cards by distance.
