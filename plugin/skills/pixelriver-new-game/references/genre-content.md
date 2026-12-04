# Genre-standard content

The content a player of each genre expects, with counts, at two tiers (code-drawn art and
synthesized audio are fine). The **genre-standard set** (the genre sections below) is a small full
game of about 1-3 hours of building. The **small complete tier** is for a first playthrough of 10
minutes or less, the tier `pixelriver budget` names for such a budget (`contentTier`). Players judge a
game against its genre: a runner with one obstacle or a survivors-like with two enemies reads as
unfinished, however polished it looks.

## How to use it

- **Pick the closest genre** (a hybrid: the core genre's set plus the other's signature system;
  nothing fits: the generic fallback). Propose the set in round 1 as a menu with counts, at the
  budget's tier ("5 obstacle kinds, 3 power-ups, 3 named biomes and missions; or tell me smaller or bigger").
- **"You decide", "just build it" or a hands-off user means the set at the budget's tier.**
  Smaller only with a design reason or the user's own numbers; bigger when the user asks for more.
- **A named classic or "simple/basic/classic X"** is bounded by the original's rules and content,
  plus goals (match target, AI levels) and polish; offer extras in the menu, but a hands-off reply
  keeps the classic and records `minimal-by-request: <their words>`.
- **Each kind must change what the player does** (jump vs slide vs switch lane). A recolor, a
  bigger copy or a faster copy is not a new kind.
- **Stages are authored and named**, each with a stated difference (a new hazard, a layout rule, a
  pace change), not random scatter with a new background.
- **Cutting a genre-standard system** goes in `design/scope.md` `## Out` as
  `- <system> — design reason: <reason>` ("one-button purity", "the user asked for a 2-minute
  toy"). "Not asked" or "not requested" is never a reason. **The user's explicit limits are hard
  caps**: "no power-ups" means none (cut with that reason); "just a tiny prototype" means
  `minimal-by-request: <their words>` on `design/progression.md`.
- **Input devices and phone support are the platform baseline, not content**: keyboard and mouse,
  a standard gamepad and touch, and play on a phone in the orientation the camera calls for, are
  never listed under `## Out` for time or budget (lint flags it). Only the user drops one, in their
  own words with a `[^interview]` footnote.
- **Build order:** threats, stages and goals first, pickups next, Meta last. Cosmetic skins are
  never a roster kind.
- The chosen set becomes the `## Content roster` on `design/progression.md`, and each kind an
  acceptance criterion in `plan.md` that a player can see in the running game.
- **The genre's feel preset** (Feel presets, below) becomes the contract on `design/feel.md`
  (`pixelriver feel init --preset <id>`), agreed with the owner before production art.

## Small complete tier (a first playthrough of 10 minutes or less)

One core loop done really well, with a clear start, a build-up and an ending: 3-5 short stages and
a finale, 9 holes, one run with a boss, or one campaign battle chain. Depth comes from tight feel,
juice, readable feedback and replay value (scores, medals, a timer, an endless or daily mode made
from content that exists), not from content volume. Each kind still changes what the player does,
and the roster keeps at least 3 kinds. Cut the rest of the genre set in `design/scope.md` `## Out`
as `- <system> — design reason: the <h> h time budget, small complete tier` (content systems only:
never an input device or phone support).

| Genre | Small complete set |
|---|---|
| Endless runner | 3 obstacle kinds; coins + 1 power-up; 2 biomes and a chaser finale (or endless with speed steps); 3 missions; best distance |
| Flappy / one-button | the gate + 2 hazard behaviours; 2 zones and a finale gate set; 4 medals by score; best score |
| Snake and arena | walls and tails + 1 arena hazard; 2 power-ups; 3 arenas in a first-to-3 match with a tie-break; 3 bot personalities when there are bots |
| Match-3 / puzzle | 2 blockers; special pieces from 4 and 5 matches; 6-9 levels in 2 worlds with a gate level; 1-3 stars. Logic puzzles: 8-12 levels, 2-3 mechanics, undo, restart |
| Survivors-like | 3-4 enemy kinds; 1 elite; a boss or a 5-min survival timer as the end; 6-8 upgrades, pick 1 of 3; 1 map |
| Platformer | 3 enemy or hazard kinds; 1 traversal mechanic; 3-4 short levels and a boss; coins and 3 stars per level |
| Twin-stick / roguelite | 3-4 enemy kinds; 1 floor of 4-6 rooms from 4-6 layouts; 5-8 items; a boss |
| Tower defense | 3-4 enemy kinds; 3 tower roles with 2 tiers; 1-2 maps of 8-10 waves; a boss wave; stars by lives |
| Top-down action | 3 enemy kinds; a mini-boss and a final boss; 1 ability gained; 2 areas |
| Racing | 3 tracks in one cup; 2 rival personalities; boost pads; position medals and lap times |
| Card / deck builder | 4-5 enemy kinds with intents; 1 elite and a boss; 15-20 cards in 2 archetypes; 4-6 relics; one short act |
| Generic | 2-3 threat kinds; 1-2 pickups; 3 short stages and a finale; a goal or reward every minute; medals or best score |

## Genre-standard sets

Rows: **Threats** (each changes how you act) · **Pickups** · **Stages** · **Bosses/elites** ·
**Goals** · **Meta**.

## Endless runner

- **Threats:** 4-5 obstacle kinds, one answer each: low barrier (jump), overhead bar (slide), gap (long jump), lane blocker or oncoming car (switch lane), crumbling or timed floor (keep moving).
- **Pickups:** a coin trail plus 2-3 power-ups (magnet, shield = one free hit, boost dash), 6-10 s each, shown on the HUD with a timer.
- **Stages:** 3 named biomes in rotation, each adding or weighting an obstacle kind; the first change within 30-45 s of a first run, a speed step at each change.
- **Elites:** optional set piece per biome (a chaser, a rockfall run).
- **Goals:** missions, 3 active from a pool of 10-15 ("slide under 10 bars", "reach the canyon"), each paying coins or a multiplier; a distance banner every 250-500 m.
- **Meta:** coins buy 3-level power-up upgrades; best distance persisted.

## Flappy / one-button

- **Threats:** the basic gate plus 2-3 hazard behaviours that change timing, not just position: bobbing gap, narrowing gap, a gate or laser that opens on a beat.
- **Pickups:** 1 kind (a coin or star placed slightly off the safe line to tempt risk); a one-hit shield only if it keeps the one-button rule.
- **Stages:** 3 named zones by score (e.g. 0-10, 10-25, 25+), each introducing one hazard behaviour with a palette and music shift.
- **Bosses:** not genre-standard.
- **Goals:** medals at score thresholds (bronze 10, silver 25, gold 50, platinum 100) on the game-over screen with "N to next medal"; 3-5 one-line challenges.
- **Meta:** best score and a medal case.

## Snake and arena multiplayer (snake, tron, bumper arena)

- **Threats:** walls and tails, plus 2 arena hazards (a moving block, a shrinking border, spike tiles); with bots, 2-3 personalities (hunter, coward, wanderer).
- **Pickups:** food in 2 tiers (normal, golden = +3 and a burst) plus 3 power-ups (speed burst, ghost = pass through tails for 3 s, shrink rival or magnet), each spawn telegraphed.
- **Stages:** an authored arena per round, or a rotation of 3 named arenas (open field, pillars, corridors), each with a different layout rule.
- **Bosses:** not standard; optionally a giant-bot round.
- **Goals:** first to 3 round wins, length milestones, per-arena best, 3-5 achievements.
- **Meta:** persisted stats (wins, longest snake, per-arena bests).
- **Fairness:** no mirror starts in a deterministic sim (offset or randomized spawns), and a tie-break rule (sudden death, shrinking arena, longer snake wins) so no round ends in a draw.

## Match-3 / puzzle

- **Threats (blockers):** 3-4 kinds that change what you aim for: ice or crate (match beside it), chained tile (match it twice), spreading slime (grows if ignored), bomb tile with a move countdown.
- **Pickups:** special pieces from 4, 5 and L matches (line clear, area bomb, color bomb) plus 2-3 boosters (hammer, shuffle, +5 moves).
- **Stages:** 12-20 authored levels in 3-4 named worlds, each world introducing one blocker or objective type; every 4th level a harder gate level.
- **Bosses:** optional boss level per world (a blocker-heavy board).
- **Goals:** varied level objectives (score, clear N ice, drop N items, collect colors) under a move limit; 1-3 stars per level.
- **Meta:** stars unlock worlds; a level map with progress persisted.
- **Logic puzzles (sokoban, sliding, circuits):** 15-30 authored levels, 3-4 mechanics introduced one per world, undo, restart and one hint per level.

## Survivors-like / arena shooter

- **Threats:** 6+ enemy kinds that change movement: swarmer (crowds), charger (telegraphed dash), spitter (keep moving), tank (kite it), splitter (splits on death), exploder (keep distance).
- **Elites:** a larger, outlined variant every 1-2 min that drops a chest; a mini-boss at 3-5 min with 2 telegraphed attacks; a final boss or a survival timer as the end (10-15 min).
- **Pickups:** XP gems, heal, magnet (vacuum all XP), screen-clear bomb, chest (free upgrade).
- **Upgrades:** 8-12 weapons and passives, pick 1 of 3 per level, max level 5, 1-2 evolutions.
- **Stages:** 1-2 named maps with different layouts (open field, corridors) and a wave table authored by minute.
- **Goals:** survive timer, kill counter, minute banners, 3-5 achievements that unlock characters or weapons.
- **Meta:** 2-3 characters with different starting weapons; gold buys 3-5 permanent stat upgrades.

## Platformer

- **Threats:** 4-5 kinds: walker (stomp it), flyer (time it), shooter (approach under fire), spikes or pits, moving or crumbling platforms; plus 1-2 traversal mechanics (spring, wall jump, dash) introduced over the levels.
- **Pickups:** coins or gems, 3 hidden stars per level, health, 1-2 power-ups (double jump, shield).
- **Stages:** 6-9 short authored levels in 3 named worlds, each world introducing one mechanic and one enemy; a checkpoint mid-level.
- **Bosses:** 1 final boss with 2-3 telegraphed patterns (one per world in a longer game).
- **Goals:** level clear, 3 stars per level, time and deaths per level; a level select showing stars.
- **Meta:** stars unlock the final level; best times persisted.

## Twin-stick / roguelite

- **Threats:** 5-6 enemy kinds with distinct patterns (chaser, shooter, spray turret, dasher, shielded front, summoner).
- **Elites:** champion modifiers (fast, shielded, splitting); a boss per floor with 2-3 telegraphed patterns.
- **Pickups:** health, currency, keys or bombs; 10-15 items that change how you play (piercing shots, orbiting blades, dash damage), picked 1 of 3 after a room or from a chest.
- **Stages:** 2-3 named floors of 5-8 rooms assembled from 8-12 hand-authored room layouts, with a shop and a treasure room per floor.
- **Goals:** floor clears and boss kills; a run summary.
- **Meta:** unlocks (a character or starting item) after milestones; one permanent currency.

## Tower defense

- **Threats:** 5-6 enemy kinds that change placement: basic, fast (needs slows), armored (needs heavy hits), flying (ignores the path), swarm (needs splash), healer or shielder.
- **Towers (pickups):** 4-6 tower roles (single target, splash, slow, anti-air, support), each with 2-3 upgrade tiers or a branch; sell and refund.
- **Stages:** 3-5 authored maps with named layout differences (long single path, split path, flying lane, few build pads).
- **Bosses:** a boss wave every 5 waves (high HP plus one ability).
- **Goals:** 10-20 waves per map, lives, 1-3 stars per map by lives left, an early-call bonus.
- **Meta:** stars unlock maps (optionally tower upgrades).

## Top-down action (adventure, brawler, hack-and-slash)

- **Threats:** 4-6 enemy kinds needing different answers: rusher, ranged, shielded front (flank it), area slam (step out), summoner.
- **Elites:** 1-2 mini-bosses and a final boss with phases.
- **Pickups:** health, currency, keys; 2-3 abilities or tools gained over the game that open routes or tactics (bomb, dash, bow).
- **Stages:** 3-4 authored areas or dungeons with named differences (archer forest, ice with sliding floors, lava rooms), each introducing a mechanic.
- **Goals:** area objectives (collect 3 keys, rescue someone), a map with completion percent.
- **Meta:** heart containers and weapon tiers, kept in the save.

## Racing

- **Threats:** 3-4 track elements that change the line: hairpins, hazards (oil, jumps, boost pads), rivals with 2-3 personalities (blocker, fast but sloppy), a weather or night section.
- **Pickups:** boost pads; 3-4 items if arcade (none for a sim: say so as the design reason).
- **Stages:** 4-6 authored tracks in 2-3 named settings, each with a signature feature (a jump, a shortcut, a narrowing bridge).
- **Bosses:** a champion rival race at the end of a cup.
- **Goals:** cups of 3 tracks, position medals, lap and ghost times, time trial.
- **Meta:** 3-4 cars with different handling unlocked by cups.

## Card / deck builder

- **Threats:** 6-10 enemy kinds with visible intents (attack, block, buff, debuff, summon) that change which cards you play.
- **Elites:** 2-3 elites per act; a boss per act (1-2 acts) with a unique rule.
- **Pickups:** 25-40 cards in 3-4 archetypes with upgrades; 8-15 relics that change rules; gold; potions.
- **Stages:** a branching map per act with node types (fight, elite, rest, shop, event); 2-3 named acts.
- **Goals:** reach and beat the act boss; a run summary.
- **Meta:** cards or a character unlocked after runs; optional difficulty levels.

## Generic fallback

- **Threats:** 3-5 kinds, each requiring a different response.
- **Pickups:** 2-3 kinds (a resource plus 1-2 power-ups or tools).
- **Stages:** 3 authored, named stages or areas, each introducing one new element.
- **Bosses:** one climax (a boss, a final level or a last wave) when the game has combat or a climax.
- **Goals:** a new goal or reward every 1-2 minutes; a victory end, or missions and medals when endless.
- **Meta:** best score plus one unlock track when replay is expected.

## Feel presets

The core loop's feel as numbers, agreed in the interview before production art: `pixelriver feel init
--preset <id>` writes `design/feel.md` with one of these sets in `## Contract`, and `pixelriver scenario
run` measures every row (`pixelriver feel check`: pass, miss, unmeasured). They are **start values for
the owner to change, never limits**: a row the owner disagrees with is changed or dropped in their
words (its Why says so), and a game adds the outcomes its own loop has. Event names are
suggestions: rename them to the events the game emits (`objective_complete` is the kit's own,
`run_start` the starters'). The combat rows read the kit's `hit` event (`emit('hit', { source,
target, targetKind, amount, killed })`, once per landed hit; pixelriver-build references/playtest-kit.md);
a puzzle, platformer or racing game uses `gap`, `rate` and `count` over its own events and needs
no combat row. A hybrid takes the core genre's set plus the rows of the other's signature system;
nothing fits: `generic`. Ask the owner the questions behind the rows ("how many hits should a
normal enemy take?", "how often should a checkpoint come?"), and record their words.

### Action / ARPG (top-down action, hack-and-slash, brawler): `action-rpg` (also `arpg`, `action`, `top-down-action`, `hack-and-slash`, `brawler`)

| Metric | Target | Why |
|---|---|---|
| hits-to-kill fodder | 1-3 | fodder dies fast: the player feels strong from the first pack |
| hits-to-kill elite | 5-8 | an elite is a short duel, not a sponge |
| time-to-kill boss | 30-90 s | a boss has phases but ends before it drags |
| time-to-kill fodder by player | <= 1.5 s | one enemy never soaks a whole combo |
| kill-share player | >= 70% | the player, not the companions or the environment, wins the fights |
| gap pack_spawned -> pack_cleared | <= 15 s | seconds per pack clear |
| rate hit | >= 30 | landed hits per minute: the loop stays busy |

### Shooter (arena, twin-stick, survivors-like, shmup): `shooter` (also `arena-shooter`, `twin-stick`, `survivors`, `survivors-like`, `shmup`, `roguelite`)

| Metric | Target | Why |
|---|---|---|
| hits-to-kill fodder | 1-2 | fodder pops: aim matters, not patience |
| hits-to-kill elite | 4-10 | an elite asks for focus fire |
| time-to-kill * by player | <= 2 s | a target drops soon after the player commits to it |
| kill-share player | >= 80% | the player earns the kills, not the auto-weapons or allies alone |
| gap wave_start -> wave_cleared | 20-60 s | waves end before they blur together |
| rate hit | >= 40 | landed hits per minute |

### Platformer: `platformer` (also `platform`, `precision-platformer`)

| Metric | Target | Why |
|---|---|---|
| gap checkpoint -> checkpoint | 20-60 s | a checkpoint every 20-60 s of play |
| gap death -> respawn | <= 1 s | a retry is instant |
| rate death | <= 2 | deaths per minute of a first-timer (the novice bot) |
| gap level_start -> level_complete | 60-180 s | a level is a short, complete challenge |
| rate jump | >= 10 | the core verb is in constant use |

### Puzzle (match-3, logic, sliding, physics): `puzzle` (also `match-3`, `match3`, `logic`, `physics-puzzle`)

| Metric | Target | Why |
|---|---|---|
| gap puzzle_start -> puzzle_solved | 30-180 s | one puzzle fits one sitting |
| gap fail -> retry | <= 1 s | a mistake costs seconds, not a trip through a menu |
| rate move | >= 6 | the player acts more than waits |
| gap objective_complete -> objective_complete | 60-120 s | a new goal every 1-2 minutes |

### Racing: `racing` (also `racer`, `kart`, `driving`)

| Metric | Target | Why |
|---|---|---|
| gap lap_start -> lap_complete | 40-90 s | a lap is short enough to learn |
| gap crash -> back_on_track | <= 2 s | a crash costs time, not the race |
| count overtake | >= 3 | a race has passes, not a procession |
| rate boost | >= 2 | the speed verb comes up every half minute |

### Survival (crafting, base defense, horde): `survival` (also `crafting`, `survival-craft`, `horde`)

| Metric | Target | Why |
|---|---|---|
| gap run_start -> threat_spawned | <= 60 s | the first threat arrives in the first minute |
| rate resource_gathered | >= 4 | gathering keeps the hands busy |
| hits-to-kill fodder | 2-4 | threats take effort but never stall the loop |
| rate death | <= 0.5 | the novice bot survives its first nights |

### Strategy (tower defense, RTS, tactics): `strategy` (also `tower-defense`, `td`, `rts`, `tactics`, `auto-battler`)

| Metric | Target | Why |
|---|---|---|
| gap wave_start -> wave_cleared | 30-90 s | a wave is one plan carried out |
| rate decision | >= 4 | a meaningful choice (build, place, command) every 15 s |
| rate leak | <= 1 | leaks per minute of a novice: pressure without a rout |
| gap objective_complete -> objective_complete | 60-120 s | a new goal every 1-2 minutes |

### Any other game (the generic fallback): `generic` (also `other`, `none`)

| Metric | Target | Why |
|---|---|---|
| gap run_start -> objective_complete | <= 60 s | the first goal lands within a minute |
| gap objective_complete -> objective_complete | 60-120 s | a new goal or reward every 1-2 minutes |
