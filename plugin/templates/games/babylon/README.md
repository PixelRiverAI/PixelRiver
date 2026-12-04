# __TITLE__

Babylon.js **Lite** + Havok physics + Vite + TypeScript starter, scaffolded by
`pixelriver scaffold babylon`. The whole loop already works: Boot → Title → Play ↔ Pause → Settings →
Game over / Victory → Restart, on desktop and phones (portrait and landscape), with sound, juice
and a dev-only test hook. **It is deliberately plain** (neutral greys, system font, stock beeps, a
temporary tagline, a greybox physics toy) so anything left unstyled is obvious. Keep the wiring;
make everything you can see and hear this game's.

**This starter is a preview.** Babylon.js Lite is a young engine whose API still changes, and this starter has
seen less use than the other three. Expect rough edges, and open an issue when you hit one.

**WebGPU only.** Babylon Lite has no WebGL fallback: players need a browser with WebGPU (recent
Chrome, Edge, Safari or Firefox with hardware acceleration). Without it the game shows a "This
game needs WebGPU" message instead of a blank page (`src/game/webgpu.ts`). Any other failed start
(assets, the Havok WASM, a code chunk) shows "The game failed to start", and a GPU device that is
lost and cannot be recovered shows "The graphics device was lost".

Requires Node ^20.19 or >=22.12 (Vite 8).

```bash
npm install
npm view typescript dist-tags.latest                   # newest stable TypeScript (the latest tag only)
npm install -D --save-exact typescript@<that version>  # not pinned in this template: install what was found
npx tsc -v                                             # confirm it
pixelriver playtest install-browser                    # the browser the playtests drive: the build this game's Playwright needs
npm run dev       # http://localhost:__PORT__/  (dev build, test hook on)
npm run dev:lan   # the same, on the local network too (a phone on the same Wi-Fi)
npm run build     # tsc --noEmit && vite build -> dist/
npm run preview   # serve dist/ on the same port
```

To play on a phone, put it on the same Wi-Fi, stop `npm run dev` (they share the port), run `npm run dev:lan` and open
the Network address it prints
(`http://<this computer's address>:__PORT__/`). The first time, Windows may ask whether Node.js may use the network:
allow it on private networks, or the firewall keeps the phone out. It serves the dev build (the source, the playtest
kit, the files under the project folder) to everyone on that network: use it on a network you trust, and stop it
when done.

The game is TypeScript (`strict`), never plain JS. If a newer TypeScript flags code, fix the code;
never downgrade TypeScript.

## Babylon Lite is not classic Babylon

`@babylonjs/lite` is a new, function-based engine. Check every call against
`node_modules/@babylonjs/lite/index.d.ts`, never against classic Babylon from memory, and never
add `@babylonjs/core` or `@babylonjs/lite-compat`.

- No classes: `createEngine`, `createSceneContext`, `createBox(engine, …)`, `addToScene`,
  `registerScene`. There is no `new Engine`, `new Scene`, `MeshBuilder`, `new Vector3`,
  `runRenderLoop`, `scene.enablePhysics` or `new HavokPlugin`.
- Mesh factories take the **engine**; every mesh needs a material and `addToScene`, all **before**
  `registerScene`. Pool what you spawn (`src/game/pool.ts`): `removeFromScene` disposes a mesh
  for good.
- **Show and hide with `setSubtreeVisible(mesh, on)`** (`show()` in `models.ts`). Writing
  `mesh.visible = true` after `registerScene` does not refresh Lite's cached draws, so a mesh
  that was hidden can stay invisible.
- Vectors are `{ x, y, z }`, colors `[r, g, b]` (0..1), `scene.clearColor` is `{ r, g, b, a }`.
  `position`, `rotation`, `scaling` and camera targets are observables: use `.set()`.
- After `registerScene`, call `markMaterialUboDirty(mat)` when you change a material.
- Physics calls take the world first (`applyPhysicsImpulse(world, body, …)`); events need
  `setPhysicsBodyCollisionEventsEnabled` per body; a trigger is `setPhysicsShapeIsTrigger(world,
  shape, true)` (the aggregate option `isTriggerShape` is ignored and gives a solid wall).
- `createGround` is a flat plane: give its collider explicit `extents`. Explicit extents are
  never scaled by `mesh.scaling`.
- Units are mixed: milliseconds for the loop, `stepScene`, `renderFrame` and
  `setPhysicsTimestepMs`; seconds for `setPhysicsTimestep` and `onPhysicsAfterStep`.
- No input manager, GUI or follow camera in Lite: input is `core/input.ts`, the UI is DOM, and
  the follow camera is `world.ts`. `onBeforeRender` callbacks run last-registered first.
- GPU device loss: `enableDeviceLostSceneRecovery` rebuilds the scene on a new device, but not
  thin-instance buffers (1.34), so `world.ts` replaces the thin-instanced meshes on recovery
  (`rebuildInstanced`); add yours there. `onEngineDeviceLost` also catches a loss recovery ignores.

The full list of verified APIs and traps is the PixelRiver `pixelriver-build` skill's
`references/babylon-lite.md`.

## Make it this game's

- [ ] `PALETTE` and `FONTS` in `src/core/constants.ts` from `art/direction.md` (load web fonts from
      `public/` with `@font-face`); they theme the DOM screens, clear color, lights and materials.
- [ ] `UI_SHAPE`: panel and button radius, borders, shadows and title glow to match the target frames. Keep
      `backdropBlur` at '0px': a blur over the canvas starves software rendering and stalls the playtests' screenshots.
- [ ] **Template defaults to replace** (none may ship; grep for each): in `index.html` the
      `<!-- Template defaults … -->` comment, `theme-color`, the grey-square favicon (a data URI) and the page
      background; the greys #000000, #1a1a1a, #1e1e1e, #202020, #262626, #2a2a2a, #2e2e2e, #303030, #3a3a3a,
      #4a4a4a, #5e5e5e, #6a6a6a, #8c8c8c, #9a9a9a, #9b9b9b, #b0b0b0, #bdbdbd, #c8c8c8, #d0d0d0, #d4d4d4,
      #e0e0e0, #ececec, #f2f2f2, #ffffff (`PALETTE` and the `:root` fallbacks in `src/ui/ui.css`); the
      `system-ui` font stacks (`FONTS`); the "restyle me" `GAME.tagline`; and this README's own template text
      (the intro, `## Make it this game's`, `## Where the game goes`): rewrite it for the game.
- [ ] Title treatment: `GAME.title`, `GAME.tagline` (temporary by default), and the title backdrop
      (`src/game/title.ts`).
- [ ] `CREDITS` in `src/core/constants.ts`: the Credits screen (Title, then Credits) lists the people who made the
      game and the credit lines its assets ask for (`CREDITS.md`). Keep the screen and the PixelRiver badge under it:
      every public release owes the credit (see Credits and notices).
- [ ] `HUD_FIELDS` and the `flow.hud()` calls from `ui/flow.md`: hide score, lives, goal or best when the game
      has none, rename the labels. The score and lives boxes start hidden: only a `flow.hud()` value shows them.
- [ ] `AUDIO.sfx` and `AUDIO.songs` from `audio/direction.md` (the defaults are stock).
- [ ] Input (`src/core/input.ts`): `BINDINGS` for keys and `PAD_BUTTONS` beside it: map each game action to a
      pad button too (an action only in `BINDINGS` never works on a gamepad). Every new gameplay action gets a key,
      a pad button other than B (X, Y, a bumper or a trigger: B is back on every menu) and a touch button; `action2`
      (Shift, K / X, pad X and RB: Shift dashes or sprints in most games) is the spare one.
- [ ] Control hints and touch buttons (`src/main.ts`): every `ControlHint` row fills `keys`, `pad` and `touch`, and
      `touch.buttons` lists 1-3 `{ action, label }` buttons (primary first) for the game's actions.
- [ ] Phone orientation: `VIEW.orientation` in `src/core/constants.ts` from the design (`'any'`, or `'landscape'` /
      `'portrait'`: a phone held the other way gets the rotate card and play pauses until it turns back).
- [ ] Mute: a brief that bans muting sets `ALLOW_MUTE = false` in `src/core/constants.ts` (the Settings switch,
      the M key and its hint, the pad Select button and the saved flag all go).
- [ ] Replace the example core loop **entirely** (`src/game/play.ts`, `src/game/models.ts`): rules,
      bodies, meshes, names, tuning (`TUNING`), platform and camera (`WORLD`).

## Where the game goes

| File | What to do |
|---|---|
| `src/game/play.ts` | **The example core loop (rolling ball, jump, trigger pads, boulders, crates). Replace it.** Keep `tick(dt)` as one fixed step (game logic → `world.step()` → physics events), `pushHud()` → `flow.hud()`, `flow.gameOver()` / `flow.victory()` with a `RunResult`, `over` true from the run's end (the flow adapter's `runOver()`: pause waits for the end card), `snapshot()` (the dev hook: player, pad, hits, falls…), `world.setTarget()` for the objective and `input.endFrame()` at the end of `tick()`. |
| `src/game/models.ts` | Code-made greybox meshes and materials (`material()`, `show()`). Rebuild to the art direction; load glTF from `public/` with `loadGltf` + `addToScene` if the game has files. |
| `src/game/world.ts` | WebGPU engine and scene, lights, the platform (ground with an explicit collider), Havok on a headless null-engine scene, the follow camera (portrait screens pull it back), screenshake, the thin-instance particle renderer, device-loss handling, `rayDown()` (jump check), `pick()` (pointer → floor point), `floatText()` and `setTarget()` (an edge arrow points at an off-screen objective). |
| `src/game/pool.ts` | Pooled props: hidden meshes made before `registerScene`, a Havok body per spawn. |
| `src/game/title.ts` | Attract-mode backdrop behind the title screen (crates raining on the platform). |
| `src/game/webgpu.ts` | The WebGPU check and the full-screen message panel (needs WebGPU / failed to start / device lost). |
| `src/core/constants.ts` | `GAME`, `PALETTE`, `FONTS`, `UI_SHAPE`, `HUD_FIELDS`, `VIEW`, `WORLD`, `PHYSICS`, `AUDIO`, `TUNING`: every look, sound and tuning value. |
| `src/main.ts` | The boot (WebGPU check → engine → `registerScene`), the fixed-step loop with render on demand, the flow adapter (title/start/pause/snapshot, and runOver: no pause between a run's end and its end card), title-screen control hints (keys, pad and touch for every row), the touch layout (`stick`, `dpad`, or `direct` for a game played by touching it, with no stick) and its 1-3 action buttons. |

Coordinates: Babylon is left-handed: x right, y up, +z away from the camera, so
`input.axis().y` (screen down) maps to -z. Metres and seconds.

## The loop (deterministic stepping)

`main.ts` owns the only loop (never `startEngine`, which runs its own rAF loop and resizes; never
`scene.fixedDeltaMs`, which steps once per frame, so 2× speed at 120 Hz):

1. A fixed-step accumulator runs `play.tick(STEP_S)` (or `title.tick`) once per
   `PHYSICS.stepMs` of real time. Pause and hit-stop drop time instead of banking it; a long
   hitch is capped at `PHYSICS.maxFrameMs`.
2. Each tick: game logic, then `world.step()` = `stepScene(physEngine, physScene, STEP_MS)` on the
   **headless null-engine scene** that holds the Havok world, then the queued physics events.
   Bodies drive meshes of the rendered WebGPU scene.
3. **Render on demand:** `world.render()` (`resizeEngine` then `renderFrame(engine, 0)`; renderFrame
   never resizes) only after a step, a resize, or while the camera shakes. Paused = no steps and
   no frames (`steps` / `renders` in the dev hook prove it).

## Modules (keep)

- `core/flow.ts` — the screen state machine and every screen key: **Esc and P** pause/resume, Enter/Space confirm,
  **R** restarts (pause and end screens), **M** mutes, Esc in Settings goes back (never also resumes), gamepad
  Start/A/B (B resumes from Pause; A activates the highlighted
  row; d-pad left/right steps a highlighted slider; a held d-pad or stick repeats on menus after 400 ms, every 120 ms), auto-pause when the tab is hidden or the window loses focus.
  Music per screen, best score (optional via `HUD_FIELDS.best`), settings. The game calls `flow.hud()`,
  `flow.banner()`, `flow.flash()`, `flow.gameOver()`, `flow.victory()`.
- `ui/ui.ts`, `ui/ui.css`, `ui/touch.ts`, `ui/menu.ts` — DOM screens: title, pause (with the "Esc / P" hint and a pause button),
  settings (master/music/SFX volume, mute, reduced shake), game over and victory with a visible **Restart** button
  plus key hint, HUD (from `HUD_FIELDS`), banner, flash, a highlighted row per menu screen kept in the game's own
  state (`ui/menu.ts`: pad A and Enter act on it after any blur, and the dev state shows it as `menu`), and on-screen
  touch controls that appear only on touch
  during play (a key or pad press hides them), hints for keys, pad or touch (`input.lastSource`), a themed rotate
  card for a locked `VIEW.orientation`, banner timers on `gameTime()` (wall time here) and `formatNumber()`, the one number format for
  the HUD and the end cards. Every color, font and shape is a CSS variable set from `constants.ts`. Type sizes, spacing steps and motion times are variables
  declared in `ui.css` `:root` (`--t-*`, `--space-*`, `--panel-pad`, `--btn-pad`, `--banner-pad`, `--d-*`, `--ease-*`). The
  pause button reads "Pause" before its key hint, and a banner is hidden while a menu screen is open. `createUI()`
  keeps whatever is already in `#ui` and returns two layers for the game, both above the touch controls and under
  the menus: `ui.hudRoot` (HUD widgets, shown in play and pause) and `ui.overlayRoot` (dialogs, handoff and
  tutorial cards, always shown). Taps on empty overlay space reach the game; buttons, form controls, links, labels,
  `[data-action]` and `.ui-interactive` elements take taps wherever they are mounted. Give `.ui-interactive` to any
  other tappable element and to a modal backdrop that must block taps.
- `core/audio.ts` — one Web Audio AudioContext created on the first key/tap (browsers block audio before a
  gesture; also resumed after iOS interruptions), master/music/SFX buses, `play(name, pitch)` for `AUDIO.sfx`
  presets, `music.play('title' | 'play')` for `AUDIO.songs`, `loadSound()` / `playBuffer()` for files.
  `sfxPlayed` counts sounds per name for the test hook. `window.__gameSfx` (starts per name) and
  `window.__gameSounds` (the declared `SOUNDS`) keep the same record in every build. (Lite's own audio engine is
  not used.)
- `core/juice.ts` — `gameTime()`: wall time (`performance.now()`) in this starter, which has no game clock, so
  a pause or a frame step never holds the input grace, a banner or a hit-stop. Trauma screenshake (scaled by the
  reduced-shake setting; `world.ts` sets the offset in metres), `hitStop(ms)`, `Particles.burst()` (use `plane: 'xz'` and negative gravity in
  3D), `Tweens`, easing, `approach` / `damp`.
- `core/input.ts` — actions over keyboard, mouse, touch and gamepad: `input.axis()`, `input.isDown(a)`,
  `input.pressed(a)`, `input.pointer`. Rebind keys in `BINDINGS` and pad buttons in `PAD_BUTTONS` (every action
  needs one). **One press does one action:** `input.onPress()` handlers run in registration order (flow first). The
  one that acts sets `p.handled = true`, and a screen change spends the press, so later handlers and
  `input.pressed()` never see it. Game key handlers check `p.screen === 'play'` (the screen the key went down on,
  not `flow.screen`) and set `p.handled` when they act. `input.lastSource` and `input.onSourceChange()` give the
  device of the latest press. The pad is read every animation frame (wall time here: no kit) and by `input.pollPad()`, which
  `window.__gameInput.pollPad()` exposes (production builds keep it), so a test driver's pad press lands on the
  next game step. Check it with real keys and focus on the page (`document.activeElement.blur()` first): one Enter
  on the title only starts the run, one Enter or Space on pause only resumes.
- `core/scale.ts` — the logical view (short side 720 units) for DOM layout; `world.ts` refits the
  camera on every resize/rotation.
- `VIEW` (`core/constants.ts`, one literal line per setting) — `orientation` (`'any'`, `'landscape'`, `'portrait'`)
  keeps the view one way on every window. `pixelArt` and `pixelShort` are for the 2D starters (phaser, canvas):
  keep `pixelArt` false here. `core/scale.ts` would switch to pixel units (a short side near `pixelShort`) that this
  starter is not built for, and `toLogical()` and `touchInsets()` would change units.
- `core/text.ts` — `loadText()` / `loadLines()` for text and data files from `public/`, `\r` stripped.
- `core/pixel-font.ts` — a 5x7 bitmap font drawn in code (no font file): `ui/ui.ts` registers it when `FONTS` names
  `"Pixel 5x7"` (the 2D starters' pixel art does), and `drawPixelText()` plots it on a canvas as whole pixels.
- `core/save.ts` — settings + best score in localStorage under `GAME.saveKey` (named after the
  game), every access in try/catch.
- `core/testhook.ts` — the dev-only test hook.

## Load-bearing rules

- **The test hook is dev-only.** `window.__pixelriver = { version: 1, state }` is set inside
  `if (import.meta.env.DEV)` in `core/testhook.ts`, which Vite strips from production builds. Add
  fields through `snapshot()`, never outside that guard. Production builds hold no `__pixelriver`, and
  "pixelriver" only as the credit the Credits screen shows (the badge files, their alt text and link).
  `pixelriver ship-check` judges the build after `npm run build` (`pixelriver-in-build`, `credit-missing`): never
  remove the credit to clear a search of `dist/`. Dev-only deep links:
  `?screen=play|pause|settings|credits|gameover|victory`.
- **No playtest kit yet: `playtest kit: n/a (no binding yet)`.** The PixelRiver playtest kit has no
  Babylon Lite binding, so this starter ships without it: write that line in
  `pixelriver/wiki/tech/verification.md`. `pixelriver kit add` refuses this project and the scenario gate
  (`pixelriver scenario run`) does not apply. Verify with `pixelriver playtest` (production build, and the dev
  build with `--cmd "npm run dev -- --port __PORT__" --port __PORT__` for the hook state) plus
  dev-only Playwright scripts that read `window.__pixelriver.state()`.
- **Audio starts only after a gesture** (`initAudio()` unlock). Do not create another
  AudioContext; route new sounds through `core/audio.ts`.
- **Pause works on Esc and P** and is shown on screen; **game over and victory show a visible
  Restart button** with the key hint. Keep both when you restyle the screens.
- **Keep the WebGPU check, the boot guard and the device-loss handling**: `boot()` in `main.ts`
  is one try (every failure shows a message), and a lost device pauses the run (no steps, no
  frames) until Lite recovers it. Keep the game's own fixed-step loop.
- Device pixel ratio is capped at 2 (`maxDevicePixelRatio`). Keep phones at 60 fps: share
  materials, use thin instances for many copies (the particles and floor grid do).
- **End screens and cards opened during play take an input grace.** `flow.gameOver()` and `flow.victory()` call
  `input.grace()`: for `CARD_GRACE_MS` (0.8 s) every press is dropped and the key-up of a key pressed
  meanwhile is swallowed, so Space mashed as the card appears never skips it or clicks its focused button. Call
  `input.grace()` when the game opens its own card during play (level clear, day summary, dialogue). On the end
  cards a pad confirm, back or restart also needs a deliberate press (`Press.rested`: the button rested
  `PAD_REST_MS` first), so a button mashed in play never restarts the run or quits.
- **Pause waits for the end card.** From a run's end (the last life, the last pad, the clock at zero) to its end card
  (`TUNING.feel.endDelayMs`) the flow adapter's `runOver()` is true and `flow.pause()` refuses, so Esc, P, the Pause
  button, a blur or a hidden tab never hold the result back, and no Restart or Quit from that pause drops it and the
  best score. Keep `Play.over` true from the run's end when you replace the core loop.
- **Cosmetic randomness** (anything that never moves a body or a hit test: particles, bursts, sparkle) uses
  `fxRand` / `fxPick`; gameplay randomness, and anything that moves a Havok body, uses `rand` / `pick`
  (`core/juice.ts`).
- **Fades run on wall time**: a fade stepped by the game loop stops whenever the loop does (pause, hit-stop, a
  lost device) and freezes a capture on its first colour. Fade with CSS or the Web Animations API.
- **Score pop-ups run on game time**: `World.floatText` texts rise and fade in `updateFloatText(dt)`, called from
  the play step, so a kit-stepped capture shows each where play left it. An effect of play animated on wall time
  (`Element.animate`) keeps running while the game is paused and shows stale in stepped captures.
- **Text and data files load through `core/text.ts`** (`loadText`, `loadLines`), which strips `\r`: a Windows
  checkout or a stash can turn a word list or level file CRLF. The `.gitattributes` that `pixelriver scaffold` writes
  keeps them LF in git.
- **Every build records the code-made sounds.** `core/audio.ts` keeps `window.__gameSfx` (starts per sound name)
  and `window.__gameSounds` (the declared `SOUNDS`, set by `initAudio()`), production included: keep both when
  you replace the player, so a production-build run can name the sounds that never played.
- **Every web game takes keyboard and mouse, a gamepad and touch, and every hint names the device.** Each gameplay
  action gets a key in `BINDINGS`, a pad button other than B in `PAD_BUTTONS` and a touch button in
  `touch.buttons` (1-3, primary first, in a thumb arc, each at least 56 CSS px; labels never wrap). Hints follow
  `input.lastSource` through `.only-keys`, `.only-pad` and `.only-touch` spans: fill all three in every `ControlHint`
  and in every hint you add. The touch controls hide on any key or pad press and come back on the next touch. The
  floating touch stick stays visible at rest (a faint ring): keep it visible when you restyle it. Frame the player,
  targets and HUD clear of `touchInsets()` (`ui/touch.ts`, game units) on phones; `underTouch(x, y)` checks a point.
  While the player stays on touch, pause and the end cards keep the play-time insets, so the frame never jumps.
  Show the game's numbers with `formatNumber()` (`ui/ui.ts`), the format the HUD and the end cards use.
- **Phone orientation is `VIEW.orientation`.** `'any'` supports both; `'landscape'` or `'portrait'` keeps the view
  that way and, on a phone held the other way, shows the themed rotate card (`ui.ts`) and pauses play until it is
  turned back (`core/flow.ts`, driven by `matchMedia` change events). Restyle that card; never hand-build another or
  poll the window size.
- Keep `base: './'`, the Havok `optimizeDeps.exclude` and the project port (`__PORT__`,
  `strictPort`) in `vite.config.ts`. The Havok WASM (~2 MB) is imported with `?url`, so dev and
  production builds both find it.
- Playtests need a WebGPU browser: `pixelriver playtest` re-runs a game that asks for WebGPU in
  Chromium's new headless mode (`report.json` → `webgpu`). Your own Playwright scripts launch
  `chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] })`;
  the default headless shell has no WebGPU adapter.

## Credits and notices

- **The Credits screen** opens from the title (`?screen=credits` in a dev build). Its rows come from `CREDITS` in
  `src/core/constants.ts`: fill them in for the game. They scroll in their own area (up and down, the d-pad and the
  stick scroll them), and under them, under Tools and always in view with Back, it shows the "Made with PixelRiver"
  badge from `public/pixelriver/`, linked to https://pixelriver.ai: the dark badge on a dark panel, the light one on a
  light panel (read from the panel's colour each time the screen opens).
- **Keep the badge and the screen.** Under the PixelRiver License 1.1, every public release of a game made with PixelRiver
  shows the PixelRiver logo and the words "Made with PixelRiver" on its credits page, never on a title screen. Use the badge
  files unaltered: they are PixelRiver's.
- **`PIXELRIVER-NOTICE.md`** sits in `src/`, and each of the starter's `.ts` files opens with a one-line notice. They
  name the starter's code as Game Code under the license: use it inside this game, and never offer it on its own as a
  template or tool.
- **Publishing the game's source** (a public repository, a source download): keep `PIXELRIVER-NOTICE.md` and the
  notice lines, and say in the project's README (this file, once it is the game's own) that it holds PixelRiver Game
  Code, in words like these: "This project holds PixelRiver Game Code (the files its PIXELRIVER-NOTICE.md lists) under
  the PixelRiver License 1.1, copyright Pixel River Inc.: anyone who gets it may use that code only as part of this
  project, or of one built on it, on the same terms, the PixelRiver credit included." A built copy needs no notice.
- `pixelriver ship-check` accepts the official badge files byte for byte under any name (a changed or converted copy is reported as such) and reports `credit-missing` when a build shows no credit. It is an
  error at the finishing gate.

## Renaming

`GAME.title` / `GAME.tagline` in `src/core/constants.ts`, `<title>` in `index.html`, `name` in
`package.json`. Changing `GAME.saveKey` resets saved settings. Re-running `pixelriver scaffold` never
overwrites this README.
