---
name: pixelriver-polish
description: PixelRiver polish doctrine, "turn it to 11". A checkable juice catalog (feel, hit-stop, particles, sound, menus, HUD, accessibility, 60 fps) and a gameplay catalog (variety, pacing, no degenerate states) turned into plan criteria. Use for one-shot builds, polish milestones, a juicy or ship-ready finish, when a game "feels flat", thin or aimless, and before declaring a PixelRiver game done.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Turn it to 11

Agent-built games usually *work* but feel flat: silent hits, menus from a template, a world that does not notice the
player. Players judge the first 30 seconds by exactly that. Polish is planned work with checkable criteria, built into
each feature as it lands, and the best of it belongs to this game alone.

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## 1. Plan it

Read what is planned or done (`pixelriver/wiki/polish/juice.md`), the look (`art/direction.md`, the target frames),
`audio/direction.md`, `ui/flow.md` and `design/controls.md`: polish amplifies the agreed look, sound and feel. With no
`pixelriver/` folder, keep the list in your notes and apply the rest unchanged.

1. Write the claims into `polish/juice.md` as checkboxes, each about this game, with numbers, naming what a player sees or
   hears and when: "killing a drone spawns a 16-particle burst in #7FE3FF, 60 ms hit-stop and a 0.25 trauma shake", not
   "add juice".
   - **The floor:** the items of [references/catalog.md](references/catalog.md) that this game would be faulty without.
   - **At least five claims that would be false in any other game.** What reacts here that nothing else has? What does
     the world do when the core verb lands, when the player is winning, when they stand still? Spend most of the effort
     on these.
2. Fold each claim into the acceptance criteria of the feature it belongs to (the jump task accepts on coyote time and
   landing dust). A one-shot build, a vertical slice, and any request for a polished, finished or juicy game also get a
   polish milestone, with one task per system ("Feel pass", "Audio pass", "Fair difficulty (bot check)"), never one per
   item.
3. Write at least 6 gameplay claims with numbers under `## Gameplay checklist` in `design/progression.md`
   ([references/gameplay-catalog.md](references/gameplay-catalog.md)). They are built with the content they belong to,
   not saved for the polish milestone.
4. The screens: `pixelriver-ui`, with [references/words.md](references/words.md) and
   [references/ui-system.md](references/ui-system.md).

Under a time budget the owner named: about 12-15 claims in all, the ones a player notices most.

## 2. Build it, highest leverage first

1. **Feel:** instant input response, movement easing, hit-stop, screenshake, attack punch.
2. **Feedback for every event:** what was hit reacts (moves, dents, sparks, falls), with a sound. Big events read bigger
   than small ones, and each kind has its own effect.
3. **Screens and transitions:** title, pause, settings and endings that are part of this game's world (`pixelriver-ui`).
4. **HUD and onboarding:** readouts that react; the first 30 seconds teach without a manual.
5. **Accessibility and performance:** readable text, reduced shake, steady 60 fps.
6. **Fair difficulty:** follow [the first minute](references/gameplay-catalog.md#fair-difficulty-for-a-first-time-player).

Starting values and the traps in hit-stop and Web Audio: [references/recipes.md](references/recipes.md). Tune numbers as
knobs (`defineKnobs`), recorded in `design/controls.md`. In a pixel-art game every effect stays on the pixel grid
(`pixelriver-target-art` references/pixel-art.md, Juice on a pixel grid).

Juice that hurts play is a fault: shake that hides threats, particles that bury the player, hit-stop on every tiny event,
a transition the player waits for. The signature hook belongs in the main mode, not a side mode.

## 3. Verify every item in the running game

- **A look or feel item** is done with a screenshot taken during the event, never from the code alone:
  `pixelriver playtest script` with `tick 1` + `screenshot` (`settleMs: 0`) for the consecutive frames of a hit; `inject` a
  late scene instead of playing up to it. Facing, feet, attached effects and the return to idle are judged over an input
  sequence. (Where the kit does not apply, write `playtest kit: n/a: <reason>` in `tech/verification.md` and time
  `pixelriver playtest` shots instead.)
- **A sound item** is done when `audio.soundStarts` (or the state's `sfxPlayed`) rises after its input. `pixelriver audio
  levels`, `pixelriver audio coverage` and, with a ready judge, `pixelriver listen`:
  [references/audio-checks.md](references/audio-checks.md). With no judge write "quality unverified by ear".
- **Tick** with `pixelriver wiki tick polish/juice.md "Score pops" --evidence scenario:score-pop/pop`, never by hand. One
  script that takes several screenshots can prove a whole system.
- **Play it.** Step through the opening and one new stretch yourself (`pixelriver playtest step`), as a player would, and
  write down what bored or confused you: a ticked list is not a fun game.

**Tune difficulty with a clumsy bot, not by feel.** Declare a small dev-only autopilot as the kit bot `novice`: it plays
toward goals and away from threats, sloppily (one character, aim assist, input through `humanize()`: about 300 ms lag,
30% dropped inputs, aim error). A perfect-aim or all-characters bot proves only that content can be reached.

- Run it on the kit's clock: a script `{"bot": "novice"}` → `watch {"event": "death", "maxFrames": 3600}` (one per game
  minute) → `state`, swept with `pixelriver sweep <script> --win "<path> <op> <value>" [--band 30-60] --name <band>` (10
  seeds; the win rate with its 95% interval).
- Its median run must reach the **first milestone**: the first reward or gate in `design/progression.md`, about a minute
  in. For an owner who asked for hard: "clears the first obstacles". If it dies early every time, ease the opening
  (mercy, not absence) and run again, twice at most; then record the numbers and any risk left, and move on.
- Per level band of `## Difficulty curve`: early bands usually cleared, middle 30-60% wins, late 10-30%. A bot that
  clears everything first try means the game is too easy. Under a time budget: `tuningPasses` sweeps, in the background;
  a band still outside its target is a known gap with its numbers.
- Whatever the bot does, capture the opening in real time at about 3 s and 10 s after Start: a new player must see what
  this game is and what to do. A nearly empty play area fails item 6.
- A game with no fail state skips the bot ("n/a: <reason>"), not the capture.

Every box ticked is not the end: the critic round and the fun pass (`pixelriver-build`, Finishing) judge the game as a
player would.
