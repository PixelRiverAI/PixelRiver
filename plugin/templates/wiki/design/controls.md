---
type: Controls
title: Controls
description: "The input map of {{title}} for every supported device, and the numeric feel parameters that make movement and actions feel right."
tags: [design, controls, input, game-feel]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Controls

Part of [{{title}}](/game.md). What each verb does is on [Core loop](/design/core-loop.md).

## Input map

| Action | Keyboard | Mouse | Gamepad | Touch |
|---|---|---|---|---|
| Move | WASD / Arrows | Hold to steer | Left stick / D-pad | Floating stick (left side) |
| Main action | Space / J / Z | — | A | Action button |
| Second action | K / X | — | X / RB | Second action button |
| Pause | Esc / P | HUD pause button | Start | HUD pause button |
| Confirm | Enter / Space | Click | A | Tap |
| Back | Esc / Backspace | Back button | B | Back button |
| Restart | R | Restart button | Y | Restart button |
| Mute | M | Settings switch | Back / Select | Settings switch |

TODO(pixelriver): these rows are the starters' bindings (core/input.ts BINDINGS and PAD_BUTTONS, ui/touch.ts): rename the actions to the game's verbs, add one row per new action (a key, a pad button other than B, a touch button) and drop rows the game does not use. On the web, keyboard and mouse, gamepad and touch are the baseline: a device cell says n/a only when the user asked to drop it, quoted with a [^interview] footnote (e.g. `n/a: "no gamepad needed"[^interview]`), never for time or budget. Note any remapping support.

## Orientation

TODO(pixelriver): one line, `Orientation: landscape`, `portrait` or `any`, chosen from the camera (landscape, with a rotate card, for wide or diagonal scrolling; portrait for a tall view; any otherwise), recorded with `pixelriver scaffold --orientation <o>` (before or after the scaffold: it sets VIEW.orientation in src/core/constants.ts, pixelriver/project.json and the phone sizes of pixelriver/scenarios and pixelriver/audit).

## Feel parameters

| Knob | Value | Unit | Notes |
|---|---|---|---|
| TODO(pixelriver): one row per tunable (max speed, acceleration, deceleration, jump height, gravity, coyote time, jump buffer, dash cooldown, fire rate, aim assist…) | | | |

TODO(pixelriver): give numbers, not adjectives (e.g. "coyote time 100 ms", "max speed 320 px/s"); each row names its knob, the constant name or key path the code uses (COYOTE_TIME_MS, player.maxSpeed), whose value lives in `defineKnobs` so the owner tunes it live in the play window's Tune (pixelriver-build references/pixelriver-editor.md §1). Lint compares the row with the value the game runs (the one Keep changes kept in the knob set's file, else the default in code: tuning-drift, tuning-unnamed) and warns on a plain constant (feel-not-knob); a value that must stay a constant says "not a knob: <why>" in its Notes, and a row the code holds no value for says "not in code: <why>" (else tuning-unnamed is an error at Finishing).

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
