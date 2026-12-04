---
type: Plan
title: Plan
description: "The milestones and tasks that take {{title}} to its Definition of Done, each with in-game acceptance criteria and evidence."
tags: [plan, milestones, tasks]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Plan

Part of [{{title}}](/game.md). What "done" means is the Definition of Done on [Scope](/design/scope.md).

## Goal

TODO(pixelriver): one paragraph: what the player can do when this plan is finished (shape of work, playtime, content counts from /design/scope.md).

## Current milestone

TODO(pixelriver): the milestone being worked on now and what is left in it; update whenever it changes (`pixelriver milestone close M<n>` rewrites it at each close, and `pixelriver status` names the first milestone with open tasks).

## Milestones

TODO(pixelriver): ordered milestones, each a "### M<n>: <player-facing outcome>" heading (under a time budget, with its target time from `pixelriver budget`: "### M1: <outcome> (by 1:00)"; M1 by 25% of the budget, content by 62.5%, the critic pass by Finishing time (87.5%; under 2 h 15 min before the end, not before 70%)) followed by one checkbox line per task in the form "- [ ] <task> — accept: <in-game observable>". Tick a task only with evidence at its rung: "- [x] <task> — evidence: <scenario:<name>, capture:<name>, a path, a state value or measured number, and what you saw>" (pixelriver wiki tick plan.md "<task>" --evidence <ref…> writes it) (rung 5 for anything visible or interactive; rung 4 for wiring and sound). M1 is the playable core loop, and its last task is the owner checkpoint: "- [ ] Owner checkpoint: the owner plays the core loop (pixelriver play --checkpoint core-loop --setup <a 30-90 s representative scenario>) — accept: a core-loop verdict in verdicts.md (pixelriver play wait or pixelriver wiki verdict records it; evidence: owner:core-loop)"; it asks and never blocks code work, only bulk art and paid generation wait for the answer, "skipped" records that the owner declined, and a hands-off build plans no checkpoint task (no owner judges it: the feel contract and the bot runs stand in; one already planned is recorded with pixelriver wiki tick plan.md "<task>" --gap "hands-off build: not judged by the owner"). With the playtest kit (not on a "playtest kit: n/a" game), the editor is part of the plan from its first playable commit: M1's acceptance includes "the core feel values are knobs in Tune, the first placed kind is editable in Edit mode with its items, the test actions are Live buttons and the key numbers are readouts" (a game with nothing placed answers the second with "entity types: n/a: <why>" on tech/verification.md), each milestone that adds a placed kind (an enemy, a crate, a platform) accepts it as "editable in Edit mode with its items", and the polish milestone may add more readouts and panels (pixelriver-build references/pixelriver-editor.md §1; pixelriver milestone close refuses an M1 that declares nothing). Plan an early art-trial milestone where pixelriver-target-art references/art-trial.md says one is needed (a family made in bulk by a paid or generated method, or a bake-off; art drawn in code needs none; its first task: the bake-offs that /art/direction.md Look breakdown calls for, run in the game before bulk art), and a polish milestone ("turn it to 11", see /polish/juice.md) for one-shots, vertical slices and "polished" requests. With Game Targets (pixelriver/targets/game-targets.json, after the look is locked), tasks cite the target ids they build ("- [ ] Frog sprite: idle, hop, splash (GT-chars-01, GT-anim-02) — accept: …"), every accepted target links to a task (cite its ids in the task lines, then pixelriver targets link links every cited id at once; one at a time: pixelriver targets set <id> --task "<task>") or is deferred with a reason, art and content milestones come after the lock, and a milestone ends with a target check of its targets (pixelriver-target-art references/game-targets.md). Acceptance criteria are things a player can see or do in the running game, or taste calls only the user can make (mark those "(user judgment)": check them against the written spec and list them as awaiting the user's judgment; they never block done). The critic rounds, fun pass, correctness review, asset pass with the target match or target checks, ship checks, done audit and final note are the fixed `## Finishing` tasks below: do not repeat them in a milestone.

## Finishing

The fixed last milestone of every plan, after the last M<n>: tick each task with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>), or mark one that does not apply to this game n/a (pixelriver wiki tick plan.md "<task>" --na "<why>").

- [ ] Critic rounds, as many as pixelriver budget allows — accept: polish/juice.md ## Critic pass has every dimension at the bar, or a "Could not raise" row
- [ ] Fun pass: its top change built — accept: the change is in the game and the next critic round rates it (n/a when pixelriver budget says the fun pass is off)
- [ ] Correctness review — accept: pixelriver review status shows 0 open findings
- [ ] Asset pass, target match and pixelriver playtest --sizes auto — accept: no placeholder art, every size readable in the captures, and pixelriver targets check complete (a game without Game Targets: art/direction.md ## Target match filled)
- [ ] Ship checks — accept: pixelriver ship-check passes
- [ ] Done audit — accept: tech/verification.md ## Done audit ends "Result: pass"
- [ ] Final note written and the game started for the owner — accept: game.md ## Final note (pixelriver wiki note final) and the URL given

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
