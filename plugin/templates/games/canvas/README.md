# __TITLE__

Canvas 2D + DOM + Vite + TypeScript starter (no engine), scaffolded by `pixelriver scaffold canvas`, for
puzzle, card, board and UI-heavy games. The whole loop already works: Boot → Title → Play ↔ Pause →
Settings → Game over / Victory → Restart, on desktop and phones (portrait and landscape), with
sound, juice and the dev-only playtest kit. **It is deliberately plain** (neutral greys, system font,
stock beeps, a temporary tagline, a greybox example loop) so anything left unstyled is obvious.
Keep the wiring; make everything you can see and hear this game's.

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
      `public/` with `@font-face`; pixel art starts on the code-drawn `PIXEL_FONT`); they theme the DOM screens and the board drawing.
- [ ] `UI_SHAPE`: panel and button radius, borders, shadows and title glow to match the target frames. Keep
      `backdropBlur` at '0px': a blur over the canvas starves software rendering and stalls the playtests' screenshots.
- [ ] **Template defaults to replace** (none may ship; grep for each): in `index.html` the
      `<!-- Template defaults … -->` comment, `theme-color`, the grey-square favicon (a data URI) and the page
      background; the greys #161616, #1a1a1a, #1e1e1e, #262626, #2a2a2a, #2c2c2c, #3a3a3a, #6a6a6a, #8a8a8a,
      #9b9b9b, #b0b0b0, #bdbdbd, #c8c8c8, #d4d4d4, #e0e0e0, #ececec, #f2f2f2, #ffffff (`PALETTE` and the `:root`
      fallbacks in `src/ui/ui.css`); the `system-ui` font stacks (`FONTS`); the "restyle me" `GAME.tagline`; and
      this README's own template text (the intro, `## Make it this game's`, `## Where the game goes` and The
      editor surface below): rewrite it for the game.
- [ ] Title treatment: `GAME.title`, `GAME.tagline` (temporary by default), and the attract demo
      behind the title.
- [ ] `CREDITS` in `src/core/constants.ts`: the Credits screen (Title, then Credits) lists the people who made the
      game and the credit lines its assets ask for (`CREDITS.md`). Keep the screen and the PixelRiver badge under it:
      every public release owes the credit (see Credits and notices).
- [ ] `HUD_FIELDS` and the `flow.hud()` calls from `ui/flow.md`: hide score, lives, goal or best when the game
      has none (many puzzle and narrative games), rename the labels. The score and lives boxes start hidden:
      only a `flow.hud()` value shows them.
- [ ] `AUDIO.sfx` and `AUDIO.songs` from `audio/direction.md` (the defaults are stock).
- [ ] Input (`src/core/input.ts`): `BINDINGS` for keys and `PAD_BUTTONS` beside it: map each game action to a
      pad button too (an action only in `BINDINGS` never works on a gamepad). Every new gameplay action gets a key,
      a pad button other than B (X, Y, a bumper or a trigger: B is back on every menu) and a touch button; `action2`
      (Shift, K / X, pad X and RB: Shift dashes or sprints in most games) is the spare one.
- [ ] Control hints and touch buttons (`src/main.ts`): every `ControlHint` row fills `keys`, `pad` and `touch`, and
      `touch.buttons` lists 1-3 `{ action, label }` buttons (primary first) for the game's actions. A game played by
      touching it (drag a card or a piece, tap a cell) takes `layout: 'direct'`: no stick or d-pad covers the screen,
      every other touch reaches the canvas, and the touch smoke and `pixelriver/audit/touch.json` drag on the canvas.
- [ ] Phone orientation: `VIEW.orientation` in `src/core/constants.ts` from the design (`'any'`, or `'landscape'` /
      `'portrait'`: a phone held the other way gets the rotate card and play pauses until it turns back).
- [ ] Mute: a brief that bans muting sets `ALLOW_MUTE = false` in `src/core/constants.ts` (the Settings switch,
      the M key and its hint, the pad Select button and the saved flag all go); then drop the `muted` taps from
      `pixelriver/audit/behaviour.json`.
      The same mute is the game's `sound` hook in `definePlaytest` (`src/main.ts`): the playtest window's Mute button and
      the game's own mute follow each other. Keep it if you replace the mute.
- [ ] Replace the example core loop **entirely** (`src/game/board.ts`): rules, pieces, names,
      tuning, and its editor surface with it (below).

## Where the game goes

| File | What to do |
|---|---|
| `src/game/board.ts` | **The example core loop: a turn-based grid (step, collect pickups, chasers follow with telegraphed moves). Replace it.** Keep `pushHud()` → `flow.hud()`, `flow.gameOver()` / `flow.victory()` with a `RunResult`, `over` true from the run's end (the flow adapter's `runOver()`: pause waits for the end card), `snapshot()`, the `frozen()` hit-stop check and `input.endFrame()` at the end of `update()`. Reusable patterns: queued input during animations, hold-to-repeat, click/tap on cells, hover highlight, a layout that reserves room for the HUD and the touch controls (`touchInsets()`, kept behind pause, so the board never jumps), a self-playing attract demo. |
| `src/game/stage.ts` | The canvas: logical units, high-DPI (device pixel ratio up to 2), letterboxed past `VIEW.maxAspect`, backdrop, screenshake, `roundRect()`, `withAlpha()`. |
| `src/core/constants.ts` | `GAME`, `PALETTE`, `FONTS`, `UI_SHAPE`, `HUD_FIELDS`, `VIEW`, `AUDIO`, `TUNING`: every look, sound and tuning value (`TUNING` is the editor's knob set; `src/core/tuning.json` holds the kept changes). |
| `src/main.ts` | The frame loop, canvas pointer events, the flow adapter (title/start/pause/snapshot, and runOver: no pause between a run's end and its end card), title-screen control hints (keys, pad and touch for every row), the touch layout (`dpad`, `stick`, or `direct` for a game played by touching it: drag and drop, cards, a board) and its 1-3 action buttons. |

Card or menu-heavy games: render pieces as DOM elements (absolutely positioned over `#game`, CSS
transitions for juice) instead of the canvas and keep the same flow, HUD and settings.

## The editor surface

The game is built with the PixelRiver Editor from its first playable commit: what it declares is what the owner gets in
the playtest window (`pixelriver play`: the Tweaks tab with Tune, Scene, Live and Panels, and Play | Edit). The
example's surface is the minimum; replace it with the game's as the loop is replaced:

- **Knobs.** `TUNING` (`src/core/constants.ts`) is `defineKnobs()`: each value tuned by feel with its limits, step and
  unit, in labelled groups. Read it where it is used (`TUNING.pickups.points`; an alias of a group is fine), never copied
  into a const at startup. Keep changes in the window writes `src/core/tuning.json`, which `saved` lays over the
  defaults in every build. Every feel row of `design/feel.md` and `design/controls.md` is a knob here.
- **Entity types.** `editorOn()` in `src/main.ts` declares the board while a run is on
  (`defineEditor({ name: 'play', view, types, entities, readouts })`; `editorOff()` removes it when the run ends): a
  pickup can be picked, moved a cell at a time, added, deleted and, from its menu, collected. The hooks are in
  `src/game/board.ts` (`pickupBoxes()`, `movePickup()`, `toPage()`). Each kind of thing the game places (enemies,
  crates, pickups, platforms) gets a type, its `items` (the verbs the owner would use on one) declared in the edit that
  adds it.
- **Readouts** (fps with a graph, pickups collected) and **Live buttons**: the `definePlaytest` actions with a `label`
  and `group` (Start, Win, Lose, Restart). Give every test action you write for a scenario one.
- It is all development-only (`if (EDITOR_BUILD)`; in production `defineKnobs()` returns the plain values), so `dist/`
  holds none of it. A Settings menu or a level builder the kit draws for players is a per-game choice (`ship: true`:
  `pixelriver guide pixelriver-editor`, §9); the starter's own Settings screen stays as it is.
- `pixelriver/scenarios/editor-surface.json` drives the surface with `"editor"` steps (a knob, a moved pickup, the
  Collect item): point it at the game's own knobs, types and items and keep it passing. `pixelriver editor` prints what
  the game declares.

## Modules (keep)

- `core/flow.ts` — the screen state machine and every screen key: **Esc and P** pause/resume, Enter/Space confirm,
  **R** restarts (pause and end screens), **M** mutes, Esc in Settings goes back (never also resumes), gamepad
  Start/A/B (B resumes from Pause; A activates the highlighted
  row; d-pad left/right steps a highlighted slider; a held d-pad or stick repeats on menus after 400 ms, every 120 ms), auto-pause when the tab is hidden or the window loses focus.
  Music per screen, best score (optional via `HUD_FIELDS.best`; `RunResult.score` is optional), settings. The game
  calls `flow.hud()`, `flow.banner()`, `flow.flash()`, `flow.gameOver()`, `flow.victory()`.
- `ui/ui.ts`, `ui/ui.css`, `ui/touch.ts`, `ui/menu.ts` — DOM screens: title, pause (with the "Esc / P" hint and a pause button),
  settings (master/music/SFX volume, mute, reduced shake), game over and victory with a visible **Restart** button
  plus key hint, HUD (from `HUD_FIELDS`), banner, flash, a highlighted row per menu screen kept in the game's own
  state (`ui/menu.ts`: pad A and Enter act on it after any blur, and the dev state shows it as `menu`), and on-screen
  touch controls (d-pad + Wait here) that
  appear only on touch during play (a key or pad press hides them), hints for keys, pad or touch
  (`input.lastSource`), a themed rotate card for a locked `VIEW.orientation`, banner timers on game time and
  `formatNumber()`, the one number format for the HUD and the end cards. Every color, font and shape is a CSS
  variable set from `constants.ts`. Type sizes, spacing steps and motion times are variables
  declared in `ui.css` `:root` (`--t-*`, `--space-*`, `--panel-pad`, `--btn-pad`, `--banner-pad`, `--d-*`, `--ease-*`). The
  pause button reads "Pause" before its key hint, and a banner is hidden while a menu screen is open. `createUI()` keeps whatever is already in `#ui` and returns two layers for the
  game, both above the touch controls and under the menus: `ui.hudRoot` (HUD widgets, shown in play and pause) and
  `ui.overlayRoot` (dialogs, handoff and tutorial cards, always shown). Taps on empty overlay space reach the game;
  buttons, form controls, links, labels, `[data-action]` and `.ui-interactive` elements take taps wherever they are
  mounted. Give `.ui-interactive` to any other tappable element and to a modal backdrop that must block taps.
- `core/audio.ts` — one AudioContext created on the first key/tap (browsers block audio before a gesture; also
  resumed after iOS interruptions), master/music/SFX buses, `play(name, pitch)` for `AUDIO.sfx` presets,
  `music.play('title' | 'play')` for `AUDIO.songs`, `loadSound()` / `playBuffer()` for files. `sfxPlayed` counts
  sounds per name for the playtest state. `window.__gameSfx` (starts per name) and `window.__gameSounds` (the
  declared `SOUNDS`) keep the same record in every build.
- `core/juice.ts` — trauma screenshake (scaled by the reduced-shake setting), `hitStop(ms)`,
  `Particles.burst()`, `Tweens`, easing, `approach` / `damp`.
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
  the screen (1280×720 desktop, 720×~1560 portrait phone, ~1560×720 landscape phone);
  `toLogical()` maps pointer events into it.
- `VIEW` (`core/constants.ts`, one literal line per setting) — `orientation` (`'any'`, `'landscape'`, `'portrait'`)
  keeps the view one way on every window. `pixelArt` switches `core/scale.ts` to whole-number pixel scaling: each
  game unit is k device pixels, k = round(short side × DPR / `pixelShort`), keeping the logical short side at
  300-450 for a `pixelShort` of 360 (1280×720 shows 640×360 at 2×, 1920×969 shows 640×323 at 3×), so the HUD and
  framing must work at a short side of 300.
- `core/text.ts` — `loadText()` / `loadLines()` for text and data files from `public/`, `\r` stripped.
- `core/pixel-font.ts` — a 5x7 bitmap font drawn in code (no font file, no third-party font licence, nothing to download): with
  `VIEW.pixelArt` on, `FONTS` names it (`PIXEL_FONT`), `ui/ui.ts` registers it, and the menus, cards and HUD use it
  at whole multiples of 8 px (`.pixel-font` in `ui/ui.css`), so no screen falls back to a system font beside the pixel
  art. `drawPixelText()` plots the same glyphs on the pixel canvas as whole pixels (`fillText` anti-aliases there;
  the score floaters use `drawPixelTextCentered()`). The ten digits share one width. A
  character it has no glyph for falls back to the next font: add the glyph's rows to its table.
- `core/save.ts` — settings + best score in localStorage under `GAME.saveKey` (named after the
  game), every access in try/catch.
- `core/testhook.ts` — dev-only deep links (`?screen=`).
- `playtest/` — the playtest kit (copied by `pixelriver scaffold` / `pixelriver kit add`; do not edit).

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
  or a hit test: particles, bursts, sparkle, a drawn-only idle bob, attract drift) uses `fxRand` / `fxPick`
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
  pause, then Space in play. Keep it: point its `turn` event at the game's main action and keep it
  passing.
- **The done audit's behaviour script.** `pixelriver/audit/behaviour.json` runs the title, taps every setting (with a
  reload), a dev URL override, pause and the pad menus on the production build: `pixelriver playtest script
  pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage` (desktop plus the phone size of the
  recorded orientation); the touch path is `pixelriver playtest script pixelriver/audit/touch.json --prod`, which
  `pixelriver audit ready` also asks for at the phone sizes of the recorded orientation. Keep their selectors in step
  with `ui.ts` and add the game's end screens. Keep each run in it shorter than the game's first threat (it plays four
  short runs: the keys, the taps after Quit to title, the pad, and a last one with held arrows, then Space, the main
  action, held with a direction), so no run ends mid-script and leaves a tap without its screen; reach late screens
  with their own runs. Only the last run goes on: it is where the game's own round goes (the done audit's full run).
  Play it to the game's ending with held keys and the game's actions, never with waits alone, and screenshot the
  ending. `core/audio.ts` sets `<html data-music>`
  (`playing`, `ducked`, `stopped`): keep it when you replace the music player, so a production run can
  see the music start and come back after a pause.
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
- **Pixel art is `VIEW.pixelArt`** (with `VIEW.pixelShort`: 360, or 180 for chunky). Every game unit is the same
  whole number of device pixels: `Stage` sizes the backing to the logical view, turns smoothing off every frame and
  `.pixel-canvas` in `ui.css` shows it pixelated on whole device pixels. Draw at whole-unit coordinates. A larger
  look means a larger `pixelShort`, never a fractional stretch.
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
