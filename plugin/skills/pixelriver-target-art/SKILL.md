---
name: pixelriver-target-art
description: Use whenever target images, concept or reference pictures, "what should it look like", art style, pixel art, which method or service should make an art aspect, an art bake-off, or generating or drawing game art, sprites, textures, icons or backgrounds come up in a PixelRiver project, and always during the PixelRiver new-game interview. Sets the visual bar and makes the art.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Target frames and game art

Players judge a game by its look first. Make it the best-looking version you can: a picture people would share. Give
every place its own shapes, light and movement, not a recoloured copy. A plain result that meets the checklist is not
finished.

What reads as plain, and what owners send back most:

- bare one-colour surfaces, or one texture repeating; edges with no wear, seam or bevel
- flat even light; nothing dark where things touch the ground or each other
- props evenly spaced, and nothing between the play area and the horizon
- plants, cloth, water and idle characters that stand still; things that do not react when hit
- capsule limbs, ball-on-stick trees, box houses; a character whose joints or feet are off
- effects in one flat colour, and the same puff for everything

A simple style is no reason to be plain. Its richness comes from shape, gloss, seams, clutter and layered light
(`pixelriver styles show` says where).

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## Three ways to set the look

A sent Studio brief already holds the chosen targets: use those ([game-targets.md §4](references/game-targets.md#4-the-lock)).
In chat, offer:

- **A picture they have** (free; offer it early): a screenshot of a game whose look they want, a sketch, a photo. Ask
  what it is for unless they said: how this game should look while running, a character or place reference, or a mood.
  A shot of another game sets the look, not its characters or HUD: say so. Lock a chosen target with
  `pixelriver targets lock`.
- **Straight to target frames**, when they can already describe the look.
- **Start from the look**: a few mood images to react to, then target frames from what they picked.

No image capability: say so once, then offer a picture they have, a target frame drawn in code
([code-art.md](references/code-art.md) §8) or a written spec, and record it on `art/direction.md`. A decline, in their
words: `pixelriver project set look=waived --user-approved "<words>"`.

## Target frames are in-game screenshots, not concept art

A realtime frame can never match a painting, so that fix loop never ends. It can match a synthetic screenshot with the
game's own framing, camera and HUD.

**Plan the frames from the game's states, places and characters:** core gameplay mid-action first, then the title,
pause and settings, each a picture of this world at that moment (`pixelriver guide interface-design`), then each state
that looks different (a boss, a shop, a second biome). A small arcade game needs 5-8, a large adventure 12-20.
Never invent states to reach a number.

**Write each prompt in two parts** (templates and examples: [prompts.md](references/prompts.md)):

1. **The state paragraph first**, which could describe only this state: what is on screen, who does what, the dominant
   colour and light, what the player feels. Read the paragraphs of the set before you generate: rewrite one if two
   read alike.
2. **The shared spec block**, identical across the set: the in-game screenshot wording, the camera, the HUD with
   legible text, palette hexes with their roles, the style rules (a picked style:
   [style-recipes.md](references/style-recipes.md)), on-screen sizes, the avoid-list, and the negatives (no border,
   callouts, character sheet, watermark or letterboxing; not a poster or key art). Never "cinematic", "octane render",
   "8k", "artstation", "highly detailed", "dramatic lighting" or "concept art": say what they stand for.

In a style round one state stays the same and only the style changes.

```bash
pixelriver image --prompt-file .pixelriver/drafts/prompts/<state>.txt --purpose target --size 1536x864 --out .pixelriver/drafts/images/<state>-1.png
```

- **Size:** the game's own aspect, so frame and capture line up: `1536x864` for 16:9, `864x1536` for 9:16,
  `1024x1024` square. A 3:2 frame covers only the middle 84% of a 16:9 capture. `--n 2` gives two takes of one state.
- **Open each image.** Wrong camera, unreadable HUD or a painted look: regenerate with the fix stated first.
- **Scale drift:** compare the player's and key objects' heights (shares of the frame) with what the prompt asked for.
  Where they drift, regenerate or adopt the frame's scale, and tell the user which.

## The look review, the lock, Game Targets

- [Look review](references/look-review.md): a round in the game's Home page. "You choose" or an unattended run:
  [target-frame-judging.md](references/target-frame-judging.md).
- After each round write a summary, then run a narrower round or lock. The lock stores each state's lead at
  `pixelriver/wiki/art/targets/<state>.png`. Then write Game Targets, the checkable list the plan and the target checks
  use: [game-targets.md](references/game-targets.md).
- Images are candidates until locked (Target frames: "Pending lock (round <r>): <draft paths>").

## Matching the look (right after the pick)

Do the **Scale read** on the core-gameplay frame: the player's and key objects' heights and the layout the camera
shows, as shares of the frame, converted to logical px under `art/direction.md` Resolution and on-screen sizes. Then,
per art aspect, name what makes the target look that way, weigh the methods that can reach it (asset recipes first),
and use the one that clearly fits, or bake off the 2-3 credible ones in the game, judged blind.

Tell the user each family's method class: reference only, drawn in code, imported model, rigged and animated model,
textured production model, or other words. A target image does not decide the method. Record it on `art/direction.md`
`## Look breakdown`: [matching-the-look.md](references/matching-the-look.md).

**The hero first.** Before a character family is made, three artists each draw one first draft of the hero from a
different written brief, in the running game, and the owner picks from one sheet: art-trial.md, "A look-off for the
hero". [art-trial.md](references/art-trial.md) also says when a family needs a trial.

## Raise the bar from your own capture

The first target frames are free compositions, so a plain game can seem to match them. When the first real art is in,
and again once content is in:

1. Capture the opening and the busiest moment in the running game (`pixelriver look`).
2. With an image provider, inside the spending allowance, ask for **the same view, same camera and layout, with much
   richer materials, light, plants and props**, the capture as `--ref`. With none, write what that picture would show.
3. Open both full size and list every difference as something to build.
4. Rebuild towards it, the biggest difference first. Replace what is plain; tuning it is not enough.

These pictures are targets and never ship. Prompt, gap list and the owner's part: matching-the-look.md, "Raise the bar".

## Grading the game against the target

**Your eye first.** Open the target and the capture, each full size, and write the five most visible things the target
has and the game lacks. Fix those. Then judge matching crops of the hero, the main threat, the ground, the backdrop
and one light: `pixelriver compare <capture.png> <target.png> --at hero=x,y,w,h[/x,y,w,h]` (the second box is the
target's, where the two differ), or a pair of `pixelriver zoom` crops.

**Numbers check colour and light only.** `pixelriver compare` prints brightness, contrast, saturation, palette distance,
density, the speckle share and a 3x3 region readout (`--height N`: the game's logical height). Whole-frame numbers
within about 0.03 say the grade is right. They match on plainly weaker pictures too, so they never show that the look
matches, and no look task is ticked on them alone.

Name each gap by an axis and a change to the game, never "regenerate the target": **palette** (same hues in the same
roles), **silhouettes**, **scale** (same share of the frame), **composition** (same regions busy and clear),
**contrast**, **lighting direction**, **UI legibility**, **visual density** (objects and materials: speckle, jitter or
grit added to raise the number is a gap). Then each technique the target shows, by discipline:
[scene-review.md](references/scene-review.md).

Matching an offline render pixel for pixel is not the goal. Bare surfaces, flat light, missing contact shadows,
repeated textures, an empty distance and still scenery are gaps all the same, and so are flat shapes the target does
not have, such as hard bands used as light or fog.

At Finishing the open gaps go to `art/direction.md` `## Target match` (Axis | Gap | Game change). With Game Targets
these axes score the state-frame targets, and once `pixelriver targets check` is complete that section holds only a link
to /targets/game-targets.md. No target frame: "n/a: no target frame".

## In-game art

**Every art file the game loads comes from a recipe run** (`pixelriver recipe list`). None fits: make it as drafts
(a sheet in parts) and hand it in: `pixelriver recipe run custom --file …` (`pixelriver guide asset-recipes`).

**Target, reference and draft images never go into the game**: not as backgrounds, not cropped, not sliced, not traced
by a tool. They are the bar.

- **What can make it:** `pixelriver services suggest --need sprite` (or `image-gen`, `3d-gen`) ranks the usable sources.
  `pixelriver image` itself uses only OpenAI or Codex; everything else is called as its card says
  (`pixelriver-services`). No OpenAI key: `pixelriver keys add openai` opens a page where the user pastes it. Never print
  or ask for keys.
- **One source per aspect:** an aspect with a recorded source (`pixelriver/project.json` `aspects`) keeps it.
- **A refusal stands:** when `PIXELRIVER_IMAGE_SCOPE=targets` refuses a generated asset, or no capability exists, draw it
  in code. Never route around it with direct API calls, other tools or another image service.
- **Prompts** carry the shared style block from `art/direction.md` (palette hexes, rendering style, outline, light
  direction, camera angle). Templates, backgrounds, UI and placing a file: prompts.md §4-8.
- **Sprites:** `--transparent --size 1024x1024`, one object or pose per image. Frames hold one character only in a 3:1
  one-row strip or an animated `.gif` (the `animated-sprite` recipe); else animate one key pose in code.
- **Helpers:** every prompt that makes assets names a wiki brief,
  `pixelriver wiki brief <area> --for assets --out .pixelriver/briefs/<name>.md` (prompts.md §7), and says what finished
  looks like, as above.
- **3D:** `pixelriver guide 3d-models` before the first model.
- **Drawn in code** is finished art, not a placeholder: [code-art.md](references/code-art.md).

## Pixel art games

For a pixel look, read [pixel-art.md](references/pixel-art.md) before the art direction, an image prompt or drawing
code: the bar, the 640x360 default grid, whole-number scale, colour ramps, three ways to light. Drawn in code:
[pixel-kit.md](references/pixel-kit.md). The game's style wins over its defaults (`pixelriver styles show`), and the
measured grid of a creator's picture wins over the style's resolution (`styles guess` prints `art grid:`;
`pixelriver scaffold --pixel-art --short <its rows>`).
