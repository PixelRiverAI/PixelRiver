# Finished art drawn in code

When image generation for in-game assets is refused or unavailable, code is the art pipeline, and what it draws is
finished art, never a stand-in.

**Pixel-art games** follow [pixel-art.md](pixel-art.md) wherever the two differ, its bar included: anything below that
scales, rotates, blends, blurs or fades (gradients, soft glows, noise overlays, squash and stretch,
tweened rotation) has a pixel-true version there. The string-map and animation-frame snippets below are the mechanics;
the pixel kit ([pixel-kit.md](pixel-kit.md), `pixelriver pixel add`) does them on palette-indexed buffers, with light,
fog, dither and the measurements, and a style's recipe ([style-recipes.md](style-recipes.md)) sets its numbers.

## The bar

Aim for a store-page screenshot of a finished game: a picture people would share. Not "good for code-drawn art", not
neat shapes in nice colours. The style or the target frame sets the look; this sets the finish.

- **Specific, lived-in detail** that tells about the place and who uses it: a patched awning, a step worn hollow,
  whatever this world would have. A box house, a triangle mountain or a ball-on-stick tree fails however clean it is.
- **Materials you can name at a glance:** planks with grain and nail heads, stone in courses, riveted plate, wet leaves.
  Each has its own pattern, worn edge and gloss; no large face is one fill.
- **Light that tells the time and the mood:** a key light with coloured shadows, a second light that spills onto what
  stands near it, dark contact where things meet the ground, one part of the scene left darker.
- **Depth:** something near, in the middle and far, each with its own shapes and light, and air between them.
- **Life:** plants, cloth, water and smoke move by themselves, idles breathe, what is hit or brushed reacts.

A simple or flat style gets there by shape, gloss, seams, clutter and layered light (`pixelriver styles show`). Every
detail is a thing you can name; speckle and noise are not detail.

## Contents

1. Method (any engine)
2. Phaser: canvas textures, pixel art, animation frames, glow, particles, backgrounds, fonts
3. Three.js: models built in code, toon shading, outlines, emissive bloom, canvas textures
4. DOM / CSS / SVG
5. Procedural animation
6. Quality check
7. Ink drawn in code (Canvas 2D or SVG: the inked styles)
8. A target frame drawn in code (no image key), or a look brief

## 1. Method (any engine)

1. **Value plan, then silhouettes.** Sort the screen into 3-5 value groups (sky, backdrop, play
   surface, gameplay, UI). Each gameplay kind sits at least 20 L* from anything it can be in front
   of; no play-lane decoration brighter or more saturated than a pickup; no large bright shape
   behind moving objects. Measure a capture, a tight box per item:
   `pixelriver pixel stats <capture> --item hero=x,y,w,h` prints its separation from a ring around it.
   Then each entity is a solid shape at its on-screen size from `art/direction.md`, tellable apart
   in solid black, each family with a shape language (player round, threats angular).
2. **Three values per material** from the palette: base, shadow, highlight; then the pattern that names it (grain,
   courses, rivets, weave), as the style draws it. Light from one direction for everything (pick it once, e.g.
   top-left). Take the hexes from the target picture:
   `pixelriver pixel sample <target> --at water=30,400 --at outline=1015,150` prints the mean hex of each named point
   (`--rect <name>=x,y,w,h` for an area); the same on a capture checks a drawn colour.
3. **Outline** in the darkest palette value, the same width everywhere (e.g. 2 px), or no outlines
   anywhere. Consistency reads as style.
4. **Detail where the eye rests:** rich at the focal points and in the world around play, calm in the lane the player
   must read. Big shapes first, then the parts a thing is made of, then wear, seams and glints. A small sprite carries
   two or three telling marks (an eye, a satchel strap, a rim light); a landmark, the hero up close and the title carry
   dozens. Reach the target frame's detail, and go past it where the frame itself is plain.
5. **Draw once per version, reuse:** render to textures at load, not every frame. A look gap found later (a critic
   round, a target check, a scene review) is fixed in the script that draws the asset, never by a tint, overlay or
   extra layer at runtime: an exported texture is redrawn and re-exported through a run (a fork of the run that shipped
   it, or a `custom` run to its path, approved with `--replace`); a texture drawn at load (section 2) is redrawn in its
   draw function (pixelriver-build references/critic-round.md section 4).
6. **Bring it alive in code:** squash and stretch, bob, lean, blink, flash, glow and particles on what acts; sway,
   ripple, drift and flicker in the world around it. Motion does not replace detail, nor detail motion.

## 2. Phaser

Snippets target **Phaser 4** (what `pixelriver scaffold phaser` installs). The canonical v4 API, including
what changed from v3, ships with the package: `node_modules/phaser/skills/` (start with
`v3-to-v4-migration/SKILL.md`). Prefer it over memory of Phaser 3 examples.

**Canvas textures** give the full Canvas 2D API (paths, gradients, arcs) and become normal
texture keys. Draw them in the boot scene:

```ts
function makeTexture(scene: Phaser.Scene, key: string, w: number, h: number,
                     draw: (ctx: CanvasRenderingContext2D) => void): void {
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  draw(tex.getContext());
  tex.refresh();
}

makeTexture(this, 'frog', 64, 64, (ctx) => {
  const body = ctx.createRadialGradient(26, 24, 4, 32, 32, 28);  // highlight offset toward the light
  body.addColorStop(0, '#FFC27A');
  body.addColorStop(0.55, '#FF8A1F');
  body.addColorStop(1, '#C4621A');
  ctx.fillStyle = body;
  ctx.strokeStyle = '#10171A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(32, 34, 22, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // eyes, satchel, legs: more paths in the same palette
});
```

**Pixel art from strings** (set `pixelArt: true` in the game config and scale by whole numbers):

```ts
const FROG = [
  '...OOOO...',
  '..OHBBHO..',
  '.OBBBBBBO.',
  '.OBSBBSBO.',
  '..OOOOOO..',
];
const PAL: Record<string, string> = { O: '#10171A', B: '#FF8A1F', S: '#C4621A', H: '#FFC27A' };

makeTexture(this, 'frog-px', FROG[0].length, FROG.length, (ctx) => {
  FROG.forEach((row, y) => [...row].forEach((c, x) => {
    if (!PAL[c]) return;                 // '.' stays transparent
    ctx.fillStyle = PAL[c];
    ctx.fillRect(x, y, 1, 1);
  }));
});
```

**Animation frames:** parameterize the drawing (leg angle, squash) and generate one texture per
frame, then build an animation:

```ts
for (let i = 0; i < 4; i++) makeTexture(this, `frog-${i}`, 64, 64, (ctx) => drawFrog(ctx, i / 3));
this.anims.create({ key: 'frog-hop', frames: [0, 1, 2, 3].map((i) => ({ key: `frog-${i}` })), frameRate: 12, repeat: -1 });
```

**Glow:** a soft radial texture drawn with additive blending reads as light.

```ts
makeTexture(this, 'glow', 128, 128, (ctx) => {
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(127, 227, 255, 0.9)');
  g.addColorStop(1, 'rgba(127, 227, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
});
this.add.image(x, y, 'glow').setBlendMode(Phaser.BlendModes.ADD);
```

With WebGL, Phaser 4 **filters** add glow, bloom and vignettes cheaply (v3's `preFX` / `postFX`
are gone):

```ts
sprite.enableFilters().filters?.internal.addGlow(0x7fe3ff, 4);         // game objects opt in first
this.cameras.main.filters.external.addVignette(0.5, 0.5, 0.5, 0.4);    // cameras have filters already
this.cameras.main.setBackgroundColor('#0c1020');                       // opaque, the game's own, before any camera filter
Phaser.Actions.AddEffectBloom(this.cameras.main, { threshold: 0.6, blurRadius: 2 });  // v4 has no Bloom filter
```

**A camera with filters needs an opaque background.** It renders into a buffer that clears transparent: without
`setBackgroundColor` (any colour, alpha 1), ADD-blended sprites and particles draw as dark boxes over the bloom haze.
That is the cause whenever additive art shows dark rectangles under a filter, not the sprites' rotation or the texture
atlas. Details: `node_modules/phaser/skills/filters-and-postfx/SKILL.md`.

**Particles** (Phaser 4: `this.add.particles()` returns the emitter itself) from a tiny generated
`spark` texture:

```ts
const sparks = this.add.particles(0, 0, 'spark', {
  speed: { min: 120, max: 320 }, angle: { min: 0, max: 360 },
  lifespan: { min: 250, max: 500 }, scale: { start: 1, end: 0 }, alpha: { start: 1, end: 0 },
  tint: [0xff8a1f, 0xffc27a], blendMode: 'ADD', emitting: false,
});
sparks.explode(16, enemy.x, enemy.y);
```

**Backgrounds:** a vertical gradient canvas for the sky; 2-4 parallax layers as generated
textures on `tileSprite`s scrolled at different speeds; scattered props from a few generated
textures with random scale, rotation and tint inside the palette, in clusters with gaps, never evenly spaced. Each
layer has shapes of its own (a skyline, a tree line, lit windows), haze between it and the next, and something that
moves; a faint noise overlay does not make a flat layer rich. All of it lower in contrast and saturation than the
gameplay (§1).

**Fonts:** bundle a font instead of using the default: `npm i @fontsource/<family>`, then
`import '@fontsource/<family>';` and `await document.fonts.load('32px "<Family>"')` before creating
Phaser text. Style text with stroke and shadow (`setStroke`, `setShadow`) from the palette.

## 3. Three.js

First read `pixelriver guide 3d-models --section "What plain 3D looks like"`, and hold every capture against it.

- **Models built in code:** join the parts a thing is really made of in a `THREE.Group` (a door is a frame, planks,
  hinges and a worn step). Go past the bare primitives: `ExtrudeGeometry` with a bevel, `LatheGeometry` for turned
  shapes, `TubeGeometry` for branches, pipes and rope, `RoundedBoxGeometry` (`three/examples/jsm/geometries/`) for soft
  edges, moved vertices for rock and ground. Vary every large face with a canvas texture (a grey one as `bumpMap` and
  `roughnessMap` gives relief and gloss) or vertex colours, and give glossy materials something to reflect
  (`scene.environment`: section 3 of that guide).
- **Low-poly** is one style among many, for a game that chose it: boxes, cylinders, cones, spheres and capsules, where
  `MeshStandardMaterial({ color, flatShading: true, roughness: 0.8 })` makes facets read. It gets rich from many
  silhouettes, colour that changes between facets and copies, and dense small things on the ground.
- **Toon shading** with a 3-step gradient map and tinted shadows. The gradient map is read for its red channel only
  and multiplies the light, so a coloured map or a coloured ambient on a saturated base only darkens toward brown.
  Make the darkest step 0 (the shadow band gets no key light) and light the indirect term with the material's own
  shadow colour, picked from the target (`pixelriver pixel sample`):

  ```ts
  const tones = new Uint8Array([0, 150, 255]);              // shadow, mid, lit
  const gradientMap = new THREE.DataTexture(tones, tones.length, 1, THREE.RedFormat);
  gradientMap.minFilter = gradientMap.magFilter = THREE.NearestFilter;
  gradientMap.needsUpdate = true;
  function toon(color: string, shade: string): THREE.MeshToonMaterial {
    const mat = new THREE.MeshToonMaterial({ color, gradientMap });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uShade = { value: new THREE.Color(shade) };  // e.g. a violet, never black
      s.fragmentShader = s.fragmentShader.replace('#include <lights_toon_pars_fragment>', 'uniform vec3 uShade;\n' +
        THREE.ShaderChunk.lights_toon_pars_fragment.replace(
          'reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
          'reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( uShade );'));
    };
    return mat;
  }
  ```
  The shadow band is then the ambient light times `shade`: set the `AmbientLight` (white) intensity until a capture
  reads the target's shadow hex. Make one material per base and shade pair and reuse it.
- **Outlines** (inverted hull) by normal extrusion, never a scaled copy: `hull.scale.multiplyScalar(1.06)` grows
  off-centre parts away from their mesh and gives a box no line along its edges. Extrude along welded, averaged normals
  (a box's split corner normals open the hull at every edge), in the vertex shader, by a width that grows with the
  view distance so the line keeps its screen width. Read the `normal` attribute: `objectNormal` is not declared in a
  `MeshBasicMaterial` program (it compiles only with an env map or skinning; the error shows in headless captures):

  ```ts
  import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
  function hullOf(geometry: THREE.BufferGeometry, color = '#2a1838', width = 0.006): THREE.Mesh {
    const g = mergeVertices(geometry.clone().deleteAttribute('normal').deleteAttribute('uv'));
    g.computeVertexNormals();                                  // welded and averaged: the hull stays closed
    const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uWidth = { value: width };                    // a share of the view distance: about 4 px at 720p, 55° fov
      s.vertexShader = 'uniform float uWidth;\n' + s.vertexShader.replace('#include <begin_vertex>',
        'vec3 transformed = position + normalize( normal ) * uWidth * -( modelViewMatrix * vec4( position, 1.0 ) ).z;');
    };
    return new THREE.Mesh(g, mat);
  }
  mesh.add(hullOf(mesh.geometry));
  ```
  No hull on a plane, a card or any double-sided or open part (an awning, bunting, a flag): its back faces are its
  front, so the hull draws as a dark sheet from behind. Outline those with lines: `LineSegments2` with
  `new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(geometry, 40))` and
  `new LineMaterial({ color, linewidth: 3 })` (pixels; `three/examples/jsm/lines/`), or a screen-space edge pass on
  depth and normals for the whole frame. Check every silhouette has its line in a capture at 1x.
- **Glow:** `emissive` with an `emissiveIntensity` above 1 on what glows, plus bloom. The light is HDR here, so the
  threshold is 1: only what is brighter than white blooms, and a lower one hazes the whole frame. Tune the strength by
  eye. This uses three's own addons, the default: nothing to install. Move to the `postprocessing` package the lens
  pages name when a game needs several effects (a LUT, vignette, grain) merged in one pass, and never run both.

  ```ts
  import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
  import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
  import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
  import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

  // A target of its own: the composer's default one has no samples, so the renderer's antialiasing would be lost.
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.8, 0.4, 1); // strength, radius, threshold
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  // Once now (the target above has no size yet) and on every resize or DPR change, such as a quality setting: the
  // composer copies the renderer's pixel ratio only when it is created, so set both together.
  function resize(w: number, h: number, dpr = Math.min(devicePixelRatio, 2)) {
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    bloom.setSize((w * dpr) / 2, (h * dpr) / 2); // after composer.setSize: glow at half size, it is blurred anyway
  }
  resize(innerWidth, innerHeight);
  // render loop: composer.render() instead of renderer.render(scene, camera)
  ```
- **Shadows (defaults):** one shadow-casting light (the sun: `castShadow = true`, `shadow.mapSize` 1024, 2048 only
  for a close camera; its shadow camera fitted to the play area, not the world), `PCFShadowMap`. Characters, props
  and buildings cast; ground receives. Canopies, foliage cards, particles, decals and anything transparent do not cast
  (`castShadow = false`): overlapping alpha casters multiply shadow-pass overdraw and stalled software-rendered
  screenshots in a real game. Point and spot lights do not cast unless the look needs it (each is 6 or 1 extra shadow
  passes). Measure before raising any of these.
- **Canvas textures** for patterns, signs, ground detail and sky gradients:
  `const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;`
  (`RepeatWrapping` for tiling).
- **Atmosphere:** `scene.fog` in the background color unifies the palette and hides pop-in;
  hemisphere light (sky/ground colors from the palette) plus one directional key light from the
  agreed direction.
- **Many objects:** `InstancedMesh` with per-instance color variation inside the palette.
- **A pixel look** (`pixel-3d`, `one-bit-3d`, the retro-console styles): render to a low-resolution target
  (640x360, 320x240) and scale it up by a whole number with nearest filtering. Write the target's size under
  Resolution and on-screen sizes on `art/direction.md`: a capture is measured at its rows.
- **A painted look** (`painterly-3d`, watercolour or gouache over 3D): paint the objects first, then the frame. A
  post pass (edges, a Kuwahara filter, paper grain, edge darkening) over plain meshes reads as a filter over
  primitives. Give each material painted detail in object space with canvas textures or shader noise: ink rings and
  dry-brush streaks on bamboo, rock planes and cracks, moss that breaks at the top edge, brush dabs. Swell the ink line
  with silhouette and nearness (2-5 px near, thin far) and add a few solid ink masses. Keep reserved accents out of
  the wash and desaturation: mask them in the post pass, or draw them after it, and check them edge-on.
  `pixelriver compare` reads each reserved signal's share against the target's.

## 4. DOM / CSS / SVG

For the pieces of a card, board or word game: inline SVG (paths with palette fills and a shared stroke), `clip-path` for a
cut edge, `filter: drop-shadow()` for lift, CSS keyframes for idle motion, and `image-rendering: pixelated` for scaled
pixel art. The interface is drawn in the same hand as the world, never from the browser's stock boxes (`pixelriver-ui`).

## 5. Procedural animation

| Effect | Recipe |
|---|---|
| Idle bob | `y = baseY + sin(t * 2π * 0.8) * 2` px |
| Squash and stretch | On land: scaleX 1.2, scaleY 0.8 → back to 1 over 80-120 ms (ease-out) |
| Lean | rotation = clamp(vx * 0.0015, -0.25, 0.25) rad, smoothed |
| Facing | flip or rotate toward the movement/aim direction every frame |
| Hit flash | Solid white for 60-100 ms (Phaser 4: `setTint(0xffffff).setTintMode(Phaser.TintModes.FILL)`, then `clearTint()`, which also resets the mode) |
| Blink | Eyes closed for 120 ms every 2-5 s at random |
| Secondary motion | Attached parts (tail, satchel, antenna) lerp toward their anchor at 0.2 per frame |

## 6. Quality check (in a screenshot at game scale)

- Against the bar at the top of this page: name the three weakest areas (flat fills, generic shapes, empty regions,
  things that stand still) and improve them. The hero, the main scene and the title are worth several rounds.
- Silhouettes tellable apart in grayscale; the player is findable at a glance.
- Only palette colors (plus their shades); nothing default-colored, no stray pure black or white
  unless the palette has them.
- One light direction; consistent outline width; the target frame's detail reached.
- Sizes match `art/direction.md`; no stretched or blurry scaling (whole-number scale for pixel art).
- Compared with the target frame on palette, silhouette, scale, composition, contrast, lighting
  direction, UI legibility and density, with a fix planned for each gap; with no frame, against the look brief (§8).
- Measured, for a game that is not pixel art (vector, ink, paint, 3D): `pixelriver pixel stats <capture.png> --style <id>` on a capture at the
  canvas's own size (never `--height auto` for vector or 3D; a 3D pixel look: `--height <its render target's rows>`).
  The value lines gate when a value key applies (the style's, or `- Value key (gameplay): …` on
  `art/direction.md`); the dither, rim and speckle lines are information for every style not drawn on a pixel
  grid, and the colour count is a floor smooth edges always pass ([style-recipes.md](style-recipes.md),
  Measuring a game that is not pixel art).
- Accents: `pixelriver compare` and `pixel stats` print the strong-colour share and each reserved signal's share of
  `art/direction.md`. A reserved accent the target carries holds about the target's share, edge-on and in shadow too.

## 7. Ink drawn in code (Canvas 2D or SVG)

For `gothic-ink`, `comic-halftone`, `pen-and-ink`, `inked-atmospheric` and other inked styles when the art is code. Smooth, even vector strokes
are the usual gap: ink is uneven on purpose. Build a small ink module once (contour, hatch, mass) and draw every
figure and prop with it.

- **Draw at 2x.** Draw on offscreen canvases at twice the unit size and draw them back with an explicit size
  (`ctx.drawImage(c, x, y, w, h)`): a 2x canvas drawn with no size comes out twice as large.
- **Contours of varying width.** Draw the outline as filled shapes, not one `stroke()`. The polygon's signed area gives
  each edge's outward normal (it holds in canvas y-down). Swell the edges that face away from the light (2-3x the base
  width), thin the lit ones and break them in short gaps. Jitter the points by a pixel so the line scratches.
- **Hatching that follows the form.** Hatch inside a clip of the shape (`ctx.clip()`, or `source-atop` on the shape's
  layer), along the form's direction (across a cylinder, down a fold), never one flat diagonal over everything.
  Space the lines closer toward the shadow side; cross-hatch only the deepest shadow.
- **Black masses.** Shadows are flat black shapes, not grey gradients: one mass on the side away from the light, its
  edge hard and angular. Check which side a mass darkens on a profile head (the back of the head, not the face).
- **Shading a silhouette.** For a filled pictogram or icon: keep the outline (shrink a copy with `destination-in` at 8
  offsets), fill the inside with `source-in`, hatch it with `source-atop`, cut a lit edge with a shifted
  `destination-out` copy.
- **Posing an upright figure.** A shear on the whole figure only slants it. Bend it: draw each row above the hips
  shifted along a curved spine, and place held props on their own layer through the bent grip points.
- **Cloth.** Long parallel edges read as planks: flare the hem and let tears and folds converge on the belt.
- **Small parts at 1x.** Thin outlines vanish at game scale: draw ornaments and thorns as filled blades with a black
  contour and a shaded half, and check them with `pixelriver zoom <capture> --rect … --scale 3` and at 1x.
- **Colours.** Take the palette from the target (`pixelriver pixel sample <target> --at <name>=x,y …`) and keep the
  reserved accent (a blood red) for its signals only.

## 8. A target frame drawn in code (no image key)

With no image service, one gameplay frame you draw as a self-contained SVG is the visual bar: the look review shows it,
`pixelriver targets lock` locks it and the target check scores the game against it. It is the default when the user
takes part in the interview. It is a target like any other: the game never imports, copies or traces it, and draws its
own art (§1-§7).

**A hands-off or ordered build with no picture source** draws no frame (a lock adds a target check at Finishing). It
writes a look brief before any drawing code: five lines under `## Style` on `art/direction.md`.

- **Three scenes of the finished game,** a line each: the opening, the busiest moment, the view players would share. Each
  names what stands near, in the middle and far, what it is made of and how it is worn, where the light comes from and
  what it leaves dark, and what moves. Someone who reads only that line could draw it.
- **The hero:** shape, materials, what moves on it at rest and in action.
- **What would look plain in this game** (its bare surfaces, empty regions, still things), and what goes there instead.

The brief is the bar: what a scene names and the capture lacks is the next thing to draw.

The frame, for a user who takes part:

1. **Value plan first** (§1, step 1). Give each group its fill's CIE L* and write them on `art/direction.md` as the
   `- Value plan (L*):` line under Silhouettes and readability: background (a band), play lane, player, threats,
   pickups. Each gameplay kind sits at least 20 from the play lane and the background it crosses. The L* of a hex, as
   `pixelriver pixel stats` measures it:

   ```js
   const L = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (y * 24389) / 27; };
   ```

2. **One moment of play at gameplay scale.** The root `<svg xmlns="http://www.w3.org/2000/svg" width="<w>" height="<h>">`
   is the game's view (the first WxH under Resolution and on-screen sizes). It shows the background, the play lane,
   the player, a threat and a pickup at their on-screen sizes, mid-action, and the HUD the game has, in the palette's
   hexes and the style's tells (`pixelriver styles show <id>`; its agent-built picture shows them drawn in code). Draw
   it to the bar at the top of this page: a plain frame makes a plain game.
   A pixel style draws on its art grid ([pixel-art.md](pixel-art.md)): that WxH is its logical resolution, one SVG
   unit per art pixel, `shape-rendering="crispEdges"` on the root and text as `<rect>`s, with no gradient, opacity,
   filter or blur. Otherwise Chromium smooths curves, edges off whole pixels and all `<text>` (crispEdges does not
   reach text), and the locked PNG, which the palette checks and `pixel stats --height auto` read, holds colours the
   palette lacks.
3. **Self-contained.** No `href` or `url()` other than a `data:` URI or a `#fragment` (an SVG drawn as an image loads
   nothing it links to); text in `font-family="sans-serif"` or drawn as shapes. Save it as
   `.pixelriver/drafts/images/gameplay-1.svg` (never under `art/targets/`) and open the look review with it. You first
   see it drawn at the lock (step 4), so check its fills against the plan before.
4. **Lock it in M1 once Chromium is there** (pixelriver-build references/first-milestone.md: the scaffold,
   `npm install`, `pixelriver playtest install-browser`):
   `pixelriver targets lock gameplay=.pixelriver/drafts/images/gameplay-1.svg` draws `gameplay-1.svg.png` beside it
   and locks that PNG. Open the PNG and measure a tight box per gameplay kind (background inside a box counts as the
   item, so box the body, not the ears or tail):
   `pixelriver pixel stats pixelriver/wiki/art/targets/gameplay.png --item player=x,y,w,h --item threat=… --item pickup=…`.
   A kind under 20 L* from its ring: redraw the SVG, update the plan line and lock again. Where the output says
   `value key: none` (the style names none), write the game's own `- Value key (gameplay): …` from this PNG, as the
   page's Key says.
5. **The lock's follow-ups** ([game-targets.md](game-targets.md) §4): the lead on `art/direction.md` Target frames in
   place of the Pending lock line, the visual-target decision page, the scale read and Look breakdown; then Game
   Targets from it (§5, measured off the PNG). Tiny (a 1 h budget): 3-5 targets of importance 2-3 (palette and
   values, the player, the threat and pickup reads, the HUD), and one target check at Finishing with one scorer (`pixelriver targets packet --scope finishing`, then on Claude Code
   `/pixelriver:target-check` with `"scorers": 1`; elsewhere one fresh scorer).
