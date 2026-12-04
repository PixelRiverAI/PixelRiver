---
name: pixelriver-polish
description: PixelRiver polish doctrine, "turn it to 11". A checkable juice catalog (feel, hit-stop, particles, sound, menus, HUD, accessibility, 60 fps) and a gameplay catalog (variety, pacing, no degenerate states) turned into plan criteria. Use for one-shot builds, polish milestones, a juicy or ship-ready finish, when a game "feels flat", thin or aimless, and before declaring a PixelRiver game done.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Turn it to 11

Agent-built games usually *work* but feel flat: silent hits, static menus, hard cuts, a HUD that
swaps numbers without a flicker. Players judge a game in its first 30 seconds by exactly those
things. Polish is planned, first-class work with checkable criteria, not whatever time is left.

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

## Start from the wiki

Before changing anything, read (with `pixelriver-wiki`) `pixelriver/wiki/polish/juice.md` (what is already
planned or done), `art/direction.md` and the target frames, `audio/direction.md`, `ui/flow.md` and
`design/controls.md`. Polish must amplify the agreed look, sound and feel, not replace them. After
the pass, update `juice.md`, the tuning values on `design/controls.md`, and log it.

**No `pixelriver/` folder in this project?** Skip the wiki steps: keep the instantiated checklist in your
plan or notes and apply everything else here unchanged.

## When it is mandatory

A polish milestone is required in `plan.md` for one-shot builds ("just build it"), vertical slices,
and any request for a polished, finished or juicy game. For other shapes of work, still fold the
relevant items into each feature's acceptance criteria.

## 1. Instantiate the checklist (planning)

1. Read [references/catalog.md](references/catalog.md). For each system, take the items that apply
   to this game (most do) and rewrite them as **checkable claims specific to this game, with
   numbers**: "killing a drone spawns a 16-particle burst in #7FE3FF, 60 ms hit-stop and a 0.25
   trauma shake", not "add juice". A claim names what a player sees or hears and when. **Under a
   time budget** (`pixelriver budget`): about 12-15 claims in all, the ones a player notices most, at
   most 3 per system; the rest of the catalog is not tracked.
2. Write them into `pixelriver/wiki/polish/juice.md` as checkboxes under its sections; mark a section
   "n/a: <reason>" only when it truly does not apply (a puzzle game may have no screenshake).
3. In `plan.md`, fold each item into the acceptance criteria of the feature it belongs to (the jump
   task accepts on coyote time and landing dust). Where a polish milestone is required (above), add **one
   polish milestone with one consolidated task per system** (otherwise those criteria are the whole of it), e.g. "Feel pass", "VFX pass", "Audio pass", "Menus, screens and
   transitions", "HUD and onboarding", "Fair difficulty (bot check)", "Accessibility and
   performance", each pointing at its
   `juice.md` section. Never one task per item.
4. **Gameplay checklist, same method:** read
   [references/gameplay-catalog.md](references/gameplay-catalog.md) and write at least 6 claims
   with numbers (variety, goals, pacing, threat readability, multiplayer fairness when it applies)
   under `## Gameplay checklist` in `design/progression.md`. They are built and accepted with the
   milestone that adds their content, never saved for the polish milestone.
5. **Words and one UI system** (catalog §22-23): [references/words.md](references/words.md),
   [references/ui-system.md](references/ui-system.md).

## 2. Implement, highest leverage first

1. **Feel:** instant input response, movement easing, hit-stop, screenshake, attack punch.
2. **Feedback for every event:** a particle burst, a flash and a sound per action and impact.
3. **Screens and transitions:** title, pause, settings, game over and victory; no hard cuts.
4. **HUD and onboarding:** readouts that react; the first 30 seconds teach without a manual.
5. **Accessibility and performance:** readable text, reduced-shake option, steady 60 fps.
6. **Fair difficulty for a first-time player.** Tune for someone playing for the first time, not
   for you: the first minute is survivable with sloppy play; the ramp starts only after each verb
   has been used; rewards come early (the first upgrade, level-up or medal within about a minute);
   every death is readable (you see what hit you) and restart is instant; and what the user asked
   to see (the boss at minute 5, level 3, the victory screen) is reachable by an average player
   within the target playtime. Harsh rules the user did not ask for and the genre does not require
   (instant death on touching a screen edge, one-hit kills in the opening of an action game) are
   bugs. Ease the opening only: later stakes stay and the player can still lose.

   **Forgiving, never empty.** Ease the opening with mercy, not absence: weaker or slower early
   threats, fodder instead of tough enemies, more HP or i-frames, generous pickups. Busy with weak
   or harmless things; the difficulty ramp still waits. From Start the player always has something
   to react to, and by about 10 s the screen shows the core fantasy in motion (a duel, race or
   puzzle counts when the opponent, track or live board is in play); a lone small enemy in a big
   arena reads as an unfinished game. **Range shows early:** the first new threat, mechanic or
   area, introduced safely, by about a minute; in a run over ~5 minutes, a foreshadowing of the
   biggest set piece (a telegraphed elite, a distant silhouette, a banner) within 2-3 minutes,
   never moving up anything the user timed in `## Asked for`. If the user asked for hard or
   punishing ("like Flappy Bird"), or for a slow, quiet or sparse opening, or the genre lives on it
   (horror, stealth, cozy), honor it: keep the first 30 seconds learnable and give the player a
   point of interest instead of a crowd.

Proven values and code patterns (shake, hit-stop, platformer and top-down feel, camera, easing,
Web Audio SFX synthesis, music loops, mix and mute, transitions, pooling):
[references/recipes.md](references/recipes.md). Tune numbers as knobs (`defineKnobs`), recorded
in `design/controls.md`. In a pixel-art game every effect stays on the pixel grid: shake in
whole pixels without rotation, squash and hit poses as frames, flashes and particles from the
palette, never blur (`pixelriver-target-art` references/pixel-art.md, Juice on a pixel grid).

## 3. Verify every item in the running game

- A visual or feel item is done only with rung-5 evidence (`pixelriver-verify`): a screenshot taken
  during the event at an exact frame, plus playtest state from the same run: `pixelriver playtest script`
  (pixelriver-build references/playtest-kit.md) with `tick 1` + `screenshot` (`settleMs: 0`) for
  consecutive frames of a hit or burst; `inject` a late scene instead of playing up to it.
  (The kit applies to a Vite game whose loop the kit can own through its phaser, three or canvas
  binding; Babylon Lite games are
  `playtest kit: n/a (no binding yet)`; for anything else write
  `playtest kit: n/a: <reason>` in `tech/verification.md` and time `pixelriver playtest` shots and ad-hoc
  scripts instead.) A sound item is done at rung 4: `audio.soundStarts` (or the state's
  `sfxPlayed`) rises after its triggering input. Judge quality with `pixelriver listen` when
  `pixelriver services status --need audio-understanding` shows a ready judge; only without one note
  "quality unverified by ear". The Audio pass also runs `pixelriver audio levels` and
  `pixelriver audio coverage`: [references/audio-checks.md](references/audio-checks.md). Under a time budget, prove each system with one script that takes
  several screenshots (one run for the feel items, one for the screens) and cite it from each of
  its items. Tick it with `pixelriver wiki tick polish/juice.md "Score pops" --evidence scenario:score-pop/pop`
  (never by hand), which writes
  `- [x] Score pops 1.3x and flashes #FFC27A on change — evidence: scenario:score-pop/pop (as of <sha>)`.
  Gameplay checklist items are ticked the same way, or with the bot's median or playtest-state
  numbers (a scenario or script report; the test hook's on the n/a path) for timings and rates.
- **Motion and facing are reviewed as input sequences** (`pixelriver-verify`), never from one still:
  check facing against travel, feet/anchors, effects that track their object, a clean return to idle.
- Compare the polished frames with the target frame on the gradeable axes (`pixelriver-target-art`).
- **Tune difficulty with a clumsy-player bot, not by feel.** Write one small dev-only autopilot
  (under ~30 lines) that plays purposefully but sloppily, as a first-timer would (toward goals,
  away from threats), declared as the kit bot `novice` (one character, aim assist; input through
  `humanize()`: ~300 ms lag on game time, ~30% dropped inputs, aim error), labelled **experience**
  in reports and `pixelriver feel check` (`design/feel.md`); an all-characters or perfect-aim bot proves
  **reachability** only. Run it **fast-forwarded through the kit's clock** (on the
  n/a path: a dev time-scale or fixed-step loop), never in real time: a script `{"bot": "novice"}` →
  `watch {"event": "death", "maxFrames": 3600}` (one per game minute) → `state`, swept with
  `pixelriver sweep <script> --win "<path> <op> <value>" [--band 30-60] --name <band>` (10 seeds; the
  win rate with its 95% interval; never a hand-rolled seed loop). Its median run must reach the **first milestone**: the first reward or
  gate in `design/progression.md` (about a minute in), or the earliest time- or score-gated item
  in `## Asked for`; for a user who asked for hard, "clears the first obstacles or threats". If it
  dies early every time, ease the opening as item 6 says (mercy, not absence) and re-run; make at
  most 2 ease-and-rerun rounds, then commit, record the median numbers in
  `design/progression.md` and any remaining risk in `learnings.md`, and move on. Beyond the opening
  the same bot measures the whole curve: per level band of `## Difficulty curve` (early bands the
  bot usually clears, middle 30-60% wins, late 10-30%; one sweep with `--band` each), write the
  measured outcome next to the target and tune until each band is inside it; a bot that clears everything
  first try means the game is too easy, not done. **Under a time budget** (`pixelriver budget`): at most
  `tuningPasses` (2; 1 under 2 hours) tuning passes, each one `pixelriver sweep` of `sweepSeeds` (10) seeds run in the
  background while you keep building, never waited on; a band still outside its target after them
  is a known gap with its numbers ("left open: <measured> after 2 passes"), and a re-measure after
  a non-tuning change is `--check`, not a pass. Whatever the bot
  does, also capture the opening in real time at about 3 s and 10 s after Start: a new player must
  see what this game is and what to do; a nearly empty play area, or one that fills only later,
  fails item 6. Reach later content (the boss, the victory screen) with the
  declared setup scenarios (`inject`; on the n/a path, dev-only cheats such as `?level=`) to
  verify and polish it at rung 5. Games with no fail state (some puzzle or
  turn-based games): skip the bot ("n/a: <reason>"), still take the capture.

## Anti-patterns

- Bare nouns as criteria ("has a HUD", "add particles"): unverifiable, so never really done.
- Juice that hurts play: shake that hides threats, particles that bury the player, hit-stop on
  every tiny event, transitions that stall the loop. Big events read bigger than small ones.
- One reused puff and one reused beep for everything.
- Polish saved for the last hour, or traded away for content beyond the plan. The roster is
  planned content, not a trade-off: build each kind with its polish.
- Stopping because every box is ticked: finish with the critic pass and the fun pass after it
  (`pixelriver-build` → Finishing), which rate the game as a player would.
- A signature hook only in a side mode: the main mode (behind the big Play button) must carry it.
- Claiming feel from code alone ("added screenshake") without seeing it in a capture.
