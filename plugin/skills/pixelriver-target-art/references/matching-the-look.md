# Matching the look

How the look of the chosen target frames gets into the running game. Per art aspect: what makes the target look that
way, which methods can reach it in realtime, and which one you use. Do it once, right after the target frames are
chosen. The number of methods tried is never the goal.

**Contents:** 1. Break down the look · 2. Methods, and what each can reach · 3. Choose · 4. When sourcing is settled ·
5. Raise the bar from your own capture · 6. Record · 7. Worked example

## 1. Break down the look (per aspect)

Aspects are the parts that must look consistent (`player-sprite`, `enemy-sprites`, `tiles`, `backgrounds`,
`ui-icons`). An aspect's name is one string, compared exactly: the `### <aspect>` entry, `pixelriver bakeoff new
<aspect>`, `pixelriver/project.json` `aspects.<aspect>`, a recipe run's `--aspect`, the asset batch's family and
`assets/<aspect>.md`. Open the target frame the aspect is judged against (core gameplay; the title frame for logos and
menus; with no frame, the user's reference picture, given to a bake-off as `--target <reference>`; else the written art
direction) and write what you see, in words a capture can be checked against: rendering style, shading and light,
edges and line, palette (hexes: `pixelriver pixel sample <target> --at <name>=x,y …`), texture and detail per on-screen
pixel, camera and perspective, motion.

Then name the **deciding features**: the one or two a method is most likely to miss ("soft painted shading inside a
thick dark outline", "rounded volumes shaded the same across 8 run frames"). They decide which methods are credible,
and they become the bake-off's criteria.

**Method class**, per family (any other words are fine): *reference only* (nothing from it ships), *drawn in code*
(meshes, shaders, canvas or SVG), *imported model* (a static model from a provider, Blender or a library), *rigged and
animated model* (skin, joints and clips) or *textured production model* (a hero-quality model with full PBR maps). A
target image does not decide the method: a toon-3D frame can come from code, a generator or a rigged model. Say the
class to the user in plain words ("the wolves are rigged and animated models from Meshy; the trees are drawn in code")
and write it on the entry's `- Class:` line.

**Scale read** (on the core-gameplay frame): measure the player, the key objects and the layout the camera shows (play
band, street width, gaps between platforms) as shares of the frame height, convert them to logical px at the game's
resolution and write them under `art/direction.md` Resolution and on-screen sizes; they override
[pixel-art.md](pixel-art.md)'s default sizes. Where readability forces a different size, say so. Layout is measured now
because it is built early and costly to change.

## 2. Methods, and what each can reach

List everything usable: `pixelriver services status --need
image-gen,image-edit,pixel-art,3d-gen,3d-model,sprite-render,asset-library`, `pixelriver services suggest --need <kind>`,
and your own code-made work (`agent.*`). For 3D, rank the subjects first (`pixelriver guide 3d-models --section "Plan
the models"`). For each method write one clause: does it reach the deciding features at play scale, consistently across
the family, moving the way the target moves? A method a request names ("Meshy vs procedural Blender") gets its clause
like the others, and enters a bake-off only when it is credible or the user asks to see it tried.

| Method | Reaches | Falls short on |
|---|---|---|
| Image generation (`pixelriver image --purpose asset`, another image card) | painted or illustrated looks, soft shading, rich texture | consistency across a family; exact pixel grids unless cleaned (`pixelriver sprite clean`); animation frames hold one character only in a one-row strip or `.gif` (the `animated-sprite` recipe) |
| Image edits with the target frame or a key pose as `--ref` | the target's brushwork, line and palette in a new asset | near-copies: the target is a style reference only, never a crop or cut-out of the frame, and never the frame with things removed, extended or repainted |
| Pixel-art services (`--need pixel-art`) | true pixel grids, sheets, frame animation | painted and 3D looks; check with `pixelriver sprite check` |
| Code or shader art ([code-art.md](code-art.md), [pixel-art.md](pixel-art.md)) | flat, cel, vector, pixel art, glow, particles, procedural motion, perfect consistency; at 320x180 or 640x360 one named palette can beat cleaned generations on coherence | painterly texture, organic detail and faces at large sizes |
| 3D models rendered live (Meshy, Tripo, Blender) | real perspective and rotation, materials that answer light | painted 2D looks; a toon target needs a toon material and outline over the generated colour (`pixelriver guide 3d-models`) |
| 3D baked to sprites (Blender to PNG frames; `blender.cli` ready) | toon-3D or clay in a 2D game, consistent turnarounds and frames | painted texture unless painted over; set-up time |
| Hybrids: a render painted over, a generated texture on a code mesh, a code base with a generated detail layer | looks no single method reaches | more steps, each a step of the run that ships the asset |
| Free libraries (`--need asset-library`) | fast, consistent families | only when the library's own style already matches |

A method that misses a deciding feature is out: say why in one clause. When every method misses one, take the one that
misses least (in `bakeoff` mode, bake off the two closest) and write the expected gap under Still differs.

**Asset recipes first:** a recipe and its preset are a method (`sprite` with `drawn` is code art). Search
`pixelriver recipe list --makes <kind>`, then `recipe show <id>`. None fits: the `custom` recipe, said in the Decision
("custom: no recipe makes <what>"). A 3D aspect names `object-3d`, `character-3d` or `animal-3d` when one makes it.

## 3. Choose

- **One clearly fits:** use it and record why. In `ask` mode propose it with that why. In `bakeoff` mode, when the user
  is there and chose a bake-off for this aspect, say once "<method> clearly fits because <why>; skip the bake-off?" and
  run it unless they agree. The final report lists every skipped bake-off.
- **Two or three are credible:** in `decide` mode take the one most likely to reach the deciding features. In `bakeoff`
  mode bake off those, never adding one to fill a slot: each is a trial run, judged blind in the running game against
  the target frame (`pixelriver-services` references/bakeoff-candidates.md) on `--criteria "matches the target frame's
  <deciding features>; reads clearly in play"`. A user who chose the bake-off is asked first:
  `pixelriver bakeoff pick --by agent` is refused (`bakeoff-user-picks`) unless the run is unattended or
  hands-off, or `--why` quotes them. In `ask` mode give the user the credible methods with one line each.
- **Spend where the look is set:** the player, the main threats and the environment. An aspect beside a decided one
  with the same look follows that winner and its recipe, and its Decision says so.

## 4. When sourcing is settled

An aspect is settled when its decision or bake-off is recorded, at the latest when the art trial closes. One first
needed later (a district-3 boss) is broken down and decided before its first asset, usually following a winner.

After that, close gaps inside the method first: palette, outline, shading, detail, materials, scale, motion. Change the
method when a fresh check (a critic, a target check, a scene review) names **the same gap twice** on the hero, the main
threats or the main scene, inside the spending limits: record the two checks and why. Once a time budget has reached
Finishing time, keep what works and write the gap under Open questions. The user can ask for a new source at any time.

A game that made its assets before a breakdown writes an honest record: "Decision: recorded after the assets were made:
<method, why, what was not weighed>".

## 5. Raise the bar from your own capture

The first targets are free compositions, so it is easy to believe the style matches. The same view drawn much richer
turns every difference into a thing you can build. Do it when the first real art is in, before content is made in bulk,
and once more when content is in. Under a time budget of a few hours, once.

1. **Capture** the opening and the busiest moment (3-5 views at most) in the running game: `pixelriver look`, or a
   `pixelriver playtest script` screenshot at the frame you want. Use the single picture, not a contact sheet.
2. **Ask for the same view at a much higher level**, with an image provider and inside the spending allowance:

   ```bash
   pixelriver image --ref <capture.png> --prompt-file .pixelriver/drafts/prompts/opening-raised.txt --purpose target --size 1536x864 --out .pixelriver/drafts/images/opening-raised.png
   ```

   The prompt file says: "The same in-game screenshot: same camera, same layout, same characters and HUD in the same
   places, same palette and style. Raise everything else: <materials with wear, seams and variation>, <the key light,
   its shadows, contact shadow, bounce>, <plants, props and clutter this place would have>, <depth and air behind the
   play area>." It keeps the style the user picked and asks for more of it. `--ref` needs an OpenAI key; your host's
   own image tool can do the edit too. With no image service, open the capture and write what that picture would show.
3. **List the gaps**, target beside capture at full size: "walls: one beige slab → courses of stone, chipped edges, moss
   at the foot". Each becomes a plan task or a Game Target. Mark what is not worth chasing.
4. **Rebuild towards it**, the biggest difference first, and compare again from the same camera.

A raised picture is a target only: nothing from it ships. The user's pick stays the look. In an attended build show them
the raised picture beside the capture and keep building; once they agree, lock it as the state's lead (`pixelriver
targets lock gameplay=<file>`: the old lead moves to `targets/alternates/`). Hands-off, lock it yourself and say so.

## 6. Record

`art/direction.md` `## Look breakdown`, one `### <aspect>` each (until the pick: "Pending the target pick"):

```markdown
### player-sprite
- Look: <deciding features first, then the rest>
- Methods: <method>: <reaches or misses which feature>; <method>: <…>
- Decision: <method>, recipe <id> with preset <preset>, because <why> | <method>, custom: no recipe makes <what>, because <why> | bake-off of <A> vs <B> on <deciding features> | follows <aspect> (same look)
- Winner: <capability> (<decisions/<date>-<aspect>-source.md, or agent:decide and why>)
- Still differs: <from an in-game capture beside the target: what differs, and what was done>
- Class: <reference only | drawn in code | imported model | rigged and animated model | textured production model | own words> (3D families)
```

Look, Methods and Decision are written when the art is planned. Winner and Still differs say "pending (art trial)" until
the trial, and Still differs is written again at Finishing. Art drawn in code without a trial: Winner names the code that
draws it, and Still differs comes from an in-game capture beside the target at the milestone close (until then "pending
(critic round: drawn in code, no art trial)"). Workers and the done audit read the recipe and preset from the Decision.

A decision without a bake-off is recorded where a pick writes it, so later sessions keep it (`decidedBy=human` when the
user chose):

```
pixelriver project set aspects.<aspect>.source=<capability> aspects.<aspect>.mode=<mode> aspects.<aspect>.decidedBy=agent:decide aspects.<aspect>.recipe.id=<id> aspects.<aspect>.recipe.revision=<n> aspects.<aspect>.recipe.source=<shipped|game|personal> aspects.<aspect>.recipe.preset=<preset> aspects.<aspect>.recipe.variants.<step>=<variant>
```

`source` is the capability that makes the result (`openai.image-gen`; drawn in code, `agent.code-2d`). The recipe's
revision and source are as `recipe show <id>` says; no `preset` when none; one `variants.<step>=<variant>` per step that
runs one, else `"aspects.<aspect>.recipe.variants={}"` (quoted for PowerShell). A `custom` aspect has no `recipe` keys
until `recipe capture` drafted the game's own. Then `pixelriver wiki new assets/<aspect>.md --type Asset --title
"<name>"`.

**What lint names,** always as warnings: a visual aspect in `aspects` with no `### <aspect>` (`look-breakdown-missing`), an
empty or pending line at Finishing (`look-breakdown-incomplete`), a 3D family with no `- Class:` line and no class in its
Decision (`look-method-class-missing`). Every `###` under the section is an aspect entry: shared notes go above the
first one, a `####` belongs to its entry. No art aspects: "n/a: <reason>".

## 7. Worked example

A 2D platformer whose target frame shows toon-3D characters on a painted background.

```markdown
### player-sprite
- Look: rounded volumes shaded the same across 8 run frames; hard 2-tone cel terminator, 3 px #1B1426 outline, rim
  light from the top-left; flat colour, no texture.
- Methods: OpenAI one-row strip: right key pose, but 8 run frames drift, out; code-drawn 2D: misses the volume, out;
  Meshy model with a toon material baked to 8 frames in Blender: volume, terminator and frames, credible; OpenAI edit
  with the target as a style --ref, key pose animated in code: credible for the look, weak on the frames.
- Decision: bake-off of meshy-baked vs openai-edit, custom: no recipe makes a toon-3D sprite, on "cel terminator and
  outline match the target; the run cycle reads as one character".
- Winner: meshy.3d-gen (decisions/2026-10-18-player-sprite-source.md).
- Still differs: outline 2 px against the target's 3 px: raised the hull width; matches now.
```
