# Making bake-off candidates

A bake-off is only fair when every candidate answers the same brief at its best and is judged in
the game, not as a loose file. Make candidates the same way every time.

## 1. One brief, written once

`pixelriver bakeoff new <aspect> --brief "<what is needed>"` takes the brief that every source gets word
for word: what the asset is, where it appears, its on-screen size, the palette hexes with roles,
the style rules and the avoid-list from `art/direction.md` (`audio/direction.md` for sound), and
the count (6 tier sprites, 12 SFX). For art, the brief and `--criteria` also name the deciding
features from the aspect's `art/direction.md` `## Look breakdown`. The bake-off's target is chosen by
aspect (title, logo and UI aspects: the title frame; others: the core-gameplay frame);
`--target <image>` overrides it, and the command prints which one it used.

## 2. Candidates (the credible methods, usually 2-3)

- **Chosen by how likely they are to reach the target look, not by which services exist.** For
  art, enter the methods the aspect's Look breakdown found credible (`pixelriver-target-art`
  references/matching-the-look.md); for audio, the ones that can reach the sound in
  `audio/direction.md`. Never one added to fill a slot or because a service is connected, and
  never once the aspect's sourcing is settled (matching-the-look.md section 4: at the latest when
  the art trial closes). One method that clearly fits needs no bake-off.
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
  `pixelriver sprite clean`), recorded with `pixelriver provenance derive`.
- Keep the cost inside each service's allowance and say the total first.

## 3. In the game, then captured

Put each candidate set into the running game the same way (a dev-only switch, never a shipped URL
parameter), and capture the same moments for each with `pixelriver playtest script` (same seed, same
frames): the asset on screen at play scale, next to its neighbours. Those captures are the
`--evidence`; the judge sees them first.

## 4. Add, review, record

`pixelriver bakeoff add <aspect> --label <source-name> --source <capability> --files <files…> --evidence <captures…>`
per candidate, then `pixelriver bakeoff review <aspect>` (a vision judge with scores per criterion and a
reason per candidate is tried first for images). A pick writes `assets/<aspect>.md`: move the
winner to its shipped path, record that with `pixelriver provenance derive`, and fill the page's
Integration from the running game. Remove the losing candidates from the game.
