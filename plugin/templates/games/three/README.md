# __TITLE__

Three.js + Vite + TypeScript, set up by `pixelriver scaffold three`.

<!-- toolkit/README.md -->

## Three.js

| File | What it is |
|---|---|
| `src/game/stage.ts` | The renderer and its size, the lost WebGL context, the pool of point lights, the particles' mesh; `frame(w, h, from, look, share)` stands the camera so that much of the world fits any window, looking at `look` (the origin unless given); it is the one way to move the camera, since `render()` places it every frame: call it in each step with a `share` of the way for one that follows or flies to a menu. `pick(x, y, objects)` finds what is under a point, `boxOf(object)` says where a mesh is on the screen (for `menu.over()`). |
| `src/core/fit-model.ts` | `fitModel(root, { height })`: size an imported glTF from its posed bounds and stand it on the ground. Every loaded model goes through it. |
| `src/main.ts` | Boot, loop, shader warm-up, playtest surface. |
| `src/playtest/three-*.js` | The kit's helpers: the warm-up and light pool, held objects (`three-hold`), inverse kinematics and clips by speed (`three-pose`), a character's animation states (`three-anim`). Not to be edited. |

- **Every shader links at boot and the light count never changes.** A program links the first time a material draws with
  a light count or a render target, which blocks the frame for up to seconds. Load every model before `warm()` in
  `main.ts`, give `game.effects()` one of each effect that shows later, await `warm()` again after a later load, and take
  point lights from `stage.lights` (set the intensity; never add, remove or hide a light in play).
  `pixelriver/scenarios/warm-no-relink.json` proves it: `game.gl.late` names a late one.
- The pixel ratio is capped at 2. Keep one shadow-casting light, share geometries and materials, use instancing.
- Unit-size a mesh and scale it from its knob every frame, so a changed knob shows at once.
