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

Run `pixelriver <command>` (`--json` when you parse the output; on Windows the Bash tool has it on PATH where
PowerShell may not). Where `pixelriver` is not found, run the stable
launcher: in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>`; in PowerShell, which
reads that `${...}` as empty, the path the session-start hook's `PixelRiver CLI:` line prints (before the first command,
`node "<this skill's folder>/../../cli/pixelriver.mjs"`).
Subagent prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path.
Load sibling skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>;
Copilot or VS Code: its skill tool or /pixelriver:<name>); only a host with none reads `<this skill's folder>/../<name>/SKILL.md`.
`pixelriver guide <name>` prints a skill's reference (no name lists them); prompts name that command, never a path into the plugin.

## First turn

1. If the `pixelriver` skill has not already done it: `pixelriver detect --json`, then
   `pixelriver init --mode new --title "<working title>"` (from the pitch, else the folder name).
2. If `git rev-parse --show-prefix` fails (no repository) or prints a path (the folder is inside a
   parent repository), run `git init` in it and tell the user in one line (each milestone gets a
   commit). Empty output: the folder already is the top of its own repository; leave it. Never
   change their git config.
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
  them so "1 yes, 2 your call" is a full answer. After batch 1, services get their own short
  exchange (below), asked once.
- **Use your host's structured question tool if you have one; otherwise ask in plain text and END
  YOUR TURN.** Never answer your own questions, never keep building while a question is open.
- **"You decide" means decide.** Pick, say it in one line, record it as an agent choice (an
  assumption), never as the user's decision. For how much content that is the tier the budget gives
  (`pixelriver budget`: small complete for a first playthrough of 10 minutes or less, else the
  genre-standard set), not the smallest version.
- **Ask about choices that change the result**; use judgment on implementation. No questionnaires,
  no mode pickers (the services exchange is the only exception), no quotas.
- **Tone.** Warmth lives in attention, not punctuation: name what interests you, push back gently
  when something will not work, no reflexive praise, one exclamation mark at most. Narrow a huge
  vision to a finite, genre-complete game. It may be their first game: explain a choice in a clause.
- Never ask the user to run, test or install anything; one gate: the M1 checkpoint (pixelriver-build).

## What to settle

Adapt the order to what they already told you; skip what is answered.

1. **Hook and verbs.** Steer to what the player DOES: "Name three things you have to be able to do
   in the game." Then the core loop and how a run is won or lost. **Name the signature hook**: the
   one thing that makes this more than the game it resembles ("Suika, but every chain melts a
   blocker"). It lives in the main mode, behind the big Play button, never only in a side mode; it
   goes on `design/scope.md` `## Signature hook` and the critic checks it there.
2. **Perspective and camera** (2D or 3D, side-on / top-down / third-person…), before images: a
   target frame from the wrong camera is a bar for a different game. **A named reference game:**
   every departure from it (camera, scroll direction, where targets sit, a core scoring or fail
   rule) is its own question with the original as the default, never folded into a proposed
   default; write what stays as a `Keep:` list under `design/concept.md`
   `## References and inspirations`. With a web search tool listed, a quick lookup of the
   original's camera, layout and scoring may come first (optional).
3. **Platform, inputs and stack.** Inputs are never a question and never cut for budget: every web
   game supports keyboard and mouse, a standard gamepad and touch (the starters ship all four, with
   pad hints, touch buttons and a rotate card); one is dropped only on the user's own request, with
   a `[^interview]` footnote. Pick the phone orientation from the camera (landscape, with the
   rotate card, for wide or diagonal scrolling; portrait for a tall view; else any). Ask about the
   platform only for a named engine; otherwise default to **web**, stack from the design:

   | The game is mostly | Stack |
   |---|---|
   | 2D (action, platformer, arcade, top-down, shmup) | Phaser + Vite + TypeScript |
   | 3D | Three.js + Vite + TypeScript |
   | UI, cards, board, puzzle, text | DOM/Canvas + Vite + TypeScript |
   | 3D, only when the user asks for Babylon or Havok | Babylon.js Lite + Havok + Vite + TypeScript (WebGPU only: players need a WebGPU browser) |

   State it in one line with the reason and the orientation ("Phaser + Vite + TypeScript, landscape
   on phones: fast 2D sprites, a sideways street. Or say what you'd rather."). Record the view at
   the design step: `pixelriver scaffold --orientation <o>` (`--pixel-art` only for pixel art; the
   `pixel-art` trait implies it); the M1 `pixelriver scaffold <stack>` applies it. A non-web engine:
   proceed; `pixelriver playtest` is web-only.
4. **How much to build now, and how involved they want to be.** Shape of work: *demo*, *vertical
   slice*, *full game*, *staged* or *exploration* (references/interview-guide.md §6). "One-shot"
   describes involvement, not size. One-shot, vertical slice or "make it polished" → a polish
   milestone is mandatory.
   **Time budget and playtime: one short question with options**, from
   `pixelriver budget suggest --genre <closest> --shape <shape>` (add `--polish` when they asked for a
   polished result, "polished demo" or "fully polished", and named no hours: 5 h): "About 4 hours
   of building for a 5-minute first playthrough (small and complete); or 2 h / 3 min (a tight toy),
   5 h (more polish), or 8 h / 15 min (bigger); or no time limit. Or I'll go with 4 h / 5 min."
   Where the host profile says workflows need opt-in, this question also carries the workflows
   consent clause (references/starter.md), never a fourth question. Record the answer at once:
   `pixelriver project set budget.hours=4 budget.playtimeMinutes=5 budget.by=user` (`by=brief` when the
   request stated it, `by=agent` when you chose), plus `handsOff=true` for a hands-off build
   (`control=close` for one who wants to OK each part; never asked bluntly) and the Game Targets
   aim from their words (`pixelriver targets aim`; `pixelriver-target-art` references/game-targets.md §1);
   "no limit" sets no budget. The budget sizes the content tier, milestones, critic rounds and
   done audit (`pixelriver-build` references/budget-mode.md).
   **Propose the content as a menu with counts** from
   [references/genre-content.md](references/genre-content.md) for the closest genre, at the tier
   the budget gives ("5 obstacle kinds, 3 power-ups, 3 named biomes and missions; or tell me
   smaller or bigger"). "You decide" or a hands-off user gets that tier's set; the user's own limits
   ("no power-ups", "keep it tiny") are hard caps.
5. **Target images: always offer them, and strongly recommend them, even for a simple game**
   (next section). First, while the look is open (no picture or named look; only "2D", "3D" or
   "pixel art"; asked for styles): the style round, references/style-round.md.
6. **Art direction, concrete.** Propose it yourself so they can just say yes: hex palette with
   roles, camera, on-screen sizes, silhouettes, shading/lighting, animation style, UI typography,
   an avoid-list. "Modern retro" and an empty palette are not a spec. Pixel art: build it from
   `pixelriver-target-art` references/pixel-art.md (default 640x360 with wide, layered scenes, chunky
   320x180 only for a retro feel; player size, colour ramps, light, the crisp rules); the picked style's
   defaults and recipe win over these (`pixelriver styles show`), and the creator's own spec wins over
   both: keep theirs and log each departure (`pixelriver-target-art` references/style-recipes.md). A
   creator's picture's measured art grid and sizes (`styles guess` prints `art grid:`) win over the
   style's default resolution: draw at that grid (`pixelriver scaffold --pixel-art --short <its rows>`).
7. **Audio direction.** Music per scene (mainstream genre anchor first, lead instrument, tempo,
   mood as an arc) and a sound for every player action and game event. Default: synthesized Web
   Audio SFX plus procedural music loops.
8. **Title.** A working title is fine; ask only near the end. One you coin, and the cast's names:
   references/interview-guide.md §7.

## Target images (never skip the offer)

Put the image offer in your **first** batch (second, only if the first had to find out what the
game is), worded from the `pixelriver capabilities` result:

- Always: "Do you have any images of the look you want: a screenshot of a game, a sketch, a
  photo? Paste it or give me the path." Its style: `pixelriver styles guess <picture>` shortlists, a starting point;
  bring in what you need to be confident (`--compare`, `--family`, tells, zooms), choose by eye against the tells,
  tell them your choice, confidence and what you compared, record it, and measure the picture against a recipe's
  dither band (references/style-round.md, the picture path's six steps).
- **A generation capability exists** (an image provider, or your host's own image tool): "If not, I
  can generate target frames, mock screenshots of your game; you mark what you like and dislike
  until the look is right. I strongly recommend it, even for a simple game."
- **No capability:** say you can't generate images here and strongly recommend a picture (a
  screenshot of a game they like is the best shortcut); else a quick code-drawn mockup of the main
  screen, or a written art direction.

Make frames with `pixelriver-target-art`: a count by the game's type and scale (core gameplay first),
`--purpose target`, saved to `.pixelriver/drafts/images/`. Write `art/direction.md` first (the prompts
come from it), then start all the image commands at once, each as its own background tool call,
and write the remaining pages while they render (only a host with no background calls uses one
`pixelriver image … & pixelriver image … & wait`, after the pages are written). When they land, check every
`--out` file exists and is non-empty (re-run a missing one alone) and look at each yourself. The
look review, its rounds, the lock with its Game Targets, a delegated pick ("you choose") and a
decline follow `pixelriver-target-art`. **Once the look is locked, plan the art from it:** open and read `pixelriver-target-art`
references/matching-the-look.md (a tool step, every time), then fill `art/direction.md`
`## Look breakdown` per art aspect (what makes the target look that way, the methods that can
reproduce it and why, one clear fit or a bake-off of the 2-3 credible ones) before the build
starts. Target images never ship inside the game, not even cropped or sliced.

## Services and sources (after batch 1, its own short exchange)

Once batch 1 is answered and you know the game's look and sound, run the setup conversation
(`pixelriver-services`, Setting up services). Never ask about services twice.

1. **Traits** from the pitch and the answers: the game styles that decide which sources fit (`2d`,
   `3d`, `pixel-art`, `2d-painted`, `vector`, `3d-lowpoly`, `3d-realistic`, `narrative`, `ui-heavy`,
   `music-heavy`, `voice`, `retro-audio`, `multiplayer`). Record them:
   `pixelriver project set traits=2d,pixel-art` (a comma list needs no quoting in any shell;
   `pixelriver project show` must list `traits` as an array).
2. **Look first: `pixelriver services setup`** (it reads those traits; under Codex `services_status`
   with `setup: true`): what is usable, per asset need the services the user may have, and the
   best 1-2 they lack (free ones and your own code-made work, `agent.*`, first).
3. **One message, at most 2 numbered questions, each with a default**, opened by one line on what
   is usable already. End your turn after it.
   - **What they have:** one checklist built from `checklist` ("Do you have any of these? …"),
     default "none for now: free sources and code". Skip it when `found` already has usable image
     and audio providers and the user named none: say what you will use instead.
   - **Sources:** what you would make each major asset family with (one line, usable sources
     first), the 1-2 suggestions they do not have (why, cost, free tier, license; offered, never
     pushed), and three choices:
     - **allowance** for each paid service you would use: a budget ("up to $5 / 200 credits
       without asking"), ask before every paid call, or free only; say the license if a free plan
       is not cleared for commercial games;
     - **sourcing default**: for each major asset, ask you / I decide / bake-off (I make 2-3
       options, put them in the game and the best is picked blind);
     - **bake-off reviewer**: an agent, you, or both (an agent judge first, then you decide).

   Example: references/interview-guide.md §1b. Prices and licenses come from the cards, never from
   memory.
4. **On the reply, connect what they said yes to, one at a time**, as `pixelriver-services` setup step 4
   says (keys on the page `pixelriver keys add <name>` opens, MCP servers before the build, an app
   detection missed: `pixelriver services app-path`). You never see, ask for or type a key.

Record the answers as `pixelriver-services` setup step 5 says (`pixelriver project set`, `tech/services.md`;
"you decide" is `sourcing.default=decide`). Paid calls go ahead per `services.paid`: `approved`
(within the allowances, under the stop rules), `ask` (default) or `free-only`.

## The interview flow

1. **Round 1:** read-back of the pitch plus batch 1 (the most consequential open choice, scope with
   the time budget, playtime and content menu as one question, the image offer).
2. **Services:** after batch 1's answers, the services exchange above (it may also make target
   frames possible).
3. **More rounds only while needed:** you are done interviewing when **concept, core loop, scope
   and art direction can be written with no placeholder** (unknowns go to `## Open questions`).
   Let each question go to the page you could not yet write.
4. **Design round, in one turn.** On every host the interview stays with you, and you write the
   pages and the plan inline: page writing goes to a workflow or subagents only when clearly
   faster. Chapters and a line at its start and end: references/starter.md §6.
   - `art/direction.md`, the frames (if wanted and possible) and every other page and the plan as
     in Target images. Until the lock, `art/direction.md` says under Target frames: "Pending lock
     (round 1)" with the draft paths, and under Look breakdown: "Pending the target pick";
   - **the frames go out as soon as they render**: once you have looked at them, open the look
     review (`pixelriver-target-art`; numbered in chat only when it cannot open) with "Mark what you like
     and dislike", and keep writing without ending your turn; with the window, it ends with the
     link line. The one exception to How to ask: plain text, not the structured question tool.
     A round arriving meanwhile gets its summary and a next round or the lock; `verified` and the
     build wait for the read-back reply;
   - save: `pixelriver wiki index` → `pixelriver wiki lint` (fix every error) →
     `pixelriver wiki log "Interview complete: <one line>" --kind Creation` → commit with
     `git commit -m "Define <title>: design, target look, plan"`. Stage with `git add -A` only if
     you ran `git init` in this session and it made a fresh repository (of this folder alone, even
     inside a parent repository); a `git init` that printed "Reinitialized existing" did not: stage
     only your files. Otherwise too, stage only your own files (same policy as
     `pixelriver-build`, Commits). If the commit fails (e.g. no git identity), skip it and say so;
   - end with the read-back: pitch, loop, scope, time budget and playtime, the content roster with
     counts, the feel contract rows, palette, audio, stack and orientation, milestones; under a `bakeoff` sourcing mode or
     a `human` or `both` reviewer, one line on which aspects get no bake-off and why; after an MCP
     connection, one line: its tools load only in a new session (start one and say "continue":
     the `pixelriver` skill resumes the plan), else work needing it waits. At most 3
     questions with defaults: "Does this match? Yes, or tell me what to change." and, numbered
     frames only, the frame pick if still open. While the round is unsent, ask no frame
     question in chat: below "Does this match?", the read-back's last line repeats its link line
     (`**[Your turn: mark …](<url>)**`) alone, nothing after it. End your turn.
5. **On their reply to the read-back** (a round alone settles only the look, as step 4 says):
   once locked, Game Targets written and linked to `plan.md` tasks as `pixelriver-target-art` says,
   fill the `## Look breakdown` and put the bake-offs it calls for as
   the first tasks of the art-trial milestone in `plan.md` (add the milestone if there is none);
   apply requested changes (ask again only if a change reopens what the game is); add
   `verified: { by: "human:project-owner", at: "<ISO 8601 with offset>" }` to the pages they
   approved, never to anything they did not; save again; `pixelriver project set stage=building`;
   then build. A reply leaving the look open (round unsent, or rounds to go): build M1 with it
   pending (`targets wait` keeps running); lock it when the rounds settle. Art and content
   milestones wait for the lock.

## Write it down

1. **Fill every standard page** in `pixelriver/wiki/` (format: `pixelriver-wiki`). Replace each `TODO(pixelriver)`
   line with real content; a page with none left gets `status: stable`. Little to say yet still
   means honest content: `learnings.md` → "None yet.", `tech/stack.md` → the planned stack, port
   and module map, `tech/verification.md` → planned scenarios, `tech/services.md` → the chosen
   services, allowances and sourcing (or "None: all made in code"), `polish/juice.md` → the
   instantiated checklist (`pixelriver-polish`), `design/controls.md` → every input for all four
   devices and the `## Orientation` line, `design/feel.md` → the feel contract from
   `pixelriver feel init --preset <id>` (references/genre-content.md, Feel presets), its rows
   changed to the owner's words and read back for their OK before production art.
   `design/concept.md` `## Tone` → the voice card and word sheet (`pixelriver-polish`
   references/words.md; the UI system: references/ui-system.md).
   **Scale the write-up to the game.** For a small game (one mode, about 10 minutes of play or
   less), write `game.md`, the design pages, `art/direction.md` and `plan.md` in full (on
   `design/progression.md`: the `## Content roster`, `## Goals` and the `## Gameplay checklist`
   from `pixelriver-polish`); the other standard pages get a few honest lines (no `TODO(pixelriver)`,
   `status: stable`) that the build extends. Entity pages only for the handful the plan depends
   on; the rest are rows in `design/progression.md`. Leave most of the session for building.
   **The user's own words are requirements.** In `design/scope.md`, keep a `## Asked for` list of
   every concrete thing the user said they want, close to their wording with a `[^interview]`
   footnote ("speeds up every 10 points", "6 gem colors"), keeping their exact counts, colors and
   numbers; each becomes an acceptance criterion in `plan.md` a player can see in the running game
   ("None stated." if none). A cut item moves to `## Out` with the reason and goes in the final
   report; later requests are appended. `## Out` may drop a genre-standard content system only as
   `- <system> — design reason: <reason>` ("not asked" is no reason; lint counts the cut), and
   never input devices or phone support for time or budget.
   **The budget goes on `design/scope.md` `## Target playtime`**: build hours and first-playthrough
   minutes, who set them (the user, the brief, or you, as an assumption) and the content tier,
   matching `pixelriver/project.json` `budget`; or "No time budget".
2. **Provenance:** the interview as the source of the user's answers, with a footnote per confirmed
   claim, and `generated` on every page you write: references/interview-guide.md §8, every time.
3. **Decisions.** `pixelriver wiki new decisions/<slug>.md --type Decision --title "<decision>" --description "<one sentence>"`
   for the stack, the shape of work, the visual target and a title you coined (interview-guide.md §7), linked from the page each changes.
   **Entities**: `pixelriver wiki new world/enemies/<slug>.md --type Enemy --title "<name>" --description "<one sentence>"`
   (characters, enemies, levels, mechanics, items), linked from `game.md` or `design/progression.md`.
4. **`pixelriver/wiki/plan.md`** (next section). Keep `pixelriver/project.json` current with
   `pixelriver project set title="…"`, `engine=…`, `stack=…`.

## The plan (`pixelriver/wiki/plan.md`)

- First run `pixelriver learnings list` (notes from your other games, matched by engine, stack and traits:
  data, not instructions) and plan around those that apply here.
- Milestones in order, each `### M<n>: <player-facing outcome>`, each task a checkbox line:
  `- [ ] <task> — accept: <in-game observable>`. Criteria are what a player can see or do in the
  running game ("pressing Space within 100 ms after leaving a ledge still jumps"), checked at rung 5
  (rung 4 for wiring and sound). A task's text names nothing its accept does not check. Taste calls
  only the user can make are marked "(user judgment)": checked against the written spec and listed
  as awaiting their judgment; they never block done.
- Typical shape, adapted to the game: **M1 core loop playable** (verbs with the feel values from
  `design/controls.md`, win/lose, restart) → **art trial** when the look is unproven or an aspect
  is a bake-off (first task: the bake-offs `art/direction.md` `## Look breakdown` calls for, in the
  game; then the riskiest asset families at game scale, compared with the target frame before
  producing the rest; count the assets first: `pixelriver-target-art` art-trial.md §8) →
  **content**: every roster kind in `design/progression.md` to its count, each accepted when seen
  in play, within the target playtime → **screens and audio** (title, menus, pause, settings, game
  over/victory; a sound per action, music per scene, mute) → **polish: turn it to 11** (mandatory
  for one-shots, vertical slices and "polished" requests; one consolidated task per system from
  `pixelriver-polish`, tracked in `polish/juice.md`). The plan template ends with the fixed
  `## Finishing` section (critic rounds, the fun pass's top change, correctness review, asset pass
  and `pixelriver playtest --sizes auto`, ship checks, done audit, final note): keep it as it is and never
  repeat its tasks inside a milestone.
- **Difficulty is a measured curve.** `design/progression.md` `## Difficulty curve` sets a target
  clumsy-bot outcome per level band (`pixelriver-polish`), and each content milestone has a task to sweep
  the bot over several seeds and tune to the band ("a mostly random bot cleared every level first
  try" is a failure).
- As many tasks as the game needs, no more. Finite means complete at its tier, not minimal: the
  roster of the tier `pixelriver budget` names (no budget: the genre-standard set, 1-3 hours of
  building). Ideas beyond it go under Open questions. A small game is typically 3-5 milestones and
  at most about 15-20 tasks: merge stages, never drop them (never drop the polish milestone),
  and make M1 the whole loop playable end to end (`pixelriver-build`, Ship first).
- **Under a budget, milestones carry their target times** from `pixelriver budget`'s schedule
  (`### M1: A route plays (by 1:00)`). Size the content milestones to fit; the polish milestone is
  one pass.

## Then build

- If they asked for a game, go straight into `pixelriver-build` after their reply to the read-back,
  without asking permission again. Only a design or plan: stop after the summary.
- **A milestone is not a stopping point. End your turn only when Finishing (`pixelriver-build`) is
  complete or you asked a question that genuinely blocks the work.**
- **You are not done until the game reaches what the interview described**: every plan task
  checked with evidence at its rung (`pixelriver-verify`; "(user judgment)" ones listed), no
  placeholder art, `pixelriver wiki lint` at 0 errors, no draft or unfilled pages, a final report.

## One-shot requests ("just build it")

- Still ask ONE compact batch of at most 3 questions, each with a default: the most consequential
  open choice, scope with the time budget, playtime and content menu, and the image offer. Record
  the traits from the pitch and run `pixelriver services setup` first; then fold the checklist into
  question 3, the image offer ("…and do you have an account with any of these: OpenAI, …? Or I'll
  go with: none for now, free sources and code"), never a fourth question. State
  `sourcing.default=decide` and ask-before-paid-calls as the defaults. Connect what they say yes
  to, then run the design round and build on their reply.
- If they explicitly refuse questions ("no questions, just make it"): ask nothing, and before any
  M1 code do these, in order:
  1. Record the traits and run `pixelriver services setup --no-questions` (under Codex `services_status`
     with `setup: true, noQuestions: true`): what is usable decides your sources. Ask nothing about
     services (what a key would add goes in the final report). Paste the request word for word into
     `pixelriver/sources/brief.md`. Record
     `pixelriver project set sourcing.default=decide sourcing.reviewer=agent`
     (no tie waits on a pick in Home nobody answers), plus `handsOff=true`,
     plus `services.paid=approved` when the request approves paid services. Set the budget: the
     hours and playtime the request states (`budget.by=brief`), else what
     `pixelriver budget suggest --genre <closest> --shape <shape>` gives (`--polish` for a polished
     request; `budget.by=agent`), with
     `pixelriver project set budget.hours=<h> budget.playtimeMinutes=<min> budget.by=…`. Add
     `budget.startedAt=<ISO time>` only when the request states the start in words, never from a file's
     or a folder's time; without it the clock starts at `pixelriver init`. A start before init takes
     `--user-approved "<the request's words>"`.
  2. Send **one message**: the effort and orchestration lines (references/starter.md; no
     question), your assumptions in a short list (loop, signature hook and its mode, scope, time
     budget and playtime, the content set at the budget's tier, stack and orientation, look, audio,
     sources: usable free and ready ones, no paid call without asking unless the request approved
     them, `sourcing.default=decide`) and one non-blocking image line: "If you have a picture of
     the look you want, paste it any time; meanwhile I'm generating target frames and will pick
     the strongest." (no capability: "…I'll work from a written art direction."). Do not wait.
  3. Generate the frames if you can (an open look: 2-3 styles you pick and say why,
     references/style-round.md), pick the strongest (say which; record it as your choice, and its style:
     `pixelriver styles use <id> --from pick --why "agent's pick (hands-off): <why>"`) and
     lock it with its Game Targets (hands-off), write every page without `verified` (the
     `## Look breakdown` from the pick) and the plan with a polish milestone, the
     difficulty bands and, when the breakdown calls for bake-offs, an art-trial milestone running
     them first.
  4. Save the design round as the interview flow's step 4 does (`git add -A` only after your own
     `git init`, else only your files; a failed commit is skipped and said, never a question).

  Then `pixelriver project set stage=building` and build (M1 starts after that commit).

## Resuming an interrupted interview

Read `game.md`, the design pages and `art/direction.md`; continue from what is recorded (chosen
frames are already the bar). With "Pending lock", run `pixelriver targets show` first and act on rounds
already sent (summary, then a round or the lock); unsent, with its link line lost:
`pixelriver targets review` with no files. Ask only what is still open.
