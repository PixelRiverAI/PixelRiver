# Effort, cost, workflows and how to start the next game

What to tell the owner once about usage, and what to record. Every fact comes from the host profile, never from memory:
`pixelriver capabilities --host --tools <your tool names, comma-separated> --json` (`effort`, `effortNote`, `workflows`,
`rung`, `taskList`, `card`).

## 1. The effort and cost line

One line, said once with your first message or the Studio link. Never a question.

- **Effort:** the level the profile read. When it cannot be read, or was never measured, add `effortNote` and how to change
  it (`card.effort.change`).
- **Cost,** when agents or workflows can run (`rung.rung` is `workflow` or `subagents`). On Claude Code: "Reviews, critic
  rounds and asset batches run as parallel agents, which uses more of your usage: PixelRiver builds have used about
  3.5-4.5% of a week each on the Claude Max plan, more on smaller plans." A one-hour game: no figure. Any other host:
  "PixelRiver has no cost measurement on <host> yet." Never a multiplier.

Then `pixelriver project set orchestration.costNoticeAt=now`.

## 2. Workflows: ask only where the host gates them

Workflows run reviews, critic rounds, the done audit and asset batches as several fresh agents at once. Without them the
same work runs as background helpers. The interview, the design and the plan never go to either.

- **They already said yes** when their own message typed a PixelRiver command (`/pixelriver:pixelriver <pitch>`), said
  "ultracode" or asked for workflows. Record it in their words. A skill you loaded or a CLI line is no yes.
- **The "Ultracode is on" reminder in your context** is their own switch for this session, and the profile cannot see it:
  workflows are allowed while it is on, with no question. Record the cost notice, not a consent.
- **`workflows: needs-opt-in` and neither of those:** in chat, one clause on the size question ("…or say 'use workflows' to
  let reviews and asset batches run as several agents at once"). In Studio do not ask: use helpers unless they bring it
  up. In a hands-off build do not ask.
- Any other state: no question.

```bash
pixelriver project set orchestration.mode=workflow orchestration.consent="<their words>" orchestration.by=user orchestration.at=now
pixelriver project set orchestration.mode=subagents orchestration.by=user orchestration.at=now   # they declined; by=agent when you took the default
pixelriver project set orchestration.costNoticeAt=now                                             # after a cost notice
```

A yes counts on this machine only. Before the first workflow of a later session say it in one line ("Workflows: allowed by
your answer at 22:41": `workflowsWhy` and `consentAt` in the profile).

## 3. Hands-off builds

Only on their own words that the build runs without them: `pixelriver guide one-shot`. A hook then keeps the build going at
each turn end, until `pixelriver hold "<their words>"`. On Claude Code offer two things, as lines that wait for nothing:

- For a showcase build, Ultracode and extra effort in the game's `.claude/settings.json`: `pixelriver host setup --ultracode`
  prints what it would write; add `--yes` only after they agree.
- The line they may type themselves: `/goal pixelriver status shows stage done and the final note written, or the time
  budget has passed`.

## 4. How to start the next game

Say it once, when a setup run closes or when they started without it:

| Host | They type |
|---|---|
| Claude Code | `/pixelriver:pixelriver <pitch>` (this is also the yes to workflows) |
| Codex | `$pixelriver:pixelriver <pitch>`, or "Use PixelRiver to make <pitch>"; measured at xhigh effort only |
| Copilot | `/pixelriver <pitch>`, or the same sentence |
| Any other | "Use PixelRiver to make <pitch>" |

## 5. The task list

When the profile names one, mirror `pixelriver status --tasklist --json` into it once `plan.md` has milestones.

## 6. While they wait

- Where a chapter tool is listed: "Interview" in the first turn, "Design round" when it starts.
- A phase that runs over ten minutes without a message gets one line at its start (what runs, about how long) and one at
  its end.
- Claude Code: `pixelriver statusline setup` prints the setting that shows PixelRiver's progress in their status line; add
  `--yes` only after they agree. Copilot takes the same `pixelriver statusline` command by hand.
