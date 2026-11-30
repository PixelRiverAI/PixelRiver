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

**Waiting on your own background work is not a stopping point either** (a workflow, helper or
background command): build the next item meanwhile; no sleep-polls or foreground
`until …; do sleep …; done` loops, at most one check of a notes file per real work item. When
only background results remain, end the turn only where a completion notice wakes you (Claude
Code), else wait once within the box (orchestration.md §6). Each helper gets the `agentMinutes`
box and a notes file and is in the ledger (`pixelriver agent`); at box end check once, relaunch
only what died, use what it wrote. Fan-out, caps and waiting per host:
[references/orchestration.md](references/orchestration.md).

**Time budget.** With `budget.hours` set, `pixelriver status` shows the clock, phase, floor,
late milestones and caps; check it at each milestone close and follow
[references/budget-mode.md](references/budget-mode.md): its caps and
its "Finishing under a budget" list replace the open-ended rules below. After content: critic
rounds (the last in its window); `stage=finishing` from the quality floor (70%), earlier only if
the last round has every dimension 8+ or the user asks (`--reason "user: <their words>"`); at 87.5%
only Finishing 5-8 are left; past the budget, finish now. Lowering `lastRoundAt` or `floorAt`
takes `--user-approved "<their words>"`.

## Ship first, then deepen

The session can end at any moment (time, budget, the user), so **every commit must be the best
playable version of the game so far.**

1. **Playable end to end first.** Before content, extra screens or polish, get the whole loop
   working: a start state (a bare title is fine) → play (the core verbs at the feel values from
   `design/controls.md`, win and lose, with a forgiving opening that is never empty: the first
   minute survivable with sloppy play, the core fantasy on screen by about 10 s; `pixelriver-polish`
   item 6) → game over → restart. "Rough" means little content and no polish yet, never wrong feel.
   Not playable within about 15 minutes (`date`) for a small game: cut scope. **This first playable commit already has the
   playtest kit** (the scaffold wires it; otherwise `pixelriver kit add`): the loop runs through
   `startLoop`/`startPhaser`, gameplay randomness through its `random()`, game timers through
   `now()`, `definePlaytest` declares the state, the win/lose objectives and `emit()` marks game
   events ([references/playtest-kit.md](references/playtest-kit.md)). **The kit and its scenario
   gate are required for a Vite game whose loop the kit can own through its phaser, three or
   canvas binding (the phaser/three/canvas starters, or a hand-rolled Vite game with its own rAF
   loop); Babylon Lite games (the `babylon` starter) are `playtest kit: n/a (no binding yet)` and use `pixelriver playtest`;
   for anything else write `playtest kit: n/a: <reason>` in `tech/verification.md` and use
   `pixelriver playtest` plus ad-hoc scripts as evidence: the gate and its "0 skipped" rule do not
   apply.** Commit it.
2. **Then deepen milestone by milestone in plan order** (the art trial comes before bulk content).
   Commit whenever the game is playable and better, ticking the `plan.md` tasks each completes. Fold polish and audio (the
   `pixelriver-polish` items) into each feature as you build it.
3. **Never leave the game broken:** revert a change still not working when you must move on.

**Keep overhead proportional to the game.** Write wiki pages once, at the milestone's end (step 7;
decisions and learnings at once, `plan.md` ticks per commit). Run `pixelriver playtest .`
once per milestone plus targeted re-runs. Reach deep states with setup scenarios (`inject`) and
`pixelriver playtest script`, never a harness per feature. Hand large, self-contained implementation
chunks to helpers that own disjoint files (orchestration.md), and edit files with your host's
file-edit tool or a script file, never heredoc or `sed` patches. Read only the references the
milestone needs.

## Calling the PixelRiver CLI

Run `pixelriver <command>` (`--json` when you parse the output; on Windows the Bash tool has it on PATH where
PowerShell may not). Where `pixelriver` is not found, run the stable
launcher: in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>`; in PowerShell, which
reads that `${...}` as empty, the path the session-start hook's `PixelRiver CLI:` line prints (before the first command,
`node "<this skill's folder>/../../cli/pixelriver.mjs"`).
Subagent prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path.
Load sibling skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>;
Copilot or VS Code: its skill tool or /pixelriver:<name>); only a host with none reads `<this skill's folder>/../<name>/SKILL.md`.
`pixelriver guide <name>` prints a skill's reference (no name lists them); prompts name that command, never a path into the plugin.

## After a compaction

Reload this skill the same way, run `pixelriver status`, read `pixelriver/wiki/plan.md`, rebuild your task list from
`pixelriver status --tasklist --json`, and reread pages other agents wrote; when finishing, re-read Finishing below.
Claude Code's tool names: [references/host-claude-code.md](references/host-claude-code.md).

## Before the first milestone

0. **The request is in the plan.** If what the user asked for is not in `plan.md`, add it first
   (a milestone, or tasks with in-game acceptance criteria), then run the loop. Paste the first request word for word
   into `pixelriver/sources/brief.md` (the done audit reads it). A request made mid-build, before any
   work on it: `pixelriver wiki request "<their words>" --task "<task> — accept: <observable>" [--milestone M<n>]`
   (brief.md, a "(later request)" Asked-for line and the plan task in one step; a look request's
   accept is a `pixelriver compare` axis with numbers; else `--na "<why>"`), mirror the task into the
   task list, acknowledge it to the owner in one line, then build.
1. Read `game.md`, `plan.md`, `tech/stack.md`, `design/controls.md`, `art/direction.md`,
   `audio/direction.md`, `ui/flow.md` and `design/feel.md` (none yet: agree one with the owner,
   `pixelriver feel init --preset <id>`), and open the target frames in `pixelriver/wiki/art/targets/`.
   Once per session run `pixelriver capabilities --host --tools <your tool names>` and follow
   orchestration.md (fan-out, cost notice, task list).
2. New web games whose `tech/stack.md` says phaser, three, canvas or babylon: **run
   `pixelriver scaffold <stack> --orientation <landscape|portrait|any> [--pixel-art]`** (from the design's
   camera and the pixel-art trait), `npm install`, then the newest stable TypeScript (the template
   does not pin it): `npm view typescript dist-tags.latest` (never a remembered, beta, rc or next
   version), `npm install -D --save-exact typescript@<it>`, `npx tsc -v`. Use `babylon` (Babylon.js
   Lite + Havok) only when the user explicitly names Babylon, Babylon.js, Babylon Lite or Havok,
   never on your own for physics-heavy 3D: it is WebGPU only, so players need a WebGPU browser;
   `three` stays the default 3D starter. No template for the named stack, a non-web engine or an
   existing project: [references/web-setup.md](references/web-setup.md) §4. Web game source is
   TypeScript (Vite + TS, `strict`), never plain `.js` unless the user asked for one
   plain HTML/JS file (an `## Asked for` item). The starter ships the screens, audio, juice, phone
   scaling, a rotate card that pauses play (`VIEW.orientation`), 1-3 touch buttons and
   `touchInsets()`, pad hints and `action2`, banner timers on game time, `formatNumber()` and the
   playtest kit: use them, never hand-build them, and keep web-setup.md §3-4's
   wiring. It is **plain grey on purpose**: make it this game's before M1 closes (web-setup.md §2;
   `pixelriver ship-check` fails on template defaults and on an action with no pad button or touch
   control). No Chromium (`pixelriver capabilities`): `pixelriver playtest install-browser` in the
   game folder (never a bare `npx` install; ~150 MB the first time: run it in the background). Fill its Credits screen's `CREDITS` (`src/core/constants.ts`) and keep the PixelRiver badge last. Production builds hold
   no kit and name PixelRiver only in that credit: name keys, globals, CSS classes and folders after the game. Record the port, commands and architecture map in `tech/stack.md`.

## The milestone loop

For the current milestone in `plan.md`:

1. **Query** (`pixelriver-wiki`): at milestone start, the area's learnings and decisions
   (`pixelriver wiki brief <area>` prints them with the owning sections). Reread a page only when another
   agent or session wrote it, after a compaction, or before changing a fact it owns.
2. **Implement** the tasks to the wiki's numbers: feel values from `design/controls.md`, palette
   and on-screen sizes from `art/direction.md`, sounds from `audio/direction.md`, screens from
   `ui/flow.md`. Every helper that edits code or makes assets gets `pixelriver wiki brief <area|file…> --out .pixelriver/briefs/<name>.md`
   in its prompt (orchestration.md §5).
   **Declare as you build** (`definePlaytest`, `defineKnobs`: [references/playtest-kit.md](references/playtest-kit.md), pixelriver-editor.md):
   - each `## Asked for` item that can be stated in state or event terms (the boss has 3 phases,
     6 gem colors spawn) gets an objective or `emit()`ed event
     and a committed scenario `pixelriver/scenarios/<name>.json` whose `proves` names the item and that
     reaches it through play (`keys`, `pad` steps, input-like actions, the bot, `watch`), never by
     setting it;
   - each reachable stage, level, boss and ending gets a setup scenario (`inject`: its starting
     point) to reach, verify and polish it at rung 5 without playing up to it;
   - an entity type gets its `items` (what the owner can do to one of them, as verbs: at most six)
     in the edit that adds the type; a type added without them is finished only when you have asked
     yourself what the owner would want to do to it and the answer was "nothing".
3. **Run it** ([references/verify.md](references/verify.md)):
   - `pixelriver scenario run --all` (a dev server it starts and stops): every committed scenario on a
     fresh seeded game. **Where the kit applies, the full gate must pass at milestone close and
     Finishing**, `--quick` before the commits between (Commits); a skipped scenario is not a pass (see
     Commits for environment skips). The n/a paths have no `pixelriver playtest script` either.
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
6. **Check off** each task in `plan.md` only with evidence at its rung, by reference (it never goes
   stale): `pixelriver wiki tick plan.md "Boss telegraph" --evidence scenario:boss-telegraph/windup "game.boss.phase = 2"`
   writes `- [x] Boss telegraph — evidence: …` and refuses evidence that does not exist
   (`scenario:<name>` is its newest passing run, `capture:<name>` the newest such capture);
   then update the task list from `pixelriver status --tasklist --json`. Below its rung, leave it
   unchecked and note what is missing. A milestone that adds content is accepted only when each
   `## Content roster` kind it adds is on screen in a rung-5 capture (a setup scenario reaches late
   content), and when the clumsy-player bot's outcomes per level band (`pixelriver sweep`, several seeds)
   are in `## Difficulty curve`, tuned until each band hits its target.
7. **Ingest** (`pixelriver-wiki`): refresh every page `pixelriver wiki owners --since <last M commit>` lists
   (entity pages under `world/` and `design/mechanics/` included: lint `entity-stale`), turn each
   `pixelriver wiki inbox` line into a learning or a page edit, run `pixelriver wiki sync` (scenario table,
   asset pages, provenance prompts, stamps), fill what it cannot know on each new
   `assets/<family>.md` (Integration, why the method fits), add decisions and learnings for
   anything that took more than one attempt. A wiki catch-up helper gets the entity pages in scope.
   Never hand-maintain or script these records.
8. **Close the milestone:** a web game runs `pixelriver playtest .` on the production build and opens its
   screenshots (required; `pixelriver playtest script` does not count). A non-web engine (no web build for
   `pixelriver playtest`) runs its own production build and a capture of it instead and says so in the
   log line. Then `pixelriver milestone close M<n> --playable "<what the player can do now>"`
   (`--skip-playtest "<why>"` for the non-web case): it refuses open tasks or a stale playtest,
   rewrites Current milestone and Current status, logs, indexes and lints. Fix every lint error,
   commit with the gate command it prints, and relay its "tell the owner:" line (with the capture
   sheet where your host can send files). At M1 close also read references/verify.md, push "M1
   playable" with the URL where a push tool is listed, offer to start the game for the owner, and
   run the owner checkpoint (`pixelriver play --checkpoint core-loop`): code goes on; only bulk art waits.
   Never in a hands-off build: it has no owner, so plan no checkpoint task (the feel contract and the
   bot runs stand in; references/play-window.md).

**Commits.** Where the kit applies, a scenario gate passes first (fix the game; change
a scenario only when the design changed on purpose, never to get green; wiki-only commits run
`--changed` alone); a
game on an n/a path commits on its `pixelriver playtest` evidence instead. **Never commit over a FAIL.**
Mid-milestone, commit through the quick gate: `pixelriver scenario run --quick --commit -m "<msg>"` (what the change
reaches plus the smoke set, one size each, within 90 s; the rest is owed). At milestone close and Finishing, commit
through the full gate: `pixelriver scenario run --all --commit -m "<msg>"`. Each commits what is staged only when
green (never `… | tail && git commit`, which commits over a FAIL). Run gates in the background where the host can
(Claude Code: run_in_background); never start a second, except a quick run: it pre-empts an owed run or your own
older quick run.
An `[environment]` SKIP (no Chromium, port taken) may commit with `gate skipped: <reason>` in its
message, fixed by the milestone close. The gate also holds the
wiki: a page owning a staged file unchanged since the last `M<n>` commit, and an empty
`learnings.md` from M2 on, warn while building and refuse at Finishing. Update and stage it; only
when nothing became untrue pass `--wiki-unchanged "<page|all>: <why>"` (`--no-learnings "<why>"`). A game you ran git init for:
`git add -A`, message `M<n>: <player-facing outcome>`. Another project: commit only if it uses git,
and only your files (`git add <paths>`), never the user's other work. No git identity: skip the
commit, say so; never change git config.

**Pay what is owed:** start `pixelriver scenario run --changed` in the background when the quick check or the status
line says it is due, or when the owner pauses. Owed is every scenario not green on the current inputs, failures
included, and all of them before the first green `--all`, so it can be due with no quick commit. A run a quick check
pre-empted exits 1 with `gate-preempted`: not failed; run it again later.

**Size every change the owner asks for** (the quick check says which it found and why; `--as tune|change` overrides):
- **Tune** (only values: a knob, a constant's literal, a colour, a timing, a volume): show first (at Finishing the full
  gate runs first, as for **Wide**). Edit, tell the owner
  "Done: <what> <old> → <new>. Reload to try it; checks are running and I'll tell you if anything breaks.", run the
  quick check in the background (no background tool: in the foreground) and speak again only if it fails: "Heads up:
  <the change> broke <what> (<scenario>). Fixing it now." File it (no plan task):
  `pixelriver wiki request --at "<time>" --tune "<what> <old> → <new>"`.
- **Change** (new or changed logic): the quick check first, then tell the owner to reload.
- **Wide** (root config, dependencies, build setup, a module added, deleted, renamed or moved under src/, the playtest
  kit, more than 12 changed files, anything at Finishing): the full gate first, then show it (before Finishing `--quick` refuses it: `quick-wide`; at Finishing it runs as `--changed`).

Words match the state: never "checked" for a state only shown (verify.md). Tweaks in a row ("higher", "too much"): show
each; a newer quick run supersedes the older, so only the state the owner keeps is checked and committed. A tune that
arrives while a milestone gate runs is shown first; its quick check runs after that gate (until then `--quick` exits 1
with `gate-running`).

## Art and assets

Before you source, generate, draw, place or check any art or asset, and at the asset pass, read
`## Art and assets` in [references/art-and-audio.md](references/art-and-audio.md) (`pixelriver guide art-and-audio`):
the look, where each asset comes from, spending, generated images and 3D models with provenance, art drawn in code,
what never ships.

## Audio

Before you add or check sound, read `## Audio` in the same reference: the default Web Audio set, music, the volume
settings and how to prove each sound starts.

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
- **A request after done** becomes M<n+1>: `pixelriver project set stage=building`, then
  `pixelriver wiki request … --milestone M<n+1>` with a measurable accept and a one-line acknowledgement.
  A look request gets one scoped critic re-score or a `pixelriver compare` re-measure before done again,
  whatever the round cap; the final note gets an "after the first done" addendum.
- **Windows:** run pixelriver in the Bash tool; write multi-line files with the file-edit tool or a script
  file, never quoted heredocs or `node -e`; assume no Python imaging library (`pixelriver zoom`,
  `pixelriver sheet`, `pixelriver sprite check`, `pixelriver compare` or ffmpeg instead); strip CR characters from
  generated path lists; start dev servers only through pixelriver commands or your host's preview tool,
  or stop them by their own handle.
- Follow the existing code's conventions in onboarded projects.

## Finishing

Start it with `pixelriver project set stage=finishing` and `game.md` Current status "Stage: finishing": from
here `pixelriver wiki lint` treats the done-gate rules as errors. **Under a time budget**,
references/budget-mode.md "Finishing under a budget" says when each step runs and what becomes a known gap instead.

1. Every plan task checked with evidence at its rung, or explicitly left open under the 3-approach
   rule ("left open: <what you tried>", a learning, listed in the final report);
   "(user judgment)" tasks checked against the spec; `polish/juice.md` items and the
   `design/progression.md` `## Gameplay checklist` items done with evidence or "n/a: <reason>"
   (claims: `pixelriver-polish` references/gameplay-catalog.md). Every cited file exists and you opened it.
   Evidence for a visible effect is a capture of the final build on the shipped art: re-shoot any
   tick citing a capture from before the art went in (lint: evidence-stale). Items you did not get
   to: `pixelriver wiki tick <page> --all-open --gap "<reason>"` (under a budget, one bulk `left open:`
   line naming the budget). Lint: checklist-open, tick-uncited, status-stale.
2. Every item in `design/scope.md` → `## Asked for` (the user's own requests) is visible in the
   running game with rung-5 evidence, a screenshot that shows it, or moved to `## Out` with a
   reason and named in the final report. Each item stated in state or event terms has a passing scenario whose `proves`
   names it (deep states through setup scenarios); a scenario reaches each ending's objective. The
   signature hook (`design/scope.md`) is in the main mode. The `pixelriver-polish` difficulty check passed
   (or "n/a: <reason>") and every `## Difficulty curve` band's measured bot outcome is inside its
   target. The opening captures (about 3 s and 10 s after Start) show the core fantasy in motion.
   `pixelriver scenario run --all`: every scenario PASS (0 failed, 0 skipped; an `[environment]` skip
   left over from a commit is fixed and re-run now), and `pixelriver/wiki/tech/verification.md` lists the
   scenarios (`pixelriver wiki sync` writes that table) and the declared objectives. A game on the n/a path instead has
   `playtest kit: n/a: <reason>` or `playtest kit: n/a (no binding yet)` there and `pixelriver playtest`
   evidence for each item.
3. Asset pass done: `pixelriver ship-check` template-defaults clean, no `words-residue` or `words-zero` error (its
   `words-*` warnings fixed or answered: `pixelriver-polish` references/words.md), and `src/` and `index.html` hold
   none of the starter's grey hexes (search them).
   Every `pixelriver/project.json` aspect and every shipped generated file has its `assets/` page (lint:
   asset-page-missing). `pixelriver playtest . --sizes auto --sheet --audio-coverage` on the production
   build, once (after a critic round, one desktop `pixelriver playtest .`; a non-web engine: its own build
   and a capture): every size loads with no console or page errors, failed requests or blank
   canvas, input changes the frame (`inputVerdict`), sounds start; open `sheet.png`. `pixelriver audio coverage --write` records which
   shipped audio files the runs started (never merge reports by hand) and `pixelriver audio levels`
   checks the mix. Target match: with Game Targets, `pixelriver targets check` complete; else per
   target frame `pixelriver compare <capture> <target>`, open its sheet, write `## Target match` on
   `art/direction.md` (Axis | Gap | Game change). Each aspect's "Still differs" under
   `## Look breakdown`; fix gaps a player would notice inside its chosen method.
4. **Critic pass, then deepen** (one-shots, vertical slices, polished requests; otherwise
   `n/a: <reason>` in `juice.md`). Follow [references/critic-round.md](references/critic-round.md):
   fresh-context critics play the production build as first-timers (the clumsy-player bot,
   `pixelriver playtest script --preview` on a playtest-mode production build where the kit applies, or a
   `scripts/` capture) with the packet `pixelriver critic packet --round <n> --play <steps.json>` writes
   (opening shots from real input, the game's play input looped from Start, deep content via setup scenarios;
   never a hand-written capture script), and score the 13 rubric dimensions into `polish/juice.md`
   `## Critic pass` (one `### Round <n>` table each; 8+ needs a capture); post `pixelriver critic scores`
   to the owner after each logged round. Round 1 builds the 3
   changes a player would notice most, within the brief's target playtime. Rounds continue while a
   dimension is below the bar (8; `pixelriver/project.json` `critic.bar` may raise it, never lower it), up
   to 4 rounds, and lint enforces them:
   - a dimension whose latest score is below the bar needs another round or a
     `### Could not raise` row: stopping early, or leaving it out of the last round, does not clear it;
   - below the bar in two rounds in a row makes it the next round's **"Mandatory first:"** item,
     with a concrete change and measured evidence;
   - every round from round 2 logs each dimension's last flaw as "addressed: …", "partly addressed: …" or "not addressed: …";
   - a look flaw on an art asset is fixed in the art script that draws it (redraw, re-export), never by a runtime
     tint or overlay; art drawn in code at load is redrawn in its draw function; the next round checks it;
   - a dimension below 7 in its last two rounds blocks Finishing unless `### Could not raise` records what was
     tried, the measured result and why it could not be raised.
   Changes deepen what the brief and `## Asked for` describe: no new systems or modes, `## Out`
   stays out. Run the milestone loop on a "Critic pass" milestone, then re-run Finishing 1-3 and commit only if they pass; if a
   round breaks one, revert it; if it lowers a dimension's rating, revert the change made for that
   dimension (not the whole round), or log in the round why it stays. Then the
   **fun pass** (same reference): a fresh agent plays the production build with real input and says
   what is boring, too easy, too hard or confusing and the one change that would most raise the fun;
   build that change before done.
   Correctness review at content close and after the last critic round's fixes ([references/correctness-review.md](references/correctness-review.md)).
5. Ship checks: `pixelriver ship-check --finishing` on the built game (the final gate: `credit-missing` is an error; no kit or "pixelriver" string but the credit, URL reads only in DEV code,
   nothing user-controlled into `innerHTML`, template defaults, input coverage; its `automation-branch`, `kit-edited`
   and `waiver-cap` warnings fixed or answered in the final note; `--src` only for another layout; a deliberate
   player URL parameter: `ship.urlParams="<why>"`; a dependency's URL read:
   `pixelriver project set ship.urlDependency="<package>: <why>"`; the credits page shows the PixelRiver badge;
   `ship.credit` is a license exception in the owner's words), then
   `pixelriver scan` (no key in it) and `pixelriver services licenses` (credit lines:
   `pixelriver services licenses --write` puts them in CREDITS.md; show them on that screen; record every shipped file it lists
   without provenance; an asset not cleared for commercial use goes in the final report).
6. `pixelriver wiki lint`: 0 errors at stage finishing, and no `draft` status or `todo-unfilled` warning
   left on the standard pages, the entity pages the plan uses or the `assets/` pages.
7. **Done audit:** a fresh-context agent that did not build the game (orchestration.md: the
   strongest rung, 1 auditor) runs
   [references/done-audit.md](references/done-audit.md), behaviour and security checks first (a
   `pixelriver playtest script pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage` run, or the game's own
   steps file, with real input). A
   blocker (a crash, a softlock, a broken mode, a missing asked-for feature) blocks done: fix it and
   re-audit that fix; the reference says what else blocks and when a re-audit stops. No new
   features once the audit starts. Record it under `tech/verification.md` `## Done audit` with
   `Audited commit: <git rev-parse --short HEAD>`; its last "Result:" line must say pass (lint reads only the last one).
   At done lint warns about game files changed after the audited commit (done-audit-stale). Then
   `pixelriver project set stage=done` and `game.md` Current status "Stage: done" with how to play
   (lint errors when only one of them says done), `pixelriver wiki lint` (it requires the passed audit),
   log and commit. Stop at done: no work after it.
8. Final report: `pixelriver wiki note final` drafts `game.md` `## Final note` from the records: edit it,
   never leave a placeholder (lint: placeholder-left), and list every `## Out` item in it. Under a
   budget that note is the whole final report; otherwise add how to play, evidence highlights, the
   last critic ratings (the lowest three, what each round changed, the last round's changes
   unrated), the difficulty curve, spend, tasks awaiting the user's judgment, anything unproven and
   why, and open questions. Start the game for the owner (your host's preview tool, else a background
   `npm run dev` you stop by its handle), give the URL (for a phone on the same Wi-Fi: `npm run dev:lan`,
   the note's On a phone line), and push "done" (URL, at the bar or not,
   known-gap count) where a push tool is listed.
