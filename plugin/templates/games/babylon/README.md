# __TITLE__

Babylon.js **Lite** + Havok physics + Vite + TypeScript, set up by `pixelriver scaffold babylon`.

**A preview, with two limits.** Lite draws with WebGPU only: a player without it reads why instead of a blank page. And the
playtest kit has no binding for Lite yet (`playtest kit: n/a (no binding yet)` in `pixelriver/wiki/tech/verification.md`), so
what this page says of `src/playtest/`, scenarios, the editor's window and `pixelriver/audit/` waits for one.

<!-- toolkit/README.md -->

## Babylon.js Lite and Havok

| File | What it is |
|---|---|
| `src/game/stage.ts` | The engine and its size, Havok's world (`stage.physics`) and its step, a lost graphics device, the particles; `frame(w, h, from, look, share)` stands the camera so that much of the world fits any window, looking at `look` (the origin unless given); it is the one way to move the camera, since `render()` places it every frame: call it in each step with a `share` of the way for one that follows or flies to a menu. `pick(x, y, meshes)` finds what is under a point, `boxOf(...meshes)` says where a thing is on the screen (for `menu.over()`; `getContainerMeshes()` gives a loaded model's). |
| `src/game/pool.ts` | `BodyPool`: what comes and goes in play (crates, shots), its meshes made hidden before `open()`, a Havok body for each while it is there. |
| `src/core/fit-model.ts` | `fitModel(container, { height })`: size an imported glTF from its posed bounds and stand it on the ground. Every loaded model goes through it. |
| `src/core/kit.ts` | Stands in for the playtest kit under the same names; `window.__pixelriver` in dev builds. |
| `src/main.ts` | Boot, loop, test hook. |

- **Lite is not classic Babylon.** Read `pixelriver guide babylon-lite` before the first line, and check every call against
  `node_modules/@babylonjs/lite/index.d.ts`, never against memory; never add `@babylonjs/core`.
- **Every mesh and model exists before `stage.open()`**, hidden until its turn (`setSubtreeVisible`, never `mesh.visible =`):
  a mesh that is added in play is built then, which stops the frame, and `removeFromScene` ends one for good.
- **One fixed step moves all**: `game.update(dt)`, then the bodies. Set velocities and impulses in `update`; what touched
  what arrives inside `stage.step()` (`onPhysicsCollision`, `onPhysicsTriggerBodies`): keep it in a list, act on it in the
  next `update`. A pause, a hit-stop and a lost device stop the bodies too.
- **After a lost device** Lite builds the scene again but for thin instances: make the game's own anew in `stage.onLost(false)`.
- **Checks**: `pixelriver playtest` runs the game in a browser with WebGPU. A script of your own starts
  `chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] })` on the dev
  server, plays with real keys, reads `window.__pixelriver.state()` (its `events` count what `emit()` named) and gets anywhere
  with `window.__pixelriver.run('<action or setup scenario>')` (`run('do', { what: 'settings' })` opens a screen); `?sounds=all` plays every declared sound on the first key.
- Keep `optimizeDeps.exclude` for Havok in `vite.config.ts`: its WASM is found beside its module. The pixel ratio is capped
  at 2; share materials, and use thin instances for many copies.
