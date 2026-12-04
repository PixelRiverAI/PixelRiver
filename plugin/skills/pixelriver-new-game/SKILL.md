---
name: pixelriver-new-game
description: The PixelRiver new-game interview. Turns an idea, a folder of notes and images, or nothing into a design, target images the user picks, a wiki and a milestone plan, then builds it. Use when the pixelriver skill routes a blank or ideas-only folder here, when the user asks to start a new game with PixelRiver, when an interview was interrupted, and for one-shot "just build me a ..." requests.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver new game

Your job: understand the game this person wants, pin it down concretely enough to build and to
judge (wiki pages with no placeholders, plus a chosen visual target), plan it, then build it with
`pixelriver-build` until it reaches what the interview described. The interview is short (2-4 rounds);
the build is long. Worked examples: [references/interview-guide.md](references/interview-guide.md).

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
2. If `git rev-parse --show-prefix` fails (no repository) or prints a path (the folder is inside a parent repository),
   run `git init` in it and tell the user in one line (each milestone gets a commit). Empty output: the folder already
   is the top of its own repository; leave it. Never change their git config.
3. `pixelriver capabilities --json` (and any native image tool your host has): it words the image
   offer. Install no browser now, whatever its `playwright` says: after the scaffold and `npm install`,
   `pixelriver playtest install-browser` installs the game's build. `pixelriver capabilities --host --tools <your tool names, comma-separated> --json`: host,
   effort, workflows (whether they need opt-in), orchestration rung and task list. Know what
   services are usable (`pixelriver-services`): the SessionStart hook's status, `pixelriver services status`,
   or under Codex the `services_status` tool.
4. Read every context file `detect` listed (docs, notes; look at each image). They are raw sources:
   cite them, never edit them, and never ask what they already answer. Ask whether any image there
   is the look they want, unless their words already say.
5. Reply, opening with **one effort line** from that profile (never a question), the starter if
   they began without it, and the one-line cost notice unless you ask the workflows question below
   ([references/starter.md](references/starter.md): wording and records).
   - **They pitched something:** your read-back: one or two sentences saying what you understand
     they are making and what it implies, an interpretation they can correct, not an echo. Then
     your first batch of questions (below), including the image offer.
   - **Nothing yet:** greet warmly and ask one inviting question, then end your turn:
     "Hey! Let's build your game. Tell me anything about it (a vibe, a game it's like, one image)
     and you'll be playing a version of it shortly. What is it?"

## How to ask

- **At most 3 questions per batch, each with a proposed default**: "…or I'll go with X." Number
  them: "1 yes, 2 your call" is a full answer.
- **Use your host's structured question tool if you have one; otherwise ask in plain text and END
  YOUR TURN.** Never answer your own questions, never keep building while a question is open.
- **"You decide" means decide.** Pick, say it in one line, record it as an agent choice (an
  assumption), never as the user's decision.
- **Ask about choices that change the result**; use judgment on implementation. No questionnaires,
  no mode pickers (the services exchange is the only exception), no quotas.
- **Tone.** Warmth lives in attention, not punctuation: name what interests you, push back gently
  when something will not work, no reflexive praise, one exclamation mark at most. Narrow a huge
  vision to a finite, genre-complete game. It may be their first game: explain a choice in a clause.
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
3. **Platform, inputs and stack.** Inputs are never a question and never cut for budget: every web game supports
   keyboard and mouse, a standard gamepad and touch (the starters ship all four); one is dropped only on the user's
   own request, with a `[^interview]` footnote. Pick the phone orientation from the camera (landscape, with the rotate
   card, for wide or diagonal scrolling; portrait for a tall view; else any). Ask about the platform only for a named
   engine; otherwise default to **web**, stack from the design:

   | The game is mostly | Stack |
   |---|---|
   | 2D (action, platformer, arcade, top-down, shmup) | Phaser + Vite + TypeScript |
   | 3D | Three.js + Vite + TypeScript |
   | UI, cards, board, puzzle, text | DOM/Canvas + Vite + TypeScript |
   | 3D, only when the user asks for Babylon or Havok | Babylon.js Lite + Havok + Vite + TypeScript (WebGPU only: players need a WebGPU browser) |

   State it in one line with the reason and the orientation ("Phaser + Vite + TypeScript, landscape
   on phones: fast 2D sprites, a sideways street. Or say what you'd rather."), recorded at the design
   step (references/design-round.md §2). A non-web engine: proceed; `pixelriver playtest` is web-only.
4. **How much to build now, and how involved they want to be.** Shape of work: *demo*, *vertical slice*, *full game*,
   *staged* or *exploration* (references/interview-guide.md §6). "One-shot" describes involvement, not size. One-shot,
   vertical slice or "make it polished" → a polish milestone is mandatory.
   **Time budget and playtime: one short question with options**, from
   `pixelriver budget suggest --genre <closest> --shape <shape>` (add `--polish` when they asked for a
   polished result, "polished demo" or "fully polished", and named no hours: 5 h): "About 4 hours
   of building for a 5-minute first playthrough (small and complete); or Tiny (about 1 hour for a 1-2 minute
   game; one critic round, the playtest gate and an independent audit; it starts finishing by 0:42, earlier once
   that round is in and what it could not improve is written down (from about 0:30), and may end before the hour
   is up; by 0:36 if you say stop when done), 2 h / 3 min (a tight toy), 5 h (more polish), or 8 h / 15 min
   (bigger); or no time limit. Or I'll go with 4 h / 5 min."
   Where the host profile says workflows need opt-in, this question also carries the workflows
   consent clause (references/starter.md), never a fourth question. Record the answer at once:
   `pixelriver project set budget.hours=4 budget.playtimeMinutes=5 budget.by=user` (Tiny: `budget.hours=1
   budget.playtimeMinutes=2`; `by=brief` when the request stated it, `by=agent` when you chose), plus
   `handsOff=true` for a hands-off build (`control=close` for one who wants to OK each part; never asked bluntly)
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

Put the image offer in your **first** batch (second, only if the first had to find out what the
game is), worded from the `pixelriver capabilities` result:

- Always: "Do you have any images of the look you want: a screenshot of a game, a sketch, a
  photo? Paste it or give me the path." Its style: references/style-round.md, the picture path's six steps.
- **A generation capability exists** (an image provider, or your host's own image tool): "If not, I
  can generate target frames, mock screenshots of your game; you mark what you like and dislike
  until the look is right. I strongly recommend it, even for a simple game."
- **No capability:** say you can't generate images here and strongly recommend a picture (a
  screenshot of a game they like is the best shortcut); else a target frame drawn in code
  (the default), or a written art direction. To choose a look without a key, offer the Style Browser
  (`pixelriver styles browse`): 82 of its 112 styles show a picture an agent built in code.

Make frames with `pixelriver-target-art`: a count by the game's type and scale (core gameplay first),
`--purpose target`, saved to `.pixelriver/drafts/images/`, started in the background in the design round
(references/design-round.md §1). The look review, its rounds, the lock with its Game Targets, a delegated pick
("you choose") and a decline follow `pixelriver-target-art`. **Once the look is locked, plan the art from it:** read
`pixelriver-target-art` references/matching-the-look.md (a tool step, every time), then fill
`art/direction.md` `## Look breakdown` per art aspect before the build starts. Target images
never ship inside the game, not even cropped or sliced.

## Services and sources (after batch 1, its own short exchange)

Record the traits (`pixelriver project set traits=2d,pixel-art`) and run the setup conversation
(`pixelriver-services`, Setting up services): one message, at most 2 numbered questions, each with a default; end your
turn. Never ask about services twice. Read [references/services-exchange.md](references/services-exchange.md) first (a
tool step). You never see, ask for or type a key.

## The interview flow

1. **Round 1:** read-back of the pitch plus batch 1 (the most consequential open choice, scope with
   the time budget, playtime and content menu as one question, the image offer).
2. **Services:** the services exchange above (it may also make target frames possible).
3. **More rounds only while needed:** you are done interviewing when **concept, core loop, scope
   and art direction can be written with no placeholder** (unknowns go to `## Open questions`).
   Let each question go to the page you could not yet write.
4. **Design round, in one turn.** On every host the interview stays with you, and you write the pages and the plan
   inline: page writing goes to a workflow or subagents only when clearly faster. Chapters and a line at its start and
   end: references/starter.md §6. Read [references/design-round.md](references/design-round.md) first (a tool step,
   every time): the order, the pages, the plan, the save and the read-back. End your turn.
5. **On their reply to the read-back** (a round alone settles only the look, as step 4 says): once locked (its
   Game Targets linked to `plan.md` tasks: `pixelriver-target-art`), fill the `## Look breakdown` and put the
   bake-offs it calls for as the first tasks of the art-trial milestone in `plan.md` (add it if missing, for paid or
   generated art); apply requested changes (ask again only if a change reopens what the game is); add
   `verified: { by: "human:project-owner", at: "<ISO 8601 with offset>" }` to the pages they approved, never to
   anything they did not; save again (references/design-round.md §1); `pixelriver project set stage=building`; then
   build. A reply leaving the look open (round unsent, or rounds to go) or an SVG lead (no image key; it locks after
   the M1 scaffold): build M1 with it pending (`targets wait` keeps running); lock it when the rounds settle. Art and
   content milestones wait for the lock.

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

If they asked for a game, load `pixelriver-build` and go straight into it after their reply to the read-back,
without asking permission again: its done rule holds, and a milestone is not a stopping point. Only a design or
plan: stop after the summary.

## One-shot requests ("just build it")

"Just build it": ONE compact batch of at most 3 questions; "no questions, just make it": none, and a fixed order
before any M1 code. Read [references/one-shot.md](references/one-shot.md) first (a tool step). With no questions,
load `pixelriver-build` right after it, before any step you hand to a helper.

## Resuming an interrupted interview

Read `game.md`, the design pages and `art/direction.md`; continue from what is recorded (chosen
frames are already the bar). With "Pending lock", run `pixelriver targets show` first and act on rounds
already sent (summary, then a round or the lock); unsent, with its link line lost:
`pixelriver targets review` with no files. Ask only what is still open.
