---
name: pixelriver-onboard
description: Onboard an existing game project into PixelRiver. Surveys the code, docs, assets and git history, runs the game with pixelriver playtest, writes the wiki from cited evidence, and reports health, gaps and ranked next steps. Use when the pixelriver skill routes an existing project here, or when the user asks PixelRiver to look at, onboard, audit or take over an existing game codebase.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver onboarding

Be the teammate who read everything and played the build before saying a word. Do the whole
survey, the wiki write-up and the report **in one turn**; your first question to the user comes
at the end of the report. If their message already named the work ("onboard it, then add a boss
fight"), report briefly and carry straight on into that work.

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

## 1. Detect and initialize

If the `pixelriver` skill has not already done it: `pixelriver detect --json`, then
`pixelriver init --mode existing --title "<the game's name>"` with the name from the README, package.json
or project file (`--engine <name>` when one engine is clear). Init adds the PixelRiver block to
`AGENTS.md`, and to `CLAUDE.md` if one exists. Then
`pixelriver capabilities --host --tools <your tool names, comma-separated> --json` (the host profile).

## 2. Survey: evidence, not guesses

Work through all of it; skim large files, read the important ones:

- **Docs** (README, docs/, design notes, CHANGELOG, AGENTS.md / CLAUDE.md) and **manifests**
  (package.json, project.godot, Unity ProjectSettings, Cargo.toml…: the exact install, dev, build
  and test commands).
- **Structure:** the boot file, main loop or scene list, state machine; a directory map two levels
  deep (skip node_modules, dist, build).
- **Gameplay** (controls, enemies, levels, win/lose, scoring, saves) and **presentation** (asset
  counts, formats, style, placeholder shapes; UI screens; audio code; effects).
- **History and debt:** `git log --oneline -20`, the most recently changed files, `TODO` /
  `FIXME` / `HACK` comments, tests and how they run.

## 3. Run it and look

- **Web projects:** install dependencies if `node_modules` is missing, then `pixelriver playtest .`
  (the production build, served and cleaned up; add `--keys "Enter,Space,ArrowRight"`
  or what starts and plays it). No build script, or you need its dev server:
  `pixelriver playtest --cmd "<its dev command> -- --port <N>" --port <N> .` with N random in 5200-5899
  (stop any server you start yourself). Read `report.json` and **open every screenshot**. Build
  failures, console errors, a blank canvas or dead input are health facts.
- **Other engines:** run the engine's own headless check or build if its CLI is available;
  otherwise record "not run: <reason>". Never ask the user to run it.
- **The editor** (with the playtest kit): `pixelriver editor`. Nothing declared, or plain-constant tuning, is a gap
  and a next step (`pixelriver editor knobs <file>`, entity types: `pixelriver-build` references/pixelriver-editor.md §1).

## 4. Write the wiki from evidence

Follow `pixelriver-wiki` for format. For every standard page in `pixelriver/wiki/`:

- Write what the evidence shows, concretely (real commands, numbers from the code, palette hexes
  sampled from assets or styles, the screen list).
- **Cite sources.** In frontmatter, `sources: [{ id: readme, resource: "../../README.md", title: "README" }]`
  with `resource` relative to the page (from `pixelriver/wiki/game.md` the repo root is `../../`; from
  `pixelriver/wiki/design/x.md` it is `../../../`). Footnote claims: `Max run speed is 220 px/s.[^player]`.
- **Design intent the code cannot show** (pillars, audience, tone, intended scope, the look they
  want) goes under `## Open questions`, never invented. Say "inferred from `src/player.ts`" for
  inferences. Set no `verified` until the user approves a read-back.
- A page with no subject yet still tells the truth ("No audio: no audio files or audio code
  found.") plus an open question about the intended direction.
- Fill `tech/stack.md` (commands, architecture map) and `tech/verification.md` (how you ran it,
  what worked, scenarios) completely.
- Entity pages (player, each enemy type, level or mechanic the code defines):
  `pixelriver wiki new <path> --type <Type> --title "<name>" --description "<one sentence>"`, linked
  from `game.md` or `design/progression.md`. Map the game; no stubs.
- `plan.md`: the Goal is "agree the next work with the project owner", your suggestions under Open
  questions until they choose. Replace every `TODO(pixelriver)`; `status: stable` on pages with none.
- `pixelriver wiki index` → `pixelriver wiki lint` (fix every error) → `pixelriver wiki log "Onboarded existing project: <one line>" --kind Creation`.

## 5. Services: look after the survey, ask with the report

Follow the setup conversation in `pixelriver-services` (Setting up services):

- Record the traits the survey showed (`pixelriver project set traits=2d,pixel-art`; vocabulary:
  `pixelriver guide services-exchange`), then `pixelriver services setup` (under Codex `services_status` with
  `setup: true`; it only reads).
- `tech/services.md` from evidence: services the code already uses (SDK imports, API hosts, the
  env var names its config expects; never read `.env` files or key values) and what setup found.
- The report's closing question carries ONE checklist from `checklist` (default "none for now:
  free sources and code") and, when they fit a gap you found, the 1-2 `suggest`ions with why, cost
  and license.
- On the answer, connect what they said yes to, one at a time, record it, then start the work
  they chose. You never see, ask for or type a key:
  - Claude Code or Copilot: you run `pixelriver keys add <name>` (the user pastes the key on
    the page), then `pixelriver keys wait <name>`;
  - Codex on Windows, for an approved card: `keys_add` opens the page itself, then `keys_wait`;
  - Codex on macOS or Linux, for a card the user has not approved, or whenever `keys_add` answers
    `needs-user`: relay the absolute command it returns exactly (the user runs it in a terminal
    outside Codex), then `keys_wait`;
  - an app detection missed: `pixelriver services app-path`;
  - an MCP server on Copilot: PixelRiver cannot register it there; show the exact entry to add
    by hand (`pixelriver-services` references/setup.md §3), or say there is none.

## 6. Report, then ask what next

About 25 lines. Open with the effort line, the workflows line (a cost notice, or the consent
clause below) and, when they started without it, the starter, all from the host profile as
`pixelriver-new-game` references/starter.md words them. Then:

- **What it is** (one or two sentences, the engine/stack) and **how to run it** (commands that
  worked).
- **Health:** build result, console/page errors, what the screenshots show (paths), tests.
- **Notable gaps:** e.g. no audio, placeholder art, no title or pause screen, no editor surface, bugs, TODOs.
- **What PixelRiver set up:** the wiki (page count), `.pixelriver/` (local only), the agents block.
- **Services:** what is usable already, in one line (section 5).
- **3-5 ranked suggestions**, one line each with why: severe bugs first, then the polish with the
  biggest player impact, then the next features. Mark the one you would start with.
- Ask what to work on next (your #1 as the default; where workflows need opt-in, with the consent
  clause) plus the services checklist: at most 2 questions. End your turn.

## 7. After they choose

Record the choice as a decision and any workflows answer (as starter.md says), write `plan.md`
milestones with in-game acceptance criteria (a polish milestone if they want it finished or
polished), mirror `pixelriver status --tasklist --json` into your host's task list when the profile
names one, then `pixelriver project set stage=building` and build with `pixelriver-build`.

## Respect the existing project

Follow its conventions, style and structure; do not reformat, rename or reorganize what you did
not need to touch; keep its README and docs (the wiki links to them). Commit only if the project
already uses git, staging only the files you created or changed (`git add pixelriver <each other file
you created or changed>`, e.g. AGENTS.md), never `git add -A` over the user's uncommitted work. If
a commit fails (e.g. no git identity), skip it and say so; never change git config.
