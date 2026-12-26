# Art trial: one representative asset first

One representative of an asset family goes into the running game and is accepted before the rest is made, so a giant,
off-screen, wrongly proportioned or dull model costs one asset, not thirty.

## Contents

1. When a trial is needed
2. A look-off for the hero
3. The representative, and the 3D gate
4. Style-true prompts
5. Rig checks
6. Record, and who accepts
7. After the trial
8. Count the assets

## 1. When a trial is needed

- **Before a family is made in bulk** by a paid or generated method. A family that follows another's method (same look,
  same method class) is covered by that family's trial (its `Covers:` line).
- **For the player character and any character on screen most of the time, also when you mean to draw it in code**, if an
  image provider is approved for this game and the target look is painted or detailed. Before you build the rig, make one
  action or view both ways, in code and generated, put both in the running game and let a fresh judge pick blind (the
  owner, where the aspect's mode says they pick). Code
  is good at props, effects and shapes; a painted face and body is where it most often loses (one build spent an hour on
  a code-posed cast that then came last in all three actions). Pixel, flat and vector looks are exempt.
- **Not** for other art drawn in code: props, effects, UI, pixel art outside the pixel studio (which records its own
  frame). When nothing needs a trial, `## Art trial` says "n/a: drawn in code, no bulk spend; look judged in the critic
  round" (`pixelriver gates` prints "none needed").

The trial also runs the bake-offs the Look breakdown calls for ([matching-the-look.md](matching-the-look.md)).

## 2. A look-off for the hero

A bake-off compares methods; this compares designs. Do it before the character family is made, unless the owner supplied
the hero's look or the build has under two hours.

1. Write three briefs that differ in more than colour: proportions, silhouette, costume, face, and the one detail a
   player would remember.
2. Start three artists at once (helpers with files of their own), one brief each. Each makes **one first draft in the
   running game**, behind a dev-only switch such as `?hero=b`: standing, moving and doing the core action, in the game
   camera. For a hero that will be a paid 3D model, the draft is its concept picture.
3. Put the same captures of all three on one sheet (`pixelriver sheet`), marked A, B, C.
4. The owner picks from the sheet; other work goes on meanwhile. Hands-off: one fresh judge picks, who drew none of them
   and sees only the sheet and the target frame.
5. Put all the effort into the winner. Remove the other two and the switch.

No rounds of critique and revision before the pick: first drafts are enough to choose from.

## 3. The representative, and the 3D gate

Take the riskiest member of the family at game scale in one assembled scene: the player character, the main threat, a
typical tile set. It ships, so it is a recipe run (`--trial`; `custom` where no recipe makes it). Drafts on the way stay
under `.pixelriver/drafts/`.

Open it beside the target frame, both full size: name what the target has and it lacks, and improve it before you ask
anyone to accept it. For a deeper look by discipline: [scene-review.md](scene-review.md).

For an *imported model*, a *rigged and animated model* or a *textured production model*:

1. **One hero first:** one run of the recipe the Decision names (`object-3d`, `character-3d` or `animal-3d`) with its
   preset, `--aspect <family> --trial`, or a `custom` run. Never batch the family before it is accepted.
2. **Check the file:** `pixelriver model check <hero.glb> --height <m> --style <style>` (section 5).
3. **Import it at game scale** through the starter's `src/core/fit-model.ts` (`fitModel(root, { height })`). Never size a
   model from its raw geometry or one mesh's bounds.
4. **Show the strip in the game camera:** idle, move, turn, attack and hurt, standing on the ground, beside the target
   frame, at the real camera distance. It must read at the on-screen size `art/direction.md` names, joints and hands must
   look right in motion, and its feet stay on the ground in every clip.
5. **Accept it** (section 6), then make the rest the same way.

`pixelriver gates` says which families may go, and `pixelriver gates --family "<name>=<method>"` says GO, TRIAL or WAIT
for one, with the reason. On Claude Code the `/pixelriver:asset-fanout` planner reads it and refuses the family;
elsewhere read it before you hand families out. A production run of a recipe that makes a 3D model is refused until the
trial of its `--aspect` is accepted, so the family, the Look breakdown entry and the runs' `--aspect` are one name.

## 4. Style-true prompts

For text-to-3D, and the input image of image-to-3D. Generators pull every character toward ordinary adult proportions
(chibi heroes come back as ordinary anime humans), so state the proportions first, as numbers and shapes:

- **Proportions:** "chibi toy figure, 2.5 heads tall, head as wide as the shoulders, short stubby limbs, mitten hands,
  big eyes low on the face"; "stylized, 5 heads tall, oversized hands and feet".
- **Pose for rigging:** "A-pose (or T-pose), arms away from the body, legs apart, facing forward, neutral face, one
  character, whole body, plain background".
- **Material and finish** from the look: "smooth painted vinyl, soft toon shading baked into the colour, no fine
  wrinkles".
- Never "realistic", "detailed anatomy", "highly detailed" or a celebrity, franchise or artist name.
- For image-to-3D make the input picture with the same words (`pixelriver image … --ref <target frame>`), check its head
  count before paying for the model, and keep `image_enhancement: false` (Meshy) so its proportions survive. Characters
  get front, side and back pictures (`pixelriver guide 3d-models`, Multi-view for characters).

**Regenerate** when the head count is off the style, the face or hands lose the style's shapes, the silhouette reads as
another character beside the target, or the arms are fused to the body (rigging fails). Regenerate the picture or the
prompt; never rescale parts of a textured model locally.

## 5. Rig checks

`pixelriver model check` reads every rigged model's skins, joints, node scale, clips and rest-pose bounds. Fix these
before anything else:

| Warning | Means |
|---|---|
| `armature-scale` | an armature node scaled far from 1, such as 0.01: bounds from raw geometry are 100x off |
| `clips-missing` | no idle, move or attack clip |
| `height-off` | over 1.5x off the expected height |
| `not-grounded` | lowest point off y = 0 |
| `proportion-off` | head count off the style (chibi 1.5-3.2, toy 2.5-4.5, stylized 3.5-6.5, anime 6-8.5): regenerate, never rescale |

Write the expectations on the family's asset page (or art/direction.md) as `Model height: 1.6 m`, `Proportions: chibi
(2-3 heads)` and `Clips: idle, walk|run, attack, hurt` (`Clips: separate files` when each clip is its own file), or pass
`--height`, `--style` or `--heads`, `--clips`. A model with no skin skips them with a note.

## 6. Record, and who accepts

`art/direction.md` `## Art trial`, one `### <family>` each, named as in the Look breakdown. Until the first trial it
keeps the template's "Not run yet" line, which lint names at Finishing (`art-record-placeholder`, a warning).

```markdown
### hero-models
- Representative: public/models/halla.glb (rigged and animated model)
- Covers: wolf-models, villager-models
- Checks: pixelriver model check public/models/halla.glb --height 1.6 --style chibi: 0 warnings
- Strip: capture:art-trial-hero (idle, move, turn, attack, hurt in the game camera, beside the target)
- rejected: proportions read as an ordinary anime human; regenerated with the chibi prompt
- accepted: <evidence>
```

The last `accepted:`, `rejected:` or `pending:` line is the state, and `pixelriver gates` reads it. `- accepted:
<evidence>` cites the strip (`capture:`, `scenario:` or a file) and who accepted it: the owner's words (an owner verdict
on the area art-trial, cited as `owner:art-trial`) or "agent, hands-off". With no evidence it counts as pending. A
rejection keeps its line, so the next session sees what was tried.

**Attended builds:** show the owner the strip beside the target and ask one question: "Is this the look and scale you
want for the <family>?" Keep building meanwhile; only the family's bulk art waits. **Hands-off builds** never wait: accept
on the evidence, write "agent, hands-off", and say in the final note that the owner has not seen it.

## 7. After the trial

Make every later asset of the family the representative's way: its recipe, preset and variants
(`aspects.<family>.recipe` in `pixelriver/project.json`), or the recipe `pixelriver recipe capture` drafted from a
`custom` one. A family first needed later (a boss) gets its own trial before its bulk. Gaps found later are closed inside
the method first; when it may be changed: [matching-the-look.md](matching-the-look.md) section 4.

## 8. Count the assets

Before the plan's art milestone, count what the game needs. On each asset page (`assets/<family>.md`, art and audio)
write `## Needed`: one line per asset the design pages and Game Targets call for (its name, method, animations, outfits
or variants), then the family's total. Rigged characters list their clips; sounds are counted per action and event,
music per scene and layer. A 2.5D demo level can need about 80: six rigged characters, seven weapons, fifteen props, an
environment kit, thirty sounds and five music stems.

The plan gets one batch task per family that names its count ("the 14 props on assets/props.md"). Generated and rigged
models, their clean-up and music take the longest: start each batch in the background (on Claude Code
`/pixelriver:asset-fanout`) as soon as its representative is accepted, never in the last milestone. Code stand-ins keep
the game playable meanwhile; they are not the plan for the shipped look.

**The gate:** an aspect that is a bake-off or names a generating service (Meshy, Tripo, an image, voice or music
generator) must show a start before content grows on stand-ins: `pixelriver milestone close` and every M2+ commit refuse
until it has a bake-off folder (`pixelriver bakeoff new <aspect>`), an `## Art trial` entry or an asset of that provider
in `pixelriver/provenance/`. Start it right after M1's loop plays. Only the user can move it later: "Asset pipeline later:
<their reason>" in art/direction.md.
