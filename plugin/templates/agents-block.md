## PixelRiver game project

This game is built with PixelRiver. Its design, art and audio direction, tech notes, plan, decisions and
gotchas live in the committed wiki at `pixelriver/wiki/` (markdown + YAML frontmatter). Treat it as the
source of truth and keep it true. `.pixelriver/` is local scratch: never commit it.

**Read the wiki where it pays** (the `pixelriver-wiki` skill): `pixelriver/wiki/game.md` and `plan.md` at
session start; reread a page when another agent or session wrote it, after a compaction, or before
changing a fact it owns; at milestone start or after a failure, `pixelriver wiki brief <area>` gives the
area's learnings and the open questions (never read `learnings.md` whole). Follow recorded decisions and the art direction. `pixelriver wiki owners <file>` names the page
that owns a file; `pixelriver wiki search "<topic>"` is optional (grep works too). Every helper that
edits code or makes assets gets `pixelriver wiki brief <area|file> --out .pixelriver/briefs/<name>.md` in its
prompt, and every helper its time box (`agentMinutes` from `pixelriver budget`). Where this session shows no PixelRiver hook output (a host without plugin hooks), run `pixelriver wiki owners --changed` after edits yourself.

**After a meaningful change** (during a multi-milestone `pixelriver-build`, batched at each milestone's
end): update the one page that owns each changed fact (new entities get a page via
`pixelriver wiki new`), record decisions in `pixelriver/wiki/decisions/` and each tool workaround with
`pixelriver wiki learn`, then, once at the end of the change and in one call (the Bash tool on Windows: PowerShell 5.1
has no `&&`), `pixelriver wiki index && pixelriver wiki log "<what changed>" && pixelriver wiki lint` and fix every
lint error (during a build `pixelriver milestone close` does all three).

**Before saying anything works:** run `pixelriver playtest .`, look at the screenshots yourself, and
report anything below its rung as unproven (`pixelriver-build` references/verify.md). When executing
`pixelriver/wiki/plan.md` you are not done until every task is checked with evidence (`pixelriver-build`).
Juice, menus, feel: `pixelriver-polish`; art and matching the target frames: `pixelriver-target-art`.

**Assets:** every file that goes into the game (a picture, a sprite, a model, a clip, a sound) is made by a recipe
run (`pixelriver recipe list`); none fits: `pixelriver recipe run custom` with any tool (its `tool` input the
capability that makes it: `codex-native-image.host`, `blender.mcp`), then `pixelriver recipe capture <asset>`. Work
done outside a run: `pixelriver made <file>… --tool <capability or words> --what "<words>"` before you go on (a file
the game had before, maker unknown: `--brought`). Drafts and target images stay in `.pixelriver/drafts/`.

**Services** (providers, local apps and models): this game's are in `pixelriver/project.json` and
`pixelriver/wiki/tech/services.md`. Run `pixelriver services status` at session start (under Codex, the PixelRiver
gateway tool `services_status`; keyed calls with `service_http`) and use only what it shows as
ready, free or unverified; ask the user before anything else. Setting up services, or "what can
you use?": `pixelriver services setup` (under Codex, `services_status` with `setup: true`), then the
setup conversation in the `pixelriver-services` skill. Never ask for an API key in chat or read key
files: run `pixelriver keys add <name>`; the user pastes the key on the page it opens (under Codex, the
gateway's `keys_add`: on Windows, for an approved card, it opens the page itself, else relay
exactly the absolute command it gives; then `keys_wait`). Never print, echo or log a key or its env
var (`echo $OPENAI_API_KEY`, `env`, `printenv`). Keys only through `pixelriver http` (full `https://`
URL) / `pixelriver run`, never in game code, a build or a command line.

Game code: the playtest kit (`window.__playtest`), or Babylon Lite's `window.__pixelriver` hook, exists
only in dev builds. The kit also carries the PixelRiver Editor: the feel values are knobs (`defineKnobs`, read where
they are used) and each placed kind of thing an entity type with its items (`defineEditor`), development-only unless
`ship: true`, so the owner can tune and place things in the play window from the first playable commit
(`pixelriver editor` prints what the game declares; `pixelriver-build` references/pixelriver-editor.md). Shipped
builds name PixelRiver only in the credit: the badge, its alt text "Made with PixelRiver" and
the link to https://pixelriver.ai. It belongs on the credits page, never the title screen;
`pixelriver ship-check` reports `credit-missing` without it.

CLI: `pixelriver <command>` (`status`, `budget`, `wiki search|new|index|lint|log|tick|sync|note|owners|brief|learn`, `playtest`, `critic packet`, `capabilities`, `recipe`, `image`,
`services status|suggest|setup`, `keys add`, `http`, `run`). On Windows run it in the Bash tool:
PowerShell may lack it on PATH, so its "not recognized" is no proof pixelriver is missing. Else use the
stable launcher `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>` (the session-start
hook's `PixelRiver CLI:` line prints its path); only if that is missing, yourself,
`node "<pixelriver plugin dir>/cli/pixelriver.mjs"` (the plugin dir is two levels above the folder that holds
any pixelriver skill's SKILL.md). Helper prompts and committed scripts use bare `pixelriver` or the launcher,
never a versioned plugin path. On Windows write multi-line files
with the file-edit tool or a script file (never quoted heredocs or `node -e`), use `pixelriver zoom`,
`pixelriver sheet`, `pixelriver sprite check`, `pixelriver compare` or ffmpeg rather than a Python imaging library,
strip CR characters from generated path lists, and stop any dev server you start by its own
handle. Load the PixelRiver skills with your host's skill tool (Claude Code: the
Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>; Copilot or VS Code: its skill tool or
/pixelriver:...); after a compaction reload the one in use, run `pixelriver status`, read `pixelriver/wiki/plan.md`
and rebuild your task list from `pixelriver status --tasklist --json`.
