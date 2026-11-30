---
type: Scope
title: Scope
description: "How much of {{title}} gets built now: the shape of the work, target playtime, what is in and out, review points and the Definition of Done."
tags: [design, scope, planning]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Scope

Part of [{{title}}](/game.md). The work itself is broken down in [the plan](/plan.md).

## Shape of work

TODO(pixelriver): one of demo / vertical slice / full game / staged collaboration / exploration, with one sentence on what that means here (a vertical slice = one representative piece at final gameplay AND presentation quality).

## Target playtime

TODO(pixelriver): minutes of gameplay for a first full playthrough (e.g. "about 5 minutes to beat; runs of 1-2 minutes") and the replay expectation; then the time budget as in pixelriver/project.json `budget` (e.g. "Budget: 4 h of building for a 5-minute first playthrough, small complete tier; set by the user"), or "No time budget". An agent choice is also listed under Assumptions.

## Asked for

TODO(pixelriver): every concrete thing the user said they want, close to their wording with exact counts, colors and numbers (6 gem colors, not 5), each with a [^interview] footnote; each becomes an acceptance criterion in plan.md. Write "None stated." if they named nothing concrete.

## Capped by the brief

TODO(pixelriver): when the user's own words narrow how much content there is ("one full battle you can win or lose", "just three levels"), list each critic dimension they cap, one per line, with those words quoted as they wrote them in pixelriver/sources/brief.md (a whole sentence, clause or list item with a count or a limit), such as `- completeness: "One full battle you can win or lose"`. Only contentVariety, progressionGoals and completeness can be capped; PixelRiver then counts them as met and the critics judge them against the brief. Write "None." when their words cap nothing.

## Signature hook

TODO(pixelriver): the one thing that makes this more than the reference game it resembles (e.g. "Suika, but every merge chain melts a blocker"), and the main mode it lives in: the one behind the big Play button, never only a side mode. The critic checks it there.

## In

TODO(pixelriver): bullet list of what this round includes, with counts (levels, enemy types, screens, mechanics, music tracks).

## Out

TODO(pixelriver): bullet list of what is explicitly NOT in this round (e.g. "online multiplayer", "save slots"), so nobody builds it by accident. Input devices (keyboard and mouse, gamepad, touch) and phone support are the web platform baseline, never listed here for time or budget; only the user drops one (their words, with a [^interview] footnote).

## Involvement and review points

TODO(pixelriver): how hands-on the user wants to be (e.g. "hands-off: build everything, polished") and the moments they asked to review; write "None requested." if none. Never invent approval gates.

## Assumptions

TODO(pixelriver): choices made by the agent rather than the user, each marked as an assumption with its reason; write "None." if every choice came from the user.

## Definition of Done

TODO(pixelriver): checkable statements that must all hold before this round is done: every task in /plan.md checked with evidence at its rung (rung 5, seen in the running game, for anything visible or interactive; rung 4 for wiring and sound, with sound quality noted as unverified by ear; "(user judgment)" tasks checked against the written spec and listed as awaiting the user's judgment, never blocking); polish milestone complete when applicable (one-shot, vertical slice, or "polished" request); no placeholder art; `pixelriver wiki lint` reports 0 errors and no draft or unfilled pages the plan relies on; every `## Asked for` item seen in the running game (or moved to Out with a reason); the clumsy-bot difficulty check passed (or n/a with a reason).

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
