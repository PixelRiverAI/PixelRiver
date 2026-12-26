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

TODO(pixelriver): one row per outcome of the core loop the owner cares about, from `pixelriver feel init --preset <genre>` and their own words. Metrics: `hits-to-kill <kind or *> [by <source>]`, `time-to-kill <kind or *> [by <source>]`, `kill-share <source>`, `damage-share <source>` (over the kit's `hit` events); `gap <eventA> -> <eventB>`, `rate <event>` (per minute), `count <event>` (over any event: a game without combat needs no combat row). Targets: `1-3`, `<= 1.5 s`, `>= 70%`, `2 s ± 0.5`, `< 400 ms`. End a metric with `in <scenario>` to measure it there only, for a setup that starts what the row measures: else a gap whose pair a setup step made, and a ceiling over set-up scenarios, are left out. `pixelriver scenario run` measures every row; `pixelriver feel check` shows pass, miss or unmeasured.

| Metric | Target | Why |
|---|---|---|

## Tuning

TODO(pixelriver): the knobs that set the contract (enemy HP, damage per hit, spawn interval, cooldowns) and every timing, speed and position art/direction.md names, one row each by its constant name or key path (`SPAWN_INTERVAL_MS`, `enemy.hp`), its value in `defineKnobs` and read where it is used. The rules of [Controls](/design/controls.md) `## Feel parameters` hold here too.

| Knob | Value | Unit | Notes |
|---|---|---|---|

## Bots

TODO(pixelriver): the bots that measure the contract (`definePlaytest({ bots })`), each with its privileges: `novice` (one character, `reactionMs` 300, missed inputs, aim assist: proof label experience) for fun, feel and difficulty; `expert` or an all-characters bot only for reachability; `idle` (no input) is built in as the baseline. Which scenario plays which part of the loop.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
