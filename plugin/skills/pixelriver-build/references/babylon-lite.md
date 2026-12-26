# Babylon.js Lite + Havok: verified facts and traps

Verified against `@babylonjs/lite` 1.34.0 and `@babylonjs/havok` 1.3.14 (`index.d.ts`, the package
source and a running prototype); every API cited here re-checked against 1.39.3's `index.d.ts`, the
version the Babylon starter pins. Lite is **not** classic Babylon: a new function-based, WebGPU-only
engine. Check every call you write against `node_modules/@babylonjs/lite/index.d.ts`; never use
`@babylonjs/core`, `@babylonjs/lite-compat` or classic APIs from memory.

## Contents

1. Status and versions
2. Core API
3. Havok
4. Deterministic stepping and render on demand
5. Headless WebGPU (playtests)
6. Traps

## 1. Status and versions

- Docs: https://doc.babylonjs.com/lite/ · repo: https://github.com/BabylonJS/Babylon-Lite (Apache-2.0).
- Version 1.x, but **minor versions break** (see its CHANGELOG) and backward compatibility is not
  a goal: pin exact versions. npm's highest version, `2.0.0`, is deprecated ("released in error");
  use the `latest` dist-tag.
- Plain data plus standalone `create*` functions, no classes; tree-shakable; optional features
  behind `enable*` / `register*` calls.
- **WebGPU only**, no WebGL fallback: `createEngine` throws without an adapter. `@babylonjs/lite-gl`
  is a separate 2D micro-engine, not a fallback.

## 2. Core API

| Need | Lite API |
|---|---|
| Engine | `await createEngine(canvas, { msaaSamples, maxDevicePixelRatio })` |
| Scene | `createSceneContext(engine)`, `addToScene(scene, x)`, then `await registerScene(scene)` (add content first); `scene.clearColor = {r,g,b,a}`; `scene.camera = cam` |
| Camera | `createFreeCamera(pos, target)` (`position` / `target` are observables: `.set()`), `createArcRotateCamera(α, β, r, target)`; `camera.fov` (radians). No follow camera |
| Lights | `createHemisphericLight([0,1,0], i)`, `createDirectionalLight(dir, i)`, `createPointLight`, `createSpotLight` |
| Meshes | `createBox` / `createSphere` / `createGround` / `createCylinder` / `createCapsule` / `createPlane` **take the engine**; assign `mesh.material` yourself |
| Materials | `createStandardMaterial()` (`diffuseColor: [r,g,b]`, `alpha`, `emissiveColor`, `disableLighting`), `createPbrMaterial(…)`; after `registerScene`, `markMaterialUboDirty(mat)` after edits |
| Visibility | `setSubtreeVisible(mesh, on)` (also hides children linked with `setParent`) |
| Many copies | `setThinInstances(mesh, matrices, capacity)`, `setThinInstanceColors`, `setThinInstanceCount` (column-major matrices; widen `mesh.boundMin/boundMax` so the prototype is not culled) |
| glTF | `addToScene(scene, await loadGltf(engine, url))` |
| Loop | `await startEngine(engine)` (own rAF, resizes each frame) or manual `renderFrame(engine, deltaMs)` (**no resize**: call `resizeEngine(engine)` first) |
| Screen ↔ world | `projectWorldToScreen(p, getViewMatrix(cam), getViewProjectionMatrix(cam, aspect), opts)`, `createPickingRay(x, y, vp, w, h)` |
| Input / GUI | none built in: DOM events and DOM UI |
| Disposal | `removeFromScene` (disposes a mesh for good), `disposePhysics`, `disposeScene`, `disposeEngine` |
| Device loss | `enableDeviceLostSceneRecovery(engine, { onLost, onRecovered, onRecoveryFailed })` rebuilds registered scenes on a new device; `onEngineDeviceLost(engine, cb)` sees every loss, including an explicit `device.destroy()` that recovery ignores |

## 3. Havok

```ts
import HavokPhysics from '@babylonjs/havok';
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url';
const hk = await HavokPhysics({ locateFile: () => havokWasmUrl });
const world = createHavokWorld(scene, hk, { x: 0, y: -9.81, z: 0 });
```

- Vite: `optimizeDeps: { exclude: ['@babylonjs/havok'] }` (the official config).
- Bodies: `createPhysicsAggregate(world, mesh, PhysicsShapeType.BOX|SPHERE|CAPSULE|CYLINDER,
  { mass, friction, restitution, extents | radius, center })` → `{ body, shape }`; `mass: 0` is
  static. Remove with `removePhysicsBody(world, body)` + `releasePhysicsShape(world, shape)`.
- Velocity: `setPhysicsBodyLinearVelocity(world, body, v)`, `getPhysicsBodyLinearVelocity`,
  `applyPhysicsImpulse(world, body, impulse, point?)`; `lockPhysicsBodyRotationAxes(world, body, ['x','z'])`.
- Collisions: `setPhysicsBodyCollisionEventsEnabled(world, body, true)`, then
  `onPhysicsCollision(world, info => …)` (`STARTED` / `CONTINUED` / `FINISHED`, fresh objects).
- Triggers: `setPhysicsShapeIsTrigger(world, shape, true)` + `onPhysicsTriggerBodies(world, …)`
  (`ENTERED` / `EXITED`, `bodyA` / `bodyB`).
- Raycasts: `physicsRaycast(world, from, to, { collideWith, membership, shouldHitTriggers })` →
  `{ hasHit, hitPoint, hitDistance, body }`; triggers are skipped by default. A ray that starts inside
  a body's shape does not hit that body (checked: from a ball's centre it reports the floor, or
  nothing in the air), so a ground check needs no filter. Run one step before the first query.
- A world step is clamped to 100 ms with no substepping.

## 4. Deterministic stepping and render on demand

Verified layout (the babylon template uses it): physics on a **headless null-engine scene**,
rendering on demand.

```ts
const physEngine = createNullEngine();
const physScene = createSceneContext(physEngine, { defaultRenderTask: false });
const world = createHavokWorld(physScene, hk, g);  // bodies drive meshes of the WebGPU scene
// fixed tick from the game's own accumulator (pause / timeScale / tick(n) live there):
gameLogic(); stepScene(physEngine, physScene, 1000 / 60);
// render only when something changed:
resizeEngine(engine); renderFrame(engine, 0);
```

Identical positions across reloads and between a real GPU and SwiftShader (Havok runs on the CPU).
The official samples' alternative keeps the world on the rendered scene and calls
`renderFrame(engine, STEP_MS)` per fixed tick (then never set `setPhysicsTimestepMs` or
`scene.fixedDeltaMs`). **Never** combine `startEngine` with `scene.fixedDeltaMs`: one step per rAF
frame, so 2× speed on 120 Hz displays.

## 5. Headless WebGPU (playtests)

| Chromium mode | WebGPU |
|---|---|
| Playwright default `headless: true` (headless shell) | no adapter |
| New headless (`channel: 'chromium'`), no flags | the real GPU's adapter |
| New headless + `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader` | SwiftShader adapter |
| Any mode + `--use-angle=swiftshader` (SwiftShader WebGL) | **no adapter** (WebGPU is blocklisted) |

`pixelriver playtest` keeps WebGL games on the headless shell with SwiftShader WebGL and re-runs a game
that asks for a WebGPU adapter (or reads a missing `navigator.gpu`) in new headless with the
SwiftShader WebGPU flags (`report.json` → `webgpu`: `available`, `unavailable` or `not-requested`;
`browser`). Ad-hoc Playwright scripts: `chromium.launch({ channel: 'chromium', args:
['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] })`. New headless needs the full
Chromium build (`pixelriver playtest install-browser` installs it).

## 6. Traps (habits from classic Babylon that break)

1. `new Engine`, `new WebGPUEngine`, `new Scene`, `MeshBuilder.*`, `new Vector3`, `new Color3`,
   `runRenderLoop`, `scene.render`, `scene.enablePhysics`, `new HavokPlugin` and
   `new PhysicsAggregate` do not exist.
2. No WebGL fallback: check `navigator.gpu` and `requestAdapter()` and show a clear message when
   either is missing.
3. Mesh factories take the **engine**; meshes need `addToScene` and a material; add content
   before `registerScene`.
4. Vectors are `{x,y,z}`, colors tuples, `clearColor` `{r,g,b,a}`; transforms are readonly
   observables: `.set()` / `.copyFrom()`.
5. Physics calls take `world` first, except `applyPhysicsBodyImpulse(body, …)` (a different function).
6. The aggregate option `isTriggerShape` is ignored (a solid wall): use `setPhysicsShapeIsTrigger`.
   Collision events need enabling per body.
7. Explicit collider `extents` are not scaled by `mesh.scaling`; `createGround` is a flat plane and
   needs explicit extents.
8. `fixedDeltaMs` and `setPhysicsTimestepMs` give one step per frame, with no accumulator: the game
   owns the accumulator.
9. `renderFrame` does not resize; `startEngine` does.
10. `onBeforeRender` callbacks run last-registered first: one registered after `createHavokWorld`
    runs **before** the physics step. Prefer plain game code before/after `stepScene`.
11. Units are mixed: ms for the loop, `stepScene`, `renderFrame` and `setPhysicsTimestepMs`;
    seconds for `setPhysicsTimestep` and `onPhysicsAfterStep`.
12. `stepScene` is documented for null engines only (the recommended layout steps a null-engine scene).
13. Teardown uses `dispose*` functions, not methods; `removeFromScene` disposes a mesh for good
    (re-adding throws): pool and hide instead.
14. No input manager, no GUI, no follow camera.
15. Pin exact versions; `2.0.0` is deprecated.
16. Playwright's headless shell has no WebGPU, and SwiftShader WebGL (`--use-angle=swiftshader`)
    disables it in every mode.
17. `mesh.visible` is read-only (since 1.37): assigning it is a type error. Show and hide with
    `setSubtreeVisible(mesh, on)` (also exported as `setMeshVisible`), before or after
    `registerScene`; before 1.37 an assignment after `registerScene` did not re-record Lite's cached
    render bundles, so a mesh that was hidden could stay invisible.
18. Device-loss recovery (`enableDeviceLostSceneRecovery`) rebuilds meshes, materials and textures but leaves
    thin-instance buffers on the lost device: the next frame after `onRecovered` fails validation (1.34.0) or
    crashes the page (1.39.3). Replace thin-instanced meshes then (`removeFromScene`, build a
    new one, `addToScene`: meshes added after `registerScene` are built on the fly). Recovery also
    ignores a loss caused by `device.destroy()`: `onEngineDeviceLost` still reports it.
