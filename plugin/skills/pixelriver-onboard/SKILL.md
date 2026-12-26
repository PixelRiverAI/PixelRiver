---
name: pixelriver-onboard
description: Onboard an existing game project into PixelRiver. Surveys the code, docs, assets and git history, runs the game with pixelriver playtest, writes the wiki from cited evidence, and reports health, gaps and ranked next steps. Use when the pixelriver skill routes an existing project here, or when the user asks PixelRiver to look at, onboard, audit or take over an existing game codebase.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver onboarding

Read everything and play the build before you say a word about it. The survey, the wiki and the report are one turn;
your first question comes at the end of the report. When their message already named the work ("onboard it, then add a
boss fight"), report briefly and go on into it (art work: settle its approver first, section 5).

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## 1. Detect and initialize

Unless the `pixelriver` skill did it: `pixelriver detect --json`, then
`pixelriver init --mode existing --title "<the game's name>"` with the name from the README or manifest (`--engine <name>`
when one engine is clear). Init adds the PixelRiver block to `AGENTS.md`, and to `CLAUDE.md` if there is one.

## 2. Survey: evidence, not guesses

- **Docs and manifests:** README, docs/, design notes, AGENTS.md / CLAUDE.md, and the exact install, dev, build and test
  commands.
- **Structure:** the boot file, the main loop or scene list, a directory map two levels deep.
- **The game:** controls, enemies, levels, win and lose, scoring, saves; assets (counts, formats, style, placeholder
  shapes), screens, audio, effects.
- **History and debt:** the last twenty commits, recently changed files, `TODO` / `FIXME` / `HACK`, tests and how they run.
- **Asset records, after the survey:** `pixelriver audit receipts` lists the media with no record. What the owner tells you
  was made, record with its real tool and maker (`pixelriver made <file>… --tool <capability or words> --what "<words>"
  --by person|agent`); the rest `pixelriver made <file or folder>… --brought` (origin and licence not known). Never
  invent who made a file or how; ask about licences in the report.

## 3. Run it and look

- **Web projects:** install dependencies if `node_modules` is missing, then `pixelriver playtest .` (the production build;
  add `--keys "Enter,Space,ArrowRight"` or what starts and plays it). No build script, or it needs its dev server:
  `pixelriver playtest --cmd "<its dev command> -- --port <N>" --port <N> .` with N random in 5200-5899. Stop only the
  servers you started. Read `report.json` and **open every screenshot**: build failures, console errors, a blank canvas or
  dead input are health facts.
- **Other engines:** the engine's own headless check or build if its CLI is there; otherwise "not run: <reason>". Never ask
  the user to run it.
- **The editor** (a game with the playtest kit): `pixelriver editor`. Nothing declared, or tuning in plain constants, is a
  gap and a next step (`pixelriver editor knobs <file>`; `pixelriver guide pixelriver-editor`).

## 4. Write the wiki from evidence

`pixelriver-wiki` has the format. For every standard page in `pixelriver/wiki/`:

- Write what the evidence shows, with real commands, numbers from the code and palette hexes from the assets. Replace
  each `TODO(pixelriver)`; a page with none gets `status: stable`.
- **Cite sources.** Frontmatter `sources: [{ id: readme, resource: "../../README.md", title: "README" }]`, `resource`
  relative to the page (from `pixelriver/wiki/game.md` the repo root is `../../`, from `design/x.md` `../../../`), and a
  footnote on the claim: `Max run speed is 220 px/s.[^player]`.
- **Intent the code cannot show** (pillars, audience, tone, the look they want) goes under `## Open questions`, never
  invented. An inference says so ("inferred from `src/player.ts`"). Set no `verified` until they approve a read-back.
- A page with no subject yet says so ("No audio: no audio files or code found.") and asks for the direction.
- Pages for what the code defines (the player, each enemy, level or mechanic):
  `pixelriver wiki new <path> --type <Type> --title "<name>" --description "<one sentence>"`, linked from `game.md` or
  `design/progression.md`. No stubs.
- `plan.md`: the Goal is "agree the next work with the project owner"; your suggestions sit under Open questions until they
  choose.
- `pixelriver wiki index` → `pixelriver wiki lint` (fix every error) → `pixelriver wiki log "Onboarded existing project: <one
  line>" --kind Creation`.

## 5. Services: look after the survey, ask with the report

- Record the traits (`pixelriver project set traits=2d,pixel-art`; the words: `pixelriver guide services-exchange`), then
  `pixelriver services setup` (Codex: `services_status` with `setup: true`; it only reads).
- `tech/services.md` from evidence: services the code uses (SDK imports, API hosts, the names of env vars; never read
  `.env` files or key values) and what setup found.
- The report's last question carries one checklist from `checklist` (default "none for now: free sources and code"), one
  or two suggestions that fit a gap you found (why, cost, license) and, for art you will make or change, who approves it
  (`pixelriver guide services-exchange`).
- On the answer connect what they said yes to, one at a time, as `pixelriver-services` says; you never see, ask for or type
  a key.

## 6. Report, then ask what next

About 25 lines, opened by the effort and cost line (`pixelriver guide starter`):

- **What it is** and **how to run it** (commands that worked).
- **Health:** the build, console errors, what the screenshots show (paths), tests.
- **Gaps:** no audio, placeholder art, a plain look, no title or pause screen, bugs.
- **What PixelRiver set up:** the wiki, `.pixelriver/` (local only), the agents block, and what services are usable.
- **3-5 ranked suggestions,** a line each with why: severe bugs first, then what players would notice most, then features.
  Mark the one you would start with.
- Ask what to work on next (your first as the default) plus the services checklist and art approver: at most two
  questions. In plain text end your turn; a question tool waits as `pixelriver guide question-handoff` says.

## 7. After they choose

Record the choice as a decision, write `plan.md` milestones with criteria a player can see (a polish milestone when they
want it finished or polished), then `pixelriver project set stage=building` and build with `pixelriver-build`.

## Respect the existing project

Follow its conventions, style and structure; do not reformat, rename or reorganize what you need not touch; keep its
README and docs. Commit only if the project already uses git, staging only the files you created or changed
(`git add pixelriver <each other file>`), never `git add -A` over the user's uncommitted work. If a commit fails (no git
identity), skip it and say so; never change git config.
