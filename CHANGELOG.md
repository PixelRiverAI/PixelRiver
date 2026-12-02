# Changelog

Notable changes to PixelRiver, newest first. Versions follow the `version` in the plugin manifests; hosts cache a
plugin by its version, so every release bumps it.

## 0.11.0

- **Reload latest with nothing new keeps the build number.** A rebuild that comes out byte for byte the build you are
  playing keeps that build (no new number, no reload) and the Play window says "No changes since build N". A fix your
  agent marked before it no longer counts toward "Reload with fixes". `pixelriver play` reopening on an unchanged game
  keeps the build number too.
- **Your notes are heard while Play or Home is open.** `pixelriver play wait` and `pixelriver turn wait` record that
  they listen while they run. The Stop hook (every host, every project) holds the end of a turn while the Play window or
  a Home tab is open and nothing listens, until the agent starts `pixelriver turn wait` (in the background on Claude
  Code); never in an unattended, print or SDK run. `pixelriver turn wait` keeps waiting while a Home tab is open. The
  `pixelriver watch` monitor now starts with each Claude Code session and says when notes wait with nothing listening.
  The Play window says over its Notes when a note was not picked up, and the sent toast says when nothing listens.
- **The Files tab groups by what each file is.** Player, Enemies, Bosses, World, Effects, UI, Music, Sound: from the
  game wiki's asset pages (the page whose Files section names a file), else from the file's path. A chip or a group's
  heading filters with one click; each file shows its family (Robot sprites, Player Sprite). "Type" groups by kind as
  before, and the window remembers the choice.
- **The starters come with the PixelRiver Editor in place.** A game scaffolded with Phaser, three.js or plain canvas
  opens the Play window with its Tweaks tab working from the first commit: every tuning value is a knob in Tune
  (Keep changes writes `src/core/tuning.json`, which the game reads back, in production too), the example's pickups
  are things Play | Edit picks, moves and adds, each with a menu item that acts as the game would (Collect), fps and a
  game number are Live readouts, and the test actions that start, win, lose and restart a run are Live buttons. A
  committed `editor-surface.json` scenario proves it acts on play, and the starter's README says how to replace it
  with the game's own. All of it stays out of production builds; Babylon Lite has no editor yet.
- **Tweaks says when a game shares nothing yet.** A game with the playtest kit that declares nothing to tune or edit
  keeps its Tweaks tab in the Play window: it says what Tune, Play | Edit and Live would give you, and one button asks
  your agent to add them (a kit too old for the editor asks for `pixelriver kit add`). `pixelriver play` tells your
  agent too.
- **The first milestone closes with the editor in place.** In a game with the playtest kit, `pixelriver milestone close
  M1` is refused while the game declares nothing to the PixelRiver Editor (no knobs, entity types, readouts or
  labelled test actions, so the Play window's Tweaks tab would be empty) or while a feel value of design/feel.md or
  design/controls.md is still a plain constant, not a knob. It names those values and says what to declare, and that
  `pixelriver editor knobs <file> --write` turns a tuning file of plain constants into live knobs; `--skip-editor
  "<why>"` closes it anyway and logs the reason, and later milestones warn (so does a kind of thing with no menu
  items). Every close prints what the game declares, and its line for you says what Tweaks and Play | Edit hold
  ("Tweaks tunes 24 values and Play | Edit (F8) moves the player and places pickups").
- **`pixelriver status` shows the editor.** An `editor:` line says what a game with the playtest kit declares to the
  PixelRiver Editor (knobs, entity types and their items, readouts, actions), or what to do when it declares nothing;
  `--json` has it as `editor`.
- **Done audit check 15: the editor.** The done audit gains a check: a game that declares nothing to the editor
  fails it as a blocker, and `pixelriver audit ready` names one before an auditor starts. The rest are record checks:
  the feel values are knobs, each kind of thing the game places is an entity type with its items, readouts and
  labelled actions exist, and a committed scenario with editor steps passes (a game without the playtest kit: n/a).
- **`pixelriver editor` shows what a game gives the PixelRiver Editor.** It lists each knob set and each kind of thing
  on the stage (with its menu items) and where it is declared, readouts, actions, panels and what ships, names the feel
  values that are still plain constants, and says what to add next. `pixelriver editor knobs <file>` turns a tuning
  file of plain `export const` values into live knobs that the Play window's Tune tab changes while you play, kept in
  a JSON file beside it: a dry run first, `--write` applies it, and every place that reads a value keeps working.
- **Scenarios can drive the PixelRiver Editor.** A scenario or playtest-script step `{"editor": {...}}` does one thing
  the Play window's Tweaks tab or Edit mode does: set a knob, move or change a thing on the stage, add or remove one,
  run an item from its menu, or press an editor action (a thing named by its id, or as `{"type": "pickup", "nth": 0}`).
  An unknown knob or thing, a value the editor refuses or clamps to its limits, an item that is not possible, or a game
  hook that throws fails the step and says why, so a committed scenario proves that what the owner edits acts on play.
  `pixelriver perf hitch` and `perf probe --scenario` play the step too, as a setup whose frames are not gameplay.
- **Wiki lint checks the editor.** From the first milestone's close, in a game with the playtest kit, `pixelriver wiki
  lint` warns (an error at Finishing, a warning in an onboarded game) when the game declares nothing to the PixelRiver
  Editor (`editor-empty`), when a feel value on design/feel.md or design/controls.md is a plain constant, not a knob
  (`feel-not-knob`; "not a knob: <why>" on its row answers it), when the content roster lists kinds but nothing can be
  placed (`editor-no-types`; "entity types: n/a: <why>" on tech/verification.md answers it), and when an entity type
  has no menu items (`editor-items-missing`; `items: []` says it has none). Feel rows are compared with knob specs
  (`{ value: 300, min: 0 }`) too, under a key path, a constant's name or the knob's full id (`tuning.player.maxSpeed`),
  and with the value Keep changes saved for a knob when there is one, since that is the value the game runs. A knob
  schema imported from a JSON file or a module's default export is read, and a `defineEditor` built at run time counts
  as declared.
- **Your agent builds with the PixelRiver Editor from the first playable commit.** The build guidance makes it a rule,
  each with the check that holds it: the feel values are knobs, every kind of thing the game places is an entity type
  with its menu items, test actions are labelled Live buttons, numbers worth watching are readouts, and a committed
  scenario drives the editor. The plan the interview writes says so too (in the first milestone the core feel values
  are knobs in Tune, the first placed kind is editable in Edit mode with its items, the test actions are Live buttons
  and the key numbers readouts; each later kind the same), the read-back tells you in one line what the editor will
  let you do (or, on a stack without the playtest kit, that there is none yet), the helpers your agent starts get the
  same rule in their prompt and wiki brief, a missed feel target says to tune its knobs live in Tune, and at the
  first milestone your agent tells you what Tweaks holds. The wiki's feel tables name the knob behind each value, and
  onboarding an existing game lists a missing editor surface among its gaps and next steps. Settings stay the
  starter's own screen unless a game chooses a shipped one.
- **The checkpoint answer keeps its paragraphs.** Words typed over several lines in the Play window's "Is this fun
  yet?" card showed each line break as a `\u{000A}` chip once sent; they now read as typed, and so does your agent's
  reply under them.
- **Notes on single pictures in a bake-off.** In a blind pick, each picture (an in-game shot, or one file of the asset
  alone, such as one parallax layer) has a Note button (N for the one shown). The note keeps its candidate and
  picture, goes with your pick or your tie, and your agent gets it with the real candidate and file it is about.
- **Mute in the Play window.** Mute in the tools row (and in full screen) silences the game in the window only, never
  your computer's volume, and stays muted across reloads and restarts. A game that declares its own mute to the
  playtest kit (`definePlaytest({ sound })`, as the Phaser, three.js and canvas starters now do) follows it both ways:
  its M key or Settings switch moves the window's Mute, and the window's sets the game's.
- **The Play window's toolbar fits a wider system font.** Where its row has no room (a wider font, as on Linux or a
  Mac), it folds its key hints, then its words, then the focus pill's words, and Playback no longer runs under the
  "Click the game to play" pill.
- **Find a file in Files.** The Files tab's Find box shows from seven files on and matches every word against a file's
  name, folders and what it was made from (its prompt), so "player jump" finds a sheet named `torso.png`. Loaded keeps
  the files the game has fetched. In Edit mode, an object whose type declares its file as an `asset` prop has "Show in
  Files" on its card.
- **Home's agent line stays put.** The "Running <command>" line in Home's top bar no longer wraps onto a second line
  and pushes the page down each time a command starts or ends: it stays one line, a long command is cut short, and the
  whole line is its tooltip.
- **The wiki in Home.** Home's header has a Wiki link that opens the game's wiki as a readable book: its pages, with
  their pictures, sprites at pixel scale, the sounds and music to play (the music keeps playing while you read on), 3D
  models to turn, videos and the captures its checks cite, a contents list and search. Big pictures load small copies
  where they show small (kept in `.pixelriver/cache/wiki-thumbs/`), a picture that doesn't load says so with its path,
  Try again and Ask your agent, and a page over 4 MB is listed with its size but not shown. From a page, a section, a
  line you select or a picture you mark up, you can ask your agent for a change, an addition, a removal or an answer;
  the page shows what your agent does about each request as it happens, and you can answer its questions or take a
  request back before your agent picks it up. Your agent gets them through `pixelriver turn wait` (`pixelriver wiki
  edits wait` waits for them alone), replies with `pixelriver wiki edits reply`, and links you to a page with
  `pixelriver wiki open`; `pixelriver turn` counts the ones that wait.
- **Look review: 3D models and short sounds.** In a look review or a blind pick in Home, a 3D model fills its view on
  a high-DPI screen instead of showing too large and cut off. A sound's time, range and ruler read in ms under a
  second and in seconds under ten ("12 / 70 ms", which read "0:00.0 / 0:00.1"), and a range of a few ms can be
  selected on a short sound effect (it had to be at least 20 ms).

## 0.10.1

- **README banner.** The README opens with the PixelRiver banner: the logo and the pixel-river wordmark.

## 0.10.0

The first public release.

- **What PixelRiver is.** A plugin for Claude Code, Codex and GitHub Copilot that helps an AI agent build a game: an
  interview, target images, a game wiki, starter projects, playtests, critic rounds and a done audit.
- **What is in the box.** Skills, a zero-dependency Node CLI (`pixelriver`), agents, workflows and hooks, four starter
  projects (Phaser, three.js, canvas and Babylon.js Lite), the playtest kit, service cards, and a style atlas of 112
  art styles with example pictures.
- **License: PixelRiver License 1.1.** This release changes the license from 1.0 to 1.1. PixelRiver is free to use,
  including for games you sell. You may not redistribute PixelRiver or a changed version of it, train AI models on it,
  or use it to build a competing product. It is source-available, not open source. The files are LICENSE,
  TRADEMARKS.md and LICENSE-FAQ.md.
- **The credit.** Every public release of a game made with PixelRiver shows the PixelRiver logo and the words "Made
  with PixelRiver" on its credits page, linked to https://pixelriver.ai where links work. The starters have a Credits
  screen with the badge. `pixelriver ship-check` reports `credit-missing` when a build shows no credit: a warning
  before the finishing gate, an error at it. `ship.credit` in `pixelriver/project.json` records one of the license's
  two exceptions (a project with no screens of its own, or written terms from Pixel River Inc.); it waives nothing, and
  the agent sets it only on the owner's words.
- **Notices.** `pixelriver init` prints a three-line license note once per project. Starter source files open with a
  one-line notice, and `PIXELRIVER-NOTICE.md` sits beside the playtest kit.
- **Style atlas.** `pixelriver styles show "<words>"` finds a style by its name, an alias or a search word.
- **Hosts.** Claude Code is the primary host. Codex is supported. GitHub Copilot is experimental: its manifest and hooks
  follow its documented formats and pass PixelRiver's tests, but no game has been built in a live Copilot session yet.
  Cursor and Gemini CLI are not supported: PixelRiver detects them and says so.
- **A cloned game brings no yes.** A hands-off build, keep-going, paid approval, an allowance or workflow consent in a
  game's `pixelriver/project.json` counts only once you give it on your machine (`pixelriver project set` records it in
  `~/.pixelriver/projects.json` for that folder); until then the Stop hook does not keep going, no paid call is
  approved, and session start names what is not confirmed. A finished game's learnings reach your other games without
  asking only when `pixelriver init` made it on your machine, and session start counts them rather than naming them.
- **Install.** From GitHub with each host's plugin commands, or from the zip of a GitHub release.
- **Known limits.** Node.js 24 or newer is required. The Babylon.js Lite starter is a preview. Its test suite passes
  on Windows 11 and on Linux (Ubuntu 24.04, Node 24 and 26); games have been built end to end only on Windows, and
  macOS is not tested yet.
- **Playtest kit types.** The TypeScript declarations of the kit's three.js helpers (`three-pose`, `three-hold`,
  `three-warmup`) ask of each argument only the members the helper reads, so a stand-in object type-checks and a real
  three.js object fits. `lightPool`'s declaration uses `NoInfer`: a game that type-checks with `tsc` needs
  TypeScript 5.4 or newer.
