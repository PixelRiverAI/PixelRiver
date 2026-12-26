# Finishing: the checklist in full

Start with `pixelriver project set stage=finishing` and `game.md` Current status "Stage: finishing". From here
`pixelriver wiki lint` treats missing judging and evidence as errors; records about the build stay warnings. **Under a time
budget**, [budget-mode.md](budget-mode.md) says when each step runs and what becomes a known gap instead.

**When the owner asks for less** ("no full end-to-end again, a smoke test is fine"), their words win over the gate: run
the smoke scenarios by name (`pixelriver scenario run <name> <name>`; `--quick` runs everything at this stage), not the
full run, and say in the final report what was not run. A scenario that shows a wrong result still stops a commit.

**Write closing records once**, after the last game change, not again for every new build. One line covers items that
share a reason.

## The checklist

1. Every plan task checked with evidence at its rung, or left open ("left open: <what you tried>") and listed in the
   final report. `polish/juice.md` items and the `design/progression.md` `## Gameplay checklist` the same. Evidence for
   a visible effect is a capture of the final build on the shipped art, and you opened it; a look task never rests on
   `pixelriver compare` numbers. Items not reached: `pixelriver wiki tick <page> --all-open --gap "<reason>"`.
2. Every item in `design/scope.md` `## Asked for` is visible in the running game, or moved to `## Out` with a reason. An
   item stated as a state or event has a passing scenario whose `proves` names it, and a scenario reaches each ending.
   The signature hook is in the main mode, the opening captures show the core fantasy in motion, and each
   `## Difficulty curve` band's bot outcome is inside its target. `pixelriver scenario run --all`: every scenario passes, no
   skip (a game without the kit: `playtest kit: n/a: <reason>` on `tech/verification.md` and `pixelriver playtest` evidence).
3. Asset pass done: `pixelriver ship-check` shows no `template-defaults`, `words-residue` or `words-zero` error, and none of
   the starter's grey is left. `pixelriver playtest . --sizes auto --sheet --audio-coverage` on the production build, once:
   every size loads with no error, failed request or blank canvas, input changes the frame, sounds start; open
   `sheet.png`. `pixelriver audio coverage --write`, `pixelriver audio levels`. The look: `pixelriver targets check` complete
   (pixelriver-target-art references/game-targets.md §8); with no Game Targets, open each target frame beside a capture
   and fill `art/direction.md` `## Target match`.
4. **Critic pass, then deepen** ([critic-round.md](critic-round.md); one-shots, vertical slices, polished or full games
   and Tiny builds, else `n/a: <reason>` in `juice.md`). Fresh critics play the production build as first-timers and
   score the 13 dimensions, each with its biggest flaw and a picture. Build the three changes a player would notice
   most, re-run Finishing 1-3 and commit only if they pass; then new critics judge the fixes. After two rounds go on
   only while a blind pick (`pixelriver critic pick`) prefers the new build. The **fun pass** beside a round: two or three
   `pixelriver:player` agents who see only pictures (`pixelriver playtest step`), new ones each time. A correctness review
   covers the last fixes ([correctness-review.md](correctness-review.md)).
5. Ship checks: `pixelriver ship-check --finishing` on the built game, its warnings fixed or answered in the final note (a
   player's URL parameter: `ship.urlParams="<why>"`; a dependency's: `ship.urlDependency="<package>: <why>"`;
   `ship.credit` only in the owner's words), then `pixelriver scan` and `pixelriver services licenses`
   (`--write` puts the credit lines in CREDITS.md; show them on the credits screen; an asset not cleared for commercial
   use goes in the final report). Join the three with `&&` in one shell call (on Windows the Bash tool).
6. `pixelriver wiki lint`: 0 errors at stage finishing (a `done-audit-unrecorded` from an earlier audit clears with step 7).
   Its warnings on records are fixed when quick.
7. **Done audit:** one fresh agent that did not build the game runs [done-audit.md](done-audit.md) on the production
   build. A blocker blocks done: fix it and re-audit that fix. No new features once it starts. Record it under
   `tech/verification.md` `## Done audit`, last line "Result: pass", and with `pixelriver critic record --audit`. Then
   `pixelriver project set stage=done` (refused without that record), `game.md` Current status "Stage: done" with how to
   play, lint, log, commit. Stop at done: no work after it.
8. Final report: `pixelriver wiki note final` drafts `game.md` `## Final note`; edit it, leave no placeholder, name every
   `## Out` item. Say what is below the bar, what was not run, what is unproven and why, the spend and what waits on the
   owner. Start the game for them as the command says (your host's preview tool, else a background `npm run dev` you
   stop by its handle) and give the URL (a phone on the same Wi-Fi: `npm run dev:lan`).

## A request after done

It becomes M<n+1>: `pixelriver project set stage=building`, then `pixelriver wiki request … --milestone M<n+1>` with a
measurable accept and a one-line acknowledgement. A look request gets one scoped target check before done again, whatever
the round cap; the final note gets an "after the first done" addendum.
