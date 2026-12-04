# Art, assets and audio in the build

## Art and assets

- Everything on screen follows `art/direction.md`, the target frame and the game's style
  (`pixelriver styles show`, its recipe if any). Pixel art: logical size, integer scale
  (`--pixel-art`), the crisp rules of `pixelriver-target-art` references/pixel-art.md. Pixel art drawn
  in code: `pixelriver pixel add` once, before any asset family is fanned out (the asset workers draw with
  `tools/pixel-kit/`; the kit starts in the game's recorded dither style, so the style is recorded first), and
  the kit's method (`pixelriver guide pixel-kit`).
- **Match the look** (`pixelriver-target-art` references/matching-the-look.md): each aspect's method
  comes from its `## Look breakdown` (one clear fit, or a bake-off of 2-3 credible methods in the
  art trial), settled when the trial ends; then close gaps inside the method, never with new
  candidates. No bulk art from a paid or generated method before one representative asset per family is
  accepted (`## Art trial`, pixelriver-target-art art-trial.md; 3D: rigged hero); art drawn in code (outside the
  pixel studio, whose accepted frame closes the art trial) needs no trial and writes "n/a: drawn in code, no bulk spend; look judged in the critic round" there.
- **Where each asset comes from** (`pixelriver-services`): an aspect with a recorded source
  (`pixelriver/project.json` `aspects`) keeps using it, for consistency. Otherwise, for art, take the
  method its Look breakdown found most likely to reach the deciding features; the ladder only
  breaks a tie (and orders every other asset): the project's own assets → free sources (asset
  libraries, ZzFX, Tone.js) → a connected generator that `pixelriver services status` shows as usable
  (`pixelriver image`, `pixelriver http`, `pixelriver run --app blender …`) → drawn in code.
  `pixelriver services suggest --need <kind>` lists the candidates; the aspect's mode (`ask`, `decide`,
  `bakeoff`; else `sourcing.default`) says who picks. A user who chose the bake-off is asked first:
  `pixelriver bakeoff pick --by agent` is refused (`bakeoff-user-picks`) unless the run is hands-off or
  `--why` quotes them. Unattended runs decide. Generate one family per helper or
  workflow, in small batches (orchestration.md).
- **Spending:** before the first paid call of a task, tell the user the estimate (the card's cost
  note); within `services.<id>.allowance` go ahead, beyond it ask once and keep building meanwhile.
  Never retry on `invalid-key` or `no-credits`: report it, take the next rung and note the
  fallback. Repeat a license notice the first call prints.
- **Out of credits or a refused key with `services.onOutOfCredits: "stop"`**
  (`services.<id>.onOutOfCredits` wins for that provider): `no-credits` or `invalid-key` ends the
  build instead (`pixelriver-services` rule 6): no retry, no next rung, no more workflows; commit only
  through the gate, else stash only your own change (`git stash push -u -- <paths you changed>`);
  `pixelriver wiki log` the stop; a push notification where a push tool is listed; end your turn.
- **Generated assets** (when allowed): `pixelriver image "<prompt>" --purpose asset --transparent --out public/assets/<name>.png`
  (`--ref <image>` to match a style) or the aspect's service through `pixelriver http … --out`, committed
  with their provenance record (`pixelriver/provenance/`), never hand-written, moved or deleted:
  `pixelriver provenance derive|add|move|retire`, and `pixelriver bakeoff retire <aspect>` for a pick's losers
  (candidates stay under `.pixelriver/` until the pick: anything in `public/` ships). Register each
  family on an `assets/<family>.md` page as you add it. Prompts: `pixelriver-target-art`.
- **Generated 3D models** (Meshy, Tripo): `pixelriver-services` references/3d-models.md (no local
  decimation; `pixelriver model optimize|check`).
- **When `--purpose asset` is refused** (`PIXELRIVER_IMAGE_SCOPE=targets`) **or there is no image
  capability, draw the art in code** to the palette, silhouettes and sizes: that is finished art
  (`pixelriver-target-art` references/code-art.md). Never route around a refusal (no direct API calls,
  other tools or other image services through `pixelriver http`).
- **Target, reference and draft images never ship**, not even cropped.
- **Mandatory asset pass before done:** no grey boxes, default-colored rectangles, missing
  textures, debug text or scaffold defaults left visible or audible (system font, temporary
  tagline, the example loop's shapes and names, stock sounds and songs).

## Audio

Default: synthesized Web Audio SFX for every action and event in `audio/direction.md`, music loops
per scene, the AudioContext resumed on first input, and master/music/SFX volume plus mute in
settings, persisted under a key named after the game (recipes: `pixelriver-polish`
references/recipes.md). Prove each sound starts after its triggering input (`audio.soundStarts`;
add `sfxPlayed` to the playtest `state()` when the report has no sound counter): rung 4, with
quality as references/verify.md says. `pixelriver audio coverage` lists every
shipped audio file no run started; `audio.music` says whether music started after the first input
and came back after a pause.

When `pixelriver services status` shows FL Studio ready and the music is a file the game plays, it can
be a real FL project the user can open and edit: a song file, `pixelriver fl write`, `fl check
--write`, `fl render` (`pixelriver guide fl-studio`).
