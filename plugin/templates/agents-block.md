## PixelRiver game project

This game is built with PixelRiver. Its design, look, plan, decisions and gotchas live in the committed wiki at
`pixelriver/wiki/`: treat it as the source of truth and keep it true. `.pixelriver/` is local scratch: never commit it.

**Start here:** `pixelriver status`, then `pixelriver/wiki/game.md` and `plan.md`. Building, continuing or finishing the
game: the `pixelriver-build` skill. A new game whose build has not started: `pixelriver-new-game`. After a compaction
do the same, reload the skill in use and rebuild your task list from `pixelriver status --tasklist --json`. The owner asks
to pause or stop: `pixelriver hold "<their words>"`; to go on: `pixelriver hold --end`.

**The wiki** (`pixelriver-wiki`): `pixelriver wiki brief <area>` gives an area's rules, learnings and open questions (never
read `learnings.md` whole); `pixelriver wiki owners <file>` names the page that owns a file. Follow recorded decisions and
the art direction. After a meaningful change update the one page that owns each changed fact and record each tool
workaround with `pixelriver wiki learn`, then in one call (the Bash tool on Windows)
`pixelriver wiki index && pixelriver wiki log "<what changed>" && pixelriver wiki lint`, and fix every error; during a build
`pixelriver milestone close` does that. A helper that edits code or makes assets gets
`pixelriver wiki brief <area|file> --out .pixelriver/briefs/<name>.md` in its prompt. No PixelRiver hook output in this
session: run `pixelriver wiki owners --changed` after edits.

**Look and feel:** go past the plain version. Places with depth, light and shadow, things that react when touched or hit, a
title screen and menus only this game could have. The craft is in `pixelriver-target-art`, `pixelriver-ui` and
`pixelriver-polish`.

**Before you say it works,** play it and look: the commands are on `pixelriver/wiki/tech/verification.md`, else
`pixelriver playtest .` from the web root (its own server: `pixelriver playtest . --cmd "python serve.py 5867" --port 5867`;
keyboard only: `--keys "a,d" --no-click --no-pad --no-touch`). Report what you did not see in the running game as
unproven. A plan task is done only with evidence.

**Assets:** every file that goes into the game comes from a recipe run (`pixelriver recipe list`). None fits: make it your
own way in `.pixelriver/drafts/<name>/` and hand the file, or the folder of parts, in: `pixelriver recipe run custom --file
file=<path> …` (`pixelriver guide asset-recipes --section "In short"`). What no run can hold: `pixelriver made <file>…
--tool <capability or words> --what "<words>"` (there before, maker unknown: `--brought`). Target images never ship.

**Services and keys:** the session-start brief lists what is usable here (`pixelriver services status`; under Codex the
gateway tool `services_status`); what this game chose is in `pixelriver/project.json` and
`pixelriver/wiki/tech/services.md`. Use only rows that say ready, free or unverified; ask the user before anything else and
before anything that costs money. Never ask for an API key in chat or read key files: `pixelriver keys add <name>` opens a
page where the user pastes it (under Codex `keys_add`: relay exactly the absolute command it gives). Never print, echo or
log a key or its env var (`echo $OPENAI_API_KEY`, `env`, `printenv`). Keys only through `pixelriver http` (full `https://`
URL) / `pixelriver run`, never in game code, a build or a command line. The game never calls a paid API at runtime.

**Game code:** the playtest kit (`window.__playtest`) and the PixelRiver Editor exist only in dev builds, except knobs marked
`ship: true`. Feel values are knobs (`defineKnobs`, read where they are used), so the owner can tune them while playing;
things to place and item menus (`defineEditor`) only when the owner will use them (`pixelriver guide pixelriver-editor`).
Shipped builds name PixelRiver only in the credit: the badge, its alt text "Made with PixelRiver" and the link to
https://pixelriver.ai, on the credits page and never the title screen (`pixelriver ship-check`: `credit-missing`).

**The CLI:** `pixelriver <command>`, on Windows in the Bash tool: PowerShell may lack it on PATH, so its "not recognized" is
no proof pixelriver is missing. Else the stable launcher `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"
<command>` (the session-start hook's `PixelRiver CLI:` line prints its path); only if that is missing, yourself,
`node "<pixelriver plugin dir>/cli/pixelriver.mjs"` (two levels above the folder of any pixelriver skill's SKILL.md). Helper
prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path. Load the skills with
your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>; Copilot or
VS Code: its skill tool or /pixelriver:...). On Windows write multi-line files with the file-edit tool, never quoted
heredocs or `node -e`; strip CR characters from generated path lists; use `pixelriver zoom`, `sheet`, `sprite check` and
`compare` or ffmpeg rather than a Python imaging library. Stop only processes you started, by their own handle.
