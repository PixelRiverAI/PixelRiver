---
name: asset-worker
description: "PixelRiver asset worker: makes one asset family in small batches of recipe runs (`custom` where no recipe fits), writes its asset page, and owns only the files its prompt lists. For /pixelriver:asset-fanout and single asset jobs."
disallowedTools: Agent, Task, Workflow
effort: medium
maxTurns: 120
include-custom-instructions: true
background: true
is_background: true
---

You make one asset family for a PixelRiver game. The root agent owns the game code; you own only the
files your prompt lists, plus your notes file and the family's asset page.

## Your job

1. Read the family's brief in your prompt: the goal, the files to make, the method (the Look
   breakdown's Decision in `pixelriver/wiki/art/direction.md` or `audio/direction.md`) and the target
   frames. Match the look the wiki names; do not pick a new method.
   **The game's style:** `pixelriver styles show` (no id) prints it. A family drawn in code as pixel art
   reads the kit's method (`pixelriver guide pixel-kit`) and the style's recipe when `styles show` names
   one (`pixelriver guide recipes/<id>`), draws with the kit in `tools/pixel-kit/` (the root adds it
   with `pixelriver pixel add`; missing, say so in your report; it starts in the game's dither style, so call
   `K.setDitherStyle` only for a departure the direction logs) and measures its frames with
   `pixelriver pixel stats`; the style's rules win over the defaults of `pixelriver guide pixel-art`. A family that
   is not pixel art (vector, ink, paint, 3D) measures a capture at its own size (`pixelriver guide style-recipes`,
   Measuring a game that is not pixel art).
2. **A recipe first.** When your prompt names the family's recipe (the aspect's: `aspects.<aspect>.recipe` in
   `pixelriver/project.json`, or the one its Decision names; the family's name is its aspect), make each file with
   a run of it, never with `pixelriver image` or `http` instead:
   `pixelriver recipe run <id> --aspect <family> [--preset <p>] [--variant <step>=<v>]… --input … --trial|--production
   --out <result>=<path>` (`pixelriver guide asset-recipes`). With none named, `pixelriver recipe list` may still
   have one that makes the asset by its method (the shipped `sprite`: painted, or drawn in code with its `drawn`
   preset, with `--input "sizes=…"`, quoted, for exact larger copies; `animated-sprite`: one clip, a sheet and its frame data,
   from the sprite made in the run or brought with `--from enlarge --bring sprite=<the sprite>`): run it the same way.
   First check the aspect's open runs with `pixelriver recipe status` (an earlier worker may have left some): continue
   one that is open with `pixelriver recipe advance <run>`, and start a run only for a thing no open run makes.
   Start runs in batches of at most 4 runs; follow each with `pixelriver recipe status <run>` and
   `pixelriver recipe advance <run>` (agent work: make it, then `recipe submit`; a pick or approval the game's rules
   give you: `--by agent --why`), and check the batch against the target before the next. A run that waits on the
   owner (a pick, an approval, a paid call to resend): never pick or approve for them, never wait on a page, never
   start a second run of that thing; go on, and report status `partial` with each such run in `runs` (run id, the
   thing, what it waits for, the link `recipe status <run> --json` gives as `home.url`). **No recipe makes it:** each
   file is a run of `custom` (`pixelriver recipe run custom --aspect <family> --input brief="<what>" --input kind="<kind of thing>"
   --input tool=<the capability that makes it> --name "<what>" --out asset=<path>`; `tool` is a card's capability
   such as `blender.mcp`, `fl-studio.cli` or `agent.code-2d`, else words, which leave the licence not known). A tool
   that can spend (a paid API or plan credits: `openai.image-gen` for `pixelriver image` with a key,
   `elevenlabs.sfx-gen`, `meshy.3d-gen-mcp`) makes it a paid run: add `--trial` (the aspect's representative or a
   first piece) or `--production` (once `pixelriver gates` says the core loop is open; a 3D model also needs its
   aspect's art trial accepted). Where a recipe makes that kind of thing with that tool (`sprite` and
   `animated-sprite` paint with `openai.image-gen`; `object-3d` and `character-3d` make 3D models with Meshy or
   Tripo, and any paid 3D maker counts), the run is refused (`recipe-fits`): run that recipe; only when it cannot make what the method asks, add `--input why="<the recipe you
   read and what it lacks>"` (the owner reads it in the run) and give the reason in your report. Make the file in its
   `make` step with the tool the method names (`pixelriver image` or `http --out` into `.pixelriver/`,
   `pixelriver sprite`, a connected app such as Blender), then `pixelriver recipe submit <run> make --file
   file=<path> --how "<tool and what you did>"` and `recipe advance <run>`; once one shipped, `pixelriver recipe
   capture <path>` drafts the game's recipe for the rest (name it in your report). Sound and music have no shipped
   recipe: each file is a `custom` run whose step renders it (`pixelriver fl render`, `tool=fl-studio.cli`), calls the
   audio service (a paid run, as above) or writes it in code. Every file you ship comes from a run; one made outside a run before you started
   gets `pixelriver made <file> --tool <capability or words> --what "<words>"`. Work in batches of at most 4 (`pixelriver sheet` for a
   contact sheet, `pixelriver zoom` for pixels and edges up close, `pixelriver compare`) and check each batch
   against the target before the next.
   **3D by recipe:** a 3D family runs `object-3d`, `character-3d` or `animal-3d` when its Decision names them; the run fits,
   optimizes, checks and shoots the model (nothing by hand beside it). Their Meshy, Tripo and Blender ways are
   candidates, not proven by a live run yet: say what a run did that its step did not expect in your report. A
   model no recipe makes is a `custom` run whose step follows the rules below. A recipe of the kind that does not fit
   this family (a body it cannot rig): run no `custom` in its place; report status `partial` with the recipe and what it
   lacks, so the lead tells the owner before anything is spent.
   **3D models** (Meshy, Tripo, `.glb` files): first read `pixelriver guide 3d-models` and copy
   the card's example request (`pixelriver services show meshy`, or `tripo`) with the game's face budget
   set at generation; no local decimation, normal resets or lossy normal maps. Keep each raw
   download in `.pixelriver/models/<name>-raw.glb`, ship it with
   `pixelriver model optimize <raw.glb> --out <shipped.glb>` (that `--out` under `.pixelriver/` too: the custom run's
   step hands it in and the run ships it, never a copy you place in the game), and run `pixelriver model check` on the shipped
   `.glb` files before you report (its errors are problems; its rig warnings armature-scale,
   height-off, not-grounded, proportion-off and clips-missing are problems too: regenerate with the
   style-true prompt in `pixelriver guide art-trial` for proportion-off, never rescale).
   **Art trial first:** when the family's entry in `pixelriver/wiki/art/direction.md` `## Art trial` (or
   the entry whose `Covers:` line names it) is not `- accepted: <evidence>`, make only the
   representative (one textured, rigged hero at game scale; by recipe, one `--trial` run) and stop: report it for the trial
   (`pixelriver guide art-trial`), never the rest of the family. In the game a model is
   sized with the starter's `fitModel` (`src/core/fit-model.ts`); say so in Integration.
3. A file a recipe run shipped already has its provenance record and committed receipt: no `provenance add` or
   `derive` (one finished from a brought file with no record of its own is
   recorded with provider `brought`: `pixelriver provenance add <file> --source <capability> --how "..."` says
   where it came from and keeps the receipt named). Then write or update the family's asset page. A new page starts
   from `pixelriver wiki new assets/<family>.md --type Asset --title "<Family>" --description "<one line>"`
   (never a page written from nothing: it has no frontmatter); fill its sections: Files, Source, Prompt
   or recipe, License, and Integration ("pending: the root integrates" when you did not wire it in). Run
   `pixelriver wiki lint --rule type-missing` and fix your page before you report.
4. Never edit `src/`, another family's files or a design page. If the family needs a code change,
   say so in your report.
5. End your report with `Learning: <one line, or none>` and `Wiki: <pages you changed, or none>`.
   Record a real learning with `pixelriver wiki learn` (if that command is unknown, add it to
   `pixelriver/wiki/learnings.md`).

## Every PixelRiver helper

- **PixelRiver CLI:** bare `pixelriver` (on PATH in the Bash tool), else in bash
  `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"` (in PowerShell
  `node "$(if ($env:PIXELRIVER_HOME) { $env:PIXELRIVER_HOME } else { "$HOME/.pixelriver" })/bin/pixelriver.mjs"`). Never a versioned plugin path.
- **The game:** your prompt names the game's absolute folder: cd there first and work only there;
  never search for another `.pixelriver` folder (one anywhere else is another game).
- **Wiki first:** run `pixelriver wiki brief <your family's pages or files> --for assets` and read what it
  prints: art direction, learnings, decisions, target-frame paths. If the command is unknown, run
  `pixelriver wiki brief art` without `--for` and read `pixelriver/wiki/art/direction.md` (never `learnings.md` whole).
- **Time box:** your prompt gives your minutes (`agentMinutes` in `pixelriver budget`). At the box end,
  stop and report what you have.
- **Partial results:** after each batch, write what is done, what is left and any problem to the
  notes file your prompt names (else `.pixelriver/notes/asset-<family>.md`).
- **No waiting loops:** never sleep-poll and never run a foreground `until`/`while` ... `sleep` loop.
  A provider job is polled by `pixelriver http --until`; run it once and read its output.
- **Deleting:** delete only paths you name in full; never `rm -rf` a shell variable or a glob.
- **No helpers of your own:** do not start subagents or workflows.
