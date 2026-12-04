# Correctness review

Across about 45 builds, fresh read-only reviews of the game's own diff found more real bugs than
critic rounds, scenarios and sweeps together: a gamepad that could not buy or sell, a per-frame HUD
leak (60 to 12 fps), a crash buying an upgrade, a game-winning shortcut that survived 4 critic
rounds, a CRLF word list that made a fresh clone unwinnable, end cards skipped by a held key.
Critics play the opening; a review reads every path the diff touches.

## When

- At content close, after the last critic round's fixes, and before the done audit when `src/`
  changed since the last review (`pixelriver review status` says so).
- Under a time budget: at most `reviews` (`pixelriver budget`; 1 under 2 hours, at content close, alone, never batched
  with the critic packet), each boxed to about 10 minutes (`--minutes`).

## How

1. `pixelriver review packet` writes `.pixelriver/review/r<n>/`: `brief.md` (the range from the end of the
   last logged review, else the first commit (its files included), to HEAD; the changed files; win and lose, controls
   and stages from the wiki, and the learnings and decisions that cite the changed files; the
   focus checklist), `prompts/`, `workflow-input.json` and `review-workflow.js`.
2. Run it in the background and keep building, with the strongest orchestration your tools offer
   ([orchestration.md](orchestration.md)); brief.md "Run it" has the exact commands:
   - A workflow tool the user opted in to (or a review command the user typed): `review-workflow.js`
     as the script path, or the `pixelriver:review` plugin workflow with args
     `{"packet": "<the round folder's absolute path>", "round": <n>}` (plus `"game": "<the game's
     absolute folder>"` when the session's folder is not the game's). Three read-only finder lenses, then skeptics with
     several findings per agent, skeptic 2 only where skeptic 1 did not confirm, under 10 agents
     (`--max-agents`); it returns the result with how it ran, for step 3's `--from`.
   - A workflow tool the user has not opted in to: describe the review and its cost and ask, or use the
     subagents version.
   - A subagent tool (spawn, subagent or task) and no workflow: brief.md "Subagents version". You
     start the lens and skeptic subagents and write `result.json`, `orchestration` included. Start
     from the round's `result-template.json` (a draft in `notes/`, checked with `pixelriver review log
     --round <n> --check --from <draft>` before the subagents start): `notes`, `lenses` and
     `findings` are lists, never one string. The workflows check the shape before any reviewer
     starts.
   - No subagent tool: brief.md "Single-agent version".
   Every agent gets its time box and appends partial results to its own notes file in
   `.pixelriver/review/r<n>/notes/`.
3. `pixelriver review log --round <n>` checks result.json and writes `## Correctness review <n>` on
   `tech/verification.md`, with how it ran; the next packet starts where this range ends. After a
   workflow, `--from <its output file>` is checked the same way and written to result.json. Without
   `orchestration` in it: `--mode subagents|single --agents <n> --fallback "<why not a workflow>"` (project.json's
   `orchestration` fills one left out; one refusal names every flag still missing).
4. Fix each kept finding, most severe first; unverified ones count as kept. Each gets a regression
   that fails without the fix and passes with it (run it red first), then
   `pixelriver review log --round <n> --fixed <id> --scenario <name>`. Held input has hold steps:
   `{"pointer": {"down": "#sel"}}` until `{"pointer": "up"}`, `{"pad": {"hold": ["rb"], "frames": 30}}`.
   A regression of another kind is just as good: `pixelriver review fix <id> --regression <kind:ref>`
   with `unit:<test file>[#<test name>]`, `browser:<script>` (a standalone browser regression),
   `boot:<script>` (a bug before the playtest kit loads), `device:<check>`
   (a physical pad check from the play window) or `owner:<area>` (the owner accepted it). It must
   exist, and pass where PixelRiver records the run. A pre-kit boot bug takes `boot:`, never a bent scenario
   or "unscriptable".
   Two honest ways to close a finding without a regression; both count as closed in `pixelriver review
   status` and the done audit:
   - `--fixed <id> --unscriptable "<why>" --evidence <file:line>`: fixed in code, and no scenario
     step can drive it; the final note lists it.
   - `--fixed <id> --not-a-defect "<measured evidence>"`: a measurement disproved it (58 px
     measured where the finding claimed 54).
   The log's `check:` lines name same-file findings with similar titles: one fix may close both.
5. After a usage halt or a dead agent: `pixelriver review packet --round <n> --recheck` writes
   `recheck-workflow.js` (run it as the script path; it carries the findings) and
   `recheck-input.json` (for `pixelriver:review` with `"recheck": true`), which re-run only the skeptics
   and lenses that gave no answer; then log again. Until then a
   round with a dead lens does not cover its range: `pixelriver review status` lists the gap and the next
   packet re-covers that range.

## Do not

- Count a skeptic that died, halted or returned nothing as a refutation: it is unverified, never a
  refutation (`pixelriver review log` refuses a result that does). Refuted takes two skeptics with evidence;
  if play later proves a refuted finding real, fix it and mark it with `--refuted-real`.
- Delete or loosen an assertion to make a regression scenario pass: fix the game.
- Close a finding as unscriptable or not a defect to skip work: unscriptable needs the fix's line,
  not a defect needs a measurement.
- Hand-write review workflows or parse their output: the scripts and result.json have a fixed shape.
- Judge the live tree: the review reads the packet's commit, so a later fix is not a refutation.
- Turn findings into new features: fix the defect, nothing more.
