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

TODO(pixelriver): for every section below, list this game's items as checkboxes "- [ ] <checkable claim>" and tick them as "- [x] <claim> — evidence: <scenario:<name>, capture:<name>, a path, a state value or measured number, and what you saw>" (pixelriver wiki tick polish/juice.md "<claim>" --evidence <ref…> writes it; an observation alone is no evidence: pixelriver wiki lint tick-uncited); write "n/a: <reason>" for a section that truly does not apply. Under a time budget, one line "left open: past the time budget, see the final note" covers the items of its section you did not reach (under the title: the whole page).

## Game feel

TODO(pixelriver): input response, hit-stop, screenshake, movement easing, attack/fire punch, damage and death reactions, facing and animation states.

## Visual effects

TODO(pixelriver): particles per impactful event, screen effects (flash, vignette, chromatic pulse), enemy telegraphs, asset integration (scale, pivot, transparency, no placeholder shapes).

## Audio

TODO(pixelriver): a sound per player action and game event, music per scene, mix, volume and mute settings.

## Menus, screens and transitions

TODO(pixelriver): title screen, main menu, pause, settings, game over and victory with stats, hover/press states, transitions between every state; one type scale, button, panel and rhythm of motion on all of them (the counts).

## HUD and onboarding

TODO(pixelriver): readable HUD that reacts to changes, first-30-seconds teaching prompts, control hints; the words: one name per thing, prompts as the key and the verb, end lines that state a fact of the run.

## Accessibility and performance

TODO(pixelriver): remappable or documented controls, readable text sizes and contrast, reduced-shake option, steady 60 fps under peak load, no console errors.

## Critic pass

Not run yet (keep this line until then): after the checklist is done (pixelriver-build Finishing step 4) with the recipe in pixelriver-build references/critic-round.md, one "### Round <n>" per round with a "Mandatory first: <dimension> — <change> — evidence: <before and after>" line (or "none") and a table: | Dimension | Score | Biggest flaw | Evidence | Last round's flaw | (the 13 dimensions; the last column "addressed: …", "partly addressed: …" or "not addressed: …" from round 2 on); then the changes built. A dimension still below the bar (8) in the last round needs another round (up to 4; under a time budget, while `pixelriver status` says one fits) or a row under "### Could not raise" (Dimension | Tried | Measured result | Why it could not be raised; under a budget, once no round fits, the why cites the budget); below 7 in its last two rounds always needs that row. `pixelriver wiki lint` checks these rules. If the pass is not needed (design/scope.md Shape of work is not a one-shot, vertical slice, polished or full game, and the build is not Tiny, budget.hours=1 with budget.playtimeMinutes=2 in pixelriver/project.json, whose offer named one critic round), replace this line with "n/a: <reason in words>"; pixelriver wiki lint at Finishing wants rounds of all 13 dimensions or that line.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
