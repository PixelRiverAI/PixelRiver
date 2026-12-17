# Matching the look

Sourcing exists to get the look of the chosen target frames (and of any reference or cover the user gave: its
characters and mood) into the running game. For each art aspect, work out what makes the target look that way, which
methods can reproduce it in realtime, and choose only among those. A method count, or the list of connected services,
is never the goal: a method that cannot reach the look is not a candidate. Do it once, right after the target frames
are chosen.

**Contents:** 1. Break down the look · 2. Methods, and what each can reach (asset recipes first) · 3. Choose: one
clear fit, or a bake-off of the credible ones · 4. When sourcing is settled · 5. Record · 6. Worked example

## 1. Break down the look (per aspect)

Aspects are the parts that must look consistent (`player-sprite`, `enemy-sprites`, `tiles`, `backgrounds`,
`ui-icons`). An aspect's name is one string, compared exactly: the `### <aspect>` entry, `pixelriver bakeoff new
<aspect>`, `pixelriver/project.json` `aspects.<aspect>`, a recipe run's `--aspect`, the asset batch's family and
`assets/<aspect>.md`. Open the target frame the aspect is judged against (title, logo and UI aspects: the title frame;
others: core gameplay, as `pixelriver bakeoff new` picks; with no target frame, the user's reference picture, which a
bake-off then takes as `--target <reference>`; else the written art direction) and write what you see, in words a
capture can be checked against:

| Axis | Say |
|---|---|
| Rendering style | painted, flat or cel, pixel, toon 3D, clay, paper cut-out, low-poly, realistic |
| Shading and light | how many tones, hard or soft terminator, light direction, rim light, occlusion, glow |
| Edges and line | outline width and colour, inner lines or silhouette only, hard or soft edges |
| Palette | hues in their roles, saturation, value range (the hexes on `art/direction.md`, read from the target with `pixelriver pixel sample <target> --at <name>=x,y …`), the reserved accent and its share of the frame |
| Texture and detail | flat fills, brush grain, noise, material detail; how much per on-screen pixel |
| Camera and perspective | angle, ortho or perspective, which sides of a thing are seen (it decides 2D or 3D) |
| Motion | frame-by-frame, squash and stretch, rigid tweens, turning in 3D, particles |

**Method class** (each family, before any method is weighed; a seed list, any other words are fine): *reference
only* (the image guides; nothing from it ships), *drawn in code* (meshes, shaders, canvas or SVG made by the game),
*imported model* (a static model from a provider, Blender or a library), *rigged and animated model* (skin, joints and
clips: idle, move, attack, hurt) or *textured production model* (a hero-quality model with full PBR maps). A target
image does not decide the method: a toon-3D frame can come from code, a generator or a rigged model. Say the class
to the user in plain words ("the wolves are rigged and animated models from Meshy; the trees are drawn in code") and
write it on the entry's `- Class:` line; a 3D family without one is `look-method-class-missing` in `pixelriver wiki lint`.

Then name the **deciding features**: the one or two a method is most likely to miss ("soft painted
shading inside a thick dark outline", "rounded volumes shaded the same across 8 run frames").
They decide which methods are credible and they become the bake-off criteria.

**Scale read** (on the core-gameplay frame): measure the player, the key objects (a house, an enemy) and the world
layout the camera shows (play band, street width, yard depth, gaps between platforms) as shares of the frame height,
convert them to logical px at the game's resolution and write them under `art/direction.md` Resolution and on-screen
sizes; they override [pixel-art.md](pixel-art.md)'s default sizes. The drift check (a frame's shares against what
its prompt asked for) came earlier, before the look review (target-art SKILL.md, Scale drift). Where readability
forces a different size, say so. Layout is measured now because it is built early and costly to change.

## 2. Methods, and what each can reach

List everything usable:
`pixelriver services status --need image-gen,image-edit,pixel-art,3d-gen,3d-model,sprite-render,asset-library` and
`pixelriver services suggest --need <kind>` (`ready`, `free` and `unverified` rows), plus your own code-made work
(`agent.*`). Baked sprites and procedural Blender models need `blender.cli` ready (`pixelriver run --app blender …`).
The run's limits hold: under `PIXELRIVER_IMAGE_SCOPE=targets` no generated in-game art, and each service's allowance.
For each method, one clause on whether it reaches the deciding features at play scale, consistently across the
family, moving the way the target moves.

Methods a request names ("OpenAI sprites vs code-drawn vs 3D-rendered sprites", "Meshy vs Tripo vs procedural
Blender") are methods to weigh, not required entrants: each gets its clause and only the credible ones enter. Enter
one that misses only when the user explicitly asks to see it tried, and say what it is expected to miss.

| Method | Reaches | Falls short on |
|---|---|---|
| Image generation (`pixelriver image --purpose asset`, another image card) | painted or illustrated looks, soft shading, rich texture | consistency across a family, exact pixel grids (unless cleaned with `pixelriver sprite clean`: [pixel-art.md](pixel-art.md) section 9); animation frames hold one character only in a one-row strip or `.gif` (the `animated-sprite` recipe; checked with `pixelriver sprite check --frames`), else one key pose, animated in code |
| Image edits with the target frame as `--ref` (for style; a key pose for consistency) | the target's brushwork, line and palette in a new asset composed for the game | near-copies: the target is a style reference only; never a crop or cut-out of the frame, and never the frame with things removed, extended or repainted (check each result beside the target and its peers) |
| Pixel-art services (`--need pixel-art`: PixelLab, Retro Diffusion) | true pixel grids, sprite sheets, frame animation | painted and 3D looks; check with `pixelriver sprite check` |
| Code or shader art ([code-art.md](code-art.md), [pixel-art.md](pixel-art.md)) | flat, cel, vector, pixel art, glow, particles, procedural motion, perfect consistency; at 320x180 or 640x360 a code-drawn set in one named palette can beat cleaned generations on coherence | painterly texture, organic detail at large sizes |
| 3D models rendered live (Meshy, Tripo, `agent.procedural-3d` in Blender) | real perspective and rotation, PBR or toon shading by material, light that changes | painted 2D looks; a toon target needs a toon material and outline over the generated colour, any other look keeps the generated PBR material (request and handling: `pixelriver-services` references/3d-models.md) |
| 3D baked to sprites (Blender renders to PNG frames) | a toon-3D or clay look in a 2D game, consistent turnarounds and animation frames | painted texture unless painted over; set-up time |
| Hybrids: a render painted over (the render as `--ref` for an edit), a generated texture on a code mesh, a code base with a generated detail layer | a look no single method reaches | more steps, each a step of the run that ships the asset (`custom`, then `pixelriver recipe capture`) |
| Free libraries (`pixelriver services suggest --need asset-library`) | fast, consistent families | only when the library's own style already matches the target |

A method that misses a deciding feature is out; say why in one clause. The rest are credible. When every method
misses one, take the one that misses least (in `bakeoff` mode, bake off the two closest) and write the expected gap
under Still differs from the start.

**Asset recipes first:** a recipe and its preset are a method (`sprite` with `drawn` is code art). Search `pixelriver
recipe list --makes <kind>`, then `recipe show <id>`; use one that fits, else copy one and change it; else the
`custom` recipe (any tool; `recipe capture` then drafts the game's own), said in the Decision ("custom: no recipe
makes <what>"; `pixelriver-build` references/asset-recipes.md, Find one). A 3D aspect names `object-3d`, `character-3d` or `animal-3d` when one makes it.

## 3. Choose

- **One clearly fits** (it reaches every deciding feature and each other method misses one): use
  it and record why. In `ask` mode, propose it to the user with that why. In `bakeoff` mode, when
  the user is in the conversation and chose a bake-off for this aspect or its asset family, say
  once "<method> clearly fits because <why>; skip the bake-off?" and run it unless they agree; in
  a hands-off or unattended run, use the clear fit. The final report lists every skipped bake-off.
- **Two or three are credible:** in `decide` mode, take the one most likely to reach the deciding features; the
  ladder (own assets → free → generator → code) only breaks a tie. In `bakeoff` mode, bake off those (usually 2-3),
  never adding one to fill a slot or because a service is connected: usually several recipes, or one recipe under two
  presets or provider variants, each a trial run on the bake-off's brief. The brief and
  `--criteria "matches the target frame's <deciding features>; reads clearly in play"` name the deciding features;
  candidates run in the game and are judged blind against the target frame (`pixelriver-services`
  references/bakeoff-candidates.md). A user who chose the bake-off is asked first:
  `pixelriver bakeoff pick --by agent` is refused (`bakeoff-user-picks`) unless the run is unattended or
  hands-off, or `--why` quotes them. In `ask` mode, give the user the credible methods with one breakdown line each.
- **Spend where the look is set:** the player, the main threats and the environment. An aspect that sits beside a
  decided one with the same look follows that winner and its recipe (its Decision says so) unless its look differs.

## 4. When sourcing is settled

Write the breakdown right after the target frames are chosen, when the art is planned (the design round), before
bulk production; the art trial runs the bake-offs. An aspect's sourcing is settled when its decision or bake-off is
recorded, and at the latest when the art trial closes. An aspect first needed later (a district-3 boss) is broken
down and decided before its first asset is made, usually following a decided winner.

Once an aspect's assets are in the game, and from Finishing on (critic rounds, the done audit), never add candidates
or re-source it, art or audio: a gap to the target (`## Target match`) is closed inside the chosen method (palette,
outline, shading, scale, motion). When the method cannot close a gap, record the gap under Open questions with its
evidence; re-source only when the user asks for it (in a message or a recorded decision).

A game that made an aspect's assets before its breakdown writes an honest record (the method used and why, and the
methods not weighed then, without re-sourcing them; "Decision: recorded after the assets were made: …") and the final
report lists it as a process miss.

## 5. Record

`art/direction.md` `## Look breakdown`, one `### <aspect>` each (until the pick, it says "Pending the target pick"):

```markdown
### player-sprite
- Look: <deciding features first, then the rest of the breakdown>
- Methods: <method>: <reaches or misses which feature>; <method>: <…>
- Decision: <method>, recipe <id> with preset <preset>, because <why it clearly fits> | <method>, custom: no recipe makes <what>, because <why> | bake-off of <A> vs <B> on <deciding features> | follows <aspect> (same look)
- Winner: <capability> (<decisions/<date>-<aspect>-source.md, or agent:decide and why>)
- Still differs: <from an in-game capture beside the target: what differs, and what was done>
- Class: <reference only | drawn in code | imported model | rigged and animated model | textured production model | own words> (3D families)
```

Look, Methods and Decision are written when the art is planned; Winner after the decision and Still differs from the
art trial (until then each says "pending (art trial)"), and Still differs again at Finishing beside `## Target match`,
from an in-game capture. Art drawn in code has no art trial: Winner names the code that draws it, and Still differs
comes from an in-game capture beside the target (or the written direction) at the milestone close; until then
"pending (critic round: drawn in code, no art trial)", never "pending (art trial)". The Decision's sentence names the
recipe and preset (the asset batch, its workers and the done audit read them there).

A decision without a bake-off (a clear fit, `decide`, a user's pick in `ask`) is recorded where a bake-off pick
writes it, so later sessions keep the source and the recipe (`decidedBy=human` when the user chose):

```
pixelriver project set aspects.<aspect>.source=<capability> aspects.<aspect>.mode=<mode> aspects.<aspect>.decidedBy=agent:decide aspects.<aspect>.recipe.id=<id> aspects.<aspect>.recipe.revision=<n> aspects.<aspect>.recipe.source=<shipped|game|personal> aspects.<aspect>.recipe.preset=<preset> aspects.<aspect>.recipe.variants.<step>=<variant>
```

`source` stays a capability: the one that makes the result (`openai.image-gen`; drawn in code, `agent.code-2d`). The
recipe's revision and source as `recipe show <id>` says (your own is `personal`); no `preset` when none; one
`variants.<step>=<variant>` per step that runs one (`recipe show <id> --preset <preset>`), else
`"aspects.<aspect>.recipe.variants={}"` (quoted for PowerShell); a `custom` aspect, no `recipe` keys until `recipe capture` drafted the game's own, then that one. Then `pixelriver
wiki new assets/<aspect>.md --type Asset --title "<name>"` (its Source names the same winner and why it fits).

`pixelriver wiki lint` checks it: a visual aspect in `pixelriver/project.json` `aspects` with no `### <aspect>` is a
warning while building (look-breakdown-missing); at Finishing a missing section or aspect, or an empty or pending
line, is an error (look-breakdown-missing, look-breakdown-incomplete), a warning in an onboarded project (`mode:
existing`). Every `###` under the section is an aspect entry: shared notes go above the first one, and a `####` inside
an entry is part of it. A game with no art aspects writes the line "n/a: <reason>" under the heading. A 3D family (its
name, Decision, Winner or recorded source names a 3D model, Meshy, Tripo, Blender, a mesh or a rig; in a three or
babylon game every entry but UI, title art, backgrounds and effects) with no `- Class:` line and no class named in its
Decision is `look-method-class-missing`: a warning while building, an error at Finishing (a warning in an onboarded
project).

## 6. Worked example

A 2D side-on platformer whose target frame shows toon-3D characters (rounded volumes, a hard two-tone cel terminator,
a 3 px dark outline, a rim light) on a painted, soft-edged background.

```markdown
### player-sprite
- Look: rounded volumes shaded the same across 8 run frames; hard 2-tone cel terminator, 3 px #1B1426 outline, rim
  light from the top-left; flat colour, no texture.
- Methods: no asset recipe makes a toon-3D sprite (`recipe list --makes image`: pixel-art sprites and clips only);
  OpenAI one-row strip: right key pose, but 8 run frames drift (checked with zoom), out; code-drawn 2D: flat shapes
  miss the volume, out; Meshy model with a toon material baked to 8 run frames in Blender (inverted-hull outline):
  volume, terminator and frames, credible; OpenAI edit with the target as a style --ref, key pose animated in code:
  credible for the look, weak on the frames.
- Decision: bake-off of meshy-baked vs openai-edit, both entered by hand (no recipe makes them; the winner's family runs `custom`), on "cel terminator and
  outline match the target; the run cycle reads as one character".
- Winner: meshy.3d-gen (decisions/2026-10-18-player-sprite-source.md).
- Still differs: outline 2 px against the target's 3 px: raised the hull width; matches now.

### enemy-sprites
- Look: the same toon-3D build as player-sprite (volumes, terminator, outline, rim light).
- Methods: as player-sprite.
- Decision: follows player-sprite (same look; no bake-off).
- Winner: meshy.3d-gen (agent:decide, follows player-sprite).
- Still differs: none beside the target in the art-trial capture.

### backgrounds
- Look: painted, soft edges, visible brush grain, low contrast behind the play band.
- Methods: a 3D render reads too clean, out; code gradients lack the grain, out; OpenAI edit with the target as a
  style --ref reaches grain and palette.
- Decision: OpenAI edit, `custom`: no recipe makes a parallax layer; the only method with the brush grain (no
  bake-off): new parallax layers composed for the play band, no characters or HUD, the target a style reference only.
- Winner: openai.image-edit (agent:decide, the clear fit above).
- Still differs: slightly more saturated than the target: lowered saturation 10% in post.
```
