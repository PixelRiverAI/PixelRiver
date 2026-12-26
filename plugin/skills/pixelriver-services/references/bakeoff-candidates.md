# Making bake-off candidates

A bake-off is only fair when every candidate answers the same brief at its best and is judged in
the game, not as a loose file. Make candidates the same way every time.

## 1. One brief, written once

`pixelriver bakeoff new <aspect> --brief "<what is needed>"` takes the brief that every source gets word
for word: what the asset is, where it appears, its on-screen size, the palette hexes with roles,
the style rules and the avoid-list from `art/direction.md` (`audio/direction.md` for sound), and
the count (6 tier sprites, 12 SFX). For art, the brief and `--criteria` also name the deciding
features from the aspect's `art/direction.md` `## Look breakdown`. The bake-off's target is chosen by
aspect (match the screen first, use gameplay for HUD and UI icons, title for logos and menus; others: the core-gameplay frame);
`--target <image>` overrides it, and the command prints which one it used.

## 2. Candidates (the credible methods, usually 2-3)

- **Chosen by how likely they are to reach the target look, not by which services exist.** For
  art, enter the methods the aspect's Look breakdown found credible (`pixelriver-target-art`
  references/matching-the-look.md); for audio, the ones that can reach the sound in
  `audio/direction.md`. Never one added to fill a slot or because a service is connected, and
  none once the aspect's sourcing is settled (at the latest when the art trial closes), unless two
  checks reopened it (matching-the-look.md section 4). One method that clearly fits needs no bake-off.
- **Recipes first.** Usually the candidates are asset recipes: several that make the aspect
  (`pixelriver recipe list --makes <kind>`), or one recipe under different presets or provider variants
  (`pixelriver recipe show <id>` lists them). Each is a recipe run (section 4); a method no recipe makes enters by
  hand, as below.
- From `pixelriver services suggest --need <kind>`: only `ready`, `free` and `unverified` sources, and
  your own code-made work (`agent.code-2d`, `agent.procedural-3d`, `agent.procedural-sfx`, …) when it
  can reach the target. A hybrid or a baked render enters under its main capability with a label
  that says the method (a Meshy model baked to sprites in Blender: `--source meshy.3d-gen --label meshy-baked`),
  each step recorded with `pixelriver provenance derive`.
- Each source at its best: its own prompt style from its card's `notes`, its recommended model
  (from its model list, never memory), the same seed count. For OpenAI images use
  `pixelriver image … --purpose asset` (`--ref <target or key pose>` for consistency); for other
  services `pixelriver http … --out <file>`, so every file has provenance.
- Code-made candidates are finished art, not placeholders (`pixelriver-target-art` references/code-art.md).
- Same post-processing for all (trim, downscale to the on-screen size, palette snap for pixel art:
  `pixelriver sprite clean`), recorded with `pixelriver provenance derive`. A recipe does its own in its steps:
  give a hand candidate the same.
- Keep the cost inside each service's allowance and say the total first.

## 3. In the game, then captured

Put each candidate set into the running game the same way (a dev-only switch, never a shipped URL
parameter), and capture the same moments for each with `pixelriver playtest script` (same seed, same
frames): the asset on screen at play scale, next to its neighbours. Those captures are the
`--evidence`; the judge sees them first. A recipe run's own pictures (its place step) are not evidence by
themselves: load its result's take (the file named after its output in
`.pixelriver/recipes/runs/<run>/steps/<step>/<attempt>/`: step, attempt and output in `pixelriver recipe status <run>
--json`, `computed.results[].take`) behind the same switch and capture it the same way. A candidate file you put
in the game's folders for the captures leaves them, or ships through a run, when the bake-off is decided (section 4).

## 4. Add, review, record

**A recipe run** per candidate: `pixelriver recipe run <id> [--preset <p>] [--variant <step>=<v>]… --input
"brief=<the bake-off's brief>" --input … --aspect <aspect> --trial` (the brief word for word, the aspect exactly the
bake-off's; no `--out` needed). Take it to its result: its pick, agent work and `recipe advance` as any run
(`pixelriver-build` references/asset-recipes.md); it then waits, and Home asks no approval of it. Then
`pixelriver bakeoff add <aspect> --label <name> --run <run> --evidence <captures…>`. **By hand:**
`pixelriver bakeoff add <aspect> --label <source-name> --source <capability> --files <files…> --evidence <captures…>`.

Then `pixelriver bakeoff review <aspect>` (a vision judge with scores per criterion and a reason per candidate is
tried first for images). Until the pick, leave the candidate runs alone: approving, setting aside, re-rolling,
resending or cancelling one is refused, and the pick decides. With a run among the candidates, the user's pick you
relay is `pixelriver bakeoff pick <aspect> <label> --by human --why "<their words>"`, whichever wins.

A pick writes `assets/<aspect>.md`; fill its Integration from the running game. It cancels every losing run at once
(their receipts stay).

- **A run won:** the pick approved its result (or, where the game's rule keeps it for the user, it waits for their
  approval). `pixelriver recipe advance <run> [--out <result>=<path>]`, as the pick's next line says, ships it with
  its provenance record and receipt: no `provenance` command.
- **A hand candidate won:** it ships through a `custom` run: `pixelriver recipe run custom --aspect <aspect> --input
  brief="<the bake-off's brief>" --input kind="<kind of thing>" --input tool=<its capability> --out asset=<its path>`,
  its step handing in the winner's file (`pixelriver guide asset-recipes`, No recipe fits; its approval takes
  `--replace` when your candidate copy sits at that path). A tool that can spend (a paid API or plan credits) also
  takes `--trial` or `--production`, as any paid run, and where a recipe makes that thing with that tool
  (`recipe-fits`: a 3D maker, `openai.image-gen`) `--input why="the bake-off picked it over <the recipe's candidate,
  or why it had none>"`. `pixelriver recipe capture <its path>` then drafts the recipe for the aspect's next assets.
- **Either way**, `pixelriver bakeoff retire <aspect>` moves the losing candidates you put in the game out of it, with
  their records, so `pixelriver audit receipts` lists none of them.
