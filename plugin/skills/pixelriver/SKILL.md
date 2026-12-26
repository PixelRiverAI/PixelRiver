---
name: pixelriver
description: Start or resume PixelRiver, the game-development system for AI agents. Use for "let's build a game", "use PixelRiver", "PixelRiver init", "set up my services", /pixelriver, $pixelriver or $pixelriver:pixelriver, or in a folder with pixelriver/project.json. Use it first even for a complete pitch or "just build it" (a clear order starts the build, a vague idea the interview).
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# PixelRiver

Find out what this folder is, set it up, then load the skill that does the work. An explicit request for a handheld
player game, a `.river` file or a creator feed: `pixelriver guide handheld` (editing or publishing a release alone
needs no init).

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## Route, before your first reply

1. **Detect.** `pixelriver detect --json` gives `kind`, its `reason` and `signals`. The user's words beat detection.
   When unsure, say what you assume and take the likelier path.
2. **Init at once,** unless `kind` is `pixelriver-project`: `pixelriver init --mode new --title "<working title>"` for
   `blank` and `context-only`, `pixelriver init --mode existing --title "<the game's name>"` for `existing-project`.
   `pixelriver project set title="…"` changes the title later. `--force` only overrides a mode that disagrees with
   `detect`. Tell the user the three `license:` lines it prints, once.
3. **Load the next skill.**

   | `kind` | Skill |
   |---|---|
   | `blank`, `context-only` | `pixelriver-new-game`, with their pitch word for word: it builds on a clear order, else interviews in Studio. |
   | `existing-project` | `pixelriver-onboard` |
   | `pixelriver-project` | Resume, below |

A typed `/pixelriver:pixelriver <pitch>` on Claude Code, "use workflows" or "ultracode" is the user's yes to multi-agent
workflows. Record it in their words: `pixelriver guide starter --section "2. Workflows"`.

## Resume a PixelRiver project

1. `pixelriver status`. While its `start:` line says the build has not started, load `pixelriver-new-game`: it picks the
   interview, the look or the design review up where it stopped. Handle an unrelated request on its own.
2. Otherwise read `pixelriver/wiki/game.md` and `plan.md` (the current milestone), then `pixelriver wiki brief <its
   area>`, never `learnings.md` whole.
3. They said what to do: do it, with `pixelriver-build`. They did not: answer in at most 8 lines (what the game is, what
   is playable, the `pixelriver status --line` line, the questions that block work, the next step you propose), ask,
   offering that step, and end your turn.

After a compaction run `pixelriver status` first, then reload the skill of that stage.

## Services

The session-start brief lists what is usable here. Under Codex call the gateway tool `services_status` (pass `project`,
the game folder's absolute path, if it finds none). Use only its `ready`, `free` and `unverified` rows; anything else
needs the user first. "Set up my services" or "what can you use?" is the setup conversation in `pixelriver-services`.

## In every PixelRiver flow

- **Questions.** At most 3 at a time, each with the default you propose, through your host's question tool where it is
  listed (Claude Code: AskUserQuestion; Codex: `request_user_input`; Copilot: `ask_user`), else in plain text, and end
  your turn to wait. **An acknowledgement is not the owner's answer**: never answer your own question and carry on, and
  send no final reply while an answer is owed (`pixelriver guide question-handoff`).
- **Do the work yourself.** Never ask the user to run, test or install anything, except what a command's `owner:` line
  hands them. Run the game and look at the pictures.
- **A yes covers what it was given for.** "Build it" covers the whole agreed plan, so do not ask for that twice.
  Spending keeps its own approval.
- **Links.** When something waits for them in the browser, your message ends with the link line the command printed,
  alone on the last line (`pixelriver guide talking-to-the-owner`).
- **Pause.** When they ask to pause or stop a running build, run `pixelriver hold "<their words>"`: until then a hook keeps
  a hands-off build going at every turn end. `pixelriver hold --end` when they want it to go on.
- **Assets.** Every file the game loads comes from a recipe run (`pixelriver guide asset-recipes`).
- **Helpers.** The interview, the design and the plan stay with you. Later work may go to helpers: one level only (a
  helper starts none), separate files, one browser-heavy run at a time (`pixelriver guide orchestration`).
- **You never handle keys.** Never ask for an API key in chat, read key files, or put a key in a command, a file, game
  code or a build. Never print, echo or log a key or the env var that holds it (no `echo $OPENAI_API_KEY`, `env`,
  `printenv`): `pixelriver services status` or `pixelriver keys list` tells whether one is usable. To connect a service
  run `pixelriver keys add <name>`: it opens a local page where the user pastes the key (under Codex the `keys_add` tool;
  relay the absolute command it gives, never a bare `pixelriver`). Keys are used only through `pixelriver http` and
  `pixelriver run`.
- **Evidence before claims.** Say something works only after you saw it in the running game; report the rest as
  unproven (`pixelriver guide verify`).
- **PixelRiver's folders.** Before you stage, move or clean anything in `pixelriver/` or `.pixelriver/`:
  `pixelriver guide state-folders`.
