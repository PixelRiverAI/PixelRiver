# Images: the Images API options, Codex's own image tool and `pixelriver http --out`

Read before making images with `pixelriver image` beyond a plain PNG, in Codex when there is no OpenAI key, and when
`pixelriver http --out` writes an image or refuses one (`no-image`).
Art rules and prompts: `pixelriver-target-art`.

## `pixelriver image` options (OpenAI Images API)

- **Model:** discovered from `GET /v1/models`, never named from memory. Since 2026-11-04 that is
  `gpt-image-2.6-sunburst` (the default: detail, consistency across edits) and `gpt-image-2.6-flare` (`--fast`).
- **Format:** the `--out` extension picks it: `.png` (default), `.webp`, `.jpg`, `.gif` (animated), `.svg` (vector).
- **`--transparent`:** PNG, WebP or GIF. The models cap opaque pixels at alpha 250-254, so `pixelriver image`
  raises them to 255 and says `alpha raised` (a sprite would otherwise be faintly see-through). Each file delivered
  is checked, since a model may ignore or refuse the request: its `deliveredBackground` (in `--json`'s `delivered`,
  the sidecar's outputs and its provenance record) is `transparent`, `opaque` or `not checked` (a WebP with alpha:
  its pixels are not read, so look at it). An opaque file is a `not-transparent` warning whose fix says what to do
  next; never use it as a sprite as it is. The sidecar's `transparent` and `backgroundAsked` are only the request.
- **`--quality low|medium|high|xhigh|max`:** `low` for drafts and bake-off candidates; compare higher settings
  for finals. **`--complexity low|medium|high`:** how much the model plans before drawing (default `high`; `low`
  suits a focused edit such as a recolour; no extra fee).
- **`--size WxH`:** multiples of 16, at most 3840 px an edge and 3:1 (above 2560x1440 is experimental).
- **Sprite strips:** 2.6 keeps one character consistent across a one-row strip in a single image: "one row of N
  equally spaced frames of <character> <action>, side view, identical design and scale in every frame,
  transparent background, no text, no grid lines" at a 3:1 size (`--size 1536x512` for 4-6 frames), from the
  sprite as `--ref` (enlarged exactly first: `pixelriver sprite scale <sprite.png> --out <big.png> --at-least
  512`). `pixelriver sprite frames <strip.png> --count N --size WxH --out <sheet.png>` cuts it at the gaps,
  cleans and packs it (the `animated-sprite` recipe does all of it).
- **Animated GIF:** `--out walk.gif --frames N --frame-ms N` (2-16 frames, 20-2000 ms each; `--size 512x512` or
  `auto`). To animate a still, add `--ref <still.png>` (the edits endpoint). A game plays a sheet, not a GIF:
  `pixelriver sprite frames walk.gif --out walk-sheet.png [--cols N]` writes the PNG sheet and `walk-sheet.json`
  (frame size, layout, each frame's ms, loop, the ground point), with provenance made from the GIF's. Each frame is
  the GIF's full size; for pixel art add `--size WxH` (the frame in art pixels): it cleans every frame on one grid and
  registers them on one ground.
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
2. It saves a PNG under `~/.codex/generated_images/<thread>/` (about 1254x1254). Copy it into
   `.pixelriver/drafts/images/` (drafts and target frames) and resize or trim it in code. A transparent one has its
   opaque pixels at alpha 252-254 (faintly see-through): set alpha 250 and over to 255 in that step.
3. Record it: `pixelriver provenance add <file> --source codex-native-image.host --how "<the prompt>"`; after
   a resize or trim, `pixelriver provenance derive <file> <copy> --processing "<what>"`.
4. **Art the game ships** goes in through a recipe run, never copied into the asset folder: the picture as the
   step after a painting (`pixelriver recipe run sprite --from clean --bring image=<file> …`), or made inside a
   `custom` run's step and handed in with `recipe submit` (`pixelriver guide asset-recipes`, No recipe fits and
   Under Codex). A picture already in the game with no record: `pixelriver made <file> --tool
   codex-native-image.host --what "<the prompt>"`.
5. It makes PNGs only, with no size, GIF, SVG or model choice. For those, or for many images, ask the user for
   an OpenAI key (`pixelriver keys add openai`) and use `pixelriver image`.

Image turns use the Codex usage limits 3-5 times faster than other turns.

## An image from `pixelriver http --out`

An `--out` ending in `.png`, `.webp`, `.jpg` (or `.jpeg`) or `.gif` holds only an image. The answer is written beside
it first and moved in only once it is one, so an answer without an image never replaces a file already there.

- **A JSON answer:** the images it holds, in any vendor's shape (OpenAI's `data[].b64_json`, Gemini's `inlineData`
  parts, a data URL, a base64 field), are decoded into the `--out` (`x-1.png`, `x-2.png`… for several), each with
  its own provenance record (it describes the image, not the JSON). The request an answer echoes back (under
  `input`, `inputs`, `request`, `params` or `parameters`: a Replicate prediction, a Meshy task) is never taken for
  the result. Image data of another type inside JSON (an SVG data URL) is refused (`no-image`): ask the API for
  PNG, JPEG, WebP or GIF output.
- **Another type than the name says:** the image gets its type's extension (`x.png` → `x.webp`), with a warning;
  a raw `image/svg+xml` answer that holds an `<svg` element goes to `x.svg`. When a file is at that name already, it
  is left as it was and the image goes beside the asked name (`x.png.webp`, then `x.png.2.webp`…), with a warning:
  an `--out` named `x.webp` writes over it.
- **Bytes that start like no PNG, JPEG, WebP or GIF:** with a binary `image/*` content type (AVIF, BMP) they are
  written to the `--out` as sent, with a warning naming that type; with a content type that is not an image, or none
  (an error page sent as `application/octet-stream`), they are refused (`no-image`) and kept as `x.png.bin`.
- **No image:** a link to one (the fix gives the `pixelriver http <provider> GET <link> --out` that fetches it), a
  job (poll it with `--until`, then fetch the result), an error page or other text is refused (`no-image`), and the
  answer is kept beside as `x.png.json` (`x.png.txt` for text). An empty answer is refused with nothing kept.
