---
type: Polish Plan
title: Polish plan
description: "The turn-it-to-11 checklist instantiated for {{title}}: checkable polish items per system with status and evidence."
tags: [polish, juice, game-feel, quality]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Polish plan

Part of [{{title}}](/game.md). Items come from the `pixelriver-polish` catalog; the consolidated polish
tasks live in [the plan](/plan.md). Each item is a checkable claim about the running game (write
"score pops and flashes when it changes", not "has a HUD"). Mark an item done only with evidence
seen in the running game.

TODO(pixelriver): in a new game fill this page when milestone 1 closes, from the running game. For every section below, list this game's items as checkboxes "- [ ] <checkable claim>" and tick them with `pixelriver wiki tick polish/juice.md "<claim>" --evidence <ref…>` ("- [x] <claim> — evidence: …"; an observation alone is no evidence: lint tick-uncited); write "n/a: <reason>" for a section that truly does not apply. Under a time budget, one line "left open: past the time budget, see the final note" covers the items of its section you did not reach (under the title: the whole page).

## Game feel

TODO(pixelriver): input response, hit-stop, screenshake, movement easing, attack/fire punch, damage and death reactions, facing and animation states.

## Visual effects

TODO(pixelriver): particles per impactful event, screen effects (flash, vignette, chromatic pulse), enemy telegraphs, asset integration (scale, pivot, transparency, no placeholder shapes).

## Audio

TODO(pixelriver): a sound per player action and game event, music per scene, mix, volume and mute settings.

## Menus, screens and transitions

TODO(pixelriver): the swap test of the title, the pause and the settings and what its reader said (pixelriver guide ui-review); what each screen does that no other game's does; endings with the run's stats; transitions between every state.

## HUD and onboarding

TODO(pixelriver): HUD and menu scores with the first read, before/after captures and remaining gaps (pixelriver guide ui-review), readable HUD that reacts to changes, first-30-seconds teaching prompts, control hints; the words: one name per thing, prompts as the key and the verb, end lines that state a fact of the run.

## Accessibility and performance

TODO(pixelriver): remappable or documented controls, readable text sizes and contrast, reduced-shake option, steady 60 fps under peak load, no console errors.

## Critic pass

Not run yet (keep this line until then): after the checklist is done (pixelriver-build Finishing step 4) with the recipe in pixelriver-build references/critic-round.md, one "### Round <n>" per round, oldest first: a "Rated commit:" line, a | Dimension | Score | Biggest flaw | Evidence | table (the 13 dimensions, 0-10 in halves), the | Critic | Furthest point | Ending | Top fun issue | Top bug | table and a "Next round: <the changes>" line; then the changes built. While a dimension is below the bar (8) after one round, a second round by fresh critics judges the fixes (under a time budget, while `pixelriver budget` says one fits); what is still below it then ships as a known gap, which `pixelriver wiki note final` lists. If the pass is not needed (design/scope.md Shape of work is not a one-shot, vertical slice, polished or full game, and the build is not Tiny, budget.hours=1 with budget.playtimeMinutes=2 in pixelriver/project.json, whose offer named one critic round), replace this line with "n/a: <reason in words>"; pixelriver wiki lint at Finishing wants rounds of all 13 dimensions or that line.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
