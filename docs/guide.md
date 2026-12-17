# PixelRiver 0.14.0: install, test and first game

> Copyright (c) 2026 Pixel River Inc. Source-available under the [PixelRiver License](../LICENSE) 1.1.
>
> PixelRiver is free to use, including for games you sell.
> Every public release of a game made with PixelRiver shows the PixelRiver logo and the words "Made with PixelRiver" on
> its credits page.
> You may not redistribute PixelRiver or a changed version of it, train AI models on it, or use it to build a competing
> product.
> PixelRiver is source-available, not open source.
> Add-ons for PixelRiver may be given to others only with Pixel River Inc.'s written permission.
>
> The terms are in [LICENSE](../LICENSE), with [LICENSE-FAQ.md](../LICENSE-FAQ.md) and [TRADEMARKS.md](../TRADEMARKS.md).
> Questions: licensing@pixelriver.ai. Project page: https://pixelriver.ai.

PixelRiver is a plugin for **Claude Code**, **Codex** and **GitHub Copilot** that helps AI coding agents build games.
Claude Code is the primary host, Codex is supported, and Copilot is experimental (no game has been built in a live
Copilot session yet).

- **An interview** turns a rough idea into a concrete game design.
- **Style** lets you browse examples in Studio. Your agent can also open the Style Browser.
- **Art & Sound Direction** lets you choose a gameplay screenshot and describe what you want to hear.
- **Bake-offs** have several sources (paid services and the agent's own code-made art or audio) make the same asset,
  then pick one blind.
- **A game wiki** in the repo keeps design and decisions across sessions. Agents read the pages that own a file before
  they change it, and write back what they learn.
- **Starter projects** give each game a base (Phaser, three.js, canvas, Babylon.js Lite), with keyboard, mouse,
  gamepad and touch from the start. Each has a Credits screen with the "Made with PixelRiver" badge.
- **Playtests** run the game in headless Chromium and save screenshots, and **critic rounds** score it. On a machine
  with a GPU, one more run there is compared with them, so a game that goes blank only on graphics hardware is caught.
- **A done audit** checks the game is finished.
- **A built-in correctness review** finds bugs in the game's code.
- **Multi-agent work where your host offers it:** reviews, critic rounds, target checks, the done audit and asset
  batches run as several fresh agents at once (a Claude Code workflow, Codex or Copilot subagents), or one at a time
  where the host can't.
- **Progress you can see:** a task list mirrored from the plan, one line per finished milestone, and the scores after
  each critic round.

It also connects the agent to paid services (OpenAI images, ElevenLabs audio, Meshy and Tripo 3D) through a key
vault that keeps your keys out of the agent's chat, commands, files and logs.

**How to read this guide:**
- The commands work on Windows, macOS and Linux. Windows details have their own subsections.
- Windows users run the commands in PowerShell. In a folder you didn't create yourself, avoid Command Prompt: it runs a
  `node.cmd` or `node.bat` from the current folder instead of the real Node.
- Paths are written with `/`, which also works on Windows. `~` is your home folder (`%USERPROFILE%` on Windows).
- Inside Claude Code, Codex or Copilot, the agent runs `pixelriver` itself. When you run a `pixelriver …` command in
  your own terminal, type it in the long form: `node "$HOME/.pixelriver/bin/pixelriver.mjs" …` instead of
  `pixelriver …`. The first time the agent runs PixelRiver it writes that launcher (step 4). A zip install can also use
  `node "<folder>/plugin/cli/pixelriver.mjs" …` (step 3).
- To type plain `pixelriver …`, add the launcher folder to your PATH (step 4).

## 1. What you need

- **An agent host, signed in:** the Claude Code CLI, the Codex CLI or the GitHub Copilot CLI (or more than one).
  - **Claude Code:** install the CLI even if you mostly use the desktop app: the install steps use the `claude`
    command.
  - **Codex:** see step 2b. **Copilot:** see step 2c.
  - Claude Code is the host PixelRiver is built around. Codex is supported and has seen less use. Copilot is
    experimental.
  - Cursor and Gemini CLI are not supported.
- **Node.js 24 or newer** (for PixelRiver's CLI; the starter games' Vite 8 runs on it too).
- **git**, with your name and email set (`git config --global user.name "…"` and `git config --global user.email "…"`).
  PixelRiver commits each milestone.
- **An OpenAI API key** (recommended) for target images, art and the visual and audio judges.
  - **Without one,** PixelRiver makes images through the Codex CLI, if it is installed and signed in with `codex login`.
  - It runs `codex exec --sandbox workspace-write` in a fresh temporary folder outside your game. That folder is the
    only place Codex's commands may write, and they get no network.
  - It passes no API keys. It doesn't load your Codex `config.toml` (except its Windows sandbox mode) or your Codex
    command rules.
  - It uses your Codex plan, and Codex keeps its own copy of each image in `~/.codex/generated_images`.
  - **On Windows,** Codex's own Windows sandbox must be turned on. In `%USERPROFILE%\.codex\config.toml`, under a
    `[windows]` line, add `sandbox = "elevated"` (if you ran Codex's elevated sandbox setup) or
    `sandbox = "unelevated"`. See OpenAI's Codex docs for Windows. Without it, PixelRiver doesn't use Codex for images, and
    `capabilities` (step 4) says so.
  - **If Codex isn't set up,** PixelRiver uses code-made art.
  - **When the agent is Codex itself** (the Codex app or CLI), it can make images with no key, with its own image tool
    on your Codex sign-in. PixelRiver tells it so at session start; the images count toward your Codex usage.
  - **To keep Codex out of it,** say so in your first message, for example: "Don't use Codex for images."
- **Optional:** an ElevenLabs key (sound and music), Meshy or Tripo keys (3D models), Blender (local renders) and
  ffmpeg (audio loudness checks).
- **Platforms:** PixelRiver is built and tested on Windows 11. macOS and Linux are expected to work but are not yet
  tested end to end: please report problems.
- **Provider terms:** this guide was written in November 2026 and is not legal advice. Each provider's and host's
  own current terms decide what you may do with its service and with what it generates.

### Effort, time and cost

A full game is a long agent run. Choose the effort level yourself before you start: it changes cost and quality, and
the host's default may be one PixelRiver was never measured at.

- **Claude Code (measured):**
  - Hands-off builds at **xhigh effort with Ultracode** and a 5-hour time budget took about 3 to 5 hours each and used
    about **3.5-4.5% of a week** of usage on Claude's Max 20x plan. On smaller plans a game uses more of the week, and
    you should expect pauses at usage limits.
  - One game built twice by hand: at **high** effort with a 4-hour budget it used about **4.1%** of a week; rebuilt at
    **xhigh with Ultracode**, with a 6-hour budget and requests during the build, it used about **8.4%**. The two
    differ in more than effort, so they don't tell you what effort alone costs.
  - **High** is the cheaper option and is measured too (a 1-hour Tiny build also ran at high). A host's
    default may be Medium, which PixelRiver has never measured.
  - A multi-agent correctness review round uses about 0.3-2.6M tokens.
  - **How to set it:** in the desktop app, the Effort menu (Ctrl+Shift+E), where Ultracode is a toggle. In the
    terminal, `claude --effort xhigh` and then `/effort`, where Ultracode is a toggle. To keep xhigh and Ultracode for
    every session in one game, ask the agent to run `pixelriver host setup --ultracode` there (step 7).
- **Codex:** PixelRiver was measured only at **xhigh**, never at Ultra. Set `model_reasoning_effort` in
  `~/.codex/config.toml` or use `/model`. Fast and Ultrafast modes bill more: see Codex's own pricing. PixelRiver has
  no cost measurement on Codex.
- **Copilot:** no measurement yet, and the agent can't read the level you set.
  - Choose it with `copilot --effort xhigh` or `/model`, and set helpers' effort in `/subagents` (the config key
    `subagents.agents.<name>.effortLevel`).
  - AI credits are the cost lever: `/limits set max-ai-credits <n>` caps the credits per response.
- **What effort doesn't do:** higher effort or Ultracode doesn't replace steering. Expect to push on the controls and
  the visuals yourself.
- **Asset spend** is a few dollars per game (step 6). Claude, Codex or Copilot usage is the main cost.
- **A short interactive try** (the interview, target images and the first playable milestone) takes about an hour.

## 2. Install

Install PixelRiver through the host's plugin commands below, straight from GitHub.
Never copy the skills folders by hand, and never use `gh skill install`: skills on their own miss the CLI, the hooks and
the agents, and break the `pixelriver` command path. Then restart the host, or start a new session, so the plugin loads.

No GitHub access, or you want an exact release? Install from the release zip instead (step 3).

**Upgrading from an earlier PixelRiver?** An install from GitHub updates in place:
- **Claude Code:** `claude plugin marketplace update pixelriver`, then `claude plugin update pixelriver@pixelriver`.
- **Codex:** `codex plugin marketplace upgrade`, then `codex plugin add pixelriver@pixelriver`. Then open `/hooks`
  and trust any PixelRiver entry shown as untrusted (step 2b). Codex runs its own copy of the plugin
  (`~/.codex/plugins/cache/pixelriver`), not the folder or repository it came from, so nothing changes in Codex until
  you run these. At session start PixelRiver says when another copy on your machine is newer or older than the one
  running, and what to run.
- **Copilot:** `copilot plugin marketplace update pixelriver`, then `copilot plugin update pixelriver@pixelriver`.
- Keep your keys and `~/.pixelriver`.

### 2a. Claude Code

In a terminal:

```
claude plugin marketplace add https://github.com/PixelRiverAI/PixelRiver.git
```

```
claude plugin install pixelriver@pixelriver
```

Then restart Claude Code, or start a new session.

**The "Multi-agent workflows" option.** It lets PixelRiver run reviews, critic rounds, target checks, the done audit and
asset batches as multi-agent workflows. Their commands are `/pixelriver:review`, `/pixelriver:critic-round`,
`/pixelriver:target-check`, `/pixelriver:done-audit` and `/pixelriver:asset-fanout`. They use more of your usage.
- It is on by default.
- A shell install (`claude plugin install`) doesn't ask and may say the option isn't set: it is on all the same.
- Turn it off with `/plugin configure pixelriver@pixelriver` or in the `/config` panel.
- It is a standing preference only: PixelRiver still records each game's own answer (step 7).

**To try it without installing,** start Claude Code with the plugin loaded for that session only. Use this only
if pixelriver isn't installed from the marketplace; otherwise two copies load. Pass the plugin folder of a clone or of an
extracted release zip:

```
claude --plugin-dir "<folder>/plugin"
```

### 2b. Codex

```
codex plugin marketplace add https://github.com/PixelRiverAI/PixelRiver.git
```

```
codex plugin add pixelriver@pixelriver
```

If `codex plugin` isn't a command, update Codex first. Plugins with hooks install from a local marketplace like this
one; they can't be listed in Codex's public plugin directory.

**Trust PixelRiver's hooks.** Start a new Codex session, open `/hooks` and trust each PixelRiver entry.
- The screen lists hook events (SessionStart, PreToolUse and so on) with a count each, not plugins: the word PixelRiver
  does not appear. Open each event that has entries to review. A PixelRiver entry's command runs
  `.../cli/pixelriver.mjs" hook <event>` (on Windows `.../bin/pixelriver.cmd" hook <event> --host codex`).
- Today's Codex shows 9 PixelRiver entries: SessionStart (2), PreToolUse, PostToolUse (2), UserPromptSubmit,
  SubagentStart, SubagentStop and Stop. The other definitions (TaskCompleted, Notification, PostToolUseFailure) are for
  Claude Code, and Codex does not list them.
- Codex runs a plugin's hooks only after you trust them, and asks again only when a hook definition changes.
- After a PixelRiver update, open `/hooks` and trust any PixelRiver entry shown as untrusted (only changed definitions ask again).
- PixelRiver's `hooks/hooks.json` has these definitions. Each runs one program, `pixelriver hook <event>`, which prints
  nothing outside a PixelRiver game folder (except at session start: in an empty folder how to call the PixelRiver
  CLI, and on a Node older than 24 one message) and makes no network calls.
- `/hooks` shows the ones your Codex version runs:

| Hook | Why |
|---|---|
| SessionStart (startup, resume, clear, fork) | Tells the agent the services the game can use, the time-budget clock and where the build stands, how many wiki edit requests you sent from Home wait for it (and any you took back just as it picked them up), and any whose saved file no longer reads, and the run requests you sent from the Workshop that wait or that it was handed and has not answered; warns when a bare `pixelriver` in the session's shell runs another PixelRiver copy than this session's plugin, and names what to run instead (the stable launcher when it runs this plugin, else a `node` command for the agent's own commands; helpers then run the other copy until you remove it); and says when the stable launcher or a bare `pixelriver` runs another version than this session's plugin, with the update for that case (this host's own copy, a checkout, or pointing the launcher here) |
| SessionStart (compact) | The same after a compaction, first telling the agent which skill to reload for the stage (the interview's or the build's, and, on Claude Code, that the interview is over when this session ran it), the reference its next step needs, and to re-read the plan |
| PreToolUse (shell commands) | Stops a foreground sleep loop, a delete that goes through a link, and a build command from a session the build was moved away from; warns on a commit that skips the playtest gate, a forced stage without your words and a foreground scenario run that outlasts the shell call (details below the table) |
| PostToolUse (edits and shell commands) | Names the wiki page that owns a file the agent just changed; once a session, points image regions measured by hand with ffmpeg at `pixelriver scene regions`; a helper's own edits (and the files its shell commands write) are recorded in `.pixelriver/tracks/touched.jsonl` for its track's gate; names the wiki edit requests you sent from Home that wait for the agent, and any you took back just as it picked them up, with the command that hands them over (again only after a new request or answer), and any whose saved file no longer reads (once each time that changes); the same for the run requests you sent from the Workshop |
| PostToolUse (the agent's questions) | Copies your answers to the agent's questions word for word into the game's `pixelriver/sources/brief.md`. When a question tool only confirms that its questions were shown (Codex's asynchronous one, `request_user_input_async`), it copies nothing and tells the agent that your answers are still owed: that confirmation is not your answer. A result that does not say the questions were shown (a refusal, an error) gets a line telling the agent to ask them in plain text |
| PostToolUse (helper launches) | Records the helper the agent launched (its name, track, time box and notes file) in the game's helper ledger, `.pixelriver/agents.jsonl` |
| UserPromptSubmit | Records a request you make during the build, so it gets a plan task; also your answer to the agent's last question, and another session's message that quotes you (one session passing your decisions on to another), word for word; your first message after questions that were only shown to you (an asynchronous question tool) comes with a line telling the agent to read it against them, since it may answer all, some or none; in a build it is kept under "Reply while questions were open", neither as an answer nor as a request to plan; only the session that drives the build is told to go back to it after a side question, another session is told which one drives it; beside a message you type, tells the agent how many wiki edit requests and run requests you sent from Home wait for it (and any you took back just as it picked them up) |
| SubagentStart | Gives each helper agent the game, the wiki's areas, the learnings and its time box, and starts its entry in the helper ledger |
| SubagentStop | Closes the helper's ledger entry and copies the "Learning:" and "Wiki:" lines it ends with (and its notes file's) into the game's wiki inbox once; at a done auditor's stop, keeps the audit's notes as the auditor left them (`.pixelriver/audit/at-stop.jsonl`), which `pixelriver wiki note final` quotes |
| Stop | While questions an asynchronous question tool showed you wait for your answer and you have not written since, holds the end of the turn once per batch of questions, at any stage, also when the host already continued the turn (never in an unattended, print or SDK run), telling the agent your answers are owed (it cannot keep a question card on screen: that is the host's). While your Play window or a Home tab is open and nothing listens for you, holds the end of the turn once until the agent starts `pixelriver turn wait` (never in an unattended, print or SDK run); on Codex and Copilot, which wake no turn when a command ends, the turn then ends on a line among its last telling you the agent is not listening (held for it at most three times an hour). In a hands-off build only, keeps the agent going while plan tasks are open and time is left; a session the build lease leaves out (another session drives the build) may stop. On Claude Code, when a turn of any build ends while the session's own gate, playtest or other PixelRiver command, or a helper inside its time box, still runs in the background, it shows a line that names it and says the agent carries on by itself when it finishes (none under a question or a link line) |
| TaskCompleted | Claude Code only: refuses to tick a host task the plan doesn't show as done |
| PreToolUse (the agent's questions) | Records that a question card waits for your answer, so the status line and your turn say so (for an asynchronous question card: "answer the agent's questions in chat", with the first question in your turn, until you write or the turn ends; a command that does work shows as running while it runs); no shell check runs for it |
| PostToolUse (notebook, web and MCP tools) | Only records that the tool's result came back, so a prompt you approved for it no longer reads as waiting on you |
| Notification | Claude Code only (Codex skips it): records that a prompt only the terminal shows waits on you (a command to approve, an MCP form), so your turn says "Approve the command in your terminal", and that an MCP form was answered; it prints nothing and never answers a prompt |
| PostToolUseFailure | Claude Code only (Codex skips it): records that a tool call failed, so a command you approved that then fails no longer reads as waiting on you; it prints nothing |

**What the PreToolUse (shell commands) hook does:**
- It stops a foreground sleep loop.
- It stops a delete that goes through a link, and names the link to remove first:
  - `git worktree remove` of a worktree that holds a link or junction to outside it (git follows it and empties what it
    points at);
  - `rm -r` (or `find … -delete`) of a link written with a trailing slash;
  - any recursive delete of a path under a link (`node_modules/vite` or `node_modules/*` of a linked node_modules).
- It warns on a commit that skips the playtest gate. It names the quick gate mid-milestone and the full gate at
  milestone close, and the full gate alone at Finishing.
- It warns on a forced stage without your words.
- It warns on a foreground `pixelriver scenario run` whose estimate (a `--quick` run's is its time budget) is longer
  than the shell call's timeout: run it in the background.
- It notes which session runs the build (the build lease), and refuses a build command from a session the build was
  moved away from.

Until the hooks run, `pixelriver status` and the session line say "no PixelRiver hook has run here: if the host asks,
trust the PixelRiver hooks (under Codex in /hooks; after an update, trust any it shows as changed); they also stay off
where the host finds a Node older than 24 (node --version)". The skills still work without them, with less help between
turns.

**Optional Codex settings PixelRiver never writes.** If you want them, add them to `~/.codex/config.toml`
yourself:

```toml
model_reasoning_effort = "xhigh"     # the effort PixelRiver was measured at on Codex

[agents]
max_concurrent_threads_per_session = 4       # PixelRiver keeps at most 4 helpers open on Codex
# default_subagent_reasoning_effort = "medium"  # cheaper helpers; leave it unset to keep critics, reviewers
                                                # and auditors at the session's effort, as PixelRiver was measured

[tools.update_plan]
enabled = true                       # shows PixelRiver's task list in Codex (opt-in since Codex 0.152)
```

**Setup after install.** The manifest names PixelRiver's setup skill (services and keys) as the plugin's onboarding skill.
Some Codex versions run it after install and some don't. Otherwise ask the agent "Set up PixelRiver
services", or connect keys as in step 6.

### 2c. GitHub Copilot (experimental)

PixelRiver's Copilot manifest and hooks follow Copilot CLI's documented formats and pass PixelRiver's own tests, but no
game has been built in a live Copilot session yet. Please open an issue on GitHub with what you see.

**Copilot CLI:**

```
copilot plugin marketplace add https://github.com/PixelRiverAI/PixelRiver.git
```

```
copilot plugin install pixelriver@pixelriver
```

To check it without starting a session, run `copilot skill list`: its plugin skills list the nine PixelRiver skills
(`pixelriver`, `pixelriver-build`, `pixelriver-new-game`, …). Then start `copilot` in a scratch folder and check:
- `/plugin list` lists pixelriver;
- `/skills list` lists the PixelRiver skills;
- `/env` shows the loaded skills, agents, hooks and plugins, including PixelRiver's.

How Copilot loads it:
- Copilot reads the repository's `.github/plugin/marketplace.json`, which lists only pixelriver.
- It reads PixelRiver's hooks from `hooks/copilot-hooks.json` through the plugin's root `plugin.json`.
- When a background helper finishes, Copilot's notification hook (`agent_completed`) has PixelRiver add one
  "PixelRiver: helper finished" line for the agent.
- PixelRiver's eight helper agents (`pixelriver:critic`, `pixelriver:auditor`, …) carry
  `include-custom-instructions: true`, so Copilot gives them your repository's custom instructions too.
- To try it for one session without installing: `copilot --plugin-dir "<folder>/plugin"`. With
  `--plugin-dir`, `copilot skill list` and `copilot plugin list` don't show PixelRiver's skills: they appear only inside the
  session (`/skills list`, `/env`).

**VS Code (agent plugins, preview):** turn on the `chat.plugins.enabled` setting, then register the plugin folder
under the experimental `chat.pluginLocations` setting:
`"chat.pluginLocations": { "<folder>/plugin": true }`. PixelRiver's skills then appear under
Configure Skills.

## 3. Install from a release zip (offline)

Use the zip when you have no GitHub access from the machine, or want exactly one release. Download
`pixelriver-plugin-0.14.0.zip` from the GitHub release at https://github.com/PixelRiverAI/PixelRiver/releases. Then extract it into
a folder you keep: the plugin runs from there. The commands below call that folder `<folder>`.

The zip already contains a folder named `pixelriver-plugin-0.14.0`.

The folder holds this README, the LICENSE, `TRADEMARKS.md`, `LICENSE-FAQ.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`,
`plugin/` (the plugin itself), and the marketplace files for Claude Code (`.claude-plugin/`), Codex (`.agents/`) and
Copilot (`.github/plugin/`). The third-party components PixelRiver includes, with their licenses, are listed in
`THIRD_PARTY_NOTICES.md` (and again, with paths from the plugin folder, in `plugin/THIRD_PARTY_NOTICES.md`).

### Windows

Extract it into `C:\Tools`, so `<folder>` is `C:\Tools\pixelriver-plugin-0.14.0`:
- **Explorer:** right-click the zip, choose **Extract All**, and type `C:\Tools` as the destination.
- **PowerShell:** go to the folder that holds the zip (for example `cd $HOME\Downloads`), then run
  `Expand-Archive .\pixelriver-plugin-0.14.0.zip -DestinationPath C:\Tools`. Add `-Force` to replace an earlier copy.

Check that `C:\Tools\pixelriver-plugin-0.14.0\README.md` exists. If you see
`C:\Tools\pixelriver-plugin-0.14.0\pixelriver-plugin-0.14.0`, delete `C:\Tools\pixelriver-plugin-0.14.0` and extract
again with `C:\Tools` as the destination.

### macOS and Linux

Extract it into, for example, `~/Tools`, so `<folder>` is `~/Tools/pixelriver-plugin-0.14.0`. If your unzip tool
drops file permissions, run `chmod +x ~/Tools/pixelriver-plugin-0.14.0/plugin/bin/pixelriver` once.

### Install from the folder

Use the same commands as in step 2, with the folder in place of the repository address. Quote the path.
Never copy the skills folders by hand, and never use `gh skill install`.

```
claude plugin marketplace add "<folder>"
claude plugin install pixelriver@pixelriver
```

```
codex plugin marketplace add "<folder>"
codex plugin add pixelriver@pixelriver
```

```
copilot plugin marketplace add "<folder>"
copilot plugin install pixelriver@pixelriver
```

Then restart the host, or start a new session. On Codex, open `/hooks` and trust each PixelRiver entry (step 2b).

**Upgrading from an earlier zip?** Remove the old plugin and its marketplace first, as in step 3 of Uninstall at the
end, and keep your keys and `~/.pixelriver`. Each release unzips to a folder named after its version, so each host's
marketplace has to be added again from the new folder. On Codex, open `/hooks` afterwards and trust any PixelRiver entry shown as untrusted.

## 4. Check the install

Ask the agent to run `pixelriver --version` and `pixelriver capabilities`. In your own terminal, run them in the long
form (the first run by the agent writes the launcher it uses):

```
node "$HOME/.pixelriver/bin/pixelriver.mjs" --version
```

```
node "$HOME/.pixelriver/bin/pixelriver.mjs" capabilities
```

With a zip install, the same checks work before the agent has run anything: use
`node "<folder>/plugin/cli/pixelriver.mjs"` in place of `node "$HOME/.pixelriver/bin/pixelriver.mjs"`. In Claude Code,
`claude plugin validate "<folder>/plugin"` checks the plugin's manifest.

- `--version` should print `0.14.0`.
- `capabilities` lists your image options and whether Playwright and Chromium are available.
  - On Windows, if Codex's Windows sandbox isn't turned on, the codex line says so ("found, but Codex's Windows
    sandbox is off").
  - Before your first game, it usually prints `playwright: not found; chromium installed: no` and an `install:` line.
    That's expected: ignore the install line.
  - Each game installs Playwright itself. The first time a game playtests, the agent tells you and installs Chromium
    once per Playwright version: a download of several hundred MB that takes about 790 MB on disk on Windows.
    `pixelriver playtest install-browser` prints each folder it added and its size.
- `validate` (Claude Code only) should print "Validation passed". In Claude Code, `/plugin` should list pixelriver as installed.
- **Codex:** run `codex plugin list` and check that pixelriver@pixelriver is installed, then trust the hooks (step 2b).
- **Copilot:** `copilot plugin list` and `copilot skill list`, then `/skills list` and `/env` in a session (step 2c).
- **Inside a session,** ask the agent to run `pixelriver capabilities --host`. It prints one line about the host: its
  version, the effort if it can read it, whether workflows may run, how PixelRiver will split work (workflow, subagents or
  one at a time), the task-list tool and how many agents the host allows at once (PixelRiver keeps the lower of that and
  `pixelriver budget`'s maxParallelAgents, 4 by default).
- Hosts are described by small JSON cards in `plugin/hosts/`. A card you put in `~/.pixelriver/hosts/` adds a host or a
  newer version without a PixelRiver update (`plugin/hosts/README.md` has the format). Cursor and Gemini CLI have cards
  that say they are detected and not supported.

**Optional, plain `pixelriver`:**
- The first `pixelriver` command writes a small launcher to `~/.pixelriver/bin`.
- To type `pixelriver …` directly, add that folder to your user PATH and open a new terminal. On Windows: Start, then
  "Edit environment variables for your account", then Path, Edit, New.
- In Command Prompt, a folder you don't trust could hold its own `pixelriver.cmd` or `node.cmd`. Use PowerShell there.

## 5. What PixelRiver runs and writes

- **Hooks.** Every hook runs one program, `node <plugin>/cli/pixelriver.mjs hook <event>` (on Windows under Codex, the
  plugin's `bin/pixelriver.cmd`), in Claude Code, in Codex once you trust the hooks, and in Copilot.
  - Outside a PixelRiver game folder (one with `pixelriver/project.json`), it prints nothing and exits. The one
    exception: on a Node older than 24, at session start in any folder, it tells you and the agent which Node it found
    and that PixelRiver cannot run until Node 24 or newer is installed; every other event stays silent then.
  - It makes no network calls and starts no other programs. On any error it prints nothing.
  - At session start it lists the services the game can use: it reads the MCP server lists in `~/.claude.json`, the
    game's `.mcp.json`, `~/.codex/config.toml`, `~/.copilot/mcp-config.json` (or `$COPILOT_HOME`), `.vscode/mcp.json`, and Cursor's
    `~/.cursor/mcp.json` and `.cursor/mcp.json` (names, commands and URL hosts only; PixelRiver does not support Cursor,
    and reads its files only to list what is set up). It also looks for known apps in their install folders. Then, as far as the host's size limit for hook output allows, it adds a short
    orientation: where the build stands, the wiki edit requests you sent from Home that wait, the effort it can read,
    the recorded workflows answer, wiki health, recent learnings and the task list to mirror.
  - The other events are in the table in step 2b. Each writes `.pixelriver/hooks/heartbeat.json` in the game, so PixelRiver can
    tell whether hooks run.
  - Each run also adds a start line and an end line to `.pixelriver/hooks/runs.jsonl`. A start with no end is a run the
    host cut off at its timeout (15 s, 10 s at session start), and an end marked `late` is one whose handler ran past
    the hook's own deadline; `pixelriver status` then says its guards were skipped. A run cut off before it found the
    game (while node starts or reads the host's message) leaves no line.
  - On a task notification while helpers are out, the UserPromptSubmit hook adds the tracks readiness line once per
    state (`.pixelriver/hooks/tracks.json`).
  - Questions an asynchronous question tool asked are kept per session until you answer
    (`.pixelriver/hooks/question-waits/`: the tool, how many questions, the first of them and when, never your answers).
  - It keeps the launcher in `~/.pixelriver/bin` up to date.
- **Updates reach open sessions.** A host loads a plugin once per session. When a newer PixelRiver is installed, an open
  session's `pixelriver` commands run in the newer CLI the launcher points at; its skills load at the next session start
  (`pixelriver status` says so). `PIXELRIVER_NO_HANDOFF=1` keeps a session on the CLI it loaded.
- **Claude Code plugin parts:** the plugin workflows and agents (`pixelriver:review-lens`, `pixelriver:skeptic`, `pixelriver:critic`,
  `pixelriver:auditor`, `pixelriver:asset-worker`, …) and an experimental monitor, `pixelriver watch`, which Claude Code starts with each session
  and which prints one line when notes you sent in the Play window wait with nothing listening for them, the time
  budget crosses a mark, a helper goes silent, a dev server is left running or a helper track is all in while another
  is still out (commit it on its own now).
- **Your notes are heard.** While the Play window or a Home tab is open, the agent keeps `pixelriver turn wait`
  running: on every host, the Stop hook holds a turn's end until a wait listens. On Codex and Copilot the agent waits
  a minute at a time, so your chat reaches it between waits, and ends its turn by telling you it is not listening (the
  Stop hook holds the turn for that line at most three times an hour).
  A note nobody picked up, or one picked up and not answered for two minutes, while nothing listens says so over the
  window's Notes, with the words to type in the agent's chat; the agent is reminded of a note it never answered.
- **Codex:** the plugin also starts the PixelRiver gateway MCP server (`node <plugin>/cli/pixelriver.mjs mcp`) in each session.
  It runs outside the Codex sandbox so keyed provider calls work, and Codex asks for approval before its tools write
  anything. That includes every keyed service call (`service_http`), paid or not. To stop that prompt for
  `service_http` alone, add this to `~/.codex/config.toml` and restart Codex:

  ```toml
  [plugins."pixelriver@pixelriver".mcp_servers.pixelriver.tools.service_http]
  approval_mode = "approve"
  ```

  Do this only after you set a budget for each paid service, for example
  `pixelriver project set services.meshy.allowance.mode=budget services.meshy.allowance.credits=150`. PixelRiver
  refuses a paid call past the budget; a paid call it has no way to price goes with a warning, since the budget cannot count it.
  Without the prompt, the budget and your account balance are the only limits.
  To get the prompt back, delete those two lines.
- **Bake-off judges:** when no image-judging model key is ready, PixelRiver judges bake-off candidates blind. It uses
  fresh `claude -p` sessions, or `codex exec --sandbox read-only` if Claude Code isn't available. They run in a
  temporary folder that holds only copies of the candidates, with tools and settings locked down. They use your
  Claude or Codex plan.
- **Outside your game folder,** PixelRiver itself writes only:
  - `~/.pixelriver`: the launcher in `bin/`, key metadata without key values, approvals, service cards and host
    cards you add, temporary page tickets, the start logs of its local pages (`logs/`), small state files (credit holds, call slots, stale-card marks, app paths
    you record, and which game folders used each key), `projects.json` (per game folder: your yes to a hands-off
    build, keep-going, paid calls, an allowance or workflows, which only `pixelriver project set` records, so a cloned
    game's own `pixelriver/project.json` grants none of them; and the games `pixelriver init` made here), and
    `learnings/`: when a game `pixelriver init` made on this machine reaches done, PixelRiver copies that game's
    learnings page there, so your next games can use them as notes (`pixelriver learnings list`); another game's only
    with your yes; and `recipes/`, your own recipes for every game, which only `pixelriver recipe copy <id> --to home`
    writes;
  - the OS key store;
  - temporary folders named `pixelriver-codex-image-*` and `pixelriver-judge-*` in `%TEMP%` (`$TMPDIR` or `/tmp` on macOS
    and Linux), which it removes when done.

  Images made through Codex, and Codex judge runs, also leave Codex's own files in `~/.codex`. PixelRiver
  never changes PATH or system settings.
- **In the game folder:**
  - `pixelriver/` (the game wiki, committed); a request you type during the build, your answers to the agent's questions, what you write while questions it asked were still open,
    and another session's messages that quote you (one session passing your decisions on) are copied word for word
    into `pixelriver/sources/brief.md`, and your verdicts ("combat still isn't fun", "love the music") into
    `pixelriver/wiki/verdicts.md` with the build you judged. `pixelriver wiki capture` reads a session transcript on your
    machine (one you name, or the ones the prompt hook noted) and copies only those words, including messages that arrived while the session was working. Scene review rounds go
    into `pixelriver/targets/scenes.json` (with each scene's review cadence), with a page per scene under `pixelriver/wiki/targets/`.
    The game's own recipes are in `pixelriver/recipes/<id>/`; your own, for every game, in `~/.pixelriver/recipes/<id>/`
    (a game's recipe of the same id takes the place of yours, and yours the place of a shipped one), and a run of one
    of yours keeps all of its files in its receipt, so a clone reads it without your home. Receipts, values only (the header and log, no files),
    go into `pixelriver/receipts/<run id>/`, so a clone can read and verify how a file was made: every recipe run that
    shipped a result (a fork's also those its reused steps and picks came from, once sealed), and a one-step command's only where a
    provenance record names it. PixelRiver writes them there; your agent or you commit them with the file. They hold
    the run's brief, inputs and prompts (the recipe's prompt files and each step's filled-in prompt) and the words
    given with each pick, approval and set-aside (`--why`, Home's "Say why" box), and the provenance record
    (`pixelriver/provenance/<asset>.json`) keeps the prompt: all of it is published with the game whenever its
    repository is. Only key shapes are refused, so keep private addresses, tokens, machine paths and anything private
    out of a brief, a prompt and a why. The default `.gitignore` keeps installed dependencies out of Git
    while allowing records for bundled package files under `pixelriver/provenance/node_modules/`.
  - `.pixelriver/` (local scratch, git-ignored). Besides playtest reports and captures, it holds:
    - the hook heartbeat (`hooks/`, where the prompt hook also notes each session's transcript path in
      `hooks/transcripts.json`, so `pixelriver wiki capture` can backfill your words without a path);
    - the helper ledger (`agents.jsonl`);
    - the commit gate's check log (`gate/checks.jsonl`);
    - while a gate runs, its run record (`gate/running.json`: one gate at a time, and a second one names its report);
    - while a command drives the game in a browser (a critic packet, a playtest, the targets packet's game run,
      `perf hitch`, `perf probe`, a sweep, a scene packet, `scene variants`, `scene fit`, the bake-off close-ups,
      `hold check`, `rig check`, `feel check --run`), its run record (`locks/browser-<pid>.json`): a later one, or a
      scenario gate, waits for it, up to 15 minutes, and a killed run's record is removed once its process is gone;
    - what the full gate owes after quick checks (`gate/owed.json`: the scenarios not green on the current files, since
      when, and the quick commits meanwhile);
    - a quick check's request that the owed run stop at its next scenario (`gate/preempt.json`);
    - the gate starts the hooks saw, so a run knows a helper started it (`gate/starts.json`);
    - the style review (`styles/review.json`: your style picks; `styles/handed.json`: which of them your agent already
      read);
    - each review round's prompts, helper notes and records (`review/r<N>/`), critic and audit records, and the wiki
      inbox;
    - the done audit's notes as each auditor left them (`audit/at-stop.jsonl`, kept at its stop by the SubagentStop hook
      or `pixelriver agent done`), which the final note quotes;
    - the usage readings and each session's cost the status line passes on (`usage.json`);
    - the playtest window's sessions (`play/`: its game builds, your notes with their screenshots, and the agent's
      replies);
    - your wiki edit requests from Home (`wiki-edits/<n>/`: your words and answers, the picture you marked up as
      `frame.png` and with your marks as `marked.png`, what your agent was handed, and its replies), and small
      thumbnails of the wiki's big pictures, made once for Home (`cache/wiki-thumbs/`);
    - which of your agent's waits listen for you now (`listening/`) and when a Home tab last asked Home anything
      (`home-tab.json`), which the Stop hook, `pixelriver turn wait`, `pixelriver watch` and the Play window read;
    - the feel contract's measures (`feel/`, the motion traces its motion rows read in `feel/motion/`), real-controller checks from the window's Controller chip (`device/`), and
      perf probes and hitch runs (`perf/`);
    - the files each scenario exercised (`scenarios/runs.json`, written as each scenario finishes, with the functions it
      ran in each file, `shapes`, and how many sizes it ran, `sizes`, which the quick gate selects by);
    - scene review rounds, region crops, regression checks, tuning variants and scene fits with their proposals and
      receipts (`scene/`, a fit in `scene/<scene>/fit/`), review packets (`scene/<scene>/r<n>/`)
      and the look-progress page (`scene/page/`);
    - short look waves with their base captures and the copies a revert restores (`waves/`);
    - which session drives the build (`build-lease.json`);
    - 3D bake-off close-ups and tie pages (`bakeoffs/<aspect>/…/closeups/`), and rig and hold checks with their
      close-ups (`rig/`, `holds/`);
    - helpers' notes files (`notes/`);
    - the staged-gate snapshots (`snapshots/`, one checkout of the tracked files per staged tree, 3 kept);
    - the tracks' gate and file records (`tracks/gates.jsonl`, `tracks/touched.jsonl`) and the commit lock
      (`locks/gate-commit`), which names its holder's process and start time so a crashed run's lock is taken over;
    - the originals `pixelriver model mark` replaced in place (`retired/`);
    - a receipt for each run of a command that makes or changes an asset (`pixelriver image`, `http --out`,
      `sprite clean`, `sprite frames`, `sprite scale`, `sprite place`, `model optimize`, `model mark`, `model pack`,
      `model states`, `model shot`, `fl render`): every option value, the content hash of each file it read and wrote, a copy of each file it made with its measured facts, and
      the provider's job id, sealed when written and never changed (`recipes/runs/<run id>/`; `pixelriver library`
      lists them by asset),
      and a log of the files `pixelriver provenance move` and `retire` moved (`recipes/moves.jsonl`), so a moved file
      keeps the receipts made at its old path;
    - each recipe run, in the same folder: its log (sealed when the run ends), its takes (`steps/`), kept copies of
      its file inputs (`inputs/`) and of the files brought to it (`brought/`), each attempt's work folder (`work/`),
      the choices made for it, yours in Home and your agent's (`choices/`), the files your agent handed in
      (`submitted/`), its worker's log (`stepper.log`) and, while a worker runs, the run's lock (`stepper.json`);
      nothing clears takes yet;
    - your run requests from the Workshop in Home (`recipes/requests/`: what you asked, its state and your agent's
      answers);
    - what the agent is doing now (`activity.json`, for the status line);
    - feedback bundles you asked for (`feedback/`);
  - `.claude/launch.json` (how to start the game's dev server, for hosts that preview from it), written by the
    scaffold when there is none;
  - a PixelRiver block in `AGENTS.md`, and in `CLAUDE.md` and `.claude/CLAUDE.md` when they exist. It never writes those
    files through a link.

  For a new game, if the folder isn't the top of its own git repository, PixelRiver runs `git init` there. It commits its
  work locally and never pushes.
- **When a game reaches done:** `pixelriver project set stage=done` refuses while the newest playtest shows a missing
  frame, texture or file, or audio that won't decode, and while `pixelriver review status` shows open kept or unverified
  correctness-review findings (only your own words can override either). It refuses the same way while that playtest,
  a script run, or the scenario gate's last GPU check shows a frame that goes blank on the GPU, until a later check
  passes it. Then PixelRiver stops dev servers that killed PixelRiver
  runs left behind, and copies the game's learnings as above (a game it did not make here: only with your yes).
- **Your Claude Code, Codex or Copilot settings** change only in these cases, each only after you say yes:
  - the agent connects an MCP server for a service (for example Blender or Figma). It first shows the exact
    `claude mcp add` or `codex mcp add` command, including settings the service's card asks for (such as
    `DISABLE_TELEMETRY=true`); `--scope user` registers the server for every project. Some of these servers download
    and run third-party packages each session. Say no if you don't want that. On Copilot PixelRiver registers
    none: the agent shows you the entry to add to that host's MCP settings yourself;
  - for a hands-off showcase build, `pixelriver host setup --ultracode --yes` merges `"ultracode": true` and
    `"effortLevel": "xhigh"` into the game's own `.claude/settings.json`, keeping every other key;
  - the status line (step 7), which you set up yourself or with `pixelriver statusline setup --yes`.

  PixelRiver never writes the Codex settings in step 2b. With `PIXELRIVER_NO_HOST_WRITES=1` set (for automated runs),
  it changes none of these: `pixelriver services connect --apply`, `pixelriver host setup --yes` and
  `pixelriver statusline setup --yes` refuse and say why.
- **Network:** PixelRiver has no telemetry. It contacts a provider (OpenAI, ElevenLabs, Meshy, Tripo, …) only when:
  - the agent runs a provider command: `pixelriver http`, `pixelriver image`, `pixelriver run`, `pixelriver listen` (paid, logged), or a
    bake-off's model judge;
  - a key is checked (`keys add`, `keys source`, `keys test`);
  - a credit balance is read: `pixelriver services balance`, `pixelriver wiki note final --balance`, and `pixelriver services spend` for
    credit-based providers such as ElevenLabs (add `--no-balance` to skip it);
  - the agent adds or checks a service card, which fetches that service's public docs pages without a key.

  Keys go only to that provider's own API hosts. `services status` and `capabilities` check only local servers on
  127.0.0.1. Each game's Home page (with its reviews, picks and wiki) and the playtest window are served by PixelRiver
  on 127.0.0.1 only, for the browser that opened their link. The agent also runs `npm install` and downloads Chromium
  for playtests. If a game's own build fails and it has no local Vite, a playtest fetches Vite with `npx`.
- **Playtest pages:** in the playtest browser PixelRiver adds small scripts to the game's page before it loads. Most only
  read it (the kit's state, the WebGL calls that reached the canvas and the shaders they built, the sounds started,
  frame times). Some change how the page runs for the test:
  - on a dev server, from the page's start, one holds back Vite's hot reloads and error overlay, so another agent's save
    cannot reset a run (rig and hold checks too), though while the page boots it lets a dependency re-optimize's reload
    through;
  - a run with a gamepad step gets a stand-in gamepad;
  - in a three.js game, one listens on three's developer-tools hook (`__THREE_DEVTOOLS__`) and wraps the renderer's
    `render` and each animation mixer's `update` to sample its scenes, camera and animated characters. It renders lit and
    grey close-ups with the game's own renderer when a character's pose is flagged or a rig or hold check asks
    (`pixelriver perf probe` leaves that one out, so its frame times are the game's).

  None of them changes the game's code or files.
- **Windows key store:** PixelRiver reads and writes Credential Manager entries named `pixelriver:<name>:…`.
  - It does this through a Windows PowerShell child process (`-ExecutionPolicy Bypass -EncodedCommand`), with a
    small inline C# helper that calls CredRead and CredWrite. It changes no execution policy, but corporate endpoint
    protection may flag it.
  - `pixelriver keys doctor` shows which key store works on your machine and what to use instead.
  - If PowerShell runs in Constrained Language Mode, keys can't be stored there. Use a secret manager command
    instead (`pixelriver keys source openai --provider openai --command -- <argv…>`), or an environment variable (see
    step 6).

## 6. Onboard: connect your keys

You can ask the agent ("Connect my OpenAI key for PixelRiver"), or run it yourself in the long form:

```
node "$HOME/.pixelriver/bin/pixelriver.mjs" keys add openai
```

A local page opens at 127.0.0.1. Paste the key there. PixelRiver checks it with the provider and stores it in your OS key
store (Windows Credential Manager, macOS Keychain, or the Linux Secret Service). Do the same for `elevenlabs`, `meshy`
or `tripo` if you have them.

**How far the key protection goes:**
- PixelRiver keeps the key out of the agent's chat, commands, files and logs, sends it only to the provider's own hosts,
  and redacts it from output.
- That protects against accidents, not against a misbehaving agent: the agent runs as you, and any program it starts
  with `pixelriver run --with` gets the key.
- Use a separate key with a low spending limit for PixelRiver, and revoke it when you stop using it.
- **Keys already in your environment:** if a provider key is already set (for example `OPENAI_API_KEY` or
  `ELEVENLABS_API_KEY`), PixelRiver uses it without `keys add` and spends on it. A key in an environment variable is
  visible to the agent and to every program it starts, so the protections above don't cover it. Unset such variables
  in the terminal you start the agent from, or point them at the low-limit key.
- **Codex:** keys from environment variables don't reach the Codex gateway, which receives only `PIXELRIVER_HOME`.

To see what's set up:
- `pixelriver keys list` shows what is connected.
- `pixelriver services status` shows every service PixelRiver knows.

**Spending.** Paid calls are logged per game in `.pixelriver/spend.jsonl`; run `pixelriver services spend` in the game folder to
see the total. Asset spend is a few dollars per game: a 5-hour game used about $2 to $8 of OpenAI and
ElevenLabs calls (median about $3; a few image-heavy games used $6 to $15). Yours depends on how many images and
sounds the game makes. Prices change: check each provider's current pricing. Agent usage (step 1) costs far more.

When you give a service a budget for a game (the agent asks, or run
`pixelriver project set services.meshy.allowance.mode=budget services.meshy.allowance.credits=150` in the game folder),
PixelRiver refuses paid calls to that service once the budget is used up, or when a call's estimated cost is more than
what is left; the agent then asks you whether to raise the budget. A call priced by the tokens its answer reports goes,
and counts once the answer reports them. A paid call PixelRiver has no way to price (some services list no price
PixelRiver can read) goes too, with a warning, since the budget cannot count it. Cancelling a job, and checking on or
downloading one already paid for, are never refused. Set the budget in what the service bills: credits for Meshy or
ElevenLabs, dollars for OpenAI. A dollar budget counts a credit service's calls only where PixelRiver knows a credit's
price (Tripo's and Stability's credit is $0.01); otherwise PixelRiver warns when you set the budget and at each call,
and the agent asks you for a budget in credits. The budget counts PixelRiver's own estimates: a call priced from what the
service reports afterwards, such as the tokens it used, can still go over by that call's cost.

If a service runs out of credits or refuses its key, PixelRiver tells you and carries on without it, for example with
code-made art or audio. To have the build stop instead, tell the agent. Or, once the game folder has
`pixelriver/project.json` (the agent creates it in its first turn), run `pixelriver project set services.onOutOfCredits=stop` there.
- Use `services.<name>.onOutOfCredits=stop` for one service only.
- The stop setting also stops PixelRiver from switching to Codex for images.
- To undo it, run `pixelriver project set services.onOutOfCredits=null`.

## 7. Build your first game

Make an empty folder outside any existing git repository, and open your agent in it:
- **Claude Code:** `cd` there and run `claude`, or open the folder in the desktop app.
- **Codex:** `cd` there and run `codex`. Codex may ask before network commands such as `npm install`.
- **Copilot:** `cd` there and run `copilot`.

### The starter

Start the game with one line for your host, followed by your pitch:

| Host | Type this | Settings |
|---|---|---|
| Claude Code | `/pixelriver:pixelriver <your pitch>` | Effort xhigh, with Ultracode for a hands-off showcase build; Auto permission mode |
| Codex | `$pixelriver:pixelriver <your pitch>` (or pick PixelRiver from the `$` popup) | Effort xhigh (`model_reasoning_effort` or `/model`) |
| Copilot | `/pixelriver <your pitch>` (the other PixelRiver skills are `/pixelriver:<name>`) | The effort you choose (`--effort` or `/model`); PixelRiver has no measured default there |

On any host you can also type `Use PixelRiver to make <your pitch>`: the agent picks PixelRiver from those words.

On Claude Code, typing the command matters: a command you type, "ultracode", or "use workflows" in your own words is
what lets PixelRiver run multi-agent workflows. If you start with plain words instead, PixelRiver asks once, as part of the
interview's time-budget question, and records your answer in the game. With Ultracode on, it doesn't ask. A hands-off
build asks no questions, so say "use workflows" in your first message if you want them (as in the example below).
Codex and Copilot need no such answer; PixelRiver gives a one-line cost notice instead. See step 1 for the cost of each
choice.

Some examples:

**Interactive (recommended for a first try).** PixelRiver interviews you, shows target images for you to pick, then builds:

> /pixelriver:pixelriver A cozy 2D game about running a tiny bakery on a floating island: bake bread to order, decorate it, and
> keep a queue of quirky customers happy over five short days. It should feel warm and hand-painted, work on phones
> and desktop, and take about 5 minutes to finish the first time.

**Hands-off.** PixelRiver makes the choices and keeps going until done:

> /pixelriver:pixelriver Hands-off: don't ask me questions, make the choices yourself, let agents judge the bake-offs and target
> images, and use workflows. The game: a one-button arcade racer at night where you tap to drift around corners and
> chain drifts into a boost. Phaser, phone-first. Time budget 5 hours (budget.hours=5), about 5 minutes of playtime.
> Keep going until the done audit passes, then write the final note.

On Codex start the same text with `$pixelriver:pixelriver`, and on Copilot with `/pixelriver`, instead of `/pixelriver:pixelriver` (or with
"Use PixelRiver to make this game, hands-off:" on either).

For a hands-off run, start the agent so it doesn't stop to ask before every command. Otherwise the build waits at
permission prompts for node, npm, git and Playwright.
- **Claude Code:** run `claude --permission-mode auto` in the game folder, or choose Auto in the desktop app's
  permission menu.
- **If Auto isn't available on your account:** use `claude --permission-mode acceptEdits`, and answer "Yes, and don't
  ask again" the first time it asks to run node, npm, npx and git.
- **Codex:** for example `codex --approve-for-me`. Commands stay in Codex's workspace-write sandbox, and Codex's
  automatic reviewer answers approval requests (such as network access for `npm install`) instead of you.
- **Copilot:** for example `copilot --allow-all-tools`, which runs tools without asking (path and URL checks stay on).

**Optional for hands-off builds:**
- **Keep Ultracode for this game (Claude Code).** PixelRiver offers once to write xhigh and Ultracode into the game's
  `.claude/settings.json` (`pixelriver host setup --ultracode`), and does it only after you say yes. Whether the desktop app
  reads that file's Ultracode setting is not confirmed; the Effort menu always works.
- **A goal.** Claude Code's `/goal` keeps a session going until a condition holds, for example:
  `/goal pixelriver status shows stage done and the final note written, or the time budget has passed`. On Claude Code
  PixelRiver doesn't set a goal itself. On Codex (goals are on by default), where a goal tool is listed, the agent starts
  one at the build hand-off with PixelRiver's done gate as its condition; otherwise it gives you the `/goal` text once.

**An existing game.** Onboarding installs the game's dependencies and runs its build and dev scripts, so only
onboard code you trust:

> Use PixelRiver to onboard this existing game and suggest what to work on next.

**Polish:**

> Use PixelRiver to polish this game: turn it to 11.

### What happens next

1. PixelRiver runs `pixelriver init`, which sets up the game wiki and the files listed in step 5.
2. Studio opens a guided interview. Answer three questions one at a time, then continue or ask for more.
   Choose how the game plays, browse styles, and set quality and length. In **Art & Sound Direction**,
   choose the gameplay image, mark changes and describe the sound. The agent uses your choices directly
   and writes **Game Targets**, the list of details it builds and scores the game against.

   - **If the look is still open**, your agent can show the Style Browser with examples and service
     requirements. Pick up to four and press **Use these styles**. If you bring a picture, the agent can
     measure it and suggest the closest style. For unresolved images the agent may send a look review.
     Mark what you want to keep or change, then press **Send round**. With no image service, the agent
     can draw a gameplay frame in code and lock it once the game's Chromium is installed.
   - **In an agent interview**, the time question offers Tiny by name. It allows about 1 hour for a
     1–2 minute game, with one critic round, the playtest gate and an independent audit. Finishing starts
     by 0:42, or as early as 0:30 once that round is in and the agent has recorded what it could not
     improve. Say “stop when done” to move the deadline for starting Finishing to 0:36.
3. It writes a milestone plan, with a feel contract: the core loop as numbers (for an action game: hits to kill,
   time to kill, how much of the fighting is yours), reads the design back to you and asks whether it matches. The
   build starts on your yes. Before copying the starter game, the agent must write the design,
   lock the chosen look and quote your go-ahead. To skip target images, say so in your own words.
   A choice you hand over ("you decide") settles that
   choice only; a hands-off build is one you asked for in your own words. `pixelriver status` shows the words the
   build started on.
4. It builds, playtesting with screenshots as it goes. At the end of the first milestone it asks you to play a short
   fight or loop in the playtest window and say whether it is fun yet; bulk art and paid generation wait for your
   answer, the code work doesn't (a hands-off build doesn't ask, and its final note says you haven't judged it).
   Then it runs critic rounds, a fun pass, a correctness review and a done audit (under a 2-hour budget: one critic
   round, one review and no fun pass, and Finishing starts 15 minutes before the end, never before 70% of it).

With a time budget, it paces itself to finish inside it, and it won't call the game done before the quality floor
unless the critics score every dimension 8 or more, or every critic round is used up and each dimension still below 8
has its reason recorded, or the critic pass is waived with a reason (never for a one-shot, a vertical slice, a
polished game or a full, complete or finished game), or you say so ("stop when done" moves the quality floor to 60%
of the budget, 0:36 of 1 hour, recorded with your words).

### What you see during a build

- **At each session start** (and after a compaction), the agent gets the orientation from step 5, and says where the
  build stands when you come back.
- **When a turn ends while a gate, playtest or scenario run goes on,** its last line (just above a link line that
  waits, which stays last) says what is running and that the agent carries on by itself when it finishes. On Claude
  Code, hands-off or not, a line from PixelRiver under the turn says the same (a gate with when it started and how
  long it has run; helpers by name), except under a question or a link line.
- **A task list mirrored from the plan:** one item per milestone plus Finishing, at most 12, the current one in
  progress. It moves as tasks are ticked with evidence. The plan in `pixelriver/wiki/plan.md` stays the record.
  - Claude Code desktop: the task list under the agent's message. Claude Code CLI has its task tools off
    by default on some models; `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` turns them on (optional).
  - Codex: the plan view, once `tools.update_plan` is on (step 2b, optional).
  - Copilot: its todo list where the session shows one; `/tasks` shows running helpers and shell commands.
  - Without a task list, a one-line progress update at each milestone is the minimum.
- **One line per finished milestone:** what you can play now, where the plan and the time budget stand, and a
  screenshot (under a 2-hour budget only when a production playtest of the current code exists: those closes run
  none, and the first is at the start of Finishing).
- **The scores after each critic round:** all 13 dimensions, the change from the round before, and what the next
  round will fix (`pixelriver critic scores`).
- **A push notification** at the first playable milestone and at done, where your host can send one.
- **At the end, the game started for you:** the agent writes the final note, starts the game (your host's preview, or
  a dev server in the background) and gives you the URL. Under `claude -p` or the Agent SDK, whose background
  commands end with the run, it gives you the command and the URL instead. To start it yourself later, run
  `npm install` and then `npm run dev` in the game folder, and open the `http://localhost:<port>/` it prints. To play
  it on a phone on the same Wi-Fi, run `npm run dev:lan` instead and open the Network address it prints (the first
  time, Windows may ask to let Node.js through the firewall: allow private networks). `npm run build` makes the
  production build in `dist/`.
- **When something waits on you** (pictures to mark, a blind pick, a question in the Play window, a key page), the
  agent's message ends with one bold link line, or says in a sentence which page is open in your browser. You can
  always answer in chat instead. `pixelriver turn` in the game folder lists what waits and how long it has waited.
- **Recipes, and what you are asked about them.** A recipe is a list of steps that makes one kind of asset; the
  shipped Sprite recipe paints three takes with your image service (or your agent draws one in code), lets you pick
  one, cleans it to its size in game pixels (a smaller subject is placed pixel for pixel on a canvas of that size,
  never resampled), checks it and shows it at game scale on a capture of your game; asked for sizes
  (`--input "sizes=64x64,96x96"`) it also makes exact larger copies, each approved on its own. The Animated sprite recipe
  makes one clip from that sprite (made in the run, or one you have): its poses painted in one row, as an animated GIF
  or drawn in code, cut into frames, cleaned and packed as a sheet with its frame data; its approval in Home plays the
  clip. The 3D object and 3D character recipes paint three concept pictures for your pick, then Meshy, Tripo or your
  agent in Blender makes the model (the object's `--preset views` first paints the pick's side and back for you to
  pick, and sends all three), fitted to its height in metres on the ground, checked against its face budget and
  pictured from four sides; a character is also rigged, given its clips by role (`--input "clips=idle,walk,run,attack"`)
  in one file, and ships with its animation states file (`hero.glb` and `hero.anim.json`). Before a run starts it says
  what each Meshy or Tripo step can cost, in the provider's credits, and your balance there; those steps are marked
  untested until a live run proves them, and Home turns each model in a 3D viewer for your pick and approval. A take
  is one result of a step.
  Every run keeps a receipt of the values it used. A fork starts a new run at a step you want to change
  and reuses earlier work without paying for it again. Workshop sends requests to your agent, which
  chooses the steps and reports back. Sending a request does not spend credits.

  Your bake-off reviewer setting determines who picks a take. The art approval rule determines who
  approves the result. You can review all art, review only early art, delegate approvals to your
  agent or set a rule in your own words.
  Nothing goes into the game before approval. Only you can approve a picture that failed its check.
  In Workshop, choose **Change** beside the rule to ask your agent to update it. For a custom rule,
  confirm the agent's interpretation in chat first. **Assets → Agent approved** shows what your agent
  or a stand-in approved. Choose **Set aside** and give a reason to request a replacement.

  **Studio**, **Editor** and **Workshop** share a navigation bar. Studio is the home page
  (`pixelriver home`). Editor opens the Play window (`pixelriver play`). Ctrl+K (⌘K on Mac) searches
  the current mode. Star a frequent destination to pin it. The project menu remembers local addresses
  you add in this browser.
  - **Plan a game.** Start in a new folder and tell your coding agent what you want to make.
    After initialization it opens **New game** in Studio. Your first interview opens with
    **Welcome to PixelRiver**. Connect services or continue without a key, then choose
    **Start interview**. Reopen **Settings** from the top bar while drafting to change
    generation preferences, including **No paid generation**.
    Enter keys only in the secure local window. Connecting a service grants no permission to spend.
  - **Idea → Questions → Play.** Start with a pitch. Answer three questions one at a time.
    Pick a suggestion or write your own answer.
    Studio supplies questions if your agent sent fewer than three. **Ask me more** adds a
    follow-up each time. **Clarity** measures coverage of your idea, perspective, gameplay,
    art and answers. It never blocks moving on. Pick a camera and describe the actions and
    stakes. Every game plans for keyboard and mouse, gamepad and touch, including the menus.
  - **Style → Quality & length.** Browse the gallery for an art style. The example shows
    how that style looks. Choose the finish and how long a first playthrough should take.
    For example, you can pair **Polished** with a one-minute **Bite**. Build hours and
    content targets are optional.
  - **Custom style.** At the top of **Style**, open **Have something else in mind?**
    Type a description, attach up to three PNG, JPEG or WebP images, or combine them.
    Choose pictures you may share with your coding agent. **Create style with ImageGen**
    requests one gameplay image and a short description through your agent's built-in
    ImageGen. Your host's usage limits apply. It never switches to a paid API.
    If the agent isn't listening, use **Copy resume prompt** and paste it into your
    coding agent. Return to **Style** to see the result. **Generate another** requests
    a fresh preview. Compare recent results, then select **Use this style** to set the
    main target. Sending the brief shares that choice. Portable briefs carry the name
    and description. The pictures stay in the project.
  - **Art & Sound Direction.** Describe the music and sounds. Start with one gameplay frame.
    Upload a PNG, JPEG or WebP as a reference or choose a picture from this project's drafts.
    Studio saves uploads as PNG copies in `.pixelriver/drafts/images/`. Only a selected
    gameplay frame becomes the main image in design review.
    With OpenAI connected, each **Generate** action requests one paid image using your
    visual brief, answers and any selected reference. Mark a detail, add a note and try a
    variation. For example, highlight the player and ask for a brighter silhouette.
    Once you choose the main frame, your agent can suggest additional targets specific to your
    game, like the pilot, an enemy scout or a menu. You decide which ones to create and keep.
    Suggestions alone never generate images. You can continue without images, or ask your
    agent to draw a gameplay frame in code.
  - **AI fill.** Click the sparkle beside an interview field. Your coding agent gets the text
    you already wrote and your draft or review context. Pick one of three ideas, use **More ideas**
    or close the chooser to keep your text. **Restore my text** undoes a pick. Filling a message or
    design reply leaves it in the box for you to edit and send. This requires an active coding agent.
  - **Agent chat.** Chat starts open on desktop. Toggle it at any step. Sending a question shares your current draft and
    choices with your coding agent. Try “Set up a short first run and choose a camera.”
    Check the proposed values and use **Apply changes** or turn on **Auto-apply edits**
    for that message. You can undo edits. If you changed the draft while waiting, review
    the changes first. **Copy resume prompt** helps reconnect a paused agent. Starting a
    chat from a standalone brief opens an interview round. It needs a running coding agent.
  - **Review.** Check your brief and chosen images. **Send to agent** shares the brief,
    answers, image selections, marks and notes. Leave the window open for
    follow-up questions and the design review. Give feedback with **Request changes** or use
    **Approve design** with your own words. Explicit permission is needed to begin building.
    Discuss the design in chat without changing the version under review. To work entirely
    in the coding agent, choose **Settings →
    Interview mode → In agent**. That choice applies to new interviews on this computer.
  - **Agent handoff.** `pixelriver home --interview` opens the current round. An optional
    `--plan .pixelriver/plan.json` starts a fresh round with pitch, defaults, up to three
    questions and optional `artSuggestions`, or a design review after the brief. Include up to
    eight suggestions with `kind` (`character`, `menu`, `environment` or `other`), `label` (up to
    60 characters) and `prompt` (up to 400 characters). Run `pixelriver home` with `--help` for the format.
    `pixelriver home --wait-for <round> --timeout 90s --json` reports pending, chat, sent or
    superseded. For chat, run `pixelriver home --reply-to <id> --response .pixelriver/reply.json`
    with the message ID, a JSON file containing `text` and optional draft `fields` and `answers`
    when editable. When a chat event includes `fill`, follow `responseFormat` and return only
    `{"ideas":["…","…","…"]}` with three distinct values for that field.
    Wait again on the same round. Read `interviewMode`, `interview` and `gameBrief`
    in `pixelriver status --json`.
    The current brief is in `.pixelriver/game-brief.json`. Its optional `clarifications` and
    `targets` are JSON-encoded arrays. Each image selection records its role, project-relative
    path and content hash, with an optional label and marked notes. Your PixelRiver home holds the
    mode and welcome preference in `interview.json` and the current round in `interviews/`,
    including up to eight recent exchanges and the current question with its draft.
  - **Plan independently.** **New game** without an agent round offers **Save brief** before
    the first build. To plan a separate game, use **Copy for agent** or download
    `Game brief.md` into the new folder before the agent runs `pixelriver detect`.
  - **Select and transform.** In Editor, choose Edit. Click the same spot again to cycle overlapping
    objects or choose one from the selection card. For supported transforms in 2D and 3D, use W to
    move, E to rotate and R to scale. Drag the handles or nudge with the arrow keys. The eye beside
    Menu toggles the card. Ctrl+B (⌘B on Mac) toggles the right panel. Handles work with both hidden.
    On a standard controller, A cycles objects, LT/RT select properties and LB/RB return to tools.
    The D-pad or left stick adjusts the selection,
    X/Y undo or redo, B clears selection and Start returns to Play.
  - **Explore a level.** Games can expose **Look around** for temporary pan, zoom or orbit. Choose
    **Edit here** to work in that view. F centers the selection. In games with flight controls,
    WASD flies and Q/E adjust height. Play returns to the game camera. Use **Player camera** to
    change the framing the player sees when the game exposes those settings.
  - **Review an agent edit.** Send an F2 note about a selected object. Your agent can propose values
    for editable properties. In Notes, check the old and new values and choose **Apply in game** or
    **Dismiss**. A changed build or property can make a suggestion stale. Undo the live edit or use
    **Keep changes** to save it. For art or code changes, choose **Draft in Workshop** on a linked
    object's note. Open Studio in the same browser first. Review the draft before sending it.
  - **Steer development.** Choose **Steer** to send a direction, request a pause at a safe checkpoint
    or resume with a revised instruction. The note includes the current build and optional selection.
    **Queued** means it is waiting for your agent. **Received** confirms delivery. Wait for a reply
    to confirm a pause. Gameplay and running jobs continue, and spending permissions stay unchanged.
  - **Revisit a build.** Click the build number for **Build history**. **Build in background** lets
    you keep playing until you choose the next build. Earlier snapshots open for play only.
    **Restore as new** creates a playable copy and leaves project files intact. In Studio and Workshop,
    the top bar shows the current build and when another is building. Click it to steer the agent for
    the current build or choose a saved version. **Compare** shows two versions side by side with
    captures, prior requests, changed files and checkpoint results when available.
  - **Review related views.** For an object with multiple image, sprite or tile views, open
    **Review set**. Play or pause animations together. **Compare** isolates any pair of views.
    Mark views **Keep** or **Revise** and select
    **Draft request**. This browser remembers picks for each revision. The **Suggest changes** button
    offers local ideas based on the view and selected step. Edit the draft before choosing **Ask agent**.
  - **Inspect a game object.** Open **Workshop → Objects** or choose a connected entity in Editor
    and use **Open in Workshop**. The game stays open. Step through poses, pick a tile, mark a point
    on an image or pause a named 3D action. Select a step to see the inputs, operation and output.
    Proposed property changes go to the agent with your selection and note. Live edits happen in Editor.
  - **Check a rig.** On a rigged 3D model, select **Skeleton** to draw its joints over the model, then pick
    a joint on the model or from the list. **Weights** paints the mesh by how much that joint moves each
    vertex, from blue (not at all) to red (fully). With no joint selected it marks the faults: vertices
    no joint moves in magenta, weights that don't add up to 1 in amber. A note made then tells your
    agent the view and joint you saw. With **Floor** on, an arrow on the ground points to the model's
    front (+Z), the side three.js turns toward what a model looks at: a model that faces another way
    will look the wrong way in the game.
  - **Try a revision.** If your agent prepared a pair of choices, select the object in the paused
    Editor and use **Compare versions**. Switch with **A** and **B** or the two buttons. **Cancel**
    restores the exact starting choice. **Keep revision** adds a single undoable change. Use **Keep
    changes** to save it through the game's configured destination.
  - **Pin examples.** On an object view, **Use as style reference** stores the object ID, view ID and
    a digest in the game's `pixelriver/art-references.json`. Commit this file with your game to share
    those choices. Review or remove pins in **Objects → Art direction**. If a file changes, review
    the new version before updating its pin. A pin guides appearance and grants no approval to ship.
    Workshop suggests up to three matching examples on a brief. Select a **Match** chip to exclude
    it. **Compare with pinned art** checks sampled colors and dimensions for images, tiles or sprites
    of the same kind, plus frame count and timing for sprites. The color samples show up to eight
    common colors per file. Use your own judgment about the match.
  - **See where a change reaches.** Select **Connections** in Editor or on the object in Workshop.
    **Uses** shows the inputs your agent recorded in `pixelriver/objects.json`. **Used in** lists the
    objects that rely on this one, with placement counts where known. **Also affected** shows what
    depends on them. For example, changing river tiles can affect two levels and the race through them.
  - **Choose what to change.** Under **Scope**, choose one placement, a named object such as one level,
    or **All uses**. Review the affected steps and any estimated costs, then send the proposal to your
    agent. If the catalog changed, reopen the object to review the latest connections. The agent receives
    your scope and the steps to check. Estimates are guidance. Sending a request does not authorize spending.
  - **Ask for something new.** Choose **New object**, describe it and optionally pick views, properties
    and a reference. The agent can combine existing recipes with game-specific steps. It records the
    result in the game's `pixelriver/objects.json`, with links to files under `public/` and to the
    corresponding Editor entities. The build skill's game objects guide includes character, terrain
    and level examples. Games without this file can still use the asset timeline.
  - **Find an asset.** Workshop opens on **Assets**. Search the timeline, filter by status or type,
    group by date or type and sort by last update or name. **Waiting for you** shows decisions you
    can make now. Open an asset to review it on the bench. Files recorded by hand show their paths
    and a **Use as reference** button.
  - **Find a version.** Open **Runs** for a history grouped by asset or a list of individual runs.
    Select a run to review that version, or a request to read the agent's reply.
  - **Request an asset.** Choose **Ask agent** and describe what you want. **Link assets** attaches one or
    more references from your game. You can also drop files or paste links. Choose **Send to agent**.
    The agent chooses the steps and can ask you to select an option in Workshop. For example,
    `pixelriver recipe requests reply 3 --status asked --say "Which palette?" --choices "Dusk | Frost | Original"`
    offers three options on brief 3. Your answer goes back with the request. When the agent reports a run,
    Workshop follows it.
  - **Review the work.** Select a take or press its number, then confirm in the top bar. Select a stage to
    see its inputs, operation and output. For a sprite, **Clean** shows the source beside the pixel art and
    reports the grid and sampling method when recorded. **Check** shows measurements. If the agent
    supplied a drawing script, **Inspect script** opens its text and file path. Press F2 to mark up the
    picture. Use **Runs → Compare** to view two versions side by side. Before approving a replacement,
    switch between **Art** and **Current** when the existing image is available.
  - **Review motion.** In **Playback**, select a sprite pose or use the arrow keys to step through the frames.
    **Onion skin** overlays neighbouring poses and **Anchor** shows the pivot recorded in the frame data.
    The speed selector affects the preview. In **Animation settings** you can try a different frame time
    on a uniformly timed clip, then request a separate run with the new settings. For an animated GLB, pick
    an action, scrub or step by 1/30 second, and use **Side** and **Floor** to check foot contact.
    **F2** freezes the pose for markup. A note carries the frame number or the named action and time along
    with its picture. Choose the frame or time on the note to return to that moment in the same run.
  - **Make a variation.** On a result, **Request a variation** links the output so the agent can look up
    its receipt. Describe what should stay and what should change. **How it was made** opens the stage history.
    Where available, **Adjust & repeat** lets you change a step, and **New run** starts with the run’s settings.
    For a repeat, you can start from a file, review the cost and see any skipped checks before sending.
- **Home, one page for the game:** ask your agent for Home (it runs `pixelriver home`). The page shows what waits on
  you, the look you picked beside the newest build with a handle to drag between them, the milestone in work and what
  done means, a button that starts Play, and a dated trail of what happened so far. Its header says what your agent
  is doing right now, and its Wiki link opens the game's wiki: every page with its pictures, sprites, sounds, music,
  3D models and videos, and a way to ask your agent to change any page, section, line or picture. Each request shows
  what your agent does about it, live; you can answer its questions there, or take a request back before your agent
  picks it up. A page over 4 MB is listed with its size but not shown: it names its file, to open in your editor. It
  is a local page on your computer: it shows no key field and approves nothing. Keep its tab open while you make the
  game; it stops by itself after 8 hours with no tab and no PixelRiver command, and a new link from your agent brings
  it back.
- **Anytime:** ask "where are we?", or run `pixelriver status` in the game folder. Its first lines say where the game
  stands, what is next and, when something waits on you, "owner's turn"; the diagnostics follow a blank line. It keeps
  three lanes apart: Works (scenarios and the feel contract), Looks (the critics) and Owner (your verdicts), so
  passing tests never read as "the game is good"; the status line starts with `your turn: 2` while two things wait on
  you, then says what the agent is doing (coding, running a check, the gate it waits on, waiting on you, or what
  to approve or answer in its terminal).

**Watching more closely:**
- **Claude Code status line (optional).** PixelRiver can show its one-line progress in Claude Code's status line. In the
  game folder, `pixelriver statusline setup` shows the setting it would add to the game's `.claude/settings.json`, and
  `pixelriver statusline setup --yes` adds it, keeping every other key. Or add it to your settings yourself
  (`refreshInterval` is optional):

  ```json
  "statusLine": { "type": "command", "command": "pixelriver statusline", "refreshInterval": 30 }
  ```

  If `pixelriver` isn't on the PATH of the shell Claude Code uses for it, use
  `node "$HOME/.pixelriver/bin/pixelriver.mjs" statusline` as the command. It prints nothing outside a PixelRiver game folder.
  Copilot CLI takes the same command in its status line setting.
  In Claude Code it also records the 7-day usage reading and each session's cost (at API list price, as Claude Code
  reports it) in the game's `.pixelriver/usage.json`; the final note shows them as Claude usage and Claude Code cost,
  and `pixelriver budget` shows the cost.
  Without the status line, neither is recorded.
- **Codex:** `/subagents` for the helpers, and `/hooks` to check that PixelRiver's hooks are trusted.
- **Copilot:** `/tasks` (helpers and shell commands), `/env` (are PixelRiver's skills, hooks and plugin loaded?),
  `/subagents` (helpers' models and effort) and `/limits set max-ai-credits <n>`.

## 8. Useful commands

Run these inside a game folder. In your own terminal, type them in the long form shown at the top of this guide.
`pixelriver <command> --help` explains any of them, `pixelriver --help` lists them, one line each, and
`pixelriver --help --all` lists every form of every command.

| Command | What it does |
|---|---|
| `pixelriver turn` / `turn wait` | What waits on you in this game, one row each (a round to mark, a pick, the Play window's question, a key or approval page, a look that stopped getting closer), with how long ago it was asked, and how many of your wiki edit requests wait (and any you took back just as your agent picked them up, or whose saved file no longer reads); `turn wait` is what your agent runs to hear your answer, whichever it is |
| `pixelriver home` (`--no-browser`, `--new-link`) / `home stop` | Open this game's Home page in your browser and print its link: what waits on you, the game now (the look you picked beside the newest capture, labelled with the round or playtest that made it and its day, and a line when the game has changed since; the milestone in work, a button that starts Play) and what happened so far. While its tab is open the link is the plain address `http://127.0.0.1:<port>/`; `--new-link` starts a new one and older tabs say so; `home stop` stops it |
| `pixelriver status` (`--line`, `--tasklist --json`, `--json`) | Where the game stands: stage, plan, current milestone, time budget, wiki health and the last critic round (more below the table) |
| `pixelriver lease` (`take`, `release`) | Which session drives the build; `take` moves it to the session you are talking to |
| `pixelriver budget` | Minutes used and left, and the phase the build is in |
| `pixelriver capabilities --host` | The host line from step 4 |
| `pixelriver host setup --ultracode` | Shows what it would write for a hands-off showcase build; `--yes` writes it |
| `pixelriver milestone close M<n> --playable "…"` | Closes a milestone once its tasks are done, a production playtest is newer than the code (under a 2-hour budget none is needed: one runs at the start of Finishing) and, when the game has target images, its Game Targets are written and the milestone's targets scored (a time-budget build only needs the list), and the asset pipeline (bake-offs, generated models) has started; a 3D (WebGL) game also needs a green `pixelriver perf hitch`; a game with the playtest kit closes M1 only once it declares something to the PixelRiver Editor (knobs, entity types, readouts or labelled test actions); it lints the wiki and prints each lint error in full (page, rule and message), the warnings as a count. A `--playable` that says nothing the player can do ("see plan", "done", "TODO") is refused |
| `pixelriver agent start <name>…` / `agent done <name>…` / `agent done --track <t>` | Records background helpers (on Claude Code the hooks record them by themselves), their track, notes file and time box |
| `pixelriver playtest .` | Builds, plays headless and saves screenshots plus a report; on a machine with a GPU one more session runs there at the same time and is compared with them (its frame is saved as `gpu-shot-1.png` in the run folder). It waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs: a scenario gate, a critic packet, a target check's game run, `perf hitch`, `perf probe`, a sweep, a scene packet, `scene variants` or `scene fit`, the bake-off close-ups, `hold check`, `rig check` or `feel check --run` |
| `pixelriver scenario run --quick --commit -m "…"` | The quick gate between milestone closes: sizes the change against HEAD, runs the scenarios it can reach plus the smoke set, and commits only when they pass (more below the table); it waits for the game's other browser runs as the commit gate does |
| `pixelriver scenario run --changed --commit -m "…"` | The commit gate: runs the game's scenarios (the ones the change affects and what is owed, plus a smoke set; all of them at Finishing) and commits only when they pass (more below the table); before it runs it waits (up to 15 minutes, then refuses with `browser-busy`) while a critic packet, a playtest, a target check's game run, `perf hitch`, `perf probe`, a sweep, a scene packet, `scene variants` or `scene fit`, the bake-off close-ups, `hold check`, `rig check` or `feel check --run` of the game runs |
| `pixelriver scenario run --changed --track <t> --commit -m "…"` | The per-track commit: gates only the staged tree, from a snapshot under `.pixelriver/snapshots` (other helpers' unstaged edits are not in it), and commits exactly that tree on top of whatever HEAD is then, never undoing a commit that landed meanwhile; one checkout of the tracked files per new staged tree; it waits for the game's other browser runs as the commit gate does |
| `pixelriver sweep <script.json> --seeds 1-10` | Runs a bot through the game once per seed and reports the win rate; it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs, and a gate or capture started meanwhile waits for it |
| `pixelriver critic packet --round N` | The capture set for a critic round. It takes minutes, so your agent runs it in the background; it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs (a scenario gate, a playtest, another packet, a target check's game run, `perf hitch`, `perf probe`, a sweep, a scene packet, `scene variants` or `scene fit`, the bake-off close-ups, `hold check`, `rig check` or `feel check --run`), and each of them waits for it in turn |
| `pixelriver critic scores` / `critic record` | The scores of a critic round; how it ran (workflow, subagents or one agent), taking a flag left out from the game's records when they say it, and naming every flag still missing at once |
| `pixelriver review packet` / `review log` | The built-in correctness review; after a review workflow, `review log --round N --from <the workflow's output file>` checks its result and records it |
| `pixelriver audit ready` | Before the done audit: the blockers PixelRiver already knows, such as a production playtest or `--prod` behaviour run that is missing, started before the last game change or short of a `--sizes auto` size, and the runs of the current code the auditor reads instead of running its own |
| `pixelriver audit receipts` | Every shipped file with a provenance record or a receipt, one line each: whether it is still the file its recipe run shipped (or was made from it by recorded steps, or was changed since), whether its run's receipt verifies and its run is finished, the run and recipe, who approved it (you, a stand-in or the agent), whether that was this file and whether you set the result aside after, and each step's provider and licence; hand work, files made before receipts and receipts not on this machine are listed as such. Then, under no record, the asset files in `public/`, `src/` and `assets/` that no run, receipt or record names, each with the `pixelriver made` line that records it, and a file moved by hand from where its record says, with the `pixelriver provenance move` that carries the record over (`pixelriver audit ready` makes both a blocker). Read-only; on a clone it reads the committed receipts |
| `pixelriver made <file>… --tool <name> --what "<words>"` (`--from <file>`, `--by agent\|person`) | Records files made where PixelRiver could not see the work (a desktop app or its MCP, your agent's own image tool, a script, by hand): a receipt of that hand step (who, the tool, what was done, the files it was made from and the files made, each with its fingerprint) and a provenance record of each file, so `pixelriver library`, the Workshop and `pixelriver recipe capture` read it. A `--tool` that is a capability on a provider card (`blender.mcp`) records that card's licence; other words leave the licence not known. Refused for a file outside the game, one already recorded, or no `--tool` or `--what`. `pixelriver run --app` and `run --with` (`--what "<words>"`) record the media their program wrote into `public/`, `src/` and `assets/` as appeared while it ran, and a later `pixelriver made` of that file takes the record's place with what the worker says it did |
| `pixelriver made <file or folder>… --brought` (`--what "<words>"`) | Records files that were in the game before PixelRiver tracked them (a folder: every media file under it that nothing records): who made them and their licence stay not known, so `pixelriver services licenses` asks you to check them before shipping |
| `pixelriver styles list` / `styles show <id>` / `styles guess <picture>` / `styles use <id>` / `styles browse` | The style atlas: every art style, how PixelRiver makes it and whether you can make it now (more below the table) |
| `pixelriver targets review` / `targets show` | Adds a round of images or any other content to the look review in the game's Home page (your agent runs it when it wants your eye on something); the latest review (rounds, items, your checks and X's) |
| `pixelriver targets lock` / `targets list` / `targets check` | Locks the chosen images (a lead may also be a self-contained SVG drawn in code: once the game's Chromium is installed, the lock draws it into `<file>.svg.png` with Playwright's Chromium and locks that, so a game with no image key gets a locked target too); the Game Targets list; where Game Targets stand (scores, the aim, what is left) |
| `pixelriver targets link` | Links every target a plan task cites (`(GT-chars-01)` in its line) to that task in one call, or the links a map file names; says which accepted targets still have no task |
| `pixelriver targets packet` / `targets score` | A target check: the packet for fresh scorers (`/pixelriver:target-check` on Claude Code), then their scores recorded (`targets score` reads a JSON list of scores or the target-check workflow's output file); when it runs the game for captures it first waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs, and reuses that run's captures when they are newer than HEAD |
| `pixelriver scene set <scene>` / `scene regions <scene>` | Starts a scene review on a locked target image (the script and shot that frame it, its own stop rule in your words); names the parts that matter and measures each against the target at matched scale: brightness percentiles, colour, detail and a 0-100 closeness, with crop pairs; `scene set --captures` adds close-up scripts; `scene regions --hero <region> --techniques "…"` makes a region a hero element (water, fire, smoke: its target scores are capped at 4 while a technique is absent and 7 while one is partial), and `pixelriver targets set <id> --region <region>` links a Game Target to it |
| `pixelriver scene record <scene> <review.json>` (or a `scene packet` folder, or `--import <folder>`) / `scene gaps` / `scene status` | Records a scene review round (the 15 lens scores, the gaps, the renderer) in `pixelriver/targets/scenes.json`, rewrites the scene's wiki page and says whether the stop rule you set is met (with none set, it says so) (more below the table) |
| `pixelriver scene packet <scene>` | Builds a review round for fresh reviewers: captures on a frozen build, crop pairs, close-ups of characters, held items and hero elements (water, fire, smoke), one brief per discipline group and a workflow that runs them; `pixelriver scene record <scene> <packet>` then records the round and a Game Targets pass. It waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs |
| `pixelriver scene page [--png]` | Your look-progress page: the target beside each round's capture, scores per discipline over rounds, how close each part is, the open gaps; `--png` makes an image of it (with `--no-browser` too, it starts no page server) |
| `pixelriver scene regions <scene> --since <previous capture>` | Before a look wave's commit: checks the whole frame (a grid, the named parts, the HUD) against the previous capture and the target, flags any part that moved away from the target (or a HUD colour off it), and fails until each is fixed or accepted with a reason |
| `pixelriver scene open <scene> --kind <kind>` / `scene scope` / `scene note` | Opens a scoped expert pass for one new level, area, feature, asset family, character, boss, screen or effect at any point in the build: the record, one plan task under its milestone, the experts its kind needs and a short interview (more below the table) |
| `pixelriver scene show <scene>` / `scene assets` / `scene close` | Where a pass stands (lead, targets with their regions, the asset plan, framing, reviews, scores) and the one next step (a scene round from its packet, over the lenses its kind and its own targets need, scores the pass's targets); the asset plan (reuse, one method, or a bake-off) recorded before building; closing it once its aim is met, once its stop rule is met and you say move on, or on your call |
| `pixelriver targets add --scene <scene>` / `targets list --scene` / `targets check --scene` / `targets set --subject <scene> --region <part>` | A pass's own Game Targets, each tied to a named part of its target image, so every measurement of that part names the targets it carries; `targets set` links an existing target to a scene and a part (or the whole frame) |
| `pixelriver scene variants <scene> --hide "<object>"` / `--bisect <part> [--shots <n>]` | For three.js games: hides objects of the scene and measures the frame again in one load, or halves the scene, following what brings a part of the frame closer to its lead (more below the table); it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs |
| `pixelriver scene variants <scene> --knob <name>=<a>,<b>` | Tries tuning values side by side: every combination of the values of the game's tuning knobs, rendered in one load of the scene at its target framing and ranked by how close each comes to the target (overall and per named part), with a sheet; a value that changes nothing on screen at that framing is reported as no visible change (check its wiring), never ranked; it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs |
| `pixelriver scene fit <scene> --config <fit.json>` / `scene fit <scene> --apply <proposal.json>` | Fits up to four tuning knobs to the target for you: on a frozen build it searches their values toward the target image, keeps a change only when it beats the measured noise and leaves no named part worse, checks the winner on shots it was not fitted to and puts every knob back. It waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs. It edits nothing in your game and writes a proposal with a sheet (target, before, after); applying it is a second command, with no browser and no wait, that refuses when anything it was measured on has changed (more below the table) |
| `pixelriver wave start "<2-4 items>"` / `wave check` / `wave keep` / `wave revert` / `wave cadence` | Your short look waves: records a wave of 2-4 items and the capture it starts from; checks the new capture against it part by part; commits it through the scenario gate (more below the table) |
| `pixelriver wiki append <page> --section "<heading>" --text "…"` | Adds text under a section of a wiki page (making the section when it is missing; `--replace` puts it in place of the section's own text, a placeholder such as "Not grown yet") and keeps the page's line endings, so edits on Windows pages never miss or mix line endings |
| `pixelriver play` | Opens the playtest window (or ask your agent "let me playtest"): you play the game, windowed or full screen (F4), and press F2 to snap the screen, mark it up, name the note and add points (more below the table) |
| `pixelriver play --checkpoint core-loop` | The playtest window opens on a fight or loop the agent wants you to judge, with a card at the top of Notes (Fun / Partly / Not yet, and your words); the Controller chip in the top bar shows what the browser sees of your controller and runs a 20-second button check |
| `pixelriver editor` / `editor knobs <file>` | What your game lets you tune and place in the playtest window's Tweaks tab (its knobs, the kinds of things on the stage and their menus, readouts, buttons) and what it still lacks; `editor knobs` turns a file of plain tuning values into live knobs you change while you play (a dry run first, `--write` applies it) |
| `pixelriver wiki verdict "…" --on <area> --verdict <accepted, rejected or mixed>` | Records your verdict on an area word for word; two rejections of one area make the agent rethink it instead of tuning it |
| `pixelriver feel init --preset <genre>` / `feel check` | Writes the feel contract (the core loop as numbers) / checks it against what the scenarios measured, how the game moves included (jump height, response, stopping, camera settling: motion rows over signals your game declares, defined in `pixelriver/motion.json`); a rate of 0 that would pass, or a count of 0 under a ceiling, is unmeasured unless the row names its scenarios and a stored run shows the game emits the event (so name scenarios whose play reaches it), and a changed target shows what it was ("set by agent" in a hands-off build); `feel check --run` runs the scenarios first, once no other browser run of the game is running (it waits up to 15 minutes, then refuses with `browser-busy`; an unknown scenario name, a game with no scenarios or a Babylon Lite game is refused at once, before that wait) |
| `pixelriver gates` | What bulk art waits for: your core-loop verdict, and an accepted representative model for 3D families; with no art trial recorded, it says "art trial: none needed (drawn in code)" once art/direction.md's Art trial says "n/a: drawn in code …" or every `--family` given is drawn in code |
| `pixelriver perf probe` | A 20-second check of a slow scene on the GPU: frame times, spikes, draw calls, render sizes and the likely top cost; it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs, so its frame times are never that run's stalls |
| `pixelriver perf hitch` | Loading and hitches as a player meets them: a fresh browser on the GPU, the title, Play to playable and each heavy event (first time and again) against time budgets, with the cause of every freeze (a light added or removed, a shader never warmed), in the game's engine's words; a `kit frames:` line says which game step or paint took a long frame and what fired in it (the playtest kit's own record); it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs, so its frame times are never that run's stalls |
| `pixelriver rig check` | A three.js game's animated characters measured while it runs: limbs twisted past their joints, knees or elbows bent backwards, a pose off its animation clip, feet sliding while planted, with lit and grey close-ups of each flagged one (`.pixelriver/rig/`); `--anim <id>` also reads the character's animation states from the kit's `three-anim.js` (a state never entered fails it, a finding names its state, and the feet of a character that is down are not graded); it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs |
| `pixelriver hold check` | A held object (a gun, a torch) against the hand holding it while the character aims: grip to palm, palm against grip, the muzzle line, the support hand and hands sunk into the object, graded with a fix per miss and a close-up per angle (`.pixelriver/holds/`); it waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs |
| `pixelriver model mark <file.glb> --from-estimate` | Writes the grip and muzzle markers a held model lacks into its file, where the game and `pixelriver hold check` find them (`--scale <k>` also makes it real size, once: a file it scaled is refused again unless `--force`); only the file's JSON changes, the original is kept in `.pixelriver/retired/` and the step goes into the model's provenance record; `--height <m> --ground` fits any model to a standing height with its lowest point on the ground, the same way |
| `pixelriver model pack <a.glb> <b.glb> --out <c.glb> --names idle,walk,run --in-place` / `model states <c.glb> --clips <c.clips.json> --out <c.anim.json>` | Packs the clips of files that share one skeleton into one model, each clip named by what it is for (`-` leaves one out, such as a rest pose), with each clip's ground speed measured before the travel of each clip that loops is taken out (a death or a turn keeps its own; written beside it as `<c>.clips.json`, with the model's height; `--height <m> --ground` fits it first) / drafts the character's animation states from those roles and speeds, which the playtest kit's `three-anim.js` plays; `pixelriver model check <c.glb>` then checks the states file against the model's clips and speeds, and `--faces <n>` against a face budget |
| `pixelriver model shot <file.glb> --out <picture.png>` | One picture of a model from four sides (front, right, back, left) on a ground with metre marks beside a 1.8 m bar, under even room light, drawn in a headless browser with nothing from the game and nothing from the network; a rigged model stands in its rest pose (`--clip <name> --at <seconds>` poses it), `--size 1600x640` sets the picture's size, and a receipt records it; beside it a three-quarter view from above, a close view of a small model (one under a third of that view's height) beside a stick ticked in centimetres, and each clip as a strip of six poses across its length |
| `pixelriver pixel subject <picture.png>` | Checks a concept picture before a 3D model is paid for: one subject, on a transparent or flat ground, clear of the picture's edge |
| `pixelriver library` (`<folder>`, `--kind image`, `--no-receipt`) / `receipt show <asset path>` / `receipt verify` | Everything the game has had made, one line per asset: in the game, a draft, retired or missing, and how often it was made, when last, by which command and provider and in which run, from its receipts (the record PixelRiver keeps each time a command makes or changes an asset); a recipe run's shipped result is listed with the recipe and the provider that made it, never its takes; a file derived with `provenance derive` has the receipt of its source; an asset recorded without a receipt, recorded by hand or made before receipts says which, and one whose receipt was made on another machine says so. `receipt show` gives one receipt in full (every option value, each file's hash and facts, the provider's job id; a recipe run step by step, with its picks and who approved); `receipt verify` checks every receipt and the receipt each provenance record names, and exits 1 when one changed or a record cannot be read |
| `pixelriver recipe list` (`--makes <kind>`) / `recipe show <id>` (`--preset <name>`) / `recipe check <id> --dry-run` / `recipe types` / `recipe copy <id>` (`--as <new id>`, `--to home`) | The recipes there are (shipped: `sprite`, `animated-sprite`, `object-3d`, `character-3d`, `animal-3d` and `custom`, one asset your agent makes with any tool, naming each step it took with `recipe submit --how`; your own in `~/.pixelriver/recipes/`; the game's own), each with what it makes (`--makes image`: only those that make images), where it comes from and what it takes the place of, and whether a run of it was ever approved in this game; one recipe as a strip of stages you can read before anything is spent (what each step runs, which can spend, which way of doing a step would run here and what the others lack, what you can change); the most a run of it can spend, a Meshy or Tripo step in that provider's credits, with your balance there (priced once every step has a way that is ready here); every step type a recipe can name, with its inputs, options, outputs and whether this version runs it; a copy in the game's `pixelriver/recipes/` to change, or with `--to home` in your own recipes, for every game |
| `pixelriver recipe run <id> --input <name>=<value>…` (`--name "…"`, `--preset`, `--trial` or `--production`, `--out <result>=<path>`, `--from <step> --bring <input>=<file>`) / `recipe status` / `recipe advance <run>` | Runs a recipe: it says first which way each step runs and why (`--variant <step>=<id>` asks for one; else the preset's, else the first that can run here) and the most it can spend, and a run that can spend says whether it is a trial or production (production waits for your core-loop verdict, `pixelriver gates`, and a 3D model's for its aspect's accepted art trial, `--aspect`); a run that would reach a step this version cannot run, or a step nothing can run here (a missing key: `pixelriver keys add <provider>`; the refusal names what runs now: no preset, another preset, or the `--variant`s for every step in the way), is refused before anything is made, and so is a value the provider would refuse (a clip role it lacks, a face count outside its range). `--name` says what the run makes, as rows, Home, `recipe status` and the Library show it (by default the name of its `--out` file, else the brief's first words); `--from` starts at a step, with the file it needs brought (`--bring`); a step listed before it runs only when a step that runs reads it. Its steps run in a process of their own and the command returns when the run waits on something. `recipe status` says where each open run stands, each step in words; `recipe advance` carries a run on. A paid call that may have been billed is never sent again by itself: in an attended build your agent tells you and sends it again (`--resend <step>`) only on your yes; in a hands-off or unattended build it may resend as your stand-in, and says so in its report. A provider job (Meshy, Tripo) is logged before it is polled, so a run that stopped collects it on the next `recipe advance` and never pays for it twice; one whose answer was lost is collected by its id (`--attach <step>=<job id>`), and `recipe status` says each job and until when its result is kept |
| `pixelriver recipe pick <run> <step> <take>` / `recipe approve <run>` / `recipe set-aside <run> --why "…"` (`--by person`) | Your pick or your approval when you give it in chat: your agent records it with your words (`--by person`); in Home the page records it itself. An approved result is copied into the game with its provenance record, and the run's receipt is written to `pixelriver/receipts/`, for your agent or you to commit with the file. To set aside a result already shipped, tell your agent: it relays your words (`recipe set-aside <run> --by person`) and redoes it as a fork |
| `pixelriver recipe requests` (`--all`) / `recipe requests wait` / `recipe requests reply <n> --status …` | Your run requests from the Workshop in Home, each with its state (sent, seen, asked, running, done, declined, withdrawn); what your agent runs to hear them alone (`pixelriver turn wait` hands them over with the rest); its answer, which you see in the Workshop. A request never runs or spends anything by itself |
| `pixelriver recipe fork <run> --at <step>` (`--set <step>.<option>=<value>`, `--input <name>=<value>`, `--name "…"`) / `recipe cancel <run> --why "…"` | A new run from any step of an old one, open or finished, with changed options: what came before is reused and never paid again (a check that did not pass there runs again), and the old run is not touched (an input a reused painting only took into its prompt may change: the fork says the painting was made for the old value); ends a run |
| `pixelriver sprite place <sprite.png> --out <png>` (`--frames <sheet.json>`) | A sprite at game scale on the newest playtest capture (else a plain ground, and the picture says so): a picture to review, not the running game; with `--frames`, the sheet's clip, one cell a frame, with its frame data so the review plays it at its frame times |
| `pixelriver recipe capture <asset>` (`--as <id>`) | Drafts a recipe in `pixelriver/recipes/<id>/` from the steps that made an asset by hand, read from their receipts (`pixelriver made` work too), or from a run of the `custom` recipe (one agent step quoting the steps its agent named); it prints the draft and the edit that makes it reusable |
| `pixelriver wiki tried "…" --result "…"` | Records a fix that was tried and didn't work, so a resumed session doesn't try it again |
| `pixelriver guide` / `guide <name>` | Lists the guides PixelRiver ships with (the references its skills read), or prints one by name, such as `pixel-studio` or `recipes/moody-pixel` (`--section "…"`: one section); helper agents read them this way. A skill's name (such as `pixelriver-wiki`) gets how to load that skill and its references instead |
| `pixelriver feedback export` | Writes a bundle of how the session went (requests, verdicts, gate runs, spend) for you to read and share if you want; it sends nothing |
| `pixelriver wiki lint` / `wiki gate` | Checks the game wiki, including pages that disagree with the code; `gate` shows only the process rules. During a build `pixelriver milestone close` lints; outside one, the agent runs it once at the end of a change. At Finishing it fails an Art trial or Target match section still at its template line (fill it in, or write "n/a: <reason>") and a feel row that names no knob in the code, unless the row says "not in code: <why>" (in an onboarded game both are warnings) |
| `pixelriver wiki request "…" --task "…"` | Plans a request you made during the build |
| `pixelriver wiki edits` / `wiki edits wait` / `wiki edits reply <n> --status …` | Your edit requests from the wiki in Home: the list with each one's status; what your agent runs to hear them alone (`pixelriver turn wait` hands them over with the rest); its answer, which you see on the page |
| `pixelriver wiki open [<page>]` (`--no-browser`) | Opens a wiki page in Home in your browser, starting Home when no tab of it is open, and prints its link (your agent ends a message with it to show you a page); while a Home tab is open it only prints the address, and `--no-browser` only prints the link |
| `pixelriver wiki decision "…" --why "…"` / `wiki unfiled` | Files a decision with your words (once: the same words again are refused, `--update` rewrites the page); your decisions and bake-off picks the wiki does not hold yet, each with the command that files it |
| `pixelriver bakeoff drop <aspect> --why "…"` | Closes a bake-off that was given up without a pick |
| `pixelriver bakeoff closeups <aspect>` (`--rejudge`) | For 3D models: renders each candidate in the game's look at the size it is seen, beside the target's crop, and puts that first in what the judge sees (a review of a 3D bake-off makes them itself); `--rejudge` judges again with them; a tie that survives gets you one page with every candidate side by side and the judge's one-line recommendation; their browser waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs, and a `--script` with no screenshot step of the shot's name is refused at once, before that wait |
| `pixelriver wiki owners <file>` / `wiki brief <area>` | The wiki pages that own a file; a brief for a helper agent |
| `pixelriver wiki learn "…"` / `wiki inbox` | Adds a learning; lists what helpers reported back |
| `pixelriver learnings list` / `harvest` / `export` | Learnings from your other games; copy this game's; export them all |
| `pixelriver audio levels` / `audio coverage` | Loudness per sound file (needs ffmpeg); which sounds the playtests played |
| `pixelriver listen <clip> --prompt "…"` | An audio model checks a sound (paid, needs an audio-understanding key) |
| `pixelriver fl write <song.json>` / `fl render` / `fl check` | With FL Studio installed: writes a song as a real FL project from FL's own presets, renders it with FL, and measures each channel alone to set its level (`fl presets` lists the sounds) |
| `pixelriver zoom <picture>` / `--match <capture>` | Enlarges part of an image (PNG; a JPEG, WebP or GIF through Playwright's Chromium) to check pixel art; with `--match`, crops a target at a capture's framing and size |
| `pixelriver diff <a.png> <b.png>` | Lays two or more frames of one size side by side with a difference tile and the share of the frame that changes: flicker, a bob or a flash two stills cannot show apart |
| `pixelriver pixel add` / `pixel stats <picture>` | Copies the pixel kit (finished pixel art drawn in code: palette ramps, the sprite finish, ordered dither, glows, fog, whole frames) into the game's `tools/pixel-kit/`, started in the game's dither style; `pixel stats` measures a picture (more below the table) |
| `pixelriver pixel sample <picture> --at <name>=x,y` | Reads the mean colour of named points (`--at`) or areas (`--rect`) of a picture as hex codes: the palette taken from a target picture, or a drawn colour checked in a capture |
| `pixelriver image --prompt-file <f>` / `image --batch <manifest>` | Makes an image from a prompt file, or a batch of images. The `--out` extension picks the format: PNG, WebP, JPEG, an animated GIF (`--frames`, `--frame-ms`) or SVG; `--markup <layer.png>` marks where an edit goes (OpenAI key only) |
| `pixelriver sprite frames <in.gif, strip.png or frame.png…> --out <sheet.png>` (`--count N`, `--size WxH`) | Turns an animated GIF, one strip of poses or several frames into a sprite sheet PNG and its frame data (each frame's size and time, the loop, the ground point); with `--size` it cleans an image model's frames to the frame size on one pixel grid and stands them on one ground |
| `pixelriver sprite check <sheet.png> --frames <sheet.json>` / `sprite scale <in.png> --out <png> --by N` | Checks a clip: its frame count and size, empty or cut frames, the body drifting, a hitch at the loop; enlarges a sprite by a whole number, every pixel a block (`--size WxH`, `--at-least N`) |
| `pixelriver statusline` / `statusline setup --yes` | The progress line for a status line; `setup` adds it to the game's Claude Code settings (above) |
| `pixelriver services licenses` (`--write`) | Preview the game's credits and check shipped assets for commercial clearance. With `--write`, update `CREDITS.md` and copy the available OFL and Apache licenses for recorded npm fonts into `public/licenses/`. |
| `pixelriver services spend` | Paid calls and their cost for this game; for a credit account it also shows what was spent elsewhere ("Other (outside this project)") |

**More on the long rows:**
- `pixelriver status`:
  - Its Looks lane reads the newer of the last critic round and the newest scene round. Its Owner lane counts the play
    reports you relayed when no checkpoint verdict exists yet.
  - It names the session that drives the build, and the bake-off ties waiting on you and for how long.
  - While helpers are out in a track other than look, it shows the tracks readiness line (which track is all in and the
    files to stage).
  - A `Kit:` line says when the game's playtest kit lacks files this PixelRiver brings (`pixelriver kit add` updates it).
- `pixelriver scenario run --quick --commit -m "…"`:
  - It sizes the change against HEAD: a value tweak, new logic, or wide (a root config, a module added, moved or
    deleted, the playtest kit, many files).
  - It runs the scenarios it can reach by the functions their last green run recorded, plus the smoke set, one size
    each, within `--budget` seconds of scenario time (90 by default), and commits only when they pass.
  - Its first and last line give the change, the count, the outcome and what it left owed (`.pixelriver/gate/owed.json`,
    the `owed:` line of `pixelriver status`).
  - A wide change is refused (`quick-wide`) unless `--as tune|change` says otherwise. At Finishing it runs as
    `--changed`.
  - On the staged gate (`--staged`, `--track`, or helpers out) it sizes the staged tree it gates.
  - It pre-empts a running owed run (`--changed`: it stops after the scenarios it started, keeps what passed and exits 1
    with `gate-preempted`, pre-empted, not failed) and supersedes this session's older quick check.
  - Another session's quick check is waited for up to 120 s, and `--all` is never pre-empted.
- `pixelriver scenario run --changed --commit -m "…"`:
  - On a machine with a GPU, it refuses when a scenario frame goes blank on the GPU: a second browser replays the
    scenarios there and saves its frames in the run's `gpu/` folder. `PIXELRIVER_PLAYTEST_GPU=0` turns it off, for a
    broken GPU driver.
  - It fails a scenario in which 3 or more lit shaders are rebuilt mid-play for a light added or removed (the relink
    gate: a freeze on a player's GPU, caught on SwiftShader too).
  - It judges a `watch` that runs out by the expectation after it (filed "watch ran out", never as a game bug; an
    `until` step waits in wall time for a load).
  - At `--jobs` above 1 it reruns alone a scenario whose watch ran out, that passed its time cap or whose page load ran
    out of time under load, and lowers its default `--jobs` after such a run.
  - It reruns on a fresh page a scenario whose page the dev server reloaded under it (another agent's save).
  - It refuses `--all-tracked` when a tracked file was saved during the run (no scenario ran that edit), then prints the
    progress line.
  - While building it warns (at Finishing it refuses) when wiki pages that own the changed files were not updated,
    learnings are still empty from M2, or an `M<n>:` commit has open tasks. `--wiki-unchanged "<page>: <why>"` and
    `--no-learnings "<why>"` record why.
  - Each check is logged in `.pixelriver/gate/checks.jsonl`.
  - While helpers are out with unstaged edits it gates only the staged tree (as `--staged`). A `--track` other than look
    takes only its own helpers' files.
  - The snapshot is served with `.pixelriver/vite.snapshot.config.mjs` (the game's Vite config plus the project folder
    in `server.fs.allow`).
- `pixelriver styles`:
  - `styles show <id>` prints one style in full.
  - `styles guess <picture>` finds the styles closest to a picture of your own: measured into a shortlist and a
    comparison sheet in `.pixelriver/styles/`, a starting point. Your agent can put any styles, or a whole family, side
    by side with your picture with `--compare` or `--family`, then looks and chooses. `styles browse --suggest` shows you
    its choice, picked and marked, to keep or change.
  - `styles use <id>` sets the game's own style, recorded in `pixelriver/project.json` and on the art direction page
    (with how it was chosen and why). `styles show` with no id prints it, and Home and `pixelriver status` show it.
  - `styles browse` opens the Style Browser in the game's Home page, where you pick the look (your agent reads your
    picks with `styles picks`).
- `pixelriver scene record <scene> <review.json>`:
  - A review that scores Game Targets also records a Game Targets scene pass (never a point of the trend).
  - Once your answer to "move on?" is recorded (a scene close, a decision page, a log line) it says "stopped (decision
    <where>)" instead of asking again.
  - When the last rounds each gained under 0.2, a plateau section says why (a regression, the same build scored again, a
    method ceiling, a review loop or noise).
  - `scene gaps` gives the round's gaps as a helper brief, and `scene status` says where each scene stands.
- `pixelriver scene open <scene> --kind <kind>`:
  - The interview's answers come prefilled from your wiki. It asks you only what your control setting says, and its own
    answers are marked as assumptions in `pixelriver/sources/brief.md`.
  - Its framing script can place the cast with a stage step.
  - A game whose playtest kit copy is older than that step is told to update it (`pixelriver kit add`) before any browser
    starts, by `pixelriver playtest script`, `pixelriver scenario run`, `pixelriver scene packet` and `scene variants`.
- `pixelriver scene variants <scene> --hide "<object>"`:
  - It ends at the one object that blanks the part or does not belong there (a black square, a stray plane), or the
    objects that blank it only together (one added twice, also when the halving split them, they sit inside a group or
    each copy is in a different group).
  - What a camera or a light holds (a fade quad on the camera) is checked too.
  - A run out of its shots (48 by default) says what it did not check, with or without a find.
- `pixelriver scene fit <scene> --config <fit.json>`:
  - The file names the knobs (a range with its step, or up to 16 values), the scenes to fit, the scenes to check the
    result on and its limits; keep it with your targets, e.g. `pixelriver/targets/fits/<scene>.json`.
  - It waits (up to 15 minutes, then refuses with `browser-busy`) while another browser run of the game runs, and they
    wait for it; Ctrl+C during that wait ends it with nothing run. `--apply` starts no browser and never waits.
  - A bad `--config` file, a `--url` that is not http(s), a `--dir` that is not there or a Babylon Lite game is refused
    at once, before that wait.
  - With no scene to check on, or knobs that do not all save to the one JSON file it names, the run is exploratory: it
    shows what it found and nothing can be applied.
  - A closer number is evidence for a tuning change, not an accepted look: after applying, measure the scene and let its
    review round decide.
- `pixelriver wave start "<2-4 items>"`:
  - While helpers are still out, the files they are editing stay out of the wave's commit.
  - It prints one line for you (the items, kept or reverted, how each part moved, the gate, one capture) and "scene review
    due" once the waves since the last full review reach the scene's cadence (`wave cadence <n>`, default every 3).
  - A revert puts back only the files the wave changed and leaves the notes and records written meanwhile (the wiki, the
    targets) alone.
  - `pixelriver wave` alone shows the open wave against its 20-30 minute aim.
- `pixelriver play`:
  - Your agent picks up notes when it listens and replies in the window. Press "Reload with fixes" for its changes.
  - A Files tab shows the game's textures, sounds and 3D models (with a 3D viewer), each with a note button. Its Find box
    matches a file's name, folders and what it was made from ("player jump"); Loaded keeps what the game has fetched;
    and in Edit mode, an object whose file the game declares has "Show in Files" on its card.
  - Mute in the tools row silences the game in the window only (never your computer's volume) and stays muted across
    reloads; a game that declares its own mute to the playtest kit follows it both ways (the starters do).
  - The PixelRiver Editor (its tabs in the side panel, and Edit mode, F8) is a live editor for whatever the game declares
    with the playtest kit: knobs to tune while you play, things to select and move with Move, Rotate and Scale gizmos (Q
    W E R T as in Unreal and Maya, grid and snapping), readouts, buttons and panels, with pins and hiding in the side
    panel.
  - A click on a thing in Edit mode opens its menu (where it shows is your choice in the window;
    `pixelriver project set play.objectMenu=<auto|game|panel|both>` sets the game's default). Keep changes saves your
    changes to the game's JSON files and tells the agent.
  - The game can also show controls on top of itself (in-game menus, a tweak menu on F10, its own Edit mode) and ship
    chosen parts as player features (a Settings menu, a level builder) with player saves.
  - `pixelriver play notes` lists your notes.
  - `pixelriver play wait` delivers notes and steering requests to the agent. For an editable object
    note, the agent can use `pixelriver play reply <n> --propose '{"speed":120}' --say "Try this pace"`
    with the object's actual field names. Omit `--status` on a proposal. You decide which edits to keep.
  - A note with a recording carries the input you gave the game since it loaded (keys, mouse and touch on the game, touch controls,
    gamepad, the game's menus; never what you type into a note or a text field), and the build you were playing is kept
    for it. `pixelriver play replay <n>` replays it in a fresh browser on that build and says whether the game ends up
    where you saw it; `--current` tries it on the game as it is now, and `pixelriver play export-replay <n> --name
    <scenario>` makes it a scenario candidate. A note says why it has no replay when it cannot have one. If the build
    refuses a recording, its replay receipt gives the reason without saving a final frame.
  - The window lets the game load and reach only its own files: a script, font or model from another address is blocked
    there (the window says so once, and the agent gets the address with your next note).
- `pixelriver pixel stats <picture>`:
  - It measures how much of a frame is ordered dither, where it sits (the edges against the middle) and how its edges
    hold up, against its style's band where it has one (moody-pixel's bands, at most 2% for a no-dither pixel style;
    otherwise information).
  - It measures how dark the frame runs, where the dark sits and how many colours it holds, against its style's value
    key.
  - `--height auto` brings a pixel target frame or your own pixel picture back to its art pixels. `--palette
    art/direction.md` measures a generated target as the game's grid and colours would draw it. `--item
    <name>=<x,y,w,h>` reads a named part against its own band and says how far its lightness (L*) sits from a ring
    around it, with the share of its pixels 20 or more apart: a gameplay object needs 20. `--map` writes the dither map.
  - It prints the frame's RMS contrast and its L* spread (darkest to lightest tenth), so a frame drawn all in one band
    shows as a number.
  - It also prints the share of strong colour and of each reserved accent on `art/direction.md`, so an accent lost under
    a wash shows as a number.

## Troubleshooting

- **"pixelriver is not recognized":** type the long form shown at the top of this guide. Inside Claude Code, Codex and
  Copilot, the agent handles this by itself.
- **"PixelRiver cannot run: Node … is older than 24" (or "… is too old"):** the host starts PixelRiver with the first
  `node` on its own PATH, and that one is too old. The message names its version and path. The host's Node can differ
  from your terminal's, so `node --version` in your terminal may look fine: the path in the message is the Node the
  host found. Install Node 24 or newer from https://nodejs.org, make it the first `node` on PATH where you start
  Claude Code, Codex or Copilot (`node --version` there), and start a new session.
- **Codex: no PixelRiver line at session start, or "no PixelRiver hook has run here":** open `/hooks` and trust PixelRiver's hooks
  (after a PixelRiver update, any PixelRiver entry shown as untrusted).
- **Codex: `$pixelriver` doesn't start PixelRiver:** type `$pixelriver:pixelriver`, or pick PixelRiver from the `$` popup.
- **Copilot: no PixelRiver skills:** run `copilot skill list` (after `copilot plugin install`), or `/env` in a session.
  Install through `copilot plugin install`, not by copying skills. A `--plugin-dir` copy shows its skills only inside
  the session.
- **`'tsc' is not recognized` when you run `npm run build`:** in the game folder, run `npm install -D typescript`.
- **"running scripts is disabled on this system" for npm, npx, claude, codex or copilot in PowerShell:** you have
  three options:
  - use `npm.cmd`, `npx.cmd`, `claude.cmd`, `codex.cmd` or `copilot.cmd`;
  - run the commands from Command Prompt, in folders you trust;
  - if your organisation allows it, change the policy for your user with
    `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (this setting stays).
- **A key page doesn't open:** if the agent gives you a `keys add` command, run it in your own terminal (not inside
  Codex). If no page opens even then, add `--no-browser` and open the URL it prints yourself.
- **A playtest says Chromium is missing:** in that game's folder, run `pixelriver playtest install-browser`. It installs the
  build the game's own Playwright needs (a bare `npx` install may use another Playwright on the machine) and removes no
  build another game uses. If it says another install is running, wait for that one and retry.
- **Key checks or provider calls fail behind a proxy:** PixelRiver's own calls use Node's built-in fetch, which may not go
  through an HTTP(S) proxy. Try a network with direct HTTPS access, or open an issue on GitHub.

**Uninstall:** do these in order. The first two run PixelRiver's own commands, so do them while it is still installed.
1. **MCP servers.** If you connected any, remove them first, only for the host or hosts you connected them to:
   - **Claude Code:** in the game folder where you connected it, run
     `pixelriver services disconnect <id> --host claude --apply` in the long form (add the same `--scope` you connected
     with), or `claude mcp remove <name>`.
   - **Codex:** run `pixelriver services disconnect <id> --host codex --apply` in the long form, or
     `codex mcp remove <name>`.
2. **Keys.** For each name `pixelriver keys list` shows, run `pixelriver keys rm <name>` in the long form. Or delete the
   `pixelriver:<name>:…` entries under Windows Credential Manager > Generic Credentials (on macOS, the Keychain items
   with service "pixelriver"; on Linux, the Secret Service items with service "pixelriver").
3. **The plugin.** Remove it and its marketplace from each host:
   - **Claude Code:** `claude plugin uninstall pixelriver@pixelriver`, then
     `claude plugin marketplace remove pixelriver`. Remove the `statusLine` setting if you added it.
   - **Codex:** `codex plugin remove pixelriver@pixelriver`, then `codex plugin marketplace remove pixelriver`. Remove
     any settings from step 2b you added.
   - **Copilot:** `copilot plugin uninstall pixelriver@pixelriver`, then `copilot plugin marketplace remove pixelriver`.
     In VS Code, remove the folder from `chat.pluginLocations` if you added it.
4. **Local data.** In `~/.pixelriver`, delete what PixelRiver made:
   `bin`, `learnings`, `hosts`, `providers`, `pending`, `slots`, `key-use`, `logs`, `keys.json`, `approvals.json`,
   `projects.json`, `app-paths.json`, `credit-holds.json` and `stale.json` (`learnings` holds what your games taught
   PixelRiver, `hosts`
   any host cards you added), and `recipes` (your own recipes: keep it if you want them). Leave other files there alone. If you added `~/.pixelriver/bin` to your PATH, remove it.
5. **Chromium.** Playtest Chromium lives in `~/.cache/ms-playwright` on Linux, `~/Library/Caches/ms-playwright` on
   macOS and `%LOCALAPPDATA%\ms-playwright` on Windows. Delete it if nothing else uses it.
6. **Codex images.** If PixelRiver made images through Codex, delete `~/.codex/generated_images` if you don't
   need them.
7. **The plugin folder.** A zip install: finally, delete the folder you extracted
   (`C:\Tools\pixelriver-plugin-0.14.0` or `~/Tools/pixelriver-plugin-0.14.0`). An install from GitHub has no
   folder of yours to delete.

Questions and bug reports: open an issue at https://github.com/PixelRiverAI/PixelRiver/issues. The repository takes issues, not pull
requests. Licensing questions: licensing@pixelriver.ai.
