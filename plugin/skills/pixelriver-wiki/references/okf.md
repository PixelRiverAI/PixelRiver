# OKF v0.2 (the Open Knowledge Format)

The wiki follows the open Open Knowledge Format specification (OKF v0.2, https://github.com/GoogleCloudPlatform/open-knowledge-format) and adds PixelRiver's own `pixelriver_*` keys and lint rules. Its pages are markdown with YAML frontmatter and generated indexes.

## Contents

1. Bundle layout
2. Frontmatter keys
3. Trust and provenance
4. Index and log files
5. A fully worked page
6. Common lint errors and fixes

## 1. Bundle layout

- The bundle root is `pixelriver/wiki/`. A page's id is its path without `.md` (`design/core-loop`).
- Every directory has a generated `index.md` (no frontmatter, except the root's
  `okf_version: "0.2"`), listing each page as `* [Title](page.md) - description`. That is why every
  page needs a one-sentence `description`.
- `log.md` at the root is the history, date-grouped newest first.
- Pages are markdown: one `# Title`, `##` sections, tables for anything numeric, and a final
  `## Open questions`.
- Templates for new pages live in the plugin (`templates/wiki/**/_template.md`); `pixelriver wiki new`
  copies the one for the `--type` you pass (or a generic page) and refuses to overwrite.
- A page keeps its line endings. On Windows many pages are CRLF, where a text replace on `\n` patterns misses
  silently: add under a section with `pixelriver wiki append <page> --section "<heading>" --text "<md>"` (or `--stdin`),
  which keeps CRLF, LF and a byte-order mark, and creates the section when it is missing.

## 2. Frontmatter keys

| Key | Use |
|---|---|
| `type` | Required. The kind of page: Game, Concept, Core Loop, Scope, Controls, Progression, Art Direction, Audio Direction, UI Flow, Tech Stack, Verification, Services, Feel, Record, Polish Plan, Plan, Learnings, Decision, Character, Enemy, Level, Environment, Item, Mechanic, Story, Asset, Setting |
| `title` | The page's name everywhere it is listed |
| `description` | One sentence; index files print it |
| `tags` | Short list for search |
| `status` | `draft` (has `TODO(pixelriver)` lines or is incomplete), `stable` (filled), `deprecated` (history only). Absent means stable |
| `generated` | `{ by, at }`: who last meaningfully wrote the content, and when |
| `verified` | `{ by, at }` or a list of them: who confirmed the content |
| `sources` | List of `{ id, resource, title, author? }` the page derives from |
| `stale_after` | Optional ISO datetime after which the page must be re-checked (e.g. a balance pass) |
| `superseded_by` | Decisions: the newer decision that replaced this one (`/decisions/<slug>.md`), with `status: deprecated`; the newer one may list `supersedes:` |
| `pixelriver_*` | Any PixelRiver-specific key; avoid inventing keys nobody reads |

YAML pitfalls: quote any value containing `: `, starting with `{`, `[`, `*`, `&`, `!`, `%`, `@`
or a backtick, or containing ` #`. Write datetimes quoted with an offset: `"2026-10-11T14:05:00Z"`
or `"2026-10-11T16:05:00+02:00"`. Never a bare date for `generated.at` / `verified.at`.

## 3. Trust and provenance

Actors: `pixelriver-cli/<version>` (scaffolds), `claude-code/<model>` or `codex/<model>` (agent edits),
`"human:project-owner"` (the user; always quoted in YAML).

Trust tiers come from `verified`: none → **unverified** (agent synthesis, the default);
`human:` verifier → **human-reviewed**. So:

- Interview answers are a **source**, not a verification:
  `{ id: interview, resource: "pixelriver-interview 2026-10-11", title: "Interview with the project owner", author: "human:project-owner" }`.
- Put a footnote on each claim the user actually stated or confirmed: `Target playtime is 10
  minutes.[^interview]`, and define it once at the page bottom:
  `[^interview]: Interview with the project owner, 2026-10-11.`
- Code and docs are sources too: `{ id: player, resource: "../../../src/entities/Player.ts", title: "Player controller" }`
  (relative to the page) with `[^player]` footnotes on the claims they support.
- `verified: { by: "human:project-owner", at: "…" }` goes on a page only after the user approved a
  read-back of that page. If you later change a verified claim substantially, tell the user; keep
  `verified` only if they confirm again (otherwise remove it).

## 4. Index and log files

`pixelriver wiki index` rewrites every `index.md` from page frontmatter: run it at the end of a change so new pages
are listed (during a build `pixelriver milestone close` does it). Never edit an `index.md` by hand.

`pixelriver wiki log "<text>" --kind <Kind>` prepends an entry under today's `## YYYY-MM-DD` heading:

```markdown
## 2026-10-12
* **Update**: M2 done: three districts playable; tuned pad sink time 1.5 s → 1.8 s after playtests ([Controls](/design/controls.md)).
* **Decision**: districts unlock in order, no level select before the ending ([Decisions](/decisions/index.md)).
```

Kinds: `Initialization`, `Creation`, `Update`, `Decision`, `Lint`, `Session`, `Deprecation`. Write entries a
teammate can act on: what changed, why, and where. The text never repeats its kind: `pixelriver wiki log
"Update: M2 done"` writes `* **Update**: M2 done`, and with no `--kind` a text that opens with a kind
word (`"Decision: …"`, `"Lint: …"`) is that kind.

## 5. A fully worked page

```markdown
---
type: Controls
title: Controls
description: "The input map of Pond Post for keyboard, mouse, gamepad and touch, and the numeric feel parameters for hopping and leaping."
tags: [design, controls, input, game-feel]
status: stable
generated: { by: "claude-code/<model>", at: "2026-10-11T15:12:00Z" }
sources:
  - { id: interview, resource: "pixelriver-interview 2026-10-11", title: "Interview with the project owner", author: "human:project-owner" }
verified: { by: "human:project-owner", at: "2026-10-11T15:40:00Z" }
---

# Controls

Part of [Pond Post](/game.md). What each verb does is on [Core loop](/design/core-loop.md).

## Input map

| Action | Keyboard | Mouse | Gamepad | Touch |
|---|---|---|---|---|
| Hop | Arrows / WASD | n/a | D-pad / left stick | Swipe |
| Charge leap | Hold Space, release | n/a | Hold A, release | Press and hold, release |
| Pause | Esc / P | n/a | Start | Pause control |
| Confirm / back | Enter / Esc | Click | A / B | Tap |

Keyboard, mouse, gamepad and touch are the PixelRiver web default; phones play in landscape[^interview].

## Feel parameters

| Knob | Value | Unit | Notes |
|---|---|---|---|
| HOP_DURATION_MS | 180 | ms | ease-out; squash 0.85 on landing for 80 ms |
| LEAP_CHARGE_MS | 400 | ms | releases early = normal hop |
| INPUT_BUFFER_MS | 120 | ms | a hop pressed mid-air fires on landing |
| PAD_SINK_DELAY | 1.5 | s | flashes from 1.0 s |

Each row names a knob of the `defineKnobs` set in `src/config/feel.ts` (`HOP_DURATION_MS: { value: 180, min: 100,
max: 400, unit: 'ms' }`), tuned live in the play window's Tune; lint compares them.

## Open questions

- ~~Should the leap cost stamina?~~ Answered 2026-10-11: no, the sinking pads are pressure enough.

[^interview]: Interview with the project owner, 2026-10-11.
```

## 6. Common lint errors and fixes

| Rule | Fix |
|---|---|
| `frontmatter-parse` | Quote the value with `: ` or the stray symbol; check indentation; the error names the line |
| `type-missing` | Add `type:` |
| `standard-missing` | Re-run `pixelriver init` (it only adds missing files) or restore the page |
| `todo-unfilled` (error) | The page is `stable` but still has `TODO(pixelriver)`: fill it, or set `status: draft` honestly |
| `broken-link` | Fix the path (bundle-absolute `/x.md` from `pixelriver/wiki/`), create the page, or remove the link |
| `bad-datetime` | Use full ISO 8601 with offset, quoted: `"2026-10-11T14:05:00Z"` |
| `orphan` (warning) | Link the page from its parent page |
| `palette-too-small` (warning) | Art direction needs at least 3 `#RRGGBB` colors with roles |
| `roster-too-small` | `design/progression.md` `## Content roster` needs at least 3 kinds with a count of 1+ (`\| Kind \| Count \| Members and how each changes play \|`); any kind counts (places, tools, characters, puzzles, threats, pickups), cosmetic rows (skins) never. A kind you left out with `- <kind> — design reason: <reason>` under `design/scope.md` `## Out` counts toward the 3 ("not asked" never does); a user who asked for minimal: the line `minimal-by-request: <their words>` |
| `gameplay-checklist-missing` | `design/progression.md` `## Gameplay checklist` needs at least 6 `- [ ]` claims with numbers (`pixelriver-polish` gameplay catalog); `n/a` and struck items do not count |

Both are errors on a stable page and warnings on a draft or in an onboarded project (`mode: existing`).

**Records about the build only ever warn,** also at Finishing: `asset-page-missing`, `asset-page-draft`,
`bakeoff-record-missing`, `look-breakdown-missing`, `look-breakdown-incomplete`, `look-method-class-missing`,
`art-record-placeholder`, `difficulty-curve-missing`, `code-path-missing`, `tuning-drift` and the four editor rules. Fix
them when it is quick; they never hold up a finished game.

`critic-below-bar` (a dimension below the bar after the last critic round) is an error after one round at Finishing: a
second round by fresh critics judges the fixes. After two rounds it is a warning, and the rest ships as known gaps.

With a time budget the owner named (`budget.hours`; `pixelriver-build` references/budget-mode.md) lint adds warnings:
`milestone-late` (a milestone past its "(by H:MM)" with tasks open), `budget-finish` (Finishing is due and the stage is
still building) and `past-budget` ("past budget: finish now"). From Finishing time on, missing evidence, open items, the
target match, the signature hook and critic scores below the bar are warnings too. One line "left open: past the time
budget, see the final note" (it must name the budget) covers the open checklist items of its section, or of the whole page
when it sits under the title.

Records and evidence (warnings while building; the first three are errors at Finishing):

| Rule | Fix |
|---|---|
| `evidence-missing` | A ticked item cites a file that does not exist, a quick picture (`pixelriver look`, `playtest step`: deleted later), or a `scenario:<name>` / `capture:<name>` that resolves to no run or file: run the check, then `pixelriver wiki tick <page> "<item>" --evidence <ref…>` (it refuses evidence that is not there) |
| `tick-uncited` | A ticked item names no evidence, or a look item rests on `pixelriver compare`'s colour numbers alone: cite a capture you opened or a target check, with `pixelriver wiki tick` (it refuses such a tick) |
| `placeholder-left` | `END_TIME_TBD`, `TBD`, `__NAME__` or lorem ipsum on game.md, plan.md or design/scope.md at Finishing: fill it; `pixelriver wiki note final` writes the build time, what is in, the gaps and the spend |
| `evidence-stale` (warning) | A cited scenario failed since, a cited `.pixelriver/scenarios/latest/` shot now fails, or a capture predates the shipped art: re-run and re-capture the final build; references always cite the newest |
| `future-datetime` (warning) | A `generated.at` later than now or than the commit that wrote it: `pixelriver wiki sync` sets the time the lint names, never the time of the fix |
| `done-audit-unrecorded` (at Finishing) | The done audit ends "Result: pass", but no `pixelriver critic record --audit` stands behind it: none is here, it covers only some of the checks that block, or the auditors' notes changed since. Record it and do what a refusal says; stage=done refuses it too |
| `done-audit-stale` (warning) | Game files (src/, public/, index.html) changed after the commit the done audit covered (at done its `Audited commit: <sha>` line, else the commit of its Result line; at Finishing the commit of its newest record, and stage=done is refused): re-run the behaviour checks on those changes (one auditor, only them) and record `Audited commit: <sha>`, or revert them |
| `done-audit-incomplete` (at Finishing) | The done audit ends "Result: pass", but `pixelriver critic record --audit` recorded it as incomplete (checks with a "not reached" or "partial" line, no line, or, for 1-8 and 16, only a line of the lead's, in the audit's notes): give those checks to one more fresh auditor, and record again |
| `done-audit-overridden` (at Finishing) | The done audit ends "Result: pass", but `pixelriver critic record --audit` recorded a fail as standing (record.json `overridden`: an auditor's, and a later line of the lead's passes it; `failed`: no line does, whoever wrote it): any fail but 9 (and 14 with no finding open) blocks, so fix it and give the fix a fresh auditor. A failed 9: name it on the `Known gaps:` line, or fix it and cite a capture or run report made after the auditor stopped, then record again |
| `done-audit-gamepad` (at done) | `design/controls.md` `## Input map` binds a gamepad, but `tech/verification.md` `## Done audit` has no `Gamepad:` line that says whether a real controller was tested: add it in the form pixelriver-build references/done-audit.md (Record) gives, "Gamepad: emulated standard pad (behaviour script, input-devices scenario); real controller: not tested" (or "real controller: tested (device:<what was pressed>)" only with that device evidence); `pixelriver wiki note final` repeats it |
| `evidence-picture-stale` (warning at Finishing, error at done) | A ticked item cites a committed picture of the game (a showcase shot outside src/, public/ and the wiki, first committed after the game's first source commit) older than the last commit that changed src/, public/ or index.html: take it again on the current build and commit it. One issue per picture; an item marked `(as of <sha>)` is historical, a warning |
| `hitch-stale` (at Finishing) | The newest `pixelriver perf hitch` report is older than the last game change, so the done audit and the critic brief would read an older build: run `pixelriver perf hitch` again (stage=done refuses it too) |
| `audit-control-missing` (warning) | A click, tap or drag step of `pixelriver/audit/*.json` names a control the game does not show (a selector nothing in src/ or index.html makes, or the stick or d-pad while the game's code declares a touch layout without it: `direct` has neither, `stick` no d-pad, `dpad` no stick): point it at what the game shows (a direct game: drag on the game, `html[data-touch-layout="direct"] canvas`), or drop the step |
| `brief-cap-invalid` (warning) | A `design/scope.md` `## Capped by the brief` line that does not hold: only contentVariety, progressionGoals and completeness, each with the user's words in quotes, a whole sentence, clause or list item of `pixelriver/sources/brief.md` with a count or a limit in it ("one full battle", "only three levels") |
| `brief-unfilled` (warning, at Finishing) | `pixelriver/sources/brief.md` still holds the stub: paste the first request and every later request word for word |
| `bakeoff-record-missing` (warning, at Finishing) | A bake-off block still says "No provenance record for these files" or "Made in code (no provenance record)": `pixelriver provenance add <candidate> --source <capability> --how "<recipe>"`, each shipped copy a `custom` run's result (its step hands in the candidate) or, already in the game, `pixelriver made <shipped file> --tool <capability> --what "<words>" --from <candidate>`, then `pixelriver wiki sync`; when the candidate files are gone or nothing ships as a file, write the recipe under a `## Prompt or recipe` section outside the block (text inside a managed block is rewritten) |
| `art-record-placeholder` (warning, at Finishing) | `art/direction.md` `## Art trial` still holds only the template's "Not run yet" line: record each family's trial (`### <family>` with its `- accepted: <evidence>`), or write `n/a: <reason>` (art drawn in code: `n/a: drawn in code, no bulk spend; look judged in the critic round`; pixelriver-target-art references/art-trial.md). `## Target match` still holds only its "Not filled yet" line where there is no target frame (write `n/a: no target frame`) or the Game Targets check is complete (replace it with a link to `/targets/game-targets.md`); otherwise `target-match-missing` reads that section |
| `managed-block-nested` (warning) | A managed block (`<!-- pixelriver:…:start -->`) inside another one: the next rewrite of the outer block deletes it; `pixelriver wiki sync` moves it out |
| `final-note-stale` (warning) | The Final note's Build time does not end at `budget.doneAt` (drafted before `stage=done`, or a reopen): `pixelriver wiki note final --refresh-time` rewrites only that line |
| `look-breakdown-incomplete` (warning) | A `###` under `## Look breakdown` with none of the five lines: every `###` there is an aspect entry; shared notes (links to asset pages) go above the first one |

The wiki against the game (`cli/lib/lint-drift.mts`; `decision-superseded`, `asset-file-missing` and `tuning-unnamed` are
warnings while building and errors at Finishing, the rest always warnings). Managed blocks, `TODO(pixelriver)` lines and deprecated pages are not read.

| Rule | Fix |
|---|---|
| `code-path-missing` | A path under a project folder (`src/world/boneyard.ts`) that does not exist: write the file's real path; before the code exists write "Not built yet (planned: M<n>)" and name no files. A path its clause says is gone ("was deleted", "removed in M3", "retired", "formerly", "`a.ts` renamed to") is history and not checked |
| `tuning-drift` | A feel-table row (a table with a Value column under a Feel / Tuning heading, or a Parameter or Knob column) gives `NAME` another value than `NAME = v` / `NAME: v` / a knob's `NAME: { value: v }` in src/: write what the game uses. `A / B` rows and `X2 / X3` shorthands are read; ms vs s and % vs fraction count as equal |
| `decision-superseded` | A decision with `superseded_by:`, named by another's `supersedes:`, or saying "Superseded … by" about itself (not "[Old](…) is superseded by this decision"), is not `status: deprecated`: deprecate it and set `superseded_by:`; when only part was replaced, rewrite it to what still holds |
| `asset-file-missing` | An asset page's `pixelriver_files` lists files no longer in the project: `pixelriver wiki sync` drops those whose record is gone too (after `pixelriver provenance retire`); restore the others or delete their records |
| `tuning-unnamed` (an onboarded game: a warning at Finishing too) | Feel rows naming no constant or knob src/ defines: name the knob (its constant name or key path) as the row, or the row after the knob; a value that must stay a code constant: its constant name and "not a knob: <why>" on the row; a value the code does not hold: "not in code: <why>" on the row |
| `fact-duplicated` | One constant given a value on two pages: keep it on its home page (design/controls.md for controls) and link there; a value cell that only links gives no value |
| `rule-override` | Pixel-art trait: tech/stack.md, art/direction.md or a decision drops whole-number scaling ("fractional", "scaled to fit", "replaces the whole-number rule") without a footnote citing the user: restore the rule |
| `entity-stale` | A world/ or design/mechanics/ page last committed before the first src/ commit while a milestone is done: check it against the code and commit it |
| `learnings-empty` | Two milestones done and no `### <area>: <title>` entry in learnings.md: record the engine, tool and service traps that would bite another game; truly none: commit with `--no-learnings "<why>"` |
| `wiki-size` | Before any code, over about 100 KB of wiki markdown for a first playthrough of 10 min or less: write what the build needs now |

The PixelRiver Editor (`cli/lib/lint-editor.mts`; a game with the playtest kit, from M1's close: always warnings; `pixelriver
editor` prints what src/ declares; pixelriver-build references/pixelriver-editor.md §1).

| Rule | Fix |
|---|---|
| `editor-empty` | src/ declares nothing to the editor (no `defineKnobs`, no `defineEditor`): the play window shows a notice in Tweaks and no Play \| Edit. Declare at least the feel values as knobs (`pixelriver milestone close` refuses M1 without any) |
| `feel-not-knob` | A row of design/feel.md or design/controls.md names a constant defined outside every `defineKnobs` schema: make it a knob, read where it is used (a plain tuning file: `pixelriver editor knobs <file> --write`), or write "not a knob: <why>" on the row |

The owner's words and what agents read (`cli/lib/lint-knowledge.mts`; warnings while building, errors at Finishing, the two size rules always warnings). The hooks copy the
owner's answers and the messages that relay their words into `pixelriver/sources/brief.md` ("Answer <time>", "Relayed
<time> from <name>"); `pixelriver wiki unfiled` lists what is still unfiled, each with its command. What the owner wrote
while the questions of an asynchronous question tool were open is kept under "Reply while questions were open <time>": it
bears no decision until you file one from it (`pixelriver wiki decision … --at "<its time>"`), and it is no request.

| Rule | Fix |
|---|---|
| `decision-unfiled` | A brief.md block with the owner's words that no decision page cites: `pixelriver wiki decision "<what was decided>" --why "<why>" --at "<its time>" [--changes <page>]` (`--q <n>` for one question of an Answer block); when it decides nothing, `pixelriver wiki decision --at "<its time>" --na "<why>"`; when it asks for a change, `pixelriver wiki request --at "<its time>" --task "…"` |
| `agents-block-past-codex-limit` | (warning) The PixelRiver block in AGENTS.md ends past the 32,768 bytes Codex reads of the AGENTS.md files from the git root down: trim the rules above it, or raise `project_doc_max_bytes`; an `AGENTS.override.md` there hides it from Codex |
| `learnings-size` | (warning) learnings.md past 64 KB: merge entries about one gotcha, cut each to Symptom, Cause and Fix, delete those whose code is gone; read it through `pixelriver wiki brief <area>` |
| `bakeoff-open` | A bake-off whose review ran and that nobody picked (at Finishing: any bake-off not decided): `pixelriver bakeoff pick <aspect> <label> --by human --why "<the owner's words>"` once the owner chose (the message names the label a decision page or their words already name), else `pixelriver bakeoff review <aspect>`; one given up (made another way, never run): `pixelriver bakeoff drop <aspect> --why "<why>"` |

`pixelriver wiki gate` shows only the process rules (stage, budget, critic, done audit) from the same lint run.

## 7. Generated records: asset families and the final note

- `pixelriver wiki sync` gives shipped files with records that no page names one page per family, and lists
  the files themselves in its `pixelriver_files` (never their folder, which would claim every later file):
  a file named after an aspect (`hero-run.png`, aspect `hero`) goes to that aspect's page, a folder
  with its own name (`public/sfx/`) to that folder's page (also a sound named after a drawn aspect:
  `public/sfx/ui-click.mp3` with `ui` from `agent.code-2d`), and files in `public/` or `public/assets/`
  to a page per first word of their names (`backdrop-land.jpg`, `BackdropPort.jpg`: `assets/backdrop.md`).
  A later file of a family joins the page that already lists its kin, also after a `git mv` rename.
  `pixelriver wiki new assets/<name>.md` warns when such a page already lists files named like the new
  one: keep one page per family (rename the sync page with `git mv` rather than adding a second).
- `pixelriver wiki note final` drafts game.md's `## Final note`: the build time to `budget.doneAt` (to now
  while the clock runs) with the paused minutes by reason, what is in (milestones without their
  "(by H:MM)" labels), the known gaps (cut at word ends; the plan's own final-note, `stage=done` and
  done-audit tasks are not gaps), who ran each done-audit run (the auditor or the lead) with the auditor's own result
  line (its notes as they stood at its stop, which the SubagentStop hook keeps in `.pixelriver/audit/at-stop.jsonl`)
  and the spend total in cents. Edit it; after a reopen or a later
  `stage=done`, `--refresh-time` rewrites only the Build time line and keeps your edits. A note
  drafted before `stage=done` (first line "Not done yet (stage: …)") is replaced by the run at done.
- A halt left out of the clock is recorded with its reason: `pixelriver budget pause <minutes> --reason
  usage-window` (a usage-limit window) or a few words of your own; the note reports each ("108 min
  usage-window halt, 40 min network outage").
