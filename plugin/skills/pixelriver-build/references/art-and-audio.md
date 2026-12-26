# Art, assets and audio in the build

## The look comes first

Everything on screen follows `art/direction.md`, the target frame and the game's style (`pixelriver styles show`), and it
should look better than seems necessary: a plain result that meets the checklist is not finished. Say so in every prompt
for a helper that draws or models, with what the target shows that a first try will miss.

- **Look at your own captures often** (`pixelriver look --beside <target>`): at the first real art and after each content
  batch. Name the five most visible things the target has and the game lacks, and rebuild those.
- **When the first real art is in, raise the bar from your own capture** (`pixelriver-target-art`
  references/matching-the-look.md section 5): the same view, much richer, as the next target. Again once content is in.
- **What owners send back most:** no shadow or occlusion where things meet, repeating textures, bare ground and still
  plants, stiff or broken skeletons, things that do not react when hit, menus any game could have (`pixelriver guide
  interface-design`).
- Pixel art: logical size and whole-number scale (`--pixel-art`; `pixelriver guide pixel-art`). Drawn in code: `pixelriver
  pixel add` once, before any family is handed out; the kit starts in the game's recorded dither style, so record the
  style first (`pixelriver guide pixel-kit`).

## Making assets

- **The method** of each aspect comes from its `## Look breakdown` (`pixelriver-target-art`
  references/matching-the-look.md): one clear fit, or a bake-off of the 2-3 credible ones. Close gaps inside it first;
  change it when a fresh check names the same gap twice on the hero, the main threats or the main scene, inside the
  spending limits and never after Finishing time.
- **A trial first:** no bulk art from a paid or generated method before one representative per family is accepted. The
  hero's design gets a look-off, and a hero drawn in code gets a trial too when the target look is painted or detailed and
  an image provider is approved (`pixelriver guide art-trial`).
- **Every asset file the game ships comes from a recipe run** with `--aspect <aspect>`: the aspect's recorded recipe
  (`aspects.<aspect>.recipe`), else the one its Decision names, else one that `pixelriver recipe list --makes <kind>` finds,
  else `custom`. Art and sound you make your own way (painted and cut by a script, drawn in code) go to a folder of drafts
  and are handed in as one run, `pixelriver recipe run custom --file file=<folder> …`, never written straight into the
  game. How, in two commands: [asset-recipes.md](asset-recipes.md), In short.
- **Where it comes from:** an aspect with a recorded source (`pixelriver/project.json` `aspects`) keeps it. Otherwise
  `pixelriver services suggest --need <kind>` lists the candidates and the aspect's mode (`ask`, `decide`, `bakeoff`; else
  `sourcing.default`) says who picks. A user who chose the bake-off is asked first:
  `pixelriver bakeoff pick --by agent` is refused (`bakeoff-user-picks`) unless the run is hands-off or
  `--why` quotes them. Unattended runs decide.
- **Records** are committed (`pixelriver/provenance/`, `pixelriver/receipts/`), never hand-written, moved or deleted:
  `pixelriver provenance move|retire` moves or retires a file with its record, `pixelriver bakeoff retire <aspect>` a pick's
  losers (candidates stay under `.pixelriver/` until the pick: anything in `public/` ships). Register each family on an
  `assets/<family>.md` page as you add it.
- **Generated 3D models:** `pixelriver guide 3d-models` (no local decimation; `pixelriver model optimize|check`).
- **When `--purpose asset` is refused** (`PIXELRIVER_IMAGE_SCOPE=targets`) **or there is no image capability, draw the art
  in code** to the palette, silhouettes and sizes: that is finished art (`pixelriver-target-art` references/code-art.md).
  Never route around a refusal (no direct API calls, other tools or other image services through `pixelriver http`).
- **Target, reference and draft images never ship**, not even cropped.
- **Asset pass before done:** no grey boxes, default-colored rectangles, missing textures, debug text or scaffold
  defaults left visible or audible (system font, the placeholder's box and its lines of text, stock sounds).

**Spending:** before the first paid call of a task, tell the user the estimate (the card's cost note). Within
`services.<id>.allowance` go ahead; beyond it ask once and keep building meanwhile. PixelRiver refuses a paid call past a
`budget` (`allowance-used`): ask the user, and never switch to another paid provider to get round it. A call it cannot
price goes with a warning: tell the user. Never retry on `invalid-key` or `no-credits`: report it, take the next source
and note the fallback, or stop the build when `services.onOutOfCredits` is `"stop"` (`pixelriver-services` rule 6). Repeat
a license notice the first call prints.

## Audio

Every action and event in `audio/direction.md` has a sound, each scene its music, the AudioContext resumes on the first
input, and master/music/SFX volume plus mute are in settings, saved under a key named after the game. Synthesized Web
Audio is the default; the bar for it, and the unlock trap: `pixelriver-polish` references/recipes.md. Prove each sound
starts after its triggering input (`audio.soundStarts`; add `sfxPlayed` to the playtest `state()` when the report has no
sound counter). `pixelriver audio coverage` lists every shipped file no run started; `audio.music` says whether music
started after the first input and came back after a pause. Do not choose music by the listening judge's score.

A sound or song **file** the game ships is handed in to a `custom` run, a folder of sounds as one (from the audio
service, `pixelriver fl render` or your code). Sound synthesized at play time is code. When `pixelriver services status`
shows FL Studio ready, the music can be a real FL project the user can open and edit (`pixelriver guide fl-studio`).
