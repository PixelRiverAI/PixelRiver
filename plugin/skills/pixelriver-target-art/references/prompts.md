# Image prompt templates

Fill every `<…>` from the wiki (`design/core-loop.md`, `art/direction.md`, `ui/flow.md`). Write the
palette and rules into every prompt yourself: nothing slips them in for you. For a pixel-art game,
add the pixel wording and the brief's details as [pixel-art.md](pixel-art.md) section 9 says; there,
a background's "low detail, low contrast" applies only to the band behind the player.

## Contents

1. Shared spec block (target frames)
2. State paragraphs (examples)
3. Mood / concept images
4. Sprite asset
5. Background layer
6. A part of the interface
7. Prompts for helpers and workflows that make assets
8. Backgrounds, UI and placing a generated asset

## 1. Shared spec block (target frames)

When the user named a reference game, the block follows it (camera, scroll direction, where the
targets sit, the core scoring and fail rules) and carries only the departures the user approved
explicitly (the Keep list on `design/concept.md` References). Never put a change you proposed
into a frame before the user chose it.

```text
In-game screenshot of a <2D/3D> <genre> web game, gameplay mid-action, realtime rendered engine
screenshot. Camera: <e.g. top-down with a slight tilt / side-on 2D / third-person behind and above>.
What tells the player where they stand, drawn in the frame with legible text: <each readout from
ui/flow.md, the thing in this world that carries it and its value now>, within a safe margin.
Palette: <#0E2A2F deep teal water as the background>, <#1F5C4A lily pads>, <#FF8A1F the frog, the
warmest and brightest thing on screen>, <#F6E7B0 letters>, <#7FE3FF lightning and danger>,
<#E8F1F2 UI text>. Style: <flat shapes with 2 px dark outlines, 3-tone cel shading, light from the
top-left>. Sizes: <player about 1/25 of the frame height; pads clearly separated>. Avoid: <pure
black, gradients on characters, dense rain>. Not a poster, not key art, not a character sheet or
turnaround, no painterly border or frame, no annotations, labels or callouts, no watermark or
signature, no letterboxing bars.
```

**The Palette slot** takes the Key of `art/direction.md` (its value band and hues in words) and the main ramps'
anchors with their roles, dark first.

**A style with a value key** (`pixelriver styles show`) gets a value pass before generating, aimed at the middle of
the key (not its floor); so does a game whose `art/direction.md` carries its own `- Value key (gameplay): …` line.
Rewrite every large area the state paragraph and the camera line name at the key's value, and say where the brightest
and the darkest values go. Composition and content stay; only how lit they are changes. The key's level is the middle
of its mean-luminance band: dark under 87, bright over 148, mid between (`pixel stats` words its hints the same way).
The key is reached with real shadow masses and real lights (dark doorways, canopy undersides and cast shadows; lamps,
sunlit tops and highlights), never by tinting whole layers or the whole frame darker or lighter: a tint meets the mean
by flattening every value toward the middle. The same holds for the game's own drawn frames; `pixel stats` prints the
near-black and bright shares and the thirds beside the mean, so compare those with the target's too.

- **A dark key** (moody-pixel's 18-36): large areas at the key's value (an abyss dark with thin dark fog, any moon
  small and dim, walls and ground mostly in shadow with visible dark detail) and every light as a small pool; qualify
  or cut light-making words (big, glowing, spills, floods, bathes, bright, a sea of fog or clouds). Keep the scene's
  light sources, and when it has only one or two, add several small lights that belong there (lit windows, candles,
  torches, braziers) so the small pools add up. Its Palette slot opens with the Key and the frame's body: "most of the
  frame in" the dark but not darkest steps (about the key's middle), the darkest ink "only for outlines, cores and
  deep shadow"; then each ramp's dark anchors, the light family's colours "only in small pools around the sources",
  and at most about 5 bright or accent hexes: the build grows the bright steps, the image model never gets them.
- **A mid key:** large areas in the middle steps (sky, ground and walls neither near-black nor near-white), shadows
  open enough to show detail, the brightest values kept for small accents, lights and the hero. Cut words for either
  end (pitch dark, black night, blinding, bathed in light) unless the band holds them. Its Palette slot opens with the
  Key and "most of the frame in" the middle steps, the darkest and lightest steps "only for outlines, deep shadow and
  small highlights".
- **A bright key:** large areas light and clear (a daylit sky, pale ground, light walls), shadows short, coloured and
  never black, dark values only as small accents (outlines, doorways, the hero's darkest step). Qualify or cut
  dark-making words (night, dusk, gloom, shadowy, silhouetted, moody, deep shadow), and keep white for small
  highlights so the frame does not wash out. Its Palette slot opens with the Key and "most of the frame in" the lighter
  but not lightest steps, the darkest steps "only for outlines and small accents".

**A picked style** (the style round, or one the user names): the `Style:` slot takes the prompt block
`pixelriver styles show <id>` prints, then the game's own rules (outline colour, light direction); its avoid words,
minus any studio, game or artist name, join `Avoid:`. In a style round only that slot differs between frames: [style-recipes.md](style-recipes.md).

The words the skill bans ("cinematic", "dramatic lighting", "highly detailed" and the rest) leave a
gap, and a prompt that only drops them comes out flat and evenly lit. Say what they stood for:
the light source, its direction and its colour; the materials and how worn they are; the camera's
height and distance; how full the scene is and where the detail sits.

**Title, pause and settings frames** are pictures of this world at that moment, in the game's own camera, light and
hand. Say what the place or thing is (the idea on `ui/flow.md`), what in it starts the game, and what one touches to go
on, start over, leave or change the loudness, each readable at once. What the user settled wins. "UI", "menu screen",
"buttons" and "panel" tend to bring back the card every game has: leave them out, and add "no floating boxes, no dimmed
background" to `Avoid:`.

## 2. State paragraphs (examples)

Each goes FIRST, before the shared block, and could only describe its own state.

- **Core gameplay:** "The frog is mid-leap between two sinking lily pads, rain streaking past, a
  lightning flash lighting the water pale cyan for an instant; a lit mailbox pad glows orange two
  pads ahead; ripples show where a pad just went under. Tense, quick, a heartbeat from falling."
- **Late-game state:** "District 3 at the storm's peak: flooded rooftops replace lily pads, the
  sky is bruised red-violet, a mailbox beacon blinks on a chimney, debris floats in fast current;
  the frog is small against the chaos. Desperate, nearly there."

## 3. Mood / concept images (for "start from the look")

```text
Mood study for a game's art direction: <subject>, <palette words and hexes>, <lighting>, <style
references in words, never artist names>. Loose, exploratory, one image, no text.
```

These are inspiration, never the bar. Follow up with target frames built from what the user liked.

## 4. Sprite asset (`--purpose asset --transparent --size 1024x1024`)

```text
Single game sprite of <the frog mail carrier with a satchel>, <pose: mid-hop, legs extended>,
<view: top-down with slight tilt, facing up-screen>, centered, full body, fills about 80% of the
frame, transparent background. Style: <flat shapes, 2 px dark outline #10171A, 3-tone cel shading,
light from the top-left>. Colors: <body #FF8A1F, shadow #C4621A, highlight #FFC27A, satchel
#F6E7B0>. Readable at <48> px. No background, no ground shadow, no text, no border.
```

For pixel art, replace "Readable at <48> px" with the native size and the art-pixel block in
image pixels: "A <40x40>-pixel sprite, each art pixel a <24x24> block of hard square pixels"
(block = about 0.9 x the image side / the larger sprite side). Many prompts: one file each, run as
`pixelriver image --batch <manifest.json>` or `pixelriver image --prompt-file <file>`.

## 5. Background layer (`--purpose asset --size 1536x1024`)

```text
Seamless horizontal background layer for a <2D side-on / top-down> game: <deep teal pond surface
at night with soft rain ripples>, low detail and low contrast so gameplay sprites read on top,
values below <40%> luminance, palette <#0E2A2F, #133A40, #1F5C4A>. No characters, no UI, no text.
```

## 6. A part of the interface (`--purpose asset --transparent --size 1024x1024`)

```text
<The thing from this world that this part is, alone>, <the state it is in>, seen as in the game: <camera, light, hand>.
Colors: <from the palette>. <Where words or a value go>: left clear, the text is added by the game. Transparent
background, no text, nothing else in the picture.
```

## 7. Prompts for helpers and workflows that make assets

Every prompt that makes, cleans or places assets carries:

- **What finished looks like for this family**, in three or four lines: what the target frame shows that a first try
  will miss ("the walls: courses of stone with chipped edges and moss at the foot, no two alike"), and the instruction
  to open the result beside the target and improve the weakest part before reporting. Without it a helper stops at
  simple and correct.
- **Its wiki brief's path**, written first with `pixelriver wiki brief <area> --for assets --out
  .pixelriver/briefs/<name>.md` (the area is `art`, `audio` or the family's page), to be read before the first call: a
  helper that skips the learnings repeats a recorded mistake.
- **The shared style block** above in every image prompt, the family and the files it owns, its notes file
  (`.pixelriver/notes/asset-<family>.md`) and its time box (pixelriver-build references/orchestration.md §5).

On Claude Code, `/pixelriver:asset-fanout` adds the brief itself.

## 8. Backgrounds, UI and placing a generated asset

- Backgrounds: no `--transparent`; parallax layers as separate images. Interface
  parts: transparent backgrounds; text is always rendered by the game, never baked into an image.
- Ship it into the game's asset folder (e.g. `public/assets/sprites/`) as a recipe run's `--out` (`custom` when no
  recipe makes it: `pixelriver guide asset-recipes`), display at the on-screen size
  from `art/direction.md`, and check integration in a screenshot: no halo or opaque box, right scale
  against its peers, pivot, facing. Register each asset family on an `assets/<slug>.md` page as you
  add it (`pixelriver wiki lint` requires one for every shipped generated file before done).

Idea adapted from tasteskill (MIT) by Leonxlnx.
