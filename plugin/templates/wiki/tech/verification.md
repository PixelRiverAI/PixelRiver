---
type: Verification
title: Verification
description: "How to run and check {{title}}: playtest commands, the playtest kit's state fields, what the game declares to the editor, declared objectives, committed scenarios with what each proves, setup scenarios, and known flaky areas."
tags: [tech, verification, playtest, testing, scenarios]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Verification

Part of [{{title}}](/game.md). Commands to build and run are on [Tech stack](/tech/stack.md).

## Playtest commands

TODO(pixelriver): first line `playtest kit: yes`, `playtest kit: n/a (no binding yet)` for a Babylon Lite game, or `playtest kit: n/a: <reason>` when the game has no Vite or an engine owns its loop (on either n/a line, no scenario gate: `pixelriver playtest` plus ad-hoc scripts). Then the exact commands that work for this game: `pixelriver scenario run --quick --commit -m "…"` (commits between milestone closes: the scenarios the change reaches; the rest is owed), `pixelriver scenario run --all --commit -m "…"` (milestone close and Finishing), `pixelriver scenario run --changed` (pays what is owed), `pixelriver playtest script scripts/<name>.json` for exact checks, `pixelriver playtest .` (production build, shipping check), the keys that start and play it (e.g. `--keys "Enter,ArrowRight,Space"`), and where reports land (.pixelriver/scenarios/ and .pixelriver/playtest/<timestamp>/).

## Playtest state

TODO(pixelriver): the fields the game's `definePlaytest({ state })` returns (`state().game`: scene, score, lives/health, level/wave, player position, paused, sfxPlayed…) and its `entities` ids, with their meaning; the playtest kit must not exist in production builds. A game without the kit (`playtest kit: n/a …`): the fields its dev-only `window.__pixelriver.state()` hook returns instead (same kinds of fields); the hook must not exist in production builds either.

## Editor

TODO(pixelriver): what the game declares to the PixelRiver Editor, as `pixelriver editor` prints it (pixelriver-build references/pixelriver-editor.md §1): the knob sets (every feel row of /design/feel.md and /design/controls.md names a knob), the entity types with their items, the readouts, the labelled test actions, and the committed scenario whose `editor` steps prove they act on play. A game with nothing placed answers lint editor-no-types here with the "entity types" n/a line and its reason, in the form that reference gives. A game without the kit (a "playtest kit: n/a" line above) has no editor: say so in one line.

## Declared objectives

| Objective id | Describe | Proves (Asked-for item or plan task) |
|---|---|---|
| TODO(pixelriver): one row per `definePlaytest` objective (win, each ending, boss phases, level clears) | the `describe` text | the item it stands for |

## Scenarios

| Scenario file | Proves | Setup (`inject`) | Last result |
|---|---|---|---|
| TODO(pixelriver): one row per `pixelriver/scenarios/*.json` (one per Asked-for item that can be stated in state or event terms): `pixelriver wiki sync` writes this table from the scenario files and their newest runs | the `proves` text | the setup scenario it starts from | PASS + date |

## Setup scenarios

TODO(pixelriver): the declared setup scenarios (`inject` names: each stage, level, boss and ending) and what state each jumps to, plus dev-only deep links (e.g. `?screen=pause`), or "None."

## Audio coverage

Not run yet (Finishing 3; `pixelriver audio coverage --write` replaces this line with its block): the union of the audio the playtest and scenario runs started, against the audio files the game ships. A shipped file never started is a gap: play it in a scenario or a playtest script, or remove it.

## Done audit

Not run yet (Finishing 7; keep this line until then): the fresh-context done audit at the end of Finishing (pixelriver-build references/done-audit.md): date, who ran it (a fresh agent that did not build the game), each check with its result, the line "Audited commit: <the short hash of HEAD when the audit ran>", known gaps on a "Known gaps:" line, and the line "Result: pass" (or "Result: fail" and what blocks). `pixelriver wiki lint` requires "Result: pass" once the project says done.

## Known flaky areas

TODO(pixelriver): anything that fails intermittently or cannot be verified headless (audio by ear, wall-clock DOM animations), with the workaround; write "None known." if none. Gamepad and touch are verifiable headless: the `pad` scenario step drives a standard pad and taps are real touches at phone sizes (pixelriver/scenarios/input-devices.json, pixelriver/audit/touch.json).

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
