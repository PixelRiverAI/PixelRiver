# Web game setup (Vite + TypeScript)

Start every new phaser, three, canvas or babylon web game from a vetted template: `pixelriver scaffold`.
Do not hand-write the setup and never run an interactive generator (prompts hang headless).

**When not to scaffold:** a stack or engine the user named that has no template (Pixi, classic
Babylon.js, Kaboom, React…), a non-web engine, or an existing project. Then follow §4 and add only
the load-bearing parts.

## Contents

1. Scaffold
2. Make it this game's
3. What the template gives you
4. Load-bearing parts (keep them) and other stacks
5. Checks before the first playtest

## 1. Scaffold

```bash
pixelriver scaffold <phaser|three|canvas|babylon> [--title "Name"] [--port N] \
  [--orientation landscape|portrait|any] [--pixel-art [--short N]]   # stack, orientation from the design; N: 90-1080
npm install
npm view typescript dist-tags.latest                    # newest stable TypeScript, e.g. prints X.Y.Z
npm install -D --save-exact typescript@<that version>   # the template does not pin TypeScript
npx tsc -v                                              # must print that version
pixelriver playtest install-browser   # only if `pixelriver capabilities` reports Chromium missing (the game's own Playwright; several hundred MB: tell the owner first, run it in the background or with a longer timeout)
npm run dev                       # http://localhost:<port>/ (dev build, playtest kit on; babylon: test hook)
npm run dev:lan                   # the same on the local network, for a phone (a trusted network; stop it after)
```

- **TypeScript is never hardcoded: the agent finds it.** Every other dependency is pinned in the
  template; TypeScript is left out so each game gets the newest stable release. Look it up with
  `npm view typescript dist-tags.latest`: the `latest` dist-tag only, never `beta`, `rc`, `next`,
  `dev` or `insiders`, and never a version you remember or read in a guide (it will be stale).
  `npm install`, then `npm install -D --save-exact typescript@<that version>`, then check `npx tsc -v`.
  `npm run build` (`tsc --noEmit`) needs it, so do this before the first build.
- **If a newer TypeScript flags template or game code, fix the code.** Never downgrade TypeScript
  to an older release or relax `strict`.

| Stack | For | Example core loop to replace |
|---|---|---|
| `phaser` | 2D action, arcade, platformer, top-down | `src/scenes/PlayScene.ts` |
| `three` | 3D (the default 3D starter) | `src/game/play.ts` |
| `canvas` | puzzle, card, board, UI-heavy (no engine) | `src/game/board.ts` |
| `babylon` | only when the user names Babylon, Babylon.js, Babylon Lite or Havok (Babylon.js **Lite** + Havok; WebGPU only, so players need a WebGPU browser) | `src/game/play.ts` |

- Writes into the project root next to `pixelriver/`, including the playtest kit in `src/playtest/`
  (phaser, three and canvas; `babylon` has no kit binding yet);
  never touches the wiki, `.pixelriver/`, `AGENTS.md` or `CLAUDE.md` (in `pixelriver/` it only adds the example
  scenarios when there are none yet: `example-win.json` (replace it), and `one-press-one-action.json`,
  `card-no-skip.json`, `end-card-through-pause.json` (Esc between a run's end and its end card is refused: pause
  waits for the card), `input-devices.json` (a touch tap and pad A drive the main action) and
  `volume-slider.json` (the pad steps a focused slider), all kept green (three also `boot-resize.json`: a resize right after boot reaches the renderer); and the done audit's
  `audit/behaviour.json` and `audit/touch.json`). Refuses to overwrite an existing
  `package.json` or `src/` unless `--force` (`.gitignore` is merged and always ignores `.env*` and
  `.claude/settings.local.json`; an existing `README.md` is never overwritten).
- **Orientation:** `--orientation` (from the camera: landscape for wide or diagonal scrolling,
  portrait for a tall view, else any) sets `VIEW.orientation` in `src/core/constants.ts`, is recorded
  in `pixelriver/project.json`, and sets the phone size `pixelriver/scenarios/*.json` and `pixelriver/audit/*.json` run
  at (phone-landscape, phone-portrait, or both for any).
- **Pixel art:** `--pixel-art` (implied by the `pixel-art` trait) sets `VIEW.pixelArt` and records
  `pixelArt` in `pixelriver/project.json`; `--short` is the art's short side in pixels (`VIEW.pixelShort`,
  90-1080, default 360, recorded as `pixelShort`): 180 or 360 usually, a creator's picture's measured art grid
  when there is one (`styles guess` prints `art grid:`, e.g. 384x216 is `--short 216`).
- **Change the view later:** `pixelriver scaffold --orientation <o> [--pixel-art [--short N]]` with no stack
  sets only these, before or after the scaffold, and copies no template file (never re-scaffold over a
  game in progress).
- Writes `.claude/launch.json` (the game slug, `npm run dev`, the project port) when there is none,
  so hosts can start the dev server preview; an existing one is never overwritten.
- **Project port:** `--port`, else the one recorded in `pixelriver/project.json`, `tech/stack.md` (Dev
  port row) or an existing `vite.config` (reused as is, with a warning outside 5200-5899), else
  random in 5200-5899 (other agents run games on this machine). `strictPort` for dev and preview, so a taken port fails loudly. Recorded in
  `pixelriver/project.json` (`port`, and `stack` if unset); record it in `tech/stack.md` too. If it is
  ever taken, change both ports in `vite.config.ts` (never re-scaffold over a game in progress),
  then `pixelriver project set port=<N>` and update `tech/stack.md`.
- Title: `--title`, else `pixelriver/project.json`, else the temporary "Untitled — restyle me". A title
  containing "pixelriver" is refused unless `--force`; the package name and save key never contain it.
- Needs Node ^20.19 or >=22.12 (Vite 8).

Then read the project's `README.md` and keep the screens, settings, pause and restart wiring.

## 2. Make it this game's

The template is deliberately plain (neutral greys, system font, stock beeps, a temporary tagline, a
greybox example loop) so a game that ships its defaults is obviously unstyled. Before the first
milestone closes, in `src/core/constants.ts` and around it:

- `PALETTE` and `FONTS` from `art/direction.md` (web fonts from `public/` via `@font-face`).
- `UI_SHAPE`: panel and button radius, borders, shadows and title glow. Keep `backdropBlur` at '0px': a blur over the
  game canvas re-reads it every frame, which starves software rendering (no GPU, the headless playtests) and stalls
  their screenshots; the panels' fill already sets the menus apart.
- The UI system: the type scale, spacing steps, button and panel recipe from `art/direction.md`
  `## UI typography` and the motion times from `ui/flow.md` `## Transitions`, as custom properties in the `:root` block of `src/ui/ui.css`, read by every
  rule below it; the starter declares them there already (`--t-*`, `--space-*`, `--d-*`, `--ease-*`) with neutral
  values, so give them the game's (`pixelriver-polish` references/ui-system.md).
- `CREDITS` (`{ role, names }` rows): the people and tools to credit. The Credits screen (Title, then Credits) ends with the
  PixelRiver badge under Tools, dark or light to match the Credits panel it sits on: keep it last, and never move it to the title screen.
  Production builds hold no kit and name PixelRiver only in that credit: name keys, globals, CSS classes and folders
  after the game.
- Favicon, `theme-color` and background in `index.html`, then delete its "Template defaults"
  comment (`pixelriver ship-check` template-defaults fails on any of the four; a palette that really is
  #1e1e1e: `pixelriver project set ship.templateColors="<why>"`).
- Every new action gets a key in `BINDINGS`, a pad button in `PAD_BUTTONS` other than B (X/Y, the
  bumpers or the triggers; B is back on every menu) and a touch button (`createTouchControls`), and a
  row in `design/controls.md` (`pixelriver ship-check` input-coverage fails an action the game reads without
  a pad button or touch control; a touch input read another way, such as taps on a lane:
  `pixelriver project set ship.inputCoverage.<action>="<how>"`).
- Title treatment: `GAME.title`, `GAME.tagline` (what the player does and where, in the game's own
  words, or empty), the title backdrop or attract demo.
- `HUD_FIELDS` and the `flow.hud()` calls from `ui/flow.md` (hide score, lives, goal or best the
  game does not have).
- `AUDIO.sfx` and `AUDIO.songs` from `audio/direction.md`, and the drum kit and step grid in
  `core/audio.ts`.
- The screen copy and markup in `ui.ts` (pause, game over, victory, hints, the heart icon), and the
  control hints and touch-button labels in `main.ts`: every line from the word sheet and voice card
  on `design/concept.md` `## Tone`, prompts as the key and the verb, the game-over line naming what
  ended the run (`pixelriver-polish` references/words.md).
- The example core loop replaced entirely: rules, shapes or models, names, tuning. Keep the run-ended state the flow
  adapter's `runOver()` reads, so pause waits for the end card (phaser, three and canvas: point the `"win"` step of
  `pixelriver/scenarios/end-card-through-pause.json` at the game's own end of a run).
- Its editor surface made the game's (phaser, three, canvas; [pixelriver-editor.md](pixelriver-editor.md) §1): the
  `TUNING` knob set becomes the game's feel values (each `design/feel.md` and `design/controls.md` row names its
  knob), the example `pickup` entity type becomes the game's placed kinds, each with its items, the readouts and labelled
  test actions follow its rules and verbs, and `pixelriver/scenarios/editor-surface.json` drives the game's own. Replace them, never delete them: milestone close
  refuses M1 with nothing declared. The Settings screen stays the starter's (`ship: true` knobs only for a kit-drawn
  one: §9 there).

## 3. What the template gives you

`core/flow.ts` (screens and their keys), `ui/` (DOM title, pause, settings, game over, victory,
HUD, banner, flash, touch controls; every color, font and shape a CSS variable from
`constants.ts`), `core/audio.ts` (buses, `play(name)` for `AUDIO.sfx`, `music` for `AUDIO.songs`,
sound files), `core/juice.ts` (shake, hit-stop, particles, tweens, easing), `core/input.ts`
(actions over keyboard, mouse, touch, gamepad), `core/scale.ts` (the short side is 720 logical
units by default and the long side follows the screen, so phones in portrait and landscape stay
readable; with `VIEW.pixelArt`, whole-number pixel scaling, k = round(short·dpr / VIEW.pixelShort),
clamped so the logical short side stays 300-450), `VIEW.orientation` (when locked, phones held the
wrong way get a rotate card and play pauses), `ui/touch.ts` (on phones, frame the player, targets
and HUD clear of `touchInsets()`, the visible controls' rects in logical units),
`core/save.ts`, `core/testhook.ts` (dev deep links; `babylon`: also its dev-only test hook), `core/fit-model.ts` (three and babylon: `fitModel` sizes an imported glTF to a target height on the ground from its posed, skinned bounds; use it for every model, Async boot below),
`core/constants.ts`, and the playtest kit (`playtest/`; phaser, three and canvas) with an example
objective, setup scenarios, `pixelriver/scenarios/example-win.json` (replace it) and
`one-press-one-action.json` (keep it green: point its main-action counter, `dash` or `turn` on
canvas, at the game's main action). Its input rule: a game handler checks `p.screen === 'play'` and
sets `p.handled` when it acts, so one press never does two things; tappable elements added under
`#ui` go in `ui.hudRoot` or `ui.overlayRoot` (children of `.ui` need `pointer-events: auto`).
`pixelriver/audit/behaviour.json` (phaser, three and canvas; desktop and the phone size, with a pad path)
and `pixelriver/audit/touch.json` (the touch path at the phone size) are the done audit's scripts for these
screens (extend them with the game's end screens and modes). The music player sets `<html data-music>` (`playing`, `ducked`,
`stopped`; `musicState()` in the playtest state): keep it, it is how a production-build run sees
synthesized music start and resume. The scaffold never touches the wiki or `AGENTS.md`, picks the
project port (5200-5899, `strictPort`, reusing a recorded one) and records stack and port in
`pixelriver/project.json`. All of them render at the
device pixel ratio (Phaser: canvas in device pixels plus a zoomed camera, `src/scenes/view.ts`).
Pinned: vite 8.3.8, playwright 1.65.1, phaser 4.2.1, three 0.187.0 (+ @types/three 0.187.0), @babylonjs/lite 1.39.3, @babylonjs/havok 1.3.14, @webgpu/types 0.1.74.
TypeScript is the one dependency not pinned: use the newest stable, found by the §1 lookup
(`npm view typescript dist-tags.latest`). Phaser 4 changed some v3 APIs (filters replace
preFX/postFX, no bloom filter, `setTintFill()` → `setTint().setTintMode()`, `Geom.Point` →
`Vector2`, canvas renderer deprecated); the canonical v4 guides ship in
`node_modules/phaser/skills/`.

### Babylon Lite + Havok (`babylon`)

Babylon.js **Lite** is a new function-based, WebGPU-only engine, not classic Babylon: check every
call against `node_modules/@babylonjs/lite/index.d.ts`, never `@babylonjs/core`,
`@babylonjs/lite-compat` or classic APIs from memory. **Players need a WebGPU browser** (recent
Chrome, Edge, Safari or Firefox); without one the game shows "This game needs WebGPU"
(`src/game/webgpu.ts`), never a blank page.

- Map: `src/game/world.ts` (engine, scene, platform, Havok world, follow camera, particles),
  `play.ts` (example loop), `pool.ts` (pooled bodies), `models.ts`, `title.ts`, `webgpu.ts`;
  `main.ts` owns the loop. Same `core/` and `ui/` as the other templates (Web Audio, not Lite's audio).
- Deterministic stepping: Havok lives on a headless null-engine scene
  (`createNullEngine` + `createSceneContext(…, { defaultRenderTask: false })`); the game's own
  accumulator runs game logic then `stepScene(physEngine, physScene, 1000 / 60)` per fixed step,
  and renders on demand (`resizeEngine` then `renderFrame(engine, 0)`). Never `startEngine` with
  `scene.fixedDeltaMs` (2× speed at 120 Hz).
- Top traps: no `new Engine` / `new Scene` / `MeshBuilder` / `runRenderLoop` / `HavokPlugin`; mesh
  factories take the engine and everything is added before `registerScene`; toggle meshes with
  `setSubtreeVisible` (after registration a bare `mesh.visible = true` can stay invisible);
  `setPhysicsShapeIsTrigger`, not the ignored `isTriggerShape`; `createGround` needs explicit
  collider extents (never scaled); `renderFrame` does not resize; units mix ms and seconds;
  `onBeforeRender` runs last-registered first; observables use `.set()`; device-loss recovery
  leaves thin-instance buffers on the lost device (the template rebuilds them).
- Keep the template's boot guard (a failed start shows a message, never a blank page) and its
  device-loss handling (a loss pauses the run; recovery renders again; failure says so).
- Playtests: `pixelriver playtest` re-runs a game that asks for WebGPU in Chromium new headless
  (`report.json` → `webgpu`); the default headless shell has none.
- **No playtest kit yet:** the kit has no Babylon Lite binding, so a Babylon Lite game is
  `playtest kit: n/a (no binding yet)` (write it in `tech/verification.md`; `pixelriver kit add` refuses
  it). Verify with `pixelriver playtest` and the dev-only `window.__pixelriver` test hook (`core/testhook.ts`);
  the scenario gate does not apply.

Full verified API, Havok and headless notes, and all traps: [babylon-lite.md](babylon-lite.md).

## 4. Load-bearing parts (keep them) and other stacks

These fix defects that game reviews keep finding. Restyle freely; do not remove or bypass them.

- **The playtest kit** (`src/playtest/`, `window.__playtest` version 2, dev builds only; Vite
  tree-shakes it from production). The loop runs through `startLoop` (canvas, three) or
  `startPhaser` (Phaser); `definePlaytest()` in `main.ts` declares state (through the game's
  `snapshot()`), objectives, actions and setup scenarios; gameplay randomness uses its `random()`
  (`rand`/`pick` in `core/juice.ts`), game timers `now()`, game events `emit()`. Never edit the kit
  files and never reference `window.__playtest` in game code. `sfxPlayed` counts sounds per name.
  Reference: [playtest-kit.md](playtest-kit.md). Dev-only deep links: `?screen=play|pause|settings|gameover|victory`.
  `babylon` (no kit binding yet) keeps the **dev-only test hook** instead: `window.__pixelriver = { version: 1, state }`
  set only inside `if (import.meta.env.DEV)` in `core/testhook.ts`; add fields through the game's
  `snapshot()`, never reference the hook anywhere else.
- **Audio unlock.** One AudioContext, created on the first key, pointer or touch in
  `core/audio.ts`; route every sound and music through it (Phaser's own audio is off).
- **Pause on Esc and P**, shown on screen (HUD pause button with the key hint); Esc in Settings
  goes back to Pause without also resuming.
- **Visible restart.** Game over and victory show a Restart button with the "Enter / R" hint, and
  restart resets the run (score, lives, entities).
- Also kept: `base: './'`, the strict project port, settings (master/music/SFX volume, mute,
  reduced shake) persisted under a key named after the game, touch controls only on touch devices.

### Async boot (models and other startup loads)

The starters boot synchronously. When the game loads models, textures or audio at startup, keep these (two real boot
bugs: a resize during loading never reached the world, and a required model's failure was overwritten by later
progress):

- **Register the resize listener before the first await**, and apply the current size once loading ends: a resize
  during loading must reach the renderer, the camera and the composer.
- **Keep the kit ready while models stream in** (the title or a loading screen runs), or call `setReady(false)`
  before loading and `setReady(true)` after; never leave the kit unready on a failure.
- **Errors are sticky:** the first failure of a required load stays on screen ("Could not load hero.glb: <reason>")
  and later progress never overwrites it; optional loads fall back and log once.
- **Imported models go through `fitModel`** (`src/core/fit-model.ts`) before they are placed.

```ts
const status = { loading: true, failed: null as string | null };
onViewChange((v) => world.resize(v)); // before any await
function progress(text: string) {
  if (!status.failed) ui.loading(text); // a failure stays on screen
}
async function loadRequired(url: string) {
  try {
    return await loader.loadAsync(url);
  } catch (err) {
    status.failed ??= `Could not load ${url}: ${(err as Error).message}`;
    ui.loading(status.failed);
    throw err;
  }
}
const hero = await loadRequired('models/hero.glb');
fitModel(hero.scene, { height: TUNING.player.height });
status.loading = false;
world.resize(getView()); // the size now (core/scale.ts), whatever happened during loading
```

Expose `boot: { loading, failed }` in the playtest state and extend `pixelriver/scenarios/boot-resize.json` with it (a
dev-only query such as `?failModel=hero` that makes one load fail, then expect `game.boot.failed` to name it after
the other loads finish).

**Three.js post-processing:** an `EffectComposer` copies the renderer's pixel ratio only when it is created: on every
resize or DPR change call `renderer.setPixelRatio`, `renderer.setSize`, `composer.setPixelRatio` and
`composer.setSize` together, and run bloom at half size; one shadow-casting light, nothing transparent casting
(`pixelriver-target-art` references/code-art.md).

**Three.js shader warm-up and lights:** a program links the first time a material draws with a given light count,
render target or variant, and the link blocks the frame (a 3D game froze 7-12 s at Play and 6 s when a barrier's
lights were removed). The three starter calls the kit's `warmUp(renderer, scene, camera, { effects, target })`
(`src/playtest/three-warmup.js`) once the boot loader has painted (it shows at once; the warm-up waits two frames), so
the freeze runs behind it, then `flow.ready()` and `setReady(true)`: pass one
hidden instance of every later effect (debris, scorch, muzzle flash) and, with a composer, `target:
composer.readBuffer`. Load every model before it; after a later load (a level, a section) await `warmUp` again with
`{ watch: gl }`. Make every light at boot (`lightPool`) and never add, remove or hide one in play: set its intensity
to 0. `relinkWatch` counts programs by identity (`game.gl`: a disposed material never hides a relink) and
`pixelriver/scenarios/warm-no-relink.json` expects `game.gl.relinked == 0` and `game.gl.late == "none"` (else it names the
late programs); `perf-first-use.json` is the hitch scenario `pixelriver perf hitch` plays in real time on the GPU, and every
scenario run's relink gate fails 3+ lit programs relinked at a new light count. Never count
`renderer.info.programs.length` (a late model load or a disposed material changes it). An existing three game gets
the helpers with `pixelriver kit add`, which prints the wiring and the scenario.

### Other stacks and existing projects (no scaffold)

Onboarded projects and user-chosen stacks keep their own setup (scaffold with their own CLI only
if it runs non-interactively, e.g. with a template flag); add what is missing, following their
conventions: the parts above, then:

**Language: TypeScript.** A web game you set up on a user-named engine or by hand has TypeScript
source (Vite + TS, `strict`), never plain `.js` game source. Use the generator's TypeScript template
if it has one, and install TypeScript as in §1: the newest stable from
`npm view typescript dist-tags.latest` (never a remembered, beta, rc or next version),
`npm install -D --save-exact typescript@<that version>`, `npx tsc -v`; if it flags code, fix the code,
never downgrade it. A hand-rolled project mirrors the template: sources in `src/**/*.ts`, a
`tsconfig.json` with `strict`, `noEmit`, `moduleResolution: "Bundler"` and `types: ["vite/client"]`,
and `"build": "tsc --noEmit && vite build"`. The one exception is a user who explicitly asked for a
single plain HTML/JS file: that is an `## Asked for` item in `design/scope.md`, so honor it. An
existing project keeps its own language and conventions; do not convert it unprompted.

The playtest kit: run `pixelriver kit add` (engine detected; `--engine phaser|three|canvas`) and wire the
snippet it prints: the game loop through `startLoop({ update, render })` or `startPhaser(game)`,
`definePlaytest({ state, objectives, scenarios, actions })` with the fields the game has (scene,
score, lives, level, player, paused, sfxPlayed), `random()` for gameplay randomness, `emit()` for
game events. (The `window.__pixelriver = { version: 1, state }` hook belongs to the Babylon Lite starter only.)
`pixelriver kit add` refuses projects without Vite and Babylon Lite projects; the
kit and the scenario gate are required for a Vite game whose loop the kit can own through its
phaser, three or canvas binding.
Babylon Lite games are `playtest kit: n/a (no binding yet)` and use `pixelriver playtest`; anything else
writes `playtest kit: n/a: <reason>` in `tech/verification.md` and uses `pixelriver playtest` plus ad-hoc
scripts. A game on the n/a path may keep a dev-only `window.__pixelriver = { version: 1, state }` hook
(set only inside `if (import.meta.env.DEV)`); `pixelriver playtest` still reads it.

Audio unlock (browsers start audio suspended until a gesture; reuse one context):

```ts
let audio: AudioContext | null = null;
const unlock = () => { audio ??= new AudioContext(); if (audio.state !== 'running') void audio.resume(); };
for (const ev of ['keydown', 'pointerdown', 'touchend']) window.addEventListener(ev, unlock, { capture: true });
```

Also check: `base: './'`, `server: { port: <N>, strictPort: true, watch: { ignored: ['**/.pixelriver/**'] } }`
with a port in 5200-5899 (a watched `.pixelriver/` reloads the page and breaks bake-off file moves),
`playwright` and `typescript` (newest stable, as above) as devDependencies, `.gitignore` with
`node_modules/`, `/dist/` (anchored: a bare `dist/` also hides `pixelriver/provenance/dist/`), `.env*` and
`.claude/settings.local.json`. Synthesis recipes, music loops, mix and mute: `pixelriver-polish`
references/recipes.md.

## 5. Checks before the first playtest

- `npm run build` passes with no TypeScript errors (a degraded fallback build hides real errors),
  on the newest stable TypeScript (`npx tsc -v` matches `npm view typescript dist-tags.latest`).
- `pixelriver playtest .` (production build; it builds, serves and cleans up itself; `kit: absent`) and
  `pixelriver scenario run --all` (dev server on the project port, started and stopped for it; the
  scaffold's `example-win` and `one-press-one-action` scenarios pass) both run. Babylon Lite (`playtest kit: n/a (no binding
  yet)`): `pixelriver playtest .` and `pixelriver playtest --cmd "npm run dev -- --port <N>" --port <N> .` (dev
  build with the hook) instead (`report.json` → `webgpu`: `available` means it ran on WebGPU). Stop
  any dev server you start by hand.
- After `npm run build`, `pixelriver ship-check` confirms the output holds no playtest kit and no
  "pixelriver" string other than the PixelRiver credit (`kit-in-build`, `pixelriver-in-build`), and that the
  credit is there (`credit-missing`; an error with `--finishing`).

Idea adapted from tasteskill (MIT) by Leonxlnx.
