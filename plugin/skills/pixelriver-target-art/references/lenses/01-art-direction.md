# Art direction and composition lens

Art direction owns what the eye sees first and why: the value map, the palette, the shapes and the order in which a
frame is read. Without it every asset can be good and the scene still reads as noise, with the player lost in it.

## Critical areas of focus

1. **Value structure.** The frame reduces to 3-5 value groups when squinted, with the focal subject at the single
   strongest light-dark contrast. Play plane and background differ by at least 20 L* (CIELAB lightness).
2. **Value range.** No large area at pure black (L* < 5) or pure white (L* > 97) unless the target has it; darkest
   darks and brightest lights sit where the target puts them, within about 5% of frame position.
3. **Color hierarchy.** One dominant hue family covers about 60% of the frame, a secondary about 30%, an accent at
   10% or less. The accent is spent on gameplay meaning (player, threat, pickup, exit), never on set dressing.
4. **Saturation budget.** The top 10-15% of saturation in the frame belongs to interactive things. Backgrounds run
   at 40-70% of the play plane's chroma.
5. **Color script.** Each scene or beat has a stated mood palette (dominant, accent, light temperature), and the
   palettes change on purpose across the game: calm, rising, climax, release.
6. **Shape language.** One primary shape family per faction or zone (round = safe, square = stable, triangle =
   danger). Big forms are designed first and read as a black silhouette at thumbnail size (about 200 px wide).
7. **Focal hierarchy.** The eye lands on a primary, then a secondary, then a tertiary point in the target's order,
   each within 2 seconds. Nothing in the frame competes with the primary in contrast, saturation and detail at once.
8. **Depth layering.** Foreground, play plane, midground, background and sky each separate by at least one of value,
   saturation, temperature, detail density or edge sharpness, with contrast falling with distance.
9. **Detail density and rest.** Busy and quiet areas alternate. Detail clusters around focal points; about 30-40%
   of the frame is low-frequency rest (sky, walls, floor fields).
10. **Edge control.** Hard edges and the highest local contrast at the focal point; soft or lost edges in the
    periphery. Silhouettes of interactives never merge with the background.
11. **Frame-level storytelling.** The single frame says where we are, what the player wants and what threatens
    them, readable in 3 seconds with the HUD hidden.
12. **Consistency across scenes.** Light direction, palette rules, line weight, texel density and stylization level
    match between scenes and asset sources; a generated prop and a hand-built wall look like one team made them.

## Critical techniques

- **Squint test / blur test**: blur the frame about 1% of its width so only big masses remain. The focal point must
  still pop and the masses must match the target's map.
- **Notan**: reduce the frame to two values (threshold at middle gray). The two-value design should be a clear,
  pleasing pattern; if the target's notan and the game's differ, the composition differs.
- **Value grouping**: assign every element to one of 3-5 value bands and keep it there across lighting; a light
  prop in a dark band breaks the read more than any texture fault.
- **60-30-10 palette rule**: dominant, secondary and accent shares by area. Sample both images and compare shares.
- **Saturation reserved for meaning**: desaturate the world so gameplay colors carry; a red barrel that never
  explodes spends the danger color.
- **Complementary accent**: put the player's accent opposite the dominant hue (warm orange against teal night) so it
  separates at any brightness.
- **Color scripting**: a strip of one thumbnail per beat with its palette, made before production, so mood changes
  are planned, not accidental.
- **Atmospheric perspective**: distant layers shift toward the sky color, lose contrast and saturation. Each step back
  loses roughly 15-25% of local contrast.
- **Leading lines**: rails, roads, cables and light edges that point at the focal point or the path forward.
- **Framing devices**: arches, doorways, foreground silhouettes and dark corners that enclose the focal area.
- **Rule of thirds and power points**: the focal subject near a thirds intersection; horizon on a third, not center.
- **Shape rhythm**: repeat a form at varied sizes (big, medium, small at about 1 : 0.6 : 0.3) instead of even spacing.
- **Lost and found edges**: let a silhouette dissolve into shadow on one side and snap sharp on the side that
  matters, so the eye follows the found edge.
- **Detail falloff**: full detail on the play plane, half on the midground, silhouettes only far back.
- **Color temperature contrast**: warm light against cool shadow (or the reverse) gives depth for free.
- **Style guide sheet**: one page with palette swatches (hex), value bands, shape rules, line weight, light
  direction and dos and don'ts, given to every asset maker and every prompt.

## How a lead works

1. Read the target as a whole: write its value map, palette shares, shape families, focal order and layer stack.
2. Thumbnail first: grayscale blockout of the scene at 200 px wide, judged only on masses and focal order.
3. Notan and value check: threshold and band the blockout; fix composition before any color or material.
4. Lay in the palette: dominant, secondary, accent, as flat color on the blockout; check the 60-30-10 shares.
5. Place the focal hierarchy: contrast, saturation and detail stacked on the primary; pull them off competitors.
6. Separate the layers: fog, value and temperature per depth band; check the silhouette of every interactive.
7. Review habits: squint, flip horizontally (fresh eyes on balance), mute color (grayscale), view at thumbnail size
   and at full size, play at speed for 30 seconds, then A/B against the target at the same framing.
8. Lock the style guide and hold every new asset and scene against it; re-check consistency across all scenes side
   by side on one sheet.

## Failure tells

- Everything is mid-gray when squinted: no value plan, lighting and textures set separately.
- The player disappears into the background: same value band and hue as the set; no rim, no accent.
- Rainbow frame: every asset brought its own saturated palette; no saturation budget.
- Accent color on set dressing: danger red on a decoration, so real threats stop reading.
- Even detail everywhere: no rest areas, so nothing is a focal point.
- Horizon or subject dead center, symmetric for no reason: framing never designed.
- Background as sharp and contrasty as the play plane: no atmospheric perspective; the frame looks flat.
- Tangents: edges that just touch (a roof line kissing the frame edge, a head on the horizon line).
- Mixed styles: a photoreal generated prop beside flat-shaded kit; sources never held to one style guide.
- Light from two directions in one scene: assets lit or baked independently.
- Silhouettes that read as blobs at gameplay size: shapes designed close up, never checked small.
- Scene-to-scene palette drift with no story reason: no color script.

## Judging against the target

- Crop with `pixelriver zoom` at the same rects in both images: the focal region, the player plus a margin of one body
  height, one background strip, one foreground strip, and the frame corners.
- Run `pixelriver compare <capture.png> <target.png>` and read its numbers, then measure by hand where they fall
  short: sample hex values of the darkest dark, brightest light, dominant, secondary and accent in each image; convert
  to L* and compare (a gap over 10 L* on a key region is a deciding gap).
- Estimate palette shares as fractions of the frame (dominant, secondary, accent); compare within 10 points.
- Mark the focal order on both (first, second, third landing point); any swap is a deciding gap.
- Squint both (blur and grayscale) side by side; the value maps must match in shape and position.
- Count depth layers and name the separator of each.
- Score 0-10: 10, an art director signs it off beside the target; 7, value map and palette right with visible gaps
  (one layer flat, accent slightly off); 4, present but wrong in a deciding way (focal point loses to the set, wrong
  dominant hue, value map inverted in a region); 0, no value plan or palette relation to the target.
- A gap line names the region (crop rect), the measurement (both hexes or L*, or both shares), the technique that
  closes it (atmospheric perspective on the midground, accent moved to the player's jacket) and the PixelRiver method.

## Making it in PixelRiver

- **Debug views in the browser**: toggle CSS `filter: grayscale(1) blur(4px)` on the game canvas for an instant
  squint test; `filter: grayscale(1) contrast(4)` approximates a notan. In three.js with postprocessing, a
  `HueSaturationEffect({ saturation: -1 })` toggled by a debug key does the same inside the pipeline.
- **Palette as data**: keep the style guide's hex swatches in one module (`palette.ts`) and read every material,
  sprite tint, light color and UI color from it. No inline hex in scene code.
- **Generated assets that match**: pass a target crop as `--ref` to `pixelriver image` and quote the style guide's
  palette and light direction in the prompt; batch a family in one run so it shares a look. Make 3D props with Meshy
  or Tripo via `pixelriver http` from an image made the same way, then hold the result against the style guide.
- **Atmospheric perspective**: three.js `scene.fog = new THREE.FogExp2(skyHorizonColor, density)` or a height-fog
  term via `onBeforeCompile`; in Phaser or canvas, tint far layers toward the sky color (`setTint`) and lower their
  alpha against a sky-colored backdrop.
- **Value control on assets**: adjust albedo in the material (`color` multiplier) or recolor a single sprite's hue
  with a tint rather than regenerating; keep albedo between about 30 and 240 sRGB. A tint is for atmospheric
  perspective or one asset's hue, never to move the frame's mean into its value key: that flattens the frame to mid
  values. Redraw in the ramps instead ([style-recipes.md](../style-recipes.md) item 4).
- **Accent discipline**: give the player and interactives an emissive or rim term (three.js `emissive`, Phaser 4
  `enableFilters().filters.internal.addGlow`) in the accent hue; strip accent hues from dressing textures.
- **Consistency checks**: lay every scene's capture on one sheet with `pixelriver sheet`, and compare each against its
  target with `pixelriver compare`. Record palette and value rules that worked with `pixelriver wiki learn`, failed
  ones with `pixelriver wiki tried`.
- **Does not work in a browser**: offline paint-over passes per frame. Stand-in: paint over a capture once, then
  encode the result as fog, light color, tint and grade values.
