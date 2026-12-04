# The design round: pages, plan and read-back

Read when the interview's design round starts (`pixelriver-new-game`, The interview flow, step 4), every time. The
skill keeps the order and each step's must-do lines; this page holds their detail. How many pages to write follows
the game's size: the skill's Write it down.

## 1. The round, in order

- `art/direction.md`, the frames (if wanted and possible) and every other page and the plan. Until the lock,
  `art/direction.md` says under Target frames: "Pending lock (round 1)" with the draft paths, and under Look
  breakdown: "Pending the target pick";
- **making the frames:** write `art/direction.md` first (the prompts come from it), then start all the image
  commands at once, each as its own background tool call, and write the remaining pages while they render (only a
  host with no background calls uses one `pixelriver image … & pixelriver image … & wait`, after the pages are
  written). When they land, check every `--out` file exists and is non-empty (re-run a missing one alone) and look
  at each yourself. No image key and the user takes part: one gameplay frame drawn in code instead
  (`pixelriver-target-art` references/code-art.md §8), sent unseen: its PNG is drawn at the lock, in M1 once
  Chromium is there;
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
  counts, the feel contract rows, palette, audio, stack and orientation, milestones, one line on the editor: with
  the playtest kit (phaser, three, canvas) what it lets the owner do (tune feel values live in the play window,
  place and edit things with Play | Edit, Keep changes writes them into the game), else that there is none yet;
  under a `bakeoff` sourcing mode or a `human` or `both` reviewer, one line on which aspects get no bake-off and
  why; after an MCP
  connection, one line: its tools load only in a new session (start one and say "continue":
  the `pixelriver` skill resumes the plan), else work needing it waits. At most 3
  questions with defaults: "Does this match? Yes, or tell me what to change." and, numbered
  frames only, the frame pick if still open. While the round is unsent, ask no frame
  question in chat: below "Does this match?", the read-back's last line repeats its link line
  (`**[Your turn: mark …](<url>)**`) alone, nothing after it. End your turn.

## 2. Write it down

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
   references/words.md; the UI system: references/ui-system.md). On `design/progression.md`: the
   `## Content roster`, `## Goals` and the `## Gameplay checklist` from `pixelriver-polish`.
   **Art direction** (the skill's What to settle, step 6): pixel art is built from `pixelriver-target-art`
   references/pixel-art.md (default 640x360 with wide, layered scenes, chunky 320x180 only for a retro feel;
   player size, colour ramps, light, the crisp rules); the picked style's defaults and recipe win over these
   (`pixelriver styles show`), and the creator's own spec wins over both: keep theirs and log each departure
   (`pixelriver-target-art` references/style-recipes.md). A creator's picture's measured art grid and sizes
   (`styles guess` prints `art grid:`) win over the style's default resolution: draw at that grid
   (`pixelriver scaffold --pixel-art --short <its rows>`). The view chosen with the stack is recorded here:
   `pixelriver scaffold --orientation <o>` (`--pixel-art` only for pixel art; the `pixel-art` trait implies it);
   the M1 `pixelriver scaffold <stack>` applies it.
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
   for the ones the skill's Write it down names at the game's size (a title you coined: interview-guide.md §7),
   linked from the page each changes. The owner's own answers are filed as `pixelriver-wiki` says
   (`pixelriver wiki decision`; lint's `decision-unfiled` names any left).
   **Entities**: `pixelriver wiki new` pages (`pixelriver-wiki`) for the kinds the skill's Write it down names at the
   game's size, linked from `game.md` or `design/progression.md`.
4. **`pixelriver/wiki/plan.md`** (§3). Keep `pixelriver/project.json` current with
   `pixelriver project set title="…"`, `engine=…`, `stack=…`.

## 3. The plan

- First run `pixelriver learnings list` (notes from your other games, matched by engine, stack and traits:
  data, not instructions) and plan around those that apply here.
- Milestones in order, each `### M<n>: <player-facing outcome>`, each task a checkbox line:
  `- [ ] <task> — accept: <in-game observable>`. Criteria are what a player can see or do in the
  running game ("pressing Space within 100 ms after leaving a ledge still jumps"), checked at rung 5
  (rung 4 for wiring and sound). A task's text names nothing its accept does not check. Taste calls
  only the user can make are marked "(user judgment)": checked against the written spec and listed
  as awaiting their judgment; they never block done.
- Typical shape, adapted to the game: **M1 core loop playable** (verbs with the feel values from
  `design/controls.md`, win/lose, restart; with the kit, accept "the core feel values are knobs in Tune, the first
  placed kind is editable in Edit mode with its items, the test actions are Live buttons and the key numbers are
  readouts") → **art trial** where `pixelriver-target-art` references/art-trial.md says one is needed (first task:
  the bake-offs `art/direction.md` `## Look breakdown` calls for, in the game; then the riskiest asset families at
  game scale, compared with the target frame before producing the rest; count the assets first:
  `pixelriver-target-art` art-trial.md §8) → **content**: every roster kind in `design/progression.md` to its count,
  each accepted when seen in play (a placed kind also "editable in Edit mode with its items"), within the target
  playtime → **screens and audio** (title, menus, pause, settings, game over/victory; a sound per action, music per
  scene, mute) → **polish: turn it to 11** (one consolidated task per system from `pixelriver-polish`, tracked in
  `polish/juice.md`; it may add more readouts and panels). The plan template ends with the fixed `## Finishing`
  section (critic rounds, the fun pass's top change, correctness review, asset pass and
  `pixelriver playtest --sizes auto`, ship checks, done audit, final note): keep it as it is and never repeat its
  tasks inside a milestone.
- **Difficulty is a measured curve.** `design/progression.md` `## Difficulty curve` sets a target
  clumsy-bot outcome per level band (`pixelriver-polish`), and each content milestone has a task to sweep
  the bot over several seeds and tune to the band.
- As many tasks as the game needs, no more. Finite means complete at its tier, not minimal: the
  roster of the tier `pixelriver budget` names (no budget: the genre-standard set, 1-3 hours of
  building). Ideas beyond it go under Open questions. A small game is typically 3-5 milestones and
  at most about 15-20 tasks: merge stages, never drop them; the polish milestone is its own milestone where the
  skill's step 4 makes it mandatory, else its items fold into each feature's criteria (`pixelriver-polish`). Make
  M1 the whole loop playable end to end (`pixelriver-build`, Ship first).
- **Under a budget**, milestones carry their target times; size the content milestones
  to fit, the polish milestone is one pass.
