---
name: pixelriver-new-game
description: Start or resume the PixelRiver new-game interview in Studio or the coding agent. Turn a pitch, notes, images or a blank folder into a design, a chosen look and a playable game. Use when pixelriver routes a new project here, the user asks to build a game, a Studio brief or design review needs a response, or for one-shot "just build me a ..." requests.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver new game

Turn the user's idea into a playable loop, wiki, visual target and plan. You supply the creative
questions across hosts. Studio presents them by default.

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

## First turn

1. If the `pixelriver` skill has not already done it: `pixelriver detect --json`, then
   `pixelriver init --mode new --title "<working title>"` (from the pitch, else the folder name).
   Read `pixelriver status --json` before asking. For an existing `interview` or design in progress,
   use **Resuming an interrupted interview** below.
   Handle one-shots, no questions and unattended runs per **One-shot requests** after steps 2–4.
2. If `git rev-parse --show-prefix` fails (no repository) or prints a path (the folder is inside a parent repository),
   run `git init` in it and tell the user in one line (each milestone gets a commit). Empty output: the folder already
   is the top of its own repository; leave it. Never change their git config.
3. `pixelriver capabilities --json` plus native image tools determine the image offer. Run
   `pixelriver playtest install-browser` only after scaffold and `npm install`.
   `pixelriver capabilities --host --tools <comma-separated names> --json` gives the host profile
   ([starter.md](references/starter.md) for effort, cost and consent). Check services via SessionStart,
   `pixelriver services status`, or on Codex `services_status`.
4. Read and cite each context file `detect` listed, including images. Never edit them.
   Use any saved `gameBrief`. Skip settled choices.
5. Honor their explicit request, else `interviewMode` (Studio → Settings → Interview mode).
   If `gameBrief` already settles the first batch, go straight to the services check.
   - **PixelRiver (`studio`, default).** Read [the Studio handoff](references/interview-guide.md#studio-interview).
     Run `pixelriver home --interview --json`. With a pitch or notes, add `--plan .pixelriver/plan.json`
     with three tailored questions and optional named art suggestions. Share its link line, then run
     `pixelriver home --wait-for <round> --json` with the returned ID. On `chat`, answer in Studio
     with `home --reply-to` as in the handoff and wait again. For `styleTarget` follow
     [the ImageGen reply steps](references/interview-guide.md#studio-chat). Only `sent` settles the round.
   - **In agent (`agent`) or Studio inaccessible.** Use chat. Reflect their pitch and ask batch 1
     including the image offer. With no pitch start with “What would you love to play?”

## How to ask

- **Studio** presents three questions one at a time, then offers more. **In chat** ask up to
  three per round with defaults. Use the host's question tool or number them and end your turn. An acknowledgement is no answer
  (`pixelriver guide question-handoff`). Never build while one is open.
- **"You decide" means decide.** Pick, say it in one line, record it as an agent choice (an
  assumption), never as the user's decision. It hands you that choice, never the build (the interview flow, step 5).
- Ask only about decisions that change play. Explain choices briefly. Show interest in specifics,
  push back gently and narrow a huge vision to a finite, genre-complete game.
- Never ask the user to run, test or install anything but what an `owner:` line hands them; one gate: the M1
  checkpoint (pixelriver-build).

## What to settle

Adapt the order to what they already told you; skip what is answered.

1. **Hook and verbs.** Steer to what the player DOES: "Name three things you have to be able to do in the game." Then
   the core loop and how a run is won or lost. **Name the signature hook**: the one thing that makes this more than
   the game it resembles ("Suika, but every chain melts a blocker"). It lives in the main mode, behind the big Play
   button, never only in a side mode; it goes on `design/scope.md` `## Signature hook` and the critic checks it there.
2. **Perspective and camera** (2D or 3D, side-on / top-down / third-person…), before images: a target frame from the
   wrong camera is a bar for a different game. **A named reference game:** every departure from it (camera, scroll
   direction, where targets sit, a core scoring or fail rule) is its own question with the original as the default,
   never folded into a proposed default; write what stays as a `Keep:` list under `design/concept.md` `## References
   and inspirations`. With a web search tool listed, a quick lookup of the original's camera, layout and scoring may
   come first.
3. **Platform, inputs and stack.** Design every action and menu for keyboard and mouse, a standard gamepad
   and touch in every game. Never ask for a primary input. Keep all devices regardless of platform or budget
   unless the user explicitly excludes one (record their words in a `[^interview]` footnote).
   Pick the phone orientation from the camera (landscape, with the rotate
   card, for wide or diagonal scrolling; portrait for a tall view; else any). Use the chosen platform.
   With it open, ask only for a named engine, otherwise default to **web**, stack from the design:

   | The game is mostly | Stack |
   |---|---|
   | 2D (action, platformer, arcade, top-down, shmup) | Phaser + Vite + TypeScript |
   | 3D | Three.js + Vite + TypeScript |
   | UI, cards, board, puzzle, text | DOM/Canvas + Vite + TypeScript |
   | 3D, only when the user asks for Babylon or Havok | Babylon.js Lite + Havok + Vite + TypeScript (WebGPU only: players need a WebGPU browser) |

   State it in one line with the reason and the orientation ("Phaser + Vite + TypeScript, landscape
   on phones: fast 2D sprites, a sideways street. Or say what you'd rather."), recorded at the design
   step (references/design-round.md §2). A non-web engine: proceed; `pixelriver playtest` is web-only.
4. **How much to build now, and how involved they want to be.** Infer the shape of work from the pitch,
   quality, first playthrough and any content or time constraints. Honor an explicit choice. Never ask for
   a separate project scope selection. Record the shape as *demo*, *vertical slice*, *full game*,
   *staged* or *exploration* (references/interview-guide.md §6). "One-shot" describes involvement. One-shot,
   vertical slice or "make it polished" → a polish milestone is mandatory.
   **Time budget and playtime.** Use Studio's hours and first playthrough when specified. Propose
   remaining values in the review. For chat, one short question with options from
   `pixelriver budget suggest --genre <closest> --shape <shape>` (add `--polish` when they asked for a
   polished result, "polished demo" or "fully polished", and named no hours: 5 h): "About 4 hours
   of building for a 5-minute first playthrough (small and complete); or Tiny (about 1 hour for a 1-2 minute
   game; one critic round, the playtest gate and an independent audit; it starts finishing by 0:42, earlier once
   that round is in and what it could not improve is written down (from about 0:30), and may end before the hour
   is up; by 0:36 if you say stop when done), 2 h / 3 min (a tight toy), 5 h (more polish), or 8 h / 15 min
   (bigger); or no time limit. Or I'll go with 4 h / 5 min."
   Where the host profile says workflows need opt-in, this chat question also carries the workflows
   consent clause (references/starter.md), never a fourth question. Record the answer at once:
   `pixelriver project set budget.hours=4 budget.playtimeMinutes=5 budget.by=user` (Tiny: `budget.hours=1
   budget.playtimeMinutes=2`; `by=brief` when the request stated it, `by=agent` when you chose), plus
   `handsOff=true --user-approved "<their words>"` only on their own words that the build runs without them (refused
   without; `control=close` for one who wants to OK each part; never asked bluntly)
   and the Game Targets aim from their words (`pixelriver targets aim`; `pixelriver-target-art`
   references/game-targets.md §1); "no limit" sets no budget. Their "stop when done": `pixelriver project set
   budget.floorAt=<m> --user-approved "<their words>"`, `<m>` 60% of the budget (36 at 1 h): Finishing may start
   there, not at 70%. The budget sizes the whole build (`pixelriver-build` references/budget-mode.md).
   **Propose the content as a menu with counts** from
   [references/genre-content.md](references/genre-content.md) for the closest genre, at the tier
   the budget gives. "You decide" or a hands-off user gets that tier's set, not the smallest; the user's own
   limits ("no power-ups", "keep it tiny") are hard caps.
5. **Target images: always offer them, and strongly recommend them, even for a simple game**
   (next section). First, while the look is open (no picture or named look; only "2D", "3D" or
   "pixel art"; asked for styles): the style round, references/style-round.md.
6. **Art direction, concrete.** Propose it yourself so they can just say yes: hex palette with roles, camera,
   on-screen sizes, silhouettes, shading/lighting, animation style, UI typography, an avoid-list. "Modern retro" and
   an empty palette are not a spec. Pixel art (`pixelriver-target-art` references/pixel-art.md), a picked style's
   recipe, the creator's own spec and picture: which wins, references/design-round.md §2.
7. **Audio direction.** Music per scene (mainstream genre anchor first, lead instrument, tempo,
   mood as an arc) and a sound for every player action and game event. Default: synthesized Web
   Audio SFX plus procedural music loops.
8. **Title.** A working title is fine; ask only near the end. One you coin, and the cast's names:
   references/interview-guide.md §7.

## Target images (never skip the offer)

Studio's **Art & Sound Direction** step is the offer. Honor picks and marks (`pixelriver-target-art`
references/game-targets.md §4). Never generate extras without a request. Check capabilities after key setup.
In chat put the offer in your first batch about a known game, from `pixelriver capabilities`:

- Always: "Do you have any images of the look you want: a screenshot of a game, a sketch, a
  photo? Paste it or give me the path." Its style: references/style-round.md, the picture path's six steps.
- **A generation capability exists** (an image provider, or your host's own image tool): "If not, I
  can generate target frames, mock screenshots of your game; you mark what you like and dislike
  until the look is right. I strongly recommend it, even for a simple game."
- **No capability:** say you can't generate images here and strongly recommend a picture (a
  screenshot of a game they like is the best shortcut); else a target frame drawn in code
  (the default), or a written art direction. To choose a look without a key, offer the Style Browser
  (`pixelriver styles browse`): 82 of its 112 styles show a picture an agent built in code.

Make any missing frames with `pixelriver-target-art` (core gameplay first),
`--purpose target`, saved to `.pixelriver/drafts/images/`, started in the background in the design round
(references/design-round.md §1). The look review, its rounds, the lock with its Game Targets, a delegated pick
("you choose") and a decline follow `pixelriver-target-art`. **Once the look is locked, plan the art from it:** read
`pixelriver-target-art` references/matching-the-look.md (a tool step, every time), then fill
`art/direction.md` `## Look breakdown` per art aspect before the build starts. Target images
never ship inside the game, not even cropped or sliced.

## Services and sources

Read [references/services-exchange.md](references/services-exchange.md) first (a tool step). Record
the traits (`pixelriver project set traits=2d,pixel-art`) and check available sources with
`pixelriver-services`. Studio already offered connections. In chat use one message with at most
two questions. Never ask twice. You never see, ask for or type a key.

## The interview flow

1. **Round 1.** Use the sent Studio brief, including follow-ups and image choices. In chat give the pitch read-back and
   batch 1 (most consequential open choice, scope with budget and content, image offer).
2. **Services.** The services check above may make target frames possible.
3. **More rounds only while needed:** you are done interviewing when **concept, core loop, scope
   and art direction can be written with no placeholder** (unknowns go to `## Open questions`).
   Ask only what blocks a page, on the same surface. Offer the rest as editable design choices.
4. **Design round.** On every host the interview stays with you, and you write the pages and the plan
   inline: page writing goes to a workflow or subagents only when clearly faster. Chapters and a line at its start and
   end: references/starter.md §6. Read [references/design-round.md](references/design-round.md) first (a tool step,
   every time) for the order, pages, plan, save and read-back. In Studio, settle any open look,
   deliver the design as a review round and wait. In chat end the turn on the read-back.
5. **On their reply to the read-back:** references/design-round.md §4 (a tool step, every time). The look is
   settled first (locked: their picks, notes and new versions; or waived in their words), then their changes,
   `verified`, the save and `pixelriver project set stage=building --user-approved "<their reply, word for word>"`.
   The CLI refuses that stage and the stack scaffold while any of it is owed, and says what
   (`pixelriver status`, its `start:` line).

## Write it down (scaled to the game)

Every standard page gets real content (no `TODO(pixelriver)`), with the user's words on `design/scope.md`
`## Asked for`: references/design-round.md §2. The page count follows the game's size:
- **A small game** (one mode, about 10 minutes of play or less; Tiny is one): `game.md`, the design pages,
  `art/direction.md` and `plan.md` in full; the other standard pages a few honest lines (`status: stable`) the
  build extends. One entity page, the player character (plus a boss or mechanic a milestone is built around);
  other kinds are rows on `design/progression.md` `## Content roster`. Decision pages you write: only the visual target at
  a lock and a title you coined (stack and shape of work: lines on `tech/stack.md`, `design/scope.md`). Leave most
  of the session for building.
- **A bigger game:** entity pages for the characters, enemies, levels, mechanics and items; decision pages for the
  stack, the shape of work, the visual target and a coined title.

## The plan (`pixelriver/wiki/plan.md`)

Tasks `- [ ] <task> — accept: <in-game observable>` under `### M<n>: <outcome>`; M1 the whole loop playable; an
art trial where `pixelriver-target-art` references/art-trial.md says one is needed; the fixed `## Finishing` kept
as it is; a small game 3-5 milestones, about 15-20 tasks. The rest: references/design-round.md §3.

## Then build

If they asked for a game, load `pixelriver-build` and go straight into it after their go-ahead on the read-back,
without asking permission again: its done rule holds, and a milestone is not a stopping point. Only a design or
plan: stop after the summary.

## One-shot requests ("just build it")

"Just build it": ONE compact batch of at most 3 questions; "no questions, just make it": none, and a fixed order
before any M1 code. Read [references/one-shot.md](references/one-shot.md) first (a tool step). With no questions,
load `pixelriver-build` right after it, before any step you hand to a helper.

## Resuming an interrupted interview

Use `pixelriver status --json` and [the Studio handoff](references/interview-guide.md#studio-interview)
to resume a pending round or apply a sent reply. A fresh plan replaces the round.
Read `game.md`, the design pages and `art/direction.md`; continue from what is recorded (chosen
frames are already the bar). With "Pending lock", run `pixelriver targets show` first and act on rounds
already sent (summary, then a round or the lock); unsent, with its link line lost:
`pixelriver targets review` with no files. Ask only what is still open.
