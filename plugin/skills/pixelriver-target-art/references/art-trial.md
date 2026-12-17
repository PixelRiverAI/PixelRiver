# Art trial: one representative asset first

An art trial is needed before an asset family is made in bulk by a paid or generated method: one representative of
it in the running game, accepted, before the rest; a family drawn in code (outside the pixel studio, which records
its frame) answers `## Art trial` with "n/a: drawn in code, no bulk spend; look judged in the critic round"
(`pixelriver gates` prints "none needed"). A giant, off-screen or wrongly proportioned model then costs one asset, not
thirty. The trial runs the bake-offs the Look
breakdown calls for ([matching-the-look.md](matching-the-look.md)) and closes when each family's representative is
accepted.

## Contents

1. What the representative is
2. The 3D gate (imported, rigged and textured models)
3. Record
4. Who accepts, and hands-off runs
5. After the trial
6. Style-true prompts
7. Rig checks
8. Count the assets

## 1. What the representative is

The riskiest member of the family at game scale in one assembled scene, compared with the target frame: the player
character, the main threat, a typical tile set. One per family; a family that follows another's method (same look,
same method class) is covered by that family's trial (its `Covers:` line). It goes into the game, so it is a recipe run
(`--trial`; `custom` where no recipe makes it); drafts made on the way (a concept picture, a test render) stay under
`.pixelriver/drafts/` and need no run.

## 2. The 3D gate (imported, rigged and textured models)

For a family whose method class is *imported model*, *rigged and animated model* or *textured production model*:

1. **One hero first.** Make one textured, rigged hero with the method the Look breakdown decided (prompts:
   section 6, Style-true prompts): where its Decision names `object-3d`, `character-3d` or `animal-3d`, one run of it with that
   preset, `--aspect <family> --trial`; where no recipe makes it, a `custom` run. Never batch-generate the family
   before step 5.
2. **Check the file:** `pixelriver model check <hero.glb> --height <m> --style <style>` (or the `Model height:`,
   `Proportions:` and `Clips:` lines on its asset page). armature-scale, height-off, not-grounded, proportion-off and
   clips-missing are fixed before anything else: proportion-off means regenerate with the style-true prompt, not a
   rescale.
3. **Import it at game scale** through the starter's `src/core/fit-model.ts` (`fitModel(root, { height })`: world
   matrices updated, skinned bounds, scaled to the target height, stood on y = 0). Never size a model from its raw
   geometry or one mesh's bounds.
4. **Show the strip in the game camera:** idle, move, turn, attack and hurt, standing on the ground, beside the
   target frame (a scenario or `pixelriver playtest script` capture of each state at the real camera distance and FOV). It
   must read at the on-screen size `art/direction.md` names, and its feet must stay on the ground in every clip.
5. **Accept it** (section 4), then make the rest of the family the same way: runs of the same recipe and preset
   (`--production --aspect <family>`); a `custom` representative's family runs the recipe `recipe capture` drafted
   from it.

Never batch a bulk 3D family before its art trial is accepted: `pixelriver gates --json` says which families may
go. On Claude Code the `/pixelriver:asset-fanout` planner reads it and refuses the family; elsewhere read it yourself
before handing families to the host's agents (pixelriver-build references/orchestration.md). One 3D family per run
goes as the representative, and an asset worker given an unaccepted 3D family makes only the representative. `pixelriver gates --family "<name>=<method>"` says GO, TRIAL or WAIT for a family, with the reason. A
production run of a recipe that makes a 3D model is refused until the trial of its `--aspect` is accepted, so the
family, the Look breakdown entry and the runs' `--aspect` are one name.

## 3. Record

`art/direction.md` `## Art trial`, one `### <family>` each (named as in the Look breakdown and the fan-out). Until the
first trial the section holds the template's "Not run yet" line; lint fails it at Finishing (`art-record-placeholder`)
unless trials or an "n/a: <reason>" line replace it.

```markdown
### hero-models
- Representative: public/models/halla.glb (rigged and animated model)
- Covers: wolf-models, villager-models
- Checks: pixelriver model check public/models/halla.glb --height 1.6 --style chibi: 0 warnings
- Strip: capture:art-trial-hero (idle, move, turn, attack, hurt in the game camera, beside the target)
- rejected: proportions read as an ordinary anime human; regenerated with the chibi prompt
- accepted: <evidence>
```

The last `accepted:`, `rejected:` or `pending:` line is the state. `- accepted: <evidence>` cites the strip
(`capture:`, `scenario:` or a file) and who accepted it: the owner's words (an owner verdict on the area art-trial, cited as `owner:art-trial`), or "agent, hands-off". An `accepted:` line with no evidence counts as pending. A rejection
keeps its line, so the next session sees what was tried. `pixelriver gates` reads these lines.

## 4. Who accepts, and hands-off runs

Interactive builds: show the owner the strip (the play window or the captures beside the target) and ask one
question: "Is this the look and scale you want for the <family>?" Keep building code meanwhile; only the family's
bulk art waits. Hands-off builds and evals never wait: the agent accepts on the evidence (checks clean, strip read
at game scale beside the target) and writes "agent, hands-off" in the line; the final note says the owner has not
seen it.

## 5. After the trial

Every later asset of the family is made the representative's way: a run of its recipe with its preset and variants
(`aspects.<family>.recipe` in `pixelriver/project.json` once recorded), or, after a `custom` representative, the
recipe `pixelriver recipe capture` drafted from it, with its request settings and prompt. Each gets the same `pixelriver model check` (a recipe run checks its own model). A family first needed later (a boss) gets its own trial before its bulk. Gaps found at Finishing
are closed inside the method ([matching-the-look.md](matching-the-look.md) section 4), never with a new trial.

## 6. Style-true prompts

For text-to-3D, and the input image of image-to-3D. Generators pull every character toward ordinary adult
proportions (chibi heroes come back as ordinary anime humans). State the proportions as
numbers and shapes, first, and repeat the style's deciding features from the Look breakdown:

- Proportions first, as a head count and shapes: "chibi toy figure, 2.5 heads tall, head as wide as the shoulders,
  short stubby limbs, mitten hands, big eyes low on the face"; "stylized, 5 heads tall, oversized hands and feet".
- Pose for rigging: "A-pose (or T-pose), arms away from the body, legs apart, facing forward, neutral face, one
  character, whole body, plain background".
- Material and finish from the look: "smooth painted vinyl, soft toon shading baked into the colour, no fine wrinkles".
- Never "realistic", "detailed anatomy", "highly detailed" or a celebrity, franchise or artist name.
- For image-to-3D, make the input image with the same words (`pixelriver image … --ref <target frame>`), check its head
  count before paying for the model, and keep `image_enhancement: false` (Meshy) so the input's proportions survive.

**Regenerate if** `pixelriver model check` reports proportion-off (the head count is off the style), the face or hands
lose the style's shapes, the silhouette reads as a different character beside the target at game scale, or the pose
has arms fused to the body (rigging fails). Regenerate the input image or the prompt, never rescale parts of a
textured model locally. One hero first, accepted in the game, then the rest with the same words.

## 7. Rig checks

`pixelriver model check` reads every rigged model (any provider, Blender or a library): its skins, joints, node
scale, clips and rest-pose bounds drawn through the joints. Warnings: `armature-scale` (an armature node scaled far from 1, such
as 0.01: bounds from the raw geometry or stale matrices are 100x off), `clips-missing` (no idle, move or attack
clip), `height-off` (over 1.5x off the expected height), `not-grounded` (lowest point off y = 0) and
`proportion-off` (head count off the style: chibi 1.5-3.2, toy 2.5-4.5, stylized 3.5-6.5, anime 6-8.5). Write the
expectations on the family's asset page (or art/direction.md) as `Model height: 1.6 m`,
`Proportions: chibi (2-3 heads)` and `Clips: idle, walk|run, attack, hurt` (`Clips: separate files` when each clip
is its own file), or pass `--height`, `--style` or `--heads`, `--clips`. A model with no skin skips them with a note.

## 8. Count the assets

Before the plan's art milestone, count what the game needs. On each asset page (`assets/<family>.md`, the art and
audio families) write `## Needed`: one line per asset the design pages and Game Targets call for (its name, the method
its Look breakdown chose, its animations, outfit stages or variants), then the family's total. Rigged characters list
their clips (idle, run, jump, aim, throw, hit, death). Count sounds per action and event, and music per scene and layer.

The plan then gets one batch task per family that names its count ("the 14 props on assets/props.md"). Generated and
rigged models, their clean-up and music take the longest: start each family's batch in the background
(on Claude Code `/pixelriver:asset-fanout`) as soon as its representative is accepted, never in the last milestone.
A 2.5D demo level can need about 80: six rigged characters, seven weapons, fifteen props, an environment kit, thirty sounds and five music
stems. Code stand-ins keep the game playable meanwhile; they are not the plan for the shipped look.

**The gate.** An aspect that is a bake-off or names a generating service (Meshy, Tripo, an image, voice or music
generator) must show a start before content grows on stand-ins: `pixelriver milestone close` (any milestone) and every M2+
commit refuse until it has a bake-off folder (`pixelriver bakeoff new <aspect>`), an `## Art trial` entry, or an asset of
that provider in `pixelriver/provenance/`. Start it right after M1's loop plays. Judge each representative in its scene through every discipline's eye ([scene-review.md](scene-review.md)) before its family goes to bulk. Only the user can move it later: write
"Asset pipeline later: <their reason>" in art/direction.md.
