# What a genre needs, and how to design it

The floor a player of each genre expects, and a short method for making the content good. Players judge a game against
its genre: a runner with one obstacle reads as unfinished however fine it looks.

## How to use it

- **Take the closest row** (a hybrid: the core genre's row plus the other's signature system) and propose it as a menu
  with counts: "5 obstacle kinds, 3 power-ups, 3 named stretches; or tell me smaller or bigger". The counts are a floor to
  exceed, not a target. Their own numbers win over the table.
- **Each kind changes what the player does** (jump it, slide under it, switch lane). A recolour, a bigger or a faster copy is
  no new kind, and neither is a cosmetic skin.
- **Places are authored and named,** each with a stated difference in play, not the same scatter on a new background.
- **Quiet games** (puzzle adventure, exploration, story, cozy, sandbox) need no threats, pickups, medals or timer, and no
  line that excuses them. Their kinds are places, tools, characters, puzzles, things to find.
- **A named classic,** or "a simple X", is bounded by the original's rules and content, plus a goal and polish.
- **Their limits are hard caps.** "No power-ups" means none. "Just a tiny prototype": write
  `minimal-by-request: <their words>` on `design/progression.md`. A kind their genre's players would miss that you leave
  out yourself goes on `design/scope.md` `## Out` with its design reason; "not asked for" is none.
- **Small on purpose** (they asked for it, or `pixelriver budget` says `small-complete`): one loop done really well with a
  start, a build-up and an ending; about half of a row, never under three kinds. Depth comes from feel and replay.
- The choice becomes `## Content roster` on `design/progression.md` (lint wants three kinds or more with a count), and each
  kind a criterion in the plan that a player can see.

## Genres

| Genre | At least | Often missing |
|---|---|---|
| Endless runner | 4 obstacle kinds with an answer each, 3 named stretches that change play, 2 power-ups, missions or distance goals | the first change within 45 s of a first run |
| One-button | 2 hazards that change the timing, 3 zones by score, medals | "7 to the next medal" on the game-over screen |
| Snake, arenas | walls and tails plus 2 arena hazards, 3 arenas with a rule each, 3 power-ups, 2 bot characters | uneven starts and a tie-break: bots in a fair mirror draw forever |
| Match-3 | 3 blockers that change what you aim for, special pieces from 4, 5 and L, 12 authored levels, varied objectives | a harder gate level every few levels |
| Logic puzzle | 15 authored levels, 3 mechanics brought in one at a time | undo, instant restart, a hint |
| Survivors-like | 6 enemy kinds that change how you move, elites that drop a chest, 8 weapons and passives picked 1 of 3, a boss or a survival end | waves authored by minute |
| Shoot 'em up | 5 formations, 3 weapons that aim differently, 3 stages, a boss with patterns per stage | a reason to fly into danger |
| Platformer | 4 enemy or hazard kinds, 2 traversal moves, 6 short levels in 3 worlds that each bring one idea, a boss | a checkpoint mid-level, a move worth mastering |
| Twin-stick, roguelite | 5 enemy patterns, elites with modifiers, 10 items that change how you play, 2 floors from 8 or more hand-made rooms, a boss per floor | a run summary that makes the next run tempting |
| Tower defense | 5 enemy kinds that change placement, 4 tower roles with upgrades, 3 maps of 10 waves, a boss wave | selling a tower, calling a wave early |
| Top-down action, action adventure | 4 enemy kinds that need different answers, 2 abilities that open routes, 3 areas with a mechanic each, a mini-boss and a final boss with phases | a map, a shortcut back |
| Racing | 3 track elements that change the line, 4 tracks with a signature feature, 2 rival characters, cups and ghosts | back on track within 2 s of a crash |
| Card, deck builder | 6 enemies with visible intents, 2 elites, a boss with its own rule, 25 cards in 3 archetypes, 8 relics that change rules, a branching map | turns that pose a real choice |
| Puzzle adventure | 12 puzzles or rooms in 3 places, 3 tools or rules that combine, a lock table (below), 2 secrets, an ending | trying again at once; a way back that got shorter |
| Exploration | 5 places that each hold something found nowhere else, 3 abilities that open more of the map, a landmark visible from each, 8 things to find | a reason to go back, a map that fills in |
| Story | 4 characters who each want something, 3 choices or finds the world remembers, 5 scenes in different places, an ending that answers them | something to do in every scene; text at the reader's pace |
| Cozy, simulation | 3 loops of different length (a minute, a day, a season), 10 things to make, grow or place, 3 characters with requests, a place that visibly changes | saving at any time; nothing lost by going slowly |
| Sandbox | 8 parts or materials that react to each other, 3 tools, 5 first goals the player may ignore, saving creations | undo; a start that is not an empty field |
| Anything else | 3 kinds of content that each change what the player does, 3 named places or stages, something new every minute or two, an ending or a reason to return | the next goal on screen |

## The design method

For anything with rooms, levels, puzzles, fights or bosses. Do it on paper, before you build the first room.

1. **Their wishes are numbered laws.** Check every room, fight and screen against them.
2. **What is locked by what.** One table for the whole map: | Place | Opened by | Found where | What it opens |. Walk it
   from the start: each key lies before its lock, nothing needed is behind itself, and after the opening there are two
   places to go. Seeing the goal before the way to it turns "where do I go" into "how do I get there".
3. **One idea a room, used three ways.** First safe and said by the room's shape, not by text. Then with something at
   stake. Then in a way that surprises. No solution comes twice, and never two new things at once.
4. **A fight on four lines:** where it starts, the player's way back, the enemies' road, what the ground changes.
5. **A boss asks for what was just learned.** It announces every act, turns the fight three times, and each turn asks for
   the same ability in a new way.
6. **Two bots prove it** (`definePlaytest({ bots })`, `pixelriver sweep`: `pixelriver guide playtest-kit`). One plays by
   the rules and wins. One only mashes and must not: if it wins, the design asks for nothing. For puzzles a solver finds
   the intended solution, and no much shorter one.
7. **Rhythm.** Something new every few minutes, a quiet place after each peak, the hardest part shortly before the end.

A large map or many puzzles are worth two or three separate drafts before you pick and merge.

## Feel presets

`pixelriver feel init --preset <id>` writes `design/feel.md` with a genre's start values for the core loop as numbers:
`action-rpg`, `shooter`, `platformer`, `puzzle`, `racing`, `survival`, `strategy`, `generic`. They are for you and the
owner to change, never limits: ask the questions behind them ("how many hits should a normal enemy take?") and add the
outcomes this game's own loop has. Rename the events to those the game emits. Combat rows read the kit's `hit` event; a
game without combat uses `gap`, `rate` and `count` over its own events.
