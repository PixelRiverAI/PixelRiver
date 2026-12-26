---
name: pixelriver-new-game
description: Start or resume a PixelRiver game in Studio or the coding agent. Turn a pitch, notes, images or a blank folder into a design, look and playable game. Use for new projects, Studio briefs, design reviews and one-shot "just build me a ..." requests.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver new game

From a pitch into the build: at once on a clear order, else over a look and a design they approved. Interview, design
and write the pages yourself: a helper has not heard the owner.

**Run `pixelriver status` first, also after a compaction.** Its first line says building, finishing or done: this skill
is over, load `pixelriver-build`. A round is open: run the command status names for it (Picking up, below), start nothing
new.

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## First turn

1. Unless the `pixelriver` skill did it: `pixelriver detect --json`, then `pixelriver init --mode new --title "<working
   title>"`. Paste their request word for word into `pixelriver/sources/brief.md` (hooks record requests only once the
   build runs). Read each context file `detect` lists, pictures too, and never edit them.
2. If `git rev-parse --show-prefix` fails (no repository) or prints a path (the folder is inside a parent repository),
   run `git init` here and say so in one line: each milestone gets a commit. Empty output: leave it. Never change their
   git config.
3. Choose the way in:

   | When | Way in |
   |---|---|
   | An order ("go make me a game about moths", "just build it") with none of the next row, "no questions", or nobody there (`PIXELRIVER_UNATTENDED=1`, `CI=true`) | **Build:** `pixelriver guide one-shot` |
   | "Let's make a game", no idea or a vague one; they ask for Studio, the interview, or the look or design first; the `start:` line says they chose it | **Studio:** `pixelriver guide studio-interview` |
   | The same, in chat: they ask, `interviewMode` in `pixelriver status --json` is `agent`, or Studio cannot open | **Chat:** `pixelriver guide interview-guide --section "Do this"` |

   A handheld player game: write that target in the plan; `pixelriver guide handheld` comes with the build.

## The way to the first code

These are the interview's steps. Open each page at its step, not before.

| Step | Page |
|---|---|
| 1. Interview: settle what the next section lists | the way in, above |
| 2. Services: what may make the art and sound, what may be spent | `pixelriver guide services-exchange` |
| 3. The look. A frame they chose in Studio is locked as it is. An open look: a style round, then target frames they mark | `pixelriver guide style-round`, then the `pixelriver-target-art` skill |
| 4. The design: the pages that decide the game, and the plan | `pixelriver guide design-round` |
| 5. The design goes back to them; the build starts on their yes | `pixelriver guide design-round --section "4. On their reply"` |
| 6. The build | the `pixelriver-build` skill |

**In the interview two approvals come before the first code: the look, then the design.** The CLI refuses
`stage=building` and the starter until both (or their order) are on record. "You decide", a saved brief or an
acknowledgement is neither. After their yes never ask again. They asked only for a design: stop there.

## What to settle

Skip what they already told you. Ask only about choices that change play, at most three at a time, each with your
proposal as the default.

- **The verbs and the loop:** what the player does every few seconds, how a run is won and lost.
- **The signature hook:** the one thing that makes this more than the game it resembles ("Suika, but every chain melts
  a blocker"). It lives in the main mode, behind the big Play button, never only in a side mode.
- **Named games: Take / Keep / Do not take.** Take: what this game wants from it. Keep: what stays of the original
  (camera, layout, rules). Do not take: what would make this a copy (its characters, its world, its signature trick). A
  departure from the original is a question of its own with the original as the default, never folded into a proposal.
- **Camera before pictures,** since a frame from the wrong camera sets the bar for another game.
- **Their words are requirements.** Every concrete wish keeps its exact counts, colours and numbers and becomes
  something a player can see in the game. A limit they set ("no power-ups") is a hard cap.
- **The size is theirs.** Never shrink what they asked for. Order the milestones so that each one is a complete, better
  game: a huge vision starts with a small whole game.
- **Playtime, not hours.** Ask how long a first playthrough should be. A time budget exists only when they name a time
  (`pixelriver project set budget.hours=<h> budget.by=user`).
- **Content:** kinds that each change what the player does, proposed as a menu with counts
  (`pixelriver guide genre-content`; its design method is for puzzles, rooms, fights and bosses).
- **Every input in every game:** keyboard and mouse, a standard gamepad, touch. Never ask for a primary one, never cut one
  for time. Only their own words drop one.
- **The stack,** said in one line with its reason: 2D action Phaser; 3D Three.js; cards, boards and text canvas or DOM;
  Babylon.js Lite only when they name Babylon or Havok (players then need a WebGPU browser). An engine they name wins;
  `pixelriver playtest` is for web games. Phones: landscape for a wide view, portrait for a tall one.
- **A place, a hero, a title and menus only this game could have.** Propose more than the safe version: left to itself a
  design drifts to the genre's average look, menu and names (title and cast: `pixelriver guide interview-guide --section
  "7. Naming"`).

**Pictures.** Offer target frames in every game, a simple one too: mock screenshots of their game that they mark until
the look is right, or a picture they already have. They never ship in the game, not even cropped. Your host's own image
tool, Codex on the user's plan and frames drawn in code cost no money here; a paid key needs their words or a recorded
allowance. A provider or model they named is their choice: record it (`pixelriver project set
services.imageProvider=openai --user-approved "<their words>"`, or `codex`) and go on.

**"You decide"** hands you that one choice: pick, say it in one line, record it as your assumption.

## Picking up

- **An interview or a design review:** run the `pixelriver home --wait-for <round> --json` line status prints. The link
  is lost: `pixelriver home --interview --json` with no plan prints it again.
- **A look round:** `pixelriver turn` prints its link line, `pixelriver turn wait` collects what they sent.
- **A brief they already sent** is `gameBrief` in `pixelriver status --json`: never ask any of it again.
- **Nothing open:** read `game.md`, `design/` and `art/direction.md`, then go on at the first step not done.
