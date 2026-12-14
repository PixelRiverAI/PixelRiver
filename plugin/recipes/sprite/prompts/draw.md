Draw this sprite in code with PixelRiver's pixel kit: {{brief}}
Its look: {{look}}
It is {{size}} pixels (width x height), drawn at that size: one pixel of the PNG is one art pixel, never drawn larger and scaled down.

1. When the game has no `tools/pixel-kit/` folder, run `pixelriver pixel add`. Read the kit's method for sprites
   (`pixelriver guide pixel-kit`, section 3) and, when the game has a style (`pixelriver styles show`) that names a
   recipe, that recipe.
2. Write the drawing script as `tools/art-<name>.mts` (<name>: the sprite's name in lower case with hyphens) and run
   it from the game's folder with `node tools/art-<name>.mts`. It draws on a buffer of exactly {{size}} with headroom
   inside it (so `K.finish` never pads it), finishes the sprite with `K.finish`, and writes the PNG with `savePng` to
   `.pixelriver/drafts/sprites/<name>.png`: a draft, which the run keeps as its take.
3. When the run hands you a palette file, draw with its colours only. Make the kit's palette from it with
   `K.createPalette({ <ramp>: ['#hex', …], … })`, each ramp dark to light: from a `.gpl` or `.hex` file or the art
   direction page (its `### Ramp steps` lines), copy its hex colours into ramps; from a palette PNG,
   `K.suggestRamps(await loadPng('<the file>'), { steps: 6 })` gives ramps to name. A pixel off the palette is snapped
   to the nearest palette colour by the cleaning step, which can merge two shades into one.
4. The PNG must measure: exactly {{size}}; every pixel fully see-through or fully solid (1-bit alpha).
   `pixelriver sprite check <the PNG> --palette <the palette file>` reports 0 semi-transparent and 0 off-palette
   pixels. When the run hands you a reference picture, follow its shapes and colours.
5. Look at it at 8x (`pixelriver zoom <the PNG> --scale 8`), fix the three weakest areas in the script, and run it
   again.
6. Hand in both files with the submit command the run printed: `--file image=<the PNG> --file script=<the script>`.
   The run measures the PNG (a PNG, 1-bit alpha, {{size}}) before it keeps it, then cleans, checks and places the
   sprite.
