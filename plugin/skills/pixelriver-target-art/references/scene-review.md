# Scene review: every AAA discipline's eye

A scene reaches its target when every discipline that shipped the target would sign it off. Review one scene (one
locked target image and the game's capture of the same framing) through each discipline's lens, score each lens, and
turn each gap into a concrete change. Run it when a scene is worth more than a quick look: after a pass on a main scene,
and before Finishing 3.

**Your eye comes first:** open the target and the capture, each full size, write the five most visible things the target
has and the game lacks, and fix those before you walk any lens.

Each lens is its own page: what the discipline owns, its critical areas of focus, the techniques unique to it, how
its lead works, the failure tells, how to judge it against the target, and how to make it in a PixelRiver game.

## Contents

1. How to run a review
2. The lenses
3. The improvement list
4. Variants and short waves

## 1. How to run a review

- **Same framing.** Capture the game at the target's framing and aspect (a setup scenario that places the camera, the
  player and the actors where the target shows them). Put them side by side (`pixelriver compare`, `pixelriver sheet`), then crop
  the same region from both for each part. A target and a capture rarely share a size (a generated target is 1536
  wide; playtest captures are 1280x720, critic and target-check captures 1920x969 and phone sizes), so never reuse
  or scale a rect by hand: crop `pixelriver zoom <capture.png> --rect x,y,w,h` and
  `pixelriver zoom <target.png> --match <capture.png> --rect x,y,w,h` with the same rect in the capture's pixels (short
  sides fitted, the long side centred, both crops one size; a rect reaching past what the target shows is clipped,
  and the note names the rect to crop the capture with; HUD panels anchored to the window's corners need their own
  rects). Or capture at the target's own size (`--sizes 1536x864`, any WxH; not for pixel art) and reuse one rect.
  Judge crops, never thumbnails.
- **One lens at a time.** Walk the lenses in order. For each: list what the target does, what the game does, the gap,
  and a score 0-10 (10: a lead of that discipline would sign it off beside the target; 7: right with visible gaps; 4:
  present but wrong in a deciding way; 0: missing).
- **Fresh eyes judge.** The agent that built the scene does not score it: hand the target, the capture and the lens
  pages to one fresh reviewer per 2-4 lenses (in parallel), and merge their lists. For every pass,
  fill and retest use a new isolated session (Codex `fork_turns="none"`). Keep `previous.md`,
  `since.md` and other reviewers' files with the host for comparison after submission.
- **Name the technique.** Every gap names the technique that closes it ("a rim light from the floodlight on the
  player's shoulders", not "better lighting") and how PixelRiver makes it (a light in code, a shader, a texture, a Meshy
  model, a particle system, an ElevenLabs sound).
- **Measure.** Sample colors (5x5 averages) from both images, measure sizes and positions as fractions of the frame,
  count sources and parts. A gap with numbers is a gap someone can close.
  `pixelriver scene regions <scene> --add <name>=x,y,w,h` names a part once and measures it on both images at matched
  scale (brightness percentiles, colour, detail, a 0-100 closeness), with crop pairs.

## 2. The lenses

| # | Lens | Owns |
|---|---|---|
| 1 | [Art direction and composition](lenses/01-art-direction.md) | value structure, color hierarchy, shape language, focal path, depth layers |
| 2 | [Camera and framing](lenses/02-camera.md) | lens, framing for play, lead room, parallax, camera motion |
| 3 | [Lighting](lenses/03-lighting.md) | motivated sources, key/fill/rim, practicals, volumetrics, light for gameplay |
| 4 | [Post-processing and color grade](lenses/04-post-and-grade.md) | tonemapping, exposure, grade, bloom, fog, lens effects, anti-aliasing |
| 5 | [Environment art and set dressing](lenses/05-environment-art.md) | kits, silhouettes, dressing clusters, scale cues, vistas |
| 6 | [Materials and texturing](lenses/06-materials.md) | PBR values, wear, tiling breakup, decals, wetness, texel density |
| 7 | [Environmental storytelling](lenses/07-environmental-storytelling.md) | implied events, vignettes, signage, wear that matches use |
| 8 | [Level design and readability](lenses/08-level-design.md) | critical path, affordances, landmarks, sightlines, cover, pacing, metrics |
| 9 | [Character art](lenses/09-character-art.md) | silhouette at play size, proportions, costume, role readability |
| 10 | [Animation](lenses/10-animation.md) | locomotion, aim layers, foot IK, action timing, hit reactions |
| 11 | [VFX](lenses/11-vfx.md) | layering, timing, shape language, environment FX, telegraphs |
| 12 | [Technical art and rendering](lenses/12-technical-art.md) | shaders, reflections, shadows, AO, anti-aliasing, budgets |
| 13 | [UI and HUD](lenses/13-ui-hud.md) | hierarchy, typography, safe areas, motion, matching the target's HUD |
| 14 | [Game feel and combat readability](lenses/14-game-feel.md) | input, hit-stop, shake, telegraphs, threat readability |
| 15 | [Audio](lenses/15-audio.md) | ambience, spot sources, foley, weapons, reverb, mix, music |

Group lenses for reviewers by what they share: 1-4 (the frame), 5-8 (the world), 9-12 (what moves and renders),
13-15 (play and sound).

## 3. The improvement list

Merge every lens's gaps into one list, each line: the part, the lens, the technique, the PixelRiver method, the evidence
(crop pair), and priority = impact on the whole scene (0-3) × reach (how many scenes reuse it, 1-3) ÷ effort (1-3).
Work it in waves: first the code changes that move the whole frame (grade, sky and fog, camera, light rig,
readability), while production assets run in the background (models, kits, textures, sounds). After each change,
recapture the same framing, re-crop and re-score that lens; after each wave, fresh reviewers re-score every lens.
Before a wave's commit, `pixelriver scene regions <scene> --since <the previous capture or run folder>` checks the whole
frame (a grid, the named regions, HUD cells named hud-*) for cells that moved away from the target, and exits 1 until
each is fixed or recorded as intended (`--accept <cell>="<why>"`); `--halo <light>` and `--profile rows|cols <region>`
compare a bloom's width and thin features with the target.
To compare with an older build, build that commit in a git worktree under the game's `.pixelriver/` (`git worktree add
.pixelriver/prev-<sha> <sha>`) with no node_modules link: node and npm find the game's own node_modules upward, and a
junction there is followed by `git worktree remove`, which empties the game's (the PreToolUse hook refuses it).
Run each round from its packet: `pixelriver scene packet <scene>` (captures, crop pairs, close-ups, one brief per
reviewer and a workflow), then `pixelriver scene record <scene> <packet folder>`; a hand review is recorded with
`pixelriver scene record <scene> <review.json>` (rounds already in `r<n>/` folders: `--import <folder>`): it keeps the
scores, the renderer and the scene's stop rule, and `pixelriver scene gaps` turns a round into a helper brief. Two packet
rounds of one build (one commit, no code change beyond it) are no step of the stop rule: build a wave between rounds.

A round runs itself: the packet captures the scene's capture set (`pixelriver scene set <scene> --script … --shot …
--captures …`) on a frozen build, and its `workflow.js` has every path inline: run it (Workflow scriptPath; without
workflows, hand each brief to a fresh reviewer), and the record merges the lens files and records a Game Targets
pass. `pixelriver scene page --png` is the owner's progress page.

Hero elements (water, fire, smoke, hair: what a fog card or a brightness match can fake) are named regions with a
technique list and a close-up state: `pixelriver scene regions <scene> --hero <region> --techniques "flow-map foam, normal
waves, …" --closeup <setup scenario>`, and their Game Targets link to them (`pixelriver targets set <id> --region <region>`).
Add `--crop region` when the close-up state shows the whole scene: it keeps only the region's rect (on the lead's
framing, so leave it out for a state that frames the hero up close). Two heroes on one state, or one on a framing
state, crop to their regions by default; the packet warns when two strips match.
Judge each technique present, partial or absent in the close-up strip: a hero scores at most 4 while one is absent and
at most 7 while one is partial. For the rest of the scene, matching an offline render pixel for pixel is not the goal,
but bare surfaces, flat light, missing contact shadows, repeated textures, an empty distance and still scenery are gaps.
The cap needs a judgement (a scene round, or the statuses a target check gives): a score with none is recorded as
given, marked "techniques unjudged", and the target stays open until a check judges them.
A scene opened as a scoped pass ([scene-pass.md](scene-pass.md)) has its own targets per region: `pixelriver scene regions`
names them beside each region's closeness.
Once the user's answer to "move on?" is recorded (scene close, a decision page, a log.md Decision line), the scene
lines say "stopped (decision <where>)": close it with `pixelriver scene close <scene> --why "<the decision>"`. When three
rounds each gain under 0.2 (or the stop rule fires), `pixelriver scene status` adds a plateau section: per region and lens
what stopped, still moves or swings, the recurring gaps, and the likely reading (regression: go back to the best
round first; same build: build a wave before reviewing again; method ceiling: check the hero technique or bake off
another method; review loop: fresh lenses or close-ups; noise: more rounds will not help).
Writing the rule down is not the answer: "stop when …" or "move on once …" sets it; only a decision recorded after
the round that met it stops the scene.
Record each technique that helped in `learnings.md` (`pixelriver wiki learn`) and each that failed with `pixelriver wiki tried`,
so the next scene starts from what worked. A round meets the aim (game-targets.md §1) with its lens mean at it and no
lens below 7.0.

## 4. Variants and short waves

- **Variants.** `pixelriver scene variants <scene> --knob <set.path>=<v1>,<v2> [--knob ...] [--max <n>] [--gpu]` renders
  every combination of the values in one page load of the scene's recipe, at its shot, with the clock paused and the
  seed fixed, and ranks them by closeness to the lead, overall and per named region. The values are the playtest
  editor's knobs (`defineKnobs`, pixelriver-build references/pixelriver-editor.md): declare what you tune toward the lead with
  `whilePaused: true` and an `onChange` that reaches the material, uniform or light. Never hand-roll a probe that
  rewrites served code or runs variants through eval: the knobs survive source edits and hot reloads, a probe does not.
  Like a scene packet, a variants run (`--hide` and `--bisect` too) and a fit wait their turn at the game's browser (up
  to 15 min, then refused: `browser-busy`), and the game's other browser runs wait for them.
- **Fit.** When the values to try are many or interact, `pixelriver scene fit <scene> --config
  pixelriver/targets/fits/<scene>.json` searches up to four knobs (a range with a step, or a few values) toward the lead
  on a frozen build: a change counts only above the measured noise and with no named region dropping past its limit;
  the winner is checked once on validation scenes with captures of their own, and every knob goes back. It edits
  nothing. `--apply <proposal.json>` writes an eligible proposal into the knobs' JSON file sink and refuses when anything
  it was measured on changed (it starts no browser and never waits). A closer number is evidence for a tuning change,
  not an accepted round: open the sheet, then measure and review the scene as usual.
- **Hide and measure** (three.js). `--hide "<name or path>"` hides objects of the scene the game draws (the three
  probe's handle; no rewritten source) and scores the frame like a variant; `--bisect <region|frame>` hides halves of
  the scene graph, following what brings that region closer to the lead, until it names the one object that blanks it
  or does not belong there (a black square, a stray plane); objects that blank it only together (one added twice,
  overlapping blockers) are named as a group with the `--hide` that confirms them, also when the halving split them
  (at any depth and across levels: the objects whose hiding changed nothing are hidden together with those of the
  levels above, then shown back by halves; then those of every level together; quiet groups are opened last, and a
  group in the set is opened to name the copy inside), and an object that brings it only a point closer never hides a
  bigger find (it is named after, as "also"; a child replaces its parent only when it keeps over half of the parent's
  gain; a weak group does not stop the search for split copies). What a camera or a light holds (a fade quad on the
  camera) is bisected; the lights get one check of their own. It says nothing blanks the region only after every check
  ran: a run out of shots (`--shots <n>`, default 48), with or without a find, names what it did not check and the
  `--shots` that goes on. When no hide brings it closer it says so and names what draws it.
- **No-ops.** The base is shot twice before any change; where the two differ is the noise. A variant whose frame
  matches the base within that noise is "no visible change at this framing" (a string replace that missed its marker,
  a value a closure rewrites every frame, a shader that needs a second render, or a knob that does not show in this
  shot); it is never ranked, and the knob is named. A change outside where the base moves on its own, or a small grade
  over the whole frame, counts. Fix the wiring before trusting any ranking. A gain within the noise points is no gain.
- **Short waves.** A look wave holds 2-4 items, so each can be checked and reverted on its own, and a full review
  comes every few kept waves (default 3; `pixelriver wave cadence <n>` sets it). `pixelriver wave start
  "<item>; <item>"` records the wave, its base commit and the scene's newest capture as its base. Capture the scene
  after the last edit, then `pixelriver wave check` runs the regression check (§3) against that base and keeps each region's
  closeness before and after. `pixelriver wave keep` commits through the scenario gate and prints the one-line owner report
  (files a helper still out holds are left out by themselves; keep refuses only while a helper's files cannot be told:
  then name the wave's files, `--files <a,b>`, or stage them and `--staged`; while helpers are out the gate runs on the
  staged tree, unless `--url` or `--cmd` names a server, which serves the working tree with their edits); `pixelriver wave
  revert` puts back only the files the wave changed, leaving the records
  written meanwhile (the wiki, pixelriver/targets/) unless named.
  When keep prints "scene review due", run the full review round (§1) and record it before the next wave
  (`pixelriver wave cadence <n>` sets the scene's cadence).
