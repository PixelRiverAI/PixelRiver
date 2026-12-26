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
| Second action | Shift / K / X | — | X / RB | Second action button |
| Pause | Esc / P | Pause control on screen | Start | Pause control on screen |
| Confirm | Enter / Space | Click | A | Tap |
| Back | Esc / Backspace | The way back on screen | B | The way back on screen |
| Restart | R | In the pause and at the end | Y | In the pause and at the end |
| Mute | M | In the settings | Back / Select | In the settings |

TODO(pixelriver): these rows are the starters' bindings (src/core/controls.ts): rename the actions to the game's verbs, add one row per new action (a key, a pad button other than B, a touch control) and drop rows the game does not use. A device cell says n/a only when the user asked to drop it, quoted with a [^interview] footnote (e.g. `n/a: "no gamepad needed"[^interview]`), never for time or budget.

## Orientation

TODO(pixelriver): one line, `Orientation: landscape`, `portrait` or `any`, chosen from the camera (landscape, with a rotate card, for wide or diagonal scrolling; portrait for a tall view), recorded with `pixelriver scaffold --orientation <o>` before or after the scaffold (it sets VIEW.orientation in src/core/constants.ts and the phone sizes of the tests).

## Feel parameters

| Knob | Value | Unit | Notes |
|---|---|---|---|
| TODO(pixelriver): one row per tunable (max speed, acceleration, jump height, gravity, coyote time, jump buffer, dash cooldown…) | | | |

TODO(pixelriver): numbers, not adjectives (e.g. "coyote time 100 ms"); each row names its knob, the constant name or key path the code uses (COYOTE_TIME_MS, player.maxSpeed), whose value lives in `defineKnobs` so the owner tunes it live in the play window (pixelriver guide pixelriver-editor). Lint compares the row with the value the game runs (tuning-drift, tuning-unnamed) and warns on a plain constant (feel-not-knob). A value that must stay a constant says "not a knob: <why>" in its Notes; a row the code holds no value for says "not in code: <why>".

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
