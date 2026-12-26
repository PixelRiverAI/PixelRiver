# The first milestone: reading, setup, the kit and M1 close

Read §1-3 when a build starts, §4 only for a non-web engine, §5 at M1 close, and §6 when the first real art is in.

## 1. What to read first

Read what you did not write yourself in this session: `plan.md`, `design/controls.md`, `design/feel.md` (none yet:
`pixelriver feel init --preset <id>`, its rows changed to this game), `art/direction.md`, `ui/flow.md`, `audio/direction.md`, and
open the target frames in `pixelriver/wiki/art/targets/`. The rest of the wiki waits until a task needs it.

A Studio game: hold these pages against the approved gameplay, scope, selected target with its marks, Menus & HUD and
sound direction, and read `uiPlan` in `pixelriver status --json` when it is there. The chosen revision counts even when
newer images exist. Auditioned examples are previews: build and check the selected sound.

Once per session run `pixelriver capabilities --host --tools <your tool names>`: which helpers, workflows and task list
this host has ([orchestration.md](orchestration.md)).

## 2. Set up a new web game

For an explicit handheld player target use [handheld.md](handheld.md) and `pixelriver feed start` in a fresh
folder instead of everything below. The portable SDK owns the player loop there: write that in `tech/verification.md` as
the reason the playtest kit is n/a, and use the handheld checks. The wiki, brief and agent flow stay in the parent project.

When `tech/stack.md` says phaser, three, canvas or babylon: **`pixelriver scaffold <stack> --orientation
<landscape|portrait|any> [--pixel-art]`** (from the design's camera and the pixel-art trait), `npm install`, then the
newest stable TypeScript, which the starter does not pin: `npm view typescript dist-tags.latest` (never a remembered,
beta, rc or next version), `npm install -D --save-exact typescript@<it>`, `npx tsc -v`. Use `babylon` (Babylon.js
Lite + Havok) only when the user explicitly names Babylon, Babylon.js, Babylon Lite or Havok,
never on your own for physics-heavy 3D: it is WebGPU only, so players need a WebGPU browser;
`three` stays the default 3D starter. No template for the named stack, a non-web engine or an
existing project: [web-setup.md](web-setup.md) §4. Web game source is
TypeScript (`strict`), never plain `.js` unless the user asked for one
plain HTML/JS file (an `## Asked for` item).

The starter is a toolkit: input for every device, screens and focus, saving, audio, juice, scaling and the playtest kit as
behaviour, with a grey box where the game goes. Read its `README.md` once, keep that wiring (web-setup.md §3-4), and
replace the rest: the title, the menus, the HUD, type and shapes are this game's own work, before M1 closes
(web-setup.md §2). `pixelriver ship-check` fails on a placeholder left in and on an action with no pad button or touch
control.

No Chromium: tell the owner in one line that it downloads a browser of several hundred MB, once, then
`pixelriver playtest install-browser` in the game folder (never a bare `npx` install; in the background). With a
settled SVG lead from a no-key look round, once Chromium is there, lock it (`pixelriver targets lock <state>=<file>.svg`
draws it with Chromium) and write its Game Targets (`pixelriver-target-art` references/game-targets.md). Record the
port, commands and architecture map in `tech/stack.md`.

## 3. The playtest kit in the first playable commit

The kit is in the first playable commit: the scaffold wires it, otherwise `pixelriver kit add`
([playtest-kit.md](playtest-kit.md)). The loop runs through `startLoop`/`startPhaser`, gameplay randomness through its
`random()`, game timers through `now()`; `definePlaytest` declares the state and the win and lose objectives, `emit()`
marks game events, and feel values are knobs ([pixelriver-editor.md](pixelriver-editor.md) §2).

**The kit and its scenario gate are required for a Vite game whose loop the kit can own through its phaser, three or
canvas binding (the phaser/three/canvas starters, or a hand-rolled Vite game with its own rAF
loop). Babylon Lite games (the `babylon` starter) are `playtest kit: n/a (no binding yet)`; anything else writes
`playtest kit: n/a: <reason>` in `tech/verification.md`. Both use `pixelriver playtest` plus ad-hoc scripts as
evidence, and the gate and its "0 skipped" rule do not apply to them.**

Rules that can run without a picture go in a module of their own (web-setup.md §2): Node then tests them in a second.

## 4. A non-web engine at each milestone close

With no web build for `pixelriver playtest`, run the engine's own production build and capture it, say so in the log
line, and close with `pixelriver milestone close M<n> --playable "<what the player can do now>" --skip-playtest "<why>"`.
Under an owner's limit of less than 2 hours no close needs one: Finishing 3 runs it.

## 5. At M1 close

- Put the built title, pause and settings beside their target frames and run the swap test with a fresh reader
  (`pixelriver guide ui-review`): a screen another game could use after changing its colours goes back to its idea now,
  while it is cheap. What the reader said and the captures go on `ui/flow.md`.
- Write the pages that waited for a running game: the rest of `design/progression.md` and `tech/stack.md`,
  `tech/verification.md`, `tech/services.md`, `polish/juice.md` (`pixelriver-polish`), `learnings.md`.
- Start the first play check (the build skill, "See it and play it").
- `pixelriver milestone close M1 …`, then tell the owner "M1 playable" with the URL (a push where a push tool is
  listed), offer to start the game, and say in one line what Tweaks holds ([play-window.md](play-window.md)).
- The owner checkpoint: `pixelriver play --checkpoint core-loop`. Coding goes on meanwhile; only bulk art waits for the
  answer. Never in a hands-off build: it has no owner at hand, so plan no checkpoint task (the feel contract, the bot
  runs and the players stand in).

## 6. Raise the bar from your own picture

The first target frames were free compositions; a richer picture of the game's **own** view turns every difference into
something you can build. Do it when the first real art is in, and again when the content is in.

1. Capture the opening and the busiest moment, up to five views, at the game's own size (`pixelriver look`, or a
   `screenshot` step for an exact frame).
2. Ask for the same view, much richer: "same camera, same layout, same characters; far richer materials, light and
   shadow, plants, props and depth", in the style of `art/direction.md`. `pixelriver image "<prompt>" --ref <capture>
   --purpose target --out .pixelriver/drafts/images/<state>-richer.png` (a reference picture needs an OpenAI key, not
   Codex), or your host's own image tool. A paid picture needs the owner's allowance or yes. No image service: put the
   capture beside the locked frame and write down everything a player would call plain.
3. It may add richness, never change the style, palette, layout or cast the owner approved. Show it with `pixelriver
   targets review` and keep building: it replaces the locked frame when they pick it (in a hands-off build you decide,
   and say so).
4. List the differences as things to build ("chipped edges on the stone, dappled light under the trees, reeds along the
   bank"), as tasks in the plan. Group them by the files they touch, one helper per group; the hero and the camera stay
   with you. Replace a weak piece instead of tuning it.
5. `pixelriver look <scene> --beside <picture>` after each group, then a look check by fresh scorers.

These pictures are targets: they never ship, not even cropped.
