# The playtest window (`pixelriver play`)

The user plays the game in the Play window (the game, with Notes, Tweaks and Files in a side panel) and sends notes
while playing. A note has a name and points; each point has tags (bug, feel, art, audio, balance, idea), words and
maybe a mark on the snapshot (box, pen or pin; red "change this", green "keep this"). You work on each note at once
while they keep playing; they reload onto your fixes when they choose. Vite games only.

The window serves the game under a policy that `pixelriver playtest` does not have: the game loads and reaches only
its own files (and `data:` and `blob:` URLs). A script, font, image, model or decoder from another address, and a
fetch or WebSocket to one, is blocked: the owner sees a notice once, and a note lists the addresses ("Blocked by the
Play window"). Ship those files with the game.

## When

When the user asks to play or playtest, or agreed to it, and once at the end of M1 for the owner checkpoint (below).
Never in a hands-off build: an unattended run (`PIXELRIVER_UNATTENDED=1`, `CI=true`) is refused (`play-unattended`), a
checkpoint in a `handsOff` project too (`play-hands-off`), and your own checks stay `pixelriver playtest` and the scenarios.

## The owner checkpoint (`--checkpoint <area> [--setup <scenario>]`)

At M1 close: `pixelriver play --checkpoint core-loop --setup <scenario>`. `--setup` names a committed scenario (its
`inject` is the setup) or a setup the game declares; pick a 30-90 s representative slice of the core loop (a fight, a
run, a puzzle set). The window opens the game there, and a card at the top of its Notes tab asks "Is this fun yet?
What's missing?": the owner writes a few words and presses Fun, Partly or Not yet (or Not now). It never covers the
game. Any area works the same way later (`--checkpoint music`, `controls`, `art`).

- Tell the owner in a line: play it for a few minutes, then answer at the top of the window's Notes. In the next line,
  what Tweaks holds (below). Keep coding while they play; only
  bulk art waits for a core-loop verdict (the art trial, its bake-offs and representatives, goes ahead) (`pixelriver gates` shows it; `/pixelriver:asset-fanout` obeys it).
- `pixelriver play wait` returns the answer first (`kind: verdict`, with area, verdict and words) and records it in
  `verdicts.md` and brief.md (as `pixelriver wiki verdict` does). Say in one line what you heard and what you will do,
  in chat and under their answer in the window: `pixelriver play reply checkpoint --say "<that line>"`.
- **Not yet / Partly:** change what they named (the feel contract, the loop itself), never particles or more tuning of
  the same numbers; offer the checkpoint again. A second rejection of the area is a design reset (below).
- **Not now** records `skipped`: keep building; status and the final note say "not judged by you".
- A hands-off build or an unattended run never asks: the measured feel (the feel contract and bot runs) stands in,
  lint's `core-loop-unjudged` is a note, and the final note says "you haven't played the core loop yet". Plan no
  owner checkpoint task there, and record no verdict for the owner (their opening request is no verdict). A task
  that is already planned has no `owner:` evidence: `pixelriver wiki tick plan.md "<task>" --gap "hands-off build:
  not judged by the owner"` records it, and the tick refusal names that form.

## Owner verdicts (any area, any time)

When the owner judges an area, in the window or in chat ("combat still isn't fun", "happy with the music"), record it
word for word: `pixelriver wiki verdict "<their words>" --on <area> --verdict accepted|rejected|mixed|skipped` (`--at "<time>"`
takes the words the prompt hook already put in brief.md; the hook suggests the exact command). Any label works as the
area (`core-loop`, `combat`, `controls`, `music`, `art`, `boss-music`…); keep using the same one.

- **"Not fun" is never answered with particles, screenshake or more tuning of the same loop.** Find what they named
  (slow kills, no choices, companions doing the work) and change that, then ask again.
- **Two rejections of an area are a design reset.** Stop its polish and tuning tasks; re-run the feel interview with the
  owner and their reference games ("like Diablo, Minecraft Dungeons"), rewrite the feel contract, rebuild the loop, and
  record the decision: `pixelriver wiki verdict --reset --on <area> --follow-up "<what changed>"`. Lint `verdict-reset-needed`
  is an error until then.
- An area whose last verdict is rejected is not done (lint `done-with-rejection` at Finishing). `pixelriver status`, the
  session start and the final note show the Owner lane apart from Works (tests) and Looks (critics).

## The Controller chip (real controllers)

While a controller is connected, the window's top bar shows a Controller chip. Its popover says what the browser sees
of the controller (never its device id): each pad, whether it has the standard mapping, buttons pressed now, where the
keys go (the game, or the window), and the menu row the game reports (`state.game.menu`). Its 20-second check (A, B,
Start, the stick) uses one standard controller. Release the controls first. Switching controllers interrupts the check,
and Escape cancels it. Updated starters keep check inputs out of gameplay. When the chip warns that a custom game
may respond, start from a safe screen. The result goes to `.pixelriver/device/<stamp>.json`, and `pixelriver play wait` hands it over
(`kind: device`): cite it as `device:` evidence. Until one passes (or the owner says their pad works), report
controllers as "emulated standard pad; real controller: not tested". When the owner says a pad misbehaves, ask them to
press a button on it and open the Controller chip: mapping, focus and the menu row usually name the cause. With the
keys on the window instead of the game, the tools row says "Click the game to play".

## Open it

`pixelriver play` in the game project. It builds the game in playtest mode (`vite build --mode playtest`, reused when nothing
changed; `--rebuild` skips the cache), copies the build into `.pixelriver/play/<session>/builds/<n>/`, starts the window and
prints its link (`--timeout 8h` by default; `--seed N` fixes the seed for every load). With a browser pane of your own,
add `--no-browser` and open the printed URL there. Run `pixelriver play` again for a new build, or when the window's
server was stopped: an open window goes on where it is, with the note the player is writing, and offers the new build.
Notes, your replies and a checkpoint question nobody answered stay. After the player pressed End session, or with
`--new`, a fresh session starts. A note written as a session ended comes with the next window ("Written in the session
before").

Tell the user in a line or two (play as usual; F2 or Note when something is off or great; F4 full screen; F9 pause),
then end your message with the link alone on its last line, in bold: `**[Open the playtest window](<url>)**`. While the
game's Home page runs, the window's top bar has a Home link to it.

## The loop

1. `pixelriver play wait` in the background (Claude Code: `run_in_background`). It returns every new note, every edit of a
   note you already saw (a new revision: read it again in full) and every deletion of one (stop working on it), and
   marks them seen in the window. What the owner asks of the build (a direction, a pause, to go on) comes with it from
   any window and from Home, in the order they sent it: the newest pause or resume counts. An answer the player typed under a note you asked about comes as
   `note <n> answer: "…"` after your question (counted as `answered`; the note itself is not printed again). Run it
   again after each answer. Exit 0 with `state: ended` means the window closed, and `how` says why: `player`, `agent`
   (`pixelriver play stop`), `timeout`, `replaced`, `failed`, or `stopped` (its page server was killed before it could
   close the window): stop waiting. Notes that arrive with `window: closed` are the last ones: the player sees no reply
   there, so send none, tell the user in chat what changed, and do not wait on that session again. `pixelriver play`
   names an earlier session whose notes never reached you: `pixelriver play wait --session <id>` prints them and marks
   them read. Exit 1 means `--timeout` passed with nothing new: run it again. Keep one running whenever the window or
   a Home tab is open (`pixelriver turn wait` covers both): the window tells the player when a note was not picked up,
   and the Stop hook holds the end of your turn until a wait listens. Where no finished command wakes you (Codex,
   Copilot): `--timeout 1m` in the turn, and after 10 minutes with nothing a last line saying you are not listening
   (the pixelriver skill's talking-to-the-owner reference). While the player plays, keep each step short (a long file
   in parts): a note reaches you only when the step you are on ends, whatever listens.
2. Answer at once: `pixelriver play reply <n> --status working --say "<what you will do>"`. Every reply stays in the note's
   thread in the window; `--item <k>` answers one of its numbered points. A note a wait handed over and you never
   answered is not handed over again: two minutes on, the hooks and `pixelriver turn` name it ("handed over and never
   answered") and the window counts it as not heard; read it with `pixelriver play notes --full` and answer it.
3. Per note: open `frame.png` and `marked.png`, an edited note's `marked-<rev>.png` (marks numbered as the points). The
   frame is the game view as the player saw it, HTML menus and HUDs included (when only the canvas could be read, the
   note says so and "On screen" gives the HTML's text). The note gives the moment: build, seed, size and full screen,
   the kit's game frame and time, game state, objectives, last events, uncaught errors, console errors and warnings. A
   note with `About the object:` was started from that object's menu in Edit mode: the pin is on it, and the line gives
   its type, id, place and props.
4. Reproduce where it matters. A note whose text says `Input recording: available` carries the player's input from the
   game's load to the note's moment: `pixelriver play replay <n>` replays it in a fresh browser on the build the note
   was played on (kept for it) and compares the game's declared observations at every checkpoint. `verified`
   reproduces the note (those observations, not every pixel); `diverged` names the first checkpoint that differed (the
   build did not reproduce its own recording: input the game does not record, `Math.random` or wall-clock time in a
   step); `source-missing`, `incomplete` and `unsupported` say why there is no replay. `--current` replays the same
   input on the game as it is now: `changed` after your fix is expected when it is the change the note asked for.
   `pixelriver play export-replay <n> --name <scenario>` makes it a regression candidate in
   `pixelriver/scenarios/candidates/` (an `{"inputs": …}` step, no expect): add an expect that fails before the fix and
   passes after, then move it to `pixelriver/scenarios/`. A note without an available recording: inject the nearest
   setup scenario and play it with `pixelriver playtest script --preview` (the seed reproduces seeded randomness).
   A reload (Reload with fixes, or the tab) starts a fresh recorded run. Fix it and size it as commits.md's
   "Size every change" says: a tune is shown first (step 5 at once, its quick check
   `pixelriver scenario run --quick --commit -m "<msg>"` in the background; file it with
   `pixelriver wiki request "<their words>" --tune "<what> <old> → <new>"`), a change is quick-checked first, then
   replied, and a wide one runs the full gate first.
5. Reply again: `--status fixed --say "<what changed>"` (a tune: `--status fixed --say "Done: <what> <old> → <new>.
   Reload to try it; checks are running and I'll tell you if anything breaks."`), or `question` (ask in chat too), or
   `wontfix` with why. When a tune's check fails, say so in the same note and fix it: `--status working --say "Heads up:
   <the change> broke <what> (<scenario>). Fixing it now."`. Notes that tune the same thing in a row ("higher", "a bit
   more", "too much"): reply to each at once; the newer quick run supersedes the older one, so only the state the owner
   keeps is checked and committed.
   A `question` puts an answer field under the note: the player's answer comes through `wait` (step 1) and the note
   reads "sent" again until you have it. `fixed` lights the window's "Reload with fixes": the player presses it when
   they want your changes (a new build; one that comes out the same as the build they play keeps its number and the
   window says nothing changed, so a `fixed` that changed no shipped file brings nothing). When the notes stop for a while or the window closes and something is owed
   (`pixelriver status`), start `pixelriver scenario run --changed` in the background.

Never reload, rebuild or close the window for the player. `pixelriver play stop` only when the user asks.

## Tweaks (the PixelRiver Editor: side panel, Edit mode, in-game menus)

The Tweaks tab and Edit mode (F8) show what the game declares with `defineKnobs` and `defineEditor`: knobs, entities to move, rotate and resize, readouts, actions, panels; the game's own
in-game menus still show over it, but its tweak menu (F10) stays closed while the Play window frames the game: the same
knobs are in Tweaks. "Keep changes" writes the changes to the game's files and tells you in one step: it arrives in
`wait` as a note named "Live edits: …" that lists each change and the files the window wrote. How to declare them,
where they show, what ships, where changes land, and what to do with such a note:
[pixelriver-editor.md](pixelriver-editor.md). A game that declares nothing gets a notice in Tweaks instead of its tabs
(what Tune, Play | Edit and Live would give, and a button that sends you a note asking for them), and no Play | Edit:
the knobs pixelriver-editor.md §1 asks for are missing (`pixelriver editor` says what is declared). Add them; never
leave it for the owner. **At M1 close, and when the surface grows, tell the owner in one line what
Tweaks holds**, from `pixelriver editor`: what they can tune live in Tune ("the hop height and sink time"), what they
can place and edit with Play | Edit ("pads and mailboxes, each with its own menu"), the Live buttons, and that Keep
changes writes it into the game.

A click on a thing in Edit mode opens its menu (the items you declared for its type). A "ran" line in a Live edits
note is an item the owner pressed; what it changed follows as changed, added and deleted lines, and a "ran" line with
nothing after it changed only the running game. Where the menu shows (on the game, in the panel, both, or Auto by the
size of the game view) is the owner's choice in the window, kept for this project on their computer
(`.pixelriver/play/prefs.json`). `pixelriver project set play.objectMenu=auto|game|panel|both` sets the default that
travels with the game (`=null` removes it; the game's `defineEditor({ objectMenu })` is the fallback under it). The
owner's choice wins: `project set` says so when they have one, `pixelriver play notes` names it in its first line, and
the next hand-over of `wait` starts with one line about it, once. Leave it as they set it.

## The look review (in Home, not in this window)

Target images, and later one character, level, UI screen or effect, are reviewed in the game's Home page, not here:
`pixelriver targets review <file|state=file>… --scope "<text>"` adds a round to the review in Home
(`#/review/target-images`) and prints the link line `**[Your turn: mark N target images](<url>)**`. `pixelriver targets
wait` collects sent feedback for one round at a time. `pixelriver play` never continues a review.
Ending a review can release unsent changes. See `pixelriver-target-art` references/look-review.md for
replies and recovery and references/game-targets.md for the summary and lock.

## Notes on a file (Files tab)

The Files tab lists the build's textures, audio, models and other files, each with its source file and, when PixelRiver made
it, its provenance (provider, model, prompt). It groups them by what each is in the game (Player, Enemies, Bosses,
World, Effects, UI, Music, Sound), from the asset pages: a file belongs to the page whose `## Files` section names it
(its path, its name, its folder, or a glob), and the page's aspect, title, tags or description say its role. Keep each
asset page's Files section listing its shipped paths, so the owner finds the player and the enemies at a click. Models get a rendered preview and a 3D viewer (turn, zoom, pan,
animations; .glb and .gltf, Meshopt-compressed included, Draco not). A note sent from it names the file (`About the
file:` with its source and how it was made). A texture note's frame is the texture itself; a model note's frame is the
view the player turned to, with the camera position and target and the model's triangles, meshes, materials, textures,
size and animations. Fix it in code, or remake the asset the way it was made (its service and prompt) and keep its
provenance. Parts a game builds in code (procedural legs, particles) are not files: the player may ask about them.

Its Find box (from seven files on) matches every word typed against a file's name, folders, source, maker and prompt,
so "player jump" finds a sheet named `torso.png` whose prompt says so; Loaded keeps the files the game has fetched. An
object whose type declares its file as an `asset` prop (`props: { sprite: { value: 'sprites/hero.png', type: 'asset',
kind: 'texture' } }`) shows that file in Files from its card in Edit mode ("Show in Files"): declare the sprite, model
or sound an editor type draws with, and the owner can go from what they see to its file. A game that declares no asset
prop has no link from an object to its file (the window cannot tell which sheet a canvas sprite came from).

## Mute

The tools row (and full screen's bar) has Mute: it silences the game in this window only (never the computer or the
browser), from the game page's first script, so a sound the game starts later is silent too, and it is kept in this
browser across reloads, restarts and new sessions. A game that declares its own mute to the kit, `definePlaytest({
sound: { muted: () => <its muted flag>, mute: (on) => <what its M key or Settings switch does> } })` (the starters
do, behind `ALLOW_MUTE`), shares one mute with the window: Mute sets the game's own, and the game's M key or Settings
switch moves the window's. Without the hook the window still silences the game. A kit copy older than the hook refuses
the key: `pixelriver kit add` refreshes it.

## Requests and records

A note that asks for something new is a user request: record it as SKILL.md says for requests (`pixelriver wiki request`;
after done it becomes M<n+1>). A note that judges an area ("the music is great now", "fights still drag") is a verdict:
`pixelriver wiki verdict "<their words>" --on <area> --verdict <v>`. A note that changes the look or feel the user approved is their decision: carry it
into the wiki page that holds it (art/direction.md, design/controls.md, a mechanics page) as you would a chat answer.

`pixelriver play notes` lists the session's notes, statuses and your last words (`--full`: each note as `wait` printed it).
Files: `.pixelriver/play/<session>/session.json`, `notes/<n>/note.json` (name, points, the player's answers, frame,
context), `frame.png`, `marked.png` (`marked-<rev>.png` once edited), `thread.json` (your replies), `delivered.json` (the revision and the answers `wait`
handed over), `verdicts/<n>.json` (the owner's answer to the checkpoint, with your reply).

The window's page (not the game's frame) carries a frozen `window.__pixelriverPlay` for a script that drives the window,
such as a browser test: `capture()` (the game view, at most 2048 px a side), `canvas()` (the game's canvas frame),
`kit()` (true once the game's playtest kit answered), `editor()` (the Tweaks state, with the open object menu and
where it shows) and `tab()` (the open tab). A game
never needs it, and no shipped build has it.

A game without the playtest kit (Babylon Lite, a hand-rolled loop the kit does not own) still plays and sends notes,
without pause, game state or events.
