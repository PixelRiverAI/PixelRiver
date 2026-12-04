---
name: pixelriver-wiki
description: Read and maintain the PixelRiver game wiki in pixelriver/wiki/. Use during ANY planning, design, implementation, bug-fixing or tuning work in a project with a pixelriver/ folder, even when the user never mentions the wiki ("add a pause menu", "make the jump floatier"), and when the user asks "what do we know about...", says "record this decision", or shares new ideas, feedback or art.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# The PixelRiver game wiki

`pixelriver/wiki/` is this game's memory, committed with the code: a bundle that follows the open Open Knowledge Format specification (OKF v0.2, https://github.com/GoogleCloudPlatform/open-knowledge-format) and adds PixelRiver's own `pixelriver_*` keys and lint rules.
Three layers: **raw sources**
(the user's docs, assets and the code: never rewritten for the wiki's sake; the request itself,
word for word, in `pixelriver/sources/brief.md`), **the wiki** (your synthesis, which you maintain), and
**the schema** (this skill plus the PixelRiver block in AGENTS.md / CLAUDE.md).

## Calling the PixelRiver CLI

Run `pixelriver <command>` unpiped (no tail, head, grep, cut, sed: it fits one view; `--json` to parse;
on Windows the Bash tool has it on PATH where PowerShell may not). Else run the stable
launcher: in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>`; in PowerShell, which
reads that `${...}` as empty, the path the session-start hook's `PixelRiver CLI:` line prints (else
`node "<this skill's folder>/../../cli/pixelriver.mjs"`).
Subagent prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path.
Load skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>;
Copilot or VS Code: its skill tool or /pixelriver:<name>); only a host with none reads `<this skill's folder>/../<name>/SKILL.md`.
`pixelriver guide <name>` prints a reference (long ones by `--section "<heading>"`; no name lists them); prompts
name it, never a plugin path.

## Query: when to read

1. Start from `pixelriver/wiki/game.md` (the front door) and follow its links to your task's pages. Then
   reread a page only when another agent or session wrote it, after a compaction, or before
   changing a fact it owns: `pixelriver wiki owners <file…>` (or `--changed`) names the pages, sections
   and feel rows that own a source file. `pixelriver wiki search "<terms>"` is optional; grep works too.
2. At a milestone's start and after a failure, run `pixelriver wiki brief <area>` (its learnings,
   decisions and open questions; never `learnings.md` whole) and honor them.
3. **Before changing a value the wiki states** (a decision, an art-direction rule, a feel row),
   read its section first, then keep the rule or record a superseding decision (with the user's
   agreement if the old one was theirs); a replaced decision gets `status: deprecated` and
   `superseded_by: /decisions/<newer>.md`. Never change the value first and rewrite the rule to match.
4. Check `## Open questions` on those pages. **Ask only open questions that block the current
   task** (batch of at most 3, each with a default); mention the rest in your final report. A small
   request like "add a pause menu" is not a reason for a question round. A technical question is
   yours: decide and record it.

Answer "what do we know about X?" from the wiki and cite the pages. If the wiki does not know, say
so; when you find the answer, file it back into the right page.

## Ingest: after a meaningful change or new information

- **One canonical home per fact; everywhere else, link to it.** Where facts live:

  | Fact | Page |
  |---|---|
  | Pitch, pillars, current status, map | `/game.md` |
  | Hook, fantasy, tone, audience | `/design/concept.md` |
  | Verbs, loops, win/lose, first 30 s | `/design/core-loop.md` |
  | Shape of work, playtime, in/out, Definition of Done | `/design/scope.md` |
  | Input map, movement feel values (speed, jump, dash) | `/design/controls.md` |
  | Feel contract (core-loop outcomes as numbers), its tuning constants and bots | `/design/feel.md` (`pixelriver feel init`) |
  | Content roster and counts, sequence, goals, difficulty, economy, minutes, gameplay checklist | `/design/progression.md` |
  | Palette, camera, sizes, style, target frames, asset method | `/art/direction.md` |
  | Music, SFX per action, mix, audio tech | `/audio/direction.md` |
  | Screens, HUD, transitions, menu navigation | `/ui/flow.md` |
  | Engine, commands, architecture map, conventions | `/tech/stack.md` |
  | Services, allowances, sourcing, licenses | `/tech/services.md` |
  | Playtest commands, test-hook fields, scenarios | `/tech/verification.md` |
  | Polish checklist with status | `/polish/juice.md` |
  | Milestones, tasks, acceptance criteria, evidence | `/plan.md` |
  | Why something was chosen | `/decisions/<slug>.md` |
  | Gotchas and their fixes | `/learnings.md` |
  | Owner verdicts, word for word | `/verdicts.md` (`pixelriver wiki verdict`) |
  | A character, enemy, level, environment, item, mechanic, story, asset | its own page (below) |

- **Feel and tuning rows name their knob** (`JUMP_VELOCITY | 420`) in `defineKnobs`, with the value the
  code uses: lint compares each with src/ (`feel-not-knob`).
- **New entity → new page:**
  `pixelriver wiki new world/enemies/<slug>.md --type Enemy --title "<Name>" --description "<one sentence>"`
  (types: Character, Enemy, Level, Environment, Item, Mechanic, Story, Asset, Decision, Setting;
  paths `world/characters/`, `world/enemies/`, `world/levels/`, `world/environments/`,
  `world/items/`, `design/mechanics/`, `narrative/`, `assets/`, `decisions/`, `world/setting.md`).
  Until its code exists, its implementation part says "Not built yet (planned: M<n>); name no files
  until they exist" (`pixelriver wiki new` pre-fills it while src/ has no code). Link it from its parent
  page (`game.md` World and content, `design/progression.md`, or the page that introduces it): a
  page nothing links to is an orphan. Several pages: `pixelriver wiki new --batch <pages.json>` (a list
  of `{ path, type, title, description, body }`; never a script).
- **Asset → its page:** every shipped asset family (sprites, sounds, fonts, models) gets an
  `assets/<family>.md` page; a decided bake-off writes `assets/<aspect>.md`, and `pixelriver wiki sync`
  writes the files, records and prompts of every recorded shipped file (you write what records
  cannot: the Integration and why the method fits).
- **Generated records: never hand-maintain them, never generate their content by script.** Record commands that
  need no reading in between go in one shell call joined with `&&` (several ticks, say; PowerShell 5.1 has no `&&`:
  use the Bash tool). Tick with
  `pixelriver wiki tick <page> "<item text>|#n" --evidence <ref…> [--note "<what it shows>"]` (it refuses
  missing evidence), record a gap with `--gap "<reason>"` (`--all-open`: every open item).
  `pixelriver wiki sync` rewrites the scenario table on `tech/verification.md`, the asset pages'
  managed blocks and made-up `generated.at` stamps, never human prose.
- **Cite by reference:** `scenario:<name>` (its newest passing run), `scenario:<name>/<shot>` (that
  run's screenshot), `capture:<name>` (the newest file or folder of that name in `.pixelriver/`).
  A timestamped `.pixelriver/…/<ts>/` path goes stale.
- **Decision →** `pixelriver wiki decision "<what was decided>" --why "<why>" --by user|agent
  [--at "<brief.md time>"] [--changes <page>]`: writes and links the page. Hooks copy the owner's
  answers and relayed words into brief.md; `pixelriver wiki unfiled` names the unfiled ones.
- **Gotcha** (it took more than one try) →
  `pixelriver wiki learn "<area>: <title>" --symptom "…" --cause "…" --fix "…" [--files a,b]`: one
  `learnings.md` entry with the real date; a tool workaround names its command or location.
  `--scope machine` keeps a this-machine workaround (a held lock, a busy port) out of later games.
- **Open questions:** a bullet per new gap; once answered, move the answer into the page body and
  delete the bullet, or strike it: `- ~~Question?~~ Answered <date>: <answer>`.
- Keep `game.md` Current status and `plan.md` checkboxes true.
- At the end of a change outside a build: `pixelriver wiki index && pixelriver wiki log "<what changed and why, in
  your words>" && pixelriver wiki lint` (`--kind Update|Creation|Decision` on the log), then fix every lint error;
  during a build `pixelriver milestone close` indexes, logs and lints.
- **Owner edit requests** (Home): [references/edit-requests.md](references/edit-requests.md).

## Lint: at milestone close, at the end of a change, at Finishing 6

During a build `pixelriver milestone close` lints; outside one, lint once at the end of a change.
`pixelriver wiki lint` → fix **every error**. Its lint-drift rules check the wiki
against the game: `code-path-missing` (a project path the wiki cites that does not exist),
`tuning-drift` (a feel row whose value differs from src/), `tuning-unnamed` (a feel row naming no src/
constant, no "not in code: <why>"; onboarded: a warning), `decision-superseded`,
`asset-file-missing`, `decision-unfiled` and `bakeoff-open` are warnings while building and
errors at Finishing, like the done-gate rules (asset pages, `evidence-missing`, the critic log,
the target match, `placeholder-left`, `art-record-placeholder`: Art trial or Target match still the template line);
`fact-duplicated`, `rule-override`, `entity-stale`, `learnings-empty` and `wiki-size` stay warnings. Fix code-path-missing and tuning-drift findings, or list each one left
in the hand-off. Finishing: `pixelriver project set stage=finishing` or `pixelriver wiki lint --finishing`.
`pixelriver wiki gate` shows only the process rules (stage, budget, critic, done audit). Every rule and
its fix: [references/okf.md](references/okf.md) section 6. Then read for what no tool sees:
controls and commands the code contradicts, stale status, entities in code with no page,
answered questions still open.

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
- **Finishing a page:** replace every `TODO(pixelriver)` line with real content, then set
  `status: stable`. Use `deprecated` for a page kept only for history.
- **Trust.** Update `generated` (your actor, full ISO 8601 datetime with offset, quoted) whenever
  you meaningfully edit a page, with the real time (run `date`; never a round number you made up;
  a made-up one: `pixelriver wiki sync`, never sed). Cite the interview as a source and footnote the
  claims the user confirmed (`Runs last 3-5 minutes.[^interview]`). Add `verified` only after the
  user approved a read-back of that page; never for your own inferences.
- **Links:** bundle-absolute for wiki pages (`[Core loop](/design/core-loop.md)` means
  `pixelriver/wiki/design/core-loop.md`). Code: backticked repo paths (`src/scenes/Play.ts`) or links
  relative to the page (`../../../src/scenes/Play.ts` from `pixelriver/wiki/design/`).
- **Images:** relative paths (`![Core gameplay](targets/core-gameplay.png)` on `art/direction.md`).
- `index.md` files are generated by `pixelriver wiki index` and `log.md` is written by `pixelriver wiki log`:
  never hand-edit either.

More format detail and a fully worked page: [references/okf.md](references/okf.md).

## Rules

- **An admitted gap beats a confident guess.** Never invent user preferences. A fabricated art
  direction is worse than an open question: every later session inherits it as fact.
- **Never turn your guess into the user's decision.** Agent choices are written as assumptions.
- **Concrete over adjectives:** hex colors, px sizes, ms, counts, commands that run.
- **Edit scope:** fix mechanical ripples (renamed files, broken links, changed numbers) yourself.
  When a change contradicts a page the user verified, tell them what changed and why; ask first if
  it changes what the game is.
- **Lean pages:** facts the next session needs, not code dumps or diaries.
