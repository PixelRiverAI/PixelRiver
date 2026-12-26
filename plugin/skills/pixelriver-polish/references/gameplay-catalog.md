# Gameplay design catalog

The gameplay counterpart of `catalog.md`. Each item is a design pattern that becomes a checkable
claim about this game. Copy the ones that apply into `design/progression.md` →
`## Gameplay checklist` (at least 6; `pixelriver wiki lint` enforces it), rewritten with this game's
names, counts and numbers. Defaults in brackets are starting values. "Avoid" lines are what a
player or reviewer will notice.

In a new game write the claims when milestone 1 closes, from the running game; build each one into the milestone that adds
its content (not into the polish milestone), and tick it only with evidence from the running game, through
`pixelriver wiki tick design/progression.md "<item>" --evidence <ref> [--note "<what it shows>"]`
(never by hand; it writes the line and its `(as of <sha>)` stamp):

- **seen** (rung 5): a screenshot taken during the moment (stage 2 with its banner and new hazard
  on screen, the medal on the game-over screen);
- **measured**: the clumsy-player bot's median over its runs (`pixelriver-polish` SKILL.md, Verify) or playtest
  state (a scenario or `pixelriver playtest script` report; on the n/a path, the dev test hook), e.g. `kindsSeen` with first-seen seconds, `goalsDone` with timestamps,
  `draws` over N bot-vs-bot rounds.

```markdown
- [x] Canyon (stage 2) adds boulders and gaps from 45 s — evidence: scenario:canyon-entry/banner: bot median reaches it at 52 s (as of <sha>)
- [ ] A medal or mission completes every 60-90 s of an average run
```

A section that truly does not apply gets one line, "n/a: <reason>" (a single-player game has no
multiplayer fairness).

## Contents

1. Variety
2. Goals and rewards
3. Pacing and degenerate states
4. Threat readability
5. Multiplayer fairness and anti-draw
6. Feel contract

## 1. Variety

- [ ] The roster on `design/progression.md` is in the build. Counts are the user's own numbers wherever they gave one (as on `design/scope.md` `## Asked for`), otherwise at least the genre's floor in `pixelriver-new-game` references/genre-content.md; a kind its players would miss that you left out has a design reason on `design/scope.md` (a quiet game needs no line for the threats or medals it does not have).
- [ ] Each kind changes what the player does: a different input, route, timing or priority, named per kind ("the low branch only clears by sliding; the gap only by a long jump"). No two kinds share an answer.
- [ ] Something new arrives every [30-90 s] of an average first run (bot median first-seen times). Endless games: nothing on the roster sits beyond a median first run. Games with an end: later stages and bosses are reachable by the median clumsy run within the target playtime, or from a level select.
- [ ] Each new kind is introduced safely first (alone, slow or in open space), then combined with others.
- [ ] Stages are authored and named, each with a stated difference in play (a new hazard, layout rule, objective or pace) and a banner on entry; a palette swap alone is not a stage.
- [ ] Spawns and layouts come from authored patterns (hand-made chunks, rooms or a wave table by minute) [6-10 chunks or one wave table per stage], shuffled, never one uniform random spawner for the whole game.
- [ ] From mid-game, authored combinations of 2+ kinds create situations neither creates alone.
- Avoid: recolors as content, everything shown in the first 20 s, a run that never changes after minute 1, content only a perfect player reaches.

## 2. Goals and rewards

- [ ] A new goal or reward every [1-2 min] of play (stage banner, medal, unlock, mission, upgrade pick, boss), listed by minute under `## Goals`.
- [ ] The first reward lands within [60 s] of a first run (bot median).
- [ ] The next target is always visible: the HUD or the game-over screen names the next medal, mission or stage and the distance to it ("12 more to silver").
- [ ] Endless games have missions or medals: [3 active missions from a pool of 10-15] or medal thresholds; completing one gets a banner and a sound and pays something.
- [ ] Something persists across runs: best score plus at least one unlock track (characters, upgrades, levels, stars), restored after a reload.
- [ ] Games with an end show their structure (level select, map, "wave 4 of 10", a progress bar), and the victory screen is reachable within the target playtime.
- Avoid: score and best as the only goals, the first reward after minute 5, unlocks that reset on reload, goals hidden in a menu.

## 3. Pacing and degenerate states

- [ ] Intensity comes in waves: every spike (boss, elite, wave peak, new stage) is followed by a [10-20 s] breather with fewer threats or a pickup.
- [ ] The ramp is gradual: no single step raises spawn rate, speed or HP by more than [~25%]; the knobs and their schedule are on `## Difficulty curve`.
- [ ] The first minute is survivable with sloppy play and never empty: the core fantasy is in motion by about 10 s (`pixelriver-polish` SKILL.md item 6, bot median and the real-time opening captures at about 3 s and 10 s).
- [ ] A too-easy floor: from [stage 2 or minute 2] on, the clumsy bot loses a life or fails in at least [1 of 5] runs; no level after the tutorial clears with idle or random input.
- [ ] Breaking the core rule never pays: a reckless run (always fire, never aim; mash through every hazard; or the game's own rule-ignoring input, such as the bot action with a "reckless" param) scores clearly below the careful bot [median at most ~60% of the careful median] and below the middle grade, and loses when the design punishes rule breaks. Penalties scale with the combo multiplier or sit close to an average reward [penalty ≥ ~0.8x the mean reward of one action], so spamming cannot out-earn them.
- [ ] No unwinnable seeds: generated layouts are validated (a path exists, a move exists, with a reshuffle when none does; nothing spawns on or beside the player) [a dev test over 100+ seeds].
- [ ] No stalls: no state where the player can neither progress nor lose (puzzles have undo and restart; an empty arena starts the next wave within [5 s]).
- [ ] Session length matches `design/scope.md`: a level or run of an average player lasts the planned minutes; an endless first run lasts [30-90 s] and grows with practice.
- Avoid: a spike at minute 2-3 that ends most runs, early levels that need no thought, waiting for spawns, seeds that cannot be won, mirror-start draws (section 5), a never-aim run that reaches a middle grade while hitting everything it should avoid.

## 4. Threat readability

Presentation (the wind-up pose, flash or sound) is `catalog.md` section 6; these claims are about
timing and legibility.

- [ ] Every attack or hazard telegraphs for at least [0.4 s] at first exposure; a faster variant comes only after the slow one was taught.
- [ ] Boss and elite health is readable: a bar [full width at the top, at least 8 px tall at 360 px wide] that visibly drops on each hit.
- [ ] Critical timers and counters (lives, power-up time left, wave timer, moves left) read at phone size: [at least 16 CSS px, contrast 4.5:1, in a 360x640 portrait viewport].
- [ ] Off-screen threats that can hit within [2 s] get an edge indicator.
- [ ] Each threat kind is recognizable by silhouette and color at game scale; pickups never use the threat color.
- [ ] Every death shows its cause (game-over text or the last frame held [0.5 s]), so the player knows what to do differently.
- Avoid: instant attacks, bosses with invisible HP, 10 px timers on a phone, deaths with no visible cause.

## 5. Multiplayer fairness and anti-draw

Applies when the game has rivals: local multiplayer, bots or online play.

- [ ] Starts are fair but not mirrored: in a deterministic simulation, offset or randomized spawns (or staggered timing) so identical play does not produce identical outcomes; no spawn within [N tiles or 2 s] of a rival.
- [ ] Every round ends with a winner: a tie-break rule (sudden death, a shrinking arena after [60-90 s], longer snake or higher score wins on a simultaneous crash), with draws in under [5%] of 20 bot-vs-bot rounds.
- [ ] Bots have 2-3 difficulty levels or personalities; the clumsy player beats the easiest in at least [2 of 5] matches and the hardest still makes mistakes.
- [ ] Comebacks are possible but bounded: the trailing side gets a small help (a catch-up pickup, a respawn shield) that does not erase the lead.
- [ ] Each player's color, controls and HUD are distinct and readable; the round and match winner is named with the score.
- Avoid: mirror starts that always draw, endless stalemates, bots that never miss or never threaten.

## 6. Feel contract

The core loop's outcomes as numbers on `design/feel.md` `## Contract`, agreed with the owner before
production art (`pixelriver feel init --preset <genre>`: the genre's start values in `pixelriver-new-game`
references/genre-content.md, Feel presets). `pixelriver scenario run` measures every row from the kit's
events and `pixelriver feel check` says pass, miss or unmeasured; lint asks for the contract once M1 closes
and for every row met or measured at Finishing.

- [ ] The contract has a row for each outcome the owner judges the loop by, with their words in Why: combat games [hits to kill fodder 1-3, elites 5-8; the player's kill share >= 70%; seconds per pack clear], any game [a goal every 1-2 min: `gap objective_complete -> objective_complete`; a retry within 1 s: `gap death -> respawn`].
- [ ] The game emits what the rows read: `emit('hit', { source, actor?, target, targetKind?, amount, killed? })` once per landed hit (source "player" for the human-controlled character, the companion's or "env" otherwise), and the events a `gap`, `rate` or `count` row names.
- [ ] Each row is measured by a scenario whose bot plays that part of the loop as a person could: the `novice` bot (one character, `reactionMs` 300, dropped inputs, aim assist: proof label **experience**) for fun, feel and difficulty; `idle` (built in, no input) as the baseline that must not win; an all-characters, perfect-aim or full-information bot proves **reachability** only, never fun or difficulty.
- [ ] A miss is tuned with the knobs on `## Tuning` (live in the play window's Tune, then their defaults in `defineKnobs`) and re-measured, or the target changed with the owner and why; "not fun" is never answered with particles while a row misses.
- Avoid: a contract written after the art is done, combat rows in a game without combat, a "fun" scenario won by a bot that drives the whole party, numbers tuned until the bot passes but the owner never agreed them.

## Fair difficulty for a first-time player

Tune for someone playing for the first time, not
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
