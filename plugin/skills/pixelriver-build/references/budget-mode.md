# Building to the owner's time limit

A build has a time budget only when the owner named a time, in chat or in the brief: never set or raise hours on your
own, whatever a command suggests. "No limit" and "polished" are no budget: the build skill's "Keep going while it gets
better" covers them. Everything else in the build skill holds under a budget too, quality first; the clock only says
when to stop adding.

`pixelriver project set budget.hours=<h> budget.playtimeMinutes=<m> budget.by=user` (`by=brief` when the request names the
time). `pixelriver status` shows the clock and the check that is due; `pixelriver budget` prints every date and cap, and whether
another critic round fits.

**Look and play checks:** under 8 hours a play check is worth running but not owed, under 4 hours no look check is owed,
under 2 hours neither is: the critic round is then the fresh eye. Run one anyway when there is time for it. In a game
with no target pictures the look check is a critic round, and one made while the content is being built uses up none.

## Schedule

| By | What is done | 1 h | 5 h |
|---|---|---|---|
| 8% | design, target frames, scaffold | 0:05 | 0:25 |
| 25% | M1 playable end to end, committed | 0:15 | 1:15 |
| 62% | content, art and audio in; from here only better, not more | 0:38 | 3:08 |
| 87%, or 15 minutes before the end under 2 hours | stop adding: ship checks, the done audit, `stage=done`, the final note | 0:45 | 4:23 |
| 100% | committed and done | 1:00 | 5:00 |

Time left over goes to the lowest look and play findings, not to new content. Nothing holds you back from Finishing
early; when much of their time is left, `stage=finishing` says so, and that time is for the game unless they asked to
stop. Cut scope when a milestone runs late, and tell the owner at once ("Cut: the second boss (time). Say if you want it
back."). In a content cut, one core loop with a start, a build-up and an ending beats three thin ones.

## Tiny (under 2 hours)

- One critic round with one critic, one correctness review at content close on its own, one difficulty pass. Boxes of
  10 minutes.
- Milestone closes need no production playtest: Finishing 3 runs the first (`--sizes auto --sheet --audio-coverage`), so
  leave it its minutes.
- A measured 1-hour build was done at 0:50. Done early is fine; more time is the owner's call.

## The clock

- It starts with the first `budget.hours`, at `pixelriver init`'s time when that was within the hour. Set
  `budget.startedAt` only to a start the owner stated in words, never to a file's time.
- A halt you did not cause does not count. An hour or more without any work, and the owner's pause
  (`pixelriver hold`), leave the clock by themselves; the rest:
  `pixelriver budget pause <minutes> --reason usage-window`, or `--until <ISO time>` for a new deadline you were given.
- `stage=done` stops it. After a later request the time in between is left out.
- Shortening a running clock or moving its start earlier is the owner's: `--user-approved "<their words>"`.

## Finishing under a budget

Follow [finishing.md](finishing.md). When the time gets short, these stay: the full gate, the production playtest, the ship
checks, the done audit, the final note. The rest becomes a known gap, said as one:

- One line, `left open: past the time budget, see the final note`, covers the open items of its section on `plan.md`,
  `polish/juice.md` or the Gameplay checklist. A difficulty band outside its target is a gap with its numbers.
- From the stop-adding date lint only warns about missing evidence, open items and a critic score below the bar. Errors
  stay for the stage, the audit's result, placeholders, a stale status and the wiki's own structure.
- A blocker you cannot fix in time: take back the change that causes it, or cut that part to `## Out`.

## Past the budget

`pixelriver status` says "past budget: finish now". Stop adding, and:

1. Commit what works, through the gate.
2. Run what is left of the done audit. A check nobody reached goes to one more fresh auditor, past the budget too: an
   audit with a check missing is never a pass. Fix its blockers and nothing else.
3. `pixelriver project set stage=done` (it needs the audit's record, past the budget too), then game.md's "Stage: done",
   then `pixelriver wiki note final`: time used, what is in, the known gaps, the spend. Check it and say how to play.

Files changed after the budget ended still make a look or play check due. Stop at done; more is a new milestone, on the
owner's word.
