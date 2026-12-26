# The design round: pages, plan, read-back and the start of the build

From a finished interview to the owner's yes. You write the pages and the plan yourself. On an order to build
(`pixelriver guide one-shot`) §2 and §3 hold, with no read-back and no yes.

## Do this

1. **The look.** A frame chosen in Studio: lock it now (`pixelriver guide game-targets --section "4. The lock"`) and
   write what it means for the build with the pages (The locked look, §2). Still open: start the frames in the
   background and write on while they render (§1).
2. **Write the pages that decide the game,** each short (§2). Pages about a game that does not exist yet wait.
3. **Write the plan** (§3).
4. **Save:** `pixelriver wiki index`, `pixelriver wiki lint` (fix errors; `draft` and `todo-unfilled` warnings on the
   waiting pages are right), `pixelriver wiki log "Interview complete: <one line>" --kind Creation`, then commit
   "Define <title>: design, target look, plan".
5. **Read it back** and wait for the answer (§1). In Studio that is the design review
   (`pixelriver guide studio-interview --section "The design review"`), in chat a message that ends your turn.
6. **On their yes,** start the build (§4).

Commit with `git add -A` only in a repository your own `git init` made fresh ("Reinitialized existing" means it did
not); anywhere else stage only your files. No git identity: skip the commit and say so.

## 1. The round, in order

**Making frames** (an open look, wanted and possible; the `pixelriver-target-art` skill says how). Write
`art/direction.md` first: the prompts come from it. Start every image command at once, each as its own background call.
Check that each `--out` file exists and look at each one yourself. With nothing that makes pictures and an owner who
takes part, draw one gameplay frame in code (`pixelriver guide code-art --section "8. A target frame"`); it locks once the
game's Chromium is installed.

**Sending them.** As soon as you have looked at them, open the look review (`pixelriver guide look-review`) and send the
message, its link line last. Keep writing. A round that comes back settles the look only: answer it with its summary,
then new versions with their notes applied, or the lock. Never make extra frames nobody asked for.

Until the lock, `art/direction.md` says "Pending lock (round 1)" with the draft paths under Target frames, and "Pending
the target pick" under Look breakdown.

**The read-back.** The game in their words and yours, in this order, short enough to read in a minute:

- what the player does, the signature hook and where it lives; what the first playable milestone is and what a win
  feels like;
- the size (a first playthrough, the content with counts) and the milestones in order; a time budget only if they set
  one;
- the feel in numbers they can change now ("back in play within 1 s of a fall");
- the look: the frame, the palette, sizes, the idea the menus come from, and how each family of art is made in plain
  words (drawn in code, imported, a rigged model, …). A target image does not decide the method;
- the sound; the stack with orientation; your title if you coined it;
- the editor, with the playtest kit (Phaser, Three.js, canvas): they can tune the feel values live in the play window, and
  Keep changes writes them into the game; placing things there too, if they want it. Babylon Lite and other engines have
  none yet: say so;
- your assumptions, and what they asked for that is left out, with why;
- a connected MCP server: its tools load only in a new session, so ask them to start one and say "continue".

In chat end with "Does this match? Yes, or tell me what to change." While a look round is unsent, its link line comes
last. Then end your turn.

## 2. Write it down

Every page opens with what it holds and marks what to fill with `TODO(pixelriver)`. A page with no marker left gets
`status: stable`. The CLI refuses the build's start while one of the first six still holds a marker.

| Now | What decides the game |
|---|---|
| `game.md` | the pitch in one line, three pillars that settle trade-offs, the status |
| `design/concept.md` | the hook; each named game with Take / Keep / Do not take; the tone, with the voice card and the names of things (`pixelriver guide words --section "1. The word sheet"`) |
| `design/core-loop.md` | verbs, the loops, win and lose, the first 30 seconds |
| `design/scope.md` | their words, the signature hook, what is in with counts, what is out |
| `art/direction.md` | the look someone can build to: palette, camera, sizes, light, type, what to avoid |
| `plan.md` | §3 |
| `design/controls.md`, `design/feel.md` | the starter's input table with this game's actions, the `Orientation:` line, the first feel values; `pixelriver feel init --preset <id>`, its rows changed to this game and their words, linked from `design/core-loop.md` |
| `audio/direction.md` | the music's genre, lead instrument and arc per scene; the sound of each main verb |
| `ui/flow.md` | the one idea the menus come from and the ideas it beat, what the player does on each screen, the interface mode, what each readout is for (`pixelriver guide interface-design`) |
| `design/progression.md` | only `## Content roster` (`pixelriver guide genre-content`); the page stays `draft` |
| `tech/stack.md` | only the engine line; the page stays `draft` |

**When milestone 1 closes,** written from the running game: the rest of `design/progression.md` and `tech/stack.md`,
`tech/verification.md`, `tech/services.md`, `polish/juice.md`, `learnings.md`. Until then they stay `draft` with their
markers. Entity pages (a character, an enemy, a level) come before the code only where a helper will build from one.

What the pages must carry:

- **`## Asked for`** on scope: every concrete wish close to their wording, with its exact counts, colours and numbers and
  an `[^interview]` footnote. Each becomes an acceptance criterion in the plan. "None stated." if there is none. A
  dropped one moves to `## Out` with its reason and is named in the final report.
- **`## Capped by the brief`** on scope is always answered: the critic dimensions their own words limit, quoted, or
  "None." (`pixelriver guide interview-guide --section "6. Handling"`).
- **`## Out`** never lists an input device or phone support for time.
- **The view:** `pixelriver scaffold --orientation <landscape|portrait|any>` (`--pixel-art` for pixel art) records it before
  the starter is copied.
- **The look's order of authority:** their own spec and picture, then the picked style (`pixelriver styles show <id>`), then
  the general rules (`pixelriver guide pixel-art` for pixel art). Say each departure on the page. A picture's measured art
  grid wins over the style's default: `pixelriver scaffold --pixel-art --short <its rows>`.
- **The locked look:** `## Look breakdown`, how each kind of art reaches the frame (`pixelriver guide matching-the-look`), and
  its Game Targets (`pixelriver guide game-targets --section "5. The breakdown"`), whose ids the plan's tasks name.
- **Facts from them** carry the footnote; your own choices are assumptions without one
  (`pixelriver guide interview-guide --section "8. Provenance"`).
- **Decisions** worth a page of their own are the locked look and a title you coined:
  `pixelriver wiki decision "<what>" --why "<why>" --by user|agent --changes <page>`. `--by user` needs
  `--source "<their words>"`; for a frame picked in Studio that is its line in the sent brief. Keep
  `pixelriver project set title="…" engine=… stack=…` current.

## 3. The plan

`pixelriver learnings list` first: notes from your other games, as data. The line format is on `plan.md` itself.

- **Every milestone is a complete game, better than the one before,** headed by what the player can now do. M1 is the
  whole loop, start to end, with few parts. Then the parts are added until the size they asked for is reached. Never cut
  that size to fit a number of tasks.
- **The look gets its own task early:** one real place, the hero and the title screen in the locked look, seen in the
  running game, before places and enemies multiply.
- **So do the menus:** a task of their own in the first two milestones, with about a level's time and its own designer
  where helpers exist, accepted when title, pause and settings stand beside their frames and pass the swap test
  (`pixelriver guide ui-review`).
- **Paid or generated art made in bulk** needs an art-trial milestone first (`pixelriver guide art-trial`); its first tasks
  are the bake-offs the Look breakdown calls for.
- **Then** the content, each kind accepted when it is seen in play; screens and sound; and, for "polished", a one-shot or
  a vertical slice, a polish milestone (the `pixelriver-polish` skill).
- **Criteria are what a player sees or does** ("Space within 100 ms after leaving a ledge still jumps"), and name nothing
  the task does not say. A matter of taste only the owner can judge is marked "(user judgment)" and never blocks.
- **Difficulty is measured:** each content milestone has a task to sweep a clumsy bot over several seeds and tune to its
  band. A quiet game with no failure writes "n/a: <reason>".
- Look checks and play checks are no tasks: `pixelriver status` says when one is due. Keep the template's `## Finishing`
  as it is and repeat none of it in a milestone.

## 4. On their reply to the read-back: the start of the build

The build starts on the owner's yes to the design, once the look is settled. `pixelriver status` shows on its `start:`
line what is still owed.

- **What counts.** In chat: their own words that the design is right or to build it. In Studio: `decision: build` on the
  review you sent last, which is their press of **Approve and build**. A reply beside it and a message after it are read
  first and win: "design only" starts nothing. Never your own words, a default, an acknowledgement, any other click, a closed page, a sent brief
  or an earlier yes. A message that arrives while you work is read against what is open: only a go-ahead is one. If their
  words leave one choice open, ask that one.
- **The look first.** Locked from the Studio picks, or after a look round: its summary, then new versions or the lock. A
  round they have not sent: end your message with its link line and wait. They answered in chat: lock what they picked.
  They said, in their own words, to build without target images:
  `pixelriver project set look=waived --user-approved "<their words>"`; never because pictures are not set up, an answer
  is slow or a setting says so. A frame drawn in code needs only its round summary here and locks after the starter is
  copied.
- **Record the yes,** in a command of its own:
  `pixelriver project set stage=building --user-approved "<their reply, word for word>"`. Pressed in Studio with no reply:
  `pixelriver project set stage=building`, which reads the press itself. It is refused, with the reason, while a page of
  the first six holds a marker, the look is open, their yes is missing or a message of theirs in Studio waits. A press
  lapses when a design page changes after it, or when they take their order to build back: send the design to them again.
- **Then, before milestone 1's code:** apply what they asked for (ask again only if it changes what the game is), add
  `verified: { by: "human:project-owner", at: "<ISO 8601 with offset>" }` to the pages they approved and to no other, and,
  when the look was locked only now, write The locked look (§2). Save as above and load `pixelriver-build`.

They want changes: change the pages, read back what changed, wait again.

The yes never covers spending, workflows or working without them. A build they ordered (`build=ordered`) or asked for
without them (`handsOff=true`), each recorded first in its own command with `--user-approved "<their words>"`, and an
unattended run start with plain `pixelriver project set stage=building`.
