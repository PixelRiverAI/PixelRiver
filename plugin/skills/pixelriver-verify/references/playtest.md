# Deeper playtests: scripts and scenarios

`pixelriver playtest` covers loading, rendering, input response and sound with a short key list: a brisk first pass, never the whole inspection.
For anything deeper (reaching level 3, a boss phase, holding a key for exact frames, a pause/resume
round trip, facing while turning) drive the game's **playtest kit** (`window.__playtest`, dev builds)
with a JSON step list. Full reference: pixelriver-build `references/playtest-kit.md`; every step shape:
`pixelriver playtest script --help`.

## Contents

1. Running a script
2. Templates
3. Patterns
4. Sizes, sheets and the critic packet
5. Turning a check into a committed scenario
6. Reading the results
7. Games without the kit
8. Slow captures and slow gates
9. One game for the player and for the checker
10. Download weight

## 1. Running a script

`pixelriver playtest script scripts/<name>.json` launches one browser, opens a fresh game (seeded with
`--seed N` or the file's `seed`, paused once ready), runs the steps and writes `report.json` plus
screenshots to `.pixelriver/playtest/<timestamp>/` (the first output line names the folder). It starts the
dev server on the project port and stops it afterwards (or reuses one already running there, and
starts its own when that one stops under it);
`--url <url>` targets another server, `--preview` a `vite build --mode playtest` build (its own folder
per run; `--reuse-build` skips an unchanged build), `--prod` the production build without the kit.
Exit 1 when a step or an `expect` fails. A scenario file runs as a script too.

A script is written before you see anything. To decide each move from the last picture, play move by move:
`pixelriver playtest step <session> new [--from <setup scenario>]`, then `"<moves>"` as often as you like, then `end`. The
page stays open between the calls, and each returns the end picture, a strip of what happened and the events heard.
Moves are words: `"right 30, right+space 14, wait 20, enter, click 640x360"` (a key and its frames, 60 a second; a key
alone is one tap). At a phone size (`--size phone-portrait`) the picture is drawn at twice the size, so halve a point you
read off it. It shows where a player gets lost; it cannot judge timing or feel. End the session: an open one keeps a
browser busy.

## 2. Templates

Pause freezes the run (state before and after, a capture):

```json
{ "steps": [
  { "act": "start" },
  { "tick": 90 },
  { "keys": ["Escape"] },
  { "state": "game" },
  { "tick": 60 },
  { "screenshot": "paused" },
  { "expect": { "state": [{ "path": "game.paused", "op": "==", "value": true }], "events": [{ "name": "screen", "data": { "screen": "pause" } }] } }
] }
```

Motion review as an input sequence (captures during each transition):

```json
{ "seed": 2, "steps": [
  { "inject": "play" }, { "tick": 10 }, { "screenshot": "01-idle" },
  { "keys": { "down": ["ArrowRight"], "frames": 6 } }, { "screenshot": "02-start-right" },
  { "keys": { "down": ["ArrowRight"], "frames": 30 } }, { "screenshot": "03-running" },
  { "keys": { "down": ["ArrowLeft"], "frames": 4 } }, { "screenshot": "04-turning" },
  { "tick": 20 }, { "screenshot": "05-released" },
  { "state": { "path": "game.player" } }
] }
```

Real buttons, focus and a reload (the touch version runs with `--sizes phone-portrait`):

```json
{ "steps": [
  { "tap": "#play" }, { "tick": 30 },
  { "click": "#settings" }, { "click": "#music-off" }, "blur",
  { "storage": true }, "reload", { "storage": true },
  { "screenshot": "after-reload" }
] }
```

## 3. Patterns

| Need | Step |
|---|---|
| Hold a key for exact frames | `{ "keys": { "down": ["ArrowRight"], "frames": 30 } }` (the clock is paused while keys go down) |
| Tap a key | `{ "keys": ["Enter"] }` or `{ "keys": { "press": ["Enter", "Space"] } }` (2 frames each) |
| Reach late content | `{ "inject": "boss" }`: a setup scenario the game declares with `definePlaytest` |
| Wait for a game event | `{ "watch": { "event": "wave_start", "maxFrames": 3600 } }` (`hit: false` = it did not happen) |
| Capture a fast effect | `tick` to the frame before, then `tick 1` + `{ "screenshot": { "name": "impact-1", "settleMs": 0 } }` repeatedly |
| Compare two branches | `snapshot` → try A → `state` → `restore` → try B (needs the game's snapshot/restore hooks) |
| Prove input → effect | `state` before and after the `keys` / `act` / `click` step, not just pixels |
| A real button or touch | `{ "click": "#play" }`, `{ "tap": "#play" }`, `{ "click": { "x": 640, "y": 360 } }`: fails when another element is at that point (a covered button, or one under a `pointer-events: none` layer) |
| Keys after a button click | `"blur"` first: otherwise Enter or Space goes to the focused button |
| Settings survive a reload | change it with real input, `{ "storage": true }`, `"reload"`, `{ "storage": true }`, screenshot |
| URL parameters | `{ "goto": { "query": { "level": "3" } } }` (with `--prod`: proves a dev-only override is ignored) |
| Drag, swipe, flick | `{ "drag": { "from": [60, 300], "to": "#slot", "ms": 250 } }`: real touch on phone sizes, mouse on desktop, up to 60 moves spread over `ms` (`"moves"` for more) |
| Rotate, resize | `{ "viewport": "rotate" }` or `{ "viewport": "phone-landscape" }` on the live page, then a `screenshot` (named `<name>-<size>@WxH.png`) |
| Tab hidden and back | `{ "visibility": "hidden" }`, `{ "visibility": "visible" }`: each result has a music verdict (`music paused`, `music resumed`; `(ducked…)` while the game is paused behind its menu) |
| Gamepad | `{ "pad": { "press": ["a"] } }`, `{ "pad": { "hold": ["rb"], "stick": [-1, 0], "frames": 30 } }`, `{ "pad": "release" }`, `{ "pad": "disconnect" }`: a stub standard pad; each change waits 2 animation frames with the clock paused, then ticks `frames` (1). Buttons: `a b x y lb rb lt rt select start ls rs up down left right`. Works under `--prod` |
| Hold a pointer | `{ "pointer": { "down": "#fire" } }` … `{ "pointer": "up" }`: held across the steps between (touch on phone sizes) |
| Aim | Declare an action for it (`act`) |
| Repeatability | Same `seed`, same steps → same game; `pixelriver sweep <script> --seeds 10 --win "<path> == <value>"` for a win rate with its 95% interval |
| A DOM screen (pause, game over) | `screenshot` waits 250 ms of wall time by default so the overlay finishes animating |
| A long run (a bot, a sweep) | `tick` and `watch` are split into ~1 s calls; a timeout names the frames reached and the frames/s |

## 4. Sizes, sheets and the critic packet

- `--sizes all` (or `"sizes": "all"` in the file) runs the script at desktop 1280x720, phone-portrait
  390x844, phone-landscape 844x390 and small 360x640; phones get touch, `isMobile` and a 2x display.
  Shots are named `<name>-<size>.png`; `report.json` has a block per size. `pixelriver playtest . --sizes auto`
  does the same for the production check. `--sizes auto` is desktop plus the phone sizes of the recorded
  `orientation` (a landscape-only game never runs portrait behind its rotate card); `all` adds the other
  orientation and small.
- A long run in the foreground (`--sizes all`, many `--keys`, a long script) can outlast the shell tool's timeout
  (2 min by default, 10 at most), which kills it from outside: its browser, server and browser turn are left to time
  out and no report is written. Pass `--max-seconds` about 20 s under that timeout (`pixelriver playtest . --sizes all
  --max-seconds 100` for 2 min; `playtest script` takes it too): at the limit the run cuts what is still running (a
  script's step in progress, a wait or a key held on wall time included, ends there: its page is closed), closes its
  browser and server, writes the report of what finished, names what it cut (not checked, never passed: NOT CLEAN, or
  a script's NOT ok) and exits 3, or 1 when what did run failed; either way its last line gives the `--sizes` that
  runs the rest (with `--reuse-build` when the run built the game), or for a script without sizes says to run it
  again with more time. Cut before any size (or step) finished, it writes no report.
  The time left also caps the wait for another run's build, the build, the dev server's start and the browser
  launches; what still runs after the limit (closing pages, the browser and the server, a script's last readings of
  its page) is what the 20 s leave room for.
- The other sizes and the smoke paths run two at a time (in turns when the first size's captures were slow,
  or under 4 CPUs). A page whose screenshot timed out runs again alone, and only that result counts (when
  `--max-seconds` cuts that run, the page is named as cut, never by its first result). A page
  that loaded and then stalled says "load ok | capture timed out", and that line, a smoke path's "could not run" line
  and the verdict name the other test browsers running ("renderer starved; 93 other headless Chromium processes
  running") when they can be counted: Playwright's Chromium and headless shells only, never the user's own browser.
- A page that timed out (a screenshot, a kit call) is asked, before it closes, for the CSS filters its canvas is
  redrawn through: a `backdrop-filter` over the canvas or a `filter` on it (an identity such as `blur(0px)` is left
  out). A screen hidden at that moment that covers the whole view with a real `backdrop-filter` (a pause or settings
  menu) is named too, as the likely cost when it shows. A script run asks again at the screenshot that stalled it,
  and a step that timed out with no stall after it gets the filters on its own line. The verdict, the script's stall
  line and the critic packet's notes and warnings name one ("div#menu has backdrop-filter blur(3px) over 100% of the
  canvas"): take it off and run again, as it stalls the size alone too.
  With none named, a screenshot that timed out is the software renderer: no load failure, and by itself no reason to
  change the game. A page that "stopped answering" alone too may have a blocked main thread: look for a loop that
  never yields. A script run stops a size at a screenshot that timed out, with one line, instead of failing every
  step after it.
- `--sheet` writes `sheet.png`: one row per shot, one column per size. `pixelriver sheet <out.png> <files|folder>`
  tiles any PNGs (`--by-size` groups `<shot>-<size>.png`).
- `pixelriver critic packet --round <n>` writes the whole critic capture set (title, 3/10/60 s after a real
  Start, the declared setup scenarios, all four sizes, sheets, target comparisons, numbers, a brief).
  `--play <steps.json>` loops the game's play input from Start during the timed shots; without it the
  first bot the game declares plays them (`--bot <id>|none`), the kit counting its events after Start
  ("the opening drove nothing" when none fired). Steps may wait with `{"until": {"event": "<name>"}}`.
  "no --play" is warned only when neither a bot nor `--play` drove the opening.
- `--keys` on `pixelriver playtest` is an input probe: each key costs 3 full-page captures (a warning above
  20 keys). Use `Key:ms` to hold and `wait:ms` to pause; reach deep states with a script, never a long
  key list.

## 5. Turning a check into a committed scenario

When a check proves a plan task or an `## Asked for` item, save it as `pixelriver/scenarios/<name>.json`
with `name`, `proves` (the item it is evidence for), optional `inject`, `seed` and `sizes`, the
`steps`, and a final `expect` (events, objectives, counters, countersAtMost, state, holds).
`pixelriver scenario run` then guards it: `--quick` on the commits between milestone closes when the change reaches
it, `--all` at milestone close and Finishing (`--jobs 4` runs four at once). List it in
`pixelriver/wiki/tech/verification.md`.

## 6. Reading the results

- Open each PNG (or the sheet) and describe it before judging it: scene, HUD values, entities, effects.
- Pair every visual claim with the state that proves the mechanism (paused flag, score delta,
  boss phase), and every state claim with a screenshot when a player would see it.
- Uncaught errors appear in `final.errors` (with the frame) and fail every scenario; console and
  page errors are listed too, and `failedRequests` names every 404 with its URL. Each is a bug until
  fixed or explained. `consoleWarnings` are unique texts with counts; an asset or animation warning
  ("Texture has no frame", "Missing texture") blocks done. `pixelriver playtest .` ends with `CLEAN` or
  `NOT CLEAN: <reasons>`, and its pad and touch smoke lines say which input answered.
  Check nonblocking console warnings alongside the verdict, especially WebGL errors that can hide a missing draw.
- `audio`: each file fetched, decoded and started (`files`), music apart from sound effects
  (`music.startedAfterFirstInput`, `music.resumedAfterPause`) and `warnings` (an AudioContext never
  resumed, music started only before the first input: both silent in a real browser).
  `--audio-coverage` adds the shipped audio files that never started and, when the game publishes them
  (`window.__gameSounds`, `window.__gameSfx`), its named code-made sounds that never played, merged across sizes.
- `legibility` (per size): the smallest DOM text and tap target in CSS px on screen; a warning under 12 px
  text or 44 px targets at a phone size is a real phone bug. The size of text drawn on a canvas is not measured.
- The legibility block also flags DOM boxes marked `data-hud`, `data-action` or `data-ui-zone` outside
  the viewport, clipped contents, overlapping siblings or overlap with an explicit `data-play-safe`
  rectangle, and blocked action centres. A game on the starters' toolkit adds what it measured of its own screen, drawn
  words and signs included (`game.menu.faults`: which two things, and by how many px). `pixelriver scenario run` prints
  each once as `screen warning:`, whatever the scenario was for. Only a state some scenario reaches is measured, so take
  each screen there at its fullest, at phone size. Verify warnings in the named frame. Use screenshots for other
  canvas UI and `pixelriver guide ui-review` for the fresh reader and state comparison.
- `ui-system` (per size): the counts of font sizes and font families in the DOM UI and the layout properties it
  animates; a warning above 6 sizes on one screen or 2 families, and on each animated layout property. Never a failure.
  Text and motion inside an element with the attribute `data-playfield` are the game, not its UI, and are left out; UI
  drawn on a canvas is not counted. `sizes.peak` names the screen with the most.
- `resizes` and each `drag` / `visibility` step's result: what the page saw (its new size, the drag's moves
  and time, the AudioContext states after a hidden tab).
- `inputVerdict` of `pixelriver playtest`: `yes` (pixels, sounds or page text answered a key), `no`, or
  `inconclusive` (the scene moves by itself as much as with input: prove input with a script).
- `renderer`: playtests, scripts and the gate run on SwiftShader unless `PIXELRIVER_PLAYTEST_GPU=1` (the machine's GPU);
  `look`, `playtest step` and the packets for critics, target and scene judges use the GPU whenever there is one, and
  name the renderer on their sheets. A half-drawn sprite in a kit-stepped software capture can be the renderer: confirm on
  a production capture.
- `gpuCheck` (machines with a GPU): FAILED means a frame with detail on SwiftShader is blank on the GPU, or a
  scenario fails only there (players see it); the line names both PNGs. A DOM HUD drawn the same on both is left out,
  and a kit-stepped frame that looks blank, or steps that fail only on the GPU, are taken again: the frame is looked at
  over the page's own wall time (held while the retake works the page: a busy machine moves no effect past the looks),
  up to as long as SwiftShader took to get there (a CSS or setTimeout splash, fade, menu, or a DOM card
  shown after a click or an event), and only a frame blank at every look fails; each input and check of a GPU-only
  failure waits until SwiftShader's time there. A frame only one GPU take saw blank, or the retake did not reach, is
  `pending` ("not compared", owed next run), never FAILED and never ok. A script's shots after its first `resume` or `dilate`
  are not compared (different game time). `pixelriver playtest`'s GPU session keeps the SwiftShader session's wall time. It
  makes playtest NOT CLEAN, a script run NOT ok and the gate not green, and blocks done (a scenario's until a check
  passes it); a later run with the check off, not run or pending (`PIXELRIVER_PLAYTEST_GPU=0`: the user's word or a broken
  driver only) never clears that. GL errors in `consoleWarnings`
  ('[.WebGL] GL_INVALID_…', 'WebGL: INVALID_…') are WebGL calls the browser refused: reported, fix them.
- `capture` (every playtest, script and scenario run; per size): the canvas's CSS size and backbuffer,
  DPR, the WebGL drawing buffer, the render targets the game draws into, draw/triangle/texture counts,
  and `timing` (load, first frame with its shader waits, sim with frames stepped, screenshot readback).
  A `capture warning` names a cost: a backbuffer bigger than CSS size x DPR, or render targets bigger
  than the canvas (a post-processing composer sized at a higher pixel ratio than the renderer). Read it
  before guessing why captures are slow; then `pixelriver perf probe` (section 8). A game may add what only
  it knows with `window.__pixelriverRender = () => ({ pixelRatio, composer: { width, height, pixelRatio },
  shadows: { casters, mapSize }, … })` (dev only; any engine), or the same object as the kit state's
  `game.render`.
- `final.stale`: the page stopped answering at the end; `final` is the last state a step read.
- `kit absent`: the page had no kit (a production build, `vite preview`, or the kit is not wired).
- `words` (ship-check): `words-residue` and `words-zero` are errors (placeholder, starter or assistant text, a
  zero-value floater in a string a player can reach); `words-stock`, `words-drift` and `words-default-name` are
  warnings to read against the word sheet (`pixelriver-polish` references/words.md).

## 7. Games without the kit

A Vite game whose loop the kit can own through its phaser, three or canvas binding wires it first
(`pixelriver kit add`, then the snippet it prints). A Babylon Lite game (the `babylon` starter) writes `playtest kit: n/a (no binding yet)`;
anything else (no bundler, a non-Vite toolchain, an engine that owns its loop) writes
`playtest kit: n/a: <reason>` in `tech/verification.md`. Their evidence is `pixelriver playtest` (with
`--sizes auto --sheet --audio-coverage`) plus `pixelriver playtest script <steps.json> --prod`, which runs the
production build without the kit: `click`, `tap`, `drag`, `keys` (held for wall time), `blur`, `reload`,
`goto`, `wait`, `storage`, `viewport`, `visibility` and `screenshot` all work there. Wall-clock timing makes such checks
flakier, so give them margins. For anything those steps cannot reach, a dev-only Playwright script in
`scripts/` (never shipped) that drives the dev server, reading the game's dev-only `window.__pixelriver.state()`
if it has one.

| Need | Pattern |
|---|---|
| WebGPU game (babylon) | `pixelriver playtest` re-runs it in a WebGPU-capable browser by itself; in your own script: `chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] })` |

## 8. Slow captures and slow gates

Measure before guessing: shrinking models and textures did not fix one game's screenshot
deadlines; a composer at twice the renderer's pixel ratio and canopy shadows did.

1. Read the `capture` line of the slow run: its time split says whether load, the first frame
   (shader compile), the simulation or the screenshot readback is slow, and its warnings name a
   backbuffer or render target bigger than the canvas.
2. `pixelriver perf probe` (20 s of the game's own loop; `--scenario <name>` starts from that scenario,
   `--seconds N`, `--size phone-portrait`, `--json`): frame time percentiles, draw calls and triangles
   per frame, texture memory, render targets, readback per screenshot and the **likely top cost** in
   plain words, with the other costs after it. Fix the top cost, probe again, then run the gate.
   Loading and hitches (a freeze at Play, at the first explosion): `pixelriver perf hitch` (a cold GPU browser, the
   title, Play to playable and each `hitch` scenario's events, first use and repeat, each freeze with its cause).
   A frame no program link, upload or load explains is split by the page's long-animation-frame entries: style,
   layout and paint of the DOM (a HUD, text or SVG overlay that changed: draw it on the canvas or move it by
   transform), a script (the longest named), a garbage collection (the JS heap fell), other main-thread work, or
   time off the main thread; read the split before guessing. A session that spiked plays a second round, and the
   report says whether the spike came back or comes and goes (`--rounds 3` after a fix). A setup scenario that
   starts a run from the title is played from the title: the run loads the page again when the game in play
   refuses it.
   Which number: the gate, the budgets and milestone close read perf hitch's own frame sampler and GL program log;
   its `kit frames:` line (the kit's `hitches()` ring) says which game step or paint took a long frame and what
   fired in it, and on a paused-clock scenario run it is the only frame timing. Neither counts the driver's own
   kit calls (an inject until it settles, state reads, actions) as a game frame.
3. Gates mid-milestone: `pixelriver scenario run --quick` (the commit gate between milestone closes) runs the
   scenarios the pending change reaches plus the smoke set, one size each, within about 90 s, and says what it left
   owed (`owed:` on the status line and in `pixelriver status`; pixelriver-build references/playtest-kit.md §5).
   `pixelriver scenario run --changed` runs only the scenarios whose exercised source
   files changed since their last green run (the files are recorded from each run on the dev
   server) plus the smoke set (`smokeScenarios` in pixelriver/project.json), and pays what is owed: start it in the
   background when the quick run or the status line says it is due, or when the owner pauses. A quick run pre-empts
   it (`gate-preempted`: pre-empted, not failed; run it again later), never `--all`; the full gate (`--all`) stays
   required at milestone close and Finishing. Every run prints its expected duration first (`estimate: about 7 min for 65 scenario
   runs …`), so a long gate reads as expected, not as a hang. Run gates in the background
   where the host allows it (Claude Code: run_in_background) and wait for the result; never start a
   gate while one runs (it refuses), except the quick run above.
4. Failures are filed by cause after the name: `[game bug]`, `[intended change?]` (the design pages
   changed since it last passed: update the scenario to the new design, or fix the game, and say
   which) and `[environment/capture]` (a screenshot that ran out of time, a server gone, a page that
   finished no frame beside other runs: the capture or the machine, not the game logic). The gate has already re-run
   such a scenario alone once, one that ran out of time with twice the time (limits and exit 3: playtest-kit.md §5; what a
   commit does then: pixelriver-build references/commits.md). Late again on a busy PC it is not proven: run it when the PC
   is quiet. One that stalls there too is a bug in the game.
   Keep the gate parallel rather than switching to `--jobs 1` for good. A page the dev server reloaded under a run
   reruns once on a fresh page at any `--jobs`; a reload again there is a `[game bug]` only when no file of the game
   changed during the run, or the run was on a frozen build. While ledger helpers that edit the source are out (critics,
   reviewers and auditors do not count), the gate runs on the frozen preview build by itself (its first line says so;
   `--dev` keeps the dev server).
5. A fix that did not help is recorded so no later session tries it again:
   `pixelriver wiki tried "<idea>" --result "<what you measured>" --on "<the open problem>"`.

## 9. One game for the player and for the checker

Scenarios, captures, the critic packet and the hitch run are all automated. They prove the game only when the game
they drive is the game a player gets. A game that behaves differently when it is being driven makes every capture
evidence of something else.

**What the kit is for.** Setup and reading: the owned clock and the seed, `definePlaytest` state, declared setup
scenarios (`inject`), actions (`act`), objectives and events. A setup scenario builds its state through the game's
own code (the functions the level loader and the spawner call). The kit is never a second code path: it does not
switch a rule, shorten a level, skip or soften an effect, change a spawn table, grant a retry, or start or mute
audio.

**A divergence** is game code, outside the kit's folder (`src/playtest/`) and outside dev-only code, that:

- reads `navigator.webdriver`, or tests the user agent for a headless or automated browser;
- tests the WebGL renderer string (SwiftShader, llvmpipe) and changes what the game does or shows;
- reads the kit's global (`window.__playtest`) or asks whether the kit is present, to branch gameplay, timing,
  difficulty, content, audio or effects;
- honours a URL parameter or a storage flag in production that changes the rules (`pixelriver ship-check` already
  flags a URL read that ships);
- takes a shortcut only when driven (an intro skipped, a fade cut, a level shortened for the capture).

A kit file edited by hand to clear a check is the same thing from the other side: put it back
(`pixelriver kit add --force`), fix the game, and record the cause (`pixelriver wiki learn`, `--pixelriver` when the
kit is at fault).

**Not a divergence:** code inside `if (import.meta.env.DEV) { … }` (the build drops it); the determinism the kit
gives (a seeded random source and a stepped clock run the same game logic); a quality setting chosen from something
measured that any player's machine can show (frame time, device memory, `prefers-reduced-motion`).

**One recorded exception.** A renderer read that only lowers a quality setting is allowed when it is written, with
its reason, on a decision page (`decisions/renderer-fallback.md`), in `pixelriver project set
ship.rendererFallback="<why>"` and in the final report.

**Waivers are listed and counted.** A waiver covers one finding, names it and gives a reason a reviewer could
check. The final report lists every one with its reason (`pixelriver project show` prints the `ship` block). Only
waivers that silence an error are counted: `ship.urlParams`, `ship.urlDependency`, `ship.templateColors`, each
`ship.words.<rule>` waiver that answers an error, and all
`ship.inputCoverage.*` keys together as one (a key per action is the normal way to declare a touch input read
another way). `ship.rendererFallback` and `ship.weight` are listed, not counted. Commit-gate reasons (the `Wiki-unchanged:` and `No-learnings:` commit trailers) and a gate committed
over as skipped are listed, not counted. More than five counted is a known gap in the final report (fix instead of
waiving where you can), not a stop.

**Checking it today:** `pixelriver ship-check` warns `automation-branch` for each such read and `kit-edited` for a
changed kit file, and ends with the waiver list (`waiver-cap` above five). Third-party code is not searched
(a file under `vendor/` or `third_party/`, a `.js` file under `lib/`, a `.min.js` file, a one-line bundle): a note
names those files (one that is the game's own: `--src <file>`, or move it out of `lib/`). `pixelriver wiki note final` prints the check's result, its `weight:` line, the waiver list and
the commit-gate reasons under the note. Read every hit; compare the opening of `pixelriver playtest .` (the
production build) with the dev run's captures at the same moments. A renderer artefact is "not a game flaw until a
production capture shows it" only while the game does not read the renderer.

## 10. Download weight

A web game is judged on how long Play takes on a portal or a phone, and generated assets arrive oversized (a
1024 px sprite drawn at 64 px, music as WAV, three font weights for one title). Frame time has its own commands;
weight is measured from the production build.

`pixelriver ship-check` prints the `weight:` line and its `weight-*` warnings (`pixelriver playtest .` builds the
production build into `dist/` first):

```text
weight: 8.4 MB in 212 files (images 5.1 MB, audio 2.2 MB, fonts 0.3 MB, code 0.8 MB); largest: assets/bg-storm.png 1.9 MB
```

The line gives the total, the bytes of images, audio, fonts and code, and the largest file; `--json` holds the same
as its `weight` block. Bytes on disk are the
upper bound of what a player downloads: a host compresses text, while images, audio and fonts are compressed already.

| Measure | Starting budget | The usual fix |
|---|---|---|
| The whole of `dist/` | 15 MB | resize and re-encode the largest files first |
| One file | 2 MB | split a sheet, lower a texture, re-encode a track |
| An image's pixel size | at most twice the size it is drawn at: compare the file's pixel size (any image viewer shows it) with the on-screen sizes on `art/direction.md` | resize it (a 64 px sprite ships at 128 px) |
| Music and long ambience | compressed (OGG, MP3 or M4A), never WAV or AIFF | re-encode; keep the levels (`pixelriver audio levels`) |
| Fonts | 2 families, 4 files | drop unused weights |
| 3D models | textures at the size the camera needs | `pixelriver model optimize <in.glb> --out <out.glb>`, then `pixelriver model check` |

- These are starting values, not measured limits: a game that needs more says so, with its numbers, in the final
  report. Above 60 MB in all, ask the user or record a known gap: `weight-total` is an error there until
  `pixelriver project set ship.weight="<why>"` records the reason. The other `weight-*` findings are warnings:
  `weight-file`, `weight-audio` (WAV or AIFF above 1 MB, or as music), `weight-image` (above 1024 px on a side
  when every on-screen size on `art/direction.md` is under 256 px; sheets and full-screen pictures are left out)
  and `weight-fonts` (a face in two formats counts once).
- Measure at the first content milestone and again at Finishing, and write the total, the largest file, and the
  image and audio bytes the `weight:` line printed in the milestone's log line (`pixelriver wiki log`) and the final report.
- Never trade the look for bytes without looking: after a resize or re-encode, capture again and compare with the
  target (`pixelriver compare`).

Idea adapted from tasteskill (MIT) by Leonxlnx.
