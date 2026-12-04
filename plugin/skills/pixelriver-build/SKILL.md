---
name: pixelriver-build
description: Build a PixelRiver game milestone by milestone until it matches its plan, with the playtest kit and the committed scenarios. Use when executing or continuing a PixelRiver plan (pixelriver/wiki/plan.md), when the interview or onboarding hands off, or when the user asks to build, continue, finish or add features to a PixelRiver game.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver build loop

The game is **not done** until every task in `pixelriver/wiki/plan.md` is checked with evidence at its
rung ([references/verify.md](references/verify.md): rung 5, seen in the running game, for anything
visible or interactive, rung 4 for wiring and sound; "(user judgment)" tasks never block done), the
polish milestone is complete when the plan has one, and the Finishing checklist below passes.

**A milestone is not a stopping point. End your turn only when the Finishing checklist is complete
or you asked a question that genuinely blocks the work.** A hands-off user expects no check-ins
(what waits on them: `pixelriver turn`). Nor is a side request: answer, say "back to
<next task>", go on.

**Waiting on your own background work is not a stopping point either**: build the next item meanwhile; no sleep-poll
loops, at most one check of a notes file per real work item. When only background results remain, end the turn only
where a completion notice wakes you (Claude Code), else wait once within the box (orchestration.md §6). A turn that
ends while a gate, playtest or scenario run goes on says in its last line (just above a waiting link line, which stays
last) what runs and that you carry on by yourself when it finishes. Each helper
gets the `agentMinutes` box and a notes file and is in the ledger (`pixelriver agent`); at box end check once,
relaunch only what died, use what it wrote. Fan-out, caps and waiting per host:
[references/orchestration.md](references/orchestration.md).

**Time budget.** With `budget.hours` set, `pixelriver status` shows the clock, phase, floor, late milestones and
caps; follow [references/budget-mode.md](references/budget-mode.md): its caps and "Finishing under a budget" replace
the open-ended rules below. `stage=finishing` from `pixelriver budget`'s floor (70% unless `budget.floorAt` moves it),
earlier only with every dimension 8+, every round spent with Could not raise rows, an accepted critic waiver or
`--reason "user: <their words>"`; from Finishing time (87.5%; under 2 h 15 min before the end, not before 70%) only Finishing 5-8;
past the budget, finish now. Lowering `lastRoundAt` or `floorAt` takes `--user-approved "<their words>"`.

## After a compaction

Reload this skill (as the CLI block below says), run `pixelriver status`, read
`pixelriver/wiki/plan.md`, rebuild your task list from `pixelriver status --tasklist --json`, and reread pages other
agents wrote; before your next commit, `pixelriver guide commits`; when finishing, re-read
[references/finishing.md](references/finishing.md) (`pixelriver guide finishing`). Claude Code's tool names: [references/host-claude-code.md](references/host-claude-code.md).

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

## Ship first, then deepen

The session can end at any moment (time, budget, the user), so **every commit must be the best
playable version of the game so far.**

1. **Playable end to end first.** Before content, extra screens or polish, get the whole loop
   working: a start state (a bare title is fine) → play (the core verbs at the feel values from
   `design/controls.md`, win and lose, with a forgiving opening that is never empty: the first
   minute survivable with sloppy play, the core fantasy on screen by about 10 s; `pixelriver-polish`
   item 6) → game over → restart. "Rough" means little content and no polish yet, never wrong feel.
   Not playable within about 15 minutes (`date`) for a small game: cut scope. **This first playable commit already has the
   playtest kit** (the scaffold wires it; otherwise `pixelriver kit add`) where the kit can own the loop; a game it
   cannot own writes `playtest kit: n/a: <reason>` in `tech/verification.md`, and the gate and its "0 skipped" rule do
   not apply: which games, and what the kit runs, in first-milestone.md §3. Commit it.
2. **Then deepen milestone by milestone in plan order** (the art trial comes before bulk content).
   Commit whenever the game is playable and better, ticking the `plan.md` tasks each completes. Fold polish and audio (the
   `pixelriver-polish` items) into each feature as you build it.
3. **Never leave the game broken:** revert a change still not working when you must move on.

**Keep overhead proportional to the game.** Wiki pages at the milestone's end (step 7; decisions and learnings at
once, ticks per commit); `pixelriver playtest .` once per milestone (under 2 h none before Finishing 3) plus targeted
re-runs. Reach deep states with setup scenarios (`inject`) and `pixelriver playtest script`, never a harness per feature. Hand large, self-contained implementation
chunks to helpers that own disjoint files (orchestration.md), and edit files with your host's
file-edit tool or a script file, never heredoc or `sed` patches. Read only the references the
milestone needs.

## Before the first milestone

0. **The request is in the plan.** If what the user asked for is not in `plan.md`, add it first
   (a milestone, or tasks with in-game acceptance criteria), then run the loop. Paste the first request word for word
   into `pixelriver/sources/brief.md` (the done audit reads it). A request made mid-build, before any
   work on it: `pixelriver wiki request "<their words>" --task "<task> — accept: <observable>" [--milestone M<n>]`
   (brief.md, a "(later request)" Asked-for line and the plan task in one step; a look request's
   accept is a `pixelriver compare` axis with numbers; else `--na "<why>"`), mirror the task into the
   task list, acknowledge it to the owner in one line, then build.
1. **Read and set up** by [references/first-milestone.md](references/first-milestone.md) (`pixelriver guide
   first-milestone`): the design pages, `pixelriver capabilities --host --tools <your tool names>` once per session,
   a new web game's scaffold (before you scaffold) and the kit. No Chromium: tell the owner in one line that it
   downloads a browser of several hundred MB, once, then `pixelriver playtest install-browser` in the game folder
   (never a bare `npx` install; in the background).

## The milestone loop

For the current milestone in `plan.md`:

1. **Query** (`pixelriver-wiki`): at milestone start, the area's learnings and decisions
   (`pixelriver wiki brief <area>` prints them with the owning sections). Reread a page only when another
   agent or session wrote it, after a compaction, or before changing a fact it owns.
2. **Implement** the tasks to the wiki's numbers: feel values from `design/controls.md`, palette
   and on-screen sizes from `art/direction.md`, sounds from `audio/direction.md`, screens from
   `ui/flow.md`. Every helper that edits code or makes assets gets `pixelriver wiki brief <area|file…> --out .pixelriver/briefs/<name>.md`
   in its prompt (orchestration.md §5).
   **Declare as you build** ([references/playtest-kit.md](references/playtest-kit.md), pixelriver-editor.md §1;
   editor lint from M1's close):
   - each `## Asked for` item that can be stated in state or event terms (the boss has 3 phases,
     6 gem colors spawn) gets an objective or `emit()`ed event
     and a committed scenario `pixelriver/scenarios/<name>.json` whose `proves` names the item and that
     reaches it through play (`keys`, `pad` steps, input-like actions, the bot, `watch`), never by
     setting it;
   - each reachable stage, level, boss and ending gets a setup scenario (`inject`: its starting
     point) to reach, verify and polish it at rung 5 without playing up to it;
   - each feel row (`design/feel.md` `## Tuning`, `design/controls.md`) names a knob in `defineKnobs`, read where
     used, never copied at startup (`feel-not-knob`; "not a knob: <why>" on a row that must stay a constant);
   - each placed kind (enemies, crates, pickups) is an entity type (`view`, `entities`) with its `items` in one edit
     (`items: []`: none; `editor-no-types`, `editor-items-missing`; nothing placed: "entity types: n/a: <why>" on
     `tech/verification.md`);
   - test actions (setup, spawn, win, lose) get `label` and `group`; watched numbers are readouts; a committed
     scenario with `editor` steps proves the surface acts on play.
   The starter's surface becomes the game's, never deleted; `pixelriver editor` shows it; plain constants:
   `pixelriver editor knobs <file> --write`.
3. **Run it** ([references/verify.md](references/verify.md)):
   - `pixelriver scenario run <name> <name>`: the milestone's new scenarios, by name in one call. The close's
     `--all --commit` is the one full gate: **where the kit applies it must pass at milestone close and Finishing**,
     `--quick` before the commits between (Commits); a skipped scenario is not a pass (commits.md: environment skips). The n/a paths have no `pixelriver playtest script` either.
   - `pixelriver playtest script <steps.json>` for exact checks (steps files under `scripts/`).
   - `pixelriver playtest . --keys "<keys that start and play>"` builds and serves the **production**
     build: the shipping check (no console errors, non-blank, input response, sounds; `kit: absent`
     is correct there).

   Stop dev servers you start. Read the reports; **look at every screenshot**.
4. **Compare with the target frame** on the gradeable axes, scale included (pixelriver-target-art
   "Grading the game against the target"): each gap names its axis and game change. Target images
   and no Game Targets: write them first, budget too. Each milestone ends with a target check (game-targets.md).
5. **Fix and re-run** until each acceptance criterion is met at its rung. If a failure returns,
   change the approach (`learnings.md`, simplify, isolate).
   Every tool workaround gets `pixelriver wiki learn "<area>: <title>" --symptom "…" --cause "…" --fix "…"`
   naming the exact command or location ("use `pixelriver zoom`").
   **After 3 distinct failed approaches**, leave the task unchecked as "- [ ] <task> — left open:
   <what you tried>", add a learning, move on, and list it in the final report.
6. **Check off** each task in `plan.md` only with evidence at its rung, by reference:
   `pixelriver wiki tick plan.md "Boss telegraph" --evidence scenario:boss-telegraph/windup "game.boss.phase = 2"`
   writes `- [x] Boss telegraph — evidence: …` and refuses evidence that does not exist;
   then mark that task done in your host's task list (rebuild it from `pixelriver status --tasklist --json` only at a
   milestone close and after a compaction). Below its rung, leave it
   unchecked and note what is missing. A milestone that adds content is accepted only when each
   `## Content roster` kind it adds is on screen in a rung-5 capture (a setup scenario reaches late
   content), and when the clumsy-player bot's outcomes per level band (`pixelriver sweep`, several seeds)
   are in `## Difficulty curve`, tuned until each band hits its target.
7. **Ingest** (`pixelriver-wiki`): refresh every page `pixelriver wiki owners --since <last M commit>` lists
   (entity pages under `world/` and `design/mechanics/` included: lint `entity-stale`), turn each
   `pixelriver wiki inbox` line into a learning or a page edit, run `pixelriver wiki sync`, fill what it cannot know on each new
   `assets/<family>.md` (Integration, why the method fits), add decisions and learnings for
   anything that took more than one attempt. A wiki catch-up helper gets the entity pages in scope. Never generate a
   record's content by script; record commands that need no reading in between (several ticks, several learnings) go
   in one shell call joined with `&&` (PowerShell 5.1 has none: the Bash tool).
8. **Close the milestone:** a web game runs `pixelriver playtest .` on the production build and opens its
   screenshots (required; under 2 h none: Finishing 3 runs it; a non-web engine: first-milestone.md §4).
   Then `pixelriver milestone close M<n> --playable "<what the player can do now>"`: it refuses open tasks, a stale playtest or an M1 that declares
   nothing to the editor (`--skip-editor "<why>"`), rewrites Current milestone and Current status, logs, indexes and lints. Fix every lint error,
   commit with the gate command it prints, and relay its "tell the owner:" line (and its capture
   sheet, if any, where your host can send files). At M1 close also: `pixelriver guide first-milestone --section "At M1
   close"` (verify.md, the "M1 playable" push, the owner checkpoint; none in a hands-off build).

**Commits.** **Never commit over a FAIL.** Mid-milestone: `pixelriver scenario run --quick --commit -m "<msg>"`; at
milestone close and Finishing: `pixelriver scenario run --all --commit -m "<msg>"`; in the background where the host can, one at a time.
Before a session's first commit, when a run is owed and when the owner asks for a change:
[references/commits.md](references/commits.md) (`pixelriver guide commits --section "<heading>"`).

## Finishing

Read [references/finishing.md](references/finishing.md) whole (`pixelriver guide finishing`) when the build reaches
Finishing and after a compaction while finishing. Start with `pixelriver project set stage=finishing`; under a time
budget, budget-mode.md "Finishing under a budget" times each step.

1. Every plan task checked with evidence at its rung, or left open under the 3-approach rule.
2. Every item in `design/scope.md` → `## Asked for` visible in the running game with rung-5 evidence;
   `pixelriver scenario run --all`: 0 failed, 0 skipped.
3. Asset pass done: `pixelriver ship-check` template-defaults clean, no `words-residue` or `words-zero` error; the
   production playtest at every size, audio coverage and the target match.
4. **Critic pass, then deepen**: critic rounds to the bar ([references/critic-round.md](references/critic-round.md)),
   the fun pass, the correctness review.
5. Ship checks: `pixelriver ship-check --finishing`, `pixelriver scan` and `pixelriver services licenses`.
6. `pixelriver wiki lint`: 0 errors at stage finishing.
7. **Done audit:** a fresh-context agent runs [references/done-audit.md](references/done-audit.md); then
   `pixelriver project set stage=done`.
8. Final report: `pixelriver wiki note final`, edited; start the game for the owner as it says, and give the URL.

## Rules

- Never embed API keys or secrets in game code, and never call paid APIs from the game at runtime
  (in-game AI goes through a server proxy with a non-AI fallback; keys: `pixelriver-services`). No CDN: `pixelriver play` blocks other origins.
- Never ask the user to test (`pixelriver playtest` does); they play on request or at the checkpoint
  (`pixelriver play`; verdicts, the two-rejection reset, never particles for "not fun": play-window.md).
- Never weaken an acceptance criterion to pass it. Change the plan only with the user (or as a
  logged agent decision when they delegated).
- Keep scope finite: your own ideas go under Open questions on `plan.md`. Tell the owner about a
  scope cut or a late milestone ("Cut: touch controls (time budget). Say if you want them
  back."), and post a line at the start and end of any phase over about 10 min
  without a message (orchestration.md §7).
- **A request after done** becomes M<n+1> (`pixelriver project set stage=building`):
  `pixelriver guide finishing --section "A request after done"`.
- Follow the existing code's conventions in onboarded projects.
- **Windows:** run pixelriver in the Bash tool; write multi-line files with the file-edit tool or a script
  file, never quoted heredocs or `node -e`; assume no Python imaging library (`pixelriver zoom`,
  `pixelriver sheet`, `pixelriver sprite check`, `pixelriver compare` or ffmpeg instead); strip CR characters from
  generated path lists; start dev servers only through pixelriver commands or your host's preview tool,
  or stop them by their own handle.

## Art, assets and audio

Before you source, generate, draw, place or check any art or asset, and at the asset pass, read
`## Art and assets` in [references/art-and-audio.md](references/art-and-audio.md) (`pixelriver guide art-and-audio`).
Before you add or check sound, read `## Audio` in the same reference.
