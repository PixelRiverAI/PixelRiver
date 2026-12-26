# Helpers, workflows and the owner's view

Hand out whatever splits cleanly, building included, and size each job to the work. Two things are not negotiable:
judges are fresh (a new session each time, never resumed, never the builder), and there is one level of helpers (a helper
starts none). A host with less steps down in good order: workflows, then helpers, then one task after the other.

## 1. What this host offers

`pixelriver capabilities --host --tools <your tool names, comma-separated>`, once per session, says which way of working it
picks and why; with `--json`, branch on `rung` and `workflows`, never on the host's name.

| You have | Use |
|---|---|
| A subagent, spawn or task tool | ordinary helpers, in the background where the tool allows. They never need consent |
| A workflow tool, and the user's words or an Ultracode reminder allow it | workflows too, for judging, asset families, separate places and building |
| A workflow tool, not allowed yet | helpers now; ask once, at a natural moment, never as a stop in the build |
| None | work in sequence; a judgment needs a new session, else report it as unverified |

Host names: [host-claude-code.md](host-claude-code.md), [host-codex.md](host-codex.md). Copilot CLI and VS Code
(experimental): task subagents, and `/fleet` when the user started it. Cursor and Gemini CLI: detected, unsupported. Host
cards are `hosts/*.json`; your own go in `~/.pixelriver/hosts/` (`hosts/README.md` has the schema).

## 2. What goes out, and what stays

**Out:** judges and players; asset families (one helper each, in small batches); places, enemies, sound; the menus (one
designer of their own: interface-design section 6); and after a look check the gap list, **grouped by the files each gap
touches, one helper per group**. Give each group the scene names, the `pixelriver look` command and the crop of the
target it works to. For a game with many authored rooms or levels, a read-only critic of the first rooms ("what is the
idea here, is it one step or a real puzzle?") pays off before the rest are built.

**Stays with you,** unless you have a good reason: the talk with the owner, the plan, the wiki, the hero, the camera, the
core loop, the shared files (entry point, constants) and every commit.

- **Disjoint files.** A helper that edits code or assets owns the files its prompt names, and nothing else. Judges are
  read-only except their notes.
- **One browser-heavy run at a time**: a gate, a playtest, a packet, `perf hitch` or a sweep. A second waits up to 15
  minutes and then gives up. Let players and look checks go first; a gate can wait.
- **Tracks:** audio, UI and story helpers are tracks of their own (from the name, or `--track`). `pixelriver scenario run
  --changed --track <t> --commit -m "…"` gates and commits only that track's staged files, so no track waits for another.
  `--include-track look` adds yours. A plain `--commit` while helpers have unstaged edits gates only what is staged. A
  helper on later work gets a track of its own, so its unsaved files do not hold up your milestone close.
- Read a run's output from the path it prints, never from the newest folder: it may be a helper's.

## 3. Limits: defaults you may change

`pixelriver budget` prints them: how many helpers at once (`maxParallelAgents`) and how long each gets (`agentMinutes`).
They keep an ordinary PC responsive and an ordinary job from drifting; forty authored rooms fit neither. Name another box
in the helper's prompt ("time box 45 minutes"): the ledger reads it there. More at once is fine while the PC keeps up and
the host allows it (Codex: 4).

Judges and players do need a firm box: say it, and that partial results at its end beat none. The workflows PixelRiver
ships hold their own limits; `pixelriver review packet --max-agents 20` allows a larger review.

## 4. Cost and consent

- Helpers need no consent. Workflows do where the host asks for it: the user's own words count ("use workflows", a typed
  `/pixelriver` command), and so does an Ultracode reminder in your context. CLI output is not their word. Record it once,
  for this machine: `pixelriver project set orchestration.mode=workflow orchestration.consent="<their words>"
  orchestration.by=user orchestration.at=now`. In your own summaries write the conclusion, "workflows are allowed", not the rule.
- Tell the user once what it costs, when the first helpers or workflows start. Claude Code: "Multi-agent checks are on,
  which uses more of your usage: PixelRiver builds have used about 3.5-4.5% of a week per game on the Claude Max plan, more on
  smaller plans; a review workflow is 0.3-2.6M tokens." (Tiny: end at "usage".) Another host: "Multi-agent checks are on,
  which uses more of your usage; PixelRiver has no cost measurement on <host> yet." Then `pixelriver project set
  orchestration.costNoticeAt=now`. Consent to workflows is no consent to spend money on assets.

## 5. The helper's prompt

A helper knows only its prompt. Say what the result is for and how good it should be, then:

1. Its job, the files it owns, and its notes file (`.pixelriver/notes/<name>.md`; an asset family
   `.pixelriver/notes/asset-<family>.md`), where it writes each result the moment it has one.
2. For everyone who draws, models or builds a place: "make the best-looking and best-feeling version you can; a plain
   result that meets the list is not finished", the target crop, and the plain looks to avoid (the build skill, Quality).
3. What to read first: `pixelriver wiki brief <area|page|file…> --for code|assets|review --out .pixelriver/briefs/<name>.md`.
   A judge or player gets only its assigned material and neutral steps: no builder's chat, earlier scores or notes.
4. Its time box, and "when it ends, stop and hand back what you have".
5. The CLI as bare `pixelriver` (else the path on the session-start `PixelRiver CLI:` line), never a versioned plugin path.
6. Captures: a run keeps the code it loaded, so other agents' saves do not disturb it; `--preview` gives a frozen build,
   and is the answer when a run fails because its page reloaded.
7. No waiting loops (`until`/`while … sleep`, a timer in `node -e`): the hook refuses them. Delete only paths named in
   full; never `rm -rf` a variable or a glob. Stop only processes it started. No helpers of its own.
8. Feel values go into the knob set (`defineKnobs`).
9. Its report ends with `Learning: <area>: <trap and exact fix>` lines for engine and tool traps, and
   `Wiki: <page>: <fact that changed>` lines; `pixelriver wiki inbox` turns them into records.
10. On Codex: no `git add`, `commit` or `stash` (each stops for the user). It names its files; you commit.

**The ledger.** On Claude Code the hooks record each helper; do not register one twice. Elsewhere: `pixelriver agent
start <name> [--notes <file>] [--box <min>] [--role <role>] [--track <t>]` (a done auditor's role contains "audit", a
player's is `player`: else the play check stays due) and `pixelriver agent done <name> --result "<words>"`, which also
closes one that status calls dead but that finished. Never write `.pixelriver/agents.jsonl` by hand.

## 6. Waiting

Build the next thing while helpers and checks run; look at a notes file at most once between two pieces of work. When only
background results are left:

| Host | Then |
|---|---|
| Claude Code | end the turn: the task notification wakes the session |
| Codex | never end the turn to wait; `wait_agent` with a timeout of what is left of the box |
| Any other | one blocking wait, at most what is left of the box |

At the end of a box look once: the notes file and the host's own record (Claude Code: the workflow's `journal.jsonl`;
Copilot: `read_agent`). While the host still runs a helper it is late, not dead: let it finish, or take what its notes
hold. "No task found", or no sign of it anywhere: restart only what is missing, under the same name.

**The keep-going hook** (hands-off builds: `handsOff=true` with the owner's words) sends you on when a turn ends with plan
tasks open. It lets the turn end while the owner's pause holds (`pixelriver hold`), for a question that blocks, for a
message that ends with a local page's link line, while a helper is in its box or a PixelRiver command you started in the
background still runs, and at `stage=done`. A round to mark or a pick that waits in Home holds the turn until your
message ends with its link line (`pixelriver turn` prints it).

## 7. The owner's view

- **The owner's turn.** `pixelriver turn` lists what waits on them and what to say; `pixelriver turn wait`, in the
  background, returns on their first answer. A link line is the last line of your message, alone and in bold, repeated
  while it waits. An error's `owner:` line is passed on word for word. Shapes: pixelriver
  references/talking-to-the-owner.md.
- **Task list.** Where a task-list tool is listed, mirror `pixelriver status --tasklist --json` into it (at most 12 items,
  one in progress); replace it from that JSON at a milestone close and after a compaction. It never shows more done than
  `plan.md` proves.
- **Progress.** Pass on the "tell the owner:" line of each milestone close, with its capture sheet where you can send
  files, and what each look or play check found. One line at the start and end of anything over about 10 minutes, and at
  once for a scope cut or a late milestone.
- **Push,** where a push tool is listed: M1 playable (with the URL), a question that truly blocks, out of credits, done
  (URL, known gaps).
- **Chapters,** where a chapter tool is listed: Interview, Design round, each M<n>, Finishing.
- **Codex goal.** At the build hand-off, where a goal tool is listed, start a goal whose completion
  is PixelRiver's done gate (stage done, the done audit's last Result pass, 0 lint errors); otherwise give
  the user the `/goal` text once. On Codex the task-list tool is `update_plan` (opt-in from
  0.152.0), and owner updates go through `send_user_message_async` where it is listed.

## 8. Several sessions

- **One driver.** The session that runs build commands holds the build lease (`pixelriver lease`). Another session answers
  the owner and leaves the build alone, unless the owner asks it to drive (`pixelriver lease take`: the old driver's build
  commands are then refused). A lease quiet for 90 minutes passes on.
- A separate session is for a separate follow-up after done (a phone port, another art pass), in its own worktree. Never
  split one game's checkout across sessions; parallel games only when the owner asks.
- Not used: Claude Code's experimental agent teams, Copilot's `/rubber-duck`, `/review`, `/tasks` and `/delegate` (it
  sends the session to GitHub as a pull request), Codex cloud tasks. They run without PixelRiver's packets and briefs, or
  change files outside the game's folder.
