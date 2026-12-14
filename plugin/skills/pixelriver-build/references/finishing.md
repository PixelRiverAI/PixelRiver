# Finishing: the checklist in full

The build skill keeps each step's name and one line; this page holds what each step checks. Read it whole when the
build reaches Finishing, and again after a compaction while finishing.

## Starting Finishing

Start it with `pixelriver project set stage=finishing` and `game.md` Current status "Stage: finishing": from
here `pixelriver wiki lint` treats the done-gate rules as errors. **Under a time budget**,
[budget-mode.md](budget-mode.md) "Finishing under a budget" says when each step runs and what becomes a known gap
instead.

## The checklist

1. Every plan task checked with evidence at its rung, or explicitly left open under the 3-approach
   rule ("left open: <what you tried>", a learning, listed in the final report);
   "(user judgment)" tasks checked against the spec; `polish/juice.md` items and the
   `design/progression.md` `## Gameplay checklist` items done with evidence or "n/a: <reason>"
   (claims: `pixelriver-polish` references/gameplay-catalog.md). Every cited file exists and you opened it.
   Evidence for a visible effect is a capture of the final build on the shipped art: re-shoot any
   tick citing a capture from before the art went in (lint: evidence-stale). Items you did not get
   to: `pixelriver wiki tick <page> --all-open --gap "<reason>"` (under a budget, one bulk `left open:`
   line naming the budget). Lint: checklist-open, tick-uncited, status-stale.
2. Every item in `design/scope.md` → `## Asked for` is visible in the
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
   none of the starter's grey hexes.
   Every `pixelriver/project.json` aspect and every shipped generated file has its `assets/` page (lint:
   asset-page-missing). `pixelriver playtest . --sizes auto --sheet --audio-coverage` on the production
   build, once (after a critic round, one desktop `pixelriver playtest .`, and before the done audit the sizes
   `pixelriver audit ready` names; a non-web engine: its own build
   and a capture): every size loads with no console or page errors, failed requests or blank
   canvas, input changes the frame (`inputVerdict`), sounds start; open `sheet.png`. `pixelriver audio coverage --write` records which
   shipped audio files the runs started (never merge reports by hand) and `pixelriver audio levels`
   checks the mix. Target match: with Game Targets, `pixelriver targets check` complete; else per
   target frame `pixelriver compare <capture> <target>`, open its sheet, write `## Target match` on
   `art/direction.md` (Axis | Gap | Game change). Neither template line stays (lint: art-record-placeholder):
   `## Target match` with no target frame says "n/a: no target frame", and with Game Targets, once the check is
   complete, holds only a link to /targets/game-targets.md; `## Art trial` holds each family's trial or
   "n/a: <reason>". Each aspect's "Still differs" under
   `## Look breakdown`; fix gaps a player would notice inside its chosen method.
4. **Critic pass, then deepen** (one-shots, vertical slices, polished or full games, and a Tiny build,
   `budget.hours=1` with `budget.playtimeMinutes=2`, whose offer named one critic round; otherwise
   `n/a: <reason>` in `juice.md`). Follow [critic-round.md](critic-round.md):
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
   - a look flaw on an art asset is fixed in the art script that draws it (redraw, re-export through a run: a fork
     of the run that shipped it, or a `custom` run to its path, approved with `--replace`), never by a runtime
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
   Correctness review at content close and after the last critic round's fixes ([correctness-review.md](correctness-review.md)).
5. Ship checks: `pixelriver ship-check --finishing` on the built game (the final gate: `credit-missing` is an error; its `automation-branch`, `kit-edited`
   and `waiver-cap` warnings fixed or answered in the final note; `--src` only for another layout; a deliberate
   player URL parameter: `ship.urlParams="<why>"`; a dependency's URL read:
   `pixelriver project set ship.urlDependency="<package>: <why>"`; the credits page shows the PixelRiver badge;
   `ship.credit` is a license exception in the owner's words), then
   `pixelriver scan` (no key in it) and `pixelriver services licenses` (credit lines:
   `pixelriver services licenses --write` puts them in CREDITS.md; show them on that screen; record every shipped file it lists
   without provenance; an asset not cleared for commercial use goes in the final report). The three go in one shell
   call joined with `&&` (the Bash tool on Windows: PowerShell 5.1 has none).
6. `pixelriver wiki lint`: 0 errors at stage finishing, and no `draft` status or `todo-unfilled` warning
   left on the standard pages, the entity pages the plan uses or the `assets/` pages.
7. **Done audit:** a fresh-context agent that did not build the game (orchestration.md: the
   strongest rung, 1 auditor) runs
   [done-audit.md](done-audit.md), behaviour and security checks first (a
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
   why, and open questions. Start the game for the owner as `wiki note final` says (your host's preview
   tool, else a background `npm run dev` you stop by its handle; under `claude -p` or the Agent SDK, give the owner the
   command and the URL instead), give the URL (for a phone on the same Wi-Fi: `npm run dev:lan`,
   the note's On a phone line), and push "done" (URL, at the bar or not,
   known-gap count) where a push tool is listed.

## A request after done

It becomes M<n+1>: `pixelriver project set stage=building`, then
`pixelriver wiki request … --milestone M<n+1>` with a measurable accept and a one-line acknowledgement.
A look request gets one scoped critic re-score or a `pixelriver compare` re-measure before done again,
whatever the round cap; the final note gets an "after the first done" addendum.
