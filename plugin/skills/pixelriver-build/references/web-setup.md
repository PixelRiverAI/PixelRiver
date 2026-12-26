# Web game setup (Vite + TypeScript)

New phaser, three, canvas and babylon web games start from a tested toolkit: `pixelriver scaffold`. Never run an
interactive generator (its prompts hang without a terminal).

**No scaffold** for a stack the user named that has no template (Pixi, classic Babylon.js, Kaboom, React…), a non-web
engine or an existing project: §4 says what to add.

Contents: 1. Scaffold · 2. Make it this game's · 3. What the starter gives you, versions, Babylon Lite · 4. Load-bearing
parts, async boot, Three.js warm-up, other stacks · 5. Checks before the first playtest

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
npm test                          # the rules type-checked and played in Node: one bot wins, one loses (once you have written them)
```

- **You find the TypeScript version**; every other dependency is pinned. `npm view typescript dist-tags.latest`: the
  `latest` dist-tag only, never `beta`, `rc`, `next`, `dev` or `insiders`, and never a version you remember. Install it
  before the first build (`npm run build` runs `tsc --noEmit`). If a newer one flags code, fix the code:
  never downgrade TypeScript or relax `strict`.

| Stack | For |
|---|---|
| `phaser` | 2D action, arcade, platformer, top-down (Arcade physics) |
| `three` | 3D (the default 3D starter) |
| `canvas` | puzzle, card, board, words (no engine) |
| `babylon` | only when the user names Babylon, Babylon.js, Babylon Lite or Havok (Babylon.js **Lite** + Havok; WebGPU only, so players need a WebGPU browser) |

- Writes into the project root next to `pixelriver/`, including the playtest kit in `src/playtest/`
  (phaser, three and canvas; `babylon` has no kit binding yet);
  never touches the wiki, `.pixelriver/`, `AGENTS.md` or `CLAUDE.md` (in `pixelriver/` it only adds the example
  scenarios, when there are none yet: §2, and the done audit's `audit/behaviour.json` and `audit/touch.json`). Refuses
  to overwrite an existing `package.json` or `src/` unless `--force` (`.gitignore` is merged and always ignores `.env*`
  and `.claude/settings.local.json`; a `README.md` of the project's own is never overwritten). A starter scaffolded there
  before `pixelriver init` and still unchanged is replaced whole; the files of it that are gone from this version are named.
- **Orientation:** `--orientation` (from the camera: landscape for wide or diagonal scrolling,
  portrait for a tall view, else any) sets `VIEW.orientation` in `src/core/constants.ts`, is recorded
  in `pixelriver/project.json`, and sets the phone size `pixelriver/scenarios/*.json` and `pixelriver/audit/*.json` run
  at (phone-landscape, phone-portrait, or both for any). A locked game needs its own element with `data-rotate`, for a phone
  held the other way (`pixelriver ship-check`: turn-phone).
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

## 2. Make it this game's

A new project is a **toolkit and a placeholder**: behaviour that is easy to get wrong, as source the game owns, and
until the game is there a grey box and one line of plain text per screen. It has no sample game, no look and no made
screen, on purpose. The project's `README.md` (16 to 18 kB) is the one page to read before you build: where the game goes,
what each file gives and when to open it, how to wire an interface, the rules that hold. What costs time when missed:

- **The title, the pause, the settings, the HUD, the end of a run and the credits are this game's own work,** from its own
  target frames and before M1 closes: `pixelriver guide interface-design`. The toolkit takes whatever they are made of
  (elements, shapes on the canvas, meshes in the scene) and gives each focus, press, hold, back and values on every
  device. It ships no example of a screen, because every game then wears it.
- **Rules without a picture.** Put what needs no picture (scoring, waves, enemy choices, level layout, economy) in a module
  with no engine import, such as `src/sim/`: `step(state, input, dt)`, seeded random, events out. The game draws the
  state. Node then plays whole runs in moments (`npm test`, cited as `unit:<test file>`), and a bot that should win and one
  that should lose become ordinary tests, written with the rules before the picture. Node needs the real file name in its
  imports (`./rng.ts`). In Phaser with Arcade physics and in Babylon the engine's own loop stays: do this there only for the
  parts that are rules.
- **Every new action** gets a key in `BINDINGS`, a pad button in `PAD_BUTTONS` other than B (B is back on every menu;
  `src/core/controls.ts`), a touch control (`data-touch="<action>"` on an element or drawn thing of the play screen) and a row in
  `design/controls.md`. `pixelriver ship-check` fails an action with no pad button or touch control; a touch input read
  another way: `pixelriver project set ship.inputCoverage.<action>="<how>"`.
- **Favicon, `theme-color` and background** in `index.html`, then delete its "Template defaults" comment
  (`pixelriver ship-check` fails on any of the four and on a placeholder left in; a palette that really is #1e1e1e:
  `pixelriver project set ship.templateColors="<why>"`).
- **Knobs:** the `TUNING` set becomes the game's feel values (each `design/feel.md` and `design/controls.md` row names its
  knob). A milestone close refuses M1 with nothing declared ([pixelriver-editor.md](pixelriver-editor.md) §1).
- **Sound and words:** `AUDIO.sfx` and `AUDIO.songs` from `audio/direction.md`; every line the player reads from
  `design/concept.md` `## Tone`, and the line that ends a run names what ended it (`pixelriver-polish` references/words.md).
- **`CREDITS`:** the people and tools. The game's credits end with the PixelRiver badge (`creditBadge`), never the title
  screen. Name keys, globals, CSS classes and folders after the game: production builds name PixelRiver only there.
- **The scenarios it brings** carry `"example": true`: one press, one action; touch and pad; mashing into the end screen;
  pausing in the end beat; the title, pause and end readable and pressable at desktop and phone size, for a new player
  and with everything open (the setup scenario `full` in `src/main.ts`: keep it at the most the game can show, given with
  `store.pretend()`); three's boot resize, warm-up and first use; Phaser's warm-up. Point each at the game's own events and
  drop the field. Once the running game refuses a name one uses (a setup, an action, an objective, a knob) it leaves the
  gate and `pixelriver perf hitch` by itself, with a note; one that waits for an event the game no longer fires fails. The
  done audit's `pixelriver/audit/behaviour.json` and `touch.json` hold for any interface wired by the README's attributes:
  add the game's own screens, settings, ways out and endings to them.

## 3. What the starter gives you

Input on keys, mouse, pad and touch with the player's own bindings · which screen is on, and pause, over and won · focus,
press, hold and values in any layout · touch controls, and how much of the view the thumbs cover · scaling, notches and a
locked orientation · saving · sound with its unlock · shake, hit-stop, particles, tweens · text files and a font drawn in
code · recording and replay · the playtest kit · a dev build that says which words or things lie over each other, at every
size · per engine: resize, a lost graphics context, shader warm-up, and where a drawn thing is on the screen. The README has
the table. All of it renders at the device pixel ratio.

Pinned: vite 8.3.8, playwright 1.65.1, @types/node 26.6.6, phaser 4.2.1, three 0.187.0 (+ @types/three 0.187.0), @babylonjs/lite 1.39.3, @babylonjs/havok 1.3.14, @webgpu/types 0.1.74.
Phaser 4 changed some v3 APIs (filters replace
preFX/postFX, no bloom filter, `setTintFill()` → `setTint().setTintMode()`, `Geom.Point` →
`Vector2`, canvas renderer deprecated); the canonical v4 guides ship in
`node_modules/phaser/skills/`.

### Babylon Lite + Havok (`babylon`)

Babylon.js **Lite** is a new function-based, WebGPU-only engine, not classic Babylon: check every call against
`node_modules/@babylonjs/lite/index.d.ts`, never against memory, and read [babylon-lite.md](babylon-lite.md) before you
write any (the API, Havok, stepping, headless runs and 18 traps). Without a WebGPU browser the game shows "This game needs
WebGPU".

- Keep the boot guard (a failed start shows a message, never a blank page) and the device-loss handling (a loss pauses
  the run, recovery renders again, a failure says so; the stage makes its thin instances anew, which recovery leaves on the
  lost device: do the same with the game's own in `stage.onLost(false)`).
- **No playtest kit yet:** write `playtest kit: n/a (no binding yet)` in `tech/verification.md` (`pixelriver kit add`
  refuses it). Verify with `pixelriver playtest`, which re-runs a WebGPU game in Chromium's new headless mode
  (`report.json` → `webgpu`), and the dev-only `window.__pixelriver` hook (`src/core/kit.ts`: `state()`, and `run('<id>')` for a
  declared action or setup scenario); there is no scenario gate.

## 4. Load-bearing parts (keep them) and other stacks

These fix defects that game reviews keep finding: do not remove or bypass them.

- **The playtest kit** (`src/playtest/`, `window.__playtest` version 2, dev builds only; Vite
  tree-shakes it from production). The loop runs through `startLoop` (canvas, three) or
  `startPhaser` (Phaser); `definePlaytest()` in `main.ts` declares state (through the game's
  `snapshot()`), objectives, actions and setup scenarios; gameplay randomness uses its `random()`
  (`rand`/`pick` in `core/juice.ts`), game timers `now()`, game events `emit()`. Never edit the kit
  files and never reference `window.__playtest` in game code. `sfxPlayed` counts sounds per name.
  Reference: [playtest-kit.md](playtest-kit.md). A dev build opens a screen by its name: `?screen=pause`.
  `babylon` has the **dev-only test hook** instead: `window.__pixelriver`, set only inside `if (import.meta.env.DEV)` in
  `src/core/kit.ts`, with fields through the game's `snapshot()` and no reference anywhere else.
- **Audio unlock.** One AudioContext, created on the first key, pointer or touch in
  `core/audio.ts`; route every sound and music through it (Phaser's own audio is off).
- **What protects the player,** whatever the screens look like: a run can be paused, gone on with, started over and left;
  the loudness, mute, reduced motion and the controls can be reached; every device does all of it; the focus always shows.
  The list is in `pixelriver guide interface-design` §2.
- Also kept: `base: './'`, the strict project port, settings saved under a key named after the game.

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
onViewChange((v) => stage.resize(v)); // before any await
function progress(text: string) {
  if (!status.failed) showLoading(text); // the game's own loading screen; a failure stays on it
}
async function loadRequired(url: string) {
  try {
    return await loader.loadAsync(url);
  } catch (err) {
    status.failed ??= `Could not load ${url}: ${(err as Error).message}`;
    showLoading(status.failed);
    throw err;
  }
}
const hero = await loadRequired('models/hero.glb');
fitModel(hero.scene, { height: TUNING.player.height });
status.loading = false;
stage.resize(getView()); // the size now (core/scale.ts), whatever happened during loading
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
(`src/playtest/three-warmup.js`) once the loading text has painted (it shows at once; the warm-up waits two frames), so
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

They keep their own setup and conventions (a generator only when it runs without prompts, e.g. with a template flag). Add
what is missing from the parts above, then:

**Language: TypeScript.** A web game you set up on a user-named engine or by hand has TypeScript
source (Vite + TS, `strict`), never plain `.js` game source: the version from §1, sources in `src/**/*.ts`, a
`tsconfig.json` with `strict`, `noEmit`, `moduleResolution: "Bundler"` and `types: ["vite/client"]`,
and `"build": "tsc --noEmit && vite build"`. The one exception is a user who asked for a single plain HTML/JS file (an
`## Asked for` item in `design/scope.md`). An existing project keeps its language; do not convert it unprompted.

**The playtest kit:** `pixelriver kit add` (engine detected; `--engine phaser|three|canvas`) prints the snippet to wire
([playtest-kit.md](playtest-kit.md) §1-2). It refuses projects without Vite and Babylon Lite projects. Which games need the
kit, and what the others write: first-milestone.md §3. A game on the n/a path may keep the dev-only `window.__pixelriver`
hook; `pixelriver playtest` still reads it.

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
`.claude/settings.local.json`.

## 5. Checks before the first playtest

- `npm run build` passes with no TypeScript errors: a degraded fallback build hides real ones.
- `pixelriver playtest .` (the production build: it builds, serves and cleans up itself; `kit: absent` is right there) and
  `pixelriver scenario run --all` (the dev server on the project port, started and stopped for it) both run. Babylon Lite:
  `pixelriver playtest .` and `pixelriver playtest --cmd "npm run dev -- --port <N>" --port <N> .` instead. Stop any dev
  server you start by hand.
- After `npm run build`, `pixelriver ship-check` confirms that the output holds no playtest kit and no "pixelriver" string
  but the credit (`kit-in-build`, `pixelriver-in-build`), and that the credit is there (`credit-missing`; an error with
  `--finishing`).

Idea adapted from tasteskill (MIT) by Leonxlnx.
