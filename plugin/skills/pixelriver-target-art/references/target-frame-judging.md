# Judging target frames (when the pick is delegated)

When the user says "you pick", or the run is hands-off, the target frames are chosen by judges that
did not write the prompts, blind, so the bar is not set by your own palate. The recipe that worked best:
three judges per state, rotated viewing orders, then a confirming round. With the look review
([look-review.md](look-review.md)) this is how rounds run when nobody can open the window (an unattended
run) and how a hands-off subject review runs ([game-targets.md](game-targets.md) §9-10): the judges'
picks stand in for the checked images.

## 1. Candidates

- One state at a time (core gameplay first, then title, then the one state that looks different).
- 3-4 candidates per state from the written art direction (`pixelriver image … --purpose target`; keep a
  chosen frame consistent with the next state's candidates with `--ref <chosen frame>`).
- Open each one yourself and drop any that fails the basics before judging: wrong camera, painted
  instead of a screenshot, unreadable HUD, off-palette.
- Copy the survivors into a fresh OS temp folder outside the game (`mktemp -d`, or a new folder
  under `$env:TEMP`; never a folder in the game or its git repository, where a judge could see the
  drafts and Codex would load the game's AGENTS.md) as `A.png`, `B.png`, … (no prompt text, no file
  names that say which provider or prompt made them).

## 2. Judges (fresh context, never you)

Use a new isolated session per judge for each state, retry and confirmation (Codex `fork_turns="none"`).
Keep earlier picks and scores with the host. Use distinct output files for each round.
Three judges per state, each a fresh context that never saw the prompts and reads only the temp
folder, each given the candidates in a different order (A B C, then C A B, then B C A) and this
brief:

> These are candidate mock screenshots for one state of a game (the brief and art direction
> follow). Score each from 0 to 10 on: reads as an in-game screenshot (not concept art); matches the
> art direction (palette roles, camera, on-screen sizes); the state is clear at a glance; the HUD is
> legible; it can be built in realtime with the chosen stack; it is distinctive (not a generic look
> of the genre). Give one line per candidate on its biggest strength and weakness, then your pick.
> Answer as JSON: {"scores": {"A": {...}}, "reasons": {"A": "..."}, "pick": "A"}.

Give them the art direction text and the brief, never your own ranking. Run the judges in the
background with a time box of 10 minutes; each judge's JSON goes to
`.pixelriver/judging/<state>-<judge>.json`. Keep writing pages while they run, and decide from the files
that exist when the box ends.

Which judges, by what your host offers (the ladder in `pixelriver-build` references/orchestration.md):

- **A shell that can start a CLI judge** (Claude Code, or a terminal outside any sandbox): the
  `claude -p` or `codex exec` judges below are the default, because isolation is the point: each
  can read only the temp folder, so it never sees the drafts, prompts or the game.
- **Codex, Copilot and other hosts**: the host's own fresh-context agents (a workflow when
  the user opted in, else subagents or task agents), each told to read only the temp folder's
  files and nothing in the game. Never start a nested `codex exec` from inside Codex (its sandbox
  likely blocks it) or a `claude -p` from another host.
- **Neither**: present the candidates to the user and let them pick; never judge them yourself.

A `claude -p` or `codex exec` judge only needs to look. Start it in the temp folder with the brief
on stdin and exactly the options `pixelriver bakeoff review` gives its own judges (one line each; the
quotes suit bash, and PowerShell 7.3 or later when `claude` or `codex` is an `.exe`: through an npm `.cmd`
shim PowerShell drops the inner double quotes (the `--settings` JSON, `web_search`), so start it from bash there), and
save its answer to that file yourself:

```
claude -p --no-session-persistence --safe-mode --setting-sources user --strict-mcp-config --no-chrome --settings '{"permissions":{"blockReadsOutsideWorkingDirectories":true}}' --tools Read --allowed-tools 'Read(./**)' --permission-mode dontAsk
codex exec --skip-git-repo-check --ephemeral --ignore-user-config --ignore-rules --sandbox read-only -c approval_policy=never -c 'project_root_markers=[]' -c 'web_search="disabled"' -c features.apps=false -c features.plugins=false -c features.remote_plugin=false -c features.hooks=false -c features.computer_use=false -c features.browser_use=false -c features.browser_use_external=false -c features.browser_use_full_cdp_access=false -c features.in_app_browser=false -c features.in_app_local_automation=false -c features.multi_agent=false -c features.skill_mcp_dependency_install=false -c features.tool_suggest=false -c features.image_generation=false -
```

The claude judge gets only its Read tool, which refuses reads outside its folder; the codex judge
runs read-only without the user's config.toml, command rules or the game's AGENTS.md. On Windows,
add `-c 'windows.sandbox="elevated"'` (or `"unelevated"`: the `[windows] sandbox` mode in
`~/.codex/config.toml`, which `--ignore-user-config` would drop) before the final `-`, and use no
codex judge when that file sets none.

## 3. Decide

- When every judge picks the same candidate, it wins: no confirming round, however close the sums.
- Otherwise sum each candidate's scores over judges and criteria; a candidate picked by at least
  two judges with the top sum wins.
- A split (no candidate with two picks, or the top two within 5% of each other and the picks not
  unanimous): one confirming round with three fresh judges on the top two only, rotated orders.
  The winner of that round wins.
- Never overrule the judges by your own preference; you may veto only a candidate that breaks the
  brief (wrong camera, wrong genre), and you say so.

## 4. Record

- Lock the winners: `pixelriver targets lock <state>=<winner>…` (`--subject <slug>` with plain files for a
  subject review), put them on `art/direction.md`, then write Game Targets
  ([game-targets.md](game-targets.md) §5; findings take the hands-off path).
- `pixelriver wiki new decisions/target-frames.md --type Decision --title "Target frames" …` listing, per
  state, the candidates (draft paths), each judge's scores and one-line reasons, the confirming round
  if any, and why the winner won. Mark it as an agent choice the user can override.
