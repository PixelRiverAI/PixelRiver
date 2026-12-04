# Moody Dithered Pixel: the style recipe

The recipe a lead starts from for the `moody-pixel` style (`pixelriver styles show moody-pixel`): dark pixel art where
one ordered (Bayer 4x4) dither carries the fog, the glow of every light, every shadow and the darkening at the frame's
edges. Two independent studio runs reached the style's quality bar by following these rules; every number below is
one they measured. Read it with [pixel-kit.md](../pixel-kit.md) (the method and the kit, `pixelriver pixel add`) and
[pixel-studio.md](../pixel-studio.md) (the process). It works for any scene: side view or top-down, indoor or
outdoor, warm or cold light (section 10).

Where this recipe and [pixel-art.md](../pixel-art.md) differ (its 640x360 default, light as 2-4 hard bands, dither for
flat fills only), this recipe wins for this style. The crisp rules stay: one grid, whole-number scale, no blur, 1-bit
alpha, palette only except additive light, no dither on sprite bodies, outlines, UI or text.

**The look in one paragraph.** A low-key palette of dark ramps in small, hue-shifted steps. Light is ADDED: each
lamp, fire or cold glow is a smooth field of dots that thins through 1/16 dots far from its source and lies over sky,
stone and fog alike. Fog drifts in sparse dotted layers behind the play band, a wisp of it crosses the bottom of the
frame, and every far layer has a mist stripe and a foot that melts into the haze. Masonry dissolves into a dithered
dark core; cast shadows are dithered. The edges of the frame carry the heaviest dither of all, because a vignette
steps the whole rim down over patterned content. About 9-17% of the frame's pixels sit in an ordered pattern.

## Contents

1. Resolution
2. The palette
3. Light: presets by light type
4. The fog stack
5. The vignette
6. Terrain: the dark core and cast shadows
7. The edge rule
8. Per-item dither targets
9. What to measure, and the common pitfalls
10. Any scene
11. What goes on art/direction.md

## 1. Resolution

- **320x180 by default** (shown at an integer scale: 4x on a 1280x720 window, 6x on 1920x1080). Characters about
  24-34 px tall; tiles 16 px. Every number in this recipe is for 320x180.
- **640x360 for finer detail** (small text, many small props, a busy top-down map). Double every radius, height,
  row count and px offset (a lamp's outer glow r 60, fog layers h 32-36; the vignette seam stays 3 px: the kit draws
  it at any size). Shares and targets stay the same; `loopHitch` scales its pixel cap by the frame's area.
- One grid for everything: no mixed pixel sizes, no rotation or scaling of finished art, no smooth gradients.

## 2. The palette

1. **Dark named ramps, one per material and per light, each with a role** (`ink`, `sky`, `haze`, `stone`, `wall`,
   `foliage`, `wood`, `light`, each character's ramps, one or two accents). 5-8 colours each, dark to light.
2. **Small, even, hue-shifted steps**: neighbouring colours 6-14 luminance units apart, so a dither between two of
   them reads as a blend and every remap moves one step at a time. Shadows drift toward the ambient hue (night:
   blue-violet; dusk: blue; a firelit interior: warm brown-violet), highlights toward the key light's hue,
   saturation peaks in the middle steps. A ramp that only changes value looks dead.
3. **Depth in every ramp that reaches the frame's edge.** The vignette takes the corners 2 steps down, so any ramp
   that appears near an edge needs at least 5 steps and content drawn on steps 2 and up (section 7).
4. **Link ramps** so shadow and light cross hues: `createPalette(def, { shadow: 'ink' })`, per ramp `{ shadow, light }`.
   `shadow` and `light` name a colour: `'ink'` for a one-colour ramp, `'ink0'` (its darkest) for a ramp.
5. **A separate additive light colour per light family, not in the palette as a placed colour.** Light is added
   to whatever lies under it, so its colours are DIM: the dark end of the light's hue. Fire: dim about `#3d160c`,
   mid `#5c280e`, hot `#8c5a1e` (`K.ADDITIVE.fire`); cold: `#141838`, `#242856`, `#38407a` (`K.ADDITIVE.cold`).
   Tune them on your darkest air: a dot over the sky must read as light, not as a bright speck. The Light ramp of
   `art/direction.md` (flames, lit glass: `#8A3E1E #E07A2B #FFB54A #FFE8A8`) is PLACED colours, never the additive row:
   adding `#FFB54A` over anything turns it near-white. Write the dim additive row beside it, or pick the remap model
   (section 3).
6. Background ramps sit darker and lower in contrast than the play terrain; characters are the brightest and most
   saturated thing on screen (the hero a step above the walls behind it, with one saturated accent).
   **Hero saturation by the readability hierarchy:** the hero's accents at least as saturated as anything else on
   screen, bright and saturated in the same steps, a step above the picture's sample where its pixels are softer;
   never the picture's soft pixels. This style's default: about 60 saturated pixels on the hero's body without a
   carried light (the reference frames' hero shows 64), counted by `pixelriver pixel stats <frame.png> --item
   hero=<x,y,w,h>` (`saturated`).

7. **The value key** (`pixelriver styles show moody-pixel`): mean luminance 18-36, at least 75% of pixels under
   luminance 40, the bottom third at most 24, at least 90 colours in a code-drawn frame. Where the dark sits matters
   as much as the mean: the reference frames' thirds run about 23 / 37 / 12 (the lower frame near-black with sparse
   brick ghosts, the play band lit only on cap stones, lights and the hero). Aim at 20-24 ramps, about 120-150 colours (the reference
   frames hold 133-147); the floor is for a whole gameplay frame, never a small sample or one family. Image models drift
   bright (generated targets came out as lit twilight at mean luminance 66-80), so `pixelriver pixel stats` checks
   every gameplay target frame and frame against it; a short anchor list on `art/direction.md` seeds these ramps,
   never caps them. It is the night key: a daylight or lit-interior state (section 10), or a target the user chose at
   its own level, records its own `- Value key (<state>): …` line under the Palette's Key and is checked with
   `--key <state>` (`gameplay` replaces the style's key).

Check with `pal.swatch(6)` and `pal.warnings`; sample ramps from the target frame with `K.suggestRamps`.

## 3. Light: presets by light type

Every light is **unbanded**: level = round(core · (1 - d)^falloff) with every level from 1 to core kept, the dots
anchored at the light's centre, drawn the same over sky, masonry, foliage and fog, and never on a sprite. **No flat
light, no baked light pools on masonry**: the glow's own dots are the light on the stone. Use
`K.lightGlows(type, x, y, colors, { flicker, name })` in the scene's `glows`. Two light models:

- **Additive (the default):** each dot adds the light's dim colours to what lies under it, into one light image that
  every sprite is cut out of (`composeFrame` does this). Stacked layers of one light sit on their own grid offsets, or
  their dots coincide.
- **Remap, on the palette:** for a palette whose Light ramp is bright and whose air is cold (amber dots over blue fog
  and sky: an added dim amber reads pink-grey there, because adding cannot take the blue away). Each dot steps the
  pixel under it to the Light ramp by how bright that pixel is: over dark air and stone the field's dots become the
  Light ramp's step 0, the dense layer's step 1; over lighter colours one step more; the heart steps 1 -> 2 -> 3.
  Build one map per layer, e.g. `const field = (i: number, n: string) => (n.startsWith('ember') ? undefined : pal.lum(i) < 40 ? 'ember0' : 'ember1')`,
  and `K.lightGlows(type, x, y, null, { maps: [field, dense, heart], name })`: the layers sit on ONE grid (remap layers
  nest there; on offset grids they interleave into 2 px dashes), `composeFrame` bakes them before props and sprites
  (never on a sprite), and every pixel stays on the palette. A fringe that reads too orange next to the target's tan:
  one light-only colour for the field over mid colours, kept out of every asset. Measure it with
  `K.frameLight(scene, camX, t, { remap: true, only: [name] })`. Write the model and its maps on the direction page.

**The light budget comes first** (`K.lightBudget(scene, camX, t)`; `pixel stats` reads the warm share of a saved
frame). This style's default: a few warm lights, at most 4 in view with any carried light (the reference frames show
2-3: copy a picture's lights one-for-one and the frame drowns), and warm-lit pixels (R > B + 30, luminance > 45) at
most 2.6% of the frame (the reference 1.5-2.4%). A game that needs more light writes its own on the direction,
`- Light budget: at most <n> warm lights in view · warm-lit at most <p>% of the frame`, which replaces the default. **The budget beats every per-light number below:** merge or drop lights, or thin them; never raise
a core to reach a dot count. **Halos round, never boxy:** a light's outer layer holds at most 3/16 at half its radius
(every preset does); a denser small field (a candle r 8 at core 16) ends in an edge, and on the 2 px dot grid that
edge is a dotted box. Make a small light smaller, not denser.

| type (`K.LIGHTS`) | layers (r, core, falloff; tone 0 dim / 1 mid / 2 hot) | its reach on its own light layer (within the budget) |
|---|---|---|
| `lamp`: post lamp, street light, bracket lantern | r 30 core 9 f 1.4 (dim, flicker ±1.5); r 14 core 8 f 1.6 (mid); r 5 core 9 f 1.4 (hot) | **≥ 380 dots within r 26**; lit share by 2 px ring about 45-55% at r ≤ 6, 30% at 8-12, 20% at 12-16, 14-17% at 16-20, 5-9% at 20-26 |
| `fireLarge`: brazier, hearth, bonfire, big carved lamp | r 24 core 9 f 1.4; r 9 core 8 f 1.6 | ≥ 120 dots, reaching r ≥ 17 |
| `fireSmall`: torch, small carved lamp, glowing pot | r 18 core 9 f 1.4; r 7 core 8 f 1.6 | ≥ 120 dots (its 1/16 dots end near r 15.7) |
| `candle`: candle, sconce | r 12 core 7 f 1.6; r 3 core 12 f 1.2 | about 40-50 dots |
| `lantern`: carried by a character | faint field r 30 core 6 f 1.4; ring r 9 at 6/16 to r 4.5, then 3/16; core r 4 solid to 0.6 r, then 8/16; floor pool ellipse rx 13 ry 3 at 6/16 then 3/16, on the floor under it | **≥ 170 dots within r 26**; the field visibly reaches r 20-26 at 3-10% |
| `cold`: spirit, crystal, magic orb, cold window | r 15 core 9 f 1.4; r 6 core 8 f 1.5, in the cold additive colours | an additive ring, never a sky-only remap |
| `beacon`: a mechanic light that reveals the level around it (a reveal lantern, a lighthouse, a big spell) | field r 136 core 3 f 0.9 (flicker ±2); dense r 62 core 8 f 1.5 (±1); heart r 8 core 12 f 1.2 | about 2,900 dots within r 60, dots to r98 ≈ 115 (the preset's own numbers, not yet a studio run's) |

Every target counts the light ALONE on its own layer (`frameLight(scene, camX, t, { only: [name] })`, nothing cut out
of it); a lit body cut out (`cut: true`) takes its own area off: `fireSmall` gives 153 dots alone and about 110 with a
9 x 7 carved pumpkin cut, `candle` 48 and 25, `lamp` 457 and 400. For a light over 60 px fit the ring profile to the
target (`lightStats(...).profile`) and start from `beacon`.

- **Flicker:** move the radius (the lamp's outer ±1.5 px, the others ±1) and nothing else, on cycles that divide the
  loop. Never reshuffle the pattern.
- **A carried light that sways** keeps its dots still: `lightGlows(..., { anchor: [restX, restY] })` (anchored at the
  moving centre, one lantern's 1 px sway moves about 4,000 px per clip step, a loop hitch by itself).
- **Particles:** embers and motes step down a ramp with age and drop out through the dither; a glowing one may carry a
  tiny glow (r ≤ 4).
- **When a reach is missed** (and the budget allows it), change the numbers and write the departure down: a lamp whose centre is cut by its
  own cage needed r 32 / falloff 1.3; a lantern over very dark air needed its field core raised. Thin the field's
  1/16 dots within 4 px of the hero's silhouette if the hero stops reading first.
- **Daylight or a lit interior:** the key light is a colour map on the palette (`pal.litMap`: rims and bounce), and
  only point lights (lamps, fires, magic) are additive. Keep 1-3 additive sources per frame.

## 4. The fog stack

| element | how (`K.fogStack(pal, { color, wispColor })`, or each helper) | numbers |
|---|---|---|
| two drifting fog layers behind the terrain | `K.fogLayer`: fbm thickness (cell 64) times a sin row profile, **raw levels 1..max/16** (1-2/16 are lone dots on alternating rows: that is the look) | h 16-18, max 4 and 3, parallax 0.18 and 0.32, drift 3-5 px/s, at about 62% and 78% of the frame height |
| one front wisp over the bottom of the play band | `K.frontWisp`: in the scene's `front` list (after sprites and light, over the terrain and pits), its foot reaching the frame's bottom edge | h 20-22, max 4, parallax 1.15, drift about 8; dots stay below the characters' feet |
| a mist stripe on every far and mid layer | `K.mistStripe(buf, y0, y1, colour, peak)`, or `{ map }` to step each hit one colour toward the haze | 20-28 rows, triangular 1 → 5-6/16 → 1, over the layer's detail too |
| a foot fade at every layer foot | `K.footFade(buf, y0, y1, target, { ramp })`: one adjacent colour at a time, all 16 levels, never flat | 20-26 rows |
| optional beams | `K.shafts`, shimmered by a dither offset every few frames | 2-3 shafts at ≤ 3/16 |

- **Fog colour:** one ramp step above what it lies over (a dot darker than its background reads as a speck).
- **Fog lies over everything:** masonry, roofs, crowns, the terrain, dithered seams. Never filter it to flat runs and
  never despeckle it.
- **Target:** ≥ 900 fog-layer pixels in a 320 px view, IN TOTAL over the stack's layers (`fogStack`'s defaults give
  about 370 for fog-1, 380 for fog-2 and 450 for the wisp; the stripes on top of that); the fog band region ≥ 10% kit /
  ≥ 20% rel. In a looping clip, move fog out and back (1 px per frame step) so the loop closes without a jump, and give
  each moving layer its own steps: a 1 px move of a dotted layer changes about twice its dots, so two layers moving on
  the same step can pass `loopHitch`'s 3,500 px.
- **Sky:** a dithered ramp whose seams wander (`K.ditherField`), not horizontal stripes; fog and beams cross it. Its
  heavy dither sits in the top strip, where it meets the rim; open sky inside the rim zone stays calm (≤ 10% kit).

## 5. The vignette

`vignette: { strength: 1 }` in `composeFrame` (or `K.vignette(img, { pal })`), drawn **last, on all four edges, over
everything**: the rim zone (t1 0.86, t2 1.00, A 0.8, B 0.9; a third of the frame, about 19,300 px at 320x180) one
ramp step down, the corners two, every zone edge a **3 px ordered seam at 12/8/4**, over masonry, light and fog too.
The heavy style's mode is `'guard'`: a pixel never steps into ink and never further than the lowest same-ramp step
around it, so a two-colour pattern stays two colours. Exclude only sprites, if anything (`keepSprites: true`).
Framing silhouettes (front rubble, a branch) keep at least +8 luminance against the air just outside them: put that
air at least 3 steps above its ramp's bottom.

## 6. Terrain: the dark core and cast shadows

- **Dark core:** masonry dissolves toward the ramp's bottom with ordered dither away from the light: below the second
  course, inward from exposed faces, on pillar shafts away from the light, at wall feet.
  `K.terrain` does it (`theme.dissolve: { start: 8, rows: 12, max: 1.5, floor: 0.25 }`, and on its back walls
  `theme.backDissolve: { start: 4, rows: 10, max: 1.5, floor: 1.75 }`, which puts a tower in the wall band); for
  hand-built masonry use `K.darkCore(buf, amount, { ramp, floor })`. The deepest core is a sparse pattern of the ramp's
  two darkest colours (floor 0.25), never flat ink. Rims, cap stones and mortar keep their colours.
- **Whole units into the dark core:** `K.masonry(buf, rectOrMask, { ramp, unit })` fills any wall, floor mass, cliff
  or building (`unit` brick, stone or block; `bond` random, running or stack) under a crisp lit cap course, each unit
  sinking a step at a time from its exposed faces into near-black, a few kept a step lighter, ordered ghosts deep in
  the mass. **Masonry survives:** `K.masonryBands(frame, { x, y: <the first row under the cap>, w, h })`, unit pixels
  per 10-row band: the first ≥ 80%, rows 10-39 45-72%, row 40 on 15-50% (the reference frames 81-96 / 48-68 / 16-47%).
- **Brick by brick, low in the frame:** `theme.dissolve: { bricks: true }` (hand-built: `darkCore(..., { bricks })`
  with `K.blocks`' `blockIds`) steps whole bricks down, so the core thins into near-black as crisp brick ghosts
  instead of a per-pixel lattice: use it for the lower frame and the pillar shafts (the interior's dither budget).
- **Where the core meets the rim zone:** `darkCore`'s `floor` counts positions in its `ramp` list, while `edgeLift`
  and the guard vignette count steps of each colour's own palette ramp. A core walked across ramps (`night0`,
  `night1`, then `stone0` ...) is lifted by `edgeLift` into `night2`/`night3` (the cliff reads as lit blue bricks):
  in the rim zone keep the core in one ramp at step 2 or more, or pass its colours to `edgeLift`'s `skip`.
- **Cast shadows on back walls** (`K.castShadow`, the heavy style's `classic` profile): 2 steps to ds 3; then 1 step
  plus a second on a pattern at round((12 - ds) · 1.7)/16 to ds 6; then 1 step on that pattern to ds 11.
- **Targets:** terrain body at most 15% kit / 23% rel (a brick dissolve holds almost none); walls 8-23% / 19-33%. Cap rows may read as "speckle" up to
  about 10% (tufts and glow dots on them): that is the look.

## 7. The edge rule

The frame's edges hold the most dither: the rim zone runs 20-37% kit against 3-8% inside it, at least 3 times the
interior's share (`rimStats` gates both: the reference frames' interiors hold 3.8-6.9%, ratios 4.3-5.9). Two things make it:
patterned CONTENT at the edges, and the vignette stepping it down. The vignette cannot pattern a flat colour, and a
pattern between a ramp's two darkest colours either collapses (a plain step) or cannot darken (guard). So:

- **In the corners, along the top and down the sides, every dithered transition uses colours at ramp step 2 or
  higher.** The darkening at the edge comes from the vignette, not from dark content. `K.edgeLift(buf, { at })` lifts
  a layer's rim-zone patterns to step ≥ 2; `K.rimStats(layer or frame, { pal }).atRisk` counts what is left: read it
  per layer, or on the frame composed with `vignette: false` (on a vignetted frame it also counts what the vignette
  itself stepped down).
- **Short ramps at the edge:** a ramp of 3-4 steps (a locked palette's fog) cannot hold a pattern at step ≥ 2 under a
  2-step corner, the guard vignette cannot darken its step-0/1 patterns, and `edgeLift` skips it (`atRisk.short` counts
  these pixels). Give that ramp more steps, or bake the edge's darkening into the content by hand (draw the rim zone's
  part one step down inside the ramp). The same holds where ink is step 0 of the ramp: in a 2-step corner step-2
  content lands on ink, so lift sparse corner content one step more.
- **The bottom strip may sit at the edge floor (about 9-10%) over near-black**: the front wisp's dots and sparse
  brick ghosts. The rule above does not reach it: never lift a floor band to step 2 for it (give `edgeLift` a `zones`
  map cleared below the walk). The reference frames meet their rim through the sky at the top and right.
- **Flat near-black only where a real silhouette is** (front rubble, a branch); give even those an ordered top band
  or stipple. No solid ink floor band under the walk: near-black with brick ghosts, not flat ink.
- Typical edge content: the sky's top rows a wandering field at steps 2-4; lit cloud wisps across the top corners;
  walls and the walk dissolving toward the frame edge (floored at step 2); mist stripes and fog run to the frame's
  edge; the front wisp densest along the bottom.
- **Trade, do not add:** the edge pass pushes the whole frame toward its 17% ceiling. Thin the interior (narrower sky
  transitions, a lower mist peak, sparser core) as the edges fill. Both runs' edge passes landed at 16.4-18.6%.
- An **edge pass is a standard step before close** ([pixel-studio.md](../pixel-studio.md)): measure every corner
  and strip, fix by owner.

## 8. Per-item dither targets

Measured on the composed frame with one `ditherStats(frame, undefined, { pal })` and `ditherIn(stats, rect)`; kit =
`share` (the ordered count), rel = `relaxedShare` (texture-tolerant). `K.MOODY_TARGETS` holds them as shares, and
`pixelriver pixel stats <frame.png> --style moody-pixel` reports a saved frame (whole frame, rim zone, interior and
ratio, corners, strips, the value by thirds) against them, `--rect x,y,w,h` one item.

| item | kit | rel |
|---|---|---|
| top strip (the sky meeting the rim; `rimStats`) | ≥ 18% | |
| open sky inside the rim zone | ≤ 10% | |
| **interior** (inside the rim zone; `rimStats`) | **3-8%, the rim ≥ 3x it** | |
| moon or sun + halo | 15-25% | 25-36% |
| clouds | 5-9% | 8-13% |
| fog band | ≥ 10% | ≥ 20% |
| far layer (town, ridge, forest) | 8-9% | 16-18% |
| wall / tower | 8-23% | 19-33% |
| terrain body | ≤ 15% | ≤ 23% |
| each light box (r ≤ the light's radius) | 8-10% | 17-23% |
| rim zone (`rimStats`) | 20-37% | 36-54% (≥ 35) |
| each corner (15% x 20% of the frame) | ≥ 12% (aim 15) | |
| each edge strip (top / bottom 20 rows, sides 24 px) | ≥ 9% (the bottom may sit there over near-black) | |
| **whole frame** | **9-17%** | **17-29%** |

Plus: lamp ≥ 380 dots within r 26, lantern ≥ 170, each fire ≥ 120 (`lightStats` on the light layer, the light alone),
inside the light budget (section 3), which wins; the masonry bands under a cap (section 6);
≥ 900 fog px per 320 px of view over all the fog layers. An item's rect on the composed frame mixes every layer under
it (the terrain body's open cells hold the background's fog): to know one owner's share, measure the same rect on the
frame composed without that layer too. **Speckle is information, never a gate:** a finished frame shows about 2-4% (the reference's
frames 2.0-2.9%, both runs' finished frames 4.0-4.4%) and 8-10% inside a light box.

**A target frame from the creator** (their own picture, or any frame not drawn to this recipe): measure it first,
`pixelriver pixel stats <picture> --height auto --style moody-pixel` (a JPEG or a lossy WebP is read too, but its
dither lines are information: compression changes single pixels, so ask for the picture as PNG before holding it to
the band; a generated picture with no steady grid: add `--palette pixelriver/wiki/art/direction.md`, which samples it
at the game's rows and snaps it to the game's colours, and that is the target's number). `--height auto` resamples to the art's own grid; leave it out for a picture at its own size, and never
give a fixed row count such as 180 to a picture drawn on another grid (a 384x216 capture resampled to 180 rows loses its
Bayer pattern and reads in band when it is above). Where it falls outside these bands (the whole frame or the rim
zone), ask the user in a line: the picture's level or the recipe's (unless they already said, in a look-review note
or an earlier answer: then cite that block and do not ask again). File the answer with `pixelriver wiki decision
"<the level>" --why "<the numbers>" --at "<the answer's block>" --changes art/direction.md` and add it to the decisions
log (section 11): the chosen level is then the target.

## 9. What to measure, and the common pitfalls

**Measure** (`pixelriver pixel stats` for a saved frame; kit functions for layers, light and loops, in scripts that
live in their author's folder):

- the frame: `K.ditherStats(frame, undefined, { pal })` → kit (`share`), `minShare` (a checker counted once),
  `relaxedShare`, `covShare` (dithered surface), speckle; items with `K.ditherIn`;
- the edges: `K.rimStats(frame, { pal, stats })` → rim zone, seam, interior, `rimToInterior`, `edges` (4 corners, 4 strips; also as
  `corners` and `strips`, the names `pixelriver pixel stats --json` uses), `atRisk` (`short`: on ramps too short to
  lift), `fails`;
- the light **on its own layer**: `K.lightStats(K.frameLight(scene, camX, t, { only: [name] }), [{ name, x, y, r, within: 26 }])`
  → dots, reach (r90 / r98), ordered share, ring profile; a remap light with `{ remap: true, only: [name] }`; one half
  of a light (`side: 'right'`) where a wall or another light crowds the other;
- fog **on its own layer**: `K.ditherStats(fogLayer.buf, { layer: true })` and its dot count in view;
- the loop: `K.loopHitch(frames, { end })` → no step above 1.5x the median, none above 3,500 px, t = loop equals t = 0;
- the map: `K.ditherMap(stats, 4, frame)` (or `pixelriver pixel stats <frame.png> --map <out.png>`) beside the target
  frame's map, in every review pack.

**Pitfalls** (each one cost a run a round):

| symptom | cause | fix |
|---|---|---|
| right total, wrong look: horizontal stripes and rings | speckle gates and "flat over masonry" rules cut the organic dither | no speckle gates; light and fog over everything |
| right total, wrong place: interior over 8%, rim : interior under 3 | sky seams held to a mid-sky band, an even lattice over the core, the bottom and left lifted instead of the top and right | the top strip carries the sky's dither, open sky ≤ 10%, a brick dissolve in the core |
| in key, but a grey lower frame (bottom third over 24) | a lit floor band lifted for the edge rule, light low in the frame | the bottom strip at the edge floor over near-black; light on caps, lights and the hero |
| every number on target, still unlike the reference | the picture's vista copied as the gameplay frame; masses drawn as floating blocks over a void | the composition from the game's camera, level and play space (section 10); masonry sinking unit by unit (`K.masonry`) |
| the warm total grows every round; candle and fire halos read as dotted boxes | per-light dot minimums chased by raising cores; a light per lit thing in the picture | the light budget (section 3): a few warm lights, the warm share capped, outer layers ≤ 3/16 at half radius (`lightBudget`) |
| the hero is bright but pastel | ramps sampled from the picture's soft pixels | hero saturation by the readability hierarchy (section 2) |
| lamps are solid lifted discs | flat light mode | unbanded additive dots, no flat mode |
| glows small, stop dead at a ring | banded glow levels (snapped, thin levels dropped) | unbanded: every level 1..core |
| inner glow layers add nothing | stacked layers share one dither grid | 1-2 px grid offset per layer (`lightGlows` does it) |
| a fog layer measures 0% ordered | a dot layer over transparency: every window has an empty cell | measure in layer mode, or over what it covers |
| over masonry the light reads as "speckle" | the kit count cannot see a pattern over texture | read `rel` and measure the light on its own layer |
| rim zone far under target, corners flat | content at the edges is flat ink or steps 0-1; the vignette collapses or cannot darken it | the edge rule: rim content at step ≥ 2, `edgeLift`, guard vignette |
| framing silhouettes vanish in the corners | the vignette drove the air behind them to ink | guard vignette; air at least 3 steps above its ramp bottom |
| the frame overshoots 17% after the edge pass | edges added, interior kept | trade: thin the interior as the edges fill |
| terrain body over 15% | a 50% checker over every deep brick | a sparse floor (0.25), dissolve over rows, not everywhere |
| loop fails a fixed px cap | dotted fog and light change many px every step by nature | the hitch test, not a cap; spread animation changes over ticks |
| clouds or the far layer over target | the edge work counted as clouds; thinning went elsewhere | measure items on their own rects; thin where it is over |

## 10. Any scene

- **A picture's vista is not a gameplay frame:** when the creator's picture is a vista or an establishing shot (the
  style round asks which screen it shows), it sets the look; the gameplay frame's composition comes from the game's
  own camera, level and play space, at this style's value structure (section 2's key and thirds). Record the
  departure on the decisions log.
- **Side view (platformer):** the layout above. Fog layers behind the play band, the wisp across its bottom.
- **Top-down or three-quarter:** fog becomes drifting patches over the ground plane (parallax 1, drift 2-4 px/s,
  `fogLayer` buffers the size of the map's view, max 3); the "wisp" is a sparse patch layer above the props (max 2-3)
  that thins near characters. Cast shadows fall away from the key light across the ground; walls dissolve toward
  their base; the vignette and the edge rule are unchanged.
- **Indoor:** fog becomes dust haze and smoke (the same layers, haze colour from the room's ramps, max 2-3); window
  light can be `shafts` at ≤ 3/16; the dark core is the room's unlit corners and ceiling.
- **Outdoor night, cold key light:** the moon rims tops and left edges (one step, own ramp); warm additive lamps
  against blue-violet shadows. **Warm key light (sunset, a firelit hall):** shadows drift violet or brown, the additive
  lights are the hotter ones (fire) or the cold ones (magic) for contrast; keep the additive colours dim.

## 11. What goes on art/direction.md

Fill the template's sections, in its order, with the recipe's values, and add the recipe's own sections after
`## Animation style`. `## Style` holds `- Style: moody-pixel (Moody Dithered Pixel)` (written by `pixelriver styles use`).

```markdown
## Palette          the template's layers: Key (the value key), ramp families (full ramps, additive colours per
                   light family), hierarchy rules, reserved signals; swatch image.
## Resolution and on-screen sizes
- 320x180 (or 640x360), integer scale, one grid, no AA, 1-bit alpha, palette only except additive light.
## Shading and lighting
- Dither style heavy (the kit starts in it for this style): unbanded light, guard vignette, classic shadows.
- Outline: 1 px darkest on sprites; none on scenery. Light from <side>. Hero reads first (ring delta >= +20).
- Key light (direction, colour, litMap); each point light: type (K.LIGHTS), position, colours, flicker; the light
  budget when the game sets its own (`- Light budget: …`; else section 3's default).
## Animation style  6-12 fps; the poses per animation; gameplay timings (a hit flash, an attack window) are knob
                   rows on design/feel.md `## Tuning`, linked from here, never restated.
## Depth            layer table: parallax, ramps, contrast, fog colour per layer.
## Fog              fog-1, fog-2, wisp (y, h, max, px, drift, colour); mist stripe and foot fade per layer.
## Terrain          masonry (K.masonry unit, bond, cap) and its masonry bands; dark core settings; cast shadows.
## Edges            what sits in each corner and strip, at which ramp steps, and its owner; framing silhouettes.
## Dither targets   the section 8 table, with the rect of every item in frame px.
## Briefs           one per discipline (background, terrain, sprites, light), with numbers and details.
## Decisions log    each rule change: date, change, reason, what it overrides (the next reviewers judge it).
```
