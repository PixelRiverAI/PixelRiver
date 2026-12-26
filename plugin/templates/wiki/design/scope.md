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

TODO(pixelriver): demo, vertical slice, full game, staged or exploration, with one sentence on what that means here.

## Target playtime

TODO(pixelriver): minutes for a first full playthrough and why someone plays again; then the time budget as in pixelriver/project.json `budget` ("Budget: 4 h of building, set by the user"), or "No time budget" when they named no time.

## Asked for

TODO(pixelriver): every concrete thing the user said they want, close to their wording with exact counts, colors and numbers (6 gem colors, not 5), each with a [^interview] footnote; each becomes an acceptance criterion in plan.md. Write "None stated." if they named nothing concrete.

## Capped by the brief

TODO(pixelriver): when the user's own words narrow how much content there is ("one full battle you can win or lose"), one line per critic dimension they cap (contentVariety, progressionGoals and completeness only), with a whole sentence, clause or list item of theirs that holds a count or a limit, word for word from pixelriver/sources/brief.md: `- completeness: "One full battle you can win or lose"`. PixelRiver counts those as met. "None." when their words cap nothing.

## Signature hook

TODO(pixelriver): the one thing that makes this more than the game it resembles (e.g. "Suika, but every merge chain melts a blocker"), and the main mode it lives in: the one behind the big Play button, never only a side mode. The critic checks it there.

## In

TODO(pixelriver): what this round includes, with counts (levels, kinds, screens, mechanics, music tracks), at the size they asked for.

## Out

TODO(pixelriver): what is NOT in this round, so nobody builds it by accident; a kind the genre's players would miss as `- <kind> — design reason: <reason>`. Input devices (keyboard and mouse, gamepad, touch) and phone support are the web platform baseline, never listed here for time or budget; only the user drops one (their words, with a [^interview] footnote).

## Involvement and review points

TODO(pixelriver): how hands-on the user wants to be and the moments they asked to review; "None requested." if none. Never invent approval gates.

## Assumptions

TODO(pixelriver): choices made by the agent rather than the user, each with its reason; "None." if every choice came from the user.

## Definition of Done

TODO(pixelriver): what must hold for this game before the round is done, beyond these, which always hold (keep them):

- every task in /plan.md ticked with evidence at its rung; "(user judgment)" tasks checked against the written spec and listed as awaiting the user's judgment
- every `## Asked for` item seen in the running game, or moved to Out with a reason
- no placeholder art, a planned polish milestone finished, difficulty measured with the clumsy bot (or n/a with a reason)
- `pixelriver wiki lint` reports 0 errors and no unfilled page the plan relies on

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
