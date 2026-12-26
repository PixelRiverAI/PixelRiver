# Style recipes

A style picked in the style round (or one the user names from the atlas, or the closest one to the creator's picture)
is recorded with `pixelriver styles use <id> --from pick|picture|named|agent` and fills the `Style:` slot of the shared spec
block ([prompts.md](prompts.md) §1). Read it with `pixelriver styles show <id>` (with no id: the game's own style),
never from a file in the plugin. **The game's style wins:** its tells, defaults and recipe override the generic
defaults of [pixel-art.md](pixel-art.md) (those are the Modern Pixel `hi-bit` look). **The creator's own spec wins
over the style:** a size, palette, light or dither rule they wrote stays theirs where a recipe default says otherwise;
log each departure on the decisions log of `art/direction.md` (the rule, the recipe's default, the creator's words),
and ask only where their spec and their target picture disagree. **The creator's picture wins over the style's
defaults for the grid and on-screen sizes:** when `pixelriver styles guess` measured the picture's art grid (its
logical size, e.g. about 384x216 with 4 px cells), the game draws at that grid, or the nearest whole-number grid that
fills the screen, never the atlas default (hi-bit's 640x360), set with `pixelriver scaffold --pixel-art --short
<its rows>`; the hero, tiles and HUD take the picture's measured
sizes as shares of the frame (`--item`, item 3). Record the departure from the atlas default on the decisions log.

1. **The prompt block** is the `Style:` sentence; the game's own rules follow it (outline colour, light direction,
   on-screen sizes). In a style round only this slot changes between frames: same state paragraph, camera, HUD and
   palette roles, so the user compares styles, not scenes. A style with a value key first gets the value pass and its
   Palette slot ([prompts.md](prompts.md) §1), and so does a game whose art direction names its own key: large areas
   at the key's value, for a dark, mid or bright key.
2. **Say what the surfaces have, not only what they lack.** A style block that reads "clean flat colour, no texture, no
   dirt" makes every asset bare. For a simple style name where its richness comes from, as its tells do: gloss, seams,
   bevels, wear, clutter, varied silhouettes, layered light.
   **The avoid words** join `Avoid:`, minus any studio, game or artist name. The reference games are for a person to
   look up: never put a title or a name in a prompt, and the banned words stay banned.
3. **The tells** are what the frame must show; check each in the image before the look review, by measurement where
   a number exists. How a frame is measured follows how the style is drawn: the `technique:` line of
   `pixelriver styles show <id>` (pixel, or any other), which the style line of `pixel stats` names too. Before any
   style is recorded `--style` names it; with no style every dither line is information, and only a
   `- Value key (<state>): …` or `- Light budget: …` line the game's own page holds still gates.
   - **A pixel style** (technique pixel): `pixelriver pixel stats <frame.png> --height auto --style <that pick's id>`
     on a generated frame or a creator's picture (`--height auto` finds the art's own grid); the game's own capture:
     `--height <the game's rows>`. With no `--height`, a whole-number upscale (a 2x capture) is still measured on its
     grid, and the first line says so: at its own size each art pixel is a block and the dither reads as 0%. The dither share gates for moody-pixel (its measured bands, with the rim zone,
     interior, corner and strip lines: its vignette) and for a style whose dither default is none (at most 2% of the
     frame; a share that mostly does not repeat is noise). For a light style, and a heavy one other than moody-pixel,
     the dither lines are information: their own frames run from no dither to a quarter of the frame, so no number
     fails them. Check where the dither sits by eye against the tells.
   - **Any other style** (vector, ink, paint, 3D): `pixelriver pixel stats <frame.png> --style <id>`: the frame at its
     own size, never `--height auto` (it is skipped and says so). The dither lines are information: grain, hatching,
     halftone, paper and shader noise can read as dither. A 3D style with a pixel look (a low-resolution render
     target) is measured at its render target's rows, `--height <rows>` (Measuring a game that is not pixel art,
     below).
   - **The value lines gate for every style** when a value key applies: the value lines check a gameplay frame against
     the style's value key when it has one, and a generated frame outside it is a failed tell; the creator's own
     picture outside it is the user's choice, recorded as a `- Value key (gameplay): …` line under the Palette's Key.
     A style that names no key is held to the game's own `- Value key (gameplay): …` line once the page has one. For
     a style with no pixel grid the value lines alone gate.
   - **On-screen sizes by number:** `--item hero=<x,y,w,h>` (repeatable: the hero, a tile, a HUD pip) prints the
     item's width and height in art pixels and as a share of the frame's ("15.6% of its height"). Measure the same
     element in the target and in the frame and compare those shares; never an eyeballed percentage. The rect is in
     the measured image's pixels: once the picture is resampled to its art grid (`--height auto`, or a 2x capture
     found with no `--height`; the first line's "measured at WxH"), divide the picture's coordinates by the grid's
     scale, or give `--height <its own rows>` to read the picture's coordinates as they are. The share is the same.
   - **The picture's format:** a PNG, JPEG, WebP or GIF is read. A JPEG or a lossy WebP (the atlas's own WebP examples
     are lossy) is named as lossy: its dither, edge and colour-count lines are information, because compression
     changes single pixels; its value lines still gate. Measure the PNG a frame was generated or captured as when
     there is one.

   On a generated frame of a style whose cook-off says image models cannot hold its dither (moody-pixel), the grid,
   dither and rim lines are information, never a regeneration: the game's own art draws the dither in code; the value
   lines still gate. A failed tell (a line that gates and is out, or a tell you cannot see in the frame; a line marked
   information is never a failed tell): regenerate once with that tell stated first and more strongly; if it still
   fails, show the frame anyway, name the missing tell to the user, and carry it onto `art/direction.md` and the Game
   Targets as something the game's own art must show.
4. **The defaults** (resolution, outline, shading, dither, palette character) seed `art/direction.md`; the palette
   hexes stay the game's own, and the value key fills the Palette's Key; a style that names none gets the game's own,
   written from the picked target's measured numbers (`pixelriver pixel stats <target> --height auto --style <id>`).
   The mean band to start from: the measured mean, 15% of it either side and never less than 10, in whole numbers (a
   target at 118: 100-136; at 27: 17-37, about moody-pixel's own 18-36). A mean alone is met by a flat frame too, so
   add where the dark and the light sit: the near-black share as a band around the target's (a target at 17%:
   at least 13% and at most 21%) and the thirds the target sets apart. One line, the parts joined by " · ":
   `mean luminance <lo>-<hi>`, `near-black (luminance < <n>) at least <p>% of pixels`, `near-black (luminance < <n>)
   at most <p>% of pixels`, `<top|middle|bottom> third mean luminance at most <n>` or `at least <n>`, `colours in a
   code-drawn frame at least <n>`; e.g. `- Value key (gameplay): mean luminance 81-111 · near-black (luminance < 40)
   at least 13% of pixels · near-black (luminance < 40) at most 21% of pixels`. Write it as soon as the target is
   picked; the user may move or widen it. `pixelriver wiki lint` checks the line as `pixel stats` reads it (a line
   that does not read holds frames to no key, with a warning).
   **A frame reaches its key with real shadow masses and lights**, as the target does: dark areas drawn dark (a
   doorway, a canopy's underside, the ground under a platform) and lights drawn bright. Never tint whole layers
   (the sky, a far layer) darker or lighter to move the mean: that meets the mean band by flattening the frame to mid
   values. `pixel stats` prints the near-black and bright shares and the thirds beside the mean: a frame whose mean
   is in key but whose near-black and bright shares sit far under the target's has been flattened.
5. **A recipe:** a style whose "how PixelRiver builds it" line names one (`moody-pixel`:
   [recipes/moody-pixel.md](recipes/moody-pixel.md); `neon-vector`: [recipes/neon-vector.md](recipes/neon-vector.md),
   glow on black and Phaser bloom; `toon-cel`: [recipes/toon-cel.md](recipes/toon-cel.md), tinted bands and outlines
   in three.js) is built from it: its numbers, targets and direction sections.
   When the creator's picture is the target, measure it (`pixelriver pixel stats <picture> --height auto --style <id>`:
   `--height auto` finds the art's own grid, and a fixed row count resamples the dither away; a JPEG or lossy WebP
   gives the dither lines as information, so ask for the picture as PNG before the band question; a generated picture with no steady grid is measured again once the palette is
   written, `--height <the game's rows> --palette art/direction.md`); if it falls outside the recipe's dither band, ask the user in a line (the
   picture's level or the recipe's) and file the answer with `pixelriver wiki decision … --changes art/direction.md`
   (pixelriver-new-game references/style-round.md, picture path step 6). The picture sets the look, not the gameplay
   frame's composition (a vista or establishing shot: the game's camera, level and play space set it, the departure
   recorded) nor the hero's saturation (the creator's readability hierarchy sets it, over the picture's sampled
   pixels). A style with no recipe (`pixelriver styles use` says so; `pixelriver guide recipes/<id>` too) is built
   from `pixelriver styles show <id>`, this page and the route's method below.

## Route to method

| Route | Method |
|---|---|
| code-pixel | pixel art drawn in code: [pixel-art.md](pixel-art.md), the kit and its method ([pixel-kit.md](pixel-kit.md), `pixelriver pixel add`), the recipe if any; a scene one pass will not reach: the studio ([pixel-studio.md](pixel-studio.md)); then [code-art.md](code-art.md) |
| code-vector | canvas or SVG drawn in code: [code-art.md](code-art.md); an inked style, its section 7 (Ink drawn in code) |
| code-3d | three.js in code, following the style's "how PixelRiver builds it" line; a painted look paints each material before the post pass ([code-art.md](code-art.md) section 3) |
| imagegen | `pixelriver image` or a ready image service (`pixelriver services status --need image-gen`) |
| 3d-models | a 3D model service (`pixelriver services status --need 3d-gen`) |
| mixed | the routes its needs line names, per part |

The route says how the style can be made; [matching-the-look.md](matching-the-look.md) still picks the method per art
aspect after the lock.

## Measuring a game that is not pixel art (vector, ink, paint, 3D)

Every style whose technique is not pixel is measured this way: a vector or 3D game drawn in code, and a 2D game of
generated, inked or painted art.

- **The capture:** a `{"screenshot": "<name>"}` step of `pixelriver playtest script` writes a PNG of the page. Use
  the desktop size (1280x720, one capture pixel per canvas pixel); phone sizes capture at 2x.
- **The canvas fills the capture.** Bars or page around it count in the value lines: crop to the canvas first,
  `pixelriver zoom <capture.png> --rect <x,y,w,h> --scale 1 --out <frame.png>`.
- **Vector** (canvas, SVG, DOM): `pixelriver pixel stats <frame.png>` in the game (its recorded style),
  `--style <id>` outside it. No `--height`: there is no art grid, and a nearest-neighbour resample turns smooth edges
  into steps and dots.
- **Generated, inked or painted 2D art** (an illustrative or painterly style: sprites and backgrounds from an image
  model or a brush): the same as vector, for the game's capture and for a generated target frame alike. Hatching,
  halftone, paper and brush grain read as dither and speckle there: information, never a reason to redraw.
- **3D:** the same, at the canvas's own size. A pixel look (`pixel-3d`, the retro-console and 32-bit styles;
  `one-bit-3d` too, whose technique is pixel) renders to a low-resolution target and scales it up with hard pixels:
  measure at that target's rows, `--height <rows>` (write the target's size under Resolution and on-screen sizes on
  `art/direction.md`). Pick rows that divide the capture's (180, 240 or 360 at 720). At the capture's own size the
  dither is not read as dither: the atlas's 384x216 1-Bit frame shown at 2x measures 0.0% ordered at its own size
  (`--height 432`) and 11.7% at 216 rows. With no `--height`, a style whose technique is pixel finds an exact
  upscale's grid by itself.
- **What the lines mean there:** `value (whole frame)`, `value by thirds` and `value key` gate, against the style's
  value key or the game's own `- Value key (<state>): …` line (a mid or bright game writes that line). `colours` is a
  floor that smooth edges and shading always pass. `frame`, `rim zone`, `interior`, `corners`, `strips` and
  `speckle` are information. `warm light` is information unless the direction has a `- Light budget: …` line.
- **The look itself:** `pixelriver compare <capture.png> <target.png>`, and the tells by eye at 2-4x
  (`pixelriver zoom`). Compare captures from the same renderer. Saturation and the palette distance are the lit
  pixels' and the near-black share is its own axis, so a glow-on-black frame's background cannot hide a lost hue
  (compare says when both frames are mostly near-black). Its dither numbers are information here; its accent
  lines are not: the strong-colour share and each reserved signal's share hold to the target's (an `accent lost` line
  names one a wash has muted to near zero; `lower` is fewer on screen, or muted: check the sheet).
