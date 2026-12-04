# Generated 3D models (Meshy, Tripo)

A generated model looks as good in the game as the request, the handling after download and the
game's light allow. In a controlled test (2026-10-24: one input image, the same seeds, Meshy 7.1
and Tripo H3.1) the shipped models lost most of their quality in four places: Tripo's `standard`
texture (muddy colours, against the input's), local collapse decimation (cracks and lumps), texture
maps cut to 512-1024 px JPEG (normal maps too), and a scene with no environment map (glossy and
metallic surfaces rendered near black). Fix those before blaming the provider. "Measured" below
means seen in that test, not documented by the vendor. Both ready: one bake-off per asset class (bakeoffs.md).

## 1. Request

Read the card's `docs` first (`pixelriver services show meshy`, `pixelriver services show tripo`): parameters
change often. Copy the card's `example`, then set the face count to the game's budget.

**Meshy** API v2 (`POST /openapi/v2/image-to-3d`, `multi-image-to-3d` or `text-to-3d`; read every task with `GET /openapi/v2/tasks/{id}`, results in `output`). `ai_model` is the only model setting (`model_type` returns 400 on
image-to-3D), and a textured request must name `texture_model` or it returns 400. Text-to-3D is one call (`prompt`, `should_texture`, `texture_model`); the old preview and refine tasks (`mode`) work until their announced end on 2027-03-15.

**Game models (our default, Meshy's own advice on its Models page, 2026-12):** `ai_model: meshy-t2.5`, `texture_model: meshy-n1` and `target_polycount: <budget>`, 15 credits. Smart Topology makes a clean triangle mesh at that face count (100-30,000, default 15,000; `auto_polycount: true` lets Meshy choose); Meshy N1 paints clean colour with few seams: one 2K base colour map, no PBR maps, no `texture_prompt` (`enable_pbr: true` or `4k` returns 400). `meshy-t2` is the faster choice for many props (100-15,000, default 4,000, separate parts). Triangles only, one input image; check for holes (the October test had one).

**Realistic, close-up or PBR models, quads, and multi-image-to-3D** (it has no Smart Topology model):

| Setting | Use | Why |
|---|---|---|
| `ai_model: latest` | standard models | the newest API model: Meshy 7.1 on 2026-12-03 (Meshy 7.5, launched 2026-11-27, is not in the API) |
| `texture_model: meshy-7` | PBR, fine detail, faces and text | the only texture model with PBR maps and 4K or 8K; `meshy-6-lite` 2K for drafts |
| `enable_pbr: true` | textured models | metallic, roughness and normal maps; off, the model is flat colour |
| `texture_resolution: 4k` | textured models | the same credits as 2k (30 per textured Meshy 7.1 task) |
| `geometry_resolution: 4k` | hero models | the Ultra pass, +5 credits; `latest` or `meshy-7.1` only |
| `should_remesh: true`, `topology: triangle` or `quad`, `target_polycount: <budget>` | game-size models | Meshy cuts the mesh to the budget and bakes the textures onto it (range 100-300,000, default 30,000) |
| `should_remesh: false` | renders, high-poly uses | Meshy's highest quality; measured 460k triangles, 34 MB |
| `image_enhancement: false` | to keep the input image's exact look | on by default (restyles the input); Smart Topology ignores it |

Do not use `model_type: lowpoly` or `meshy-t1` (retired 2026-11-30, now 400): use Smart Topology; `meshy-7` as the mesh model is scheduled to retire on 2026-12-31 (`latest` costs the same). Rigging: `skeleton_template` names the bones (v2 default `mixamo`), `include_fingers: true` adds finger bones (a character that holds things needs them), `animation_type: quadruped` rigs a four-legged animal; leave `texture_image_url` out, or the rigged model loses its PBR maps.

**Tripo** (`POST /v3/generation/image-to-model` or `text-to-model`, H series `v3.1-20260211`):

| Setting | Use | Why |
|---|---|---|
| `texture_quality: detailed` | models the camera gets near (player, enemies, hero props) | far truer colour than `standard`, measured 4096 maps (+10 credits); the largest gain in the test. `standard` is fine for small background props |
| `texture_version: <newest>` | textured models | the newest texture model on the generation page (`v3.5-20260815` on 2026-12-03); naming it turns `delight` on (left out, v3.5 runs with `delight` off) |
| `pbr: true` | textured models | base colour, metallic, roughness and normal |
| `face_limit: <budget>` | game models | Tripo makes the mesh at that size and bakes onto it. Left out, the topology is adaptive: measured 1.5M triangles (1.9M with Ultra geometry), 44-65 MB. Tripo suggests 10k-50k for web and mobile |
| `geometry_quality: detailed` | only with a high or unset `face_limit` | Ultra geometry, +20 credits; a low `face_limit` throws the detail away |
| `model: P1-20260311` (50-20,000 faces) | faceted low-poly looks | measured best low poly: flat planes, crisp edges, clean triangles (60 credits with detailed texture). `P2-20260801` (quads, now generally available) cracked the surface in the October test at twice the price; `smart_low_poly: true` came out lumpy and over its face limit; plain H3.1 at a low `face_limit` was chaotic. P1 takes no `quad`, `smart_low_poly` or `geometry_quality` |
| `model_seed`, `texture_seed` | rerolls | keep `model_seed` and change `texture_seed` to retexture the same shape |

**Input images** (both): one subject, whole, on a plain background, lit softly, large (Tripo asks
for at least 256 px; the test used 1024). Tripo's `delight` removes baked light on texture v3.5;
Meshy 7.1 ignores `remove_lighting`. A composited or cropped frame gives a cropped model.

**Multi-view for characters** (same price as one image): when the back or sides carry what the front
does not show (back markings, gear, a cape), make the front first, then each other view with
`pixelriver image … --ref front.png` naming the side ("left side profile, the character faces the image's
left edge"), same pose, framing and background. Meshy `POST /openapi/v2/multi-image-to-3d`
(`image_urls`, front first, 1-4; `geometry_resolution` up to `2k`); Tripo `POST
/v3/generation/multiview-to-model` (`inputs: [{ front }, { left }, { back }]` file tokens, front
required). Measured: Meshy's back went from a guess to the reference; Tripo gained less. Check the
side view: asymmetric gear can merge across views (a satchel came out doubled).

**Style-true prompts** for characters (proportions as a head count first, a rigging pose, never "realistic") and
when to regenerate: `pixelriver-target-art` references/art-trial.md. One hero first, accepted in the game.

## 2. After download

Keep each raw download under `.pixelriver/` and ship a derived file with `pixelriver provenance derive <raw>
<shipped> --processing "<what>"`. Transforms are safe: rotate, scale, recentre, join meshes, rename.
The rules below are for a textured model with baked PBR maps; a flat-colour or vertex-colour mesh
may be reduced locally. A distance LOD of a textured model is its own provider request (a lower face
budget or a Tripo retopology): `pixelriver model check` compares every shipped `.glb` with its raw download.

- **Face count: ask the provider; no collapse decimation of a textured model.** Request the
  budget at generation (`target_polycount`, `face_limit`, Smart Topology, the P series; regenerate
  when it is wrong) or run Tripo's retopology (`/v3/mesh/decimate`, `bake: true` bakes the textures
  onto the new mesh; `v2.0` default, 30 credits; `v3.0` 500-20,000 triangles or 500-10,000 quads,
  35 credits, 40 for quads). Collapse decimation in Blender, or `gltf-transform simplify`, left
  cracks across the shell and lumps on the horn in the test, and the normal map no longer matches
  the surface.
- **Normals: leave them on a model that keeps its normal map.** No recalculating, "smooth by
  angle" or clearing custom normals: the normal map was baked against the provider's normals. A
  faceted look is a style choice (section 3), not a cleanup step.
- **Textures: keep their size where the camera gets close.** At least 2048 px for the player, hero
  models and anything seen up close; 1024 px for small props. **Normal maps stay lossless (PNG,
  lossless WebP or KTX2 UASTC), never JPEG or lossy WebP:** compression blocks read as dents and seams.
- **Smaller files: `pixelriver model optimize <raw.glb> --out <shipped.glb> [--max 2048] [--meshopt]`.**
  It caps every map at `--max` (never enlarges), re-encodes colour maps once as WebP, keeps normal
  maps lossless WebP, keeps the triangles and records provenance (--meshopt also quantizes vertex data). Measured: Tripo 8.3 MB to
  1.7 MB, Meshy 30.8 MB to 6.2 MB, no visible change. It needs `npm i -D @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions sharp meshoptimizer`
  in the game (each named: pnpm and Yarn do not hoist them); `--meshopt` also needs `loader.setMeshoptDecoder(MeshoptDecoder)` in the game.
- **Check before a commit and at Finishing: `pixelriver model check`.** Every shipped `.glb` against its
  raw download: local decimation and lossy normal maps are errors; shrunk or dropped maps, changed
  normals, files over 20 MB and a three.js scene without `scene.environment` are warnings.
  Rigged models also get rig warnings (armature-scale, clips-missing, height-off, not-grounded, proportion-off; no-finger-bones with a `Holds:` line;
  expectations from `Model height:`, `Proportions:` and `Clips:` lines or flags: `pixelriver-target-art` references/art-trial.md). In the game: `pixelriver rig check`, `pixelriver hold check`.
- **Keep every map for a PBR look:** base colour, metallicRoughness (Tripo calls it ORM), normal,
  emission. Base colour only with a fixed metalness and roughness throws the material away; do it
  only when the look is flat or toon (section 3).

## 3. In the game

- **Size every imported model with `fitModel`** (the three and babylon starters' `src/core/fit-model.ts`: world
  matrices first, posed skinned bounds, target height, grounded); never from raw geometry or stale bone matrices.
- **three.js: give PBR an environment map.** A `MeshStandardMaterial` with metallic and roughness maps
  reflects `scene.environment`. With none, a glossy or metallic surface reflects black (the test's
  glossy horn turned black under the usual hemisphere and sun lights). Use
  `scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture` with a
  `new THREE.PMREMGenerator(renderer)`, disposed after
  (`three/examples/jsm/environments/RoomEnvironment.js`; the three starter does it),
  and `scene.environmentIntensity` to taste. Do not force `roughness` or `envMapIntensity` on a
  loaded model. Other engines: light PBR glTF with an image-based environment the same way. Babylon
  Lite 1.34 has `loadEnvironment(scene, '<file>.env', …)` and `loadProceduralSkyEnvironment(scene,
  { brdfUrl, sunDirection, … })` (read their typings; not yet tested in a PixelRiver game).
- **Toon, flat or faceted only when the look says so** (the Look breakdown, `pixelriver-target-art`
  references/matching-the-look.md). `MeshToonMaterial` keeps only colour: carry the model's
  `map` and `normalMap` over, and expect to lose its metal and gloss. Any other look keeps the
  generated PBR material.
- **Check it:** capture the model in the game next to the provider's own render (Meshy `output.thumbnail_url`, Tripo `rendered_image_url`), from the same angle. If the game looks darker or flatter, fix the light and materials before rerolling or reprocessing the model.
- **Clips and held objects:** `pixelriver model check` samples every clip (a limb rolled past 90 deg in the clip itself: clip-twist) and measures each locomotion clip's own ground speed; a `Speeds: <clip> <m/s or min-max>` line on the asset page names the speeds the game plays it at, and outside 0.8-1.25x of its own speed is clip-speed-off (a creep clip fast-forwarded to a walk slides its feet): pick clips by speed band and keep IK roll under its limit (the kit's `three-pose.js`: `pickClip`, `twoBoneIK`). The holder's page says `Holds: <the held model's file name>` (`Holds: sidearm` for sidearm.glb); a page that lists several models scopes a line to one with `Speeds (ranger.glb): patrol 2.6`, or by writing it under that model's own entry (the list item naming its .glb). The held model needs empties named `grip` (+Y up the handle), `muzzle` and `fore` and real size in that hand (held-markers-missing, with estimated points; held-scale-off): `pixelriver model mark <file.glb> --from-estimate` writes the grip and muzzle into the file (or `--grip x,y,z --muzzle x,y,z`; `--scale <k>` makes it real size; only the JSON chunk changes, the original goes to `.pixelriver/retired/` and provenance records the step); hang it from the hand bone with the kit's `three-hold.js` (`addMarkers`, `handFrame`, `attachHeld`, `game.holds`) and measure it with `pixelriver hold check`. Bone scale: a Meshy or Mixamo armature is scaled 0.01 with its bones in cm, so anything parented to a hand bone draws 100x small unless that scale is cancelled; `attachHeld` cancels it and keeps the model's own size (`game.holds` reports `lengthM`), and the hips track's units are the armature's too (`clipGroundSpeed(clip, { root: model })`). `pixelriver kit add` brings these helpers to a game whose kit predates them. A bake-off for a held model judges it in the holder's hand at play scale, never alone.

## 4. Cost (2026-12-03; the vendor's pricing page wins)

Meshy (API v1 and v2): mesh 20 credits (Meshy 7.1, 6) or 5 (6 Lite, Smart Topology), + texture 10 at 2K or 4K, 15 at
8K, any texture model; +5 Ultra geometry; one-call text-to-3D the same; rigging 5, animation 3 per action.
Tripo (1 credit = $0.01 on a global account) H3.1: image-to-model 30 credits with texture (text 20), +10 detailed
texture, +20 detailed geometry, +10 smart low poly, +5 quads; multiview the same. P1: 40 untextured, 50/60/70 with
standard/detailed/extreme texture (text-to-model 10 less); P2: 100, then 110/120/130. Retopology 30 (v2.0) or 35
(v3.0, quads 40); auto rig 25, retarget 10 per animation. Tripo has no cancel: credits are frozen when a task is submitted.
**The user's eye on a model:** open it in the look review (`pixelriver targets review hero.glb --scope "Asset: the hero model"`): they orbit it, play its clips and put notes on a view (pixelriver-target-art references/look-review.md, "Any content").
