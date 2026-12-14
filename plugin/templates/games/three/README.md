# __TITLE__

Three.js + Vite + TypeScript starter, scaffolded by `pixelriver scaffold three`. The whole loop already
works: Boot → Title → Play ↔ Pause → Settings → Game over / Victory → Restart, on desktop and
phones (portrait and landscape), with sound, juice and the dev-only playtest kit. **It is deliberately
plain** (neutral greys, system font, stock beeps, a temporary tagline, a greybox example loop) so
anything left unstyled is obvious. Keep the wiring; make everything you can see and hear this
game's.

Where the browser cannot create a WebGL context (WebGL turned off, a blocklisted GPU, some virtual machines) the
game shows a "This game needs WebGL" message instead of a blank page (`src/game/webgl.ts`, called from `main.ts`);
any other error while the world is built shows "The game failed to start" with the error text.

Requires Node ^20.19 or >=22.12 (Vite 8).

```bash
npm install
npm view typescript dist-tags.latest                   # newest stable TypeScript (the latest tag only)
npm install -D --save-exact typescript@<that version>  # not pinned in this template: install what was found
npx tsc -v                                             # confirm it
pixelriver playtest install-browser                    # the browser the playtests drive: the build this game's Playwright needs
npm run dev       # http://localhost:__PORT__/  (dev build, playtest kit on)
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

## Make it this game's

- [ ] `PALETTE` and `FONTS` in `src/core/constants.ts` from `art/direction.md` (load web fonts from
      `public/` with `@font-face`); they theme the DOM screens, lights, fog and materials.
- [ ] `UI_SHAPE`: panel and button radius, borders, shadows and title glow to match the target frames. Keep
      `backdropBlur` at '0px': a blur over the canvas starves software rendering and stalls the playtests' screenshots.
- [ ] **Template defaults to replace** (none may ship; grep for each): in `index.html` the
      `<!-- Template defaults … -->` comment, `theme-color`, the grey-square favicon (a data URI) and the page
      background; the greys #1a1a1a, #1e1e1e, #202020, #262626, #2a2a2a, #2e2e2e, #383838, #5e5e5e, #7a7a7a,
      #8a8a8a, #9b9b9b, #b0b0b0, #bdbdbd, #c8c8c8, #d0d0d0, #d4d4d4, #e0e0e0, #ececec, #f2f2f2, #ffffff
      (`PALETTE` and the `:root` fallbacks in `src/ui/ui.css`); the `system-ui` font stacks (`FONTS`); the
      "restyle me" `GAME.tagline`; and this README's own template text (the intro, `## Make it this game's`,
      `## Where the game goes`, `## The editor surface`): rewrite it for the game.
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
      the M key and its hint, the pad Select button and the saved flag all go); then drop the `muted` taps from
      `pixelriver/audit/behaviour.json`.
      The same mute is the game's `sound` hook in `definePlaytest` (`src/main.ts`): the playtest window's Mute button and
      the game's own mute follow each other. Keep it if you replace the mute.
- [ ] Replace the example core loop **entirely** (`src/game/play.ts`, `src/game/models.ts`): rules,
      models, names, tuning, camera (`WORLD`), and its editor surface with the game's (see The editor surface).

## Where the game goes

| File | What to do |
|---|---|
| `src/game/play.ts` | **The example core loop (ball, pickups, rolling mines, dash). Replace it.** Keep `pushHud()` → `flow.hud()`, `flow.gameOver()` / `flow.victory()` with a `RunResult`, `over` true from the run's end (the flow adapter's `runOver()`: pause waits for the end card), `snapshot()`, the `frozen()` hit-stop check and `input.endFrame()` at the end of `update()`. |
| `src/game/models.ts` | Code-made greybox meshes and materials. Rebuild to the art direction; load glTF/textures from `public/` if the game has files. |
| `src/game/world.ts` | Renderer (pixel ratio up to 2), lights, fog, arena, the camera that fits the arena on any screen shape (`WORLD.fit*`), screenshake, the instanced particle renderer, `pick()` (pointer → floor point) and `floatText()`. |
| `src/game/title.ts` | Attract-mode backdrop behind the title screen. |
| `src/core/constants.ts` | `GAME`, `PALETTE`, `FONTS`, `UI_SHAPE`, `HUD_FIELDS`, `VIEW`, `WORLD`, `AUDIO`, `TUNING`: every look, sound and tuning value (`TUNING` as live knobs, saved to `src/core/tuning.json`). |
| `src/main.ts` | The render loop, the flow adapter (title/start/pause/snapshot, and runOver: no pause between a run's end and its end card), title-screen control hints (keys, pad and touch for every row), the touch layout (`stick`, `dpad`, or `direct` for a game played by touching it, with no stick) and its 1-3 action buttons. |

Coordinates: x right, z toward the camera (screen down), y up; `input.axis().y` maps to +z.

## The editor surface

`pixelriver play` opens the game in the playtest window, whose Tweaks tab (Tune, Scene, Live, Panels) and Play | Edit
show what the game declares to the PixelRiver Editor. The starter declares a small surface from its first playable
commit, as an example to copy and replace:

- **Tune**: `TUNING` (`src/core/constants.ts`) is `defineKnobs(...)`: each feel value with its limits, step and unit,
  in groups. Keep changes writes `src/core/tuning.json`, which `saved` lays over the defaults (production too). Read a
  value where it is used (`TUNING.player.maxSpeed`), never copied into a const at startup; `const P = TUNING.player`
  (a group) is fine. The meshes are unit-sized and scaled from the radii every frame (`src/game/models.ts`).
- **Scene and Play | Edit**: while a run is on, `declareEditor()` in `src/game/play.ts` declares the pickups as an
  entity type on the floor plane (`view` `3d-plane`, `plane: 'xz'`): pick, move, add and delete them, and Collect one
  from its menu. `removeEditor('play')` drops it when the run ends.
- **Live**: two readouts (fps, ball speed) and the labelled test actions of `definePlaytest` in `src/main.ts` (Start
  run, Win now, Lose now, Restart run).
- `pixelriver/scenarios/editor-surface.json` drives it with `editor` steps and proves each acts on play.

Replace it as you replace the example: the game's feel values (the wiki's `design/feel.md` and `design/controls.md`
rows) as knobs, each kind of placed thing (enemies, crates, platforms) as an entity type with its items in the edit that
adds it, the numbers worth watching as readouts, a label and group on every test action. All of it stays dev-only
(`defineEditor` inside `if (EDITOR_BUILD)`; in production `defineKnobs` returns the plain values). The Settings screen
stays the starter's own (themed, pad-navigable, saved by `core/save.ts`); `ship: true` is for a game that wants the
editor to draw and store its Settings or a level builder in the production game (the guide, §9). The guide:
`pixelriver guide pixelriver-editor`.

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
  card for a locked `VIEW.orientation`, banner timers on game time and `formatNumber()`, the one number format for
  the HUD and the end cards. Every color, font and shape is a CSS variable set from `constants.ts`. Type sizes, spacing steps and motion times are variables
  declared in `ui.css` `:root` (`--t-*`, `--space-*`, `--panel-pad`, `--btn-pad`, `--banner-pad`, `--d-*`, `--ease-*`). The
  pause button reads "Pause" before its key hint, and a banner is hidden while a menu screen is open. `createUI()`
  keeps whatever is already in `#ui` and returns two layers for the game, both above the touch controls and under
  the menus: `ui.hudRoot` (HUD widgets, shown in play and pause) and `ui.overlayRoot` (dialogs, handoff and
  tutorial cards, always shown). Taps on empty overlay space reach the game; buttons, form controls, links, labels,
  `[data-action]` and `.ui-interactive` elements take taps wherever they are mounted. Give `.ui-interactive` to any
  other tappable element and to a modal backdrop that must block taps.
- `core/audio.ts` — one AudioContext created on the first key/tap (browsers block audio before a gesture; also
  resumed after iOS interruptions), master/music/SFX buses, `play(name, pitch)` for `AUDIO.sfx` presets,
  `music.play('title' | 'play')` for `AUDIO.songs`, `loadSound()` / `playBuffer()` for files. `sfxPlayed` counts
  sounds per name for the playtest state. `window.__gameSfx` (starts per name) and `window.__gameSounds` (the
  declared `SOUNDS`) keep the same record in every build.
- `core/juice.ts` — trauma screenshake (scaled by the reduced-shake setting; `main.ts` sets the
  offset in world units from `TUNING.feel.shakeOffset` every step), `hitStop(ms)`, `Particles.burst()` (use `plane: 'xz'` and negative
  gravity in 3D), `Tweens`, easing, `approach` / `damp`.
- `core/input.ts` — actions over keyboard, mouse, touch and gamepad: `input.axis()`, `input.isDown(a)`,
  `input.pressed(a)`, `input.pointer`. Rebind keys in `BINDINGS` and pad buttons in `PAD_BUTTONS` (every action
  needs one). **One press does one action:** `input.onPress()` handlers run in registration order (flow first). The
  one that acts sets `p.handled = true`, and a screen change spends the press, so later handlers and
  `input.pressed()` never see it. Game key handlers check `p.screen === 'play'` (the screen the key went down on,
  not `flow.screen`) and set `p.handled` when they act. `input.lastSource` and `input.onSourceChange()` give the
  device of the latest press. The pad is read every animation frame, every game step (`input.stepPad()` in
  `main.ts`) and by `input.pollPad()`, which
  `window.__gameInput.pollPad()` exposes (production builds keep it), so a test driver's pad press lands on the
  next game step.
- `core/scale.ts` — the logical view: the short side is always 720 units and the long side follows
  the screen. `world.ts` sizes the arena from it, so a portrait phone gets a tall arena and the
  camera refits on every resize/rotation.
- `VIEW` (`core/constants.ts`, one literal line per setting) — `orientation` (`'any'`, `'landscape'`, `'portrait'`)
  keeps the view one way on every window. `pixelArt` and `pixelShort` are for the 2D starters (phaser, canvas):
  keep `pixelArt` false here. `core/scale.ts` would switch to pixel units (a short side near `pixelShort`, DPR not
  capped) that this starter is not built for, and `world.ts` would shrink the arena with the view.
- `core/text.ts` — `loadText()` / `loadLines()` for text and data files from `public/`, `\r` stripped.
- `core/pixel-font.ts` — a 5x7 bitmap font drawn in code (no font file): `ui/ui.ts` registers it when `FONTS` names
  `"Pixel 5x7"` (the 2D starters' pixel art does), and `drawPixelText()` plots it on a canvas as whole pixels.
- `core/save.ts` — settings + best score in localStorage under `GAME.saveKey` (named after the
  game), every access in try/catch.
- `core/testhook.ts` — dev-only deep links (`?screen=`).
- `playtest/` — the playtest kit (copied by `pixelriver scaffold` / `pixelriver kit add`; do not edit), with the three.js helpers
  `three-warmup.js` (warm-up, light pool), `three-hold.js` (holds), `three-pose.js` (twist limits, IK, clips by speed)
  and `three-anim.js` (a character's animation states).

## Load-bearing rules

- **The playtest kit is the test hook, and it is dev-only.** `src/playtest/` installs `window.__playtest` (version
  2) only in dev builds (or a `vite build --mode playtest` build opened with `?playtest=1`); production builds
  tree-shake it, so `dist/` holds no `__playtest`, and "pixelriver" only as the credit the Credits screen shows (the
  badge files, their alt text and link). `pixelriver ship-check` judges the build (`kit-in-build`,
  `pixelriver-in-build`, `credit-missing`): never remove the credit to clear a search of `dist/`.
  `startLoop({ update, render })` in `main.ts` runs the game in fixed 1/60 s steps (and lets the kit pause, tick
  and fast-forward it in dev builds). `definePlaytest()` in `main.ts` declares the game state (through
  `snapshot()`), actions, objectives and setup scenarios: replace the example's with the game's (one objective per
  win condition or Asked-for outcome, one scenario per stage, boss and ending), and commit scenarios in
  `pixelriver/scenarios/` that `pixelriver scenario run --all` passes. **Gameplay randomness uses the kit's `random()`** (via
  `rand`/`pick` in `core/juice.ts`), never `Math.random()`; cosmetic randomness (anything that never moves a body
  or a hit test: particles, bursts, sparkle, a mesh-only idle bob, attract drift) uses `fxRand` / `fxPick`
  (Math.random), so an effect never shifts a seeded run; game timers use `now()` (game time); `emit('name', data)`
  marks each game event (`core/flow.ts` already emits `screen`, `run_start`, `game_over` and `victory`). DOM
  overlays animate on wall time; banner timers run on game time (`ui.banner()`), so a capture stepped past a banner
  never shows it. Dev-only deep links: `?screen=play|pause|settings|credits|gameover|victory`.
- **Audio starts only after a gesture** (`initAudio()` unlock). Do not create another
  AudioContext; route new sounds through `core/audio.ts`.
- **Pause works on Esc and P** and is shown on screen; **game over and victory show a visible
  Restart button** with the key hint. Keep both when you restyle the screens.
- **One input does one action, and a scenario proves it.** `pixelriver/scenarios/one-press-one-action.json`
  presses Enter and Space with focus on the page (the `"blur"` step) on the title and on
  pause, then Space in play. Keep it: point its `dash` event at the game's main action and keep it
  passing.
- **The done audit's behaviour script.** `pixelriver/audit/behaviour.json` runs the title, taps every setting (with a
  reload), a dev URL override, pause and the pad menus on the production build: `pixelriver playtest script
  pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage` (desktop plus the phone size of the
  recorded orientation); the touch path is `pixelriver playtest script pixelriver/audit/touch.json --prod`, which
  `pixelriver audit ready` also asks for at the phone sizes of the recorded orientation. Keep their selectors in step
  with `ui.ts` and add the game's end screens. Keep each run in it shorter than the game's first threat (it plays four
  short runs: the keys, the taps after Quit to title, the pad, and a last one with held keys and a dash), so no run
  ends mid-script and leaves a tap without its screen; reach late screens with their own runs. Only the last run goes
  on: it is where the game's own round goes (the done audit's full run). Play it to the game's ending with held keys
  and the game's actions, never with waits alone, and screenshot the ending. `core/audio.ts` sets `<html data-music>`
  (`playing`, `ducked`, `stopped`): keep it when you replace the music player, so a production run can
  see the music start and come back after a pause.
- Pixel ratio is capped at 2 and shadows use one 1024² map: keep phones at 60 fps when adding
  lights, post-processing or meshes (share geometries/materials, use instancing).
- **Every shader program links at boot, and the light count never changes.** A program links the first time a
  material draws with a given light count or render target, and that blocks the frame (seconds at Play or at a first
  explosion on a real GPU). `main.ts` runs `warmUp()` (`playtest/three-warmup.js`) once the boot loader has painted (two frames), behind it: every
  material from the real camera (hidden title and play objects too) and one of each effect from `title.effects()` and
  `play.effects()`, then one draw. Add every new effect to `effects()`; with an EffectComposer pass
  `{ target: composer.readBuffer }`. Point lights come from `world.lights` (a fixed pool made at boot): never add,
  remove or hide a light in play, set its intensity. Load every model before the warm-up; after a later load (a level,
  a section) await `warmUp` again with `{ watch: gl }`. `pixelriver/scenarios/warm-no-relink.json` proves a run links no
  program: `game.gl` (`relinkWatch`) counts programs by identity and `game.gl.late` names any linked late.
- **Rigged models: holding and posing.** `playtest/three-hold.js` hangs a held object from the hand bone by its grip
  marker (`addMarkers`, `handFrame`, `attachHeld`: it cancels the hand bone's scale, 0.01 on a Meshy or Mixamo
  armature, so a real-size model hangs at 1:1) and reports `game.holds` with its drawn `lengthM` (add `holds.add(...)`
  in `main.ts`);
  `playtest/three-pose.js` keeps IK and aim layers from candy-wrapping limbs (`twoBoneIK`, `limitTwist`,
  `keepClipTwist`), spreads a lean over the spine (`spreadLean`) and picks locomotion clips by speed band
  (`pickClip`; a clip's own speed from the model check, or `clipGroundSpeed(clip, { root: model })`) instead of
  time-scaling one clip across every speed. `playtest/three-anim.js` plays a character's states file
  (`<model>.anim.json` beside the model): `createAnimator({ mixer, clips: gltf.animations, states })` throws at once,
  naming the clip, when the file and the model disagree; `anim.update(dt, { speed })` in the fixed-step update is the
  only `mixer.update` for that character, `anim.fire('attack')` says whether the state took it, and
  `anim.state()` goes into `definePlaytest`'s state as `anim: { <name>: anim.state() }`.
- **End screens and cards opened during play take an input grace.** `flow.gameOver()` and `flow.victory()` call
  `input.grace()`: for `CARD_GRACE_MS` (0.8 s of game time) every press is dropped and the key-up of a key pressed
  meanwhile is swallowed, so Space mashed as the card appears never skips it or clicks its focused button. Call
  `input.grace()` when the game opens its own card during play (level clear, day summary, dialogue). On the end
  cards a pad confirm, back or restart also needs a deliberate press (`Press.rested`: the button rested
  `PAD_REST_MS` first), so a button mashed in play never restarts the run or quits.
  `pixelriver/scenarios/card-no-skip.json` presses Space and Enter as the victory card appears: point it at the game's
  end card and keep it passing.
- **Pause waits for the end card.** From a run's end (the last hit, the last pickup, the clock at zero) to its end card
  (`TUNING.feel.endDelayMs`) the flow adapter's `runOver()` is true and `flow.pause()` refuses, so Esc, P, the Pause
  button, a blur or a hidden tab never hold the result back, and no Restart or Quit from that pause drops it and the
  best score. `pixelriver/scenarios/end-card-through-pause.json` presses Esc in that moment: point its `"win"` step at
  the game's own end of a run and keep it passing.
- **Fades run on wall time**: the playtest kit pauses the game clock at ready, so a fade stepped by the game
  loop freezes on its first colour in every capture taken before a tick. Fade with CSS or the Web Animations
  API, or settle the fade when the kit is ready.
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
- Keep `base: './'` and the project port (`__PORT__`, `strictPort`) in `vite.config.ts`.

## Credits and notices

- **The Credits screen** opens from the title (`?screen=credits` in a dev build). Its rows come from `CREDITS` in
  `src/core/constants.ts`: fill them in for the game. They scroll in their own area (up and down, the d-pad and the
  stick scroll them), and under them, under Tools and always in view with Back, it shows the "Made with PixelRiver"
  badge from `public/pixelriver/`, linked to https://pixelriver.ai: the dark badge on a dark panel, the light one on a
  light panel (read from the panel's colour each time the screen opens).
- **Keep the badge and the screen.** Under the PixelRiver License 1.1, every public release of a game made with PixelRiver
  shows the PixelRiver logo and the words "Made with PixelRiver" on its credits page, never on a title screen. Use the badge
  files unaltered: they are PixelRiver's.
- **`PIXELRIVER-NOTICE.md`** sits in `src/playtest/`, beside the playtest kit, and each of the starter's `.ts` files
  opens with a one-line notice. They name the starter's code as Game Code under the license: use it inside this game,
  and never offer it on its own as a template or tool.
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
