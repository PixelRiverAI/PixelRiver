Draw this animation in code with PixelRiver's pixel kit, as one strip of frames: {{brief}}, {{action}}.
Its look: {{look}}
The strip is one PNG row of exactly {{frames}} frames, each {{size}} pixels (width x height), side by side with no gap and no margin: its width is {{frames}} times the frame's width and its height the frame's height. One pixel of the PNG is one art pixel, never drawn larger and scaled down.

1. The run hands you the master: the sprite enlarged by a whole number, every art pixel a square block (the factor is
   its width over the frame's width). The character is that sprite: keep its shapes, outline and colours. When the
   game has no `tools/pixel-kit/` folder, run `pixelriver pixel add`. Read the kit's method for sprites and frames
   (`pixelriver guide pixel-kit`, section 3): the parts as functions of a pose object, so the action is a list of poses.
2. Write the drawing script as `tools/art-<name>.mts` (<name>: the clip's name in lower case with hyphens) and run it
   from the game's folder with `node tools/art-<name>.mts`. Draw each frame on its own buffer of exactly {{size}},
   anchored at the feet, with the feet on the same point of every frame and headroom inside the frame (nothing cut by
   its edges); then copy the frames left to right into one image and write it with `savePng` to
   `.pixelriver/drafts/sprites/<name>-strip.png`: a draft, which the run ships only after approval.
3. Colours: when the run hands you a palette file, its colours only; else the master's colours only. Every pixel
   fully see-through or fully solid (1-bit alpha).
4. Measure the strip before you hand it in. Its width must be {{frames}} times the frame's width and its height the
   frame's height: `pixelriver sprite check <the strip> --palette <the palette file, else the master>` prints its size
   and reports 0 semi-transparent and 0 off-palette pixels. Then cut it as the run will, as a check that records
   nothing (the run records its own cut):
   `pixelriver sprite frames <the strip> --count {{frames}} --size {{size}} --out .pixelriver/drafts/sprites/<name>-sheet.png --no-record`
   and `pixelriver sprite check .pixelriver/drafts/sprites/<name>-sheet.png --frames .pixelriver/drafts/sprites/<name>-sheet.json --count {{frames}} --size {{size}}`:
   no problem, and read its warnings (the ground or the feet drifting, identical neighbours, a hitch at the loop).
5. Look at each frame at 8x (`pixelriver zoom <the strip> --scale 8`), fix the weakest poses in the script, and run
   it again.
6. Hand in both files with the submit command the run printed: `--file image=<the strip> --file script=<the script>`.
   The run measures the PNG (a PNG, 1-bit alpha, {{frames}} frames of {{size}} side by side) before it keeps it, and
   refuses a strip of another size, naming both; then it cuts it into frames, checks the clip, places
   it, and waits for approval.
