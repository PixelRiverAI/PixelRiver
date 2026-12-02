---
type: Mechanic
title: "{{title}}"
description: "TODO(pixelriver): one sentence: what this mechanic lets the player do or what rule it enforces."
tags: [design, mechanic]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# {{title}}

Part of the [game wiki](/game.md). TODO(pixelriver): link this page from /design/core-loop.md or the page that uses it; an unlinked page is an orphan.

## Rules

TODO(pixelriver): the exact rules as a player would discover them, including edge cases (what happens at 0, at max, when interrupted).

## Tuning values

| Knob | Value | Unit | Notes |
|---|---|---|---|
| TODO(pixelriver): every number that shapes the feel (durations, speeds, costs, multipliers), one row each naming its knob: the constant name or key path the code uses (THROW_COOLDOWN, throw.cooldown), whose value lives in `defineKnobs` so the owner tunes it live in the play window's Tune (pixelriver-build references/pixelriver-editor.md §1); a value that must stay a constant says "not a knob: <why>" in its Notes; a value design/controls.md already gives is linked, not repeated | | | |

## Interactions

TODO(pixelriver): how it combines with other mechanics, enemies and items, and any combinations that must be prevented.

## Feedback

TODO(pixelriver): what the player sees and hears when it triggers, succeeds and fails.

## Implementation

TODO(pixelriver): code paths and how to exercise it in a playtest (keys, dev URL params). Until the code exists, write "Not built yet (planned: M<n>)" and name no files.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
