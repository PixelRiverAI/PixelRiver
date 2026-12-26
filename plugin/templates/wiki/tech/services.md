---
type: Services
title: Services
description: "The outside services, local apps and models {{title}} uses (or deliberately does not), why each was chosen, the spending allowance for each paid one, how each aspect's source is chosen, and the license obligations they bring."
tags: [tech, services, assets, licenses, sourcing]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Services

Part of [{{title}}](/game.md). The machine-readable choices live in `pixelriver/project.json` (`services`,
`sourcing`, `aspects`, `commercial`); this page says why. What is usable right now:
`pixelriver services status`; setting services up with the user: `pixelriver services setup`. Keys never
appear here or in any file:
`pixelriver keys add <name>` opens a page where the user pastes the key.

## Chosen services

| Service | Used for | Why | Allowance |
|---|---|---|---|
| TODO(pixelriver): one row per service in `pixelriver/project.json` `services`, named by its provider id (e.g. `openai`, `kenney`, `blender`, `agent`) | the aspects or tasks it makes | one line: why this source over the others (`pixelriver services suggest`) | paid services: `ask`, `budget` with the amount, or `free-only`; free ones: `free` |

TODO(pixelriver): in a new game fill this page when milestone 1 closes, from `pixelriver/project.json` and what was used. If the game uses no outside service, say so in one line (for example "None: all art, sound and music are made in code by the agent (`agent.*`)").

## Sourcing

TODO(pixelriver): the default mode (`ask`, `decide` or `bakeoff`) and the bake-off reviewer (`agent`, `human` or `both`) from `pixelriver/project.json` `sourcing`, who chose them, and one row per decided aspect: its source, the mode, who decided (`decidedBy`) and a link to its decision page (`/decisions/<date>-<aspect>-source.md`) when a bake-off picked it.

## License obligations

TODO(pixelriver): whether the game is commercial (`pixelriver/project.json` `commercial`), the credit lines each service requires (`pixelriver services licenses --write` keeps them in CREDITS.md), and anything not cleared for commercial use on the current plan, with the source to check; write "None." when nothing is owed.

## Open questions

TODO(pixelriver): one bullet per undecided service question (a key the user still has to add, an allowance to agree, a license to check); write "None." when nothing is open.
