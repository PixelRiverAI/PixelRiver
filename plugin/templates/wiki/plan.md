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

TODO(pixelriver): one paragraph: what the player can do when this plan is finished, at the size the user asked for (/design/scope.md).

## Current milestone

TODO(pixelriver): the milestone being worked on now and what is left in it (`pixelriver milestone close M<n>` rewrites it at each close).

## Milestones

TODO(pixelriver): ordered milestones, each a complete game better than the one before, as "### M<n>: <player-facing outcome>" (with a time budget its target time too: "### M1: <outcome> (by 1:00)", from `pixelriver budget`), followed by one line per task. How to order them: pixelriver guide design-round, §3. The lines:

- A task: "- [ ] <task> — accept: <what a player sees or does in the running game>". A matter of taste only the user can judge is marked "(user judgment)" and never blocks. Tick with `pixelriver wiki tick plan.md "<task>" --evidence <ref…>`, which writes "- [x] <task> — evidence: …".
- M1's last task, except in a hands-off build: "- [ ] Owner checkpoint: the owner plays the core loop (pixelriver play --checkpoint core-loop --setup <a 30-90 s representative scenario>) — accept: a core-loop verdict in verdicts.md". It asks and never blocks code; bulk art and paid generation wait for the answer; "skipped" records that they declined.
- With the playtest kit, M1 also accepts "the core feel values are knobs in Tune" (`pixelriver milestone close` refuses an M1 that declares none). Placing things in Edit mode, item menus and readouts only for a user who will use them.
- With Game Targets each task cites the ids it builds ("- [ ] Frog sprite: idle, hop, splash (GT-chars-01, GT-anim-02) — accept: …"); then `pixelriver targets link` links them all. A target no task builds is deferred with a reason.

## Finishing

The fixed last milestone of every plan, after the last M<n>: tick each task with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>), or mark one that does not apply to this game n/a (pixelriver wiki tick plan.md "<task>" --na "<why>").

- [ ] Asset pass and target match at every screen size (pixelriver playtest --sizes auto) — accept: no placeholder art, every size readable in the captures, and pixelriver targets check complete (a game without Game Targets: art/direction.md ## Target match filled)
- [ ] Critic rounds, as many as the time allows (pixelriver budget) — accept: polish/juice.md ## Critic pass has every dimension at the bar, or fresh critics judged the fixes and the rest are known gaps
- [ ] Fun pass: its top change built — accept: the change is in the game and the next critic round rates it (n/a when pixelriver budget says the fun pass is off)
- [ ] Correctness review — accept: pixelriver review status shows 0 open findings
- [ ] Ship checks — accept: pixelriver ship-check passes
- [ ] Done audit — accept: tech/verification.md ## Done audit ends "Result: pass"
- [ ] Final note written and the game started for the owner — accept: game.md ## Final note (pixelriver wiki note final) and the URL given

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
