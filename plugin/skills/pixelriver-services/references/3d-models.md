# 3D models and the 3D scene

How to get good generated models (Meshy, Tripo), keep their quality into the game, and make the scene around them look
rich. "Measured" refers to a controlled October 2026 test (Meshy 7.1 and Tripo H3.1, same input and seeds): muddy
textures, local decimation, overcompressed maps and missing environment light caused most of the visual loss.

**Contents:** Plan the models · What plain 3D looks like · Web facts for the scene · 1. Request · 2. After download ·
3. In the game · 4. Cost

## Plan the models

Read `modelPlan` in the sent Studio reply or `pixelriver status --json`, or the owner's choices in chat. Quality is
independent of play length and grants no permission to spend. Rank distinct subjects by their size, frequency and
importance in the actual view: a cockpit game may need the cabin and landing pad more than the unseen pilot. Under each
family's `## Needed` (art-trial.md §8) list where each appears, its method and reuse.

- **Prototype** (`Blockout`): code meshes and shared materials, to get to playable quickly.
- **Crafted:** providers for the critical subjects; build or reuse the supporting pieces locally.
- **Polished:** providers wherever a distinctive model improves the look, cast, vehicles, landmarks, props and regional
  variants included. Several areas can justify dozens of models; there is no fixed count.

Check `pixelriver services status --need 3d-gen,3d-model`, the costs including rig and clips, the allowance and
approvals, and `pixelriver gates --family "<aspect>=3D model"`. Use local methods if paid generation is excluded. Keep
the loop playable while models are made. At each milestone check the shipped models against the ranked list in play.

**A recipe first:** `object-3d`, `character-3d` and `animal-3d` (four legs) run the steps below with receipts
(`pixelriver guide asset-recipes`): one `--trial` run for the art trial, `--production` runs with the same aspect,
preset, variant and options once it is accepted. A different setup, a texture size included, needs a fresh review. For a
prop that is clear in words, `object-3d --variant model=meshy-text` or `model=tripo-text` skips the concept pictures. A
model no recipe makes is a `custom` run; one made outside a run is recorded with
`pixelriver made <file> --tool <capability> --what "<words>"` before it ships.

## What plain 3D looks like

Look for these in your own capture before anyone else does:

- floors and walls in one colour or one repeating texture: no variation between pieces, no worn edge, seam, stain or trim
- no dark contact where feet, furniture and walls meet the ground; corners as bright as the middle of the wall
- the same light everywhere: no warm against cool, no pool of light, no part of the scene left darker
- trees as balls or crossed cards, bare ground, nothing that sways; props straight, evenly spaced and all one size
- nothing between the play area and the sky
- capsule limbs, shoulders and hips that fold like paper, sliding feet, hands through the thing they hold
- hits that leave no mark: nothing dents, sparks, tips over or falls

## Web facts for the scene

- **Lights: the count never changes in play.** Every lit shader links again at a new light count and the frame freezes
  (6 s seen). Make them all at boot (the kit's `lightPool`) and switch one off with intensity 0, never by adding,
  removing or hiding it.
- **Prewarm shaders.** A program links the first time its material draws. Pass one hidden instance of every later effect
  (debris, flash, scorch) to the kit's `warmUp` behind the loading screen, and again after a level load: web-setup.md §4.
- **Shadows:** one shadow-casting light, its shadow camera fitted to the play area and following the player, map 2048
  for a close camera. Use `PCFShadowMap`: three 0.187 removed `PCFSoftShadowMap`. A point light that casts costs 6 extra
  renders. Foliage cards, particles and anything transparent do not cast.
- **Contact:** a shadow map leaves a gap under feet and furniture. Fill it with an ambient occlusion pass (GTAO) or a
  soft dark decal, and bake occlusion into static models in Blender (`aoMap` with `texture.channel = 1`).
- **Post-processing drops the canvas's antialiasing:** give the composer its own half-float render target with
  `samples: 4`, and set its pixel ratio and size together with the renderer's on every resize. Bloom threshold is 1.0 on
  HDR light, with only the glowing materials above 1; lower, everything hazes over.
- **Not in a browser:** ray tracing, real-time bounce light. Fake bounce with a dim unshadowed light in the surface's
  colour, or bake a `lightMap`.
- **Judge the look on the graphics card:** `pixelriver look`, or `PIXELRIVER_PLAYTEST_GPU=1` for playtests and scenarios.
  Without it captures come from a software renderer, slowly and sometimes half drawn. Never take a light, shadow or
  effect out to make a software capture pass.
- **Frame time:** hold 60 fps at the busiest moment on the graphics card. `pixelriver perf hitch` finds first-use
  freezes; a milestone close needs it green for a WebGL game. Repeated objects are one `InstancedMesh`, with colour and
  size varied per instance.

## 1. Request

Read the card's `docs` first (`pixelriver services show meshy`, `pixelriver services show tripo`): parameters change
often. Copy the card's `example`, then set the face count to the game's budget.

**Meshy** API v2 (`POST /openapi/v2/image-to-3d`, `multi-image-to-3d` or `text-to-3d`; read every task with `GET /openapi/v2/tasks/{id}`, results in `output`). `ai_model` is the only model setting (`model_type` returns 400 on
image-to-3D), and a textured request must name `texture_model` or it returns 400. Text-to-3D is one call (`prompt`, `should_texture`, `texture_model`); the old preview and refine tasks (`mode`) work until their announced end on 2027-03-15.

**Game models (our default for props and static models, Meshy's own advice on its Models page, 2026-12):** `ai_model: meshy-t2.5`, `texture_model: meshy-n1` and `target_polycount: <budget>`, among the cheapest. Smart Topology makes a clean triangle mesh at that face count (100-30,000, default 15,000; `auto_polycount: true` lets Meshy choose); Meshy N1 paints clean colour with few seams: one 2K base colour map, no PBR maps, no `texture_prompt` (`enable_pbr: true` or `4k` returns 400). `meshy-t2` is the faster choice for many props (100-15,000, default 4,000, separate parts). Triangles only, one input image; check for holes (the October test had one).

**Realistic, close-up or PBR models, quads, and multi-image-to-3D** (it has no Smart Topology model):

| Setting | Use | Why |
|---|---|---|
| `ai_model: latest` | standard models | the newest API model: Meshy 7.5 on 2026-12-05 (also `meshy-7.5` by name; `add_low_poly: true` adds a low-poly model with it) |
| `texture_model: meshy-7` | PBR, fine detail, faces and text | the only texture model with PBR maps and 4K or 8K; `meshy-6-lite` 2K for drafts |
| `enable_pbr: true` | textured models | metallic, roughness and normal maps; off, the model is flat colour |
| `texture_resolution: 4k` | textured models | the same price as 2k |
| `geometry_resolution: 4k` | hero models | the Ultra pass, a surcharge; `latest`, `meshy-7.5` or `meshy-7.1` only |
| `should_remesh: true`, `topology: triangle` or `quad`, `target_polycount: <budget>` | game-size models | Meshy cuts the mesh to the budget and bakes the textures onto it (range 100-300,000, default 30,000) |
| `should_remesh: false` | renders, high-poly uses | Meshy's highest quality; measured 460k triangles, 34 MB |
| `image_enhancement: false` | to keep the input image's exact look | on by default (restyles the input); Smart Topology ignores it |

Do not use `model_type: lowpoly` or `meshy-t1` (retired 2026-11-30, now 400): use Smart Topology; `meshy-7` as the mesh model is scheduled to retire on 2026-12-31 (`latest` costs the same). Rigging: `skeleton_template` names the bones (v2 default `mixamo`), `include_fingers: true` adds finger bones (a character that holds things needs them), `animation_type: quadruped` rigs a four-legged animal; Meshy's docs say `texture_image_url` on rigging is refused (400). By Meshy's docs, rigging takes the model as a file too (`model_url`, a GLB data URI, in a T- or A-pose) with `height_meters`, a model Meshy cannot rig ends as a failed task (`model_not_riggable`), refunded, and animations take up to 10 library clips per call (`action_ids`), joined into one GLB in the order sent; none of it is proven by a live run yet.

**Tripo** (`POST /v3/generation/image-to-model` or `text-to-model`, H series `v3.1-20260211`):

| Setting | Use | Why |
|---|---|---|
| `texture_quality: detailed` | models the camera gets near (player, enemies, hero props) | far truer colour than `standard`, measured 4096 maps (a surcharge); the largest gain in the test. `standard` is fine for small background props |
| `texture_version: <newest>` | textured models | the newest texture model on the generation page (`v3.5-20260815` on 2026-12-03); naming it turns `delight` on (left out, v3.5 runs with `delight` off) |
| `pbr: true` | textured models | base colour, metallic, roughness and normal |
| `face_limit: <budget>` | game models | Tripo makes the mesh at that size and bakes onto it. Left out, the topology is adaptive: measured 1.5M triangles (1.9M with Ultra geometry), 44-65 MB. Tripo suggests 10k-50k for web and mobile |
| `geometry_quality: detailed` | only with a high or unset `face_limit` | Ultra geometry, a surcharge; a low `face_limit` throws the detail away |
| `model: P1-20260311` (50-20,000 faces) | faceted low-poly looks | measured best low poly: flat planes, crisp edges, clean triangles. `P2-20260801` (quads, now generally available) cracked the surface in the October test, at a higher price; Tripo's pricing page no longer lists P1 or P2, so a call with one is priced only from Tripo's answer; `smart_low_poly: true` came out lumpy and over its face limit; plain H3.1 at a low `face_limit` was chaotic. P1 takes no `quad`, `smart_low_poly` or `geometry_quality` |
| `model_seed`, `texture_seed` | rerolls | keep `model_seed` and change `texture_seed` to retexture the same shape |

**Input images** (both): one subject, whole, on a plain background, lit softly, large (Tripo asks for at least 256 px;
the test used 1024). Tripo's `delight` removes baked light on texture v3.5; Meshy 7.1 ignores `remove_lighting`. A
composited or cropped frame gives a cropped model.

**Multi-view for characters: the default.** From one front picture the provider guesses the back and sides. Front, side
and back pictures cost the same model price. Make the front first (A-pose), then each other view with
`pixelriver image … --ref front.png` naming the side ("left side profile, the character faces the image's left edge"),
same pose, framing and background. One picture is enough when the player never sees the back or sides, and for simple
props.

- **By recipe:** `character-3d` paints only a front view, so make the model with
  `object-3d --preset views` (the brief asks for the A-pose; `--variant model=tripo-views` for Tripo), stopped at the
  model (`--stop-at model`), then rig and animate it with `character-3d --from fit --bring model=<that run>:model`. The
  side and back pictures need an OpenAI key. No live run has proven the chain yet: say in your report what it did.
- **By hand:** Meshy `POST /openapi/v2/multi-image-to-3d` (`image_urls`, front first, 1-4; `geometry_resolution` up to
  `2k`); Tripo `POST /v3/generation/multiview-to-model` (`inputs: [{ front }, { left }, { back }]` file tokens, front
  required).
- Measured: Meshy's back went from a guess to the reference; Tripo gained less. Check the side view: asymmetric gear can
  merge across views (a satchel came out doubled).

**Style-true prompts** for characters (proportions as a head count first, a rigging pose, never "realistic") and when to
regenerate: `pixelriver-target-art` references/art-trial.md. One hero first, accepted in the game.

## 2. After download

Keep each raw download under `.pixelriver/`; what ships is a run's result, never a copy you place in the game.
Transforms are safe: rotate, scale, recentre, join meshes, rename. The rules below are for a textured model with baked
PBR maps; a flat-colour or vertex-colour mesh may be reduced locally. A distance LOD of a textured model is its own
provider request (a lower face budget or a Tripo retopology).

- **Face count: ask the provider; no collapse decimation of a textured model.** Request the budget at generation
  (`target_polycount`, `face_limit`, Smart Topology, the P series) or run Tripo's retopology (`/v3/mesh/decimate`,
  `bake: true` bakes the textures onto the new mesh; `v2.0` default; `v3.0` 500-20,000 triangles or 500-10,000 quads).
  Collapse decimation in Blender, or `gltf-transform simplify`, left cracks across the shell and lumps on the horn in the
  test, and the normal map no longer matches the surface.
- **Normals: leave them on a model that keeps its normal map.** No recalculating, "smooth by angle" or clearing custom
  normals: the normal map was baked against the provider's normals.
- **Textures: keep their size where the camera gets close.** At least 2048 px for the player, hero models and anything
  seen up close; 1024 px for small props. **Normal maps stay lossless (PNG, lossless WebP or KTX2 UASTC), never JPEG or
  lossy WebP:** compression blocks read as dents and seams.
- **Keep every map for a PBR look:** base colour, metallicRoughness (Tripo calls it ORM), normal, emission. Base colour
  only with a fixed metalness and roughness throws the material away; do it only when the look is flat or toon.
- **Smaller files: `pixelriver model optimize <raw.glb> --out <shipped.glb> [--max 2048] [--meshopt]`** (the recipes'
  `model.optimize` step; in a `custom` run, `--out` under `.pixelriver/` and the step hands it in). It caps every map at
  `--max` (never enlarges), re-encodes colour maps once as WebP, keeps normal maps lossless and keeps the triangles
  (`--meshopt` also quantizes vertex data, and the game then needs `loader.setMeshoptDecoder(MeshoptDecoder)`). Measured:
  Tripo 8.3 MB to 1.7 MB, Meshy 30.8 MB to 6.2 MB, no visible change. It needs
  `npm i -D @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions sharp meshoptimizer` in the game
  (each named: pnpm and Yarn do not hoist them).

**Look and check before the game does:**

- `pixelriver model shot <file.glb> --out <picture.png>` draws front, right, back and left beside a 1.8 m bar (a rigged
  model in its rest pose; `--clip <name> --at <seconds>` poses it). Open the picture. It needs Playwright's Chromium.
- `pixelriver model check`, before a commit and at Finishing: every shipped `.glb` against its raw download. Local
  decimation and lossy normal maps are errors; shrunk or dropped maps, changed normals, files over 20 MB and a three.js
  scene without `scene.environment` are warnings. Rig warnings and the page lines they read: art-trial.md, Rig checks
  (also no-finger-bones with a `Holds:` line). `--height <m> --faces <n>` measures any model (a provider's count is a
  target: 10% over is allowed, `--faces-tolerance`), and `--fail-on <codes>` fails on the warnings named.
- `pixelriver pixel subject <picture.png>` checks a concept picture before a model is paid for.
- In the game: `pixelriver rig check` (`--anim <id>`: the character the kit's `three-anim.js` drives; a state never
  entered fails it) and `pixelriver hold check`.

**Fit, pack and states without Blender:**

- `pixelriver model mark <file.glb> --height <m> --ground` scales any model to a standing height with its lowest point on
  the ground (a root node above the armature, JSON chunk only).
- `pixelriver model pack <rig.glb> <clips.glb>… --out <c.glb> --names -,idle,walk,run,attack,hit,die --in-place --height
  <m> --ground` puts clips from several files on the rig's skeleton (by joint name, rest and bone length; `-` leaves out
  the rig's rest clip), measures each clip's ground speed, then takes the travel out of each clip that loops (a death
  keeps its fall). `<c>.clips.json` keeps the speeds and the height; a later `model mark --height` rewrites it.
- `pixelriver model states <c.glb> --clips <c>.clips.json --out <c>.anim.json` drafts the states from those roles, and
  `model check <c.glb>` checks them against the clips.
- As recipe steps these are `model.mark`, `model.check`, `model.pack`, `model.states`, `anim.check`, `model.optimize`,
  `model.shot`, `rig.check` and `image.subject` (`pixelriver recipe types`). A recipe's mesh output is a GLB; a `.blend`
  is a working file and never ships.

## 3. In the game

- **Size every imported model with `fitModel`** (the three and babylon starters' `src/core/fit-model.ts`: world
  matrices first, posed skinned bounds, target height, grounded); never from raw geometry or stale bone matrices.
- **three.js environment light.** Glossy or metallic `MeshStandardMaterial` reflects black without `scene.environment`.
  The three starter sets `scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture` with a
  `THREE.PMREMGenerator`, then disposes the generator. Replace the room with an environment in your scene's own colours,
  tune `scene.environmentIntensity`, and keep the model's roughness and envMapIntensity.
- **Babylon Lite** 1.34 offers `loadEnvironment(scene, '<file>.env', …)` and `loadProceduralSkyEnvironment(scene, {
  brdfUrl, sunDirection, … })`. Check typings; untested in a PixelRiver game.
- **Toon, flat or faceted** only for that look (matching-the-look.md). For `MeshToonMaterial` carry over `map` and
  `normalMap`; metal and gloss are lost. Otherwise keep the generated PBR material.
- **Check it:** capture the model in the game next to the provider's own render (Meshy `output.thumbnail_url`, Tripo
  `rendered_image_url`), from the same angle. If the game looks darker or flatter, fix the light and materials before
  you reroll or reprocess the model.

### Clips and held objects

- **Clips:** `pixelriver model check` samples every clip: a limb rolled past 90 deg is `clip-twist`, and a locomotion
  clip played outside 0.8-1.25x of its own ground speed is `clip-speed-off` (its feet slide). `Speeds: <clip> <m/s or
  min-max>` on the asset page names the speeds the game plays it at (one model on a shared page: `Speeds (ranger.glb):
  patrol 2.6`, or the line under that model's own entry). Pick clips by speed band and keep IK roll under its limit (the
  kit's `three-pose.js`: `pickClip`, `twoBoneIK`). A character's `<model>.anim.json` plays through `three-anim.js`
  `createAnimator`.
- **Held objects:** the holder's page says `Holds: <the held model's file name>` (`Holds: sidearm`). The held model needs
  empties named `grip` (+Y up the handle), `muzzle` and `fore`, and real size in that hand (`held-markers-missing`,
  `held-scale-off`). `pixelriver model mark <file.glb> --from-estimate` writes the grip and muzzle (or `--grip x,y,z
  --muzzle x,y,z`; `--scale <k>`; the original goes to `.pixelriver/retired/`). Hang it from the hand bone with the kit's
  `three-hold.js` (`addMarkers`, `handFrame`, `attachHeld`, `game.holds`), measure it with `pixelriver hold check`, and
  judge a held model in the holder's hand at play scale, never alone.
- **Bone scale:** a Meshy or Mixamo armature is scaled 0.01 with its bones in cm, so anything parented to a hand bone
  draws 100x small unless that scale is cancelled. `attachHeld` cancels it and keeps the model's own size (`game.holds`
  reports `lengthM`). The hips track's units are the armature's too (`clipGroundSpeed(clip, { root: model })`).
- `pixelriver kit add` brings these helpers to a game whose kit predates them.

## 4. Cost (the vendor's pricing page wins)

Prices are the cards' (`pixelriver services show meshy.3d-gen`: the cost note; `services show meshy --json`: `cost.table`);
`pixelriver recipe check <id> --dry-run` prices each step from them once every step has a ready variant;
`pixelriver services balance <provider>` reads what is left. Tripo has no cancel: credits are frozen when a task is
submitted.

**The user's eye on a model:** `pixelriver targets review hero.glb --scope "Asset: the hero model"`: they orbit it, play
its clips and put notes on a view (pixelriver-target-art references/look-review.md, "Any content").
