# Pixel art with the kit

Read this before drawing any sprite, background or effect of a pixel-art game in code. It adds a method and a kit to
[pixel-art.md](pixel-art.md) (whose crisp rules and bar still apply). For a style whose atlas entry names a recipe,
start from the recipe (heavy dither: [recipes/moody-pixel.md](recipes/moody-pixel.md)); for a frame many artists make
together, [pixel-studio.md](pixel-studio.md).

**The kit** is zero-dependency TypeScript for the browser and Node, with no DOM: palette-indexed buffers and masks, a
sprite finishing pass, dither and air, additive light, fog, seamless layers, a sheet packer, and the measurements that
back every claim. Its output is RGBA (`{ width, height, data }`) for `putImageData`, a texture upload or `savePng`.

```bash
pixelriver pixel add            # copies pixel-kit.mts, pixel-kit-node.mts and png.mts into tools/pixel-kit/
                                # and writes pixel-kit-style.mts there (the game's dither style)
```

```ts
// tools/art-<name>.mts, run from the game's folder with: node tools/art-<name>.mts
import * as K from './pixel-kit/pixel-kit.mts';
import { savePng, loadPng } from './pixel-kit/pixel-kit-node.mts';   // Node only
```

Generate the art at build time: a Node script in the game's `tools/` (the imports above, as `pixelriver pixel add`
prints them; a script deeper down, such as the studio's `tools/art/bg/`, imports `../../pixel-kit/pixel-kit.mts`; a
plain `.mjs` script, or one in a studio folder outside the game, imports the copied `.mts` by its relative path too:
Node 24 or newer strips its types, an older Node stops at `ERR_UNKNOWN_FILE_EXTENSION ".mts"`), its PNGs and sheet JSON
written where the game loads them (prompts.md §8). Or draw at load in the browser: `src/`
imports `../tools/pixel-kit/pixel-kit.mts` (never the Node file), and the game's tsconfig needs
`"allowImportingTsExtensions": true` (the starters already set `noEmit`), or `npm run build` stops at TS5097.
`pixelriver pixel add` is idempotent and keeps an edited copy unless `--force`; `--dir` puts it elsewhere. Every export's comment in `pixel-kit.mts` gives its options and defaults:
read it there, the list in section 8 is an index.

The method in one line: **decide ramps and light first, build shapes on indexed buffers (string grids for small
detail, masks for big scenery), colour by rules (edges, depth, light), finish every sprite with rim, bounce and
outline, make air and light from stepped ramp colours, and look at every result at 4-10x until the three weakest
areas are fixed.**

## Contents

1. Direction first
2. Dither style
3. Sprites
4. Backgrounds, layer by layer
5. Effects
6. The whole frame
7. The quality loop, failure modes and hand-off
8. The kit in brief

## 1. Direction first (write it on art/direction.md before drawing)

**Ramps.** One ramp per material and per light, 4-8 colours, dark to light, each with a role. Take them from the
target frame, not from memory: `K.suggestRamps(await loadPng('target.png'), { steps: 6 })` (hue peaks per region and
muted / vivid splits: starting points to edit and name by role). When the direction page already holds anchors
sampled from the target, grow those instead: `K.growRamp(anchors, { maxStep: 14, below, above })` keeps every anchor
and fills each gap wider than `maxStep` luminance with OKLab in-betweens (the anchors' own hue path); `below` /
`above` extend the ends toward the ambient and the light hue, `ins: { gap: n }` forces in-betweens.

- **Hue-shift every ramp**: shadows drift toward the ambient hue (night: blue-violet; dusk: blue; noon: cool
  blue-green), highlights toward the light's hue (moon: lavender-white; lamp: amber), saturation peaks in the middle
  steps. A grey ramp that only changes value looks dead.
- **Small, even steps in dark ramps** (about 6-14 luminance units apart): dither between neighbours must read as a
  blend, and fog, vignette and shading move one step at a time. Big steps make every dither band and every remap
  visible as a contour.
- Typical roles: `ink`, `sky`, `haze` (far layers, fog), `stone` (bottoming out near `ink`), foliage, the warm light
  (6-8 steps, deep brown-red to near-white), one or two accents, each character's ramps.
- Link ramps so light and shadow cross hues: `createPalette(def, { shadow: 'ink' })`, and per ramp
  `{ colors, shadow: 'navy2', light: 'moon4' }`. `shadow` and `light` name a colour: `'ink'` when ink is one colour,
  `'ink0'` when it is a ramp (a ramp's name alone throws "unknown colour"). Then `pal.darker(c)` / `pal.lighter(c)` walk past a ramp's end into
  the ambient or light hue.
- `pal.swatch(6)`: the ramps for the direction page (a PixelBuffer: `savePng(path, pal.swatch(6))` saves it);
  `pal.warnings`: ramps not dark -> light, a hex in two ramps (the nearest-colour snap then files one under the other:
  nudge one copy by 1).

**Light.** One key light (direction and colour: a moon upper-left, a low sun right) plus warm secondary point lights
(lamps, windows, fires, held lanterns). Build the maps once and reuse them everywhere. **Light maps stay in each
colour's own ramp**: `pal.litMap` (= `mixMap` with `lift: 1, own: true`) lifts every colour one step toward the light
and only crosses into the colour a ramp is linked to (`light` / `shadow`), so stone never turns into haze, moon or a
ghost and a scarf never turns into skin. Give per-ramp targets where materials should warm differently, and merge
hand fixes on top:

```ts
const KEY  = pal.litMap('moon4', 0.3, { skip: ['ember'] });                 // rim: 1 step up, own ramp
const WARM = pal.mergeMaps(
  pal.litMap({ stone: 'stone5', cloth: { colour: 'ember4', amount: 0.5 }, '*': 'ember4' }, 0.45, { skip: ['ember'] }),
  { stone4: 'stone5' });                                                      // later maps win where they change
console.log(pal.describeMap(WARM, ['stone', 'cloth']));                       // 'stone3 -> stone4', ...
```

A plain `mixMap` without `own` may land on any ramp: keep it for depth palettes and haze, never for rims, bounce or
spill. If a material needs to warm in hue, give its ramp a warm-lit `light` link instead of letting the map jump.

**Outline rule.** Sprites (characters, enemies, pickups, props in the play area): a 1px outline in the darkest colour
(4-neighbour; `diagonal: true` for a heavier line on big sprites), turning a warm dark where it touches a glowing pixel
(`warmEdge`), so light reads through it. Background art: no outline; edges come from rim light and value. Foreground
silhouettes: near-black, no detail.

**Value plan.** Backgrounds dark and low contrast; gameplay terrain mid contrast with a lit top edge; the player,
threats and pickups the highest contrast. The hero's main colours sit a step above the walls behind them, with a
bright saturated accent (scarf, cape, hair) and the brightest rim on its silhouette (hat, shoulder).

**Depth palettes.** Each layer gets its own colours: the farther, the lighter, the lower its contrast and the nearer
its hue to the haze/sky colour; each nearer layer is darker with more contrast; the near foreground is near-black.
Write it as a table:

| layer (parallax) | body | rim / lit side | notes |
|---|---|---|---|
| sky (0.02-0.05) | sky0..sky7 vramp | stars, moon | horizon the lightest band |
| clouds (0.03-0.06) | 1-2 steps above sky | rim on top | drift 1-3 px/s |
| far ridge (0.05-0.15) | haze0 | haze2 | no outline, no small detail |
| mid (0.25-0.45) | hill/stone 1-2 | 3-4 | foot fades into the fog colour |
| near / play (1.0) | full ramps | brightest rims | lit top edges, props, vines |
| foreground (1.2-1.4) | ink | none | bottom edge only, never over play |

## 2. Dither style

**The kit starts in the game's dither style, with no call.** `pixelriver pixel add` writes it beside the kit
(`tools/pixel-kit/pixel-kit-style.mts`) from the style the game recorded: that style's `dither` default, as
`pixelriver styles show` prints it. `pixelriver styles use <id>` rewrites the file when the style changes, in every
kit copy the game holds (one made with `pixel add --dir` too). A Node script and the browser game read the same
file. `glow`, `lightPool`, `castShadow`, `distanceFade`, `mistBands`,
`vramp`, `ditherField`, `fogFade`, `vignette` and `terrain` take their defaults from the style (an explicit option
still wins).

- **No style recorded:** the kit has no dither style, and those helpers stop with an error that names the fix. Record
  the style (`pixelriver styles use <id>`), or call `K.setDitherStyle('heavy' | 'light' | 'none')` once before
  drawing. Nothing falls back to heavy.
- **A departure** (hi-bit's dial to none or heavy, a Spectrum look in micro-8bit, the creator's own dither rule): one
  `K.setDitherStyle(...)` call in the module every art script shares, logged on `art/direction.md`.
- **Helpers that draw the heavy look in any style:** `lightGlows` (the unbanded light presets), `fogLayer`,
  `frontWisp` and `fogStack` (raw-level fog), `footFade`, `mistStripe`. In a light or none game each prints one line
  on the console the first time it runs. That style's own: a banded light
  (`K.glow(img, x, y, r, colour, { bands: K.GLOW_BANDS.candle })`, or `{ x, y, r, color, bands }` in a scene's
  `glows`), banded air (`K.mistBands`, `K.fogBand`), a foot that follows the style (`K.fogFade`). A direction that
  wants one says so once: `K.setDitherStyle({ base: 'light', name: '<what departs>' })`.
- `K.rimStats().ok`, `K.lightBudget()`'s default and `K.MOODY_TARGETS` are the Moody Dithered Pixel style's alone.

**Heavy dither** (the Moody Dithered Pixel style, [recipes/moody-pixel.md](recipes/moody-pixel.md))
is the proven look: one 4x4 ordered (Bayer) matrix, anchored to the screen or to each light so it never crawls,
carries the fog, every light, every shadow and the frame's edges. Two studio runs reached the style's bar with these
rules:

- **Light is additive and UNBANDED, over everything.** `level = round(core · (1 - d)^falloff)` with every level from 1
  to core kept (the 1-3/16 fringe is the look), drawn the same over sky, masonry, foliage and fog, cut out only of
  sprites. Use the light presets: `K.lightGlows(type, x, y, K.ADDITIVE.fire)` (`lamp`, `fireLarge`, `fireSmall`,
  `candle`, `lantern`, `cold`); stacked layers of one light sit on their own grid offsets. **No flat light on masonry
  and no baked flat pools**: the glow's own dots are the light on the stone.
- **The fog stack:** two drifting fog layers behind the terrain at raw levels 1-4/16, a front wisp over the bottom of
  the play band, a triangular mist stripe on every far and mid layer, a foot fade through all 16 levels at every layer
  foot (`K.fogStack`, `K.fogLayer`, `K.frontWisp`, `K.mistStripe`, `K.footFade`). Fog lies over masonry and detail too.
- **The vignette on all four edges, over everything,** drawn last: rim 1 step, corners 2, a 3 px seam at 12/8/4,
  never into ink (`'guard'`, the heavy default).
- **The edge rule:** in the corners, along the top and down the sides, every dithered transition uses colours at ramp
  step 2 or higher (the bottom strip may sit at its 9% floor over near-black); flat near-black only where a real
  silhouette is (`K.edgeLift`, `K.rimStats`).
- **Terrain:** masonry dissolves into a dithered dark core (`K.darkCore`, `terrain`'s `dissolve`; `bricks: true`
  thins it brick by brick into near-black); cast shadows are the classic dithered profile (`K.castShadow`).
- **Targets:** the whole frame **9-17% ordered** (`ditherStats(frame).share`, "kit") and 17-29% texture-tolerant
  (`relaxedShare`, "rel"), the rim zone 20-37% and the interior 3-8% (the rim at least 3x it), the top strip ≥ 18%,
  per-item targets in the recipe (`K.MOODY_TARGETS`). Measure, do not
  guess: `pixelriver pixel stats <frame.png> --style moody-pixel`, or `K.ditherStats(frameImg, undefined, { pal }).verdict`
  in a script. These bands are moody-pixel's alone: another heavy style (one-bit, ega-dither, genesis-16bit) has no
  measured band, and `pixel stats` and the kit's verdict report its dither as information.
- **Speckle is information, never a gate.** A finished heavy frame shows about 2-4% kit-measured speckle (the
  reference's frames 2.0-2.9%, the runs' 4.0-4.4%) and 8-10% inside a light box: glow fringes and fog dots over
  texture, which the kit's ordered test cannot see. Never cut, flatten or despeckle dither because of a speckle number.
  Fix only dots that are visibly random in a crop: lone pixels between colours more than one ramp step apart, or glow
  dots on a sprite.
- **Not** on sprite bodies, outlines, UI or text.

**Light dither**: banded glows from the checker up (`banded: true`, `min: 8`), short vramp blends, a clean sparse
look: the hard-banded light of pixel-art.md. It has no share to reach: a clean light frame may hold none (light
styles' own frames measure 0-9% ordered, most under 6%), so its share is information. **Dither goes only where the
target shows it.** Measure the target first (`pixelriver pixel stats <target> --height auto`, then `--map` and a 4x
zoom): where it shows ordered dither (a flat fill, a sky gradient), use it there; air, haze and far layers that the
target draws as clean flat bands get flat bands (solid `b.rect` steps of the haze ramp, or a hard vramp; `K.mistBands`
dithers unless the style is none), and a target
that is banded or clean all over wants none: set the departure once, `K.setDitherStyle('none')`, and log it on
`art/direction.md`. "dither light" in a style's defaults is a ceiling, not a quota. **None** (at most 2%): every
transition a hard ramp step (a flat, vector-like direction).

## 3. Sprites

**Buffer and anchor.** `pal.buffer(w, h, { ox, oy })`: characters and grounded props anchor at the bottom centre
(local (0, 0) = between the feet on the floor), floating things at their centre. **Every drawing call takes local
coordinates, (0, 0) = the anchor**: on a bottom-centre buffer the art sits at negative y (`b.rect(-4, -12, 8, 12, c)`),
and `rect(1, 1, ...)` from the top-left lands outside and draws nothing (`packSheet` throws on the empty frame). Face
right; `flipX()` mirrors about the anchor. Give the canvas headroom (hat tips, flashes, swinging items): `bounds()` must never touch the edge, or the
outline clips (`finish` pads if it does).

**String grids for small detailed parts** (faces, hats, held lanterns, buckles, carved faces): one character per
pixel, keyed to ramp colours. Several grids per part give expressions and flicker:

```ts
const LAMP = [['.kMk.', 'kgYgk', 'kGYGk', '.kkk.'], ['.kMk.', 'kgGgk', 'kGYGk', '.kkk.']];
const LAMP_MAP = { k: 'metal1', M: 'metal3', g: 'ember4', G: 'ember5', Y: 'ember6' };
b.stamp(LAMP[frame % 2], LAMP_MAP, hx - 2, hy + 2);           // stamp(rows, map, x, y, { flip })
```

**Procedural parts for everything that moves** (body, legs, arms, cloth, ribbons, wings, tails): functions of a pose
object, so an animation is a list of poses.

```ts
function hero(p: Pose) {                                   // p = { by, lean, legs:[[x,y],[x,y]], arm:[x,y], flame }
  const b = pal.buffer(32, 34, { ox: 16, oy: 34 });
  drawBackArm(b, p); drawLegs(b, p); drawBody(b, p);       // back to front
  b.stamp(HEAD, HEAD_MAP, -4 + p.lean, p.top + p.by - 5);
  drawFrontArm(b, p); const flame = drawLantern(b, p);
  return K.finish(b, { rim: { from: 'top-left', map: KEY }, under: ribbon(p),
    bounce: { x: flame[0], y: flame[1], r: 6, map: WARM }, emissive: ['ember'], warmEdge: 'ember1' });
}
```

- Shade parts as you draw them: base mid step, the side away from the key light one step darker, a darker fold line,
  a lighter mark on the lit back edge (the rim then lifts it once more). Leave the ramp's top step for the rim.
- Limbs: Bresenham from shoulder to hand, a darker pixel under each step for thickness (`setEmpty`, so it never covers
  the body). Striped or patterned cloth: alternate by `(y & 1)`.
- Ribbons, scarves and capes that need their own hand shading (crest highlights) go in `finish({ under })`: they are
  slipped in behind after the rim, before bounce and outline.
- **finish order**: key-light rim (exposed top/left pixels take `KEY[c]`) -> under parts -> warm bounce from each
  point light (pixels within r that face the light across an empty neighbour take `WARM[c]`; `depth: 2` lights a 2 px
  band, for a hero lit by the frame's strongest light) -> outline (darkest, warm next to emissive). Emissive ramps are
  never rimmed or bounced.
- **Selective outline**: `outline: { pick: K.selectiveOutline(pal, { from: 'top-left', steps: 2 }) }`: on the key
  light's side the line is the touched colour two steps down its own ramp, on the shadow side the outline colour. A
  pick gets `(colours, x, y, dirs)` and may return `'.'` to leave a cell empty.
- Effects that sit around the sprite (a flash's rays) go on after `finish` with `setEmpty`.
- Tilting a part (a hat knocked back): inverse-map a rotation over its grid cells; never rotate a canvas.

**Frames.** Poses at 6-12 fps (`frameAt(t, fps, n)` in a 60 Hz loop; `{ mode: 'pingpong' }` plays there and back;
`{ clip: 2 }` nudges the fps to whole cycles in a 2 s looping clip, so 3 frames at 8 fps still close it). Idle 4 (upper body dips 1px on two frames,
blink on the last, held light flickers through its grids); run 6-8 (contact, down, passing, up, then the other leg;
bob 0, 1, 0, -1); jump 1-2 rising; fall 1-2 with cloth flaring; glide or special moves 2-4. Secondary motion (hat tip,
ribbon phase, tail) lags the body by a frame. Lit props flicker with 3 colour maps cycling over the same grid.

**Pack**: `K.packSheet({ idle: frames, run: { frames, fps: 12 } })` -> `{ width, height, data, json }`; frames are
trimmed to their art first (draw on roomy canvases freely), every cell of an animation has the same size with the
anchor on the same spot, and `json.frames.run_3 = { x, y, w, h, ox, oy }`. Attach points (a held lantern's flame per
frame): `{ frames, points: [{ flame: [dx, dy] }, ...] }`, one per frame from its anchor, land in
`json.frames.run_3.points`. An empty frame throws (`allowEmpty: true` packs one on purpose). `K.frameDiff(a, b)`
returns `{ added, removed, silhouette, recoloured, union, share }`: `share` = silhouette / union (a held pose: 0; a run
step: 0.1-0.4). A strip of frames in one row (a recipe's drawn clip): `K.createImage(n * W, H)`, then
`K.blit(strip, frames[i], i * W + frames[i].ox, frames[i].oy)` for each pose, which writes its pixels solid. Never
`K.addImage` for it: that adds colour for the light pass and keeps the strip's alpha, 0 on a new image, so the strip
comes out empty.

**Checks** (each sprite, at 8-10x with `pixelriver zoom`, and the set with `pixelriver sheet`): silhouette readable as
a solid shape; outline unbroken; light from the same side as the scene; no clipped edge; contrast against the real
background it stands on (paste it into a capture); `K.auditImage(img, pal)` and `pixelriver sprite check --palette
art/direction.md` report 0 semi-transparent and 0 off-palette pixels (without `--palette` it cannot see off-palette
pixels); frames step through without the anchor jumping; flipped, it turns in place
(centre-anchored sprites: odd widths).

## 4. Backgrounds, layer by layer

Layers are `wrapX` buffers twice the screen width (640 for a 320 view; a multiple of 4 so dither wraps, and of the
noise cell), composed back to front:

```ts
const frame = K.compose([sky, clouds, far, fog1, mid, fog2, near, drawSprites], { width: 320, height: 180, camX, time });
```

Each layer is `{ buf, px, py, x, y, drift }`, a bare buffer, or a function `(img, view)` for sprites and glows between
layers. Pre-render every static layer once; per frame only compose and draw the animated overlays. Check the seam:
compose at `camX = layerWidth - 160` and zoom at x = 160.

1. **Sky**: `K.vramp(b, 0, 0, W, h, ['sky0', 'sky0', 'sky1', ...], 12)` over adjacent colours (repeat one to widen its
   band), lightest at the horizon; in the heavy style `K.ditherField(b, 0, 0, W, h, colours, { wander, cell })`
   instead, so the seams wander in drifts rather than horizontal stripes, with the top rows at ramp step 2 or higher
   (the vignette darkens them). `K.stars(b, 60-100, seed, { colors: [dim, mid, bright], yMax: 0.55 })`: mostly 1px
   dim, a few bright with a dim plus; keep the list and twinkle a few per frame.
2. **Moon or sun**: `K.orb(b, x, y, r, ramp, { light, halo: [skyStep+1, skyStep+2] })`: its darkest step one above
   the sky behind it, crisp patches and craters, a bright limb crescent, a halo only one or two steps above the sky.
   Put a cloud veil across its lower part.
3. **Clouds**: masks of 2-5 banks (`K.cloudMask(m, cx, cy, len, r0, rnd, { wisps })`), coloured by
   `K.shadeClouds(b, m, { rim, lite, body, dark })` in colours 1-2 steps above the sky, on two layers (far small, near
   big) that drift. Puff radius r0 is at least 8 at 320x180 (the kit raises it; `minR` lowers it on purpose): smaller
   puffs shade into thin dithered strips with no body.
4. **Far silhouettes**: `K.heightline(W, { base, amp, peak, sharp, cell: 128 })` -> `K.fillBelow` ->
   `K.paint(b, m, { body: 'haze0', rim: 'haze2', rimSide: 'haze1' })`; landmarks (towers, a town) as mask shapes with
   tiny lit windows. Fade them with distance, dithered: `K.distanceFade(b, pal.mixMap('haze1', 0.6), 0.5, { y0: 80,
   y1: 140, to: 2.5 })` (whole map steps plus a clean pattern for the fraction), and lay `K.mistBands(b, [{ y, h,
   color: 'haze1', level: 8 }])` across the foot (heavy style: `K.mistStripe(b, y0, y1, colour, 6)`, triangular raw
   levels, and `K.footFade` at the layer's foot). Keep far edges smooth: trees of 3-7px on a far ridge turn its rim
   into a dotted line. Shapes in front of other shapes in one mask (houses on a hill) keep their lit edges with
   `against`: `{ 2: { body, rim, rimSide, against: [1] } }` (or a Mask).
5. **Fog between layers**: the fog stack, `const fog = K.fogStack(pal, { color: 'haze2', wispColor: 'haze1' })`:
   `fog.back` (two drifting layers at raw levels 1-4/16, fbm thickness) after the layers they lie over, `fog.front`
   (the wisp) first in the scene's `front` list. Fog colour one step above what it covers; it lies over masonry and
   detail, never filtered or despeckled. Melt each mid layer's foot into the fog with `K.footFade(b, y0, y1, 'haze1',
   { ramp: ['hill1', 'hill2', 'haze0', 'haze1'] })` over 20-26 rows: each pixel steps one adjacent colour at a time
   through all 16 levels and never goes flat (`K.fogFade` turns the rows below solid).
6. **Mid layers** from masks: ground (`fillBelow`), trees (`K.forest(m, ys, rnd, { kinds: { round, pine, bare },
   hmin, hmax, step })`, or `pineMask` / `roundTreeMask` / `bareTreeMask` / `branchMask` one by one), structures as
   rects, polygons and discs, carved with value 0 (arches, crenels, slits, a broken corner). Material ids pick the
   paint spec:

```ts
K.paint(b, m, {
  1: { body: 'hill2', rim: 'hill4', rimSide: 'hill3', shade: 'hill1' },
  2: { body: 'stone2', rim: 'stone4', rimSide: 'stone3', shade: 'stone1', under: 'stone0',
       tex: K.courses('stone1', { rowH: 4, brick: 6 }) },
});
K.litWindow(b, x, y, 3, 5, { glass: 'ember3', top: 'ember2', candle: 'ember5', spill: 'ember1' }, { arch: true, wall: 'stone2' });
```

   Clump foliage (overlapping discs with a lit upper-left scallop), never lollipops. Leaves on bare branch tips (the
   `tips` returned) as 2-4px clusters with a top-left highlight.
7. **Near / play layer**: for a tile level, paint the grid with `K.terrain` (below). For free-form ground: a lit
   `rim`, a `rim2` band, a `core` that sinks to near-ink with depth (`core: ['stone2', 'stone1', 'stone0', 'ink'],
   coreStart: 5`), so big masses read solid instead of sky-coloured; masonry only near the surface. Walls and ruins of
   cut stone: `K.blocks(b, maskOrRect, { ramp, joint, backing })`: irregular courses from the area's top row (a mask's
   first row), a lit top and left edge per block, chipped corners, proud and sunk stones, missing blocks over the dark
   backing, 1 px joints; `blockIds: new Uint16Array(w * h)` receives each block's number on its face pixels (0 on
   joints) for per-block shading. Grass in patches on lit tops (`K.tuft`), vines from lit rims over the stone only
   (`K.hangVines(b, m, materialId, n, rnd, { stem, leaf, hi, deep, deepHi })`: 3-5 px two-tone leaf clusters; `leaf`
   is the body of most leaves, so on a two-colour foliage ramp `leaf` is the lighter one), props as finished sprites.
8. **Foreground**: near-black silhouettes (rubble, grass blades, a branch) at parallax 1.2-1.4 along the bottom or a
   top corner, never over the play band.
9. **Light spill**: in the heavy style the live additive glow IS the spill: its dots land on the walls and the ground
   (section 5); bake no pools on masonry. Light and none styles may bake `K.lightPool(b, x, y, r, WARM)` (an own-ramp
   map, so its rings are lifted stone over stone). `K.shafts(b, beams, colour, 3)` for moon or sun beams.

**Terrain from a level grid.** `K.terrain(pal, rows, theme)` paints rows of `#` solid, `B` back wall, `=` ledge, `.`
empty (16 px tiles) into one world-space buffer, lit from the upper left:

```ts
const tr = K.terrain(pal, LEVEL_ROWS, {
  solid: { ramp: ['ink', 'stone0', 'stone1', 'stone2', 'stone3', 'stone4', 'stone5', 'stone6'] },  // 7-10, from ink up
  back:  { ramp: ['ink', 'night0', 'night1', 'night2', 'haze0', 'haze1', 'haze2', 'haze3'] },   // hazier, bluer
  grass: { colors: ['grass0', 'grass1', 'grass2', 'grass3', 'grass4'] },                      // root .. tip
  vines: { cols: { stem: 'leaf0', leaf: 'leaf2', hi: 'leaf3', deep: 'leaf1', deepHi: 'leaf2' } },
});
```

Courses per run (narrow stacks read as pillars), an exposure-lit field sinking to the ink core, lit cap stones (proud,
sunk, notched, overhanging), chipped corners, ragged undersides, back walls with ruined tops, arches and the terrain's
dithered cast shadow, ledges with corbels; in the dithered styles deep masonry dissolves into a dithered dark core
(`theme.dissolve: { start, rows, max, floor, bricks }`, false to turn it off; `bricks: true` steps whole bricks down,
so the core thins as brick ghosts, not a per-pixel lattice), the back walls dissolve the same way in their
own ramp (`theme.backDissolve`, default start 4, rows 10, max 1.5, floor 1.75: about 16-18% ordered, inside moody-pixel's
wall band) and take the classic dithered cast shadow. `tr.drawOverlay(img, camX, camY, t)` draws the swaying grass and
vines; `theme.swayPeriod: 2` makes their sway repeat every 2 s, so a looping clip closes. Knobs per layer: `rough capDip hang
broken pits brickW capW`, plus `courses` and `seed`. For hand-built masonry: `K.darkCore(buf, amount, { ramp, floor })`.

**Masonry into the dark core, unit by unit.** `K.masonry(buf, rectOrMask, { ramp, unit, bond })` fills any wall,
floor mass, cliff or building (ramp dark -> light, at least 6 with a cap, its three lightest the cap): courses of whole
units (`unit: 'brick' | 'stone' | 'block'`, `K.MASONRY_UNITS`; `courseH unitW round chip` override; `bond: 'random' |
'running' | 'stack'`) under a lit cap course on the area's top row (`cap: false` without), each unit one ramp step on
one ordered threshold by its depth from the area's exposed faces, sinking step by step into ramp[0], a few kept a step
lighter, the joints fading into the `backing` (the ramp's shadow link; `null` leaves gaps empty), and units thinning
into ordered ghosts deep in the mass. Knobs: `crisp fade ghost keep depth light capH capW seed blockIds`. It returns
`masonry`: `K.masonryBands` under the cap, the share of unit pixels per 10-row band against `MOODY_TARGETS.masonry`
(read it on the composed frame too). Use it where `terrain` does not fit the level's geometry.

**What animates per frame**: candles re-rolling calmly at 2-3 Hz; lamp glows breathing by radius; stars twinkling;
clouds and fog drifting (`drift`); a few smoke loops; shafts shimmering by a dither offset; foliage, vines and banners
swaying 1px on slow cycles.

## 5. Effects

- **Glow** (`K.glow(img, x, y, r, colour, o)`): additive with a DIM colour from the light's dark end, the dither
  anchored at the light's centre (a flickering radius breathes instead of reshuffling). In the heavy style it is
  **unbanded**: every level from 1 to core, a smooth field that thins through 1/16 dots, drawn the same over sky,
  masonry, foliage and fog. Build lights from the presets (the heavy style's; a light or none style gives a glow
  `bands`, such as `K.GLOW_BANDS.candle`), `glows: K.lightGlows('lamp', x, y, K.ADDITIVE.fire, { flicker, name })`,
  which put each stacked layer on its own grid offset (`ox`, `oy`: on one grid the inner layers'
  dots coincide and add nothing). `rx` / `ry` draw an ellipse (a lantern's floor pool); `bands` fixed rings.
  `banded: true` (or `min`) snaps to 25/50/75/100% rings for the light style. `{ pal, map }` remaps instead (stays on
  the palette); `K.lightGlows(type, x, y, null, { maps: [dim, mid, hot] })` builds a remap light from a preset, its
  layers on ONE grid (remap layers nest there; on offset grids they interleave into 2 px dashes). A carried light that
  sways: `anchor: [restX, restY]` keeps its dots still while the shape follows (the dither is otherwise anchored at the
  light's centre, and a 1 px sway moves every dot). `levels: [1, 2, ..., 10, 16]`: in a remap glow 12-15/16 light
  whole columns of the 4x4 pattern (vertical streaks), 8/16 is a checker and 4/16 a grid. Presets: `lamp`,
  `fireLarge`, `fireSmall`, `candle`, `lantern`, `cold`, and `beacon` for a light that reveals the level around it
  (dense to r 60, dots to r 115). Draw the light into its own image, cut the sprites out, then add it: glows never
  speckle a character (`composeFrame` does this; `K.frameLight` returns that image, and `scene.light` hooks draw custom
  shapes into it). **A light budget, not light minimums:** `K.lightBudget(scene, camX, t)` counts the warm lights in
  view, the frame's warm-lit share and the boxy halos (an outer layer over 3/16 at half its radius) against
  moody-pixel's default (`MOODY_TARGETS.lightBudget`) or the game's own `- Light budget: …` line on `art/direction.md`
  (`{ warmSources, warm }`); the budget wins over any one light's dot count.
- **Cast shadows**: `K.castShadow(buf, casterMask, { receive })`: heavy style the classic profile (`K.shadowLevel`): 2
  steps to ds 3, then 1 step plus a second on a round((12 - ds) · 1.7)/16 pattern to ds 6, then that pattern alone to
  ds 11; `profile: 'linear'` for quarter steps. `terrain` uses it for the back walls.
- **Dark core**: `K.darkCore(buf, amount, { ramp, floor, minStep, bricks })`: faces step `amount` ramp steps darker, the
  fraction on an ordered pattern; a fractional `floor` (0.25) keeps the deepest core a sparse pattern, not flat ink.
  `bricks` (each cell's brick number, `K.blocks`' `blockIds`; 0 = a joint, left alone) gives each brick one amount and
  one threshold, so whole bricks step down and keep their shape.
  `floor` and `minStep` count positions in the `ramp` list you pass; `edgeLift`, the guard vignette and
  `rimStats().atRisk` count steps of each colour's own palette ramp. A core walked across ramps (`['night0', 'night1',
  'stone0', ...]`) is lifted by `edgeLift` into that other ramp (night0 -> night2: the core reads as lit blue bricks):
  in the rim zone keep the core in one ramp at step 2 or more, or pass the core's colours to `edgeLift`'s `skip`.
- **Palette-remap shade**: `K.shadeImage(img, pal, -2, rect)` (pause dim, a shadow), `buf.recolor(-1, { x, y, w, h,
  level: 8 })`, `K.vignette(img, { pal, strength })`: on all four edges and over everything, the rim one ramp step
  darker, the corners two, each zone edge an ordered 75 / 50 / 25% seam. Heavy style `mode: 'guard'`: never into ink,
  and a pixel steps no further than the lowest same-ramp step around it, so two-colour patterns survive; `'step'`
  crosses into the shadow link. It only works when ramp steps are small (look for an oval contour on smooth skies),
  and it needs content at ramp step 2 or higher at the edges (`K.edgeLift`).
- **Particles**: colours step DOWN a ramp with age (`K.particleColor(colors, t / life)`), 1-3px shapes that shrink,
  an ordered-dither dropout over the last 30% (`K.particleAlive(k, x, y)`), a pooled array, no alpha.
  `K.particleFrames(pal, { colors, shape: 'star'|'plus'|'square'|'dot' })` bakes frames for an engine's emitter.
  Leaves are 3-4px shapes with a dark edge, never 1px specks that read as pickups.

## 6. The whole frame

`K.composeFrame(scene, camX, t)` draws a gameplay frame in this order; each layer owns one job:

| # | layer | owns | must not |
|---|---|---|---|
| 1 | `layers`: sky, far, mid (parallax) | mood, depth, the horizon light | out-contrast the terrain; carry play-sized detail |
| 2 | `terrain`: back walls, then solid and ledges | where you can stand, recession | let back walls read as walkable (keep their tops dark) |
| 3 | terrain overlay (grass, vines, 1 px sway) | life on the edges | outshine pickups; hide a ledge's edge |
| 4 | remap glows (`map`) | light baked onto scenery | touch sprites |
| 5 | `props` | lamps, crates, signs | outline-free mush; out-glow the hero |
| 6 | `sprites` | the hero, threats, pickups | sink into walls (a step above them) |
| 7 | `particles` | sparks, embers, dust | read as pickups (keep them tiny, short-lived) |
| 8 | additive `glows` and `light` hooks (sprites cut out) | warm light and air, over everything | speckle a sprite |
| 9 | `front`: the fog wisp, then silhouettes | framing, depth, fog over the play band's foot | a silhouette across the play band; wisp dots above the feet |
| 10 | `vignette` (guard, all four edges) | focus, the edges' dither | hide the play edge (strength 1); turn framing silhouettes to ink |

Two hooks sit between the slots: `afterTerrain: [(img, view) => ...]` runs after 2-3 (the terrain and its overlay),
before the remap glows (snapshot the unlit scenery to thin the light next to the hero, or draw a cast shadow);
`afterParticles` runs after 7, before the additive light (a terrain's front pass: front grass, a railing).

Readability hierarchy, brightest and highest-contrast first: hero and threats > pickups and lit props > walkable rims
(cap stones, ledge tops) > terrain faces > back walls > far layers and sky. Dither lives in 1, 2 (dark core, shadows),
8, 9 (the wisp) and 10, never on 5-7. Check the hierarchy on a grey copy of the frame (`K.shadeImage` or a screenshot
desaturated): the hero must still pop.

In the running game the engine draws the same order: pre-rendered layers and sheets from the kit, the live glows and
vignette either baked per frame by the kit onto a canvas texture or drawn with the engine's additive blend on the
same grid (pixel-art.md section 3).

## 7. The quality loop, failure modes and hand-off

1. Render to PNG (`savePng`) and look at 4x for scenes, 8-10x for sprites (`pixelriver zoom --scale N`). Lay sprites
   out together (`pixelriver sheet`) and put the hero in a real scene capture.
2. Compare with the target frame side by side (`pixelriver compare <capture> <target> --out sheet.png`): palette,
   value structure, silhouettes, density of detail, light direction, atmosphere.
3. **Measure, then claim.** `pixelriver pixel stats <frame> --item <name>=<x,y,w,h>[:<lo>-<hi>]` reads a named item
   against its own band. For a saved frame or capture, `pixelriver pixel stats <frame.png>` (the game's recorded style
   by default; with none recorded and no `--style`, every dither line is information; `--style <atlas id>` or
   `heavy|light|none` for another; an exact upscale (a 2x or 4x capture) is found on its art grid with no
   `--height`; a generated target or a creator's picture on a loose grid: `--height auto` resamples it to its art
   grid first; a picture at its own size needs none; `--rect` and `--item` are in the measured image's pixels (the
   first line's "measured at WxH"), or give `--height <its own rows>` to read the picture's own; `--rect x,y,w,h` one
   item; `--map <out.png>` the dither map at 4x; `--json`): ordered share "kit" against the style's band where it has
   one (moody-pixel's bands; at most 2% for a none style; information for a light style, another heavy style, and
   every style not drawn on a pixel grid), "rel" for patterns over texture, "cov" the dithered surface, "repeating" the ordered pixels whose
   pattern repeats (what `pixelriver compare` calls dither; a kit share that is mostly not repeating is noise, and a
   warning says so, as it does for a `--height` that is not a whole-number ratio), speckle as information, and for
   moody-pixel the rim zone, the interior and the rim : interior ratio, corners and strips, and the value by thirds
   of the rows. A target in another format (JPEG, WebP, GIF) is read too, through Playwright's Chromium; a lossy one is
   named and its dither lines are information. In a
   script: `K.ditherStats(img, undefined, { pal }).verdict` (moody-pixel: 9-17%; a none style: at most 2%; otherwise
   information; `minShare` counts checkers once; `K.downsample(img, 4)`
   for a 4x capture), items out of ONE frame measurement with `K.ditherIn(stats, rect)`, the edges with
   `K.rimStats(frame, { pal })` (`interior` and `rimToInterior`: where the dither sits; `edges`, and `corners` /
   `strips` as `pixel stats --json` names them; its `ok` and `fails` check moody-pixel's bands, and are information
   for every other style, heavy ones too; `atRisk` on a
   layer or a frame composed with `vignette: false`, since on a vignetted frame it also counts what the vignette
   stepped down; `atRisk.short`: patterns on ramps too short for `edgeLift`), the light on its own layer with
   `K.lightStats(K.frameLight(scene, camX, t), lights)` (a remap light: `frameLight(scene, camX, t, { remap: true })`,
   the pixels the remap glows change; one side of a light: `{ ..., side: 'right' }`), a fog layer with `K.ditherStats(layer.buf, { layer: true })` (over transparency the plain count reads
   0%), a clip with `K.loopHitch(frames, { end })`, `K.ditherMap(stats, 4, frame)` beside the target's map;
   `K.dumpRegion(buf, { x, y, w, h })` prints palette names per pixel ("the eye is ink0"); `K.colourCounts(img, pal)`
   lists colours by use and flags off-palette ones; `K.frameDiff(a, b)` for animation frames.
4. **Name the three weakest areas** in writing (flat fills, generic shapes, empty regions, untextured materials,
   missing spill, stiff motion, flat edges, visibly random dots), fix them, render again.
5. Two or three rounds for the hero, the main background and the title screen; one for the rest.
6. Gate: `K.auditImage` / `pixelriver sprite check`: 0 semi-transparent pixels, nothing off the palette except
   additive glow pixels; seams checked; no clipped sprite; the dither share inside its band where the style has one
   (moody-pixel, a none style); for moody-pixel the rim zone on
   target; the loop free of hitches. Speckle is reported, never gated.

| symptom | fix |
|---|---|
| big terrain masses look hollow, the colour of the sky | `core` ramp sinking to ink with depth; holes in ink/void |
| ruler-straight tops, identical bricks, square corners | stones 1px proud or sunk, chipped and missing corners, ragged undersides, hash-varied bricks |
| vines and grass shout louder than pickups | one step darker, shadow-side leaves one more, brightest tone rare, grow in patches |
| grass reads as specks | fanned tufts: dark root, blades leaning out, bright tip |
| hero sinks into the walls | lift its values a step above the walls, rim on hat, shoulder and back edge, a saturated accent |
| a lit prop looks like a flat orange blob | dark body with a rim; light comes from carved holes, each with a dark lip above and warm spill below |
| glows flicker like static | glow dither anchored to the light's centre; vary the radius, not the pattern |
| lamps read as solid lifted discs, no pattern | flat light: additive unbanded dots (`lightGlows`), no `mode: 'flat'` |
| glows are small rings that stop dead | banded levels snapped and thin levels dropped: unbanded (the heavy style's default), every level 1..core |
| a light's inner layers add nothing | stacked additive layers on one dither grid: a 1-2 px grid offset each (`lightGlows` does it) |
| a remap light reads as 2 px horizontal dashes | stacked REMAP layers on offset grids: one grid (`lightGlows` with `maps` does it) |
| a carried light's dots crawl as it sways; a loop hitch from the light alone | the dither anchored at the moving centre: `lightGlows(..., { anchor: [restX, restY] })` |
| vertical streaks inside a remap glow | 12-15/16 light whole columns of the 4x4 pattern: `levels` without them |
| glow dots speckle the hero | cut sprites out of the light buffer before adding it |
| dither crawls when things move | anchor patterns to the object (`dither` ox/oy), not the screen |
| coarse checkerboard where a layer meets fog | `fogFade` one adjacent colour at a time, <= 5 rows per step |
| a visible oval or band contour | ramp steps too big for that remap or dither: add in-between colours, or drop the effect |
| warm lamp halo turns pink or grey on the sky | `glow` with `{ pal, map }` (remap), or keep additive halos over dark areas only |
| a remap scatters orange dots on stone | the map jumps ramps: `pal.litMap` / `own: true`, per-ramp targets, `mergeMaps` fixes |
| rim turns stone into haze, moon or a ghost; a scarf into skin | key-light map without `own`: use `pal.litMap(colour)` |
| the frame looks flat and clean next to the target | (moody-pixel) dither share under the band (`pixelriver pixel stats`): wandering sky seams, the fog stack, unbanded glows, the dark core, cast shadows, the edges |
| right total, wrong look: horizontal stripes and checker rings | the dither is in the wrong places: put it at the edges, in fog drifts and over the masonry; compare dither maps (`--map`, `ditherMap`) |
| reviewers call the dither noise, or a speckle number rises | speckle is information (about 2-4% per frame, 8-10% in a light box): read `rel` and the light on its own layer; fix only dots visibly random in a crop |
| a light-style game's lamps end in a dotted fringe, its fog in lone dots | a heavy-look helper (`lightGlows`, `fogStack`, `footFade`, `mistStripe`): the console line names the style's own helper |
| a helper stops with "no dither style is set" | no style recorded: `pixelriver styles use <id>` (the kit copy follows it), or one `K.setDitherStyle` call |
| a fog layer measures 0% ordered | a dot layer over transparency: `ditherStats(buf, { layer: true })` |
| light over masonry reads as speckle | the kit count cannot see a pattern over texture: read `relaxedShare`, measure `frameLight` with `lightStats` |
| (moody-pixel) rim zone far under target, flat corners | edge content flat ink or at steps 0-1: the edge rule (step >= 2, `edgeLift`), patterned edge content, all-edges guard vignette |
| framing silhouettes vanish in the corners | the vignette drove the air behind them to ink: guard mode, air 3+ steps above its ramp bottom |
| a two-colour edge pattern merges into one colour | it sat at ramp steps 0-1 under a 2-step corner: lift it to step >= 2 (`edgeLift`) |
| (moody-pixel) the frame overshoots 17% after the edge pass | trade, do not add: thin the interior (sky transitions, mist peak, core floor) as the edges fill |
| terrain body far over 15% | a checker over every deep brick: a sparse `floor` (0.25), the dissolve over rows |
| fog dots read as dark specks | fog colour darker than what it covers: one step above it |
| a clip fails a fixed px-per-step cap | dotted fog and light change many px by nature: `loopHitch` (1.5x median, 3,500 px); move fog 1 px per step, out and back |
| clouds are thin dithered strips | puff radius at least 8 px at 320x180 |
| nested shapes (houses on a hill) lose their top edge | `paint` spec `against: [hillId]` or a mask |
| vines read as bare stems | 3-5 px two-tone leaf clusters (`vine` default), every 2-3 px |
| block walls look like a grid of identical bricks | `K.blocks` (irregular courses, chips, proud / sunk / missing) or `K.terrain` |
| masonry masses read as voids with floating blocks, or as a flat lattice | whole units sinking into the dark core: `K.masonry` (or `terrain`'s brick dissolve); `masonryBands` per 10 rows |
| candle and fire halos read as small dotted boxes; the warm total keeps growing | a core raised to reach a dot count: lower it (outer layer ≤ 3/16 at half radius), fewer lights (`lightBudget`) |
| a back wall reads as a ledge you can stand on | keep back ramps darker and bluer than any walkable rim; ruined tops, cast shadow |
| clouds with flat bottoms, boxy ends, dark legs | `cloudMask` (rounded tapered base, slots closed) + `shadeClouds` dithered underside |
| smoke, beams or fog too bright, too many | colours adjacent to the sky; cap the count (a skyline full of plumes is noise) |
| sprite clipped or shifts 1px when flipped | headroom; odd width for centre-anchored sprites, mirror about the boundary between the feet |
| darkening leaves off-palette pixels | snap to the nearest palette colour before stepping (`shadeImage` and `vignette` do) |

**Before handing off:** ramps, light maps and the dither style written on `art/direction.md`; every sprite finished
(rim, bounce, outline) and packed with its JSON; every layer seamless and pre-rendered; glows (unbanded in the heavy
style) cut out of sprites; audits clean; the dither verdict of a full frame on target where the style has a band (`pixelriver pixel stats`), and
for moody-pixel the rim zone and the light dots on target; the loop free of hitches; the dither map beside the target's; the
three-weakest-areas notes and the zoomed captures saved next to the art (the asset's `assets/<slug>.md` page links
them); every PNG the script makes ships through a recipe run, never written into the game by the script: a sprite
by the Sprite recipe's `drawn` preset, anything else (a layer, a sheet, a tile set) by a `custom` run with `--input
tool=agent.code-2d`, the script writing into `.pixelriver/drafts/` and the step handing the file in with `--how
"drawn in code with the pixel kit: tools/art-<name>.mts"` (`pixelriver guide asset-recipes`); a PNG already in the
game that a script wrote outside a run: `pixelriver made <file…> --tool agent.code-2d --what "<the same>"`. `sprite
check` still names kit sprites as recording
no palette snap: the kit draws on the palette, so its 0 off-palette pixels with `--palette` are the evidence.

## 8. The kit in brief

Colours are always names (`'stone3'`), palette indices, or `null` / `'.'` for empty. Drawing calls chain and take an
*ink*: a colour, or `(x, y, u?, v?) => colour` for per-pixel rules. Options and defaults: each export's comment in
`tools/pixel-kit/pixel-kit.mts`.

| Group | Exports |
|---|---|
| Palette | `createPalette(def, { shadow, light })` (ramps `['#hex', …]` or `{ colors, role, shadow, light }`; `stone` of 5 gives `stone0..stone4`); on the palette `id name rgb hex lum ramp rampOf ids lighter darker step lightMap darkMap mixMap litMap mergeMaps describeMap map toMap nearest fromImage swatch buffer warnings`; `suggestRamps`, `growRamp`, `toRGB` |
| Noise | `rng` (mulberry32), `hash2`, `noise1`, `noise2`, `fbm1`, `fbm2` (seamless over the width) |
| Buffers and masks | `pal.buffer(w, h, { ox, oy, wrapX })`, `new K.Mask(w, h, opts)`: `get set clear fill rect hline vline line disc ellipse poly dither each clone flipX bounds trim pad over under`; buffers add `at setIf setEmpty stamp recolor shade mask rim bounce outline toRGBA`; `Mask.from`; `paint(buf, mask, spec)` (`body rim rimSide rimSideTo shade under rim2 tex core coreStart coreStep light against`) |
| Sprite finish | `finish(buf, { rim, under, bounce, outline, emissive, warmEdge, pad })`, `warmEdge`, `selfOutline`, `selectiveOutline` |
| Dither style | `setDitherStyle('none' \| 'light' \| 'heavy' \| {…})` (the kit starts in the game's style: `pixel-kit-style.mts`), `ditherStyle`, `DITHER_STYLES`, `cleanLevel` |
| Dither and air | `BAYER4`, `dither`, `ditherFill`, `vramp`, `ditherField`, `fogFade`, `footFade`, `mist` / `mistStripe`, `mistBands`, `distanceFade`, `castShadow`, `shadowLevel`, `darkCore`, `edgeLift` |
| Fog | `fogLayer`, `frontWisp`, `fogStack` (`{ back: [fog-1, fog-2], front }`) |
| Light | `glowLevelSmooth` (unbanded), `glowLevel` (banded), `glow`, `LIGHTS`, `ADDITIVE`, `GLOW_OFFSETS`, `lightGlows`, `GLOW_BANDS`, `lightPool`, `shadeImage`, `vignette` (`mode: 'guard' \| 'step'`), `vignetteZones`, `vignetteMasks` |
| Images and frames | `createImage`, `toRGBA` (1-bit alpha), `blit`, `addImage`, `upscale`, `compose`, `drawLayer`, `composeFrame` (`afterTerrain`, `afterParticles` hooks), `frameLight` (`remap`), `packSheet` (`points`, `allowEmpty`), `auditImage` |
| Terrain and masonry | `terrain(pal, rows, theme)`, `blocks`, `masonry` (`MASONRY_UNITS`), `grassTuftFrames`, `swayFrames`, `swayIndex`, `LEAF_CLUSTERS` |
| Measurement | `ditherStats(img, region, { pal, layer })` (`share minShare relaxedShare covShare speckleShare offPalette verdict` and their maps), `ditherIn`, `ditherMap`, `rimStats`, `lightStats`, `lightBudget`, `masonryBands`, `loopHitch`, `MOODY_TARGETS`, `downsample`, `dumpRegion`, `frameDiff`, `colourCounts` |
| Scenery | `heightline`, `fillBelow`, `pineMask`, `roundTreeMask`, `branchMask`, `bareTreeMask`, `forest`, `cloudMask`, `shadeClouds`, `stars`, `orb`, `vine`, `hangVines`, `tuft`, `fogBand`, `shafts`, `courses`, `litWindow`, `frameAt` |
| Particles | `particleFrames`, `particleColor`, `particleAlive` |
| Node (`pixel-kit-node.mts`) | `savePng(path, img)` (an RGBA image or a PixelBuffer), `loadPng(path)`, `encodePng(img)` |

- Make wrap-x layers a multiple of 4 wide (dither wraps) and of the noise `cell`; `heightline` and `fbm1` are seamless
  over the width.
- Indexed buffers hold up to 65534 colours; additive `glow` is the only call that leaves the palette (`{ pal, map }`
  stays on it).
- In the heavy style `glow` is unbanded unless `banded: true` or `min`; `vignette` defaults to `mode: 'guard'`
  (`'step'` remaps into ink); `castShadow` to the classic profile (`profile: 'linear'`); `terrain` dissolves its core
  (`dissolve: false` turns it off); moody-pixel's frame target is 9-17%. A light or none game gets its own defaults
  from `pixel-kit-style.mts`: no call is needed.
