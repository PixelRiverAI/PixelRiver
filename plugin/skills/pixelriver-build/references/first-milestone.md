# The first milestone: reading, setup, the kit and M1 close

The build skill keeps step 0 (the request is in the plan) and one line for each part. Read §1-3 before the first
milestone of a build (§2 before you scaffold), §4 at each milestone close of a non-web engine, and §5 at M1 close.

## 1. What to read first

Read `game.md`, `plan.md`, `tech/stack.md`, `design/controls.md`, `art/direction.md`,
`audio/direction.md`, `ui/flow.md` and `design/feel.md` (none yet: agree one with the owner,
`pixelriver feel init --preset <id>`), and open the target frames in `pixelriver/wiki/art/targets/`. With the kit,
read [pixelriver-editor.md](pixelriver-editor.md) §1-2.
Once per session run `pixelriver capabilities --host --tools <your tool names>` and follow
orchestration.md (fan-out, cost notice, task list).

## 2. Set up a new web game

New web games whose `tech/stack.md` says phaser, three, canvas or babylon: **run
`pixelriver scaffold <stack> --orientation <landscape|portrait|any> [--pixel-art]`** (from the design's
camera and the pixel-art trait), `npm install`, then the newest stable TypeScript:
`npm view typescript dist-tags.latest` (never a remembered, beta, rc or next
version), `npm install -D --save-exact typescript@<it>`, `npx tsc -v`. Use `babylon` (Babylon.js
Lite + Havok) only when the user explicitly names Babylon, Babylon.js, Babylon Lite or Havok,
never on your own for physics-heavy 3D: it is WebGPU only, so players need a WebGPU browser;
`three` stays the default 3D starter. No template for the named stack, a non-web engine or an
existing project: [web-setup.md](web-setup.md) §4. Web game source is
TypeScript (`strict`), never plain `.js` unless the user asked for one
plain HTML/JS file (an `## Asked for` item). The starter ships the screens, audio, juice, phone
scaling, a rotate card that pauses play (`VIEW.orientation`), 1-3 touch buttons and
`touchInsets()`, pad hints and `action2`, banner timers on game time, `formatNumber()` and the
playtest kit: use them, never hand-build them, and keep web-setup.md §3-4's
wiring. It is **plain grey on purpose**: make it this game's before M1 closes (web-setup.md §2;
`pixelriver ship-check` fails on template defaults and on an action with no pad button or touch
control). No Chromium: tell the owner in one line that it downloads a browser of several hundred MB, once, then
`pixelriver playtest install-browser` in the game folder (never a bare `npx` install; in the background). With a
settled SVG lead from a no-key look round, once Chromium is there, lock it (`pixelriver targets lock <state>=<file>.svg`
draws it with Chromium) and write its Game Targets (`pixelriver-target-art` references/game-targets.md). Record the
port, commands and architecture map in `tech/stack.md`.

## 3. The playtest kit in the first playable commit

The first playable commit already has the playtest kit (the scaffold wires it; otherwise `pixelriver kit add`): the
loop runs through `startLoop`/`startPhaser`, gameplay randomness through its `random()`, game timers through
`now()`, `definePlaytest` declares the state, the win/lose objectives and `emit()` marks game
events ([playtest-kit.md](playtest-kit.md)), and its feel values are knobs, its placed kinds
entity types (pixelriver-editor.md §1). **The kit and its scenario
gate are required for a Vite game whose loop the kit can own through its phaser, three or
canvas binding (the phaser/three/canvas starters, or a hand-rolled Vite game with its own rAF
loop); Babylon Lite games (the `babylon` starter) are `playtest kit: n/a (no binding yet)` and use `pixelriver playtest`;
for anything else write `playtest kit: n/a: <reason>` in `tech/verification.md` and use
`pixelriver playtest` plus ad-hoc scripts as evidence: the gate and its "0 skipped" rule do not
apply.**

## 4. A non-web engine at each milestone close

At each milestone close a non-web engine (no web build for `pixelriver playtest`) runs its own production build and
a capture of it instead and says so in the log line (under a 2-hour budget none at a close: Finishing 3 runs
it), and closes with `pixelriver milestone close M<n> --playable
"<what the player can do now>" --skip-playtest "<why>"`.

## 5. At M1 close

After `pixelriver milestone close M1` (the build skill's step 8), also read references/verify.md and pixelriver-editor.md §1,
push "M1 playable" with the URL where a push tool is listed, offer to start the game for the owner, tell them
what Tweaks holds (play-window.md), and run the owner checkpoint (`pixelriver play --checkpoint core-loop`): code goes on; only bulk art waits.
Never in a hands-off build: it has no owner, so plan no checkpoint task (the feel contract and the
bot runs stand in; references/play-window.md).
