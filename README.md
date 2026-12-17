# PixelRiver

<p align="center"><img src="docs/img/readme-banner.webp" width="100%" alt="The PixelRiver logo beside the name PixelRiver in white blocks on a pixel-art river."></p>

PixelRiver is a plugin for AI coding agents that makes games with them: it interviews you, sets the look with target
images you pick, builds milestone by milestone, and playtests every build.

## Install (tell your agent)

Tell your agent "Install PixelRiver from https://github.com/PixelRiverAI/PixelRiver.git", or run the commands
yourself:

1. Check that `node --version` prints v24 or newer and that `git --version` works. PixelRiver needs Node.js 24 or newer
   and git; install them first if they are missing (Node.js from https://nodejs.org).
2. Run the two commands for your host, then do what the line under them says.

**Claude Code** (primary):

```bash
claude plugin marketplace add https://github.com/PixelRiverAI/PixelRiver.git
claude plugin install pixelriver@pixelriver
```

Restart Claude Code, or start a new session.

**Codex** (supported):

```bash
codex plugin marketplace add https://github.com/PixelRiverAI/PixelRiver.git
codex plugin add pixelriver@pixelriver
```

Start a new session, open `/hooks` and trust each PixelRiver entry: Codex runs a plugin's hooks only after you trust
them. The screen lists events, not plugins: open each event with entries to review; PixelRiver's entries run
`pixelriver.mjs" hook <event>` (`pixelriver.cmd` on Windows), 9 in all.

**GitHub Copilot CLI** (experimental):

```bash
copilot plugin marketplace add PixelRiverAI/PixelRiver
copilot plugin install pixelriver@pixelriver
```

Start a new session. No game has been built in a live Copilot session yet.

Install only through these plugin commands. Do not pass the URL to `plugin install`, and do not copy the skills
folders: skills on their own miss the CLI, the hooks and the agents.

## Start

Open an empty folder in your host, type `/pixelriver` and pick PixelRiver from the menu (in Codex, `$pixelriver`), or
say "Use PixelRiver to make a game". Add your pitch. PixelRiver asks a few questions, then builds. [Use](#use) gives
the exact command for each host.

## What it needs

- **A local agent host:** Claude Code (in a terminal, the desktop app or an IDE), Codex, or GitHub Copilot CLI.
  PixelRiver does not install in claude.ai chat or in Cowork. The Claude and Codex desktop apps share plugins with
  their CLIs, so install once in the CLI.
- **Node.js 24 or newer**, and **git** with your name and email set: PixelRiver commits each milestone.
- **Optional:** an OpenAI API key for target images and art (inside Codex, its own image tool works without one);
  ElevenLabs, Meshy or Tripo keys; Blender and ffmpeg.

The first session after the install creates `~/.pixelriver` (`%USERPROFILE%\.pixelriver` on Windows). PixelRiver
keeps its launcher and its own state there ([What PixelRiver runs and writes](#what-pixelriver-runs-and-writes)).

## Update

Each release is a new version on the repository's default branch. An installed copy keeps its version until you
update it:

- **Claude Code:** third-party marketplaces do not update on their own by default. Turn on auto-update for
  `pixelriver` under `/plugin`, Marketplaces, or run `claude plugin marketplace update pixelriver`, then
  `claude plugin update pixelriver@pixelriver`.
- **Codex:** run `codex plugin marketplace upgrade pixelriver`, then `codex plugin add pixelriver@pixelriver` again.
  In a new session, open `/hooks` and trust any PixelRiver entry shown as untrusted (only changed definitions ask
  again).
- **GitHub Copilot CLI:** run `copilot plugin marketplace update pixelriver`, then
  `copilot plugin update pixelriver@pixelriver`.

A host loads a plugin once per session. After an update, an open session's `pixelriver` commands run the newer CLI,
and its skills load at the next session start.

**Installed from a release zip before?** Remove that plugin and its marketplace first, as in [Uninstall](#uninstall)
step 2, then install as above. Your keys and `~/.pixelriver` stay.

## Uninstall

1. While PixelRiver is still installed, ask your agent to remove your keys (`pixelriver keys list`, then
   `pixelriver keys rm <name>` for each) and any MCP server it connected (`pixelriver services disconnect`).
2. Remove the plugin and its marketplace from each host:
   - **Claude Code:** `claude plugin uninstall pixelriver@pixelriver`, then
     `claude plugin marketplace remove pixelriver`.
   - **Codex:** `codex plugin remove pixelriver@pixelriver`, then `codex plugin marketplace remove pixelriver`.
   - **GitHub Copilot CLI:** `copilot plugin uninstall pixelriver@pixelriver`, then
     `copilot plugin marketplace remove pixelriver`.
3. Delete `~/.pixelriver`. If another Pixel River app keeps files there, delete only the ones
   [the guide](docs/guide.md) lists.

The [guide](docs/guide.md) also covers the zip install, the first game, costs and troubleshooting step by step.

## What it does

1. **An interview** turns a rough idea ("a cozy farming game but in space") into a design for the core loop,
   playtime, time budget, controls, art and sound.
2. **The look is yours to pick.** Browse styles, choose a mock screenshot of your game and mark the details
   you want to keep or change. Your agent uses these targets to plan and check the finished game.
3. **A game wiki** in the repository (`pixelriver/wiki/`) keeps design and decisions across sessions. Agents read the
   page that owns a file before they change it and write back what they learn.
4. **Starter projects** (Phaser, three.js, canvas, and Babylon.js Lite as a preview; Vite and TypeScript) come with
   screens, a Credits screen, audio, phone scaling, and keyboard, mouse, gamepad and touch input.
5. **Checks sized to each change.** `pixelriver playtest` plays the build in headless Chromium, committed scenarios
   gate every commit, and a dev-only playtest kit (`window.__playtest`) gives a fixed clock and seeded randomness.
6. **Reviews by fresh agents:** a correctness review, scored critic rounds on the production build, and a done audit
   by an agent that did not build the game. Where the host offers it, several run at once.
7. **Services:** outside APIs, local apps and local models (image, 3D, audio, text) used without the agent ever seeing
   a key, with licenses, spend and blind bake-offs tracked ([Services](#services)).

Open **Studio** (`pixelriver home`) to see the latest build and decisions waiting for you. Play the game
in **Editor** (`pixelriver play`) and open **[Workshop](#workshop)** to see how the agent made an asset.
Press Ctrl+K (⌘K on Mac) to jump between views. Connect is a separate local page for entering service keys.

**Plan a new game.** Tell your agent “Let’s build a game” in a new folder. Your agent opens
a guided interview in Studio. On your first visit, **Settings** opens so you can connect services
or continue without a key. Reopen it from the top bar to change generation preferences.

Start with your **Idea**. Answer three **Questions** one at a time. The **Clarity** meter
tracks how much of the brief you’ve covered. Choose **Ask me more** to keep going. Set how
the game plays in **Play**, browse the **Style** gallery, then choose the finish and first
playthrough length independently in **Quality & length**. Every game supports keyboard and
mouse, gamepad and touch, including the menus.

In **Style**, open **Have something else in mind?** above the gallery. Describe a look
or add up to three pictures you can share. **Create style with ImageGen** asks your
coding agent for a gameplay image and a short description. If your agent has stopped
listening, paste **Copy resume prompt** into its chat. Try **Generate another** to compare
looks. **Use this style** adds the main target and its description to your draft. This
needs a host with built-in ImageGen. It never uses a paid API key.

In **Art & Sound Direction**, describe the sound and pick the main gameplay screenshot.
Upload a reference, use an existing draft or request a paid OpenAI image with **Generate**.
Mark details to keep or change and try a variation. After you choose a frame, your agent
can suggest more targets, like the pilot, a rival ship or a boss. You choose which to create.
You can also skip images or ask your agent to draw a frame in code.

Click the sparkle beside a field for **AI fill**. Your coding agent uses the existing text
and game brief to suggest three options. Pick one, ask for more or keep your own words.
At any step, use **Agent chat** to talk through a choice or ask for edits. For example,
“Make this playable in three minutes and pick a camera.” Preview the changes or let your
agent apply them to the draft with **Auto-apply edits**. You can undo them.

Check your brief in **Review**. **Send to agent** asks for a design. The design review
shows your chosen gameplay image when available. Request changes or give the go-ahead
in your own words.

Prefer to stay in your coding agent? Choose **Studio → Settings → Interview mode → In agent**. The default,
**PixelRiver**, works across agent hosts. You can still open **New game** yourself, or export
a new idea from an existing game.

**Edit on the stage.** Click again to select an object behind another. Use **W** to move, **E** to
rotate and **R** to scale when the object supports those tools. The eye beside **Menu** hides the
selection card. Ctrl+B (⌘B on Mac) toggles the properties panel independently. For games with camera
controls, **Look around** explores the level temporarily and **Player camera** changes the view in play.

**Direct the next change.** Press F2 on a selected object and ask for a change. An agent can propose
editable values in Notes. Review the before and after, choose **Apply in game**, then **Undo** or
**Keep changes**. **Steer** sends a direction or a request to pause or resume development. Click the
build number to revisit an earlier version or build in the background while you keep playing.
In Studio or Workshop, the build number opens **Build history**. Compare saved versions side by
side, play one, restore it as a new copy or send your agent a direction for the current build.

<img src="docs/img/pixelriver-at-a-glance.svg" alt="Studio shows the build and decisions. Editor runs the game. Workshop lets you inspect and direct changes to assets. Your AI agent gets skills, the CLI, checks and recipes. Your game gets a starter, the playtest kit in development, a wiki and asset receipts. The style atlas and services support all three.">

## Workshop

**Point to the part you want changed.** Say a character’s tail looks wrong for one frame.
Select the character in Editor and choose **Open in Workshop**. Open the run animation, step through
the poses and turn on **Onion skin** to see the frames on either side. Pick the pose and send your
note with **Ask agent**. Workshop includes the character, clip, frame and timing.

<img src="docs/img/workshop-sprite.svg" alt="Frame 4 of the cat’s eight-frame run is selected and enlarged. The agent gets the Run clip, frame 4 of 8, 12 fps and the note “Raise the tail. Keep the timing.”">

**Trace how it was built.** In **Objects**, select a step in **History**. **Cast the turbine** shows
the **Tripo** model version and settings the agent used. Compare the 20,000-face limit with the
19,590 triangles in the mesh. Expand **Prompt** to read the exact request or **How to repeat** for
instructions. **Ask about this step** includes the selected step with your note.

<img src="docs/img/workshop-object.svg" alt="Cast the turbine used Tripo v3.1-20260211 for text to 3D with a 20,000-face limit, texture and PBR off. The output, tripo-turbine.glb, has 19,590 triangles. After the agent fits and animates the rotor, two stations share the model. The player requests 60 rpm for the second station alone.">

**Change just one instance.** Open the second turbine from Editor and propose a new **Powered speed**.
The agent gets the selected instance and the old and new values. To test the speed live, choose
**Return to Editor** and adjust it there. The game stays open while you review.

**Review a set.** Compare a character's idle, run and jump animations together. Mark each **Keep**
or **Revise**, then choose **Draft request**. **Suggest changes** offers editable ideas for the
selected view. Review the draft before sending it.

**See who uses an asset.** Open **Connections** on a tileset to see the levels that use it, the
placements your agent recorded and the steps to check. Choose one level under **Scope** to keep
the other maps intact. The agent gets that choice alongside the selected tile.

**Try both versions in play.** When your agent has wired two choices to an object, pause in Editor,
select the object and choose **Compare versions**. Press **A** and **B** to switch on the same frame.
Keep the revision as one undoable edit or cancel to restore the starting version.

**Give new art a reference.** Open a view in Workshop and choose **Use as style reference**.
Future briefs suggest matching examples. Select a suggestion to leave it out. Open a second sprite
and choose **Compare with pinned art** to check the colors, frame size and timing.

**Start from a reference.** In **Assets**, choose **Ask agent** and use **Link assets** to attach one
or more examples. The agent picks the steps and can offer choices in Workshop. Filter the timeline by
type or choose **Waiting for you** to review a result. For a pixel sprite, **Clean** shows the source
beside the pixel art. **Runs → Compare** puts two versions side by side. **Request a variation** links
the result so the agent can use its recipe receipt to repeat the work.

## Games made with PixelRiver

These four games were made with PixelRiver, each in a different style: detailed pixel art, neon vector, bright
illustration and a cozy diorama.

<table>
  <tr>
    <td align="center">
      <a href="https://hopinto.fun/games/halloween-vibe"><img src="docs/img/games/halloween-vibe.webp" width="320" height="180" alt="Pixel art of Wren the witch with her lantern beside carved pumpkins at night, a castle on the hill behind her, under the game's title."><br><b>Halloween Vibe</b></a>
      <br>A pixel-art platformer
    </td>
    <td align="center">
      <a href="https://hopinto.fun/games/clockwork-rush"><img src="docs/img/games/clockwork-rush.webp" width="320" height="180" alt="A glowing pendulum inside a neon clock face fires at a ring of cyan, green and magenta clockwork enemies."><br><b>Clockwork Rush</b></a>
      <br>A neon twin-stick shooter
    </td>
  </tr>
  <tr>
    <td align="center">
      <a href="https://hopinto.fun/games/gumdrop-galactic"><img src="docs/img/games/gumdrop-galactic.webp" width="320" height="180" alt="Pip the bunny fires jellybeans from a peppermint rocket at flying gummy bears in a pink sky, beside the game's title."><br><b>Gumdrop Galactic</b></a>
      <br>A candy shoot-'em-up
    </td>
    <td align="center">
      <a href="https://hopinto.fun/games/keitora"><img src="docs/img/games/keitora.webp" width="320" height="180" alt="A small yellow truck carries watermelons up a village road, past a vending stall and rice paddies, above the game's title."><br><b>Keitora: Michikusa Summer</b></a>
      <br>A cozy driving story
    </td>
  </tr>
</table>

All four can be played in the browser at https://hopinto.fun.

## Use

In an empty folder, start the game with one line for your host, followed by your pitch:

| Host | Type this |
|---|---|
| Claude Code | `/pixelriver:pixelriver <your pitch>` (a typed PixelRiver command is also your yes to multi-agent workflows) |
| Codex | `$pixelriver:pixelriver <your pitch>`, or pick PixelRiver from the `$` popup |
| GitHub Copilot CLI | `/pixelriver <your pitch>` (the other PixelRiver skills are `/pixelriver:<name>`) |
| Any host | `Use PixelRiver to make <your pitch>` |

Effort matters. Hands-off games built on Claude Code at xhigh effort with Ultracode used about 3.5-4.5% of a week of
usage each on Claude's Max 20x plan; smaller plans use more of the week. PixelRiver has no cost measurement on Codex or
Copilot. The guide's [effort and cost section](docs/guide.md#effort-time-and-cost) has the details.

A hands-off build ("don't ask me questions, make the choices yourself") keeps going until the done audit passes;
PixelRiver takes one only from your own words, and otherwise starts the build on your yes to the design it reads back. On
Claude Code an optional `/goal` keeps the session going, for example
`/goal pixelriver status shows stage done and the final note written, or the time budget has passed`.

PixelRiver detects the folder and picks the path:

| Folder | What happens |
|---|---|
| Blank, or only notes/images/docs | **New game**: guided Studio interview (or chat with your agent) → style round (when the look is open) → target images → wiki → milestone plan → build until the game matches what was agreed |
| Existing game code | **Onboard**: survey the project, run it, write the wiki from evidence, then suggest 3–5 ranked next steps |
| Already a PixelRiver project | **Resume**: do what you asked (wiki first), or summarize where things stand and propose the next step |

A new game, from the first line to done:

<img src="docs/img/how-a-game-gets-made.svg" alt="How a game gets made, in five steps: 1, your idea; 2, the interview and the look (a style round, then target images you pick, and you say who approves the art); 3, the plan, which you approve; 4, the build, milestone by milestone, with a quick check for each change and the full check at each milestone close, and the art made by recipe (takes, a pick, checks, an approval or a blind bake-off, a receipt), while you play the build, leave notes, pick takes and approve the art, or leave both to your agent; 5, the finish: critic rounds, a done audit by an agent that did not build the game, which reads the receipts, and the ship check. Done means seen working.">

While a game builds you see a task list mirrored from the plan (where the host has one), one line per finished
milestone with a screenshot (under a 2-hour budget only when a production playtest of the current code exists: those
closes run none), and the critic scores after each round. When something waits on you, the agent's message
ends with one bold link line; `pixelriver turn` lists what waits, and the status line and Studio say so too. On Claude
Code, `pixelriver statusline setup` offers PixelRiver's progress line for the status line (`--yes` adds it to the
game's `.claude/settings.json` after you agree); it also records each session's cost, which the final note adds up.

A recipe records the steps behind an asset, including your pick, checks and approval. A run keeps every take and
ships its result with a sealed receipt, and a fork starts a new run from any step without paying for the earlier
steps again. Here’s one run of the Sprite recipe.

<img src="docs/img/how-an-asset-gets-made.svg" alt="How an asset gets made: one run of the Sprite recipe, left to right. 1, takes: a provider paints three (the only step that can spend), or your agent draws one in code; 2, pick: you pick one, or your agent does when you leave picks to it; 3, clean: PixelRiver cleans the pick to its size in game pixels; 4, check: PixelRiver checks its size, its alpha and its colours, and a failed check waits for you; 5, place: PixelRiver shows it at game scale on a capture of the game. Then you approve it, or your agent does by the rule you set, and it goes into the game with a sealed receipt. A fork starts a new run from any step, here at Clean with new options, and the steps before it are never paid again. Every take is kept, and every run shows in Workshop.">

### Game folders

`pixelriver init` (run right after detection) writes two folders into the game:

- `pixelriver/`: **committed**. `project.json` and the wiki (`pixelriver/wiki/game.md` is the front door); later
  also the game's own recipes and the receipts behind its shipped files.
- `.pixelriver/`: **local only** (it ignores itself in git). Playtest captures, unchosen image drafts, image
  provenance, helper notes, your wiki edit requests, hook records, the commit gate's records and caches.

It also adds a short PixelRiver block to the game's `AGENTS.md` (and `CLAUDE.md` if one exists), so later sessions
keep using the wiki. The first `pixelriver init` in a project prints a three-line license note. New games get
`git init` and a commit at the end of each milestone, through the scenario gate; PixelRiver commits locally and never
pushes.

Between milestone closes, checks are sized to each change. A tweak you ask for is shown first, then committed through
the quick gate (`pixelriver scenario run --quick --commit`): the scenarios the change can reach plus a smoke set, one
size each, in about 90 seconds. What it leaves is owed until `pixelriver scenario run --changed` runs it in the
background. A wide change, a milestone close and Finishing take the full gate (`--all`).

### Shipped games

A production build holds no PixelRiver tooling: the playtest kit (`window.__playtest`) and the Babylon.js Lite
starter's `window.__pixelriver` test hook exist only in dev builds. The starter's code compiles in as Game Code, which
stays under the PixelRiver License inside your game. The only PixelRiver text in the build is the credit: the
**Made with PixelRiver** badge on the game's Credits screen, linked to https://pixelriver.ai.

`pixelriver ship-check` checks the production build. It reports `credit-missing` when the build shows no credit: a
warning before Finishing, an error at the final ship gate. `pixelriver project set ship.credit="<where or why>"` keeps
it a warning. It records one of the license's two exceptions and waives nothing: a project with no screens of its own
(its credit is on its store or download page), or written terms from Pixel River Inc. Your agent sets it only on your
words.

## Skills

| Skill | Use |
|---|---|
| `pixelriver` | Entry point and router ("use PixelRiver", "PixelRiver init", the typed starters above) |
| `pixelriver-new-game` | Interview → wiki → plan → build |
| `pixelriver-onboard` | Survey an existing project → wiki from evidence → what next |
| `pixelriver-build` | Milestone loop: query wiki → implement → playtest → fix → ingest → lint, then critic rounds, review, done audit |
| `pixelriver-wiki` | Query and maintain the game wiki during any work in a PixelRiver project |
| `pixelriver-target-art` | Target frames, reference images, matching the look, generated and code-drawn art |
| `pixelriver-polish` | "Turn it to 11" catalog → acceptance criteria → `polish/juice.md` |
| `pixelriver-verify` | A standalone "test or verify this": evidence ladder, `pixelriver playtest`, scenarios, target comparison |
| `pixelriver-services` | Keys, keyed calls, local apps and models, licenses, bake-offs, new service cards |

Claude Code also gets the plugin's agents (`pixelriver:critic`, `pixelriver:auditor`, `pixelriver:review-lens`,
`pixelriver:skeptic`, `pixelriver:asset-worker`, `pixelriver:wiki-scribe`, `pixelriver:target-scorer`,
`pixelriver:scene-reviewer`), its workflows (`/pixelriver:review`,
`/pixelriver:critic-round`, `/pixelriver:done-audit`, `/pixelriver:asset-fanout`, `/pixelriver:target-check`) and an
experimental monitor (`pixelriver watch`). The workflows are on by default; `/plugin configure pixelriver@pixelriver`
turns them off as a standing preference, and each game records its own answer.

### Hosts

- **Claude Code** (primary): skills appear as `pixelriver:pixelriver`, `pixelriver:pixelriver-new-game` and so on.
- **Codex** (supported): the plugin also starts the PixelRiver gateway MCP server in each session, so keyed calls run
  outside the shell sandbox. Until the hooks run, `pixelriver status` says "no PixelRiver hook has run here"; the
  skills still work, with less help between turns.
- **GitHub Copilot CLI** (experimental): `copilot skill list` lists the nine PixelRiver skills; in a session, check
  `/plugin list`, `/skills list` and `/env`. Copilot reads `.github/plugin/marketplace.json` before `.claude-plugin/`,
  and its hooks come from `hooks/copilot-hooks.json`. VS Code's agent plugins (a preview) can load a clone's `plugin/`
  folder through the `chat.plugins.enabled` and `chat.pluginLocations` settings; that is untested too.
- **Cursor and Gemini CLI** are not supported. PixelRiver detects them and says so.

## CLI

The CLI is zero-dependency Node in TypeScript: `plugin/cli/pixelriver.mjs` checks the Node version and loads
`main.mts`, and Node 24 or newer runs the `.mts` files directly, with no build step. Every command takes `--json` and
`--cwd <dir>`. `pixelriver --help` lists the commands by area, `--help --all` every form, and
`pixelriver <command> --help` one command in full.

A command that fails under `--json` prints `{ "ok": false, "message", "code", "error" }`. `message` is the error text
and `code` the exit code. `error` is the same text, or `{ message, code, owner, fix }` when the error names its kind,
what only you can do next (`owner`, which the agent relays to you word for word) and a fix for the agent. In a
terminal the same texts print as `pixelriver: error: …`, then an `owner:` line, then a `fix:` line.

Agents run bare `pixelriver` (on PATH in Claude Code's Bash tool), else the stable launcher
`node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs"`, which every pixelriver command keeps current. In
PowerShell, use the path the session-start hook's `PixelRiver CLI:` line prints. When its `PixelRiver CLI warning:`
line says a bare `pixelriver` runs another PixelRiver copy, agents use what it names: the stable launcher when that runs
this plugin, in the helper prompts they write too; else a `node` command for their own commands only. Helper prompts
and committed scripts use bare `pixelriver` or that launcher, never a versioned plugin path, so a helper that ends up
on the other copy runs it until you remove that copy, and the agent tells you. To type a command yourself, run
`node "$HOME/.pixelriver/bin/pixelriver.mjs" …` once PixelRiver has run once.

```text
pixelriver turn | turn wait                what waits on you (a round to mark, a pick, a key page, …); block until you answer anything
pixelriver home --interview [--plan file]  open the Studio interview with an optional proposal
pixelriver home --wait-for round [--timeout 90s]   read the reply or resume the wait
pixelriver home [--new-link] | home stop   open Studio to see what needs you, the current build and recent activity, or stop it
pixelriver detect | init | status          classify the folder; create pixelriver/ and .pixelriver/; one-screen orientation (--line, --tasklist)
pixelriver project set <key>=<value>       update pixelriver/project.json (title, stack, traits, budget, stage, the ship.* waivers, …)
pixelriver capabilities [--host]           image options and Playwright; the host line (effort, workflows, rung, task list)
pixelriver budget                          the time budget: minutes used and left, phase, quality floor, caps
pixelriver scaffold <stack>                copy a starter game (phaser, three, canvas, babylon) with the playtest kit;
                                           in a new game, once its build has started (pixelriver status: start)
pixelriver editor open <file.river.json>   tune a phone export on desktop and save an edits file for review on the phone
pixelriver editor | editor knobs <file>    what the game declares to the editor (the Play window's Tweaks); a file of plain constants made live knobs
pixelriver playtest <url|dir>              build, serve, play headless → .pixelriver/playtest/<ts>/report.json + PNGs
pixelriver playtest install-browser        install the Chromium build the game's own Playwright needs (never a bare npx install)
pixelriver scenario run --all [--commit]   the commit gate: every committed scenario on a fresh seeded game
pixelriver scenario run --quick | --changed   what the pending change can reach, one size each (the rest is owed); what is owed
pixelriver critic packet | review packet   the capture set for a critic round; the correctness review
pixelriver audit ready                     before the done audit: the blockers already known
pixelriver audit receipts                  each shipped file: still what its run shipped (or derived by recorded steps), whether its receipt verifies or is on this machine, who approved it (and any set-aside after), each step's licence; then the asset files no record names
pixelriver milestone close M<n>            close a milestone once its tasks are ticked and (outside a budget under 2 hours) a playtest is newer than the code
pixelriver wiki lint|tick|owners|brief|learn|request|note   keep the wiki true; tick with evidence; brief a helper
pixelriver wiki edits [wait|reply] | wiki open   your edit requests from the wiki in Studio; a link to a wiki page
pixelriver image "<prompt>" --out f.png    target frames and assets (--purpose target|asset, --ref, --batch; .gif, .svg, --markup)
pixelriver styles list|show|guess|use|browse|picks|wait   the style atlas: styles you can make now, one in full, a shortlist for a picture, the game's own style, the Style Browser
pixelriver targets review|wait|show        the look review: a round of target images in Studio
pixelriver targets lock|add|set|score|check Game Targets: lock the chosen images, the detailed list, target checks and the aim
pixelriver model check|optimize|mark|pack|states|shot   generated 3D models: check against the raw download and a face budget; a smaller shipped file; grip and muzzle markers, height and ground; clips packed into one file; animation states drafted from roles; a picture from four sides beside a 1.8 m bar
pixelriver sprite check|clean|frames|scale|place, zoom, compare, sheet   pixel-art checks, a GIF, strip or frames to a sprite sheet with its frame data, exact enlargement, a sprite at game scale on a capture, target-frame checks
pixelriver recipe list|show|check|types|copy|capture   asset recipes (a sprite and its sizes, an animated sprite, a 3D object, a rigged and animated 3D character, and custom: one asset made with any tool your agent has; the 3D ones' Meshy, Tripo and Blender steps are candidates, not yet proven by a live run): list available recipes (--makes <kind> filters by output), one as a strip of stages before it spends (--dry-run: the most it can spend), the step types, the game's own copy (--to home: your own, for every game), a draft from hand work or a custom run
pixelriver recipe run|advance|status       run a recipe (its worker runs PixelRiver's steps and a provider card's operations, and waits on agent work, your pick and your approval); watch it; where each run stands
pixelriver recipe submit|pick|reroll|approve|set-aside|cancel   hand in agent work; record your pick or approval; one more take; ship nothing; end a run
pixelriver recipe fork <run> --at <step>   a new run from any step of an old one, earlier steps reused, never paid again
pixelriver recipe requests [wait|reply]    your run requests from Workshop; what your agent runs to hear and answer them
pixelriver pixel add | pixel stats <picture>   the pixel kit (pixel art drawn in code); a frame's dither, edges, value, contrast and accents against its style
pixelriver pixel sample <picture> --at <name>=x,y   the mean hex of named points or rects of a picture: the palette taken from a target
pixelriver pixel subject <picture.png>     one subject on a plain ground, clear of the edge: a concept checked before a model is paid for
pixelriver fl presets|write|render|check   songs as FL Studio projects from the installed FL Studio's own presets, rendered by FL Studio
pixelriver library [<path>] [--kind <kind>]   everything this game has had made, one line per asset: how often, by which command, its newest run
pixelriver made <file>… --tool <name> --what "…"   record files made where PixelRiver could not see (an app, its MCP, by hand): a receipt and a record
pixelriver made <file or folder>… --brought  record files that were in the game before PixelRiver tracked them (licence not known)
pixelriver receipt show|verify             one receipt in full (by run id or asset path); check that no receipt changed
pixelriver guide [<name>] [--section "…"]  print a PixelRiver reference by name, whole or one section; no name lists them
pixelriver ship-check [--finishing]        the production build: no kit, no PixelRiver string but the credit, the credit shown (credit-missing), no unsafe URL read, no placeholder text; the download weight and the waivers
```

Image generation uses the OpenAI key from the vault (`pixelriver keys add openai`) or `OPENAI_API_KEY`, else Codex's
image tool (inside Codex, the agent's own image tool needs no key). When both a key and Codex can make pictures, the
agent asks you once per game which to use and records it as `services.imageProvider` (a hands-off build uses the key).
Keys are never written to files or game code.
`--purpose target` (default) is for target frames and references; `--purpose asset` is for in-game art and is refused
when `PIXELRIVER_IMAGE_SCOPE=targets`: the skills then draw in-game art in code instead.

## Services

Each service PixelRiver knows is a provider card (JSON data: hosts, auth headers, key check, license and cost per plan),
so a new vendor or version needs no PixelRiver update. About 90 cards ship. An agent can write one from the vendor's
docs (`pixelriver services add`); it stays unreviewed (no key goes to its hosts, nothing it names runs) until the user
approves it.

A card summarizes its provider's terms as of the card's `checked` date. It may be out of date and is not legal advice:
the provider's own terms decide.

```text
pixelriver services status             what is usable now, one row per capability (the session hook prints a brief)
pixelriver services suggest --need k   rank what could make it: services, free libraries and code-made work (agent.*)
pixelriver services setup              read-only view for the setup conversation: found, what to ask the user about, suggestions
pixelriver keys add <name>             a local page (127.0.0.1) where the USER pastes a key: checked, stored in the OS key store
pixelriver keys list|test|rm|doctor    credential metadata and checks; values are never printed
pixelriver http <provider> <METHOD> https://<host>/<path>   a keyed call through the broker
pixelriver run --with <provider> -- <cmd>                   a vendor CLI or keyed script with the key in its env
pixelriver bakeoff new|add|review|wait|pick                 blind bake-offs between sources or recipe runs (add --run) for one aspect
pixelriver scan [--staged]             leak scan of a build or the git index for every key PixelRiver can read
pixelriver mcp                         the gateway MCP server (Codex)
```

- **The vault.** Keys live in the OS key store (Windows Credential Manager, macOS Keychain, Linux Secret Service), or
  stay where they are (an env var or a secret manager command: `pixelriver keys source`). `keys.json` holds names and
  states only. The user pastes keys on a local page; they never pass through the agent's chat, argv or files. Each
  `PIXELRIVER_HOME` keeps its own key store entries.
- **The broker** (`pixelriver http`) adds the key itself, only for the card's API hosts over https. It refuses other
  hosts and the parameters a card forbids (webhooks), and fetches result files from the card's download hosts without
  the key. It redacts every output and writes binary results with a provenance record (`pixelriver/provenance/`). It
  logs every call to `.pixelriver/spend.jsonl` and prints the license note on first use. After a 402 it holds paid
  calls to that provider for 10 minutes.
- **The setup conversation.** At the start of a game, after onboarding, or when the user asks, the agent runs
  `pixelriver services setup` (Codex: `services_status` with `setup: true`) and says what is usable. It asks ONE
  checklist question of which accounts and apps the user has, suggests a few that fit (free first), connects each yes
  one at a time and records the choices. On Claude Code and Copilot the agent runs `pixelriver keys add <name>` and the
  user pastes the key on the page it opens. MCP servers are registered for Claude Code and Codex only
  (`pixelriver services connect`, after the user's yes); on Copilot the agent shows the entry to add by hand.
- **The Codex gateway.** Codex's shell sandbox has no network, so the plugin starts an MCP server (`services_status`,
  `service_http`, `keys_add`, `keys_wait`) that runs the broker outside the sandbox. It adds checks: approved cards
  only, files only inside the project, and no outside URL a vendor could fetch. Codex asks before each `service_http`
  call; once a budget is set, the guide shows the Codex setting that stops that prompt. On Windows `keys_add` opens the
  key page in the user's browser itself (for an approved card). Elsewhere it gives the agent an absolute command (Node
  and `$PIXELRIVER_HOME/bin/pixelriver.mjs` by full path) for the user to run in a terminal outside Codex, and
  `keys_wait` reports the result. Every command a PixelRiver message or page asks the user to run is absolute:
  `pixelriver` is not on the user's PATH, and Command Prompt would run a `pixelriver.cmd` planted in the current folder.
- **Bake-offs.** When two or more sources could make an aspect (enemy sprites, an SFX set), a blind review picks the
  winner: a model judge, fresh agent sessions, or the user in Studio. The pick is recorded in
  `pixelriver/project.json` and the wiki.
- **Licenses and spend.** `pixelriver services licenses` previews credits and flags shipped assets without
  commercial clearance. Add `--write` to update `CREDITS.md` and copy available OFL and Apache licenses for
  recorded npm fonts to `public/licenses/`. `pixelriver services spend` shows calls and spend against each
  service's allowance. Once a service's budget is used up, PixelRiver refuses further paid calls to it until you
  raise the budget. A paid call the budget cannot count (PixelRiver has no way to price it) still goes, with a
  warning. A call priced by the tokens its answer reports still goes, and counts if the answer reports
  them; cancelling a job, and checking on or downloading one already paid for, are never refused.

PixelRiver's test suite passes on Windows 11 and on Linux (Ubuntu 24.04, Node 24 and 26). Games have been built end to
end only on Windows, and macOS is not tested yet: please report what you find. On Linux without a Secret Service
(headless, SSH or WSL), keep keys in environment variables or a secret manager command (`pixelriver keys source`).
Known gaps:
[known limitations](plugin/skills/pixelriver-services/references/known-limitations.md).

## What PixelRiver runs and writes

- **Hooks.** Every hook runs one program, `pixelriver hook <event>`: in Claude Code, in Copilot, and in Codex once you
  trust the hooks in `/hooks`. Outside a PixelRiver game folder it prints nothing, and it never makes a network call.
  Two exceptions, both at session start: in an empty folder it says how to call the PixelRiver CLI where a bare
  `pixelriver` may not run it (every host but Claude Code outside Windows), and warns when a bare `pixelriver` runs
  another PixelRiver copy; on a Node older than 24, in any folder, it tells you and the agent
  which Node it found and that PixelRiver cannot run until Node 24 or newer is installed.
  - At session start, and again after a fork or a compaction, it orients the agent: the services ready to use, where
    the build stands and the time-budget clock. It warns when a bare `pixelriver` in the session's shell runs another
    PixelRiver copy than the session's plugin.
  - Before a shell command it refuses a foreground sleep loop, a delete that goes through a link to outside the
    folder, and a build command from a session the build lease moved away from.
  - It warns about a commit outside the scenario gate, a forced `git add -f` you did not ask for, and a foreground
    scenario run that would outlast the shell call.
  - It names the wiki page that owns an edited file, records requests made during the build, briefs helpers, collects
    their learnings, and keeps a hands-off build going while plan tasks are open (one you said yes to on this
    machine: a cloned game's own project.json switches on nothing). On Claude Code, when a turn of any build ends
    while its gate or a helper still runs, a line under the turn says what runs and that the agent carries on.
  - A question card, or a prompt only the terminal shows, is only recorded (`.pixelriver/activity.json`), so the
    status line says "your turn". No hook answers a permission prompt.
  - When a question tool only confirms that its questions were shown (Codex's asynchronous one), the agent is told
    your answers are still owed, the status line keeps saying "your turn" until you write or the turn ends, and a
    turn that would end meanwhile is continued once with that reason. Whether the card stays on screen is the host's
    to decide.
  - On Windows, Codex runs each hook through `cmd.exe` by its full path and the plugin's `bin/pixelriver.cmd`, so no
    file in the game folder can run in their place.
  - Each run also keeps the launcher in `~/.pixelriver/bin` pointing at the newest installed CLI.
- **Outside the game folder** PixelRiver itself writes only `~/.pixelriver` (the launcher, key metadata without values,
  approvals, your yes per game folder and the games it made, cards you add, small state files, learnings from finished
  games, the recipes you copy there), the OS key store and temporary folders it removes. Your host's settings change
  only after you say yes: an MCP server it connects,
  `pixelriver host setup --ultracode --yes` or `pixelriver statusline setup --yes` (the game's own
  `.claude/settings.json`).
- **The browser for playtests.** Before a game's first playtest, the agent installs Chromium with the game's own
  Playwright (`pixelriver playtest install-browser`) into Playwright's browser folder (`PLAYWRIGHT_BROWSERS_PATH`,
  else `ms-playwright` in the OS cache folder), outside `~/.pixelriver`: a download of several hundred MB that takes
  about 790 MB on disk on Windows, once per Playwright version. The command prints each folder it added and its size.
- **The Play window** (`pixelriver play`) lets a game load and reach only its own files. A script, font or data file
  the game asks another host for is blocked there (the window says what it blocked), so the game must bundle it. It
  records the game's input from the game's load (keys, pointer, touch, gamepad and the game's menus, never typed text)
  and keeps it with recorded notes in `.pixelriver/play/` on your computer, beside the build that note was played on (at
  most five builds and 2 GB per session), so `pixelriver play replay` can run it again.
- **Receipts.** Each command that makes or changes an asset (`pixelriver image`, `http --out`, `sprite clean`,
  `sprite frames`, `sprite scale`, `sprite place`, `model optimize`, `model mark`, `model pack`, `model states`,
  `model shot`, `fl render`) keeps a receipt of what it did in the game's `.pixelriver/recipes/runs/`, git-ignored
  and kept on your computer: every option value, the content hash of each file it read and wrote, a copy of each file
  it made, that file's measured facts (size, format, faces, length) and the provider's job id. A receipt is sealed
  when written and never changes; the asset's provenance record, when it has one, names it, and the receipt a
  committed record names is committed too, as values only, in `pixelriver/receipts/<run id>/`.
  `pixelriver provenance move` and `retire` log each move beside them (`moves.jsonl`), so a moved file keeps the
  receipts made at its old path. `pixelriver library` lists everything made, by asset; `pixelriver receipt verify`
  checks that no receipt changed.
- **Recipes.** A recipe run (`pixelriver recipe run`) keeps its folder, with its log, its takes and the choice files
  of your picks and approvals, in `.pixelriver/recipes/runs/<run id>/` on your computer, and runs its steps in a
  worker process of its own that holds the run's lock. When you approve its result, the file is copied into the game
  with its provenance record, and the run's receipt is written to `pixelriver/receipts/<run id>/`, for your agent or
  you to commit with the file. The receipt's values are published with the game whenever its repository is: the
  run's brief, inputs and prompts and the words given with each pick and approval (only key shapes are refused, so
  keep private addresses, tokens, machine paths and anything private out of them). The game's own recipes are
  committed in `pixelriver/recipes/`; your own, for every game, are in `~/.pixelriver/recipes/` (`pixelriver recipe
  copy <id> --to home`), and a game's recipe of the same id takes the place of yours. A run of one of yours keeps all
  its files in its receipt, so a clone reads it without your home. A service step sends one operation of an approved
  provider card (the 3D recipes' Meshy and Tripo steps; candidates: not yet proven by a live run) through the key
  broker, with your stored key; a Blender file a step makes stays in the run and is never copied into the game.
- **Network:** PixelRiver has no telemetry. It contacts a provider only for a provider command, a recipe's service
  step, a key check, a balance read (also before a recipe run that can spend there) or a card's public docs; keys go
  only to that provider's own API hosts. For a game, the agent also runs
  `npm install` and Playwright downloads Chromium (above).

## Environment variables

None of these is needed. Each changes one thing for the processes that see it:

| Variable | What it does |
|---|---|
| `PIXELRIVER_HOME` | The folder PixelRiver keeps its own state in, in place of `~/.pixelriver`. Each home has its own key store entries. |
| `PIXELRIVER_IMAGE_SCOPE=targets` | `pixelriver image` makes target frames and drafts only: `--purpose asset` is refused, and the skills draw in-game art in code. |
| `PIXELRIVER_IMAGE_MODEL` | The image model `pixelriver image` asks for. It wins over `--model`; without either, the newest `gpt-image-*` model the key can use. |
| `PIXELRIVER_SVG_MODEL` | The model that writes an SVG image. It wins over `--svg-model`. |
| `PIXELRIVER_PLAYTEST_GPU` | Unset: runs draw in software, and on a machine with a GPU a second browser replays them there to catch frames that go blank. `1`: the run itself uses the GPU, and the second browser draws in software. `0`: no GPU check (for a broken driver). |
| `PIXELRIVER_UNATTENDED=1` | Nobody is present, as with `CI=true`: the Play window and the look review refuse, the agent judges bake-offs alone, no key is read from the clipboard, and `services connect --apply` refuses. |
| `PIXELRIVER_NO_HOST_WRITES=1` | PixelRiver changes no host configuration: `services connect --apply`, `host setup --yes` and `statusline setup --yes` refuse and say why. |
| `PIXELRIVER_NO_HANDOFF=1` | A session keeps running the CLI it loaded, not a newer installed one. |
| `PIXELRIVER_DEBUG=1` | `pixelriver statusline` says on stderr why it printed nothing. |

Provider keys can also come from the provider's usual variable, such as `OPENAI_API_KEY`
([Services](#services)).

## Repository layout

```
plugin/                            the plugin: skills/, agents/, workflows/, hooks/, hosts/, cli/, bin/, kit/,
                                   templates/, services/, styles/ (the style atlas), recipes/ (the asset recipes),
                                   monitors/, brand/ (the logo and the credit badges), README.md, LICENSE,
                                   TRADEMARKS.md, LICENSE-FAQ.md,
                                   THIRD_PARTY_NOTICES.md and a manifest per host (.claude-plugin/, .codex-plugin/,
                                   plugin.json for Copilot)
.claude-plugin/marketplace.json    the Claude Code marketplace: pixelriver
.agents/plugins/marketplace.json   the Codex marketplace: pixelriver
.github/plugin/marketplace.json    the Copilot marketplace: pixelriver (Copilot reads it before .claude-plugin/)
.github/ISSUE_TEMPLATE/            the bug report and feature request forms
.github/workflows/install-smoke.yml   checks that each release's manifests parse and its CLI starts on Linux, macOS
                                   and Windows
docs/guide.md                      the guide: install, first game, costs, troubleshooting and uninstall
docs/img/                          the pictures on this page
README.md, CHANGELOG.md            this page; what changed in each release
LICENSE, LICENSE-FAQ.md            the PixelRiver License, and answers to common questions about it
TRADEMARKS.md                      how the PixelRiver name and logo may be used
SECURITY.md                        how to report a security problem
CONTRIBUTING.md, CODE_OF_CONDUCT.md   issues and ideas; how we treat each other
THIRD_PARTY_NOTICES.md             the third-party components PixelRiver includes, with their licenses
```

## License

PixelRiver is free to use and source-available under the [PixelRiver License 1.1](LICENSE). In short:

- PixelRiver is free to use, including for games you sell.
- Every public release of a game made with PixelRiver shows the PixelRiver logo and the words "Made with PixelRiver"
  on its credits page.
- You may not redistribute PixelRiver or a changed version of it, train AI models on it, or use it to build a
  competing product.
- Add-ons for PixelRiver may be given to others only with Pixel River Inc.'s written permission.
- PixelRiver is source-available, not open source.

The license is what counts; this summary is not the license. [LICENSE-FAQ.md](LICENSE-FAQ.md) answers common
questions, and [TRADEMARKS.md](TRADEMARKS.md) covers the name and the logo. The badges and how to place them are in
[plugin/brand/BRAND.md](plugin/brand/BRAND.md). For a waiver, a permission or other terms, write to
licensing@pixelriver.ai. Third-party components keep their own licenses
([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

## Trademarks

"Pixel River", "PixelRiver" and the PixelRiver logo are trademarks of Pixel River Inc. ([TRADEMARKS.md](TRADEMARKS.md)).
PixelRiver is independent: it is not affiliated with, sponsored or endorsed by Anthropic, OpenAI, GitHub, Microsoft,
Image-Line, or the third-party providers and games it names. Their names are trademarks of their owners. GitHub
Copilot, Visual Studio Code, Windows, PowerShell, Xbox and Minecraft are trademarks of the Microsoft group of
companies, and FL Studio is a trademark of Image-Line. PixelRiver uses these names only to say what it works with or to
describe a style.

## Contributing and security

Bug reports and ideas are welcome as [issues](https://github.com/PixelRiverAI/PixelRiver/issues);
[CONTRIBUTING.md](CONTRIBUTING.md) says what to include. PixelRiver is developed in a private repository, so pull
requests are not accepted. Report security problems privately, as [SECURITY.md](SECURITY.md) says, not in a public
issue.
