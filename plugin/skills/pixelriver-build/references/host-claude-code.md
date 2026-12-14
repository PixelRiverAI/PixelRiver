# Claude Code: the host-only names

The shared skill text says "your host's skill tool", "a workflow tool", "a task-list tool". This
page maps those to Claude Code (desktop app and CLI). Facts come from the `claude-*.json` cards in the plugin's `hosts/` folder;
`pixelriver capabilities --host --tools <your tool names>` prints what this session has.

## Skills and questions

- Load or reload a PixelRiver skill with the Skill tool (`pixelriver:pixelriver-build`, `pixelriver:pixelriver-new-game`, …),
  never by reading its SKILL.md: a file read is gone after a compaction.
- Ask with AskUserQuestion when it is listed (at most 3 questions, each with a default).

## Workflows: opt-in

The Workflow tool runs only after opt-in: the user typed "ultracode", Ultracode is on (the
"Ultracode is on" reminder or an `ultracode` settings key), the user asked for a workflow in their
own words, the user typed a skill or slash command whose instructions run workflows (typing
`/pixelriver:pixelriver <pitch>` starts PixelRiver that way), or the user asked for a named or saved workflow. A
skill you loaded on your own does not count: describe the workflow and its cost, then ask (otherwise the host answers "You
haven't opted into that" and the check falls back to one agent).

- Unverified: whether one yes covers every later workflow (so record consent once with
  `pixelriver project set orchestration.consent=…` and restate it each session), and whether the plugin's
  `workflows` setting (on by default, `CLAUDE_PLUGIN_OPTION_WORKFLOWS` in hooks) counts as
  opt-in: treat it as a standing preference only.
- `CLAUDE_CODE_DISABLE_WORKFLOWS`, `disableWorkflows: true` or `enableWorkflows: false` turn
  workflows off; the host line then says `workflows: disabled`.
- Hands-off showcase builds, never Tiny (it ran at high): offer `pixelriver host setup --ultracode` (prints what it would write), and
  run it with `--yes` only after the user agrees. It takes effect in a new session.

## The shipped workflows

| Workflow | Args | Agents |
|---|---|---|
| Correctness review | `pixelriver review packet` writes `review-workflow.js`: run it with the Workflow tool's `scriptPath` (run live), or the `pixelriver:review` plugin workflow with `{"packet": "<the absolute path of .pixelriver/review/r<n>>", "round": <n>}` (plus `"recheck": true` after `--recheck`) | 1 reader, 3 lenses, batched skeptics; under 10 unless the packet allows more |
| `/pixelriver:critic-round` | `{"packet": "<the absolute path of .pixelriver/critic/r<n>>", "round": <n>}`; optional `critics`, `minutes`, `focus` | 1 reader, 1-3 critics, at most 6 |
| `/pixelriver:done-audit` | optional `{"commit": "<sha>", "minutes": <n>}`; a re-audit: `{"recheck": "<the fix>", "checks": [<numbers>], "round": <k>}` (k: the re-audit's number) | 1 reader, 1 auditor, at most 4 |
| `/pixelriver:asset-fanout` | `{"families": ["<name>" or {"name", "goal", "files", "method", "recipe"}], "minutes": <n>}`; optional `"game"` (the game's absolute folder) and `"gates"` (the output of `pixelriver gates --json`). Families named in args are the whole batch; one the planner leaves out (every one, when the planner returns nothing) starts only with a `"method"` of its own in args, from the Look breakdown; a family's name is its art aspect, and its optional `"recipe"` (`{"id", "preset", "variants"}`: `aspects.<aspect>.recipe`, or the one the Decision names) makes each file with a run of that recipe; with no readable gates only families that spend nothing start. A family whose runs wait on the owner comes back WAITING in `next`, never in the relaunch list | 1 planner, one worker per family, at most 9 |
| `/pixelriver:target-check` | `{"packet": "<the absolute path of .pixelriver/targets/check-<n>>"}` (from `pixelriver targets packet`); optional `scorers`, `minutes`, `scope` | 1 reader, 1-3 `pixelriver:target-scorer` agents, at most 5 |

Each of the five also takes `"game": "<the game's absolute folder>"`: workflow agents start in the
session's folder, so when that is not the game, pass it (or the packet as an absolute path), and a
relative `.pixelriver/...` is then found in the game's folder, never in the session's.

Prefer the packet's `review-workflow.js`; the `pixelriver:review` plugin workflow is the alternative. A run a
permission rule blocks returns "Allow Agent(pixelriver:…)": ask the user to allow it. In `-p` runs the
host needs `Workflow(pixelriver:*)` allow rules. While a workflow runs, its journal is
`<transcript>/subagents/workflows/<runId>/journal.jsonl`: read it once at box end.

A workflow writes no files: the review and the target check return their result. Pass the run's output file to
`pixelriver review log --round <n> --from <file>`, or as `<output>` in the target check's `recordCommand`
(`pixelriver targets score <file>`): the task output file named when a run starts in the background, or
`<transcript>/workflows/<runId>.json` (the runId is in the Workflow tool's result). Both hold the returned value under
`result`, and both commands check it before they write anything.

## Subagents: the pixelriver agents

Background Agent-tool subagents need no opt-in (the host allows 20 at once and 3 levels; PixelRiver keeps
`maxParallelAgents` and one level). Use the plugin's agent types:

| Agent | Job | Effort |
|---|---|---|
| `pixelriver:critic` | a critic round judge | inherits |
| `pixelriver:auditor` | the done audit | inherits |
| `pixelriver:review-lens`, `pixelriver:skeptic` | review finders and refuters | inherit |
| `pixelriver:asset-worker` | one asset family | medium |
| `pixelriver:wiki-scribe` | mechanical wiki records | medium |
| `pixelriver:target-scorer` | a target check scorer | inherits |
| `pixelriver:scene-reviewer` | one lens group of a scene packet (its `workflow.js`) | inherits |

Their bodies carry the brief, time box and partial-results rules; your prompt still names the brief
path, the owned files and the notes file. Set the Agent tool's `effort` only as this table says;
never put effort in a SKILL.md frontmatter. Waiting: when only background results remain, end the
turn: the task notification wakes the session.

## Task list, chapters, files, notifications, sessions

- **Task list:** the desktop app's `mcp__ccd_turn__update_plan` (1-12 steps; builds before 2.1.308
  lack it). The CLI's TaskCreate/TodoWrite where listed (`pixelriver capabilities --host` says when they are off); the TaskCompleted hook refuses a task that matches an unticked plan.md task.
- **Chapters:** `mcp__ccd_session__mark_chapter` where listed (unverified in game sessions):
  Interview and Design round (pixelriver-new-game references/starter.md §6), then each M<n>, Critic
  rounds and Finishing.
- **Final report:** where the desktop app's `mcp__ccd_turn__wrap_up` is listed, use its recap for
  the final report at done: what is playable and where (the URL), at the bar or not, and the
  known-gap count from the final note, then your closing message. `game.md` `## Final note` stays
  the record.
- **Files:** SendUserFile for the capture sheet at milestone close (when the close has one: under a 2-hour budget
  only a current production playtest gives one) and the final screenshots.
- **Push:** PushNotification (a deferred tool: load it with ToolSearch `select:PushNotification`).
- **Starting the game:** the desktop preview tool where listed (it reads `.claude/launch.json`,
  which `pixelriver scaffold` writes); else a background `npm run dev` you stop by its own handle; under `claude -p`,
  give the owner the command and the URL instead (the run's background shells end with it).
- **Sessions:** `start_session` only for a separate follow-up after done (a phone port, another art
  pass, a music bake-off): an own_initiative card with use_worktree and a cheaper effort; user_asked
  only when the owner asks for parallel games. Never split one game's checkout across sessions.
- **/goal:** a condition the user types to keep a hands-off session going, for example "/goal
  `pixelriver status` shows stage done and the final note written, or the budget has passed". Whether a
  skill can set one is unverified.

## Effort, hooks and Windows

- Effort: `$CLAUDE_EFFORT` in the Bash tool and in hooks (not in the PowerShell tool); the host line
  reads it. Ultracode shows only through the reminder or a settings key.
- PixelRiver's hooks: SessionStart (also after a compaction or a fork: the reload line), PreToolUse
  (denies a foreground sleep loop, shell or a `node -e` / `python -c` timer wait, a delete through a link and a build command from a session the
  lease moved away from; warns on a bare commit, a forced stage and a foreground gate longer than the
  call's timeout), PostToolUse (the owning wiki page of an edited
  file), UserPromptSubmit (records a mid-build request), SubagentStart (the wiki brief for helpers),
  SubagentStop (copies `Learning:`/`Wiki:` lines to the inbox from a helper's final text or its
  SubagentHandback report; at a done auditor's stop, keeps its notes as it left them in
  `.pixelriver/audit/at-stop.jsonl` for the final note), Stop (keeps a hands-off build going: one
  continuation per stop; a stop that follows a continuation, `stop_hook_active`, goes through), TaskCompleted (refuses a task that
  matches an unticked plan.md task), and Notification and PostToolUseFailure (they record a prompt only
  the terminal shows, its answer, or a failed call: the owner's turn says approve or answer it there; a
  question card's PreToolUse does the same). No hook output in
  a session: run `pixelriver wiki owners --changed` after edits and `pixelriver wiki brief` for helpers
  yourself. A helper's lines missing from `pixelriver wiki inbox`: file them from its report by hand.
- Gates run with run_in_background: the full gate (`pixelriver scenario run --all --commit`, the M gate and
  Finishing), the owed run (`pixelriver scenario run --changed`) when it is due or the owner pauses, and a tune's quick
  check (`pixelriver scenario run --quick --commit`) right after the edit, while the owner reloads; the task
  notification brings the result. A quick run pre-empts a background owed run: that run stops at its next scenario
  boundary, keeps what it proved and exits 1 with `gate-preempted` ("pre-empted, not failed": start `--changed` again
  later to finish); a newer quick run of the same session supersedes the older one, which stops the same way but ends
  with nothing to run again (the newer one checks the latest state). `--all` is never pre-empted: a quick run started
  then exits 1 with `gate-running`, naming it: during a milestone `--all`, show a tune first and run its quick check
  after that gate; at Finishing the tune waits for the full gate. Another session's quick run is waited for (up to
  120 s). Any other second
  `pixelriver scenario run` exits 1 with gate-running and names the running gate's report: wait for that report (the
  gate commits on its own when green), never start it again.
- Windows: the Bash tool has `pixelriver` on PATH; the PowerShell tool may not, so a PowerShell "not
  recognized" is no proof that pixelriver is missing. In -p runs, the `ultracode` keyword, monitors and
  mods do not run.
