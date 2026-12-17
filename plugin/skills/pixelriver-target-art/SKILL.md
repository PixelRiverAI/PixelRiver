---
name: pixelriver-target-art
description: Use whenever target images, concept or reference pictures, "what should it look like", art style, pixel art, which method or service should make an art aspect, an art bake-off, or generating or drawing game art, sprites, textures, icons or backgrounds come up in a PixelRiver project, and always during the PixelRiver new-game interview. Sets the visual bar and makes the art.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Target frames and game art

**Game art goes through recipe runs.** Before making a file the game will load: `pixelriver recipe list`; one fits:
run it; none: `pixelriver recipe run custom …`; made outside a run: `pixelriver made` (`pixelriver guide
asset-recipes`).

## Calling the PixelRiver CLI

Run `pixelriver <command>` unpiped (no tail, head, grep, cut, sed: it fits one view; `--json` to parse;
on Windows the Bash tool has it on PATH where PowerShell may not). Else run the stable
launcher: in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>`; in PowerShell, which
reads that `${...}` as empty, the path the session-start hook's `PixelRiver CLI:` line prints (else
`node "<this skill's folder>/../../cli/pixelriver.mjs"`).
Subagent prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path.
Load skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>;
Copilot or VS Code: its skill tool or /pixelriver:<name>); only a host with none reads `<this skill's folder>/../<name>/SKILL.md`.
`pixelriver guide <name>` prints a reference (long ones by `--section "<heading>"`; no name lists them); prompts
name it, never a plugin path.

## Asset helper prompts

Every helper or workflow prompt that makes assets names its
`pixelriver wiki brief <area> --for assets --out .pixelriver/briefs/<name>.md` path (at least
`pixelriver wiki brief art --out .pixelriver/briefs/<name>.md`): references/prompts.md §7.

## Capabilities first

`pixelriver capabilities --json` lists this machine's image options (OpenAI, Gemini, Codex, ComfyUI, the
preferred one) and Playwright/Chromium; a host's own image tool serves a recipe step. Never print or
ask for keys. **`pixelriver image` itself uses only OpenAI** (the vault key or `OPENAI_API_KEY`) **or
Codex** (a sandboxed `codex exec` on the user's Codex plan; on Windows only with Codex's Windows
sandbox on). Every other image source (providers such as PixelLab, Recraft, fal or Gemini, local
servers such as ComfyUI, desktop apps such as Aseprite) is in
`pixelriver services status --need image-gen,image-edit,sprite` (under Codex: `services_status` with
`need`) with its state and how to call it (`pixelriver http`, its MCP server or app: `pixelriver-services`).
Use the `ready`, `free` and `unverified` ones; `pixelriver services suggest --need sprite` ranks them. A
missing OpenAI key: `pixelriver keys add openai` opens a page where the user pastes it (under Codex, call
`keys_add`: on Windows, for an approved card, it opens the page itself, else relay the absolute
command it gives).

## Pixel art games

When the look is pixel art (the `pixel-art` trait, or a pixel look on `art/direction.md`), read
[references/pixel-art.md](references/pixel-art.md) before writing the art direction, any image
prompt or any drawing code: the bar (specific, lived-in detail), the default grid (640x360;
320x180 only for a retro feel), the crisp rules (one pixel grid, whole-number scale, no blur, hard
edges), colour ramps, juice on the grid, and where the brief lives. The game's style wins over its defaults
(`pixelriver styles show`, [references/style-recipes.md](references/style-recipes.md)), and a creator's picture's
measured art grid and sizes win over the style's default resolution (`styles guess` prints `art grid:`; `pixelriver
scaffold --pixel-art --short <its rows>`); drawn in code:
[references/pixel-kit.md](references/pixel-kit.md).

## The visual bar: three ways in

For a sent Studio brief, use [the chosen targets](references/game-targets.md#4-the-lock)
before offering anything else. In chat offer these routes.

- **A picture they already have** (free, instant; offer it to everyone, early): a screenshot of a
  game whose look they want, a sketch, a photo. Ask what it is FOR (unless they said): how this game should look while
  running (a target frame), a character/place reference, or a mood/palette inspiration. Lock a
  chosen target (`pixelriver targets lock`); a shot of another game sets the look, not a promise
  to contain its characters or HUD (say so).
- **Straight to in-game target frames**, when they can already describe the look.
- **Start from the look**: a few mood or concept images to react to, then target frames from what
  they picked.

## Target frames are in-game screenshots, not concept art

**The bar is a screenshot of the game, not a painting of it.** A painting can never be matched by a
realtime frame, so the fix loop never ends; a synthetic game frame with a HUD (same
framing, camera and UI as the real game) can be matched.

**Plan frames from the game's states, places and characters**, one frame each: core gameplay
mid-action (always, and first), the title screen if the game has one, then each that looks
different (a boss, a shop, game over, a second biome). The count follows the game's type and scale
(small arcade 3-6, large adventure 12-20). Never invent states to reach a number. Frames that look
alike are worse than one frame.

**Write each prompt in two parts** (templates and a full example in
[references/prompts.md](references/prompts.md)):

1. **The state paragraph first**, one that could only describe THIS state: what is on screen, who
   is doing what, the dominant colour and light, what the player feels at that instant.
2. **The shared spec block**, identical across the set (prompts.md section 1): the in-game
   screenshot wording, the camera, the HUD this game actually has with legible text, the palette
   hexes with their roles, the style rules (a picked style: [references/style-recipes.md](references/style-recipes.md))
   and on-screen sizes, the avoid-list and the negatives (no border, callouts, character sheet,
   watermark or letterboxing; not a poster or key art).
   Never write "cinematic", "octane render", "8k", "artstation", "highly detailed", "dramatic
   lighting" or "concept art".

Before generating, read only the first paragraphs of the set: each must name a different subject,
dominant colour and action. Rewrite one if two read alike. A style round
is the exception: one state, the style varies.

```bash
pixelriver image --prompt-file .pixelriver/drafts/prompts/<state>.txt --purpose target --size 1536x864 --out .pixelriver/drafts/images/<state>-1.png
```

- The file holds the state paragraph and the spec block (no shell quoting).
- Sizes: the game's own aspect, so the frame and a capture line up edge to edge: `1536x864` for 16:9,
  `864x1536` for 9:16 portrait, `1024x1024` square (`pixelriver compare` and `scene regions` match the heights:
  a 3:2 `1536x1024` frame covers only the middle 84% of a 16:9 capture's width). `--n 2` gives two options of one state.
- Provenance (the whole prompt) is recorded automatically; copy a prompt you reuse onto the wiki
  page.
- **Open each image and look at it.** Right camera? Readable HUD? Reads as a screenshot, not a
  painting? Palette right? If the "no text" tendency won or it looks painted, regenerate with the
  fix stated first and insistently.
- **Scale drift, before the look review:** on each frame compare the player's and key objects'
  heights (shares of the frame) with what its prompt asked for; where it drifts, regenerate or adopt
  its scale, and tell the user which ([matching-the-look.md](references/matching-the-look.md) §1).

## The look review, the lock, Game Targets

- [Look review](references/look-review.md): a round in the game's Home page, a check, an X
  or neither per image plus marked notes (also attach the images with your host's file tool, before
  the link line). "You choose" or unattended: [references/target-frame-judging.md](references/target-frame-judging.md).
- Each round gets a summary and your decision: a narrower round or the lock, which stores each
  state's lead at `pixelriver/wiki/art/targets/<state>.png`. Then write Game Targets, the checkable list
  the plan and the target checks use: [references/game-targets.md](references/game-targets.md).
- Images are candidates until locked (Target frames: "Pending lock (round <r>): <draft paths>").
- **No capability:** say so once; offer a picture they have, a target frame drawn in code
  (references/code-art.md §8) or a written spec; record the outcome on `art/direction.md`. A decline, in their words: `pixelriver project set look=waived --user-approved "<words>"`.

## Matching the look (right after the pick)

Sourcing exists to get the chosen target's look (and the user's reference or cover) into the
running game, not to try many methods. Right after the pick, do the **Scale read** on the
core-gameplay frame (its drift from the prompt was checked before the look review): the player's
and key objects' heights and the layout the camera shows, as shares of the frame, converted to
logical px under `art/direction.md` Resolution and on-screen sizes; tell the user wherever
readability forces a different size. Then, per art aspect, break down what makes the
target look that way and name its deciding features; weigh every usable method, asset recipes
first; use the one that clearly fits, or bake off only the 2-3 credible ones in the game, judged blind.
Tell the user each family's method class (reference only, drawn in code, imported model, rigged
and animated model, textured production model, or other words): a target image does not decide the
method. Write it on `art/direction.md` `## Look breakdown` (3D: a `- Class:` line), settled by the
art trial's end; then gaps close inside the method. Method, scale read, record format, worked example:
[references/matching-the-look.md](references/matching-the-look.md).

## Grading the game against the target

Gradeable axes only: **palette** (same hues in the same roles and proportions), **silhouettes**
(tellable apart by outline at the same scale), **scale** (player and key objects the same share of
the frame), **composition** (same regions busy and clear, same focal point), **contrast**
separation, **lighting direction**, **UI legibility**, **visual density** (objects and materials,
never noise: speckle, jitter or grit added to raise the number is a gap). Then every
technique the target shows (materials, wear, light, VFX, animation) per discipline:
[references/scene-review.md](references/scene-review.md). Flat shapes with no counterpart
in the target (hard bands used as light or fog) are gaps. Every finding names an axis and a change
to the game, never "regenerate the target". Open the target first, then
`pixelriver compare <capture.png> <target.png>`: a sheet plus numbers at the game's logical height
(`--height N`), with density, the speckle share and a 3x3 region readout that flags regions empty
in the capture but busy in the target. Re-measure after each Target-match change; a gap still above
about 30% on density or composition stays an open item, or a known gap the user accepts, never a
note. At Finishing the gaps go to `art/direction.md` `## Target match` (Axis | Gap | Game change);
with Game Targets these axes score the state-frame targets, and once `pixelriver targets check` is
complete, write only a link to /targets/game-targets.md there; no target frame: "n/a: no target frame".

## In-game art

**Target, reference and draft images never go into the game**: not as backgrounds, not cropped,
not sliced, not traced by a tool. They are the bar.

**Generated assets (when allowed)** are a run's painting step (`--purpose asset`). If it is refused because
`PIXELRIVER_IMAGE_SCOPE=targets`, or no capability exists, draw the art in code (next point) and do not
route around the refusal with direct API calls, other tools or another image service. An aspect
whose source is recorded (`pixelriver/project.json` `aspects`, from the user or a bake-off) keeps that
source for every later asset of it.

- Every prompt carries the shared style block from `art/direction.md`: palette hexes, rendering
  style, outline, light direction, camera angle (templates in references/prompts.md).
- Sprites: `--transparent --size 1024x1024`, one object or pose per image, centered, full body.
  Frames: one character holds in a 3:1 one-row strip or animated `.gif` (services skill,
  images.md), made by the `animated-sprite` recipe (pixel-art.md, Animation); else animate one
  key pose in code (tween, squash and stretch, bob, tilt, flash), or make each further pose with
  `--ref <key pose.png>` (repeatable), then check the clip. Pixel art ships cleaned to its grid by the Sprite
  recipe's clean step (`pixelriver sprite clean`, its `palette` input; on native-size-mismatch: paint again, or a
  fork with `clean.fit`; pixel-art.md section 9), checked up close with `pixelriver zoom` and side by side with
  `pixelriver sheet`.
- Backgrounds, UI, where an asset goes, its screenshot check and its `assets/<slug>.md` page:
  references/prompts.md §8.

**Art drawn in code** (when generation is refused or unavailable, or simply fits the style better)
is finished art, not a placeholder: silhouettes first, a 3-value ramp from the palette, a
consistent light direction, outlines, procedural animation, glow and particles. Techniques for
Phaser, Three.js and DOM/Canvas: [references/code-art.md](references/code-art.md); for pixel art,
[references/pixel-art.md](references/pixel-art.md) takes precedence where they differ.

When an art trial is needed, and what art drawn in code writes instead:
[references/art-trial.md](references/art-trial.md); for 3D a rigged hero, `pixelriver model check`
clean, sized with `fitModel`, idle to hurt in the game camera.
