# Claude Code: the host-only names

What the shared text calls "your host's skill tool", "a workflow tool" or "a task-list tool", for the desktop app and the
CLI. `pixelriver capabilities --host --tools <your tool names>` prints what this session has.

## Skills and questions

- Load or reload a PixelRiver skill with the Skill tool (`pixelriver:pixelriver-build`, `pixelriver:pixelriver-ui`, …), not by
  reading its SKILL.md: a file read is gone after a compaction.
- Ask with AskUserQuestion when it is listed (at most 3 questions, each with a default).

## Workflows

Allowed, building included, when any of these holds: an "Ultracode is on" reminder in your context, the user typed
"ultracode" or asked for workflows in their own words, or they typed a command whose instructions run them
(`/pixelriver:pixelriver <pitch>`). `pixelriver status` cannot see a reminder, so your context counts more than its line. Not
allowed yet: use subagents, and ask once at a natural moment. A skill you loaded yourself is no permission.
`CLAUDE_CODE_DISABLE_WORKFLOWS`, `disableWorkflows: true` or `enableWorkflows: false` turn them off.

| Workflow | After | Args |
|---|---|---|
| `/pixelriver:target-check` | `pixelriver targets packet` | `{"packet": "<absolute path of .pixelriver/targets/check-<n>>"}` |
| `/pixelriver:critic-round` | `pixelriver critic packet --round <n>` | `{"packet": "<absolute path of .pixelriver/critic/r<n>>", "round": <n>}` |
| `/pixelriver:review` | `pixelriver review packet` | `{"packet": "<absolute path of .pixelriver/review/r<n>>", "round": <n>}` (plus `"recheck": true` after `--recheck`); better: the packet's own `review-workflow.js` as `scriptPath` |
| `/pixelriver:done-audit` | `pixelriver audit ready` | optional `{"commit": "<sha>"}`; a re-audit: `{"recheck": "<the fix>", "checks": [<numbers>], "round": <k>}` |
| `/pixelriver:asset-fanout` | the art trial | `{"families": ["<name>" or {"name", "goal", "files", "method", "recipe"}]}`. Families named in args are the whole batch; one the planner leaves out (every one, when the planner returns nothing) starts only with a `"method"` of its own in args, from the Look breakdown. With no readable gates only families that spend nothing start; one that waits on the owner comes back WAITING |

- Each also takes `"minutes"` and `"game": "<the game's absolute folder>"`, needed when the session's folder is not the
  game's.
- A workflow writes no files. Give its output file to `pixelriver review log --round <n> --from <file>` or to the
  `recordCommand` it returned: the task output file named when a run starts in the background, or
  `<transcript>/workflows/<runId>.json`. Its journal: `<transcript>/subagents/workflows/<runId>/journal.jsonl`.
- "Allow Agent(pixelriver:…)" back from a run means a permission rule blocks it: ask the user to allow it. `-p` runs need
  `Workflow(pixelriver:*)` allow rules.

## Subagents: the pixelriver agents

They need no consent. Start each judge and player in a new session, retests included, with none of your chat, earlier
answers or other judges' notes in the prompt.

| Agent | Job |
|---|---|
| `pixelriver:player` | plays from pictures only and says where it got stuck |
| `pixelriver:target-scorer`, `pixelriver:scene-reviewer` | the look against the targets; one lens group of a scene packet |
| `pixelriver:critic`, `pixelriver:auditor` | a critic round; the done audit |
| `pixelriver:review-lens`, `pixelriver:skeptic` | correctness review: finders and refuters |
| `pixelriver:asset-worker` | one asset family |
| `pixelriver:wiki-scribe` | mechanical wiki records |

Their files hold the brief and the rules for partial results; your prompt adds what the result is for, how good it
should be, the owned files, the notes file and the time box. Leave effort as the agent files set it.

## Task list, files, notifications, sessions

- **Task list:** the desktop app's `mcp__ccd_turn__update_plan` (1-12 steps). In the CLI TaskCreate or TodoWrite where
  listed; `pixelriver capabilities --host` says when they are off. The TaskCompleted hook refuses a task that matches an
  unticked `plan.md` task.
- **Final report:** where `mcp__ccd_turn__wrap_up` is listed, use its recap for what is playable and where, and the known
  gaps. `game.md` `## Final note` stays the record.
- **Chapters:** `mcp__ccd_session__mark_chapter`. **Files:** SendUserFile for capture sheets and final screenshots.
  **Push:** PushNotification (load it with ToolSearch `select:PushNotification`).
- **Starting the game:** the desktop preview tool (it reads `.claude/launch.json`, which `pixelriver scaffold` writes);
  else a background `npm run dev` you stop by its own handle. Under `claude -p` give the owner the command and the URL: the
  run's background shells end with it.
- **Sessions:** `start_session` only for a separate follow-up after done, as an own_initiative card with use_worktree.
- **/goal** is typed by the user, for example "/goal `pixelriver status` shows stage done and the final note written".
- For a hands-off showcase build, never Tiny, you may offer `pixelriver host setup --ultracode` once (it prints what it would
  write; `--yes` only after the user agrees; it takes effect in a new session).

## Hooks, gates and Windows

- PixelRiver's hooks: SessionStart (also after a compaction: the reload line), PreToolUse
  (denies a foreground sleep loop, shell or a `node -e` / `python -c` timer wait, a delete through a link and a build command from a session the
  lease moved away from; warns on a bare commit, a forced stage and a foreground gate longer than the call's timeout),
  PostToolUse (the wiki page of an edited file, when it lists the file's tuning values or a learning or decision names
  it), UserPromptSubmit (records a mid-build request),
  SubagentStart (the wiki brief and box for helpers), SubagentStop (files their `Learning:` and `Wiki:` lines, closes the
  ledger), Stop (keeps a hands-off build going, unless the owner's pause holds: `pixelriver hold`), TaskCompleted, and
  Notification and PostToolUseFailure (a prompt only the terminal shows, for the owner's turn). No hook output in a
  session: run `pixelriver wiki owners --changed` and `pixelriver wiki brief` yourself.
- Gates run with run_in_background: the full gate, the owed run (`pixelriver scenario run --changed`) when it is due, and a
  tune's quick check right after the edit; the task notification brings the result. A quick run stops a background owed
  run, which keeps what it proved and exits 1 with `gate-preempted` (start it again later), and replaces your own older
  quick run. It never stops `--all`: beside one it exits 1 with `gate-running` and names that gate's report; wait for the
  report, never start the gate again. Another session's quick run is waited for (up to 120 s).
- Windows: `pixelriver` is on the Bash tool's PATH; "not recognized" in the PowerShell tool is no proof that it is missing.
  Write files with the edit tool, not heredocs or `node -e`, and use `pixelriver sheet`, `zoom`, `compare` or ffmpeg for
  pictures: a Python image library may not be there.
- In `-p` runs the `ultracode` keyword, monitors and mods do not run.
