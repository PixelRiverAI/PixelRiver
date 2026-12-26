# The setup conversation: a worked example

Read this the first time you run the setup conversation (`SKILL.md`, Setting up services). Names,
prices and licenses below are placeholders: yours come from `pixelriver services setup`, never from memory.

## Contents

1. What `pixelriver services setup` gives you
2. One exchange, start to finish
3. Connecting, host by host
4. Recording the result
5. Edge cases

## 1. What `pixelriver services setup` gives you

The default view can group services by task. Check the relevant task before making an offer, for
example `pixelriver services setup --need 3d-gen` or `services_status` with `setup: true` and
`need: "3d-gen"`. Skip questions already answered. The JSON keeps all the task details. A sign-in
available for images may leave models or music on the key route.

When an account has its own name, keep both IDs from setup. For example, on Claude Code or Copilot
run `pixelriver keys add models-a --provider meshy`, then `pixelriver keys wait models-a`. On Codex
use `keys_add` with `name: "models-a"` and `provider: "meshy"`, then `keys_wait` for `models-a`.
If `keyIssue` is present, follow the guidance in `how` before trying to connect. Confirm a conflicting
account choice with the user. Keep the original project when checking status after expiry.

- `needs`: what it covered and why (`needsFrom`: `flag`, `traits` or `default`).
- `found`: usable now, by source: `keys` (credential names and where the key lives: `key store`,
  `env` or `command`, never a value), `clis`, `apps` (`userPath: true` when found at a path
  recorded with `pixelriver services app-path`; `over` when a newer install was taken over an older copy first on
  PATH: tell the user, since a bare command there runs the old one), `localServers`, `mcpServers` (already set up in Claude
  Code or Codex), `host`, `free`, `codeMade` (your own `agent.*` work).
- `askAbout`: per need, the services the user may already have: the cards' common accounts
  (`common: true`, such as OpenAI or Google Gemini) first and always, then the best fits for the
  game's traits (4 in all; with common accounts, every one of them, up to 6, plus 2 more). Each has `state`, `effort` (`account`: a
  key or login; `install`: an install or start), `price` (`free`, `free-tier`, `paid`,
  `subscription` or `unknown`) with `priceVerified` (true only for a tier on a seed card; false
  when the price was read from a card's wording, or the tier is a user or project card's own claim,
  approved or not, since tiers are outside the approval: say "unverified"; an unverified price never
  ranks as cheap), `cost`, `freeTier`, `license` (on the
  plan the user would use: the free plan for a free tier, else a plan with API access) and
  `connect` (`via`: `keys-add`, `mcp-connect`, `login`, `start`, `app-path`, `install`; `command`
  is always a shell command you run, `hint` holds prose, `hosts` the command for each host). Under
  Codex a key has no `command`: `tool: "keys_add"` with its `args` (`name`, `provider`), then
  `keys_wait`; call the gateway tool, never `pixelriver keys add` in the Codex shell.
- `checklist`: at most 8 lines for ONE question, each service once: the general AI accounts
  (common accounts with text or decision models: OpenAI, Anthropic, Google Gemini…, the most widely
  held first, whatever the needs, because a key helps later), then the common accounts for this
  game's needs, then the rest (`checklistMore` counts what did not fit). A local server that is
  not answering is never in it: it is the local/offline suggestion. `generalAccounts` lists the
  general AI accounts the user has not connected, with `inChecklist`.
- `suggest`: per need, by setup effort: the `codeMade` option (ready now), then at most 2 that need
  a key or a login (free tiers first), then at most one `local: true` install ("if you want it
  local/offline"), each with a `why`.
- `attention`: a rejected key (`invalid-key`), a stale card, a card waiting for approval.
- `host`: `claude`, `codex` or null (both), the host the commands are written for.

## 2. One exchange, start to finish

You ran `pixelriver services setup` (traits `2d`, `pixel-art`). Then, in one message:

> Here's what I can already use: FFmpeg and Blender on this machine, free sound effects (ZzFX) and
> music (Tone.js), and I can draw sprites in code.
>
> 1. **Do you have accounts or apps for any of these?** OpenAI, PixelLab, ElevenLabs, Meshy, or an
>    app such as Aseprite installed somewhere I didn't look. Or I'll go with: none for now, free
>    sources and code.
> 2. **Worth a look if you want generated art:** PixelLab (pixel-art sprites; free trial, paid
>    plans from <cost on the card>; you own the output). ElevenLabs has free sound effects, but its
>    free plan is not for commercial games. Spend up to $5 without asking, or ask each time? Or
>    I'll go with: ask before any paid call.

End your turn: these are plain-text questions, and ending the turn is how they wait. (Asked with a question tool
instead, wait as `pixelriver guide question-handoff` says: a tool's acknowledgement that the questions were shown
is not the user's answer.) On "1: OpenAI, 2: ask each time":

1. Connect OpenAI (next section), wait for the result and say it in one line: "OpenAI is
   connected (key valid, plan <plan>)."
2. Record (section 4). Then carry on with the interview or the work.

## 3. Connecting, host by host

| What | Claude Code | Codex on Windows | Codex elsewhere | Copilot (experimental) |
|---|---|---|---|---|
| A key | `pixelriver keys add <name> --provider <id>` (a page opens; the user pastes the key), then `pixelriver keys wait <name>` | `keys_add` with `name` and `provider` (for an approved card it opens the page itself; for one the user has not approved it answers `needs-user`, as elsewhere), then `keys_wait` | `keys_add` with `name` and `provider` answers `needs-user` with an absolute command: relay it exactly; the user runs it in a terminal outside Codex; then `keys_wait` | as Claude Code: you run `pixelriver keys add <name> --provider <id>`, then `pixelriver keys wait <name>` |
| An MCP server | `pixelriver services connect <id> --host claude` (dry run), then `--apply` after a yes | `pixelriver services connect <id> --host codex`, same | same | PixelRiver cannot register one here (below) |
| An app detection missed | ask where it is installed, then `pixelriver services app-path <id> "<full path>"` | the same command, run with an escalation the user approves (it writes `$PIXELRIVER_HOME`) | same | as Claude Code |

- **An MCP server on Copilot.** `pixelriver services connect` registers servers only in Claude
  Code and Codex, and even its dry run needs the claude or codex CLI on PATH. Read the server from
  the card instead: `pixelriver services show <id> --json` prints it, and its `mcp` block holds `command`,
  `args` and `env` (a local server) or `url` (a hosted one); the name is `mcp.name`, else the id.
  Show the user the exact entry to add by hand:
  `{"mcpServers": {"<name>": {"command": "<command>", "args": ["<arg>"], "env": {"<NAME>": "<value>"}}}}`
  (hosted: `{"mcpServers": {"<name>": {"url": "<url>"}}}`; the host asks for its login)
  in `~/.copilot/mcp-config.json` or the game's `.mcp.json` (Copilot CLI; or the user runs
  `copilot mcp add <name> --env NAME=value -- <command> [args...]`, hosted:
  `copilot mcp add --transport http <name> <url>`), or under
  `"servers"` instead of `"mcpServers"`, with `"type": "stdio"` or `"http"`, in `.vscode/mcp.json`
  (VS Code). On Windows give the command's absolute path (`where.exe <command>`), as connect does.
  Never write those files yourself. A card whose `mcp.auth` is `key` is not added this way (a key
  never goes into a host config): call its API with `pixelriver http <id>`. A card with no `mcp` block
  needs none: say so. With claude or codex installed, `pixelriver services connect <id> --host <that one>`
  without `--apply` prints the same settings.

- **MCP tools load when a session starts.** When the user wants an MCP server (Blender, Unity,
  a hosted MCP), say so up front in one line, before you connect: "Blender's tools appear in a new
  session: I'll connect it now; start a new session before we build." Connect every MCP server in
  this setup, so the new session starts before the game is built, never in the middle of it. Keys
  and apps (`pixelriver http`, `pixelriver run --app`) need no new session; every MCP server, local (stdio,
  such as Blender or Unity) or hosted, does.
- **Scope (Claude Code):** pass `--scope user` when the user wants the server everywhere ("the Claude
  app", "all my projects", "every game"): `pixelriver services connect blender --host claude --scope user`.
  The default `local` is this project on this machine only; `project` writes `.mcp.json` for
  collaborators. Codex has no scopes (its config is per user): leave `--scope` out for it.
- **Run the printed command, never a hand-typed one.** It carries the card's settings (`mcp.env`,
  such as `DISABLE_TELEMETRY=true` for Blender and Unity) after the server name; a hand-placed `-e`
  before the name fails with "Invalid environment variable format: <name>". On Windows a missing
  runtime (uvx, npx) is refused with its official install command in the fix (`winget install …`):
  run it after the user's yes. A running session keeps its old PATH, so the new entry is seen only
  after the user restarts the host (the app or terminal): connect again there.
- One service at a time: start its page or command, wait for the outcome, report it, then the next.
- **`declined`:** `pixelriver keys wait` and `pixelriver services wait` (Codex: `keys_wait`) say
  `<name>: declined` when the user pressed `Not now` on the page: nothing was stored or approved.
  Record it as declined (section 4), use the free route, and open the page again only when they ask.
- `pixelriver services app-path` refuses a path that is not the program the card names (it says which
  file it wants), a link, a network path or anything inside the project; `--list` shows what is
  recorded and whether it is still used, `--remove <id>` forgets it.
- After connecting, `pixelriver services status --need <kind>` shows the service `ready` (or
  `unverified` until its first call).

## 4. Recording the result

```bash
pixelriver project set services.openai.why="sprites and UI art"
pixelriver project set services.zzfx.why="sound effects" sourcing.default=ask sourcing.reviewer=both
pixelriver project set services.meshy.allowance.mode=budget services.meshy.allowance.credits=200 --user-approved "<their words>"
```

A budget and `services.paid=approved` are their yes to paying: each takes their words and a command of its own, and a
budget its sum. `services.<id>.allowance.mode=ask` holds that service before every call even where the rest is approved:
set it only when they said so.

**Art approval** is asked once, with the sourcing default (`pixelriver recipe run` refuses in an
attended build until it is set): how much of the made art they approve before it goes into the
game. All of it (`pixelriver project set art.approval.mode=all`), the early art (`early`: they approve
the first results, you the rest), none of it (`none`), or their own words
(`pixelriver project set art.approval.mode=words art.approval.words="<their words>"`): say the rule
back in one or two lines and set `art.approval.confirmed=true` only once they confirm it. Who picks among a
recipe run's takes is a second choice, said in the same question: `none` lets you pick too; otherwise
`sourcing.reviewer` decides (`agent`: you; anything else: they pick in Home). `pixelriver project show` says both.

**Which service makes pictures** is asked in the same pass when `pixelriver capabilities` shows both an OpenAI key and
Codex usable (until it is set, `pixelriver image` and a recipe's painting refuse with `image-provider-unset`; with nobody
to ask they use Codex, never the key): the key (recommended: the newest GPT Image or a pinned one, reference images and the other Images API
options; paid per picture) or Codex (on their ChatGPT plan, nothing spent here; OpenAI picks the model, PNG only, no
reference images). An OpenAI `--model` on a call is no
such choice: record what the user named. Record it: `pixelriver project set services.imageProvider=codex` (or `openai`). A budget on the key still caps it
(`services.openai.allowance.mode=budget` with its sum). When the policy line of `pixelriver capabilities` names their choice for
every game (made under OpenAI in Studio > Settings), do not ask: it is settled, hands-off builds included, and only a
game that should differ needs `services.imageProvider`. With the plan chosen, a picture that needs a reference image or
a certain model needs the key: ask before using it for that call (`--provider openai`).

On `pixelriver/wiki/tech/services.md`: one row per service you will use (free ones and `agent` too) with
what it makes, why and its allowance; the sourcing default; license obligations; and under Open
questions what the user declined or still has to do ("ElevenLabs: declined for now").

## 5. Edge cases

- **The user says "you decide":** connect nothing new; use what is usable, free sources and code;
  record `sourcing.default=decide` as your choice.
- **Nothing to ask about** (`checklist` is empty): skip question 1; say what you will use.
- **Unattended runs** (`PIXELRIVER_UNATTENDED=1` or `CI=true`): run `pixelriver services setup`, ask nothing,
  never open or wait on a key page; use what is usable and record the fallbacks.
- **`attention`:** a rejected key is fixed the same way as a missing one (a new key on the page); a
  card waiting for approval goes through `pixelriver services approve <id>` (Claude Code), or under Codex
  the absolute approve command the setup view lists under "Unreviewed cards", relayed exactly.
- **A key pasted in chat:** do not use, repeat or store it; ask the user to revoke it and add a new
  one on the page.
