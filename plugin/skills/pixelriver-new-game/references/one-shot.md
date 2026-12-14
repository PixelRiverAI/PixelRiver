# One-shot requests ("just build it")

Read when a new game starts with "just build it" or "no questions, just make it" (`pixelriver-new-game`, One-shot
requests), before your first reply.

- Still ask ONE compact batch of at most 3 questions, each with a default: the most consequential
  open choice, scope with the time budget, playtime and content menu, and the image offer. Record
  the traits from the pitch and run `pixelriver services setup` first; then fold the checklist into
  question 3, the image offer ("…and do you have an account with any of these: OpenAI, …? Or I'll
  go with: none for now, free sources and code"), never a fourth question. State
  `sourcing.default=decide` and ask-before-paid-calls as the defaults. Connect what they say yes
  to, then run the design round and build on their reply.
- If they explicitly refuse questions ("no questions, just make it"): ask nothing, and load `pixelriver-build`
  now, with your host's skill tool (Codex: open its SKILL.md). The build below runs by it, and nothing loads it for
  you. Then, before any M1 code, do these, in order:
  1. Record the traits and run `pixelriver services setup --no-questions` (under Codex `services_status`
     with `setup: true, noQuestions: true`): what is usable decides your sources. Ask nothing about
     services (what a key would add goes in the final report). Paste the request word for word into
     `pixelriver/sources/brief.md`. Record
     `pixelriver project set sourcing.default=decide sourcing.reviewer=agent`
     (no tie waits on a pick in Home nobody answers), plus `handsOff=true --user-approved "<the request's words that
     refuse questions>"` (refused without their words), and leave `art.approval` unset
     (they were not asked: in the hands-off build you approve the art as their stand-in, and
     `pixelriver recipe status --stand-ins` lists what you approved for their return; `art.approval.mode=none`
     would make each approval your own, listed nowhere),
     plus `services.paid=approved` when the request approves paid services. Set the budget: the
     hours and playtime the request states (`budget.by=brief`), else what
     `pixelriver budget suggest --genre <closest> --shape <shape>` gives (`--polish` for a polished
     request; `budget.by=agent`), with
     `pixelriver project set budget.hours=<h> budget.playtimeMinutes=<min> budget.by=…`. Add
     `budget.startedAt=<ISO time>` only when the request states the start in words, never from a file's
     or a folder's time; without it the clock starts at `pixelriver init`. A start before init takes
     `--user-approved "<the request's words>"`.
  2. Send **one message**: the effort and orchestration lines (references/starter.md; no question), your
     assumptions in a short list (loop, signature hook and its mode, scope, time budget and playtime (Tiny: "one
     critic round, the playtest gate and an independent audit; it starts finishing by 0:42, earlier once that
     round is in and what it could not improve is written down (from about 0:30), and may end before the hour is
     up; by 0:36 if you say stop when done"), the content set at the budget's tier,
     stack and orientation, look, audio, sources: usable free and ready ones, no paid call without asking unless the
     request approved them, `sourcing.default=decide`) and one non-blocking image line: "If you have a picture
     of the look you want, paste it any time; meanwhile I'm generating target frames and will pick the
     strongest." (no capability: "…I'll work from a written art direction."). Do not wait.
  3. Generate the frames if you can (an open look: 2-3 styles you pick and say why,
     references/style-round.md), pick the strongest (say which; record it as your choice, and its style:
     `pixelriver styles use <id> --from pick --why "agent's pick (hands-off): <why>"`) and
     lock it with its Game Targets (hands-off), write every page without `verified` (the
     `## Look breakdown` from the pick) and the plan with a polish milestone, the
     difficulty bands and, when the breakdown calls for bake-offs, an art-trial milestone running
     them first.
  4. Save the design round as the interview flow's step 4 does (references/design-round.md §1; `git add -A` only
     after your own `git init`, else only your files; a failed commit is skipped and said, never a question).

  Then `pixelriver project set stage=building` and follow `pixelriver-build` (load it now if you have not): M1 starts
  after that commit. A step you hand to a helper (the design pages, the plan) delays neither: the skill and the stage
  come before your first line of M1 code.

- **An unattended run** (`PIXELRIVER_UNATTENDED=1` or `CI=true`: nobody can answer): the no-questions order above, with
  `handsOff=true` only when the request's own words refuse questions. `pixelriver project set stage=building` starts it
  with no words and records the start as unattended.
