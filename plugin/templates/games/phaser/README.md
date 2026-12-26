# __TITLE__

Phaser 4 + Vite + TypeScript, set up by `pixelriver scaffold phaser`.

<!-- toolkit/README.md -->

## Phaser

| File | What it is |
|---|---|
| `src/game/game.ts` | The run, as a Phaser scene: `create()` builds it, Phaser calls `update(time, ms)` and steps the Arcade physics. `start()` restarts the scene, so no body, timer or tween of the last run is left. |
| `src/game/view.ts` | The canvas in device pixels and a camera that zooms to match, so a scene works in game units (`viewSize()`) and stays sharp. In `create()`: `fitView(this, onResize)` fits the camera now and on every resize (`onResize` hears the new sizes, not the first), `shakeView(this)` draws the shake of `core/juice.ts` over any follow or bounds. `boxOf(thing)` says where a sprite is on the screen (for `menu.over()`), `worldAt(this, x, y)` what point of the world a tap means; a text takes `resolution: renderZoom()`. |
| `src/main.ts` | The Phaser config, what runs before and after each step, the boot, the playtest surface. |
| `src/playtest/phaser.js` | The kit's hold on Phaser's clock. Not to be edited. |

- **Phaser does the moving.** Arcade bodies in physics groups, colliders, overlaps, scene timers, tweens, animations and
  `this.add.particles()` step with their scene and stand still in a pause and a hit-stop. Only what decides more than
  movement and contact (waves, scoring, an economy, turns) goes into a file without Phaser. Give the physics world its
  bounds in game units (`game.ts` does): left alone they are the canvas's device pixels.
- **A scene of its own for what stays put.** A drawn title, pause or HUD is a second scene in the config's list, with
  `active: true` and `fitView(this)`: it is not restarted with the run, moves on while the run stands still, and no
  scroll or shake carries it. Its `create()` gives each thing to `menu.over()` once. More scenes of the run itself (a
  level, its backdrop) join `held` in `main.ts`.
- **A dev build measures what the scenes draw:** each text, and the image or shape under it, for `game.menu.faults`. A
  `Graphics` has no size of its own: the thing's `menu.over()` box stands for a plate drawn with one. Text behind a mask, a
  crop or a camera with a small viewport is not measured: there `menu.over()` takes `words`.
- **Every shader links behind the loading text.** Phaser links one the first time something draws with it, and one for
  each number of textures in a batch: `warmBatches(this)` draws those, and `create()` draws one of each light, filter
  and Graphics shape that shows later, while `flow.screen` is `'boot'`. `pixelriver/scenarios/warm-no-relink.json` proves it.
- Load files in the scene's `preload()`: the loading text waits for them. Pack sprites into atlases.
- `Phaser.Math.Between` and `Phaser.Math.RND` are not seeded for a replay: anything of play takes `rand` and `pick`. A tween
  that moves a sprite with a body moves the body too, so its numbers are of play.
- Taps on the game itself come through `input.onPointer()`, not Phaser's `setInteractive()`, which a recording cannot see.
- `VIEW.pixelArt`: a game unit is one pixel of the canvas, shown at a whole number of device pixels, and the short side is
  300 to 450 units. For the code-drawn font call `usePixelFont()` (`core/pixel-font.ts`) before `new Phaser.Game()`; its text
  stands at a multiple of 8 px on whole positions, with no stroke and no scaling.
- A lost WebGL context pauses the run and Phaser brings its textures back, but not what the game drew into a
  `DynamicTexture`: draw that again on the renderer's `RESTORE_WEBGL`.
- `node_modules/phaser/skills/` holds Phaser 4's own guides: what changed since 3 is in `v3-to-v4-migration/`.
