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
- **A recipe first:** an asset recipe makes an asset step by step with a receipt of every value (the shipped
  `sprite`: painted or drawn in code, a pick, clean, check, a picture at game scale, the owner's approval). Make each
  asset of an aspect with a run of its recipe, `--aspect <aspect>` ([asset-recipes.md](asset-recipes.md)): the one
  recorded in `pixelriver/project.json` `aspects.<aspect>.recipe` (its preset and variants too), else the one its Look
  breakdown Decision names. With neither, search `pixelriver recipe list --makes <kind>` and `recipe show <id>` for
  one that makes it by the aspect's method, and copy one to change it (`recipe copy <id>`).
- **Every asset file the game ships comes from a recipe run.** None fits: run `custom` (any tool: your host's image
  tool, Blender through its MCP, your own code; asset-recipes.md, No recipe fits), and once it worked,
  `pixelriver recipe capture <asset>` drafts the game's own recipe for the next one. A file made outside a run (an MCP
  tool, an app): `pixelriver made <file>… --tool <capability or words> --what "<words>"` before you go on (a file the
  game had before, maker unknown: `--brought`). Not covered: drafts and target images (`.pixelriver/drafts/`) and
  bake-off candidates before the pick.
- **Where each asset comes from** (`pixelriver-services`): an aspect with a recorded source
  (`pixelriver/project.json` `aspects`) keeps using it and its recipe, for consistency. Otherwise, for art, take the
  method its Look breakdown found most likely to reach the deciding features; the ladder only
  breaks a tie (and orders every other asset): the project's own assets → free sources (asset
  libraries, ZzFX, Tone.js) → a connected generator that `pixelriver services status` shows as usable
  (a recipe's step, or `custom`'s) → drawn in code.
  `pixelriver services suggest --need <kind>` lists the candidates; the aspect's mode (`ask`, `decide`,
  `bakeoff`; else `sourcing.default`) says who picks. A user who chose the bake-off is asked first:
  `pixelriver bakeoff pick --by agent` is refused (`bakeoff-user-picks`) unless the run is hands-off or
  `--why` quotes them. Unattended runs decide. Generate one family per helper or
  workflow, in small batches (orchestration.md).
- **Spending:** before the first paid call of a task, tell the user the estimate (the card's cost
  note); within `services.<id>.allowance` go ahead, beyond it ask once and keep building meanwhile.
  PixelRiver refuses a paid call past a `budget` (`allowance-used`): ask the user, and never switch to
  another paid provider to get round it. One it has no way to price under a budget goes with a
  warning: tell the user.
  Never retry on `invalid-key` or `no-credits`: report it, take the next rung and note the
  fallback. Repeat a license notice the first call prints.
- **Out of credits or a refused key with `services.onOutOfCredits: "stop"`**
  (`services.<id>.onOutOfCredits` wins for that provider): `no-credits` or `invalid-key` ends the
  build instead (`pixelriver-services` rule 6): no retry, no next rung, no more workflows; commit only
  through the gate, else stash only your own change (`git stash push -u -- <paths you changed>`);
  `pixelriver wiki log` the stop; a push notification where a push tool is listed; end your turn.
- **Generated assets** (when allowed) come from a recipe run, which writes each shipped file's provenance record
  and receipt; `pixelriver image … --purpose asset` and `pixelriver http … --out` are what its steps run (and your
  tools for drafts under `.pixelriver/`). Records are committed (`pixelriver/provenance/`), never hand-written, moved or deleted:
  `pixelriver provenance move|retire` moves or retires a file with its record (`provenance add|derive` only for drafts,
  bake-off candidates and downloads the owner brought), and `pixelriver bakeoff retire <aspect>` for a pick's losers
  (candidates stay under `.pixelriver/` until the pick: anything in `public/` ships). A file a recipe run shipped
  already has its record and committed receipt: no `provenance add` or `derive` (one finished from a brought file
  with no record is recorded with provider `brought`, and `pixelriver provenance add <file> --source <capability>
  --how "..."` says where it came from, keeping the receipt named). Register each
  family on an `assets/<family>.md` page as you add it. Prompts: `pixelriver-target-art`.
- **Generated 3D models** (Meshy, Tripo): by the `object-3d`, `character-3d` or `animal-3d` recipe where it makes the model, else
  by `custom`: `pixelriver-services` references/3d-models.md (no local decimation; `pixelriver model optimize|check`).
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

A sound or song **file** the game ships is a recipe run's, as any asset: no shipped recipe makes audio yet, so each is
a `custom` run whose step makes it (the audio service, `pixelriver fl render`, your code) and hands it in
(asset-recipes.md, No recipe fits); one made outside a run: `pixelriver made`. Sound synthesized at play time is code.

When `pixelriver services status` shows FL Studio ready and the music is a file the game plays, it can
be a real FL project the user can open and edit: a song file, `pixelriver fl write`, `fl check
--write`, `fl render`, in a `custom` run's step (`pixelriver guide fl-studio`).
