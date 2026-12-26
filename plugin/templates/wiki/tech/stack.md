---
type: Tech Stack
title: Tech stack
description: "The engine and framework {{title}} uses and why, the commands to install, run, build and test it, and the map of code modules."
tags: [tech, stack, architecture, commands]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Tech stack

Part of [{{title}}](/game.md). How to check the game works is on [Verification](/tech/verification.md).

## Engine and framework

TODO(pixelriver): platform, engine/framework, language and versions (e.g. "web; Phaser 4 + Vite + TypeScript"), with one sentence on why it fits this design and who chose it (user or agent). In a new game this line comes before the build; the rest of the page when milestone 1 closes.

## Commands

| Task | Command |
|---|---|
| Install | TODO(pixelriver) |
| Dev server | TODO(pixelriver) |
| Build | TODO(pixelriver) |
| Test | TODO(pixelriver): or "none" |
| Dev port | TODO(pixelriver): the project port, picked once at random in 5200-5899 and set in the dev server config |
| Playtest | TODO(pixelriver): e.g. `pixelriver scenario run --quick --commit -m "…"` (commits between milestone closes; the rest is owed), `pixelriver scenario run --all --commit -m "…"` (committed scenarios on the dev server: milestone close and Finishing), `pixelriver scenario run --changed` (pays what is owed), `pixelriver playtest script scripts/<name>.json` (exact-frame checks) and `pixelriver playtest .` (production build, shipping check). A game without the kit (Babylon Lite, or another n/a game): `pixelriver playtest .` and `pixelriver playtest --cmd "npm run dev -- --port <N>" --port <N> .` (dev build with the test hook) |

## Architecture map

| Module / path | Responsibility | Wiki page |
|---|---|---|
| TODO(pixelriver): one row per important file or folder (entry point, scenes, systems, entities, UI, audio, assets) | | the page that owns its rules, as a link (pixelriver wiki owners reads this column) |

## Conventions

TODO(pixelriver): code style, naming, where the knob sets live (tuning values are knobs in `defineKnobs` with a file sink, read where they are used; pixelriver-build references/pixelriver-editor.md §1) and where other constants live, asset folder layout, dev-only code (the playtest kit in `src/playtest/` is dev-only, `defineEditor` sits inside `if (EDITOR_BUILD)`; gameplay randomness goes through its `random()`, game timers through `now()`), and rules learned the hard way (link /learnings.md).

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
