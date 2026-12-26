---
name: pixelriver-wiki
description: Read and maintain the PixelRiver game wiki in pixelriver/wiki/. Use during ANY planning, design, implementation, bug-fixing or tuning work in a project with a pixelriver/ folder, even when the user never mentions the wiki ("add a pause menu", "make the jump floatier"), and when the user asks "what do we know about...", says "record this decision", or shares new ideas, feedback or art.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# The PixelRiver game wiki

`pixelriver/wiki/` is this game's memory, committed with the code: a bundle that follows the open Open Knowledge Format specification (OKF v0.2, https://github.com/GoogleCloudPlatform/open-knowledge-format) and adds PixelRiver's own `pixelriver_*` keys and lint rules.
It exists so that the next session, or you after a compaction, knows what was decided and why. Write what that reader
needs and nothing more: time on the game is worth more than a complete wiki.

Three layers: the raw sources (the user's docs and assets, and their requests word for word in
`pixelriver/sources/brief.md`; never rewritten), the wiki (your synthesis), and this skill with the PixelRiver block in
AGENTS.md / CLAUDE.md.

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## Query: when to read

- Start from `pixelriver/wiki/game.md` and follow its links to the pages your task needs. Read a page again only when
  someone else changed it, after a compaction, or before you change a fact it owns.
- `pixelriver wiki brief <area>` prints the learnings, decisions and open questions of an area: at a milestone's start and
  after a failure. `pixelriver wiki owners <file…>` (or `--changed`) names the pages that own a source file.
- **Before changing a value the wiki states** (a decision, an art rule, a feel row), read its section, then keep the rule
  or record a new decision. If the old one was the user's, they agree first. Never change the value first and rewrite
  the rule to match.
- Ask only open questions that block the task (at most 3, each with a default). A technical question is yours: decide and
  record it.
- "What do we know about X?" is answered from the wiki, with the pages. If it does not know, say so, and file the answer
  once you have it.

## Ingest: after a meaningful change or new information

**One home per fact; everywhere else a link.**

| Fact | Page |
|---|---|
| Pitch, pillars, current status, map | `/game.md` |
| Hook, fantasy, tone, audience | `/design/concept.md` |
| Verbs, loops, win/lose, first 30 s | `/design/core-loop.md` |
| Shape of work, playtime, in/out, Definition of Done | `/design/scope.md` |
| Input map, movement feel values (speed, jump, dash) | `/design/controls.md` |
| Feel contract, its tuning constants and bots | `/design/feel.md` (`pixelriver feel init`) |
| Content roster and counts, sequence, goals, difficulty, economy, gameplay checklist | `/design/progression.md` |
| Palette, camera, sizes, style, target frames, asset method | `/art/direction.md` |
| Music, SFX per action, mix, audio tech | `/audio/direction.md` |
| Screens, HUD, transitions, menu navigation | `/ui/flow.md` |
| Engine, commands, architecture map, conventions | `/tech/stack.md` |
| Services, allowances, sourcing, licenses | `/tech/services.md` |
| Playtest commands, test-hook fields, scenarios | `/tech/verification.md` |
| Polish checklist with status | `/polish/juice.md` |
| Milestones, tasks, acceptance criteria, evidence | `/plan.md` |
| Why something was chosen | `/decisions/<slug>.md` |
| Traps that would bite another game | `/learnings.md` |
| Owner verdicts, word for word | `/verdicts.md` (`pixelriver wiki verdict`) |
| An asset family; optional: a character, enemy, level, item, mechanic or story | its own page (below) |

- **The owner's words** are kept word for word: requests (`pixelriver wiki request`), verdicts, and decisions
  (`pixelriver wiki decision "<what was decided>" --why "<why>" --by user|agent [--at "<brief.md time>"] [--changes
  <page>]`, which writes and links the page; a replaced one gets `status: deprecated` and `superseded_by:`). The hooks
  copy their answers into brief.md; `pixelriver wiki unfiled` names what still waits.
- **Feel and tuning rows name their knob** (`JUMP_VELOCITY | 420`) in `defineKnobs`, with the value the code uses.
- **Learnings are for traps** in an engine, a tool, a service or PixelRiver that would bite another game:
  `pixelriver wiki learn "<area>: <title>" --symptom "…" --cause "…" --fix "…" [--files a,b]`, with the exact command or
  location in the fix. A cause in PixelRiver itself: `--pixelriver`. A workaround for this machine only (a held lock, a
  busy port): `--scope machine`. What is true only of this game belongs in a code comment or on the page that owns it.
- **Asset families** each have an `assets/<family>.md` page, because licenses and credits read it. `pixelriver wiki sync`
  writes its files, records and prompts; you add where it is used and why the method fits.
- **Pages for one character, level or mechanic are optional:** worth it when several sessions or helpers build on it, or
  the owner reads them in Home. `pixelriver wiki new world/enemies/<slug>.md --type Enemy --title "<Name>" --description
  "<one sentence>"` (types: Character, Enemy, Level, Environment, Item, Mechanic, Story, Asset, Decision, Setting; paths
  `world/characters/`, `world/levels/`, `world/environments/`, `world/items/`, `design/mechanics/`, `narrative/`, `assets/`,
  `decisions/`, `world/setting.md`). Link it from its parent page. Before its code exists write "Not built yet (planned:
  M<n>)" and name no files.
- **Records come from commands**, never from your own script: tick with `pixelriver wiki tick <page> "<item text>|#n"
  --evidence <ref…>` (it refuses missing evidence), a gap with `--gap "<reason>"` (`--all-open`: every open item).
  Evidence is cited by reference: `scenario:<name>[/<shot>]`, `capture:<name>`; a timestamped `.pixelriver/` path goes
  stale.
- **Open questions:** once answered, move the answer into the page and delete the bullet.
- Keep `game.md` Current status and the boxes of `plan.md` true.
- After a change outside a build: `pixelriver wiki index && pixelriver wiki log "<what changed and why>" && pixelriver
  wiki lint`. During a build `pixelriver milestone close` does all three.
- Requests the owner sends from the wiki pages in Home: [references/edit-requests.md](references/edit-requests.md).

## Lint: at milestone close, at the end of a change, at Finishing 6

`pixelriver wiki lint`, and fix every error. It also compares the wiki with the game (a file that is gone, a feel row whose
number src/ no longer has). Records about the build only warn, also at Finishing: fix them when it is quick. Every rule and
its fix: [references/okf.md](references/okf.md) section 6. `pixelriver wiki lint --finishing` shows what Finishing will ask;
`pixelriver wiki gate` only the process rules.

No tool sees a control the code contradicts, a stale status or an answered question still open: read for those.

## Page format (OKF v0.2)

```yaml
---
type: Enemy                      # required: the kind of page
title: Storm Heron
description: "Diving bird that telegraphs with a shadow; the district 2 threat."
tags: [world, enemy, district-2]
status: stable                   # draft while any TODO(pixelriver) remains; stable when filled
generated: { by: "claude-code/<model>", at: "2026-10-11T14:05:00Z" }   # or codex/<model>, copilot/<model>
sources:
  - { id: interview, resource: "pixelriver-interview 2026-10-11", title: "Interview with the project owner", author: "human:project-owner" }
verified: { by: "human:project-owner", at: "2026-10-11T14:30:00Z" }    # only after the user approved a read-back
---
```

- **Quote values containing `: `.** An unquoted colon breaks the whole frontmatter, not one line.
- A page is finished when every `TODO(pixelriver)` line has real content and `status` is `stable`. `deprecated`: kept only
  for history.
- `generated` gets the real time (run `date`) when you change what a page says. Footnote the claims the user confirmed
  (`Runs last 3-5 minutes.[^interview]`). `verified` only after they approved a read-back of that page.
- Links: `[Core loop](/design/core-loop.md)` means `pixelriver/wiki/design/core-loop.md`. Code: backticked repo paths
  (`src/scenes/Play.ts`). Images: relative paths (`![Core gameplay](targets/core-gameplay.png)`).
- `index.md` and `log.md` are written by commands: never by hand.

A fully worked page: [references/okf.md](references/okf.md) section 5.

## Rules

- **An admitted gap beats a confident guess.** Never invent user preferences, and never write your guess down as the
  user's decision: agent choices are recorded as the agent's. Every later session inherits an invention as fact.
- **Concrete over adjectives:** hex colors, px sizes, ms, counts, commands that run.
- Fix ripples (renamed files, broken links, changed numbers) yourself. When a change contradicts a page the user
  verified, tell them what and why; ask first if it changes what the game is.
