# Building on a time budget

A build with `budget.hours` in `pixelriver/project.json` runs on a clock. The budget comes from the
interview (`pixelriver-new-game`: the user, the brief, or the agent with `pixelriver budget suggest`; a
polished result with no hours named: `--polish`, 5 h). PixelRiver derives the caps below from it; you may
override one with a reason (`pixelriver project set budget.caps.<name>=<value>`, plus a `pixelriver wiki log`
line saying why). The quality window is the exception: lowering `budget.caps.lastRoundAt` or
`budget.floorAt` below its derived default, or raising `budget.caps.criticRoundMinLeft` until the
last round's window opens sooner, takes the user's own words (`--user-approved "<the user's words>"`,
recorded in `budget.approvals`), and the floor never goes before the last round's window (60% of
the budget with one critic round, which has none). So does
cutting a running clock short: fewer `budget.hours`, clearing the budget, an earlier
`budget.startedAt` or fewer `budget.pausedMinutes`. To finish sooner, the user lowers `budget.hours`.
`budget.forced` and `budget.approvals` are PixelRiver's records, never set by hand. Lint and
`pixelriver status` read the caps that result (`budget-window-moved` warns about a hand-moved window,
`budget-hours-lowered` about fewer hours than design/scope.md records). With no budget, the
open-ended rules in SKILL.md apply unchanged.

Why the caps: in 17 hands-off builds, about half the time went to polish loops and a fifth to
waiting, only behaviour and security checks found ship bugs in the done audits, and 5-seed sweeps
were noise. Critic rounds are capped by time, not by count. A third full round of 2-3 critics added
0.0-0.1, but fast builds that stopped after 2 rounds left 96-150 min unused with 6-10 of 13
dimensions below 8. So a 4-hour budget allows a third round (1 critic, scoped to the
dimensions below the bar) only while 75+ min are left (`criticRoundMinLeft`), and lint keeps a
fast build from stopping early while one fits. From 5 hours PixelRiver derives 4 rounds. Builds also
finished early: 5-hour builds stopped at about 3.5 h or sooner with dimensions below 8, and rounds
run as soon as they fit left 40-85 min of changes unrated. So Finishing waits for a quality floor,
and the last round for its time.

## The clock

- `pixelriver status` (one screen) and `pixelriver budget` (everything) show minutes used and left, the phase
  you are in and its target (from the clock, the stage, the critic rounds logged and the plan's
  ticked milestones), the quality floor ("quality floor at 3:30 budget time: N min to go") and
  whether the early-finish exception applies, the last round's window ("critic round 4: from
  3:00, start by 3:26"), any plan milestone past its `(by H:MM)` time with tasks open
  (`behind:`; lint `milestone-late`: cut scope then), the caps, and whether another critic round
  fits. All times are budget minutes: a pause moves them. The session-start hook repeats the
  clock and the floor on every resume and after a compaction.
- The clock starts at the first `budget.hours`. When that is within an hour of `pixelriver init`, it
  starts at init's time, so the interview counts; when init ran in an earlier session (a
  services-only setup), at this session's start (the hook heartbeat). Set `budget.startedAt` only to a
  start the request states in words (`pixelriver project set budget.startedAt=<ISO time>`), never to a
  file's or a folder's time; else leave it out. A start earlier than `pixelriver init` (project.json
  `created`), the first one too, or earlier than the clock's start quotes those words
  (`--user-approved "<words>"`): every minute before init counts as used. A start set by hand prints
  what it means: `the budget clock starts at <t>: <n> of <total> min already used`.
- A halt you did not cause (a usage limit) does not count. A stretch of an hour or more with no sign of
  work leaves the clock by itself when work starts again (the hook says `budget: <n> min … left out`);
  pause only what that left in: `pixelriver budget pause <minutes>`, or `pixelriver budget pause --until
  <ISO time>` for the adjusted deadline you were given. Neither can leave out more time than has passed
  since the start.
- `pixelriver project set stage=done` stops the clock (`budget.doneAt`). `pixelriver wiki note final` puts
  that figure in the final note: the build time against the budget, less the paused minutes.
  Leaving done (a request after done) leaves the minutes at done out of the clock
  (`budget.pauses`: "idle after done"), so the owner's time away is not build time.
- An hour or more with no sign of work (no hook ran, nothing changed in `.pixelriver`, the wiki or git)
  leaves the clock when a session starts or the owner writes (`budget.pauses`: "nobody at work"). Work you
  do with the hooks off still writes those files, so it stays on the clock.

## Schedule (shares of the budget; a 5-hour budget in brackets)

| By | What is done |
|---|---|
| 8% (0:25) | design, target frames (round 1), scaffold; later rounds and the lock while M1 is built. A hands-off build makes target frames only with an image service: it draws none in code (`pixelriver-target-art` references/code-art.md §8), and the written art direction is the bar |
| 25% (1:15) | M1 playable end to end, committed |
| 60-69% (3:00-3:26) | the last critic round starts in this window (from `lastRoundAt` while `criticRoundMinLeft` is left), so it rates the shipped game; earlier rounds as soon as they fit, during content too; none under 2 hours (one round, `lastRoundAt` 0) |
| 62.5% (3:08) | content, art and audio in; then quality work: the remaining critic rounds and their fixes |
| 70% (3:30) | the quality floor (`budget.floorAt`): the earliest finish, not the trigger. With every dimension 8+, or 45 min or less before Finishing time: `stage=finishing`, then Finishing 1-3 and 5-8 |
| 87.5% (4:23); under 2 hours 15 min before the end (0:45 of 1 h), but never before 70% (0:21 of 30 min) | Finishing time: stop adding anything (lint: `budget-finish`) |
| 100% (5:00) | committed, `stage=done`, the final note |

Under 2 hours there is one critic round, and the floor and Finishing time are minutes apart (0:42 and 0:45 of 1 h).
Finishing starts at the floor whatever is still below 8, or earlier once that round is spent (no scoped extra round
fits: fewer than `criticRoundMinLeft` minutes left, from 0:31 of 1 h) and each dimension still below 8 has a filled
`### Could not raise` row (When, below). A row records what you tried and its measured result, so the round's fixes
come first. The build stops once it is done, so a Tiny build (1 h) does not use the whole hour: one measured Tiny
build was done at 0:49, and the minutes after done stay unused (more time is more hours, the user's call). With the
user's "stop when done" (`budget.floorAt=36`), the floor is 0:36.

The schedule decides: under a budget, M1 is due by 25% (this replaces the build skill's "playable within about 15 minutes"). The phase caps are a guide to how the time inside it divides (minutes in 4
hours, scaled for other budgets; `pixelriver budget` prints them): setup and target frames 20, core build
45, content 25, assets and bake-offs 20 in the background, critic rounds with fixes 60, juice/look
pass 15, difficulty tuning 15, done audit 15, ship checks 10, buffer 15. They add up to the budget.
The done audit and ship checks get their share or 15 min together, whichever is more, within
Finishing's time (all of it when it is shorter: a budget under 50 min), and the done audit at least one auditor's box
(`agentMinutes`) while it fits: 10 and 5 at 1 h.

## What the caps change

| Area | Under a budget |
|---|---|
| Scope | The content tier `pixelriver budget` names (`contentTier`; `pixelriver-new-game` references/genre-content.md). `small-complete` is one core loop done really well, with a start, a build-up and an ending. Depth comes from feel, juice, feedback and replay value, not content volume. The plan's milestones carry their target times. |
| Critic (references/critic-round.md) | `criticsPerRound` (1) critic per round, in the background while you keep building, on the packet `pixelriver critic packet --round <n>` writes (one command in the background, never a capture script; it takes minutes, and until it ends start no other browser run of the game: a gate, playtest, `targets packet`, `perf hitch` or `probe`, `sweep`, `scene packet`, `variants` or `fit`, bake-off close-ups, `hold check`, `rig check` or `feel check --run` waits up to 15 min for it). Round 1 runs while it fits: before Finishing time. A further round runs only below `criticMaxRounds` (1 under 2 hours, 3, 4 from 5 hours) and with at least `criticRoundMinLeft` minutes left (the 4-hour budget allows round 3 with 75+ min left), scoped to the dimensions below the bar. Earlier rounds run as soon as they fit; the last one in its window, from `lastRoundAt` until `criticRoundMinLeft` is left (lint, the packet's refusal and the Stop hook: "too early for the last critic round", with the work until then: the round's fixes still open, the lowest dimensions' Mandatory-first changes and the lowest target-check gaps, never a timer; start it by the window's end, or it no longer fits; `critic packet --early` builds it anyway and the round counts as early). After the last allowed round, one scoped extra round (only the dimensions below the bar) may run while `criticRoundMinLeft` is left (`pixelriver budget`: "optional: one scoped extra round"). When none fits, each dimension still below the bar gets a `### Could not raise` row with the budget as the why. Lint warns until the row is there, warns (`critic-budget-cited`) when a row blames the budget while another round still fits, and warns (`critic-round-early`) when the cap's round ran before `lastRoundAt`'s default. |
| Game Targets (`pixelriver-target-art` references/game-targets.md) | The list is written as in any build, before M1 (a short one, importance 2-3, is enough; `pixelriver milestone close` refuses without it). No milestone target checks. One target check at Finishing 3 (`pixelriver targets score … --scope finishing`), scoped to the targets of importance 2-3 when time is short; every accepted target it leaves unscored or below the aim is a known gap on the done audit's `Known gaps:` line. At diminishing returns a hands-off build decides (`pixelriver targets decide stop --by agent --why "<reason>"`) and reports it. |
| Scoped passes (`pixelriver-target-art` references/scene-pass.md) | `pixelriver scene open` as in any build; adopt an existing lead (no image rounds), importance 2-3 targets only, one review round at the milestone's end with the lens groups the top targets touch; what remains is a known gap. |
| Fun pass | Optional (`funPass`; `skip` under 2 hours), time-boxed (`funPassMinutes`), at most `funPassRuns` one-shot `playtest script --preview --reuse-build` runs, notes after each run. Run it beside round 2 or before the last round, never after it, so a later round rates its top item. That item is built if it fits, else it is a known gap. Never a done prerequisite. |
| Done audit (references/done-audit.md) | Behaviour and security checks first, and they block: one `pixelriver playtest script pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage` run with real input (`click`/`tap`, `blur`, `reload`, `storage`, `goto`) covers most of them, plus one `--preview` run that plays the last segment to the ending. `--sizes auto` is desktop plus the phone sizes of `orientation` in pixelriver/project.json: `phone-landscape` (landscape), `phone-portrait` (portrait), both (any); on a landscape game a phone-portrait run only confirms the rotate card shows. Record checks (9-13, and the partial gaps of 15) are fixed if quick, else known gaps: they never block or trigger a re-audit. Under 2 hours the auditor gets the behaviour and security checks (and 14 and 15) plus one record item, the last critic round's `Changes built:` line checked in a capture of the audited commit, and you write 9-13 in their short form; what the auditor finds wrong on a record check goes on the `Known gaps:` line, never under your pass (Past the budget, step 3). An open correctness-review finding (check 14) blocks done like a behaviour check, and so does a game that declares nothing to the PixelRiver Editor (check 15, listed by `pixelriver audit ready`). `auditors` (1) auditor, time-boxed to `agentMinutes`; lint and `pixelriver budget` flag more at once (`audit-agents-over-cap`). At most `auditReruns` re-audits, each only after a blocker fix and scoped to it. |
| Tuning (`pixelriver-polish`) | At most `tuningPasses` (2, one more while 30+ min remain before the floor; 1 under 2 hours) passes, each one `pixelriver sweep <script> --seeds <sweepSeeds> --win "<path> <op> <value>" [--band lo-hi] --name <band>` (10 seeds on a frozen preview build, one line per seed in `.pixelriver/sweeps/<band>.json`), in the background, right after a commit (it holds the game's browser while it runs, so a gate or capture started meanwhile waits for it, up to 15 min); `--check` re-measures after a change that was not tuning and is not a pass. No hand-written `--seed 1` … `--seed 10` loops. Never block on a sweep. A band still outside its target after them is a known gap with its numbers. |
| Captures | `pixelriver playtest . --sizes auto --sheet --audio-coverage` once, at Finishing 3 (desktop and the phone sizes of the game's orientation, two at a time, in turns when captures are slow; a size whose capture timed out runs again alone; one `sheet.png`); a "capture stalled" reason (a screenshot that timed out) is the software renderer, not a load failure, and by itself no reason to change the game, unless the reason names a CSS filter over the canvas: take it off and run again; a page that "stopped answering" alone too points at a loop in the game that never yields; after a critic round, the scenario gate and one desktop `pixelriver playtest .` are enough until the done audit, where `pixelriver audit ready` names the sizes to run again when the game changed since Finishing 3 (one size at a time on a slow machine); milestone closes under 2 hours run none. `pixelriver sheet` for any set of PNGs: no hand-written Playwright or ffmpeg scripts. |
| Commit gate | `pixelriver scenario run --all` (four at once by default, half the last run's `--jobs` after a run the machine's load starved, one at a time on a machine with fewer than 4 CPUs) prints its expected duration first (from the last timings) and its time split after; while helpers that edit the source are out (not critics or reviewers) it runs on the frozen preview build by itself and says so in its first line (`--dev` keeps the dev server). Mid-milestone, commits go through `--quick --commit` (the scenarios the change reaches plus the smoke set, one size each, within 90 s; a tune is shown first and quick-checked in the background); `--all` at milestone close and Finishing. `pixelriver scenario run --changed` pays what is owed (in the background, when the quick run or the status line says it is due, or the owner pauses): it runs only the scenarios whose exercised files changed since their last green run, plus the smoke set (`smokeScenarios` in pixelriver/project.json, else the scenarios named smoke or boot, else the fastest); a root config change runs them all; a commit of wiki pages only runs as `--changed` by itself, and another records-only commit adds `--changed` (green without a run while the game is unchanged). From `stage=finishing` `--changed` runs everything once anything changed: the full gate is required at Finishing. On a machine with a GPU one GPU browser replays the screenshot scenarios beside the run, four at once (`gpu check:` line; the time line says how long it ran after the pool), with a 60 s cap after the run; the ones the cap cut go first next run. A failure labelled `[environment/capture]` (a screenshot that ran out of time, a server gone) is a capture or machine problem the gate already re-ran alone once, as it does a page load or kit start that ran out of time beside other runs and a page the dev server reloaded under the run (keep it parallel; `--jobs 2` if it repeats): read the capture line or run `pixelriver perf probe` before repeating the gate; one labelled `[intended change?]` means the design pages changed since it last passed: update the scenario to the new design or fix the game, and say which. |
| Records | Tick with `pixelriver wiki tick <page> "<item>" --evidence scenario:<name> …` (references never go stale), `pixelriver wiki sync` at each milestone close, `pixelriver wiki note final` for the final note: no record-keeping scripts. |
| Bake-offs | Audio always (lint `audio-bakeoff-missing` warns while an audio aspect has no bake-off and no "No audio bake-off: <why>" line on tech/services.md or audio/direction.md); images only where the Look breakdown finds two methods credible; 3D models only in a 3D game, or where the Look breakdown names a toon-3D or rendered-sprite look. A tie the CLI's re-judge leaves is settled by the CLI: under the agent reviewer (`sourcing.reviewer=agent`, or an unattended run) by the higher mean, recorded as a tie; under `human` or `both` the user picks in Home. Never add judging rounds by hand. |
| Checklists | One line, `left open: past the time budget, see the final note`, covers the open items of its section on `plan.md`, `polish/juice.md` or the Gameplay checklist (under the page title: the whole page). Lint accepts it only under a budget and only when it names the budget. `pixelriver wiki tick <page> --all-open --gap "<reason>"` writes a reason on each item instead. |
| Background agents | Every agent gets the time box `agentMinutes` from `pixelriver budget` (10 min for a budget of 6 hours or less, else 15) and writes partial results to a file as it goes; at most `maxParallelAgents` (4) run at once. Each is recorded in the agent ledger (`.pixelriver/agents.jsonl`), which `pixelriver status`, lint and the hands-off Stop hook read: on Claude Code the hooks record each helper (start, name, box and notes from the Agent call, done at its end, a resumed one again; `pixelriver agent list`), so never register one again under a second name; elsewhere `pixelriver agent start <name> --role <role> --box <min> --notes <file>` when it starts, `pixelriver agent done <name> --result "<words>"` when it reports (a done-audit agent's role contains "audit"; orchestration.md §5). When the box ends, check once (No idle waiting, below), use what it wrote and move on. Every prompt for an agent that edits code or makes assets names its wiki brief: `pixelriver wiki brief <targets> --for code` (or `--for assets`), where that command is unknown, the `## Open questions` and newest entries of `pixelriver/wiki/learnings.md`, never all of it; PixelRiver's own workflows add it themselves. Effort per role: asset generation, cleanup and wiki writing at medium; critics, reviewers, auditors and target-frame judges inherit the session's effort (PixelRiver was calibrated that way). Never put effort in a SKILL.md frontmatter (it overrides the user's level for the whole skill). Codex: pass `reasoning_effort` only where `spawn_agent` accepts it (unverified). PixelRiver never writes host config. |

## Finishing under a budget

These replace the open-ended parts of Finishing 1-8 ([finishing.md](finishing.md)):

- **When.** Content closes at 62.5%. Then quality work: the critic rounds and their fixes (the
  last in its window), the fun pass beside round 2 or before the last round. Finishing
  (`pixelriver project set stage=finishing`) starts at the quality floor; earlier only when the last round
  has every dimension at 8+ (a dimension `design/scope.md` `## Capped by the brief` caps with the user's
  quoted words counts as met), or when every critic round is spent (the cap and the scoped extra
  round, or no time for it, from the last round's window on) and each dimension still below has a
  filled `### Could not raise` row (Tried and Why in 2 or more words each, the Measured result a number or 2 or more
  words: "none" or a dash is not filled; the stage refusal names the dimensions still without one), or when the pass
  is waived (`n/a: <reason>` that lint accepts: the Shape of work is no one-shot, vertical slice, polished or full
  (complete, finished) game).
  A brief that asks for one battle is no reason to build more content. Before the floor `stage=finishing|done` is refused, naming the minutes
  to go and the dimensions below 8; only the user's own request sets it
  (`--reason "user: <their words>"`, recorded in `budget.forced`; `--force` alone does not). Lint
  `finish-before-floor` is an error when the recorded reason cites only the round cap or the
  budget, a warning when none is recorded. An earlier forced stage is not a precedent: the floor
  still holds. The Finishing steps wait for the stage too: the done audit starts at
  `stage=finishing` (`pixelriver critic record --audit` refuses before it), so the minutes before the
  floor go to the lowest dimensions, never to an early audit.
- **The round cap is not a reason to force.** Once the rounds are done, fix the last round's
  items until the floor, then the target match (with Game Targets the lowest of `pixelriver targets check`'s `next`; else `pixelriver compare <capture.png>
  pixelriver/wiki/art/targets/<frame>.png`; a hands-off build with no image service may have no frame: then the
  written art direction is the bar) and the lowest dimensions. Once every round is spent, filled `### Could not raise`
  rows for what you tried and could not raise end the wait (When, above).
- **Ahead of schedule.** Spare time before the last critic round goes to the lowest dimensions
  and the target match, never to moving the window (`lastRoundAt`, `floorAt`: the user's call).
- **The floor is the earliest finish, not the trigger.** Past it, while dimensions are below 8
  and more than 45 min remain before Finishing time, keep building the lowest dimensions' Mandatory-first
  changes until then (`pixelriver status` "now:" says so; tuning gets one more pass while 30+ min
  remain before the floor). At Finishing time stop adding: only Finishing 5-8 (ship checks, lint, the done
  audit, `stage=done`, the final note) are left. Past the budget: below.
- **Correctness review.** At content close and after the last critic round's fixes, run in the
  background while you build: at most `reviews` (4) per build, each boxed to about 10 minutes (`pixelriver review
  packet --minutes 10`; references/correctness-review.md). Under 2 hours one review: start it at content
  close, in the background, on its own, not batched with the critic packet. After a usage halt never re-run one in full:
  `pixelriver review packet --round <n> --recheck` re-runs only the skeptics and lenses that gave no answer.
- **Records (1-3, 6).** From Finishing time the record rules are lint warnings marked "a record gap, not a
  blocker": evidence, tick citations, open checklist items, asset pages, the look breakdown, the
  target match, the difficulty curve, the signature-hook page and the critic log's shape. Fix one if
  it is quick, else name it on the done audit's `Known gaps:` line. Still errors: the stage and the
  audit's Result, a missing critic pass while round 1 fits, placeholders, `status-stale` and the
  wiki's own structure. "0 errors" in Finishing 6 means those.
- **Difficulty (2).** A band still outside its target after its tuning passes is a known gap with
  its numbers.
- **Critic (4).** As in the table. A build with no critic round by Finishing time skips it: lint warns
  (`critic-log-missing`) and `pixelriver wiki note final` lists "no critic round (the time budget allowed
  none)".
- **Done audit (7).** You run the behaviour script, `pixelriver perf hitch` (lint `hitch-stale` at
  Finishing) and `pixelriver audio coverage --write` on the audited commit first and hand the auditor
  their paths; then one `--preview` ending run, one auditor in its box; a blocker still open at the
  end is reverted or cut to `## Out` (references/done-audit.md).
- **Final report (8).** The `pixelriver wiki note final` note is the whole final report.
- **Polish.** What is still open at Finishing time is a known gap; `pixelriver-polish` sizes the checklist for a
  budget.

## Under Ultracode, Codex Ultra, Copilot /fleet or autopilot

These modes fan out on their own; the caps still hold: `auditors` (1), at most 4 correctness
reviews (`reviews`; 1 under 2 hours), `criticsPerRound`, `agentMinutes`, `maxParallelAgents` (4) and under 10 agents per
workflow. Fan out only for the correctness review, critic rounds, the done audit, asset and
bake-off families (one agent per family, in small batches), target-frame judging and sweeps (`pixelriver sweep --parallel N`);
hand large self-contained implementation chunks only to subagents that own disjoint files (never a
workflow; orchestration.md §2). When the user's consent covers a large run, record it beside the consent as `pixelriver project set orchestration.size=large`: `pixelriver review packet` then picks `--max-agents 20` by itself (`medium` or unset keeps the default 9; `--max-agents` overrides both). The
interview, the design pages (written inline), wiki writing and the M1 core loop stay with you.
Copilot: subagents share the session's AI-credit limit; `pixelriver budget` prints the
`/limits set max-ai-credits <n>` line.

## No idle waiting

Waiting on your own background work is not a stopping point. Do not sleep-poll, and do not run a
foreground `until …; do sleep …; done` loop, which is a wait too (such loops can eat a third of
a build's time). Start the agent or command in the background, build the next item, and read the result
when its notification lands. While it runs, do the checks you can do yourself: captures, lint,
wiki records, the next fix. At most one check of a partial-results file per real work item in
between: never a turn that only checks status.

At box end, check once: the agent's notes file, plus the host's record (Claude Code: the workflow
journal `<transcript>/subagents/workflows/<runId>/journal.jsonl`; Copilot: `read_agent` or
`list_agents`). Five or more minutes with no new line, or "No task
found", means the run is dead: relaunch only the missing items (under the same ledger name: a
new start line is a new run). Otherwise use what it wrote and go on without it. Register a
workflow's journal.jsonl with `pixelriver agent start <name> --notes <journal path>` so `pixelriver watch` and
the box-end check see it. On Copilot, PixelRiver's notification hook (agent_completed) adds "PixelRiver: helper
finished: <title: message>" when a background helper ends; still read its notes file then.

| Host | When only background results remain |
|---|---|
| Claude Code | End the turn: the task notification wakes the session (a helper, or a gate or packet started with `run_in_background`). To wait for anything else, Monitor or one background `until` loop; the done audit stays in the background |
| Codex | Never end the turn to wait: keep building; where `wait_agent` is listed, wait with a timeout equal to what is left of the box, then read the partial files |
| Any other | One blocking wait on the agent's completion, capped at what is left of its box |

Hands-off builds (`handsOff: true` or `hooks.keepGoing: true` in pixelriver/project.json, set with `pixelriver project
set` on this machine, `handsOff=true` with the owner's words (`--user-approved`): the same value in a cloned or
copied project.json is off until the user says yes here): from
stage=building (`pixelriver project set stage=building` as the build starts; an unset stage counts once
plan.md has a ticked task), the Stop hook continues a turn that ends while plan tasks are open,
naming the next one. It never acts in the design round, and it lets the stop through for a question
to the user, a message ending with a local page's link line, a background agent inside its box (the hooks
record helpers, resumed ones too), a PixelRiver command (a gate, a packet) you started with run_in_background until
its task notification (Claude Code; not a wait on the owner such as `pixelriver turn wait`, a server, a loop, a gate
sent off with `&` or one from before this session's restart; a gate queued behind a loop that only sleeps counts
while this session's gate runs), stage=done or a passed budget, and after 8 continuations within 10 minutes (a host
without its own cap). While a round to mark or a pick waits on the owner in Home, it holds the stop until your
message ends with that link line (`pixelriver turn` prints it), whatever runs in the background.

Partial-results files (git-ignored `.pixelriver/`):

| Agent | Writes, as it goes |
|---|---|
| Critic | `.pixelriver/critic/r<n>/scores.md` (next to its packet): each dimension's score as soon as it has one |
| Fun pass | `.pixelriver/funpass/notes.md`: after each run |
| Auditor | `.pixelriver/audit/notes.md`: each check's result as it finishes |
| Target-frame judge | `.pixelriver/judging/<state>-<judge>.json` |
| Asset worker | `.pixelriver/notes/asset-<family>.md`: after each batch, what is done, what is left and any problems |
| Sweep | `.pixelriver/sweeps/<band>.json`: one line per seed |

## Past the budget: finish now

`pixelriver status` and lint (`past-budget`) say "past budget: finish now". Stop adding anything and:

1. Commit what works (the scenario gate still applies).
2. Run the done audit's behaviour checks, or what is left of them (the `--prod` script above).
   Fix only a crash, a softlock, a broken mode or a missing core feature; one you cannot fix in
   time is reverted or cut to `## Out`.
3. Every record check (9-15) still gets a line in the audit's notes (`.pixelriver/audit/notes.md`),
   but past the budget no auditor runs them (except 14 while a finding may be open and 15 while
   `pixelriver audit ready` lists it: they block): run each one not reached yourself, in its short form
   (`pixelriver wiki lint --finishing` for 9-13, `pixelriver review status` for 14, `pixelriver editor` for 15), and write
   `- <n> <name>: pass|fail — short form, past the budget — <what>`. A record failure never
   blocks: it is a known gap. A check with no line leaves the audit incomplete, and `pixelriver critic
   record --audit` refuses a "Result: pass" (references/done-audit.md). Under 2 hours this short
   form holds from the first audit: the fresh auditor keeps the behaviour and security checks (1-8,
   14 and 15; an unreached 14 or 15 that cannot block is yours too) and one record item, written as its
   check 9 line: each change on the last critic round's `Changes built:` line (polish/juice.md `## Critic pass`)
   shows in a capture of the audited commit taken after the change (it takes one when none is newer). You still
   write 9-13 this way, `— short form, under 2 h —`. What the auditor finds wrong on a record check (its
   check 9 line, or a remark under another check, such as a banner over the HUD) stands: your line for that check
   fails and names it, and it goes on the `Known gaps:` line unless you fix it and a new capture shows the fix.
   Never write a pass over it.
   Record everything else as known gaps (the bulk `left open:` line, the audit's `Known gaps:`).
4. `pixelriver project set stage=done`, then set game.md's "Stage: done".
5. `pixelriver wiki note final`: it writes the short final note in `game.md` (time used against the
   budget, what is in, the known gaps, the `pixelriver services spend` total line). Check it and say how
   to play.

Stop at done: no work after `stage=done` unless the user asks for more; then
`pixelriver project set stage=building` (the time at done stays out of the clock) and plan it as a
milestone.
