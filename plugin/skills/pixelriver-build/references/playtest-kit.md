# Playtest kit (`window.__playtest` version 2)

Deterministic control of, and a view into, the game in dev builds: a fixed-step clock you can pause,
tick, fast-forward and watch; seeded randomness; declared objectives, actions and setup scenarios;
events; snapshots; frame-stamped errors. `pixelriver playtest script` and `pixelriver scenario run` drive it.
Production builds tree-shake it away (`dist/` keeps no trace of it).

**Scope: the kit and the scenario gate are required for a Vite game whose loop the kit can own
through its phaser, three or canvas binding (the phaser/three/canvas starters, or a hand-rolled Vite
game with its own rAF loop).
Babylon Lite games (the `babylon` starter) are `playtest kit: n/a (no binding yet)`: the kit has no
Babylon Lite binding, `pixelriver kit add` refuses them, and they use `pixelriver playtest` (which re-runs a
WebGPU game in a WebGPU-capable browser) plus the dev-only `window.__pixelriver` hook. For anything else
(no bundler, a single index.html, a non-Vite toolchain, an engine that owns its loop such as Kaboom
or classic Babylon, a non-web engine) write `playtest kit: n/a: <reason>` in `tech/verification.md`
and use `pixelriver playtest` plus ad-hoc scripts as evidence: the gate and its "0 skipped" rule do not apply.**

Contents: 1. Install and wire · 2. Declare: `definePlaytest` · 3. The `window.__playtest` API ·
4. Scripts · 5. Scenarios (the commit gate) · 5b. Feel: the `hit` event, bots and `pixelriver feel check` ·
5c. Motion: how the game moves, as feel rows · 6. Recipes · 7. Gotchas

**Which command when:** `pixelriver look [<scene or setup>...] [--beside <picture>]` to see a change on the real
graphics card in one sheet (never evidence); `pixelriver playtest step <session> new [--from <setup scenario>]`, then
`"<moves>"` again and again, then `end`, to play and look, move by move, in one open browser; `pixelriver playtest
script` for exact frames; `pixelriver scenario run` for what must stay true.

## 1. Install and wire

Scaffolded games already have it (`src/playtest/`, wired in `src/main.ts`). Otherwise run
`pixelriver kit add` (engine detected; `--engine phaser|three|canvas`; it refuses projects without Vite
and Babylon Lite projects),
which prints the snippet for the entry file. Re-running it is safe; never edit the copied files.

```ts
import { startLoop, definePlaytest, emit, random, now, setReady } from './playtest/index.js';
startLoop({ update: (dtMs) => game.update(dtMs / 1000), render: () => game.draw() }); // canvas, three, hand-rolled
// Phaser: import { startPhaser } from './playtest/phaser.js';
//         const game = new Phaser.Game(config); setReady(false); startPhaser(game);  // setReady(true) once the title is up
```

- `update(dtMs)` runs once per fixed step (1000/60 ms); `render()` paints and must not change game state.
- **`random()` for everything that changes the game** (spawns, AI choices, drops, crits, level layout).
  `Math.random()` only for cosmetics computed while painting. Same seed + same steps = same game.
- **`now()` (game ms) for timers, cooldowns and hit-stop**, never `performance.now()`, `Date.now()` or
  `setTimeout` for gameplay: game time pauses, ticks and fast-forwards with the clock.
- **`emit('name', data)` on every game event** a check could need: `pickup`, `hit`, `death`,
  `boss_phase {phase}`, `level_clear {level}`. Template `flow.ts` already emits `screen {screen}`,
  `run_start`, `game_over {score}`, `victory {score}`. A landed hit is always
  `emit('hit', { source, actor?, target, targetKind?, amount, killed? })` (section 5b): the feel
  contract measures it.
- Phaser: scenes, Arcade physics, scene timers, tweens and `game.loop` (so `keyboard.checkDown`,
  `Key.getDuration()`) run on game time under the kit. DOM overlays, CSS animations and `setTimeout`
  always run on wall time.

## 2. Declare: `definePlaytest`

The PixelRiver Editor (knobs, entity types with handles, readouts, panels, in-game menus, shipped settings and builders:
`defineKnobs` / `defineEditor`) is in [pixelriver-editor.md](pixelriver-editor.md): from the first playable commit the feel values are knobs; the rest is for an owner who edits in the play window (its §1). Actions declared here become its buttons when they have a `label` (and `group`): give every action a scenario uses one.

```ts
definePlaytest({
  state: () => ({ scene: flow.screen, score, lives, level, boss: boss && { phase: boss.phase, hp: boss.hp } }),
  entities: () => [{ id: 'player', x: p.x, y: p.y }, ...enemies.map((e) => ({ id: e.id, type: e.kind, x: e.x, y: e.y }))],
  objectives: [
    { id: 'win', describe: 'The victory screen shows', done: () => flow.screen === 'victory' },
    { id: 'boss_phase_2', describe: 'The boss reaches phase 2', done: () => (boss?.phase ?? 0) >= 2 },
  ],
  scenarios: {                     // setup only: a starting point for inject(), never the outcome
    'level-3': () => { flow.start(); game.loadLevel(3); },
    boss: () => { flow.start(); game.loadLevel(5); game.player.x = 900; },  // the arena door, boss at full HP
    'final-level': () => { flow.start(); game.loadLevel(LAST_LEVEL); },
  },
  actions: {                       // what a player's input maps to, where keys cannot express it well
    start: { legal: () => flow.screen === 'title', apply: () => flow.start() },
    aim: { params: { x: 'world x', y: 'world y' }, legal: () => flow.screen === 'play', apply: (p) => game.aimAt(+p.x, +p.y) },
  },
  bots: {                          // bot policies a {"bot": "<id>"} step starts (section 5b; idle is built in)
    novice: { describe: 'A first-timer on the active hero', privileges: { controls: 'active character', reactionMs: 300, aim: 'assist', info: 'screen' },
      start: (p) => autopilot.start({ reckless: p?.reckless === true }), stop: () => autopilot.stop(), update: (dt) => autopilot.step(dt) },
  },
  snapshot: () => game.save(),     // optional pair: plain JSON of everything a step changes
  restore: (blob) => game.load(blob),
  reset: (seed) => game.newRun(), // optional: rebuild the run for reset(seed)
});
```

- Additive: call it from several modules. Duplicate action, objective, scenario or bot ids throw, and so
  does a second `state` / `entities` / `snapshot` / `restore` / `reset` hook.
- Objectives are evaluated after every step; a false → true edge emits `objective_complete {id}`.
- Keep `state()` small, JSON-only and cheap; it is what paths in checks address (`game.*`).
- A setup scenario runs synchronously while paused; the next tick starts from it.

### Input recording: `definePlaytest({ input })`

The Play window records the input of a fresh run (from the moment the game is ready; in the starters a mouse move while
the game still loads waits and acts once the boot is over, or first when other input comes during the boot, which then
ends the recording) and sends it with each note, so `pixelriver play replay <n>` can run it again on the build the note
was played on. It needs the game's input adapter: the one place where its keyboard, pointer, touch, pad and menu input
changes game state (the kit's capability `inputRecording`; without an adapter, or with an older kit, a note says why it
has no replay). The starters have it: `input: recording(<fingerprint>, <tolerance>)` in `src/main.ts` (core/testhook.ts and
core/input.ts make it, in dev and playtest builds only; a production build leaves it out). Keep it working when you
change input:

- Every input changes the input state in core/input.ts, never in a listener of the game's own: the canvas's taps and
  hovers through `input.onPointer(canvas, fn)`, touch controls through `input.touchButton` / `input.touchAxis`, what the
  interface presses, sets and focuses through `input.control(...)` and `input.onControl(fn)` (ui/menu.ts), the pause when the player leaves (the tab hidden, the focus gone) through `input.away()` and `input.onAway(fn)`
  (core/flow.ts). A control of your own gets `data-replay="<id>"` and goes through `input.control`; one that changes
  no game state gets `data-replay="none"`. A click on any other control, a key typed into a text field and pointer lock
  end the recording (the note then says why; its text and frame still save). Typed text is never recorded.
- `fingerprint` is what a replay compares, after every 60th step and at the note: stable observations only (screen,
  positions, counters, stable ids; nested objects become dotted names), never wall time, FPS, sound or allocation order,
  with an absolute `tolerance` per number that may drift. An empty fingerprint is no evidence: such a game records
  nothing.
- `settings` (schema, read, apply) are what a replay gives the game first (the starter: its saved volumes, mute and
  reduced motion); the player's browser storage is never copied.
- What a replay cannot reproduce ends the recording: `reset`, `inject`, `act`, a bot, `stage`, `restore`, a live edit, a
  resize, or a limit (36,000 frames, 50,000 inputs, 2 MB, 30 minutes). A game of your own implements the adapter's
  contract (InputAdapter in `src/playtest/playtest-core.d.ts`): `subscribe` (each input before it acts), `seen`,
  `dispatch` (a replayed input into the same handler), `replaying` (live input and pad hardware ignored until the
  replay ends), `reset` (let go of everything held: as a replay starts, and as it ends, so nothing it held steers on).
- An older game: `pixelriver kit add` refreshes the kit; its input module needs a dispatcher of this kind (InputAdapter in
  `src/playtest/playtest-core.d.ts`; the starters' core/input.ts is one to read: plugin/templates/toolkit).

## 3. The `window.__playtest` API (dev builds; every call returns plain JSON)

| Call | Does |
|---|---|
| `state()` | `{ ready, clock, game, entities?, objectives:[{id, describe, done}], counters, errors:{total, recent} }` |
| `discover()` | Declared actions (with `legal`), objectives, scenarios, events, snapshots, hooks, bots (privileges and proof label), the running bot, the clock |
| `bot(id, params)` / `bot(null)` | Start a bot policy (stopping the running one) / stop it; unknown ids are refused with the declared ones |
| `pause()` / `resume()` | Stop / restart the clock (paused still paints) |
| `tick(n)` | Exactly n fixed steps, one paint, stays paused (n ≤ 36000) |
| `dilate(f)` | Time scale 0–10 for running mode (watching a bot, slow-motion review; at most 250 ms of game time per frame) |
| `watch({event?, objective?, maxFrames})` | Step until the event fires or the objective is done; `{hit, frames, clock, firedEvent?}`; `hit:false` is normal (in a scenario: counted as hit when the event fired earlier in the run, after the last watch on it) |
| `act(id, params)` / `inject(name)` | Run a declared action / setup scenario; unknown or illegal ones are refused with what exists |
| `stage(spec)` | The game's `stage` hook places a framing's cast from plain JSON (a `{"stage": {...}}` step); refused when the game registers none |
| `sound(set?)` | The game's own mute through its `sound` hook (`definePlaytest({ sound: { muted(), mute(on) } })`): `{ ok, muted }`, `sound({ muted: true })` sets it; refused when the game registers none. The Play window's Mute and the game's follow each other through it |
| `snapshot(name)` / `restore(name)` | Game blob + clock, counters, errors, events and RNG cursor |
| `random()`, `reset(seed)`, `emit(name, data)`, `events(sinceSeq)` | Seeded RNG, reseed + reset hook, record / read events (512-entry ring) |
| `motion.start({signals, events?, maxFrames?})` / `motion.stop()` / `motion.read()` | One trace of declared motion signals (§5c): sampled now and after every fixed step, with the named events; `discover().motionSignals` lists the signals (absent in older kits). A scenario's `{"motion": …}` step drives it; `motion.setup(kind)` / `motion.boundary(kind)` bracket a setup the kit cannot see (the runner's editor steps): its events are the setup's and a new segment follows |
| `hitches({since?, clear?})` | The hitch ring: real wall ms of every animation frame (boot too) and of each step and paint a `tick` or `watch` runs on a paused clock; the latest 32 frame times and 32 hitches (50 ms or more), each with its kit frame, steps, step and paint ms and the events fired in it; wall time inside `window.__playtest` calls is the driver's and is taken off the next frame |

`clock = { mode, timeScale, frame, simTimeMs, fixedDtMs, seed }`. The CLI opens pages with
`?playtest=1&playtest-seed=<n>&playtest-paused=1`: seeded and paused from the moment the game is ready.

## 4. Scripts: `pixelriver playtest script <file.json>`

One browser, one fresh game, the steps in order; `report.json` and screenshots in
`.pixelriver/playtest/<ts>/`; exit 1 when a step or an `expect` fails. Target: the project's dev server
(default, on the port in `pixelriver/project.json`; reused if already running), `--url`,
`--cmd "<dev cmd>" --port N`, `--preview` (a `vite build --mode playtest` build in its own folder,
so parallel runs never empty each other's; `--reuse-build` skips the build when src/, public/ and the
root config are unchanged), or `--prod` (the production build without the kit: wall-time input only,
for behaviour checks); `--dir <game dir>` when the game is not at the project root. `--seed N`.
`--sizes all` (or `"sizes": "all"` in the file) runs it once per size (desktop 1280x720, phone-portrait
390x844, phone-landscape 844x390, small 360x640; phones get touch), naming shots `<name>-<size>.png`;
`--sizes auto` is desktop plus the phone sizes of `pixelriver/project.json` `orientation` (phone-landscape for
landscape, phone-portrait for portrait, both for any), so no portrait size runs behind a landscape game's
rotate card (a size that does gets a note); `desktop-browser` (1920x969) is a real maximised window;
`--sheet` tiles them into `sheet.png`; `--audio-coverage` lists shipped audio files that never played
("no shipped audio files" when there are none) and, when the game publishes them, its named code-made
sounds merged across sizes ("2 of 9 named sounds started; never played: …"; the starters' `play(name)`
keeps `window.__gameSfx` counts and `window.__gameSounds`, in production too: game-named, as ship-check
refuses "pixelriver" in a build).
Every report has an `audio` block (each file fetched, decoded and started; music apart from sound
effects; music after the first input and after a pause), failed requests with their URLs, console
warnings deduplicated with counts ("N unique (top 3)"; GL driver noise left out; asset and animation
warnings such as "Texture has no frame" or "Missing texture" block done), the renderer, and `legibility` per size: the smallest DOM text (font-size times its CSS scale) and tap
target in CSS px, with a warning under 12 px or 44 px at phone sizes (the size of text drawn on a canvas is not
measured: check it on the shots). `pixelriver playtest --sizes` reports the same block per size.
A scenario file runs as a script (its `inject` first, its `expect` last). Keep steps files
under `scripts/`, `pixelriver/audit/` or `.pixelriver/`, not in the project root (only config JSON there is a
build input, so a steps file never forces a rebuild, but the root stays the game's).
`pixelriver playtest script --help` lists every step shape.

```json
{ "seed": 7, "steps": [
  { "act": { "id": "start" } },
  { "keys": { "down": ["ArrowRight", "Space"], "frames": 12 } },
  { "tick": 30 },
  { "screenshot": "after-jump" },
  { "inject": "boss" },
  { "bot": "novice" },
  { "watch": { "event": "boss_phase", "maxFrames": 3600 } },
  { "screenshot": { "name": "phase-2", "settleMs": 0 } },
  { "state": { "path": "game.boss" } },
  { "expect": { "objectives": ["boss_phase_2"], "countersAtMost": { "death": 0 } } }
] }
```

| Step | Meaning |
|---|---|
| `"pause"`, `"resume"` | Clock mode (`resume` runs on wall time: scripts only). A run starts paused; after `resume`, the input steps (keys, click, tap, drag, pad, pointer) hold their input over exact frames and give the clock back to wall time, so later waits play the game, and a screenshot pauses the clock for its readback and runs it again after (its step line says so): a readback of seconds never plays on with no input held |
| `{"tick": n}`, `{"dilate": f}` | Exact steps (n ≤ 36000; split into calls of about 1 s, each capped at 10 s of wall time: a slow game's timeout says how many frames ran and at what rate); time scale (`dilate`: scripts only) |
| `{"act": {"id", "params"}}`, `{"inject": "name"}` | Declared action (also `{"act": "start"}`, `{"act": "aim", "params": {…}}`); setup scenario |
| `{"bot": "novice"}`, `{"bot": {"id", "params"}}`, `{"bot": null}` | Start a declared bot policy (`idle`, no input, is built in) or stop it; the report records its privileges, proof label and frames (section 5b) |
| `{"keys": {"down": [...], "frames": n}}` | Hold real keys while paused, tick n, release: native input over exact frames (`"down": []` = tick n) |
| `{"keys": {"press": [...]}}`, `{"keys": ["Enter"]}` | Tap each key in turn: down for 2 frames (`frames` sets it) |
| `{"click": "#play"}`, `{"click": {"x", "y"}}`, `{"tap": …}` | A real mouse click or touch at the element's centre (CSS px for x, y), then tick `frames` (default 1; `{"tap": {"x": 495, "y": 350}, "frames": 2}` works too). Fails when another element is at that point (covered, or `pointer-events: none` inherited from a HUD layer): that is a real input bug |
| `{"drag": {"from": [x, y] \| "#sel", "to": …, "via"?, "ms"?: 250, "pointer"?, "frames"?}}` | Press, up to 60 moves spread over `ms` (one a frame up to 1 s; `"moves"` for more; with the kit on game frames, `--prod` on wall time), rest a frame, release. Touch on phone sizes, mouse on desktop (`"pointer"` overrides). `from` must be hittable like a click; `to`/`via` selectors are found after the press (a slot shown on pickup works) and `to` again before the last move |
| `{"viewport": "phone-landscape" \| "844x390" \| "rotate"}` | Resize the live page (`rotate` swaps width and height: a real `orientationchange` on phone sizes), settle 250 ms, tick 1; later steps and shots run at the new size (shots named `<name>-<size>@844x390.png`). The page keeps its device (touch, DPR) |
| `{"visibility": "hidden" \| "visible"}` | The tab hidden or shown (`visibilitychange`, `document.hidden`, blur/focus); the result has the AudioContext states, `<html data-music>` and a verdict (`music paused`, `music resumed`, `music kept playing`; `music resumed (ducked…)` when the game sits paused behind its menu) |
| `{"pad": {"press": ["a"]}}`, `{"pad": {"hold": ["rb"], "stick": [-1, 0], "frames": 30}}`, `{"pad": "release"}`, `{"pad": "disconnect"}` | A stub standard gamepad (`navigator.getGamepads()`, connected on first use with `gamepadconnected`). Each change waits 2 animation frames with the clock paused (the game's rAF pad reader runs; `window.__gameInput.pollPad()` is called first when the game has it), then ticks `frames` (default 1). `press` taps each button in turn; `hold` and `stick` (left stick, -1..1, y down) stay set until `release`. Buttons (standard mapping 0-15): `a b x y lb rb lt rt select start ls rs up down left right` |
| `{"pointer": {"down": "#sel" \| [x, y], "frames"?: 1}}`, later `{"pointer": "up"}` | Press and hold a real pointer (touch on phone sizes; `"pointer": "touch"\|"mouse"`); the steps between run with it held (a held-input bug through a `blur` or a pause), `up` releases it |
| `"blur"` | Unfocus the focused element, so keys reach the game and not the last-clicked button |
| `"reload"`, `{"goto": {"query": {...}, "path"?}}` | Reload, or load with query parameters; localStorage is kept and the game restarts (seeded, paused) |
| `{"wait": ms}`, `{"storage": true \| "key"}` | Wall time: on a paused clock the game does not advance (the step says so and the run ends "ok … but the game did not advance"; use `tick`, `watch` or start with `"resume"`); record localStorage |
| `{"watch": {"event"?, "objective"?, "maxFrames"}}` | Step until it happens (default 600 frames). Events and objectives only: for a state, emit an event where it begins (or declare an objective) and watch that. In a scenario an event that already fired since the last watch on it counts; one that runs out warns, and a failure after it is reported as "watch ran out" first |
| `{"until": {"objective" \| "event" \| "state": {...}, "timeoutMs"?: 30000}}` | Wall time until it holds, the clock left paused: loads that outrun game frames (a GLB decoding, `compileAsync`); fails at the timeout |
| `{"snapshot": "n"}`, `{"restore": "n"}` | Save / rewind (needs the snapshot and restore hooks) |
| `{"screenshot": "name"}` or `{"screenshot": {"name", "settleMs"}}` | PNG; waits `settleMs` wall time first (default 250; a paused clock stays paused, a running one plays it) so DOM overlays finish; after `resume` the clock is paused for the readback itself |
| `{"state": true}`, `{"state": "game.score"}` | Record state (or one value) |
| `{"expect": {...}}` | Check here (same arms as a scenario's `expect`) |
| `{"editor": {"knob": "tuning.player.speed", "value": 600}}`, `{"editor": {"entity": <id> \| {"type", "nth"?}, "set": {…}}}`, `{"editor": {"create": "<type>", "at": {"x", "y"}}}`, `{"editor": {"remove": <entity>}}`, `{"editor": {"item": "<id>", "on": <entity>, "params"?}}`, `{"editor": {"action": "<id>", "params"?}}` | One editor operation, as the play window does it (`window.__playtest.editor`); a refusal (unknown knob, out of limits, an item not legal, no such entity) fails the step. A setup like `inject` and `stage`: play reaches the change after it ([pixelriver-editor.md](pixelriver-editor.md) §10) |
| `{"inputs": {"file": "pixelriver/scenarios/inputs/<name>.json", "sha256": "<hex>"}}` | Replay a playtest note's recorded input (`pixelriver play export-replay`) through the game's input adapter, from the run's start (the first step, at frame 0, after a `viewport` step to the recorded size, with the recorded seed); the file's sha256 must match. It reports whether the game's observations matched the recording, never grades: the run's own `expect` is the check. Once it ends (at the recording's end, or stopped early, which fails the step) what it held is let go and the game takes live input again: the steps after it (keys, pad, a click, visibility) act on the game |

Under `--prod` the kit steps (pause, resume, tick, dilate, act, bot, inject, inputs, watch, snapshot, restore, state,
expect, stage, editor) are refused, and `keys`, `drag`, `pad`, `pointer` and `frames` run on wall time (1/60 s a frame; a
drag slower than planned says so: software rendering delivers pointer moves about once a frame).

`pixelriver playtest .` also runs two smoke paths beside the keys, each on a fresh page: a stub pad at desktop
(A starts, the stick moves, Start pauses) and touch at the game's phone size (tap Play, drag
`[data-touch="stick"]`, or the canvas when `<html data-touch-layout="direct">`, press `[data-touch="action"]`; a game from
an earlier starter has `.touch-zone` and `.touch-action`);
`--no-pad` / `--no-touch` skip them. It ends with one line,
`CLEAN` or `NOT CLEAN: <reasons>` (failed requests, page or console errors, asset warnings, a stored key,
and for the `pixel-art` trait a pixel scale, CSS width x DPR / backing width, that is not one whole
number at some size). NOT CLEAN exits 1 at stage finishing or done. A `capture:` whose page (its size,
scenario or smoke path) logged a failed request, a page or console error, an uncaught error or an asset
warning is refused as evidence, and so is a file directly in `.pixelriver/` (move it into `.pixelriver/captures/`).

## 5. Scenarios: `pixelriver scenario run` (the commit gate)

Committed files `pixelriver/scenarios/<name>.json`, each run on a fresh, seeded, paused page:
load → ready → `inject` → steps → grade. `PASS` / `FAIL` / `SKIP [environment|game|spec]` per scenario. **A skipped
scenario is never a pass.** Exit 0: every one passed. Exit 3: nothing failed, but some ran out of time on a busy PC
(`NOT proven: …`, `report.unproven`). Exit 1: anything else.

**Limits.** To start, a game gets three times its own quiet start, 30 to 120 s (a game that is meant to take longer:
`"perf": { "readyMs": <ms> }` in project.json), here and in scripts, looks and packets; then 60 s per scenario, 10 s per call, 30 s per screenshot. A slow start
takes nothing from the 60 s; `pixelriver perf hitch` judges how long it takes. **Out of time:** the scenario runs again alone
at any `--jobs`, with twice the time and on the GPU when there is one. Late again while other programs use half the CPU or
more, it is `[environment]`, not proven, and stays owed; on a quiet PC it is the game's, and so, on any PC, is a page
that answers nothing at all. After three such runs the others are not run again alone: not proven too when a busy PC is
all that made those late, else they keep the gate red.

`pixelriver scenario run a b` (names, or files in pixelriver/scenarios/) or `--name a,b` selects;
an invalid file prints its error, and a file elsewhere is refused (run it with
`pixelriver playtest script <file>`). `pixelriver scenario check [a b]` validates the files without a browser (`--dir <game dir>` for a game in another folder). `--repeat N` checks
flakiness, `--jobs 4` runs four at once (one browser context each, one server: a quarter of the wait);
same targets as scripts. `"sizes": "all"` in a scenario (or `--sizes`) runs it at each size, reported
per size. `--changed` skips the run, still green, when every file in the game folder, the exercised files and the
scenario files are unchanged since the last all-green full run (a line-end-only rewrite by git is no change):
use it for commits that touch only records (wiki, docs). Before Finishing, when game files did change,
`--changed` runs only the scenarios whose exercised files or scenario file changed, plus the smoke set
(`smokeScenarios` in project.json); a root config change, or stage finishing, runs them all.
`--quick` (the commits between milestone closes, the owner's tweaks) runs only the scenarios the pending change
(against HEAD) can reach, by the functions each scenario's last green run ran, plus the smoke set, each at its first
size, within `--budget` seconds of scenario time (default 90, from recorded timings; the first scenario and the smoke
set always run). It says what it found, tune (values only), change (logic) or wide, and why; its first and last line:
`quick check (<kind>: <values or why>): <n> of <total> scenarios at <size>: PASS|FAIL in <t> · owed: <n> (~<t>)`. A wide
change exits 1 with `quick-wide` and names the command to run instead (`--as tune|change` overrides when you know
better); at stage finishing or done it runs as `--changed` and says so. What it leaves is **owed**:
`.pixelriver/gate/owed.json`, every scenario not green on the current inputs (failures included, and all of them
before the first green `--all`), on the status line and in `pixelriver status` (`owed: 60 scenarios (~6 min) since
14:05 · 3 quick commits`). It is due after 5 quick commits or 15 minutes since the first owed change, and the quick run
then prints `start the owed run now, in the background: pixelriver scenario run --changed`. A quick run pre-empts a
background `--changed` run, which stops at its next scenario boundary, keeps what it proved and exits 1 with
`gate-preempted` (pre-empted, not failed: run `--changed` again later to finish); a newer quick run of the same
session supersedes the older one; `--all` is never pre-empted (a quick run then exits 1 with `gate-running`).
On a machine with a GPU the gate also replays, once, each scenario that takes a screenshot on it (one GPU browser,
up to four pages, beside the run) and is not green when a frame that has detail on SwiftShader goes blank on the GPU,
or a scenario fails only there (`gpu check:` line, naming both PNGs; the GPU ones are in the run's gpu/ folder). Parts
drawn the same on both (a DOM HUD) are left out, and a frame that looks blank, or a scenario that fails only on the
GPU, is taken again: each frame is looked at over the page's own wall time (held while the retake works the page, so
a busy machine moves no fade or card past the looks), until at least 2 s after the step before it and as long as
SwiftShader took to get there, and only one blank at every look fails (for a GPU-only failure each input or check
waits until SwiftShader's time there), so a CSS or setTimeout splash, fade, menu or DOM card the GPU reached sooner or
later is no failure; a page that answers nothing there is taken again alone with more time, and only one that answers
nothing again fails; a frame only one GPU take saw blank, or that the retake did not reach, is `pending` (owed a
check next run, never a failure, never ok). A scenario that went blank stays not green for `--changed`, keeps the
Works lane open and refuses stage=done until a check passes it (renaming or deleting the scenario, or removing its
screenshot, does not clear it: a renamed one with the same file or steps carries it), and `--changed` also runs one
the check owes a look (never compared, capped, or run with the check off). Without a GPU it is a note. `PIXELRIVER_PLAYTEST_GPU=0` turns it off: only on the
user's word or for a broken GPU driver (nothing compares with the GPU then, and a done refusal over a GPU blank
stays). Of several sizes the check takes one a run, the next one while the scenario's files stay the same; a note names
those not compared yet. A scenario too slow for software passes on the GPU, and its software frames are taken alone after
the run, those whose picture looks blank by itself first; a size with none stays owed, never failed, and `--changed` takes
it next. The `gpu check:` lines and `pixelriver status` name its picture: **look at it**. Blank by mistake: fix the game.
Meant (a dark cave, a calm title): `pixelriver scenario meant <name> "<what its picture shows>"`; it is then owed
nothing until a file the scenario runs changes. stage=done names every scene never compared, and waits for that look at
one that looks blank by itself. Under `PIXELRIVER_PLAYTEST_GPU=1` the scenarios run on the GPU itself: each frame
is looked at by itself, and only a scenario with a frame that looks blank, or whose last comparison failed or is owed,
is replayed in software (alone with more time when that was too slow), which decides. That look misses a blank scene under a HUD, so it is recorded as `looked`, not
ok, and a run without the variable compares it. A full run at Finishing replays each scenario in software once
(`"perf": { "softwarePass": false }` for a game that never runs without a graphics card). Each run prints its expected
duration first and labels a failure `[game bug]`, `[intended change?]` or `[environment/capture]`. Any uncaught error
during the run fails the scenario. `resume` and `dilate` are refused here (wall time).

**Commit through the gate:** `pixelriver scenario run --all --commit -m "<message>"` at milestone close and Finishing,
`--quick --commit -m "<message>"` mid-milestone (a quick commit, never the full gate; a commit of wiki pages
only runs as `--changed` by itself; add `--changed` for other records-only commits, `--all-tracked` for
`git commit -a`) commits what is staged only when the run is
green (or as a checkpoint: commits.md) and prints the sha. It commits what was staged when it started: a file staged while it runs stays staged for
the next gate. Never pipe a gate into a commit: `… | tail -2 && git commit` commits over a
FAIL (the pipe's exit code is `tail`'s). In a repository above the project it refuses other staged work
(and a repository that tracks none of the project), and `--all-tracked` takes only the project's paths.

**A scenario must not prove its own outcome.** `inject` and `act` only set the starting point; a
scenario with `proves` reaches its `expect` through `keys`, actions a player's input maps to, a
bot, or `watch` over real simulation (the runner warns when nothing after the setup drives the game).

**Hitches.** Every scenario run logs each linked GL program by step: 3+ lit programs relinked at a new light
count outside a load fail it (a light added or removed mid-play; a load is an inject, goto, a section or level event,
`game.screen`/`scene` changing, `game.loading` or a visible loading screen: an element matching `[data-loading]` (except
`data-loading="false"`), `#loading`, `.loading`, `#loader`, `.loader` or `[aria-busy="true"]`, or the toolkit's `boot` screen
or a screen named `loading` being on, whatever the game shows there (`[data-current="boot"]`, `[data-current="loading"]`);
a bare `<progress>` does not count, as a health bar is one too; name other load events in project.json `perf.loadEvents`), a lit program
first linked after play starts is a warning. Give each heavy event (first explosion, barrier break, section exit) a
scenario with `"hitch": true` (or `{"events": ["explosion"]}`): `pixelriver perf hitch` plays it in real time on the
GPU, first use and repeat, against the budgets (milestone close needs it green for a WebGL game; the three starter
ships `perf-first-use.json`). A game's own perf scenario must not count `renderer.info.programs.length`: a model
that finishes loading after the warm-up, or a disposed material, changes it (a scenario that counts it fails about 1 run
in 3 for that reason alone). Count lit programs whose compile wait passed a frame, or rely on the relink gate and
`pixelriver perf hitch`; on a three game the kit's `relinkWatch` (`three-warmup.js`: `game.gl` keeps programs by identity,
so a disposed material never hides a link, and `game.gl.late` names each program linked after `warmUp`; the three
starter's `warm-no-relink.json` expects none).
Scenario runs print a `kit frames:` note (the kit's `hitches()` ring) for a step or paint of 250 ms or more.

```json
{
  "name": "boss-has-three-phases",
  "proves": "Asked for: a boss fight with three phases",
  "inject": "boss",
  "seed": 3,
  "steps": [
    { "bot": "novice" },
    { "watch": { "objective": "boss_phase_3", "maxFrames": 7200 } },
    { "screenshot": "phase-3" }
  ],
  "expect": {
    "objectives": ["boss_phase_3"],
    "events": [{ "name": "boss_phase", "data": { "phase": 3 } }],
    "counters": { "boss_phase": 2 },
    "state": [
      { "path": "game.boss.phase", "op": "==", "value": 3 },
      { "path": "entities.#player.x", "op": "<", "path2": "entities.#boss.x" },
      { "path": "game.boss.hp", "op": "<=", "value": 66.7, "tolerance": 0.5 }
    ]
  }
}
```

- `proves` names the `## Asked for` item or plan task it is the evidence for.
- `expect` arms: `events` (data is a subset match), `objectives` (done), `counters` (minimums ≥ 1),
  `countersAtMost` (maximums; `{"death": 0}` = never died), `state` predicates over `state()`
  (`==` `!=` `>=` `<=` `>` `<`; `value` or `path2`; `==` on non-integers needs `tolerance`; strings and
  booleans compare with `==` / `!=`). Paths: dots, array indexes, `#id` picks the element with that id.
  `holds` (three.js): `true` or `{ "holder", "holderAt", "hand", "hands" (1 or 2), "ids", "tolerances" }` grades each held
  object against its hand at the end, as `pixelriver hold check` does; a flagged rig adds a `rig:` line (`pixelriver rig check`).
- Unknown fields are rejected, so a typo cannot quietly weaken a check.
- **SKIP categories:** `environment` (no Playwright or Chromium, a port in use, a dev server process
  that fails to start, a dev server of the run's own that stopped answering: retried once after 2 s, then restart it or
  use `--preview`; for one it only shared, the run starts its own and goes on) is not a game failure but not green either: it may be committed over by hand with
  `gate skipped: <reason>` in the commit message, and the machine is fixed before the milestone
  closes; `game` (the page answers an HTTP error, the preview build fails, kit absent, never
  ready, unless other scenarios started and the PC was busy) and `spec` (invalid file) are bugs to fix now. **Never commit over a FAIL.** What
  `--commit` does with scenarios that only ran out of time: [commits.md](commits.md), A busy PC.
- **`"example": true`** marks a starter's own example: it leaves the gate by itself once the running game refuses a name it
  uses (web-setup.md §2). Any other failure counts. Drop the field from one you made the game's own.
- **Optional pre-commit hook** (makes git itself refuse a commit while a scenario fails). Write
  `.git/hooks/pre-commit` (not committed; one per clone), and on macOS/Linux `chmod +x` it:

  ```sh
  #!/bin/sh
  # PixelRiver scenario gate: refuse the commit unless every committed scenario passes.
  node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" scenario run --all --jobs 4 || {
    echo "pre-commit: pixelriver scenario run --all failed; fix the game, or commit with --no-verify only for an [environment] skip, saying why" >&2
    exit 1
  }
  ```

  Git for Windows runs it with its own sh. It adds a full scenario run to every commit (a second one
  after `--commit`, so every `--quick --commit` becomes a full gate); leave it out while commits go through
  `--quick --commit` or `--commit`. As written it also refuses a run that only ran out of time (exit 3). Never bypass a
  FAIL with `--no-verify`.

## 5b. Feel: the `hit` event, bots and `pixelriver feel check`

The feel contract (`design/feel.md` `## Contract`, rows `| Metric | Target | Why |`; `pixelriver feel init
--preset <genre>` writes it) is measured from the events of every scenario run, so the numbers the
owner agreed hold as the game changes.

- **The `hit` event:** `emit('hit', { source, actor?, target, targetKind?, amount, killed? })` once per
  landed hit. `source`: who dealt it, `"player"` for the human-controlled character, else the
  companion's label or `"env"`; `actor`: which character or role ("halla", "archer"); `target`: the
  entity id; `targetKind`: "wolf", "boss"…; `amount`: damage (>= 0); `killed: true` on the hit that
  killed it. A game without combat emits none and measures its own events instead.
- **Metrics:** `hits-to-kill <kind or *> [by <source>]` and `time-to-kill …` (median per target until
  its killing hit; `by` counts that source's or actor's hits on the targets it killed), `kill-share
  <source>`, `damage-share <source>`, and over any event `gap <a> -> <b>` (median ms to the next b),
  `rate <event>` (per minute of game time), `count <event>` (per run, the median over the runs).
  Targets: `1-3`, `<= 1.5 s`, `>= 70%`, `2 s ± 0.5`, `< 400 ms`. An unknown metric word is a note,
  never an error. Events lost to the kit's ring or the log cap make the rows that read them
  unmeasured (tick in shorter chunks or emit fewer events). A `gap` row leaves out the pairs a setup
  made: an `inject`, `stage` or `editor` step between its two events, or its first event fired by the setup
  itself (or in the 5 updates after it). A setup beside the exit is no level's length, while a death
  the scenario walks into after an inject beside a pit is measured. A `rate` or `count` row reads
  the whole run, so one with a ceiling (`<=`, `<`, a range) leaves out every run of a set-up scenario
  (an `inject`, `stage` or `editor` step): a regression that falls on purpose is no first-timer's fall rate.
  One with only a floor (`>=`, `>`) keeps them: the combat an inject reaches counts toward `rate hit`.
  A ceiling row whose kept runs hold none of the event, while set-up runs do, is unmeasured, not a miss or a pass at 0.
  A rate of 0 that would pass, or a count of 0 under a ceiling, is unmeasured too unless the row names its scenarios
  and a stored run shows the game emits the event: name the scenarios whose play reaches it (a smoke run from the
  title passes at 0 measuring nothing). A metric that ends with
  `in <scenario>[,<scenario>…]` is measured on those scenarios alone, every pair counted (quote a name
  with a space: `in "boss fight"`). Use it when the setup itself starts what the row measures, as the
  pack below: `gap pack_spawned -> pack_cleared in pack-clear`.
- **Bots:** `definePlaytest({ bots: { novice: { describe, privileges, start(params), stop(), update?(dtMs) } } })`
  (section 2). `privileges`: `controls` ("active character", "one character", "all characters"),
  `switching`, `reactionMs`, `aim` ("none", "assist", "perfect"), `info` ("screen", "full"), `notes`;
  any other word or key is allowed. Each run is labelled from them: **reachability** (all characters,
  perfect aim, full information, or `reactionMs` under 150 or missing: proves a goal can be reached,
  never fun or difficulty), **experience** (plays as a person could) or **baseline** (`idle`, built in:
  no input at all). Wrap a bot's input in `humanize(fn, { reactionMs, dropRate, aimJitter })` (from
  `./playtest/index.js`): seeded delay in game time, dropped inputs and aim error on `aim` / `angle`;
  in production it returns `fn`.
- **In scenarios:** `{"bot": "novice"}` (or `{"bot": {"id": "novice", "params": {…}}}`) starts it, `{"bot":
  null}` stops it. Each result in `report.json` gains `bots: [{ id, privileges, proof, fromFrame,
  toFrame }]`; the run keeps every scenario's events in `.pixelriver/feel/events/` and writes the contract's
  rows to `.pixelriver/feel/latest.json` (`{ at, commit, scenarios, rows: [{ metric, target, measured, unit,
  pass, samples, scenarios }], bots }`; `scenarios`: the runs that gave the row samples), and prints a `feel:`
  line (rows passing, each miss) and a `bots:` line.
- **`pixelriver feel check [<scenario>…]`** prints PASS / MISS / UNMEASURED / NOTE per row (exit 1 unless all
  measurable rows pass; `--run` runs the scenarios first). Lint wants the contract once M1 closes and
  every row measured and met at Finishing; a scenario whose `proves` names fun, feel, difficulty or
  balance needs an experience bot, not only reachability ones.

```json
{ "name": "pack-clear", "proves": "combat feel: a pack dies in seconds, by the player", "inject": "first-pack",
  "steps": [{ "bot": "novice" }, { "watch": { "event": "pack_cleared", "maxFrames": 1800 } }, { "bot": null }, { "tick": 60 }],
  "expect": { "events": [{ "name": "pack_cleared" }], "countersAtMost": { "death": 0 } } }
```

Its inject spawns the pack (`pack_spawned`), so its contract row names it: `| gap pack_spawned ->
pack_cleared in pack-clear | <= 15 s | seconds per pack clear |`.

## 5c. Motion: how the game moves, as feel rows

Jump height, time to apex, response latency, stopping distance, camera overshoot and settling time, measured from
numeric signals the game declares and sampled after every fixed step while a scenario traces them. It measures only
what the game declares and the events it emits: never an arbitrary game, a video or a screenshot.

1. **Declare signals** in the kit definition (dev-only, like every `definePlaytest` field; a kit copy older than motion
   traces refuses the field, so run `pixelriver kit add` first, and `pixelriver scenario check` warns). Units: `wu` (world units),
   `px`, `deg` (continuous: unwrapped past 360), `wu/s`, `px/s`, `deg/s` (per second of game time: convert a
   per-frame velocity), `1` (a plain number). `read()` returns a finite number, or `null` when unavailable (never 0);
   `identity()` names the subject (a respawned player gets a new id). Both only observe: no game step, no `random()`.
   ```ts
   definePlaytest({ motion: { signals: {
     'player.y': { unit: 'wu', read: () => player.y, identity: () => player.id },
     'player.vx': { unit: 'wu/s', read: () => player.vx, identity: () => player.id },
     'camera.x': { unit: 'wu', read: () => camera.x }, 'camera.targetX': { unit: 'wu', read: () => camera.lookAt },
   } } });
   ```
   Emit the events that bound each measurement where the movement begins and ends (`jump_started`, `landed`,
   `move_released`, `camera_retarget`, `camera_settled`).
2. **Define checks** in `pixelriver/motion.json` (strict: an unknown field, kind, aggregate or a misspelled key is an
   error, never a note): `{ "schemaVersion": 1, "checks": { "<id>": { "kind", "signal", "start", "maxFrames", … } } }`.
   Kinds and their fields: `peak-displacement` (`end`, `direction` 1 or -1) and `time-to-peak` (plus `peakEpsilon`):
   the window from `start` to the first `end`; `response-latency` (`direction`, `epsilon`, `sustainFrames`: the first
   run of samples past epsilon); `stopping-distance` (`speedSignal` in the position's unit per second, `direction`,
   `speedEpsilon`, `settleFrames`: the forward excursion until it stays still); `settle-time` (`targetValue`,
   `epsilon`, `settleFrames`); `overshoot` (`targetSignal` in the same unit, `end`, `targetEpsilon`: the target must
   hold still). `maxFrames` (1-3600) bounds each window; `aggregate` `median` (default), `max` or `min`; `minSamples`
   (default 1). A distance comes out in its signal's unit, a time in ms.
3. **Trace in a scenario**: `{"motion": {"start": ["jump-height", "jump-apex"]}}` before the input it measures (stage
   or inject first: a setup cuts the trace into a new segment and its own events never count), then the input and
   ticks, then `{"motion": "stop"}` (or the scenario's end). One trace per run, at most 8 signals; a reload or goto
   continues it in a new segment. The trace is kept as `.pixelriver/feel/motion/<scenario>-<hash>/<run-id>.json`, linked to
   the run's event log by its run ID.
4. **Contract rows**: `| motion jump-height | 2.5-3.0 wu | clears the gap |`, `| motion jump-apex | 280-360 ms | … |`.
   A distance target needs its unit, the signal's own (wu for a wu signal: never px or a speed); a time takes ms or
   s. `pixelriver feel check` prints the value, aggregate, windows, scenario, seed, start frames and trace file.

A row is MISS when a window failed (the end or the condition did not come within `maxFrames`) or the aggregate misses;
UNMEASURED, never green, when any window is incomplete, interrupted (a setup, a reload, a second start, a new subject)
or invalid (no sample before the start, a `null`, a read that threw or gave NaN, a jump of more than 180 deg), when
too few are ok, when the scenario failed or the trace was truncated, and when the trace is stale: the game's source,
the scenario file or the check in `motion.json` changed since (rerun the scenario; a changed target in the contract
is judged again on the same trace). Times have one-frame resolution: the triggering step's sample is 0 ms. Fix a miss
in the game; never relax the target to turn it green. An older kit says its motion rows are unmeasured until
`pixelriver kit add` updates it.

## 6. Recipes

- **Staging a framing** (a target framing that a scoped pass scores, pixelriver-target-art references/scene-pass.md):
  one dev-only `definePlaytest({ stage(spec) { … } })` hook moves things from plain JSON, and the target script
  stays declarative: `[{"inject": "caverns"}, {"stage": {"player": {"x": 52.5, "facing": 1, "pose": "throw"},
  "enemies": [{"id": "shield-1", "x": 60.2, "facing": -1}], "only": true, "camera": {"x": 56.5, "y": -2.4, "view":
  10.6}}}, {"tick": 2}, {"screenshot": "caverns-target"}]`. By convention `player` places and poses the player,
  `enemies` stages enemies by id, `only` removes the others, `camera` holds the view; return `{ ok: false, error }`
  to refuse an unknown id. A game with no hook fails the step with a line that says so. Run `pixelriver kit add`
  first in a game whose kit copy predates `stage()`: the older copy refuses the `stage` key and the game throws
  while it loads.

- **Completability:** an objective per ending; a scenario that injects the last level's start and
  plays it through with the bot or `keys`, watching the ending objective.
- **Every stage, boss and ending reachable:** one setup scenario each (its starting point), then
  `inject` + play + `screenshot` to verify and polish it at rung 5.
- **Clumsy-player bot, fast-forwarded:** a dev-only autopilot declared as the `novice` bot (section 5b),
  then a script `{"bot": "novice"}` → `watch {event: "death", maxFrames: 3600}` (repeat in 1-minute
  chunks). Give the bot a `reckless` param (`{"bot": {"id": "novice", "params": {"reckless": true}}}`:
  ignores the core rule, e.g. always fires, never aims) and sweep it too: it must score clearly below
  the careful bot. An `idle` run of the same scenario must not win.
- **Difficulty sweep:** `pixelriver sweep scripts/bot.json --seeds 10 --win "game.endKind == win" --band 30-60
  --summary game.score,game.level --name mid-levels` runs the script once per seed, 4 at once (1 under 4 CPUs), on a frozen
  preview build (source edits meanwhile never reload it), and gives the win rate with its 95% interval
  and where it sits against the band; `.pixelriver/sweeps/<name>.json` fills in as seeds finish (one line per
  seed). Each sweep of a band is a tuning pass against the budget's `tuningPasses`; a re-measure after a
  change that was not tuning is `--check`, not a pass. Never hand-roll a seed loop.
- **Gamepad and held input:** `{"pad": {"press": ["a"]}}` on the title, `{"pad": {"stick": [1, 0],
  "frames": 30}}` then `state`, `{"pad": {"press": ["start"]}}` for pause; `{"pointer": {"down": "#fire"}}`,
  `"blur"`, `{"pointer": "up"}` and `state` for a control that must let go.
- **Exact timing:** pause, `keys` with exact frames (a jump buffered 6 vs 7 frames before landing),
  `expect` the outcome; capture consecutive frames with `tick 1` + `screenshot` (`settleMs: 0`).
- **Regression gate:** keep every scenario green while deepening; a red one is a bug or a stale
  scenario: fix the game, or update the scenario when the design changed on purpose.
- **Critic packet and opening captures:** `pixelriver critic packet --round <n>` (see critic-round.md). It
  starts the game from the title through real input (Play, then a menu's first choice; or
  `--start <steps.json>`), so the 3, 10 and 60 s shots count from Start. Pass `--play <steps.json>`
  (click, tap, keys, wait, screenshot) to loop the game's play input from Start while they are taken;
  without it the first bot declared in `definePlaytest({ bots })` plays the opening (`--bot <id>|none`),
  with the kit on and the game events after Start counted ("the opening drove nothing" when none
  fired). `--start` and `--play` may wait for the game with `{"until": {"event": "<name>"}}` and start a
  bot with `{"bot": "<id>"}`. "no --play" is warned only when neither a bot nor `--play` drove it.
- **Every size, one look:** `pixelriver playtest script scripts/shots.json --preview --sizes all --sheet`, or
  `pixelriver playtest . --sizes auto --sheet` for the production check (desktop and the game's phone
  sizes; `all` adds the other orientation and small; two sizes at a time, in turns when captures are slow;
  without `--keys` the phone sizes tap and press only Enter and Space). Open `sheet.png` (one row per shot,
  one column per size) instead of writing a capture script.
- **Behaviour checks on the production build** (`--prod`, real input, no kit; a starter game has
  `pixelriver/audit/behaviour.json`, which holds for any screens: add the game's own to it): a script that
  `click`s or `tap`s the real buttons (a click that lands on another element fails, so a button under a
  `pointer-events: none` layer is caught); `"blur"` then one `{"keys": ["Enter"]}` on each end screen and
  on pause, with a `screenshot` after each (one input = one action); a setting changed with real input,
  `{"storage": true}`, `"reload"`, `{"storage": true}` and a screenshot (settings survive a reload);
  `{"goto": {"query": {"level": "99"}}}` and a screenshot (URL overrides are dev-only). Run it with
  `--audio-coverage` over a full playthrough: every shipped audio file and named sound should have started,
  the music block should say started after the first input, and, after a pause and resume in the
  script, `resumedAfterPause: true`. Music made in code has no file: the report reads the game's
  `<html data-music>` (`playing`; `ducked` or `paused` is a pause; `stopped` an end, as at game over),
  which the starters' `core/audio.ts` sets (keep
  it when you replace the player; `musicState()` is in the playtest state as `game.music`).
- **Every sound once (`play-every-sound`):** the phaser, three and canvas starters declare this dev-only
  kit action (core/testhook.ts: every name in `SOUNDS` once through `play()`); keep it, and extend it to the
  game's sound files (recipe: pixelriver-polish `references/audio-checks.md` §3). One script, `{"keys":
  ["Space"]}` (unlocks audio), `{"act": {"id": "play-every-sound"}}`, `{"tick": 600}`, run with
  `--preview --audio-coverage`, shows every file that fails to load, decode or start. The babylon starter
  has no kit: `{"goto": {"query": {"sounds": "all"}}}`, then a key and a wait, in a no-kit script against
  its dev server (`--prod --url <dev URL>`) does the same. It does not prove each event triggers its
  sound: the gameplay tours do.
- **Rotation, tab switch and the primary pointer control** (no hand-written Playwright scripts): at
  `--sizes phone-portrait`, `{"viewport": "rotate"}` on the title and again mid-run, a `screenshot` after
  each (the layout must follow); `{"visibility": "hidden"}`, `{"visibility": "visible"}` mid-run (the
  verdicts must read `music paused`, then `music resumed`, `(ducked…)` behind the pause menu, and the
  game must be paused, not lost); and a `drag` (or `tap`) over the real control the game is played
  with, with `state` or `storage` after it.
- **In-game bake-off captures:** read a dev-only query switch in the game (`?cand=<label>`, only under
  `import.meta.env.DEV`), then one script with `{"goto": {"query": {"cand": "A"}}}`, the same steps and
  a `screenshot` per candidate, run with `--sizes auto --sheet` (desktop plus the phone sizes of the
  recorded orientation); hand the shots to `pixelriver bakeoff add … --evidence`.

## 7. Gotchas

- `kit: absent` / SKIP [game]: a production build or `vite preview` has no kit; use the dev server or `--preview`.
- A source edit during a dev-server run no longer reloads it: from the page's start the dev server's hot reloads are
  held back (while it boots, only a reload that names no file, a dependency re-optimize, goes through), so the run
  keeps the code it loaded (a `reload` or `goto` step loads the latest; the report notes held reloads), with no Vite
  error overlay from another agent's half-done save. While ledger helpers that edit the source are out (critics,
  reviewers and auditors do not count), `pixelriver scenario run` goes to the frozen preview build by itself and says so
  in its first line (`--dev` keeps the dev server). A build reads no exercised files, so a green there keeps those of
  each scenario's last dev-server green, which `--changed` and `--quick` select by (a scenario edited since is selected until a dev-server green). A file saved during a run is not recorded
  as tested: `--changed` runs its scenarios again, and `--commit --all-tracked` refuses to commit it. A page that loads again anyway (a dev-server restart, `location.reload()` in the game) fails the step it
  lands in ("the page reloaded … during or just before this step") and stops the run. Do not loop re-runs: while
  others edit, capture on a frozen build with `--preview` (a vite build snapshot; no type check needed).
- Time comes from the game, not the DOM: under the kit, key, mouse, touch and pointer events are
  stamped with game time for Phaser, so measure holds with scene time (`this.time.now`, `now()`,
  `keyboard.checkDown`, `pointer.getDuration()`), never `event.timeStamp` against `performance.now()`.
- Screens drawn in the DOM animate on wall time: give screenshots `settleMs`; banners driven by
  `setTimeout` outlive fast-forwarded game time.
- Pointer input: `click`, `tap` and `drag` send real input at an element or a point (a drag over a page
  that pans needs `touch-action: none` on the game's surface, as on a phone); declare an action for aiming.
- A pad step needs no hand-made fake gamepad in the game: the runner installs the stub before the game
  loads. A game that reads the pad only in its own rAF loop still sees each change (the 2-frame wait).
  The starters expose `window.__gameInput.pollPad()` (production builds too); the step calls it after
  each change, so the game reads the pad on that frame. Keep it when you replace the input module.
- Menus on a pad: the starters keep the focus in game state (`ui/menu.ts`, dev state `menu: { screen, selected }`), never
  in the browser's, and read the pad each game step (`flow.step()`), so a held direction repeats inside a tick (400 ms,
  then every 120 ms) and a hold step's `frames` count. Once the game has its own screens, give them a scenario: blur then
  A, a held direction, a reconnect, a held A across a screen change, every value moved. It runs on the emulated standard
  pad: a report says so, and "real controller: not tested" until `device:` evidence exists.
- Snapshots live in one page; each scenario starts on a fresh page.
- Captures render on SwiftShader (software WebGL; `renderer` in report.json): half-drawn sprites or
  tearing in a kit-stepped dev capture can be the renderer; check a production capture before debugging.
  On a machine with a GPU, `PIXELRIVER_PLAYTEST_GPU=1` runs playtests, scenarios and probes on it (a heavy 3D scene's
  screenshots go from seconds to tens of milliseconds); captures then differ slightly between machines.
  `pixelriver look`, `playtest step` and the packets for critics, target and scene judges use it whenever there is one (`=0`
  keeps them in software). `pixelriver playtest` and `playtest script` compare a GPU run with a SwiftShader one either way
  (`gpu check:`; the gate: section 5): a game that picks a quality tier from the renderer (MSAA, float targets) runs a path SwiftShader
  never shows.
- Never remove what the look is judged on to fit a capture limit (a "software tier" that drops the crest lamps hid
  them from every look capture): use `PIXELRIVER_PLAYTEST_GPU=1`, or cheaper stand-ins that keep the shape and the light.
- A paused clock repaints at once after a change (a step, a kit call, input, a resize) and otherwise every 250 ms,
  so captures never queue behind full repaints; a change the kit cannot see calls `__playtest.invalidate()`.
- Parallel runs are safe: every `--preview` and `playtest .` build is served from its own folder, and
  builds of one project wait for each other (a note says so).
