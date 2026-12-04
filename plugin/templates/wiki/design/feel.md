---
type: Feel
title: Feel
description: "The feel contract of {{title}}: the core loop's outcomes as numbers agreed before production art, the knobs that set them, and the bots that measure them."
tags: [design, feel, contract, tuning]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Feel

Part of [{{title}}](/game.md). The loop it measures is on [Core loop](/design/core-loop.md); movement feel values (speed, jump, dash) stay on [Controls](/design/controls.md).

## Contract

TODO(pixelriver): one row per outcome of the core loop the owner cares about, from the genre preset (`pixelriver feel init --preset <genre>`) and the owner's own words, before production art. Metrics: `hits-to-kill <kind or *> [by <source>]`, `time-to-kill <kind or *> [by <source>]`, `kill-share <source>`, `damage-share <source>` (over the kit's `hit` events) and `gap <eventA> -> <eventB>`, `rate <event>` (per minute), `count <event>` (over any event: a puzzle, platformer or racing game needs no combat row). A `gap` row leaves out the pairs a setup made (an `inject`, `stage` or `editor` step between its two events, or one that fires its first event), and a `rate` or `count` row with a ceiling (`<=`, `<`, a range) leaves out the runs of set-up scenarios (an `inject`, `stage` or `editor` step: a regression that falls on purpose is not play from the start), while one with only a floor (`>=`) keeps them; end a metric with `in <scenario>` to measure it on named scenarios only, every pair counted (for a setup that starts what the row measures, such as an inject that spawns the pack). Targets: `1-3`, `<= 1.5 s`, `>= 70%`, `2 s ± 0.5`, `< 400 ms`. `pixelriver scenario run` measures every row; `pixelriver feel check` shows pass, miss or unmeasured.

| Metric | Target | Why |
|---|---|---|

## Tuning

TODO(pixelriver): the knobs that set the contract (enemy HP, damage per hit, spawn interval, cooldowns) and every timing, speed and position art/direction.md names, one row each naming its knob: the constant name or key path the code uses (`SPAWN_INTERVAL_MS`, `enemy.hp`), whose value lives in `defineKnobs` and is read where it is used, so the owner tunes it live in the play window's Tune (pixelriver-build references/pixelriver-editor.md §1). Lint keeps each row in step with the code (tuning-drift) and warns on a plain constant (feel-not-knob); a value that must stay a constant says "not a knob: <why>" in its Notes, and a row the code holds no value for says "not in code: <why>" (else tuning-unnamed is an error at Finishing).

| Knob | Value | Unit | Notes |
|---|---|---|---|

## Bots

TODO(pixelriver): the bots that measure the contract (`definePlaytest({ bots })`), each with its privileges: `novice` (one character, `reactionMs` 300, missed inputs, aim assist: proof label experience) for fun, feel and difficulty; `expert` or an all-characters bot only for reachability; `idle` (no input) is built in as the baseline. Which scenario plays which part of the loop.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
