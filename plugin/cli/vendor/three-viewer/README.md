# three-viewer.mjs

The playtest window's 3D model viewer (`pixelriver play`, Files tab): the parts of three.js r187 it uses (WebGLRenderer,
GLTFLoader with the meshoptimizer decoder, OrbitControls, RoomEnvironment and a few math classes), bundled and minified
into one module that publishes them as `globalThis.__pixelriverThree` and fires `pixelriver-three-ready`. It is served by the
window's page server (`/s/<path id>/m/three-viewer.mjs`) and loaded only when the player opens a model.

Built from `entry.mjs` with Vite 8 in library mode (format `es`, `codeSplitting: false`, output `minify: true`), with
`three` aliased to an installed `three@0.187.0` (`three` to `build/three.module.js`, `three/*` to the package folder).
To update: install the new three.js in a scratch folder, rebuild the same way, check the 3D viewer in a playtest window
against a .glb, and update the version here and in LICENSE.

Licenses: three.js (MIT) and the meshoptimizer decoder (MIT), in LICENSE.
