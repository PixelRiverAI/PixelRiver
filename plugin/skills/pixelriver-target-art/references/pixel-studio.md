# The pixel studio: code-drawn pixel art made by a team of agents

A small studio of agents makes a game's pixel art in code: one lead sets the look in writing and in a shared module,
discipline artists each own their files and build in parallel, fresh reviewers judge each discipline against the
target frame and the direction with evidence, and the artists polish until the reviews pass. The studio draws the
game's art in code; the target frame it matches may come from anywhere (a generated frame, the creator's own picture,
a style's gallery picture). Tools: the pixel kit and its method ([pixel-kit.md](pixel-kit.md), `pixelriver pixel
add`), the style's recipe when its atlas entry names one (heavy dither: [recipes/moody-pixel.md](recipes/moody-pixel.md))
and `pixelriver zoom | sheet | compare | sprite check | pixel stats`.

## Contents

1. When a game uses it
2. Roles and ownership
3. Phase 0: the lead sets the look
4. Phase 1: artists build in parallel
5. Phase 2: the lead composes
6. Phase 3: fresh reviewers
7. Phase 4: polish rounds and the edge pass
8. Phase 5: close

## 1. When a game uses it

- **When:** a code-pixel route (`pixelriver styles show` names the game's style and route) whose look a single pass
  will not reach: a style with a recipe, a dense layered scene, a hero frame the target sets high. One frame at a
  time: core gameplay first (the art trial's representative scene, [art-trial.md](art-trial.md)), then each locked
  state that looks different, reusing the shared module and the locked poses.
- **Who:** the agent running the build is the lead. Each other role is one of your host's general-purpose subagents,
  briefed from this page (the rung and the caps of pixelriver-build references/orchestration.md; artists in the
  background, at most one per discipline at once); not PixelRiver's asset worker, whose art-trial rule stops after
  one representative asset. Every artist and reviewer prompt names its wiki brief path (prompts.md §7), the
  direction, the files it owns and the references by name, never by a path into the plugin: the recipe
  (`pixelriver guide recipes/<style id>`), the kit's method (`pixelriver guide pixel-kit`) and this page
  (`pixelriver guide pixel-studio --section "<its phase>"`). With no subagents, run the roles in turn yourself, and say
  in the review notes that the reviews were not fresh.
- **Budget:** about 2 hours of wall time and 20-25 agent runs per frame (lead, 4 artists, 6 reviews, 3 polish passes
  per artist, one extra sprite round, the edge pass). A tighter time budget (`pixelriver budget`) cuts polish rounds
  first, never the pose sheet lock, the fresh reviews or the edge pass. Under about 6 hours in all, the studio makes
  the core-gameplay frame only and the other states are single passes on its shared module; under about 3 hours, no
  studio: one pass with the kit and the recipe, its numbers measured.
- **Where it lands:** the accepted frame closes the art trial (`## Art trial` on `art/direction.md`); the shipped
  sheets, layers and their JSON go where the game loads them, each with its `assets/<slug>.md` page (prompts.md §8);
  the review notes and the scores feed the target checks.

## 2. Roles and ownership (never edit a file you do not own)

Art source lives in the game's `tools/art/` (committed); review packs and reviews in `.pixelriver/studio/`. A studio
folder outside the game works the same, every path below relative to it (plain `.mjs` scripts import the kit's `.mts`
on Node 24 or newer). The direction lives on the wiki's `art/direction.md`; the lead writes each of its sections there
(hard rules, briefs, targets, the edge table, the decisions log) with `pixelriver wiki append art/direction.md
--section "<heading>" --stdin` (`--replace` rewrites a section's own text, a placeholder included), each decision with
`pixelriver wiki decision`.

| Role | Owns | Makes |
|---|---|---|
| **Lead** | `art/direction.md`, `tools/art/look.mts`, `tools/art/frame.mts`, `tools/art/lead/`, `tools/art/samples/` | the art direction, the shared palette/light module, the frame compositor, the review pack, the style sample, each discipline's brief, the hero's pose sheet sign-off, the decisions log |
| **Background artist** | `tools/art/bg/` and its renders | sky, moon or sun, clouds, far and mid layers, the fog stack (fog layers, front wisp, mist stripes, foot fades, beams), the front silhouette layer |
| **Terrain artist** | `tools/art/terrain/` and its renders, props baked with the terrain | the level grid painted (masonry, caps, back walls, arches, ledges, the dark core, cast shadows), tufts, vines, static props |
| **Sprite artist** | `tools/art/sprites/` and the sprite sheets | the pose sheet, then the hero and every animation, creatures, animated props, pickups |
| **Light and effects artist** | `tools/art/vfx/` (functions `frame.mts` calls) | every light (from the recipe's presets), particles, the vignette, ambient life, the HUD (drawn over the frame), the light layer for measurement |
| **Reviewers** (fresh each round) | `.pixelriver/studio/reviews/r<n>-<discipline>.md` + crops | scores and issues; never edit art |

- A change an artist needs in `look.mts` goes to the lead as a request at the TOP of the artist's `NOTES.md`; the lead
  applies it append-only (palette indices never move).
- **Measurement scripts live in their author's folder** (`tools/art/bg/tools/`, `terrain/tools/`, `vfx/tools/`, the
  lead's `tools/art/lead/`). Read another author's script, never edit it; copy it into your own folder to change it.
  Every number in a NOTES file names the script (or the `pixelriver pixel stats` command) and the render it came from.
- **Props:** static props go with the terrain; a prop that animates (a flickering lantern, a bobbing pumpkin) is the
  sprite artist's, its light the light artist's.
- **Edge ownership:** each corner and edge strip of the frame has a named owner in the direction (the layer whose
  content sits there), so two artists never fix the same pixels in parallel.

## 3. Phase 0: the lead sets the look (before any art)

1. Study the target frame up close: zoom crops of every region into `tools/art/samples/target/`; sample colours by
   region; make its **dither map** and per-item numbers (frame, items, rim zone, edges) with the same tools the review
   pack will use: `pixelriver pixel stats <target.png> --height auto --map <map.png> --json`, with
   `--item <name>=<x,y,w,h>[:<lo>-<hi>]` per item (its band in percent, a line each). A generated target with no steady grid (its colours on no palette, a red map) is measured as the frame would draw it:
   `--height <the game's rows> --palette art/direction.md`, and `pixelriver compare ... --palette art/direction.md`;
   those are the target's numbers, and its 4x map sits beside the frame's at the same scale. A target drawn on a finer
   grid than the game's reads as density in the pairs, not dot size.
   Where the target's own numbers fall is where the targets come from; where they fall outside the recipe's band, the
   user's choice decides (the recipe's section 8) and the decisions log records it. An answer the user already gave
   is cited, never recorded again: `pixelriver wiki decision ... --at "<its brief.md time>"` (an agent never files
   owner words of its own as a new answer).
2. Write `art/direction.md` as hard rules plus a director's brief (start from the recipe's section list when there is
   one):
   - **Hard rules** (pass/fail): resolution, whole pixels, no AA or blur, 1-bit alpha, palette only, the dither style
     and where it goes, the outline rule, light direction, readability hierarchy (background low contrast, terrain
     mid, characters and pickups highest with a dark outline), animation cadence (6-12 fps). **The creator's written
     readability rule outranks the target's sampled values:** a target whose hero is dark never makes the hero dark
     when the spec says the player is the highest-contrast element; log it as a departure from the target.
   - **Palette**: named, hue-shifted ramps with roles; shadows toward the ambient hue, lights toward the light's hue;
     additive light colours per light family. Grow the direction's anchors into full ramps (`K.suggestRamps` on the
     target, kept on the anchors) up to the style's colour band. The lead writes every step under the Palette's Ramp
     steps (`pixelriver wiki append art/direction.md --section "Ramp steps" --replace --stdin`) before any artist starts and
     before any `--palette` check or clean: until then `--palette` reads only the anchors. **The hero's ramps come from
     the creator's readability hierarchy, not the target's pixels:** the hero's accents at least as saturated as
     anything else on screen, a step above the target's sample where its pixels are softer (the style's count, when
     its recipe names one: `pixel stats --item hero=<x,y,w,h>` reads `saturated` on the body without a carried light).
   - **Light model**: key light and each point light (type, position, colours, flicker), drawn with the kit, inside
     the light budget (`- Light budget: …` on the direction, else the recipe's default; `K.lightBudget`): the
     picture's lights are merged or dropped to fit it, never copied one-for-one.
   - **Composition**: a vista target sets the look, not the gameplay layout: the frame's composition comes from the
     game's camera, level and play space, at the style's value structure, logged as a departure.
   - **Depth**: the palette and contrast per layer (far = lighter, lower contrast, toward the haze colour).
   - **Targets**: the measured numbers each discipline must hit, each with its rect and the tool that measures it.
     **No speckle gates**: speckle is reported, never a pass/fail number (heavy dither shows about 2-4% per frame and
     8-10% in a light box by nature). A reviewer may flag only dots that are visibly random in a crop.
   - **One brief per discipline**, written like a director's notes with real numbers and specific, lived-in details
     taken from the target: what is in each layer and where; each tile type and decoration; each animation pose by
     pose; every light and particle with radius, colour and timing; which corners and edges each artist owns.
3. Run `pixelriver pixel add` (the style is recorded by now, so the kit starts in its dither style; a departure the
   direction logs is one `K.setDitherStyle` call in `look.mts`), then write `look.mts` (palette, light maps, depth maps, finish presets, light presets,
   constants and positions) and `frame.mts` (composes the frame in game draw order from every discipline's output,
   renders the animated clip, the strip and the 4x copies; tolerant of missing parts; exports the light layer for
   measurement). Write `frame.mts`'s contract into the direction before any artist starts: each discipline's output
   (the layers as PNGs with a JSON of positions and parallax, the terrain grid's JSON, each sheet with `packSheet`'s
   JSON and its attach points as `points[<frame>].<name> = [dx, dy]`, the vfx module's exported functions and their
   arguments) and the order `frame.mts` calls them.
4. Write `tools/art/lead/review-pack.mts`: per discipline at 4-8x, target-vs-ours region pairs at the same scale, the
   frame at 1x and 4x, **our dither map beside the target's** at the same scale, per-item kit / rel / cov / speckle
   (`ditherStats` + `ditherIn`, or `pixel stats --item` with each item's band from the direction), the rim zone and every edge (`rimStats`), each light on its own layer (`lightStats`),
   each fog layer in layer mode, the loop (`loopHitch`), `pixelriver sprite check`, and `pixelriver compare`. Draw
   `tools/art/samples/style-sample.png` with `look.mts`: one frame at the game's size holding every material, layer
   and light the direction names (the level's terrain, sky, far layers, the fog stack, each light); fix the palette
   until `pixelriver pixel stats` puts it in the value key, and in the frame band where the style has one
   (moody-pixel; at most 2% for a no-dither style), and stone, light and dither work together.
5. **The sprite artist starts with a pose sheet** (the hero's key poses and expressions, one frame each, at 8x). The
   lead reviews and **locks it in writing** before any animation is drawn; later rounds animate between locked poses.

## 4. Phase 1: artists build in parallel

Each artist reads the brief, the direction, `look.mts`, the recipe and the kit method, builds to the brief, and keeps a
`preview/` gallery at 4-8x in its folder. Before reporting: two self-check rounds (name the three weakest areas, fix
them), and **every claim in NOTES.md is measured** (`dumpRegion`, `frameDiff`, `colourCounts`, `ditherStats`,
`pixelriver pixel stats`), never assumed: the finish pass and the other disciplines change pixels after you draw them.
Claims about the composed frame are measured on a fresh `frame.mts` render made after your last change, with the date
and time of the render: while others work in parallel, an earlier render is a stale log.

## 5. Phase 2: the lead composes

Run `frame.mts` and `review-pack.mts` into `.pixelriver/studio/pack-<n>/`. Fix any composition bug (positions, draw
order, a glow over a face) before the reviewers see it.

**Rule changes are recorded, with a reason, and judged.** Every change the lead makes to a rule or target after Phase
0 goes into the decisions log on `art/direction.md`: the rule before, the rule after, the measured reason, and what it
overrides. The next round's reviewers read the log first and judge each change: a justified correction, or a moved
goalpost (a target relaxed to fit the work, a gate retired because it failed, a number swapped for an easier one). A
goalpost move is an issue in the review like any other. Accepting an artist's departure from a spec number (a larger
radius because a cut removed the centre) is logged the same way.

## 6. Phase 3: fresh reviewers, one per area, in parallel

- **Environment** (background + terrain), **Characters** (sprites; from round 2 an animation reviewer as well),
  **Light and frame** (effects + the whole frame's read, hierarchy, edges and loop). Each is a new subagent that never
  built art for this frame.
- Each scores 1-10 per axis against the target's finish (= 10) and the direction's hard rules. Ordered dither at the
  direction's style is the look, not noise. Compare our dither map with the target's: WHERE the dither sits matters as
  much as how much. **Never ask to remove, flatten or despeckle dither on a speckle number alone.**
- **Measure placement, not only totals:** the interior and rim : interior lines and the strips of `pixelriver pixel
  stats`, the value by thirds (the dark low in the frame, the play band lit only on caps, lights and the hero), and the
  hero rule (the hero the highest-contrast element when the spec says so), the hero's saturated pixels (`--item`),
  the light budget (`K.lightBudget`) and how much masonry survives into the dark core (`K.masonryBands`). A frame in its total band with its dither
  or its light in the wrong place scores as off target.
- Each first reads the decisions log and judges every rule change since the last round (Phase 2).
- From round 2 on, each verifies every previous issue as fixed / partly / not fixed **by measurement on the current
  pack**, not by the artist's notes; an issue logged "fixed" that measures otherwise is reported as an overclaim.
- Issues ranked high / medium / low (at most 12), each with the exact place, a crop, the target's counterpart and a
  concrete fix with numbers; then the three changes that would raise the score most.

## 7. Phase 4: polish rounds and the edge pass

Each artist fixes its reviews in order (high first), re-measures on a fresh render, rebuilds, and logs each issue as
fixed, partly fixed (why) or declined (why). The lead re-composes and re-packs; fresh reviewers again.

- **Stop rule:** every area scores 8 or more overall, or three polish rounds are done. Run the loop to it: a studio
  that stops before (time, budget, one round only) records the frame as **not done** in `tools/art/NOTES.md` and the
  art trial as pending, with each area's last score and the rounds run; it never closes as accepted.
- **Sprites get one more polish round than the other disciplines** (four in all): character art is the least
  repeatable part of the frame, and the hero is the frame's focal point. Apply the lead's decisions in the round they
  are made, not a round late.
- **Whole-frame targets are traded, not added:** when one discipline adds dither (an edge, a fog band), the frame's
  total moves toward its ceiling; the lead names which interior items give it back.

**The edge pass (a standard step before close).** The frame's edges are where the target's dither concentrates and
where teams fall short. After the last polish round, the lead measures the composed frame (`pixelriver pixel stats
<frame.png> --json`, or `rimStats` in the pack) and writes the edge table on `art/direction.md`: the rim zone, the
interior and the ratio, the four corners and the four strips, ours against the target's, each with its owner. The owners fix their edges in parallel
(content at ramp step 2 or higher, patterned edge content, no flat ink except real silhouettes), each measuring its
own strip; the lead re-composes and checks the whole frame stayed in its band, where it has one, framing silhouettes keep their
contrast, the hero still reads first, and the loop has no hitch.

## 8. Phase 5: close

The lead renders the final frame, the clip, the strip and the 4x copies, the final pack (with the dither maps side by
side), and writes `tools/art/NOTES.md`: the process as it ran, the scores per round, time per phase, every rule change
and how the reviewers judged it, and the weakest areas left, each with its number. Then the art trial's entry on
`art/direction.md` (accepted with that evidence, or pending with what is left), the frame in the running game
(`pixelriver playtest`, `pixelriver compare` against the target), and a learning for each lesson that cost a
round (`pixelriver wiki learn "art: <title>" --symptom … --cause … --fix …`).
