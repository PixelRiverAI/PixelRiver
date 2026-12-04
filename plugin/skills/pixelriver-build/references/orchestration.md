# Orchestration: fan-out, background agents and the owner's view

PixelRiver uses the strongest fan-out your host offers for the checks that need fresh eyes, with the
same calibrated caps everywhere, and steps down in good order: workflow, then subagents, then
sequential. Measured on one game: a one-agent review kept 8 findings where workflow reviews kept 25,
and a done audit run by 6 agents against a cap of 1 cost 592k tokens.

## 1. Pick the rung from your own tool list

Run `pixelriver capabilities --host --tools <your tool names, comma-separated>` once per session. Its
line includes `pick: <rung> via <tool>`; with `--json`, branch on `rung` (`rung`, `tool`,
`needsConsent`) and `workflows`, never on the host's name:

| What it says | Do |
|---|---|
| `workflows: allowed` and a workflow tool listed | Workflows for the checks and fan-outs in section 2 (implementation chunks go to subagents) |
| `workflows: need opt-in` (JSON `needs-opt-in`; the only state that asks) | Subagents now. Where the user's own words already opt in (section 4), record them and use workflows; otherwise ask once, at a natural question point, never as a blocking stop mid-build |
| A spawn, subagent or task tool listed | Subagents (background where the tool allows), one per job |
| None of these | Sequential: run each job yourself, in order, boxed |

A new host or version with a subagent tool gets parallel checks with no PixelRiver update: per-host
facts live in data cards (the plugin's `hosts/*.json`), and a card in `~/.pixelriver/hosts/` adds or overrides
one (schema: the plugin's `hosts/README.md`).

| Host | Strongest rung | Opt-in |
|---|---|---|
| Claude Code | the plugin's workflows (`/pixelriver:review`, `/pixelriver:critic-round`, `/pixelriver:done-audit`, `/pixelriver:asset-fanout`, `/pixelriver:target-check`), else background subagents (the `pixelriver:*` agents): [host-claude-code.md](host-claude-code.md) | workflows need the user's opt-in; subagents need none |
| Codex | subagents (`spawn_agent`); `wait_agent` waits with a timeout | none: this text is the opt-in; give the cost notice |
| Copilot CLI / VS Code (experimental) | task subagents; `/fleet` when the user started with it; dynamic workflows only when the host line reports them | none: give the cost notice |
| Any other | whatever your tool list offers, by the table above | |

Cursor and Gemini CLI: detected, unsupported.

## 2. What fans out, and what never does

**Fans out:** critics and the fun pass (references/critic-round.md), target-check scorers (`pixelriver targets packet`),
the done auditor
(references/done-audit.md), review lenses and skeptics (references/correctness-review.md),
target-frame judges, asset families (one agent or workflow per family, in small batches: a kill
loses one family, not nine), bake-off candidates, and large self-contained implementation
chunks. `pixelriver sweep` runs seeds in parallel itself.

**Stays with you, on every host:** the interview, the design pages (written inline; a page
workflow only when clearly faster), wiki writing, the plan and the M1 core loop. A page
workflow can run over 20 min while finished target frames wait.

**File ownership, every host:** a helper that edits code owns a disjoint set of files named in its
prompt; you own the shared files (entry point, constants, scenes it does not own), integrate and
commit. Judges (critics, auditor, lenses, skeptics, target judges) are read-only except their notes
file. **Captures while others edit:** see §5, item 5. **Tracks:** audio, UI and story helpers are their own track (from
the name, or `--track`); each track commits its staged files on its own, never waiting for another: `pixelriver scenario run
--changed --track <t> --commit -m "…"` gates the staged tree in a snapshot (another track's unstaged edits are not in it)
and commits it on top of whatever HEAD is then; `pixelriver status` says which tracks are ready. A `--track` other than
look takes only what its own helpers edited (`--include-track look` adds yours); a plain `--commit` while helpers are
out with unstaged edits gates only the staged tree by itself. Read each run's own
output folder from the path it prints, never the newest folder under `.pixelriver/playtest/` (a helper's run may be newer).

## 3. Caps (the same on every host and under Ultracode, Codex Ultra, Copilot `/fleet` or autopilot)

- At most `maxParallelAgents` open at once (`pixelriver budget`; the host line's "parallel agents" may be
  lower; Codex 4). Helpers never start helpers of their own: one level.
- `criticsPerRound` critics, 1 auditor, `reviews` correctness reviews, each helper boxed to
  `agentMinutes`.
- Under 10 agents per workflow; the shipped workflows hold their caps in code. A review sized from
  recorded consent to large orchestration: `pixelriver review packet --max-agents 20`, which the packet
  picks by itself once `orchestration.size=large` is recorded beside the consent.
- Effort per role (references/budget-mode.md "Background agents"): asset work, cleanup and wiki
  writing at medium, judges inherit the session's effort.

## 4. Consent and the cost notice

- **Where workflows need opt-in:** the user's own words count ("use workflows", "ultracode",
  a PixelRiver command they typed whose instructions run workflows; [host-claude-code.md](host-claude-code.md)
  has that host's rules). CLI output never counts. Record it once:
  `pixelriver project set orchestration.mode=workflow orchestration.consent="<their words>" orchestration.by=user orchestration.at=now`
  (it counts on this machine only: a consent a cloned or copied project.json carries is none, and session start names
  it as not confirmed), and restate the recorded answer in one line before the first workflow of each later session
  ("Workflows: allowed by your answer at 22:41": `pixelriver capabilities --host --json` gives
  `workflowsWhy` and `consentAt`).
- **Everywhere else, and when Ultracode, Codex Ultra or Copilot `/fleet` is on or delegation starts:** tell
  the user once that this build uses more of their usage, in pixelriver-new-game references/starter.md's
  words, never a bare multiplier and never one build's figure against another's. On Claude Code:
  "Multi-agent checks are on, which uses more of your usage: PixelRiver builds have used about 3.5-4.5%
  of a week per game on the Claude Max plan, more on smaller plans; a review workflow is
  0.3-2.6M tokens." Tiny: it ends at "usage". Elsewhere, no figure (every figure was measured on Claude Code):
  "Multi-agent checks are on, which uses more of your usage; PixelRiver has no cost measurement on
  <host> yet." Then `pixelriver project set orchestration.costNoticeAt=now`.

## 5. The helper's prompt (every helper, every host)

1. Its job, its owned files, and its notes file (`.pixelriver/notes/<name>.md`, an asset family
   `.pixelriver/notes/asset-<family>.md`; the references name the critic, auditor, review and judge
   files), where it writes each result the moment it has one.
2. The wiki brief: `pixelriver wiki brief <area|page|file…> --for code|assets|review --out .pixelriver/briefs/<name>.md`,
   and "read it first" (with no brief file, the helper runs `pixelriver wiki brief <area>`; never a
   whole `learnings.md`, which grows past one tool view).
3. Its time box (`agentMinutes` from `pixelriver budget`: 10 min for a budget of 6 hours or less, else
   15): when it ends, stop and return what you have.
4. The CLI: bare `pixelriver`, else the stable launcher: the path on the session-start hook's
   `PixelRiver CLI:` line, or `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"`; never a versioned plugin
   path.
5. Captures: dev-server runs are frozen at page load (other agents' saves never reload them; a `reload` step picks
   up edits); `--preview` for a production-like snapshot. A run whose page reloaded anyway (a dev-server restart)
   fails with `--preview` in its message: switch to it, never loop re-runs.
6. Never sleep-poll, and never run a foreground `until`/`while … sleep` loop, or a `node -e` / `python -c` script
   that waits on a timer or polls a file (the hook refuses all of them): run a command once, read its output, move on.
7. Delete only paths named in full; never `rm -rf` a shell variable or a glob.
8. Start no helpers or workflows of its own.
9. Code in a game with the playtest kit: feel-row values go into the knob set (`defineKnobs`), read where used;
   each placed kind it adds is an entity type with its `items`, in the same edit (`pixelriver guide pixelriver-editor` §1).
10. End the report with `Learning: <area>: <gotcha and the exact fix>` and
   `Wiki: <page>: <fact that changed>` lines; you turn them into records with `pixelriver wiki inbox` at
   milestone close.

Record each helper: on Claude Code the hooks do it (start, name, box and notes from the Agent call, done at its
end; a helper resumed with SendMessage gets a new run and box), so never register one again under a second name; elsewhere `pixelriver agent start <name> [<name> …] [--notes <file>] [--box <min>] [--role <role>] [--track <t>]` (a done
auditor's role contains "audit"), and `pixelriver agent done <name> --result "<words>"` when it reports
(several names, or `--track <t>`, close a wave at once); `pixelriver status` prints a `background:` line per helper. Never
append to `.pixelriver/agents.jsonl` by hand: `pixelriver agent done` also closes a helper that status calls
dead or out but that finished, and after the host closed one it still records your `--result`. Helpers end their notes
file with `Done: <one-line result>`.

## 6. Waiting

Build the next item while helpers run; never poll just to wait. At most one check of a notes file
per real work item. When only background results remain: Claude Code ends the turn (the task
notification wakes the session); Codex never ends the turn to wait (where `wait_agent` is listed,
it waits with a timeout of what is left of the box); any other host waits once, capped at the box.
At box end check once: the notes file plus the host's record (references/budget-mode.md "No idle
waiting" names them per host).
Five minutes with no new line, or "No task found", means the run is dead: relaunch only the missing
items under the same name. Otherwise use what it wrote and go on.

## 7. The owner's view

- **The owner's turn.** `pixelriver turn` lists what waits on the owner (a round to mark, a pick, a
  checkpoint, a key or approval page, a scene to decide) and what to say for each; `pixelriver turn
  wait`, in the background, returns on the first answer of any kind. A link line is the last line
  of your message, alone, in bold, repeated while its row waits; an error's `owner:` line is
  relayed word for word. The message shapes: pixelriver references/talking-to-the-owner.md.
- **Task list.** When your tools include a task-list tool (the host line's "task list"), mirror
  `pixelriver status --tasklist --json` into it: at most 12 items, one per milestone plus Finishing, the
  current milestone expanded while it fits, exactly one in progress. Mark an item done at its accepted
  tick; replace the list from that JSON only at milestone close and after a compaction. plan.md
  stays the record: the list never shows more done than plan.md proves. No such tool: a progress
  line in your message is the minimum.
- **Progress lines.** At each milestone close relay the "tell the owner:" line of
  `pixelriver milestone close`; after each logged critic round, `pixelriver critic scores`; at a forced stage, a
  cap change, a scope cut or a late milestone, one line at once ("Cut: touch controls (time
  budget). Say if you want them back.").
- **Heartbeat.** A phase that runs more than about 10 min without a message to the owner (design
  pages, a critic round, the review, the done audit) gets one line at its start and end: what
  runs and when it should end.
- **Push and files.** Where a push-notification tool is listed: M1 playable (with the URL), a
  question that truly blocks the work, done (URL, at the bar or not, known-gap count) and an
  out-of-credits stop. Where a file-sending tool is listed, send a milestone close's capture
  sheet, if any; otherwise give its path.
- **Chapters.** Where a chapter tool is listed: Interview, Design round, each M<n>, Critic rounds,
  Finishing, with the task list's titles.
- **Codex goal.** At the build hand-off, where a goal tool is listed, start a goal whose completion
  is PixelRiver's done gate (stage done, the done audit's last Result pass, 0 lint errors); otherwise give
  the user the `/goal` text once. On Codex the task-list tool is `update_plan` (opt-in from
  0.152.0), and owner updates go through `send_user_message_async` where it is listed. Use the goal
  tool names your tool list shows.

## 8. Separate sessions and options not used

- **One driver.** The session that runs build commands (scenario run --commit, milestone close, a plan tick, wave
  keep, stage=building) holds the build lease (`pixelriver lease`); another session answers and leaves the build to it,
  unless the user asks it to drive (`pixelriver lease take`: the old driver's build commands are then refused). Any shell
  command of the driver keeps it; a lease quiet for 90 minutes passes to the next driver.
- A separate session is only for a separate follow-up after done (a phone port, another art pass, a
  music bake-off): propose it with its own worktree and a cheaper effort where your host can start
  sessions. Parallel games only when the owner asks; never split one game's checkout across
  sessions.
- Not rungs, never used: Claude Code's experimental agent teams, Copilot's `/rubber-duck`, `/review`, `/tasks` and
  `/delegate` (it sends the session to GitHub as a pull request), and Codex cloud tasks. They run
  stock agents with generic prompts (no PixelRiver packet, brief or caps), only manage running
  subagents (`/tasks`), or change files outside the game checkout (cloud tasks).
