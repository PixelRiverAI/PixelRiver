# Technical art and rendering lens

Technical art owns the bridge between the art and the frame: shaders, shadows, reflections, ambient occlusion,
anti-aliasing and the budgets that keep it all at 60 fps. Without it good assets look flat, flicker, crawl at the
edges and stutter, and the target's look is lost to rendering defaults.

## Critical areas of focus

1. **Shadows.** Every grounded object casts a shadow with the target's softness and direction. No acne, no
   peter-panning, no visible cascade seams; shadow texels under about 2-5 cm near the camera; contact shadows under
   feet and props.
2. **Ambient occlusion.** Corners, creases and contact points darken by 20-50% as in the target, at a radius that
   matches scene scale (0.3-1.5 m for human-scale scenes). AO never draws halos around characters.
3. **Reflections.** Wet ground, water, glass and metal reflect what the target shows: planar for flat water,
   screen-space or probes for wet floors, an environment map on every metal.
4. **Anti-aliasing.** Thin geometry (railings, cables, wire fences, foliage) holds steady in motion: no crawling
   stair steps, no shimmer on specular highlights.
5. **Shader features.** Wetness, water flow, emissive pulse, wind on foliage and cloth, dissolve and hit flash, as
   the target and the design need, each with a parameter an artist can tune.
6. **Color pipeline.** Linear lighting, sRGB output, textures tagged correctly (albedo sRGB, data linear), one
   tonemapper (ACES Filmic or AgX) and exposure matching the target.
7. **Frame budget.** 16.6 ms per frame at 60 fps on the target device, with headroom: CPU under about 8 ms, GPU
   under about 12 ms in the worst scene.
8. **Draw calls.** Under about 100-300 on mobile and 500-1500 on desktop WebGL per frame; repeated objects instanced
   or batched.
9. **Fill rate.** Full-screen passes counted (each post pass touches every pixel); transparent overdraw controlled;
   pixel ratio capped at 1.5-2 on high-DPI screens.
10. **Geometry budget.** Visible triangles under about 0.5-1 M on mobile and 2-5 M on desktop; LODs and culling keep
    distant objects cheap.
11. **Texture memory.** Compressed GPU formats, mipmaps on, total under about 256 MB on mobile and 512 MB-1 GB on
    desktop; no uncompressed 4K maps on props.
12. **Loading and stability.** Shaders compiled before gameplay (no hitches on first use), assets streamed or
    preloaded, steady frame pacing without periodic spikes from garbage collection. Never add, remove or hide a
    light mid-play (every lit program in view relinks): keep the rig fixed from load and set intensity to 0.
    Read it from `pixelriver perf hitch` (the packet's hitch block), the relink gate and on three `game.gl` (the kit's
    `relinkWatch`: programs by identity), never from a count of `renderer.info.programs`.

## Critical techniques

- **onBeforeCompile shader injection**: extend three.js built-in materials by replacing shader chunks (for example
  after `#include <roughnessmap_fragment>`) so wetness, rim light or wind keep all standard lighting. Set
  `material.customProgramCacheKey` when variants differ, or every variant shares one program; but one program per
  look: per-material values go in uniforms, never baked into the GLSL or the cache key (each key compiles alone).
- **TSL and node materials**: with `WebGPURenderer` (falls back to WebGL2), write shaders as node graphs in TSL
  (`three/tsl`) on `MeshStandardNodeMaterial`: `colorNode`, `roughnessNode`, `normalNode`, `positionNode`. One
  source compiles to WGSL and GLSL.
- **Wetness shader**: darken albedo 20-40% (porous surfaces darken more), drop roughness to 0.05-0.2, flatten the
  normal toward vertical in puddles, mask by a puddle texture and by upward-facing normals; add rain ripples as an
  animated normal map in puddles only.
- **Water shader**: depth-based color (shallow to deep tint by scene depth difference), scrolling dual normal maps
  for flow, Fresnel (Schlick) mixing refraction and reflection, foam where depth difference is small, flow maps
  for rivers and dam outflows.
- **Planar reflections**: `Reflector` renders the scene mirrored once per frame; correct for one flat plane (water,
  polished floor) and costs a second scene render. Use a half-resolution target and blur or distort it.
- **Screen-space reflections**: reflect what is on screen at no extra scene render; fails at screen edges and
  for off-screen objects, so fade by edge and fall back to probes.
- **Reflection probes and environment maps**: a cube map (`PMREMGenerator`, or `CubeCamera` once at load) gives
  every metal and glossy surface something to reflect. Box-projected probes keep indoor reflections in place.
- **Cascaded shadow maps**: split the view frustum into 2-4 cascades, each with its own shadow map, so near
  shadows stay sharp and far ones still exist. Blend between cascades to hide seams.
- **Shadow bias tuning**: `shadow.bias` about -0.0005 to -0.002 for acne, `shadow.normalBias` 0.01-0.05 for
  sloped surfaces; tighten the shadow camera frustum to the play space for resolution.
- **Soft shadow filtering**: PCF with 3x3-5x5 taps, PCSS for contact-hardening (sharp near the contact, soft far
  away), VSM for wide blur at low cost with light-bleed risk.
- **Contact shadows**: a short screen-space ray march toward the light, or a blurred depth render from below the
  character projected as a ground blob. Fills the gap shadow maps leave under feet.
- **Ground-truth style AO**: N8AO or SSAO in post; tune radius to scene scale, intensity, and run at half
  resolution with depth-aware upsampling. Bake AO into lightmaps or vertex color for static scenes.
- **Anti-aliasing choice**: MSAA 4x for geometry edges (cheap on forward renderers), SMAA for edges inside post,
  FXAA as the cheapest fallback, TAA only with care (ghosting on fast objects). Alpha-to-coverage turns alpha-
  tested foliage and fences into MSAA-smoothed edges.
- **Specular anti-aliasing**: raise roughness where normals vary fast (Toksvig or geometric roughness) so thin
  shiny edges stop sparkling.
- **Instancing and batching**: `InstancedMesh` for many copies of one mesh (one draw call, per-instance matrix and
  color); `BatchedMesh` for many different meshes sharing one material; merge static geometry by material.
- **LOD and impostors**: 3-4 LOD levels at about 50% triangle reduction each, switched by screen size (a generated
  textured model's levels are provider downloads, never a local reduction: `pixelriver-services`
  references/3d-models.md section 2); octahedral
  or billboard impostors for far trees and props; frustum and distance culling.
- **Texture compression**: KTX2 with Basis Universal: ETC1S for albedo and masks (small, lower quality), UASTC for
  normal maps and hero textures (higher quality, bigger). Transcodes to BC7, ASTC or ETC2 per device; cuts VRAM 4-8x
  vs RGBA8. Pack occlusion, roughness and metalness into one ORM texture (R, G, B), as glTF expects.
- **Profiling**: count draw calls and triangles per frame, GPU time per pass with timer queries, capture a frame in
  Spector.js, and record a Chrome performance trace for CPU spikes and garbage collection.

## How a lead works

1. Set the color pipeline and tonemapper first; everything else is judged through them.
2. Set budgets for the target device (frame ms, draw calls, triangles, texture MB) before content lands.
3. Shadows and AO in a gray clay pass: direction, softness, contact, crevices against the target.
4. Reflections and environment maps; then material shaders (wetness, water, wind, emissive).
5. Anti-aliasing and stability pass in motion: thin geometry, specular shimmer, shadow swimming.
6. Performance pass: profile the worst view, instance and batch, add LODs, compress textures, cut post passes.
7. Re-check the look after every optimization; an optimization that changes the look is a regression.
- Review habits: view in motion (stills hide aliasing and shadow swimming), toggle each effect on and off to see
  its value, view at 1x and 2x pixel ratio, test on the weakest target device, read the frame time graph, and A/B
  against the target crop.

## Failure tells

- Striped shadow acne or objects floating above their shadows: bias unset or overcorrected.
- Blurry, blocky shadows near the camera: one shadow map stretched over the whole level.
- Characters floating on the ground: no contact shadow or AO at the feet.
- Dark halos around characters against the sky: AO radius too large, no depth-aware upsample.
- Metals that look like gray plastic: no environment map.
- Crawling stair steps on railings and cables: no MSAA or SMAA, or MSAA lost when post-processing was added.
- Washed-out or overly dark frame: textures in the wrong color space, or tonemapping applied twice.
- Hitches the first time an effect or enemy appears: shaders compiled on demand, not prewarmed.
- Frame rate collapsing when looking at a crowd or forest: no instancing, LOD or culling.
- Mobile tab crashing or textures blurry after load: uncompressed textures exhausting GPU memory.
- Flat wet ground with no reflections in a rain target: roughness left at dry values.
- Reflections vanishing at screen edges: SSR with no edge fade or probe fallback.

## Judging against the target

Crop the same regions in target and capture (`pixelriver zoom`): a shadow under a character or prop, a corner for AO,
the reflective surface, a thin-geometry region for aliasing, a metal surface. Measure: shadow softness (penumbra width
in px at the same distance), shadow and AO darkness (sample hex inside and outside), reflection presence and blur,
edge stair steps on the thin-geometry crop at 200%. For performance, run `pixelriver perf probe` on the same view and
report frame ms, draw calls and triangles against the budget. Judge loading and hitches from the packet's
`pixelriver perf hitch` report (title, Play to playable, worst event frame and its cause), never from reading code:
cap the score at 4 when Play freezes over 5 s or a gameplay event over 1 s, and "not measured" is not a pass.

Score 0-10. 10: a technical-art lead signs it off; shadows, AO, reflections and edges match the target at 60 fps on
the target device. 7: right techniques with visible gaps (soft shadows too hard, some aliasing, a missing probe) or
a small budget miss. 4: present but wrong in a deciding way (acne, no reflections in a wet target, crawling edges,
under 45 fps). 0: missing (no shadows, no AO, or unplayable frame rate).

A gap line names the region, the rendering feature, the measurement and the technique, for example: "Wet ground
reads dry: target shows lamp streak reflections 60 px long, game shows none at roughness 0.8; add a wetness
`onBeforeCompile` pass on the ground material (roughness 0.1, albedo x0.7) and a PMREM environment map."

## Making it in PixelRiver

- **Renderer setup (three.js)**: `renderer.outputColorSpace = THREE.SRGBColorSpace`, `renderer.toneMapping =
  THREE.ACESFilmicToneMapping` or `THREE.AgXToneMapping`, `texture.colorSpace = THREE.SRGBColorSpace` on albedo
  and emissive only; `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`.
- **Shadows**: `renderer.shadowMap.type = THREE.PCFShadowMap` (or `VSMShadowMap`), `light.shadow.mapSize` 2048
  (1024 on mobile); cascades with the `CSM` addon (three/addons/csm/CSM.js) for large outdoor spaces.
- **Post**: three's own addons by default (`code-art.md`, Glow), with a render target of `samples: 4`. In the
  postprocessing library, `EffectComposer` with `multisampling: 4` keeps MSAA through post; `N8AOPostPass`
  (n8ao) for AO; `SMAAEffect` where MSAA is off; merge effects into one `EffectPass` to save full-screen passes.
- **Alpha-to-coverage**: `material.alphaToCoverage = true` on foliage and fences, with MSAA on.
- **Reflections**: `Reflector` (three/addons/objects/Reflector.js) for flat water; `scene.environment` from
  `PMREMGenerator.fromScene` or an HDR from Poly Haven for all PBR materials; SSR via the WebGPU `ssr` node
  (three/addons/tsl/display/SSRNode.js) or `SSRPass` on WebGL.
- **Instancing and LOD**: `InstancedMesh` with `instanceMatrix` updates only when moved; `BatchedMesh` for mixed
  props; `THREE.LOD` with `addLevel(mesh, distance)`.
- **Texture and mesh compression**: convert at build time with gltf-transform or gltfpack (KTX2 ETC1S or UASTC,
  meshopt or Draco geometry); load with `KTX2Loader.setTranscoderPath(...).detectSupport(renderer)` and
  `MeshoptDecoder`. Check the result with `pixelriver model check` (triangles, texture sizes and formats).
- **Prewarm**: `renderer.compileAsync(scene, camera)` during loading with every material and effect present once.
- **Blender bakes** by script (`pixelriver run --app blender`): AO and lightmaps for static scenes, impostors, and
  LOD chains for hand-built, flat-color or vertex-color meshes (a generated textured model's LODs come from the
  provider: `pixelriver-services` references/3d-models.md section 2).
- **Phaser**: WebGL renderer, atlases to keep batches unbroken, `pixelArt: true` for crisp pixels, custom pipelines
  or Phaser 4 filters for shader effects.
- **Profile and verify**: `renderer.info.render.calls` and `.triangles` in a debug overlay, `pixelriver perf probe` on
  the heaviest views, before/after captures with `pixelriver compare`; log wins (`pixelriver wiki learn`) and dead
  ends.
- **Not in a browser**: hardware ray tracing, real-time GI and virtual shadow maps. Stand-ins: baked lightmaps and
  AO, light probes, SSR plus probes, CSM with PCF soft filtering and contact shadows.
