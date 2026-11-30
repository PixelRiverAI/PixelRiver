# Images: the Images API options and Codex's own image tool

Read before making images with `pixelriver image` beyond a plain PNG, and in Codex when there is no OpenAI key.
Art rules and prompts: `pixelriver-target-art`.

## `pixelriver image` options (OpenAI Images API)

- **Model:** discovered from `GET /v1/models`, never named from memory. Since 2026-11-04 that is
  `gpt-image-2.6-sunburst` (the default: detail, consistency across edits) and `gpt-image-2.6-flare` (`--fast`).
- **Format:** the `--out` extension picks it: `.png` (default), `.webp`, `.jpg`, `.gif` (animated), `.svg` (vector).
- **`--transparent`:** PNG, WebP or GIF. The models cap opaque pixels at alpha 250-254, so `pixelriver image`
  raises them to 255 and says `alpha raised` (a sprite would otherwise be faintly see-through).
- **`--quality low|medium|high|xhigh|max`:** `low` for drafts and bake-off candidates; compare higher settings
  for finals. **`--complexity low|medium|high`:** how much the model plans before drawing (default `high`; `low`
  suits a focused edit such as a recolour; no extra fee).
- **`--size WxH`:** multiples of 16, at most 3840 px an edge and 3:1 (above 2560x1440 is experimental).
- **Sprite strips:** 2.6 keeps one character consistent across a one-row strip in a single image: "one row of N
  equally spaced frames of <character> <action>, side view, identical design and scale in every frame,
  transparent background, no text, no grid lines" at a 3:1 size (`--size 1536x512` for 4-6 frames). Check
  the spacing up close (`pixelriver zoom`) before slicing.
- **Animated GIF:** `--out walk.gif --frames N --frame-ms N` (2-16 frames, 20-2000 ms each; `--size 512x512` or
  `auto`). To animate a still, add `--ref <still.png>` (the edits endpoint). A game plays a sheet, not a GIF:
  `pixelriver sprite frames walk.gif --out walk-sheet.png [--cols N]` writes the PNG sheet and `walk-sheet.json`
  (frame size, layout, each frame's ms, loop), with provenance made from the GIF's. Every frame is the GIF's full
  size: trim or scale in the engine, or `pixelriver sprite clean` each frame for pixel art.
- **SVG:** `--out icon.svg` (prompt only: one per call, no `--ref`). The image model draws a reference image and a
  text model writes the SVG from it (`svg.model`: the newest general GPT text model, or `--svg-model` /
  `PIXELRIVER_SVG_MODEL`). Its tokens are billed at that model's text rates, outside the usd estimate (a note
  says how many). The result is static vector art (no scripts or embedded rasters): UI icons, logos, HUD shapes.
  Open it in the browser to check it before use.
- **Markup edits:** `--ref <image.png> --markup <layer.png> "<what to change>"`: the layer is a transparent PNG
  the size of the first `--ref`, with marks (a circle, an arrow) where the change goes. Draw it in code or let
  the user draw it; never flatten the marks onto the image; not with a mask.
- None of these go to Codex (`--provider codex` is refused) or to the Batch API.

## Inside Codex: your own image tool, no key

When the session runs in Codex, the session brief says `images: no API key needed` and `pixelriver
capabilities` shows `host … yes`: you can make images on the user's Codex sign-in, with no OpenAI key.

1. Use your built-in image tool (`image_gen` through the `imagegen` skill, or `$imagegen` in a prompt) with the
   whole prompt (the style block from `art/direction.md`), `transparent_background` for sprites, and reference
   image paths to edit or match an image.
2. It saves a PNG under `~/.codex/generated_images/<thread>/` (about 1254x1254). Copy it into the game
   (`.pixelriver/drafts/images/` for drafts and target frames, the asset folder for shipped art) and resize or
   trim it in code. A transparent one has its opaque pixels at alpha 252-254 (faintly see-through): set alpha 250
   and over to 255 in that step.
3. Record it: `pixelriver provenance add <file> --source codex-native-image.host --how "<the prompt>"`; after
   a resize or trim, `pixelriver provenance derive <file> <shipped> --processing "<what>"`.
4. It makes PNGs only, with no size, GIF, SVG or model choice. For those, or for many images, ask the user for
   an OpenAI key (`pixelriver keys add openai`) and use `pixelriver image`.

Image turns use the Codex usage limits 3-5 times faster than other turns.
