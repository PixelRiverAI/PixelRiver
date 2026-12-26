# Building without the interview: an order, a hands-off build, nobody there

| They say | What it is |
|---|---|
| "Go make me a game about moths", "build me a tower defence", "just build it", "one-shot this" | **An order to build:** it starts now, on your reading. They are around and can step in |
| "No questions, just make it", "don't check with me" | **A hands-off build:** nothing waits for them |
| Nobody is there (`PIXELRIVER_UNATTENDED=1` or `CI=true`) | As a hands-off build, with no words to record |

**No order:** "let's make a game", a vague idea, "you decide" about one choice, an acknowledgement, or anything from
someone who asked for the interview or to see the look or the design first. They get the interview and both approvals.

## An order to build

1. **Record it.** The request word for word in `pixelriver/sources/brief.md`, then in commands of their own:

   ```bash
   pixelriver project set build=ordered --user-approved "<their order, word for word>"
   pixelriver project set traits=2d sourcing.default=decide sourcing.reviewer=agent art.approval.mode=none
   ```

   `traits`: `2d` or `3d`, and `pixel-art` with it once the look is that.

   **It allows no spending.** `pixelriver services setup --no-questions` (Codex: `services_status` with `setup: true,
   noQuestions: true`) shows what is usable; a paid call waits for their yes to it, while you build on without. Words
   that rule it out ("no paid calls"): `pixelriver project set services.paid=free-only`, which wins over any yes. An
   order whose own words name a service and a sum ("up to $10 on Meshy"), or say paid services are fine, holds that yes:
   record it with those words (`pixelriver-services` rule 5) and ask nothing.
2. **Send one message and go on in the same turn.** No question in it: the effort and cost line (`pixelriver guide
   starter`); your reading (loop, signature hook, what you keep from games they named, look, size with counts, stack);
   that you approve the art yourself unless they want to; "or say so and we design it together in Studio".
3. **The pages and the plan,** by you (`pixelriver guide design-round`, §2 and §3), with no `verified` stamp. Save and
   commit.
4. `pixelriver project set stage=building`, load `pixelriver-build`, and build. It is refused while a page holds its
   marker or a round they sent has no answer.
5. **The look, beside the build.** Where a free or already approved source makes pictures (which ones, and an open look: step 4
   of the hands-off build), make target frames once `art/direction.md` is written, look at them, open the look review
   (`pixelriver guide look-review`), say in one line with its link that you build on meanwhile, and do.
   `pixelriver turn wait --only mark` in the background, or `pixelriver turn` between tasks, brings their marks: answer with
   the summary, then new versions or the lock, then change the game. Until then build to your strongest frame; with no
   such source, to the written art direction and its look brief (step 4 of the hands-off build).

**What they say wins at any time.** A change: the pages first, then the game. A choice that really blocks: ask that one.
They would rather design it together, or see the look or the design first, even once the build started:
`pixelriver project set build=null`, then `pixelriver guide studio-interview`, and no code until their yes.

## A hands-off build

Ask nothing. In this order, before any game code:

1. **Record what they said.** The request in `pixelriver/sources/brief.md`, then in commands of their own:

   ```bash
   pixelriver project set handsOff=true --user-approved "<their words that refuse questions>"
   pixelriver project set traits=2d sourcing.default=decide sourcing.reviewer=agent
   ```

   `handsOff` is refused without their words; an unattended run sets it only when the request holds such words. Leave
   `art.approval` unset: you approve the art as their stand-in and `pixelriver recipe status --stand-ins` lists it for
   their return (`art.approval.mode=none` would list it nowhere). A time they named: `budget.hours=<h> budget.by=brief`;
   the clock starts at `pixelriver init`, and `budget.startedAt` is set only when their words state the start (never
   from a file's date). No time named: no budget.
2. **See what you may use,** as above. What a key would add goes into the final report, never into a question.
3. **Send the one message,** as above but for the last two points, with the sound, what you use to make it, and "If you
   have a picture of the look you want, paste it any time." Do not wait for an answer.
4. **The look.** An open look: pick two or three styles yourself (`pixelriver guide style-round --section "Hands-off"`),
   make one gameplay frame in each, take the strongest and say why, lock it with its Game Targets, then the other
   screens in that style.
   **A picture that costs money needs their words.** Free and already approved sources go ahead: your host's own image
   tool, Codex on their plan (`pixelriver image --provider codex`). `pixelriver image` uses their OpenAI key
   only once their words are on record: their request approved paid services (`pixelriver project set
   services.paid=approved --user-approved "<their words>"`), gave a sum for it, or named OpenAI or its model
   (`services.imageProvider=openai`, with their words too). With nothing you may use, work from a written art direction with a look brief
   (`pixelriver guide code-art --section "8. A target frame"`) and the example pictures `pixelriver styles show <id>`
   names; draw no frame in code.
5. **The pages and the plan,** by you, as `pixelriver guide design-round` says, with no `verified` stamp and no owner
   checkpoint task: nobody judges it for them, so the feel contract and the bots stand in. Save and commit.
6. `pixelriver project set stage=building`, load `pixelriver-build`, and build.

While they are away a finding in a target frame is accepted and listed, and diminishing returns are your call, said in
one line (`control=hands-off` comes with `handsOff`). On Codex, before they leave, tell them who answers its approval
requests (`pixelriver guide host-codex --section "Who answers an approval"`). When they write "stop" or "pause":
`pixelriver hold "<their words>"`.
