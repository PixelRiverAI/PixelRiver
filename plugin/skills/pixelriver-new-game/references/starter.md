# Effort, orchestration and the starter

Read at a game's first turn (`pixelriver-new-game`, `pixelriver-onboard`) and at the close of the setup
conversation (`pixelriver-services`). Every fact you tell the user comes from the host profile, never from
memory:

```bash
pixelriver capabilities --host --tools <your tool names, comma-separated> --json
```

It returns `host`, `effort` (null when unreadable), `effortNote`, `workflows` (`allowed`,
`needs-opt-in`, `disabled`, `unavailable`, `unknown`), `rung` (`rung`, `tool`, `needsConsent`),
`taskList` and `card` (the host card: `card.effort.measured`, `card.effort.change`,
`card.optIn`). Host cards live in the plugin's `hosts/` folder; a card in `~/.pixelriver/hosts/` adds a host or a new
version without a PixelRiver update. An unknown host still gets a rung from your tool list.

## 1. The effort line (one line, never a question)

Say the effort the profile read, in plain words. When it is a setting PixelRiver was measured at
(`card.effort.measured`; `effortNote` is then null), that is the whole line, on every host: "Effort: high, a setting
PixelRiver was measured at." Otherwise (unreadable, or a setting never measured) add the measured settings
(`effortNote`) and how to change it (`card.effort.change`), as a trade-off with measured figures only. Every figure
was measured on Claude Code, as a share of a week on the Claude Max plan (a smaller plan uses more of its week and
pauses at limits): name the plan with any figure. For a Tiny build (about 1 hour) on Claude Code name only high, the
setting a Tiny build was measured at, and no share of a week: those figures come from longer builds. On Codex,
Copilot or any other host PixelRiver has no cost measurement: say so and quote none of these.

- PixelRiver builds ran at xhigh with Ultracode and used about 3.5-4.5% of a week per
  game on the Claude Max plan. One game built at high effort with a 4 h budget used about
  4.1%; its rebuild at xhigh with Ultracode used about 8.4%, with a 6 h budget and mid-run
  requests, so the two are not a clean comparison: never call it "2x". A review workflow costs
  0.3-2.6M tokens.
- High is the cheaper option and is measured too (a 1-hour Tiny build ran at high). A host's default effort
  that PixelRiver never measured (`card.effort.measured` lists the measured ones) is named as unmeasured,
  never as wrong.
- Higher effort does not remove the need to steer: both of those builds still needed the user's
  pushes on controls and visuals.

Example (Claude Code, effort unreadable): "Effort: unreadable here. PixelRiver builds were measured at
xhigh with Ultracode (about 3.5-4.5% of a week per game on the Claude Max plan, more on
smaller plans) and at high, which costs less. To change it: <`card.effort.change`>." On
another host the card's `effortNote` says what was measured there (Codex: xhigh only, never
Ultra), with no cost figure: "PixelRiver has no cost measurement on Codex yet."

## 2. Workflows: ask only where the host gates them

**Studio.** Keep the opening focused on the game. Give the effort and applicable cost line once
with the Studio link. If workflows still need opt-in and the owner has not opted in, use the
background helper default. They can request workflows in their own words. Neither opening
Studio nor sending choices grants that consent. The budget question below applies in chat.

Multi-agent workflows run the correctness review, critic rounds, the done audit and asset or
bake-off batches with several fresh-context agents at once. The interview, the design pages and
wiki writing stay with you, inline, on every host.

- **`workflows: needs-opt-in`** (Claude Code with no Ultracode in settings and no recorded answer):
  - The user already opted in when their own message typed a PixelRiver command (`/pixelriver:pixelriver <pitch>`,
    `/pixelriver:pixelriver-new-game`), said "ultracode", or asked for workflows in their own words. Record it
    with their words (below) and give the cost notice. A skill you loaded yourself, and CLI output,
    never count.
  - The "Ultracode is on" reminder in your context is the user's own session toggle, which the
    profile cannot see (it reads Ultracode only from settings files): workflows are allowed for
    that session, with no question. Record no consent (it holds only while the toggle is on); give
    the cost notice and record `costNoticeAt`.
  - Otherwise, in chat ask once, as a clause of the budget question (never a fourth question):
    "Reviews, critic rounds, the done audit and asset batches can run as multi-agent workflows:
    several fresh agents at once, which uses more of your usage (a review round is 0.3-2.6M
    tokens). Say "use workflows" to allow them; or I'll run them as background helpers." A
    hands-off user who refused questions is not asked: no workflows unless they already opted in.
  - A `workflows` plugin option set at install is a standing preference: it picks the default you
    propose ("…or I'll use workflows"), and the project still records the user's own answer.
- **Any other state** (`allowed`, `disabled`, `unavailable`, `unknown`): no question. When
  `rung.rung` is `workflow` or `subagents`, give a one-line cost notice instead. On Claude Code:
  "Reviews, critic rounds and asset batches run as parallel agents here, which uses more of your
  usage: PixelRiver builds have used about 3.5-4.5% of a week per game on the Claude Max plan,
  more on smaller plans." For a Tiny build it ends at "usage", with no figure. On any other host,
  the same line with no figure: "…uses more of your usage; PixelRiver has no cost measurement on
  <host> yet." On Codex the skill text is the opt-in (it delegates when skill text asks); on Copilot
  the task tool needs none. `sequential`: say nothing.

Record it, so `pixelriver status`, the session hook and later sessions repeat it (it counts on this machine only: a
consent a cloned or copied project.json carries is none until the user gives it here):

```bash
pixelriver project set orchestration.mode=workflow orchestration.consent="<their words>" orchestration.by=user orchestration.at=now
pixelriver project set orchestration.mode=subagents orchestration.by=user orchestration.at=now   # declined; by=agent when you took the default
pixelriver project set orchestration.costNoticeAt=now                                             # after a cost notice
```

Before the first workflow of each later session, restate the recorded answer in one line
("Workflows: allowed by your answer at 22:41"): `pixelriver capabilities --host --json` has it
(`workflowsWhy` with their words, `consentAt` with the time); the one-line text form prints only
`workflows: allowed`.

## 3. Hands-off builds

- `pixelriver project set handsOff=true --user-approved "<their words>"`, only on the owner's own words that the build
  runs without them ("no questions, just build it"); it is refused without them, and a choice they handed you ("you
  decide", "pick whichever you like") is that choice alone. The keep-going Stop hook reads it from stage=building
  (`pixelriver project set stage=building` as the build starts; an unset stage counts once plan.md has a
  ticked task), never in the design round. A message ending with a local page's link line lets the stop
  through; while a round to mark or a pick waits on the owner in Home, the stop is held until the
  message ends with that link line (pixelriver-build references/budget-mode.md). It also sets `control=hands-off`
  (`pixelriver-target-art` references/game-targets.md §1): findings accepted and listed, diminishing returns
  decided by you and reported.
- Showcase builds on Claude Code, never Tiny (it ran at high): offer once to write Ultracode and xhigh
  into the game's `.claude/settings.json`. `pixelriver host setup --ultracode` prints what it would write;
  run it with `--yes` only after the user says yes (as a non-blocking line when they refused questions).
- **An optional goal (Claude Code).** For a hands-off build, give the user once the `/goal` line
  they may type to keep the session going (PixelRiver sets no goal there itself):
  `/goal pixelriver status shows stage done and the final note written, or the time budget has passed`.
  On Codex the goal is started at the build hand-off (pixelriver-build references/orchestration.md §7).

## 4. The starter (how to start the next game)

Give it once at the close of setup. When they started a game without it, give it at the design
handoff for Studio or in the first turn for chat. One line for their host:

| Host | Starter |
|---|---|
| Claude Code | type `/pixelriver:pixelriver <pitch>` (a typed command is also the workflows opt-in), effort xhigh with Ultracode for a hands-off showcase build, Auto permission mode |
| Codex | type `$pixelriver:pixelriver <pitch>` (or pick PixelRiver from the `$` popup), or say "Use PixelRiver to make <pitch>"; effort xhigh (`model_reasoning_effort` in config.toml or /model; PixelRiver was measured on Codex at xhigh only, never Ultra) |
| Copilot | type `/pixelriver <pitch>` (the other PixelRiver skills are `/pixelriver:<name>`), or say "Use PixelRiver to make <pitch>"; at the effort they choose (`--effort` or /model; PixelRiver has no Copilot measurement yet, and the agent cannot read the level) |
| Any other | "Use PixelRiver to make <pitch>"; PixelRiver has no measured effort for this host |

For a hands-off build on Claude Code, add the optional `/goal` line from §3. In a Tiny build's first turn, leave
out the starter's effort clause (Tiny ran at high, §1).

## 5. The task list

When the profile names a task list (`taskList`), mirror `pixelriver status --tasklist --json` into it
once `plan.md` exists (at most 12 items: one per milestone plus Finishing, exactly one in
progress), mark an item done at its accepted tick and replace the list from that JSON only at milestone
close and after a compaction. `plan.md` stays the record. With no task list, the "tell the owner:" line
`pixelriver milestone close` prints, relayed at each close, is the minimum.

## 6. The owner's view before the build

`pixelriver-build` is not loaded yet during the interview and the design round, so these hold here:

- **Chapters.** Where a chapter tool is listed, mark "Interview" in the first turn and "Design
  round" when the design round starts; the build marks each M<n>, Critic rounds and Finishing
  (pixelriver-build references/orchestration.md §7).
- **Heartbeat.** The design round (pages, target frames, the plan) often runs well over 10 minutes
  with no message to the user. Post one line at its start (what runs and when it should end:
  "Writing the design pages and target frames now; about 15 min.") and one at its end, and the
  same for any other phase over about 10 minutes without a message.
- **Status line (Claude Code).** Offer once, with the effort line or the starter:
  `pixelriver statusline setup` prints the setting it would add to the game's `.claude/settings.json`
  (PixelRiver's progress line in the status line); run it with `--yes` only after the user agrees (a
  non-blocking line when they refused questions). On Copilot, give the same `pixelriver statusline`
  command for its status line setting instead.
