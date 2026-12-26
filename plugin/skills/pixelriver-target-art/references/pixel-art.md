# Pixel art

Read this when the game's look is pixel art: before the art direction, an image prompt or drawing code. Two things
matter: the art must be **crisp** (real pixels, nothing blurred) and **rich** (the detail, light and finish of a
commercial pixel game).

Where rules differ: this file wins over the general art, prompt and polish pages. The game's style wins over this
file's defaults, which are the Modern Pixel `hi-bit` look (`pixelriver styles show`; [style-recipes.md](style-recipes.md)).
A creator's picture's measured grid wins over both for resolution and on-screen sizes: when `styles guess` prints its
`art grid:`, the game draws at that grid (`pixelriver scaffold --pixel-art --short <its rows>`, 90-1080). The crisp
rules always hold.

Drawing in code: [pixel-kit.md](pixel-kit.md) (`pixelriver pixel add`; the kit starts in the game's dither style). A scene
that needs a team of artists: [pixel-studio.md](pixel-studio.md). Everything else is your call.

## Contents

1. The bar
2. The brief, and where it lives
3. Crisp, and three ways to light
4. Colour: as many as the look needs, all deliberate
5. Resolution and readability
6. Craft
7. Juice on a pixel grid
8. Self-check
9. Image models

## 1. The bar

A target frame the user picked sets the look (palette, composition, density, light). This section
sets the finish. Aim for a store-page screenshot from a commercial indie pixel game: art people
would screenshot and share. Not "good for code-drawn art", not a prototype, not vector shapes
scaled down. By default that is a fine-grained, modern pixel look (section 5); in a side view,
wide, layered scenes with life in every layer.

- **Specific, lived-in detail** that tells you about the place and the people in it: chipped paint,
  rust streaks under a gutter, laundry on a line, scorch marks on a hull, bullet chips in a wall, a
  flickering terminal, whatever this world would have. Generic shapes (a box house, a triangle
  mountain, a blob tree) fail the bar even when they are crisp.
- **Materials you can name at a glance**: tile rows, stone courses, wood grain, riveted plate,
  snow, foliage clusters, each with its own texture and its own response to light.
- **Light that tells the time and the mood**: a key light with hue-shifted shadows, secondary
  lights (windows, lamps, fire, screens) that spill onto nearby surfaces, rim light where things
  are backlit.
- **Depth and atmosphere**: in a side view, several layers between the player and the horizon,
  each with its own detail and light (far landmarks catching the light, a lived-in middle distance,
  dark foreground framing), with air between them: mist, haze and light shafts drawn as stepped
  bands. Top-down, depth comes from ground texture, cast shadows, overhangs and height levels.
- **Life**: cloth, hair, smoke, foliage, particles and flickering light move; idles breathe.

**Detail without noise.** Every cluster of pixels should be nameable ("a nail head", "a glint on a
blade", "a crack"). Random speckle, per-pixel colour jitter and soft haze are not detail: they read
as dirt or blur.

## 2. The brief, and where it lives

The look is decided once, in writing, before anything is drawn or generated, so every sprite of the
game shares one grid, one set of colour ramps and one light. Write it as a director's brief: concrete
and vivid, with real numbers and hex codes.

- **For the set**, on `art/direction.md`:
  - Resolution and on-screen sizes: the logical resolution, the scaling rule and the player's size
    in pixels.
  - Palette: the template's layers (key, ramp families by purpose, hierarchy rules, reserved signals); one row per
    ramp with its anchors dark to light, steps, where used, value range and what it must never do. Anchors seed
    ramps, never cap the palette.
  - Shading and lighting: the key light, the grade and how glows are drawn.
  - Silhouettes and readability: the outline rule.
  - Animation style: frame counts; each gameplay timing (a hit flash, an attack window) is a knob row on
    `design/feel.md` `## Tuning`, linked from here, never restated.
  - Avoid: what the look must not have.
- **For each asset or asset family**, on its `assets/<slug>.md` page (Prompt or recipe): what it is,
  the specific details that make it this place or this person (list them), its materials, light,
  size and motion. Code-drawn assets and image prompts are built from this text.

This is the level of specificity to aim for. It is an excerpt from a brief for a different scene:
borrow how specific it is, not what it contains.

> Build the woman procedurally, ~16x28 logical pixels: wide-brimmed straw sun hat that overhangs
> the face, loose strands of hair catching the wind, low bun, sage sundress flaring at the hem,
> short apron, bare forearms, simple dark shoes, and a watering can held in her right hand with a
> long spout. Backlit by the low sun: a 1-pixel hot gold rim light along her back-facing edge (hat
> brim, shoulder, arm, dress edge), with the front of her body in cooler shadow tones. [...] The
> cottage corner with porch step and window box, fence, and 3 raised flower beds along a sloping
> stone path; [...] foreground framing elements (dark silhouetted tall grass and a leafy branch
> hanging into the top corner). Long cool shadows stretch from the fence, beds, and character away
> from the sun. Foliage sways 1 pixel on a slow breeze cycle.

Build to the brief, hold the result against the brief and the bar, and revise.

## 3. Crisp, and three ways to light

Blur is the one thing that makes pixel art look broken, so the rules on pixels have no exceptions. Light has a choice
of three ways, at the end of this section.

- Draw the game on a **pixel canvas at the logical resolution** from `art/direction.md`, then show
  it scaled by a **whole number of device pixels** per logical pixel. Smoothing stays off
  everywhere: `imageSmoothingEnabled = false` on every canvas context (and again after any resize,
  because setting a canvas's width or height resets it), `image-rendering: pixelated` in CSS, and
  `pixelArt: true` (or nearest filtering) in the engine.
- **The PixelRiver scaffolds render at device resolution through a fractional zoom** (sharp shapes and
  text, but uneven pixels). For a pixel-art game, replace that view (`pixelriver scaffold <engine>
  --pixel-art [--short N]` ships it in `core/scale.ts`). Fix the logical short side (`short` = 360
  by default, 180 for chunky), take `dpr = devicePixelRatio` and the scale
  `k = Math.max(1, Math.round(Math.min(innerWidth, innerHeight) * dpr / short))`, then step k by
  one while the logical short side (the device short side / k) is outside about 300-450 (150-225
  for a short of 180). The logical size is the window's device size divided by k, rounded down: a
  1920x969 window gets 640x323 at 3x (a floor would give 960x484 at 2x, every sprite a third
  smaller), a portrait phone about 390x844; never a fractional zoom. Size the canvas to the
  logical size times k in device pixels, with a CSS size of that divided by `dpr`, and round its
  offsets to whole device pixels (`Math.round(x * dpr) / dpr` in CSS). Phaser: use
  `scale.mode: Phaser.Scale.NONE` (FIT resizes the canvas by a fraction again) and set the
  camera zoom in `game/view.ts` to that whole number.
- **Frame for the smallest view**: the HUD and the gameplay framing (what the player must see
  ahead, the HUD's margins) work at a logical short side of about 300; the extra rows of a bigger
  view are scenery, never needed to play.
- **"Higher resolution" or "more detail"** means a larger short side (540, say) at a whole-number
  scale, or bigger sprites on the same grid; never a fractional stretch. A user's wording never
  replaces these rules: if a request seems to need a fractional zoom, ask.
- **Integer coordinates only.** On the pixel canvas, use nothing that anti-aliases edges: no `arc`,
  `ellipse`, `stroke`, path fills, rotation or non-integer scaling. Shapes, curves and lines are
  plotted pixels.
- **One pixel size everywhere**: game art is never drawn at display resolution, no sprite is scaled
  differently from another, and nothing rotates except by 90°. Draw an extra frame instead. Text on
  the pixel canvas uses a bitmap pixel font (`fillText` anti-aliases): the starter's `drawPixelText()`
  or `drawPixelTextCentered()` (`src/core/pixel-font.ts`, whole font pixels, an outline one font pixel
  wide); in Phaser, a text in that font at 16, 24 or 32 px with no stroke and no scale tween (a hard
  shadow at blur 0 outlines it). Every other word of the game uses the same 5x7 font, drawn in code (no font
  file): `usePixelFont()` registers it as `"Pixel 5x7"`, for whole multiples of 8 px. Never let them fall
  back to a system or monospace font beside the pixel art; a pixel font of the game's own may take its
  place.
- **No blur, ever**: no `filter: blur`, no `shadowBlur`, no smooth gradient painted at display
  resolution, no smoothed upscale, no blurred backdrop.
- **Hard sprite edges**: transparent sprites have 1-bit alpha, with no half-transparent fringe that
  halos on other backgrounds.

**Three ways to light.** The game's style names one; else choose by mood and write it on `art/direction.md` Shading and
lighting. In all three, a smooth or stacked semi-transparent falloff painted straight onto the art is wrong: it reads as
blur and scatters one-off colours.

- **Banded** (the default; bright, flat or generated art): glows, light pools, shadows and haze are 2-4 hard-edged
  bands, each a flat colour from a ramp, a one-step-brighter remap of what lies under it, or a dim flat colour per band
  drawn with additive blending (ADD). Ordered dither between two ramp colours suits flat fills (sky, a wall). Never
  dither light over detailed or generated sprites: it reads as checkerboard noise. There is no dither share to reach
  (`pixelriver pixel stats` reports it as information; a no-dither style has a 2% cap).
- **Heavy dither** (`moody-pixel`): an unbanded ordered falloff over everything but sprites, as its recipe says
  ([recipes/moody-pixel.md](recipes/moody-pixel.md)).
- **Live light** (dark, lamp-lit or atmospheric games whose art you draw): paint sprites and tiles in plain unlit
  colours at the logical size, each with a normal map, plus an occlusion mask for the walls. Compute lamps, cast
  shadows, bounce, fog and reflections in a WebGL pass at that same logical size. Finish with one 4x4 ordered dither,
  then the whole-number upscale, so smooth light settles into pixels. Lights can then move, flicker and throw real
  shadows. Generated sprites come with baked light and no normal map and turn to checkerboard under it: use bands for
  those.

## 4. Colour: as many as the look needs, all deliberate

- **No colour limit.** Use what the light and materials need; a rich scene may use well over 100
  colours. Use a retro-style limit only when the game's look asks for one.
- **Deliberate** means every colour comes from a ramp you defined (per material, per light), never
  from an accident such as anti-aliasing, scaling, blur or jitter. Share the ramps across the set so
  every sprite belongs to one world.
- **Every generated asset is snapped**: each `pixelriver sprite clean` keeps `--palette`, and each asset
  set snaps to its own subset of the `art/direction.md` ramps (the houses' ramps, the props'
  ramps: every grown step under the Palette's Ramp steps, never the anchors alone). Kept, the snap held 11 house
  sprites to 48 colours; dropped, 12 sprites carried 6,638
  colours and read as a different, muddier set.
- **"More colours"** widens ramps or adds ramps on `art/direction.md`; it never drops the snap.
  When a snap flattens a material or shifts its hue (granite turned blue, cars purple), that
  material has no ramp: add one and clean again.
- **Hue-shift every ramp**: shadows move toward the ambient hue, highlights toward the light's hue,
  and saturation peaks in the midtones. Grade everything for the scene's light. Farther layers lose
  contrast and saturation toward the sky colour.

## 5. Resolution and readability

- **Default: 640x360** (16:9, a short side of 360: it fills a 1280x720 window at exactly 2x; the
  on-screen scale and other aspect ratios follow section 3). Its finer pixels carry the detail,
  depth and atmosphere of a polished modern pixel game: in a side view, a wide panorama with life
  in every layer. **Go chunky only when the game asks for a retro feel** (the user says so, or the
  look they picked is chunky): 320x180, a short side of 180. A creator's picture's measured art grid
  (say 384x216) wins over both: `--short 216`. Record the choice on `art/direction.md`.
- **Fixed framing** (a view that must not change, such as a single-screen arcade game): a fixed
  320x180 or 640x360 view, letterboxed, at the largest whole-number scale that fits; only when that
  would leave more than 10% of the window unused (a landscape view on a portrait phone) may it fill
  with a fractional nearest-neighbour scale. Record it under Resolution and on-screen sizes on
  `art/direction.md` as, say, "320x180 fixed framing, letterboxed": `pixelriver compare` then measures
  the view where it sits on the capture.
- **The player reads at a glance**: on the default grid a side-view player is about 40-48 px tall
  (roughly 1/8 to 1/9 of the screen height); make the sprite big enough rather than pulling the
  camera in, so the scene stays wide. At 320x180 it is about 28-32 px (about 1/6: chunky games
  sit closer). In a top-down view, size the player against the tiles so it stands out among them.
  The silhouette reads as a solid shape at 1x; exaggerate what identifies the player (hat, tool,
  coat). **A picked target frame's measured sizes override these defaults** (the scale read in
  [matching-the-look.md](matching-the-look.md) section 1, written on `art/direction.md`
  Resolution and on-screen sizes): build to the image the user approved.
- **Contrast where it counts**: the player has the most contrast against whatever is directly
  behind them where they move. Keep that band calm; above and behind it, the background can be as
  rich as you like.

## 6. Craft

- **Lines and shading**: one outline rule for the set (a coloured selective outline, darker on the
  shadow side, or none). Lines step evenly; curves change step length smoothly; hand-placed
  in-between colours may smooth curves inside a sprite. Deliberate single-pixel accents (glints,
  nails, stars) are good. No pillow shading, and no banding (ramp colours running as parallel
  lines that trace an edge; the stepped light bands of section 3 are fine).
- **Small sprites** are easiest to control as string maps (one character per pixel, keyed to ramp
  colours; see code-art.md). **Big scenes** are layers built from pixel-run helpers (line, disc,
  dithered fill, texture stamps), seeded so they draw the same every time.
- **Depth**: layer back to front, with parallax if it scrolls. Dark foreground framing adds depth
  but stays out of the play area: it never hides the player or a threat. Layers that scroll tile
  horizontally (the left edge meets the right).
- **Motion**: frames, not rotations: walk 6-8 frames (contact, down, passing, up per step), idle 2-4
  frames. Secondary motion (hair, cloth, held items) lags a frame. Animate pose parameters smoothly,
  quantise them to the grid, and change the visible pose at 8-12 fps even when the loop runs at 60.
  Flip horizontally for facing; never redraw with different proportions.

## 7. Juice on a pixel grid

The polish recipes (pixelriver-polish, code-art.md) assume smooth rendering. On a pixel grid, keep the
same feel with pixel-true versions:

- **Screen shake**: whole logical pixels, no rotation.
- **Squash, stretch, lean and hit poses**: drawn frames or a 1 px offset, not scale or rotation.
- **Zoom punch**: skip it, or step between whole-number scales only.
- **Flashes and glows**: a palette fill, a one-step-brighter remap or a hard-edged additive band (a
  dim flat colour, ADD blend); never a soft alpha falloff. Heavy dither and live light: section 3.
- **Particles**: 1-2 px dots that step through a ramp as they age, not scaling or fading.
- **Menus**: anything that darkens, fades or answers the pointer does it with a palette remap, a dither or
  whole-pixel steps, never blur.

## 8. Self-check

Look at each asset enlarged and the whole set together at game scale, with PixelRiver's own tools (no
Python or image library needed): `pixelriver zoom <file> [--rect x,y,w,h] [--scale N]` (a
whole-number N; a decimal or --match resamples, never for judging pixel edges) enlarges a
sprite or a detail of a capture with hard pixels (a PNG; a JPEG, WebP or GIF through Chromium), and
`pixelriver sheet <out.png> <files…|folder>` lays the set side by side. Then:

- **Crisp**: zoom in. Any blurred, half-transparent or sub-pixel edges, mixed pixel sizes, smooth
  gradients or haze? Fix them. Then check the exported sprites:
  `pixelriver sprite check <sprite.png…> --palette pixelriver/wiki/art/direction.md` reports the colours, the
  ones on only a pixel or two (many mean something is blending or jittering; a deliberate glint is
  fine), semi-transparent pixels (must be 0), pixels outside the ramps, a sprite exported scaled
  up, and sprites whose provenance records no palette snap; it exits 1 on semi-transparent or
  off-palette pixels.
- **Look**: open the capture and the target frame, each full size, and fix the five most visible things the target
  has and the game lacks; then judge matching crops (SKILL.md, Grading the game against the target).
- **Polish**: hold it against the bar in section 1. Name the three weakest areas (flat fills,
  generic shapes, empty regions, untextured materials, missing light spill, stiff motion) and
  improve them. The player, the main scene and the title screen are worth several rounds.
- **Set**: the same light direction and ramps everywhere, and sizes that agree (the player fits
  the door).
- **Later gaps**: a look flaw a critic round, a target check or a scene review names on an asset
  goes back to the script or file that draws it: redraw, re-export through a run (a fork of the run that shipped
  it, or a `custom` run to its path, approved with `--replace`; a sprite drawn at load: redraw
  it in its draw function), run this self-check again. A runtime tint, overlay or second layer over
  the sprite is no fix (it changes the ramps and hides the drawing); the next critic packet lists
  the art and source files changed, and the next round checks it.

## 9. Image models

Image models draw "pixel-style" art on an uneven grid with soft edges, so say exactly what you want
and clean the result.

- **Prompts** carry the pixel rules in concrete words: "pixel art at a <640x360> logical resolution
  shown with hard square pixels, every pixel the same size, no anti-aliasing, no blur, no smooth
  gradients", the ramps as hexes with roles, the light direction and the outline rule. For target
  frames this goes in the Style part of the shared spec block (identical across the set), and each
  state's specific details from the brief go in its state paragraph. For an asset, name its size
  and the art-pixel block in image pixels, so the clean finds the grid you meant: "a 40x40-pixel
  sprite, each art pixel a 24x24 block" (960 of a 1024 frame). A fine grid is close to what
  models can draw evenly (640 pixels across a 1536-wide frame is 2.4 image pixels each): open each
  frame and check it still reads as hard square pixels; if it smears, say how big one pixel is on
  screen and generate again. The prompt rules in SKILL.md and prompts.md still apply (no
  "cinematic", "8k" and the like), except that for pixel art the background's "low detail and low
  contrast" applies only to the band behind the player.
- **Assets are cleaned before they ship**, by the Sprite recipe's clean step (its options as `clean.*`), or as a step
  of a `custom` run: `pixelriver sprite clean <in.png> --out <sprite.png> --size <WxH> --palette <the set's ramps>` (a
  palette file, or `pixelriver/wiki/art/direction.md`) trims model output to its subject, finds the
  model's pixel grid (exact for a clean upscale, approximate for a model's soft, uneven grid; an
  estimate with cells more than 1.5x apart between the axes is rejected), takes one colour per cell
  (the most common; `--sample centre` for the centre), snaps colours to the ramps, makes alpha
  1-bit, writes the sprite at its native size and, in a project, writes its provenance record
  from the input's with the steps and the palette (no `pixelriver provenance derive` step follows a
  clean). A flat background around the subject turns transparent when the clean trims to the
  subject (model output, or `--fit`); a clean image keeps its whole canvas and its background,
  and says so (for a sprite: `--fit`, or generate with a transparent background where the tool
  can). When the grid gives another native size than
  `--size` (a soft grid within 3% is fitted to it), it writes nothing (`native-size-mismatch`,
  "subject WxH on a canvas WxH"): regenerate, or use `--fit <WxH>` (the smallest whole-number
  cell at which the subject fits, the most common colour per cell, bottom-aligned; the factor is
  recorded); a subject smaller than `--size`: `--anchor bottom` (bottom centre) or `centre` places
  it pixel for pixel on a transparent canvas of that size. A model's subject a little larger (an eighth at most per
  side) is fitted by default: whole rows and columns of art pixels, the ones most like their neighbours, are left out
  and nothing is blended; a larger one is resampled at a whole-number cell, as `--fit`, and the clean says so (`--near
  refuse` refuses both); one a quarter of the size or less is refused. Never rescale any other way. If it misreads the grid (look with `pixelriver zoom`), pass `--cell N --offset X,Y`; a forced cell
  on an image with no grid of its own is a downsample, and the clean says so: check it at 1x. With
  ImageMagick, use `-sample`, never `-resize` (it blends). Record the command under Integration on
  the asset page, and check the set with section 8.
- **Animation**: the current image model keeps a character consistent across a one-row strip or an
  animated `.gif` (`pixelriver-services` references/images.md), but on a soft grid. The `animated-sprite` recipe
  does it all (`pixelriver guide asset-recipes`); as a `custom` run's step, `pixelriver sprite frames <strip.png> --count N --size WxH
  --palette <the master or the palette> --out <sheet.png>` (or a `.gif`, or several PNG frames) cuts the poses at the
  empty columns between them, cleans them on one art-pixel size, registers them on one ground (`--anchor bottom`,
  `ground` for a jump) and packs the sheet with its frame data; never cut or pack frames in code. `pixelriver sprite
  check <sheet.png> --frames <sheet.json> --count N --size WxH` checks the clip (count, size, empty or cut frames, the
  body's drift across, the loop seam), and `pixelriver sprite scale <in.png> --out <out.png> --at-least 512` enlarges a
  sprite exactly (the master the model is shown). When frames drift, draw them in code from one cleaned key pose
  (the recipe's `drawn` preset), or use a pixel-art service that animates.
- **Many small sprites** (a cast of 16-48 px characters and props): prefer a pixel-art service that
  draws on a true grid (`pixelriver services suggest --need pixel-art`). Image models draw on soft 2-10 px
  grids: one game's raws gave native sizes from 32x21 to 759x501 for 18-176 px targets.
- **Many prompts**: write each to a file and run them as one batch,
  `pixelriver image --batch <manifest.json> --jobs 3` (one log per item, a summary, and a re-run skips
  finished items), or one at a time with `pixelriver image --prompt-file <file>`.

**The user's eye on an animation:** a sprite sheet goes to the look review as an animation (`pixelriver targets review --sheet hero-walk.png=8x1@12 hero-walk.png --scope "Asset: the hero walk"`): they play and step it and put notes on a frame ([look-review.md](look-review.md), "Any content").
