---
name: pixelriver
description: Start or resume PixelRiver, the game-development system for AI agents. Use when the user says "use PixelRiver", "PixelRiver init" or "set up my services", invokes /pixelriver, $pixelriver or $pixelriver:pixelriver, or works in a folder with pixelriver/project.json. Use it first even when the message pitches a game or says "just build it", because the pitch feeds the interview.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver

PixelRiver makes you much better at building games: an interview that turns a vague idea into a
game plan, target images the user picks as the visual bar, a game wiki every session reads and
maintains, "turn it to 11" polish, and evidence-based verification. This skill is the front door:
**detect → init → route**, all in your first turn.

## Calling the PixelRiver CLI

Run `pixelriver <command>` unpiped (no tail, head, grep, cut, sed: it fits one view; `--json` to parse;
on Windows the Bash tool has it on PATH where PowerShell may not). Else run the stable
launcher: in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>`; in PowerShell, which
reads that `${...}` as empty, the path the session-start hook's `PixelRiver CLI:` line prints (else
`node "<this skill's folder>/../../cli/pixelriver.mjs"`).
Subagent prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path.
Load skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>;
Copilot or VS Code: its skill tool or /pixelriver:<name>); only a host with none reads `<this skill's folder>/../<name>/SKILL.md`.
`pixelriver guide <name>` prints a reference (long ones by `--section "<heading>"`; no name lists them); prompts
name it, never a plugin path.

## After a compaction

Load a skill with your host's skill tool (Codex: open its SKILL.md, listed as pixelriver:<name>), never by reading its
SKILL.md as a plain file: that read is gone after a compaction. After one, reload the skill you were following and run
`pixelriver status`.

## Route (first turn, before you write any reply)

1. **Detect.** `pixelriver detect --json` → `kind` (`blank` | `context-only` | `existing-project` |
   `pixelriver-project`), a `reason` and `signals` (engines, code files, context files, git, AGENTS.md).
2. **Initialize right away** unless `kind` is `pixelriver-project`:
   - `blank` or `context-only` → `pixelriver init --mode new --title "<working title>"`
   - `existing-project` → `pixelriver init --mode existing --title "<the game's name>"`

   A working title is fine (the pitch, context files, README or package.json, else the folder
   name); `pixelriver project set title=…` changes it. Init is idempotent. Tell the user the three `license:` lines it prints once.
3. **Route** (load the child skill as above):

   | `kind` | Go to |
   |---|---|
   | `blank`, `context-only` | `pixelriver-new-game` (interview → plan → build) |
   | `existing-project` | `pixelriver-onboard` (survey → wiki from evidence → what next) |
   | `pixelriver-project` | **Resume** (below) |

**Typed starter.** On Claude Code a typed `/pixelriver:pixelriver <pitch>` starts a game and is the user's
workflows opt-in (as is "use workflows" or "ultracode" in their words): record it, with the effort
line and cost notice, as `pixelriver-new-game` references/starter.md says.

**Ambiguous folders** (a few scripts, an empty engine template, a game to replace): say your judgement in a
sentence and take the likelier path; the user can redirect.
The user's words beat detection: "start a new game" in a folder of old code means the interview
(use `--force` only to override a mode that disagrees with `detect`).

**Context-only folders:** the interview first reads every file `signals.contextFiles` lists.

## Services at session start

In a PixelRiver project, know what you can use before planning: the session-start hook's brief, else
`pixelriver services status`. Under Codex, call the PixelRiver gateway tool `services_status` first (pass
`project`, the game folder's absolute path, if it finds none). Use only `ready`, `free` and
`unverified` rows and ask the user before anything else. Keys, calls, licenses, sources and
bake-offs: `pixelriver-services`.

**"Set up my services" / "what services can you use?"** Run the setup conversation in
`pixelriver-services` (Setting up services): `pixelriver services setup` first (under Codex `services_status`
with `setup: true`), say what is usable, ask ONE checklist question (default "none for now: free
sources and code"), suggest a few, connect each yes one at a time (you never see, ask for or type
a key), and record it.

## Resume a PixelRiver project

1. `pixelriver status`. Mirror `pixelriver status --tasklist --json` into your host's task list if it has
   one (pixelriver-build references/orchestration.md).
2. Read `pixelriver/wiki/game.md` and `plan.md` (current milestone), then `pixelriver wiki brief <its
   area>`, never `learnings.md` whole.
3. If the user already said what to do, do it: query the wiki first (`pixelriver-wiki`), then plan work
   with `pixelriver-build`. Otherwise reply in at most 8 lines: what the game is, what is playable, the
   `pixelriver status --line` line, the open questions that block work, and the next step you
   propose (usually its `next:` task). Ask what to work on, offering that default; end your turn.
4. If the wiki is mostly unfilled drafts and `plan.md` is empty, an interview was interrupted:
   continue `pixelriver-new-game` from what is recorded. Never re-ask what the pages answer.

## State folders (the contract)

What `pixelriver/`, the wiki, provenance, `.pixelriver/` and the AGENTS.md block hold, which
are committed, and what the shipped game may contain: [references/state-folders.md](references/state-folders.md)
(`pixelriver guide state-folders`). Read it before you write, stage or clean anything there.

## The PixelRiver skills

| Skill | Use it when |
|---|---|
| `pixelriver-new-game` | Blank or ideas-only folder; "start a new game with PixelRiver"; an interrupted interview |
| `pixelriver-onboard` | Existing game code joins PixelRiver |
| `pixelriver-build` | Executing or continuing `pixelriver/wiki/plan.md`; building features in a PixelRiver project |
| `pixelriver-wiki` | Planning, design, implementation or verification in a PixelRiver project (query before, ingest after) |
| `pixelriver-target-art` | Target frames, reference images, generated or code-drawn game art |
| `pixelriver-services` | Keys, providers, generated assets, local apps and models, spending, licenses, bake-offs, new services |
| `pixelriver-polish` | One-shots, vertical slices, "make it polished/juicy", a polish milestone; the gameplay checklist when planning a new game |
| `pixelriver-verify` | A standalone "test, check or verify this" request; inside a build, pixelriver-build references/verify.md |

## Ground rules for every PixelRiver flow

- **Ask in small batches.** At most 3 questions at a time, each with a proposed default ("…or I'll
  go with X"). Use your host's question tool if listed (Claude Code: AskUserQuestion; Codex:
  `request_user_input`; Copilot: `ask_user`), else ask in plain text and end your turn to wait.
  **An acknowledgement is not the owner's answer:** no final reply while any is owed
  (references/question-handoff.md). Never answer your own question and carry on.
- **Do the work yourself.** Never ask the user to run, test or install anything, except what a command's `owner:`
  line hands them; run `pixelriver playtest` and look at the screenshots.
- **Assets:** each file the game loads is a recipe run's (`pixelriver guide asset-recipes`).
- **Never ask for the same authorization twice.** "Build it" covers the whole agreed plan.
- **The owner's turn.** `pixelriver turn` lists what waits on them; a link line ends your message,
  alone: references/talking-to-the-owner.md.
- **Fan out where it pays.** Critics, the done audit, review lenses and skeptics, target judges and
  asset families run on the strongest fan-out your tools offer, under PixelRiver's caps:
  `pixelriver capabilities --host --tools <your tools>` picks it (pixelriver-build references/orchestration.md).
- **Under Ultracode, Codex Ultra, Copilot `/fleet` or autopilot** (a reminder or the user says so):
  the caps still hold (1 auditor, at most 4 reviews, `criticsPerRound`, `agentMinutes`), workflows
  run only those jobs, bake-offs and sweeps, and the interview, design pages, wiki writing and the
  M1 core loop stay with you. Tell the user once it uses more usage.
- **You never handle keys.** Never ask for an API key in chat, read key files, or put a key in a
  command, a file, game code or a build. Never print, echo or log a key or the env var that holds
  it (no `echo $OPENAI_API_KEY`, `env`, `printenv`): `pixelriver services status` or `pixelriver keys list`
  tells whether one is usable. To connect a service, run `pixelriver keys add <name>`: it opens a local
  page where the user pastes the key (under Codex the `keys_add` tool; relay the absolute command it
  gives, never a bare `pixelriver`). Keys are used only through `pixelriver http` / `pixelriver run` (`pixelriver-services`).
- **Evidence before claims** (pixelriver-build references/verify.md): below rung 5 (seen) or 4 (wiring, sound), say unproven.
