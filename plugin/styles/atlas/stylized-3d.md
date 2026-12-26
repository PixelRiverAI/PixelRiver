# Stylized 3D family

Real-time 3D that is not trying to be a photograph. The fastest tell is how light is quantised (smooth, 2-3 bands,
flat per face, painted in, dithered); then whether and how lines are drawn (none, inverted-hull silhouette, screen-space
edges, painted-in); then texture size and filtering (none, tiny-crisp, tiny-blurry, hand-painted, PBR).

**Effort scale** (from the notes, unverified practitioner estimates): E1 code-only with primitives, stock materials
and stock post; E2 one custom shader or post pass; E3 a consistent model set (generated models usable after cleanup);
E4 hand-authored art (painted textures, edited normals, expressive rigs). Most styles here are E1-E2 in Three.js; the
ones whose identity lives in authored assets need 3D models from a service, and some need more than a service gives.

**Shared code modules** worth building once (notes): a toon ramp material, an outline (inverted hull or Sobel on depth
and normals), a retro pass (low-res target, nearest upscale, palette quantise, Bayer dither), PS1 vertex snap and
affine UVs, tilt-shift, a world-bend vertex chunk, bloom.

**Generated 3D models** (Meshy, Tripo and similar) arrive dense and PBR-textured: a direct fit for `stylized-pbr` and
`toy-plastic`, decent for `toon-cel` after smoothing and flat recolour, poor for `ps1-horror`/`n64-soft` (need decimation
and tiny re-textures), `hand-painted-3d` (wrong texture style), anime faces and paper construction. This fit is an
inference in the notes; no primary source on generator output was fetched.

**Homed elsewhere:** pixel dioramas (`pixel-diorama`, hybrid.md); 3D pixel art (`pixel-3d`, hybrid.md); 1-bit dithered 3D
(`one-bit-3d`, pixel.md); vector wireframe 3D (`wireframe-3d`, graphic-2d.md). **Layers, not styles:** tilt-shift
miniature (`tilt-shift` layer in choosing.md; diorama framing is a camera choice). Photoreal lo-fi horror is the
`ps1-horror` entry below with a grim tone. [i] in the notes marks inference; † marks unverified years.

---

### `retro-console-3d` · Retro Console 3D
- **aka:** 32-bit and 64-bit era 3D, retro 3D, demake 3D
- **search:** PS1 / N64 look
- **look:** Late-1990s console 3D on purpose: few polygons, tiny textures, vertex lighting and fog.
- **feel:** nostalgic, crunchy, odd
- **tree:** parent — · sub-styles `ps1-bright`, `ps1-horror`, `n64-soft`
- **tier:** core
- **tells:** low-polygon models; 32-128 px textures; Gouraud vertex lighting and baked vertex colour; short draw distance hidden in fog; a low internal resolution; stiff low-keyframe animation; the sub-look sets the texture filter and the mood: crisp, warping and jittery (32-bit, bright or horror) or blurry and stable (64-bit)
- **cameras:** chase, orbit, first-person, fixed
- **genres:** platformer, horror, racing, adventure, jrpg
- **tones:** nostalgic, whimsical, eerie
- **refs:** Super Mario 64 (1996), Spyro the Dragon (1998), Silent Hill (1999), Crow Country (2024)
- **neighbours:** `low-poly`: clean flat colour, no texture; `retro-fps`: crisp stable texels, first person; `pixel-3d`: stable crisp pixels with outlines
- **axes:** technique retro-3d · key mid · lineshade dither · temperature varies · post fog
- **route:** `code-3d` · 3d · one shared Three.js retro module: a 320x240 render target upscaled nearest, small textures, vertex colours, fog; the 32-bit subs add clip-space vertex snap, affine UVs and a Bayer + 15-bit quantise pass, the 64-bit sub a 3-point filter; primitives or decimated models re-textured at 64-128 px
- **needs:** none · optional: 3d-models (decimated), image-gen (textures)
- **cook-off:** code-3d primitives; 3d-models decimated and re-textured; imagegen textures on code meshes
- **defaults:** fidelity internal 320x240, nearest upscale, no AA · dither light (heavy in `ps1-horror`) · outline none · shading Gouraud vertex light · palette fog-tinted, set by the sub-look · light few vertex lights, fog
- **prompt:** A PS1 and N64 era console 3D game frame from a third-person camera: low-polygon models, small low-resolution textures, smooth vertex-colour lighting, coloured distance fog closing the draw distance, a low internal resolution upscaled with crisp pixels, stiff blocky shapes.
- **avoid:** HD remaster, ray tracing, smooth modern shading, 4k, PBR, pixel art (alone), low poly (alone)
- **sample:** Third-person: a blocky traveller with a lantern on a fog-edged path to a low-poly gate, the creature half in fog, a coin spinning. Must show: low polygons, tiny textures, vertex light, fog.
- **confidence:** high on the technique; a new group over three entries

### `ps1-bright` · 32-Bit Bright
- **aka:** 32-bit platformer
- **search:** PS1 mascot look, bright PSX
- **look:** Colourful late-1990s 32-bit 3D: chunky mascots in sunny worlds with crisp warping textures and a little jitter.
- **feel:** cheerful, crunchy, nostalgic
- **tree:** parent `retro-console-3d` · sub-styles —
- **tier:** sub
- **tells:** vertices snapping to a coarse grid so edges jitter; affine texture warping on near polygons; crisp nearest-filtered 32-128 px textures without mipmaps; light Bayer dither in gradients; bright saturated palette; coloured fog or a sky gradient at the draw distance; chunky mascot proportions
- **cameras:** chase, orbit, fixed
- **genres:** platformer, racing, jrpg, adventure
- **tones:** whimsical, nostalgic, cute
- **refs:** Final Fantasy VII (1997, field 3D), Spyro the Dragon (1998)
- **neighbours:** `ps1-horror`: dark, heavy dither, grain; `n64-soft`: blurry stable textures; `low-poly`: clean untextured
- **axes:** technique retro-3d · key bright · lineshade dither · temperature warm · post fog
- **route:** `code-3d` · 3d · the retro module with vertex snap, affine UVs, `NearestFilter` textures, light dither, bright fog
- **needs:** none · optional: 3d-models (decimated)
- **cook-off:** code-3d primitives; 3d-models decimated and re-textured
- **defaults:** fidelity internal 320x240, nearest upscale · dither light (Bayer, 15-bit) · outline none · shading Gouraud vertex light · palette bright saturated · light sunny, coloured fog
- **prompt:** A PS1-era 3D platformer frame from a third-person camera: a chunky colourful mascot on a sunny grassy island, low-polygon models, crisp low-resolution textures with visible texels that warp slightly across large polygons, faint vertex jitter, light ordered dithering in the sky gradient, bright saturated colours, pink-orange fog at the draw distance.
- **avoid:** dark, horror, grain, HD, smooth, blurry filtered textures, 4k
- **sample:** Third-person on a bright island: the mascot traveller with a lantern by a cartoon stone gate, the creature a bouncy enemy, a gem pickup. Must show: crisp warping textures, bright palette, fog line.
- **confidence:** medium; a split of one PS1 entry by tone

### `ps1-horror` · 32-Bit Lo-Fi Horror
- **aka:** low-poly horror, lo-fi realism
- **search:** PS1 horror, PSX lo-fi, PS1-core
- **look:** Realistic subjects in late-1990s 32-bit 3D: wobbling vertices, swimming tiny textures, heavy dither, grain and dark fog.
- **feel:** uneasy, grimy, nostalgic
- **tree:** parent `retro-console-3d` · sub-styles —
- **tier:** sub
- **tells:** vertices snapping so geometry wobbles; affine texture warping; 32-128 px nearest-filtered textures; heavy Bayer dither and 15-bit banding; Gouraud light; ~320x240 internal resolution; short draw distance in dark fog; film or VHS grain; fixed cameras and tank controls in homages; "low-poly scares by not showing"
- **cameras:** first-person, fixed, chase
- **genres:** horror, adventure
- **tones:** eerie, grim, nostalgic
- **refs:** Resident Evil (1996), Silent Hill (1999), Nun Massacre (2018), Iron Lung (2022†), Crow Country (2024)
- **neighbours:** `ps1-bright`: sunny mascot worlds; `horror-real`: the same genre in full fidelity; `retro-fps`: stable texels, sprite enemies
- **axes:** technique retro-3d · key dark · lineshade dither · temperature cool · post fog
- **route:** `code-3d` · 3d · the retro module with vertex snap, affine UVs, `NearestFilter` textures, heavy Bayer + 5-bit quantise, dark fog, a grain overlay; generated models suit it well after decimation, since the style hides their artefacts
- **needs:** none · optional: 3d-models (decimated), image-gen (textures)
- **cook-off:** code-3d primitives; 3d-models decimated and re-textured; imagegen textures on code meshes
- **defaults:** fidelity internal 320x240, nearest upscale, no AA · dither heavy (Bayer, 15-bit quantise) · outline none · shading Gouraud vertex light · palette muted, fog-tinted · light one or two lights, dark fog, grain
- **prompt:** A PS1-era survival horror game frame from a first-person view: low-polygon models, tiny low-resolution textures with hard visible texels that warp across large polygons, jittering vertices, ordered dithering in the dark gradients, a 320x240 internal resolution upscaled with crisp pixels, dark fog closing the draw distance, faint VHS grain, a lonely road at night.
- **avoid:** HD remaster, ray tracing, smooth, 4k, blurry filtered textures, bright, pixel art (alone), low poly (alone)
- **sample:** First person at night: the gate looming out of fog at the end of a dirt road, the traveller's lantern in hand at the bottom of the frame, the creature half-seen. Must show: warped crisp textures, jitter-shaped edges, dither, fog wall, grain.
- **confidence:** high on the technique; the Nun Massacre year comes from a wiki mirror flagged as unreliable

### `n64-soft` · 64-Bit Soft
- **aka:** 64-bit look, collectathon look
- **search:** N64 style
- **look:** Rounded low-poly shapes with smooth vertex-colour lighting and small heavily blurred textures, wrapped in coloured fog.
- **feel:** bouncy, warm, nostalgic
- **tree:** parent `retro-console-3d` · sub-styles —
- **tier:** sub
- **tells:** three-point filtered textures that smear along one diagonal; 32-64 px tiled textures, detail from vertex colour and Gouraud shading; perspective-correct and stable; strong coloured distance fog; soft anti-aliased image; saturated primaries; bulbous characters with texture-swap faces; blob shadows; bouncy animation
- **cameras:** orbit, chase, first-person
- **genres:** platformer, racing, adventure, fps
- **tones:** whimsical, nostalgic, cute
- **refs:** Super Mario 64 (1996), Banjo-Kazooie (1998), The Legend of Zelda: Ocarina of Time (1998), Corn Kidz 64 (2023), Pseudoregalia (2023)
- **neighbours:** `ps1-bright`: sharp pixelated jittery textures; `low-poly`: faceted flat colour
- **axes:** technique retro-3d · key bright · lineshade soft-painted · temperature warm · post fog
- **route:** `code-3d` · 3d · Three.js: 32-64 px textures with a ported 3-point filter (or `LinearFilter`, no mipmaps), `vertexColors`, fog, blob shadow discs; rounded mascots from spheres and capsules
- **needs:** none · optional: 3d-models (heavily decimated)
- **cook-off:** code-3d primitives; 3d-models decimated
- **defaults:** fidelity 640x480 internal, soft · dither none · outline none · shading Gouraud vertex colour · palette saturated primaries · light vertex light, coloured fog, blob shadows
- **prompt:** A late-1990s 64-bit console 3D platformer frame from a third-person camera: rounded low-poly characters, small blurry bilinear-filtered textures, smooth vertex-colour shading, bright primary colours, thick coloured distance fog, a round blob shadow under the hero, a soft slightly blurry image.
- **avoid:** dithering, pixelated textures, realistic, HD, cel shaded, outlines
- **sample:** Third-person orbit: a rounded traveller with a lantern on a grassy hill toward the gate, a bulbous creature, a spinning coin, fog in the distance. Must show: blurry textures, vertex-colour gradients, blob shadow, fog.
- **confidence:** high on the hardware facts

### `retro-fps` · Retro Shooter
- **aka:** boomer shooter, retro FPS, billboard sprite FPS, raycaster look
- **search:** Quake-like, Build-engine look
- **look:** 1990s first-person shooter look: chunky crisp low-res textures, blocky levels, sprite or low-poly enemies, at modern speed.
- **feel:** fast, brutal, gleeful
- **tree:** parent — · sub-styles `retro-fps-sprites`, `retro-fps-models`
- **tier:** core
- **tells:** 64-128 px wall textures nearest-filtered, often palettised; boxy brush-built levels; enemies as 8-direction billboard sprites (Doom/Build lineage) or low-poly models (Quake lineage); flat sector light or lightmaps, coloured lights, emissive textures; a weapon at the bottom of the screen; muzzle-flash lighting; no motion blur
- **cameras:** first-person
- **genres:** fps, horror
- **tones:** gritty, grim, nostalgic
- **refs:** Wolfenstein 3D (1992†), Doom (1993), Duke Nukem 3D (1996†), Dusk (2018), Ion Fury (2019), Ultrakill (2020)
- **neighbours:** `ps1-horror`: wobble, warping, fog; `voxel`: cubes; `photoreal`: modern AAA FPS
- **axes:** technique retro-3d · key dark · lineshade none-flat · temperature warm · post none
- **route:** `code-3d` · 3d · Three.js boxes and extrusions with `NearestFilter` textures, enemies as `THREE.Sprite` with 8-angle sheets (frame picked from the angle to the camera), point lights or baked vertex light, optional `RenderPixelatedPass`; a pure raycaster also runs in Canvas
- **needs:** none · optional: image-gen (textures, sprite sheets), 3d-models (baked to 8-angle sprites)
- **cook-off:** code-3d + code-pixel sprites; imagegen textures and sprites + `sprite clean`; 3d-models baked to 8 angles
- **defaults:** fidelity low internal resolution optional, crisp texels · dither none · outline none · shading flat sector light · palette 8-bit palettised textures · light coloured point lights, muzzle flash
- **prompt:** A 1990s-style first-person shooter game frame: chunky low-resolution wall textures with crisp visible texels, blocky level geometry, flat pixel-art enemy sprites that always face the camera, coloured lights and glowing emissive textures in a dark gothic hall, a pixel-art weapon held at the bottom of the screen, a status bar.
- **avoid:** modern AAA, realistic, high-poly, fog jitter, 2D side view
- **sample:** First person: a dark stone hall to the gate, the creature as a sprite enemy mid-lunge, the traveller's hand holding the lantern at the bottom like a weapon, a status bar with health and coins. Must show: crisp texels, billboard sprite, coloured light.
- **confidence:** high

### `retro-fps-sprites` · Sprite-Enemy Shooter
- **aka:** billboard sprite FPS, raycaster look
- **search:** Doom-like, Build-engine look
- **look:** Blocky textured levels full of flat pixel-art enemies and items that always turn to face you.
- **feel:** frantic, chunky, gleeful
- **tree:** parent `retro-fps` · sub-styles —
- **tier:** sub
- **tells:** enemies, items and decorations as camera-facing billboard sprites with 8 angle sets that pop between angles; chunky nearest-filtered wall textures; sector lighting; a sprite weapon at the bottom of the screen; pixel-scaled distant enemies; a status bar
- **cameras:** first-person
- **genres:** fps, horror
- **tones:** gritty, nostalgic, whimsical
- **refs:** Wolfenstein 3D (1992†), Doom (1993), Duke Nukem 3D (1996†), Ion Fury (2019)
- **neighbours:** `retro-fps-models`: low-poly enemies; `pixel-diorama`: sprites in a lit diorama, third person
- **axes:** technique retro-3d · key dark · lineshade none-flat · temperature warm · post none
- **route:** `code-3d` · 3d · Three.js box levels with `NearestFilter` textures; enemies as `THREE.Sprite` or Y-axis billboards with 8-angle sheets drawn in code as pixel art or baked from a model; render to a low-res target so sprites and textures share one pixel size; a pure raycaster also runs in Canvas
- **needs:** none · optional: image-gen (textures, sprites), 3d-models (baked to 8 angles)
- **cook-off:** code-3d + code-pixel sprites; imagegen sprites + `sprite clean`; 3d-models baked to 8 angles
- **defaults:** fidelity low internal resolution, crisp texels · dither none · outline sprite outlines · shading flat sector light · palette palettised textures · light sector light, muzzle flash
- **prompt:** A 1993-style first-person shooter frame: chunky low-resolution wall textures with crisp visible texels, blocky corridors, flat pixel-art demon sprites that always face the camera, a pixel-art weapon held at the bottom of the screen, a status bar with a face portrait, flat sector lighting.
- **avoid:** 3D character models, modern FPS, ray tracing, realistic, fog jitter
- **sample:** First person: a dark hall to the gate, the creature as an 8-angle sprite mid-lunge, the traveller's lantern held like a weapon, a status bar. Must show: billboard sprite, crisp texels, sector light.
- **confidence:** high

### `retro-fps-models` · Low-Poly Shooter
- **aka:** low-poly boomer shooter
- **search:** Quake-like
- **look:** Fast first-person action in blocky levels with chunky crisp textures and low-poly enemies, lit by coloured lights.
- **feel:** fast, brutal, moody
- **tree:** parent `retro-fps` · sub-styles —
- **tier:** sub
- **tells:** low-poly animated enemy models with tiny textures; brush-built levels; lightmaps and coloured light; emissive textures; muzzle-flash lighting; no motion blur; often darker, browner palettes
- **cameras:** first-person
- **genres:** fps
- **tones:** gritty, grim
- **refs:** Quake (1996†), Dusk (2018), Amid Evil (2019), Ultrakill (2020)
- **neighbours:** `retro-fps-sprites`: sprite enemies; `ps1-horror`: wobble and fog; `retro-console-3d`: third-person console look
- **axes:** technique retro-3d · key dark · lineshade none-flat · temperature warm · post none
- **route:** `code-3d` · 3d · Three.js brush geometry, `NearestFilter` textures, baked vertex light or lightmaps, point lights; enemies from primitives or decimated service models with 64-128 px textures
- **needs:** none · optional: 3d-models (decimated), image-gen (textures)
- **cook-off:** code-3d primitives; 3d-models decimated and re-textured
- **defaults:** fidelity crisp texels, optional pixel pass · dither none · outline none · shading lightmaps · palette dark browns, coloured lights · light coloured point lights, muzzle flash
- **prompt:** A 1996-style first-person shooter frame: blocky brown stone levels with chunky crisp low-resolution textures, a low-polygon monster lit by an orange lava glow, coloured point lights and glowing emissive panels, a chunky weapon at the bottom right, a simple number HUD.
- **avoid:** sprites, modern FPS, realistic, smooth shading, fog jitter
- **sample:** First person: a brown stone gatehouse, the creature as a low-poly beast in red light, the lantern as an emissive weapon. Must show: low-poly enemy, crisp texels, coloured light.
- **confidence:** medium

### `low-poly` · Low-Poly
- **aka:** low poly flat-shaded, faceted, polygon art
- **look:** Few, visible polygons, each face one flat colour lit per face, usually with no textures.
- **feel:** clean, calm, crafted
- **tree:** parent — · sub-styles `low-poly-gradient`
- **tier:** core
- **tells:** tens to low hundreds of triangles per prop; per-face normals so every facet reads as its own tone; untextured or one-texel palette textures; 6-20 colours, often analogous; sun + hemisphere light; soft or no shadows; distance fog or gradient sky for depth; no outlines; simple rigid animation; richness from form and light: many different silhouettes, dense planting, colour varied between neighbouring facets and instances, a warm key against cool shadow
- **cameras:** chase, iso, side-3d, birds-eye
- **genres:** puzzle, city-builder, exploration, arcade
- **tones:** cozy, melancholic, whimsical
- **refs:** Kentucky Route Zero (2013-2020), Lara Croft GO (2015), Grow Home (2015), Islanders (2019), Sable (2021, as a base)
- **neighbours:** `retro-console-3d`: textured, noisy, wobbly; `white-minimal`: facets hidden under white; `voxel`: axis-aligned cubes; `papercraft-3d`: paper grain and edges
- **axes:** technique low-poly · key bright · lineshade none-flat · temperature warm · post fog
- **route:** `code-3d` · 3d · Three.js `flatShading: true` on Lambert or Standard materials, hemisphere light, fog; primitives carry most scenes (icosahedron trees, cone mountains, displaced planes); generated models need decimation and per-face recolour, so primitives are often faster (E1); bare means unfinished here too: vary each instance in shape, size and hue, fill the ground with small rocks, tufts and paths, and put contact shadow under everything
- **needs:** none
- **cook-off:** code-3d primitives; 3d-models decimated + recoloured
- **defaults:** fidelity full resolution, AA · dither none · outline none · shading flat per face · palette 6-20 analogous · light sun + hemisphere, fog
- **prompt:** A low-poly 3D game frame from a high third-person camera: deliberately few visible polygons, each face a single flat colour lit per face, untextured, geometric trees and rocks of many different shapes, dense small plants and stones on the ground, a soft gradient sky, gentle distance fog, a small palette of warm analogous colours, soft directional sunlight.
- **avoid:** detailed, realistic, high poly, subsurface, photorealistic, pixel art, PS1, papercraft
- **sample:** High third-person: a faceted traveller with a glowing faceted lantern on a winding path to a faceted stone gate, the creature an angular beast, fog on far hills. Must show: flat-shaded facets, no textures, fog.
- **confidence:** high

### `low-poly-gradient` · Graphic Flat 3D
- **aka:** low-poly gradient, graphic flat colour 3D
- **look:** Simple 3D shapes in big smooth fields of graphic colour, with gradient skies and strong colour grading.
- **feel:** painterly, nostalgic, wistful
- **tree:** parent `low-poly` · sub-styles —
- **tier:** sub
- **tells:** simple geometry with smooth (not faceted) shading; large flat colour fields; strong colour grading by time of day; layered distance colour like a poster; minimal texture, made rich by silhouettes, light shafts, long shadows, drifting particles and layers of planting
- **cameras:** first-person, chase
- **genres:** narrative, exploration
- **tones:** melancholic, cozy
- **refs:** Firewatch (2016)
- **neighbours:** `low-poly`: visible facets; `flat-scenic`: the 2D cousin
- **axes:** technique low-poly · key mid · lineshade soft-painted · temperature warm · post fog
- **route:** `code-3d` · 3d · simple meshes, smooth normals, a gradient fog and colour grading LUT, poster-like layered depth
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d; 3d-models recoloured flat
- **defaults:** fidelity full resolution · dither none · outline none · shading smooth, flat colour fields · palette graded per time of day · light strong graded sun, layered fog
- **prompt:** First-person 3D game frame of a forest lookout at sunset in a graphic flat-colour style: simple smoothly shaded shapes, big fields of warm orange and teal colour, layered distance fog in poster-like bands, minimal texture, long shadows and light shafts, many layers of trees and rocks, strong colour grading.
- **avoid:** faceted, photoreal, detailed textures, pixel art
- **sample:** First person at golden hour: the path to the gate across a valley, the traveller's lantern in hand, the creature a silhouette on a ridge. Must show: smooth flat fields, poster depth bands, warm grade.
- **confidence:** low; one reference, named only as a neighbour in the sources

### `voxel` · Voxel
- **aka:** blocky, cube-world, coloured voxel
- **look:** The world and often the characters built from small cubes in solid colours, soft shadows in the corners.
- **feel:** buildable, toy-like, playful
- **tree:** parent — · sub-styles `voxel-blocks`
- **tier:** core
- **tells:** axis-aligned cube silhouettes; solid-colour voxels, no textures; per-face flat light with corner ambient occlusion; saturated palette; soft shadows; destructible geometry common; richness from small voxels: chipped edges, colour varied from cube to cube, moss, signs, clutter, lit windows
- **cameras:** iso, chase, first-person
- **genres:** sandbox, survival, arcade, rpg
- **tones:** whimsical, cute, cozy
- **refs:** 3D Dot Game Heroes (2009†), Crossy Road (2014†), Cube World (2019†), Teardown (2022)
- **neighbours:** `voxel-blocks`: textured blocks; `low-poly`: free triangles; `pixel-3d`: a screen effect on any geometry
- **axes:** technique voxel · key bright · lineshade none-flat · temperature warm · post none
- **route:** `code-3d` · 3d · `InstancedMesh` of boxes for small scenes, greedy-meshed chunks for large ones, vertex-colour AO, `.vox` import via `VOXLoader`; voxel characters are easy to author procedurally
- **needs:** none
- **cook-off:** code-3d only (generated meshes can be voxelised)
- **defaults:** fidelity full resolution · dither none · outline none · shading flat per face + corner AO · palette saturated solid colours · light sun + soft shadows
- **prompt:** A 3D voxel game frame from a high isometric angle: everything built from small solid-coloured cubes, blocky characters, flat per-face lighting with soft ambient occlusion in the corners, soft shadows, a bright saturated palette with small colour changes from cube to cube, chipped edges, moss and tiny props, a tiny island chunk.
- **avoid:** pixel art, low poly, studded bricks, realistic, textures
- **sample:** High iso: a cube traveller with a glowing cube lantern on a voxel path to a voxel gate, a cube creature, a coin block. Must show: cubes only, corner AO, solid colours.
- **confidence:** high

### `voxel-blocks` · Block World
- **aka:** textured block
- **search:** Minecraft-like
- **look:** A world of big cubes, each face wearing a tiny crisp pixel texture.
- **feel:** familiar, open, buildable
- **tree:** parent `voxel` · sub-styles —
- **tier:** sub
- **tells:** 1 m cubes with 16x16 nearest-filtered textures; flat per-face light with smooth corner shading; blocky characters; first-person building
- **cameras:** first-person, chase
- **genres:** sandbox, survival
- **tones:** whimsical, cozy
- **refs:** Minecraft (2011†), Dragon Quest Builders (2016†)
- **neighbours:** `voxel`: untextured solid colour; `retro-fps`: brush geometry, not cubes
- **axes:** technique voxel · key mid · lineshade none-flat · temperature warm · post none
- **route:** `code-3d` · 3d · chunked block meshes with a 16x16 pixel-art texture atlas drawn in code, `NearestFilter`
- **needs:** none
- **cook-off:** code-3d + code-pixel textures
- **defaults:** fidelity full resolution, crisp texels · dither none · outline none · shading per-face + corner shading · palette natural materials, 16x16 textures · light sun, smooth corner light
- **prompt:** A first-person 3D game frame in a world of large cubes, each face covered in a small crisp 16x16 pixel texture (grass, stone, wood), flat per-face lighting with soft corner shading, blocky trees, a hand in the corner holding a block.
- **avoid:** smooth, realistic, studded bricks, low poly
- **sample:** First person: a block-built gate ahead, the creature as a blocky mob, the traveller's hand holding a lantern block. Must show: cubes with 16x16 textures, crisp texels.
- **confidence:** high

### `white-minimal` · White Minimal
- **aka:** minimalist monochrome 3D, white-box, high-key
- **look:** A near-colourless white or grey world of clean geometry, where one or two accent colours carry all the meaning.
- **feel:** stark, clear, cool
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** untextured white or grey surfaces; strong ambient occlusion and soft global light so form reads, with richness in the architecture and light (bevels, panel gaps, steps, deep openings, shafts of light, layered whites); bright high-key exposure; sharp bevels, architectural spaces; one accent colour for threats or paths (red enemies, black pick-ups); minimal UI
- **cameras:** first-person
- **genres:** fps, puzzle, exploration
- **tones:** melancholic, eerie
- **refs:** Mirror's Edge (2008†), The Unfinished Swan (2012†), Antichamber (2013†), Superhot (2016), Manifold Garden (2019†)
- **neighbours:** `low-poly`: palette and visible facets; `wireframe-3d`: dark emissive; `one-bit-3d`: dithered, no greys
- **axes:** technique low-poly · key bright · lineshade lit-smooth · temperature neutral · post none
- **route:** `code-3d` · 3d · primitives, white high-roughness `MeshStandardMaterial`, SSAO or GTAO, soft shadows, one accent material, fractured geometry for shatter
- **needs:** none
- **cook-off:** code-3d only
- **defaults:** fidelity full resolution, AA · dither none · outline none · shading smooth AO-lit white · palette white + one accent · light high-key, soft AO
- **prompt:** First-person 3D game frame of an all-white architectural space: clean untextured geometry with bevels, panel gaps, stairs and deep openings, soft ambient occlusion, shafts of light, bright high-key lighting, a single red faceless humanoid enemy and one black pick-up as the only accents, minimal interface.
- **avoid:** textures, detailed, colourful, realistic, neon, cel shaded
- **sample:** First person: a white geometric gate hall, the creature as a red faceless figure, the lantern as the black pick-up on a plinth. Must show: white world, AO, one accent colour.
- **confidence:** high

### `toon-cel` · Cartoon Cel 3D
- **aka:** cel shading, toon shading, toon rendering, comic shader
- **look:** 3D lit in two or three flat bands with crisp shadow edges and dark outlines, so it reads like a cartoon.
- **feel:** bright, lively, playful
- **tree:** parent — · sub-styles `soft-cel`
- **tier:** core
- **tells:** light quantised into 2-3 flat bands with a hard terminator; usually dark outlines (inverted hull, variable width); saturated flat base colours; shadows tinted blue or purple, not black; sharp cartoon specular shapes; rim light; few textures, made up for by drawn detail (interior ink lines, painted cracks and wear, patterns on cloth) and a second light; big readable shapes; squash and stretch, hand-drawn-looking VFX
- **cameras:** chase, orbit, side-3d
- **genres:** adventure, platformer, rhythm, racing, party
- **tones:** whimsical, heroic
- **refs:** Jet Set Radio (2000†), The Legend of Zelda: The Wind Waker (2002), Sly Cooper and the Thievius Raccoonus (2002†), Hi-Fi Rush (2023), Bomb Rush Cyberfunk (2023†)
- **neighbours:** `anime-3d`: anime faces, painted face shadows, thin coloured lines; `ink-line-3d`: line over bands, hatching; `stylized-pbr`: smooth gradients; `soft-cel`: soft gradients, thin or no outlines
- **axes:** technique toon-3d · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `code-3d` · 3d · Three.js `MeshToonMaterial` with a 3-5 px `gradientMap` (`NearestFilter`) and each material's shadow colour on its indirect light (code-art.md, Three.js), following the recipe `pixelriver-target-art` references/recipes/toon-cel.md; outlines by an inverted hull extruded along welded, averaged normals by a width that grows with distance, and edge lines on planes and double-sided parts; props from primitives; characters need clean topology (generated models smoothed and flat-recoloured)
- **needs:** none · optional: 3d-models (characters)
- **cook-off:** code-3d primitives + toon; 3d-models + toon material and outline
- **defaults:** fidelity full resolution, AA · dither none · outline dark inverted hull, variable width · shading 2-3 hard bands, tinted shadows · palette saturated flat bases · light one key, rim
- **value:** mean luminance 100-200 · near-black (luminance < 40) at most 12% of pixels
- **prompt:** A third-person 3D game frame in cartoon cel shading: flat saturated colours, lighting in two hard-edged tones with blue-tinted shadows, bold dark outlines around every shape, cartoon proportions, sharp stylised highlights, drawn interior lines for cracks, seams and cloth folds, hand-drawn-looking swirled smoke effects.
- **avoid:** anime, realistic lighting, soft gradients, subsurface scattering, PBR, glossy CG feature-film look, watercolour
- **sample:** Third-person: a cartoon traveller with a big lantern sprinting to a chunky gate, the creature with a cartoon grin, swirled smoke puffs. Must show: 2-tone hard shading, bold outlines, tinted shadows.
- **confidence:** high; the hull and shadow-tint snippets in code-art.md were checked in a WebGL render

### `soft-cel` · Soft Painted Cel
- **aka:** soft cel, painterly cel
- **look:** Cel-shaded characters with softer gradients, thin or no outlines, and painterly skies and grass.
- **feel:** airy, adventurous, gentle
- **tree:** parent `toon-cel` · sub-styles —
- **tier:** sub
- **tells:** soft gradient terminators; thin or no outlines; painterly skies and stylised grass; muted, airy palette; strong atmospheric distance
- **cameras:** chase, orbit
- **genres:** adventure, exploration
- **tones:** heroic, melancholic, cozy
- **refs:** The Legend of Zelda: Breath of the Wild (2017†)
- **neighbours:** `toon-cel`: hard bands, bold outlines; `painterly-3d`: frame-wide paint effect
- **axes:** technique toon-3d · key mid · lineshade soft-painted · temperature split · post fog
- **route:** `code-3d` · 3d · toon ramp with a softened step, thin or no outlines, painted sky dome, stylised grass shader, distance haze
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d; 3d-models + soft toon
- **defaults:** fidelity full resolution · dither none · outline thin or none · shading soft-edged 2-3 bands · palette muted, airy · light sun, strong haze
- **prompt:** A third-person 3D open-landscape game frame with soft painterly cel shading: characters lit in soft-edged tones with thin or no outlines, stylised windswept grass, a painterly sky with large clouds, muted airy colours, strong atmospheric haze toward distant mountains.
- **avoid:** bold outlines, photoreal, anime faces, pixel art
- **sample:** Third-person on a windy plateau: the traveller with a lantern looking at a distant gate on a cliff, the creature in tall grass. Must show: soft cel, painterly sky, haze.
- **confidence:** medium; one reference

### `anime-3d` · Anime 3D
- **aka:** anime cel 3D, open-world anime, gacha 3D, anime toon-PBR hybrid
- **look:** Anime-proportioned characters with controlled cel shading and painted face shadows in softly lit, bloom-heavy, painterly-sky worlds.
- **feel:** vibrant, adventurous, polished
- **tree:** parent — · sub-styles `anime-2d-faithful`
- **tier:** core
- **tells:** narrow light-to-shadow transition with tinted shadow ramps; face shadows from a precomputed per-face texture, not shadow maps; hair shadow on the face; thin coloured outlines suppressed on the face; anisotropic hair highlight ring; rim light; near-PBR environments with toon tweaks, strong bloom, god rays, painterly skyboxes; fluid full-frame-rate idles
- **cameras:** chase, orbit
- **genres:** arpg, rpg, rhythm
- **tones:** heroic, whimsical, cute
- **refs:** Genshin Impact (2020†), Tales of Arise (2021†), Honkai: Star Rail (2023†), Zenless Zone Zero (2024†), Wuthering Waves (2024†)
- **neighbours:** `anime-2d-faithful`: held frames, drawn lines; `toon-cel`: cartoon proportions, thicker uniform lines; `anime-cel`: 2D sprites
- **axes:** technique toon-3d · key bright · lineshade outline-banded · temperature warm · post bloom
- **route:** `3d-models` · 3d · ramp/rim toon `ShaderMaterial` plus a face-shadow lookup (an authored texture per face); characters are the cost (clean topology, face shadow data, hair, rigging: E4), and generated models rarely give correct anime faces; VRM avatars load via a community library
- **needs:** `3d-models`
- **cook-off:** 3d-models + anime toon shader; code-3d environments + 3d-models characters
- **defaults:** fidelity full resolution, AA · dither none · outline thin coloured, none on faces · shading narrow-terminator ramps, face-shadow map · palette vibrant, warm shadows · light sun, rim, bloom, god rays
- **prompt:** An anime-style 3D open-world game frame from a third-person camera: an anime-proportioned hero with soft cel shading, tinted warm shadows and a soft shadow shape on the face, thin coloured outlines, glossy hair highlights, a vibrant fantasy landscape with near-realistic lighting, a painterly sky, bloom and light shafts.
- **avoid:** 2D illustration, manga page, lineart, realistic, photoreal, chibi, cel shaded (alone)
- **sample:** Third-person: an anime traveller with an ornate lantern on a cliff path to a floating gate, the creature as a cute elemental, bloom in the sky. Must show: anime face shading, thin coloured lines, bloom, painterly sky.
- **confidence:** medium; shader breakdowns are community analyses

### `anime-2d-faithful` · Hand-Drawn-Looking 3D
- **aka:** anime 2D-faithful 3D, 3D posing as 2D, limited-animation cel 3D, fake 2D
- **look:** 3D characters engineered to pass for hand-drawn anime frames, with drawn-on lines and stepped held-pose animation.
- **feel:** explosive, crisp, theatrical
- **tree:** parent `anime-3d` · sub-styles —
- **tier:** sub
- **tells:** surfaces either lit or not, shade placement precisely controlled; per-character lights; drawn line work (inner lines in textures, variable-width hulls); limited animation on held frames (8-12 fps); restricted background light; sweeping 3D cameras only on supers [several pipeline details unverified]
- **cameras:** side-3d
- **genres:** fighting
- **tones:** heroic, gritty
- **refs:** Guilty Gear Xrd -SIGN- (2014†), Dragon Ball FighterZ (2018†), Granblue Fantasy Versus (2020†), Guilty Gear Strive (2021†)
- **neighbours:** `anime-3d`: full frame-rate, soft environment light; `anime-cel`: true 2D sprites
- **axes:** technique toon-3d · key mid · lineshade outline-banded · temperature split · post none
- **route:** `3d-models` · 3d · a stepped toon `ShaderMaterial` with vertex-colour thresholds and hull widths, `AnimationMixer` sampled at 8-12 fps; the identity is in hand-edited normals and bespoke animation (E4), so generated models need heavy rework
- **needs:** `3d-models`
- **cook-off:** 3d-models + stepped toon (expect gaps on faces)
- **defaults:** fidelity full resolution · dither none · outline variable inverted hull + texture lines · shading hard 2-tone · palette saturated · light per-character key
- **prompt:** A 2D-looking anime fighting game frame rendered in 3D: characters with sharp hard two-tone cel shading where every surface is either lit or in shadow, bold anime line art, a dramatic held pose, hand-drawn-style impact effects, a side-on stage.
- **avoid:** 3D render, soft shading, bloom, realistic, depth of field
- **sample:** Side-on duel: the traveller as an anime fighter with a lantern weapon versus the creature, a hand-drawn spark burst. Must show: hard 2-tone, drawn lines, a held pose.
- **confidence:** low on pipeline specifics (GDC handout not reachable in the research)

### `ink-line-3d` · Comic Line 3D
- **aka:** ligne claire, line-art shader, hatching shader
- **search:** Moebius style
- **look:** Flat or barely shaded colour fields defined by drawn ink lines, sometimes with hatching, like a bande dessinée panel come to life.
- **feel:** airy, graphic, adventurous
- **tree:** parent — · sub-styles `comic-cel-3d`
- **tier:** more
- **tells:** near-constant-width dark lines on silhouettes and interiors; flat pastel fills; hatching or halftone for shade; white thresholded highlights; distance gradients and fog doing the depth; lines fading with distance
- **cameras:** chase, first-person
- **genres:** exploration, adventure
- **tones:** melancholic, whimsical
- **refs:** XIII (2003†), Viewtiful Joe (2003†), Sable (2021)
- **neighbours:** `toon-cel`: banded colour over lines; `one-bit-3d`: 2 tones with dither; `painterly-3d`: soft wash
- **axes:** technique toon-3d · key bright · lineshade ink-hatched · temperature warm · post fog
- **route:** `code-3d` · 3d · Three.js post pass: Sobel on depth and normal targets, noise-wobbled lines, luminance-threshold hatching, thresholded specular; low-poly primitives are enough (E1-E2); the look exists only in-engine
- **needs:** none
- **cook-off:** code-3d only
- **defaults:** fidelity full resolution · dither none · outline Sobel ink lines, near-constant width · shading flat + hatching · palette flat pastel · light sun, strong distance fog
- **prompt:** A 3D exploration game frame in a French comic line-art style: clean dark ink outlines on every silhouette and interior edge, flat pastel colour fields, diagonal hatching in the shadows, white highlights, a wide desert with distant mesas fading into pale haze, a small rider on a hover-bike.
- **avoid:** anime, watercolour, realistic lighting, soft gradients, black and white
- **sample:** Third-person: the traveller on a desert path toward a towering ruined gate, the creature a long-legged beast, all in ink lines and pastel. Must show: Sobel ink lines, flat fills, hatching, distance fade.
- **confidence:** medium; the three.js pipeline is well documented

### `comic-cel-3d` · Comic Book 3D
- **aka:** comic-book cel, cel with drawn texture lines
- **look:** 3D with thick ink lines drawn into the textures and comic-style shading, often with halftone dots.
- **feel:** loud, rowdy, punchy
- **tree:** parent `ink-line-3d` · sub-styles —
- **tier:** more
- **tells:** thick ink lines painted into textures; hard comic shading; halftone dots; saturated colour; black-white-red ink variant
- **cameras:** first-person, chase
- **genres:** fps, beat-em-up
- **tones:** gritty, whimsical
- **refs:** XIII (2003†), Borderlands (2009†), MadWorld (2009†)
- **neighbours:** `ink-line-3d`: clean edge-detected lines, pastel; `comic-halftone`: 2D panels
- **axes:** technique toon-3d · key mid · lineshade ink-hatched · temperature warm · post none
- **route:** `mixed` · 3d · Sobel outlines plus halftone in code; the drawn texture lines need painted textures (E4) from image generation applied to models
- **needs:** `3d-models` · optional: image-gen (textures)
- **cook-off:** 3d-models + generated line textures + outline pass
- **defaults:** fidelity full resolution · dither none · outline thick ink, in texture and edge pass · shading hard comic tones + halftone · palette saturated · light hard
- **prompt:** A first-person 3D game frame in a comic-book cel style: thick black ink lines drawn on every surface and edge, hard comic shading with halftone dots in the shadows, saturated colours, a rowdy desert outpost.
- **avoid:** realistic, soft gradients, anime, watercolour
- **sample:** First person: a comic-inked gate in a scrapyard, the creature mid-charge, the lantern in hand. Must show: drawn texture lines, halftone, hard shading.
- **confidence:** medium

### `painterly-3d` · Living Painting 3D
- **aka:** painterly NPR, watercolour shader, sumi-e 3D, ink wash 3D
- **look:** Real-time 3D rendered to look like a painting: ink wash, watercolour or gouache with paper texture and brushy edges over the whole frame.
- **feel:** poetic, mythic, gentle
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** paper or canvas texture over the frame; variable-width brush outlines; ink bleeding and wash gradients; paper-white base with selective colour; watercolour edge darkening; brush-stroke shadows or hatching; painted skies; hand-drawn VFX
- **cameras:** chase, birds-eye
- **genres:** adventure, jrpg, tactics, narrative
- **tones:** melancholic, heroic, whimsical
- **refs:** Ōkami (2006), Valkyria Chronicles (2008†), Ni no Kuni: Wrath of the White Witch (2011†), Sea of Thieves (2018†, water and skies)
- **neighbours:** `toon-cel`: clean flat bands; `ink-line-3d`: line, not wash; `hand-painted-3d`: paint in each asset, not the frame; `sumi-e` and `watercolour`: 2D versions
- **axes:** technique painted-3d · key bright · lineshade soft-painted · temperature warm · post paper
- **route:** `code-3d` · 3d · painted objects under a post stack: the filter does not replace per-object painting (one post pass over plain meshes reads as a filter over primitives). Each material carries painted detail in object space (ink rings and dry-brush streaks on bamboo, rock planes and cracks, moss that breaks at the top edge, brush-dab noise), the ink line swells with silhouette and nearness with a few solid ink masses, and reserved accents stay out of the wash (masked in the post pass or drawn after it). Then the post stack (E2): normal and depth passes, Sobel edges with noise-wobbled sampling, a Kuwahara filter for gouache, paper grain overlay, edge darkening. Simple to mid-poly models are fine once their materials are painted
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d painted materials under the post stack; 3d-models repainted through the same stack
- **defaults:** fidelity full resolution · dither none · outline brushy variable width, swelling with nearness · shading wash and stroke painted into each material, then the frame wash · palette paper-white base, selective colour kept out of the wash · light soft, painted
- **prompt:** A third-person 3D game frame that looks like a living ink-and-wash painting: rice-paper texture over the whole image, variable-width brush outlines, soft grey and colour washes bleeding at the edges, a paper-white base with selective colour, brush-stroke shadows, a painted sky, a wolf running through a misty village.
- **avoid:** flat cel shading, clean vector, photoreal, glossy 3D render, oil painting portrait, studio names
- **sample:** Third-person: the traveller and a white creature-guide on a brushed path to an ink gate, lantern as a red wash. Must show: frame-wide paper grain, brush outlines, wash bleeding.
- **confidence:** medium

### `hand-painted-3d` · Hand-Painted 3D
- **aka:** hand-painted textures, painted MMO look, diffuse-only painted
- **look:** Chunky low-to-mid-poly models whose light, shadow, wear and colour are painted straight into their textures.
- **feel:** heroic, warm, storybook-fantasy
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** strong silhouettes and shape language; highlights painted on top edges, dark crevices, top-to-bottom gradients in every texture; saturated warm-against-cool colour; oversized chunky props (huge shoulders, hands, bevels); 256-1024 px tiled textures; little specular, little or no normal mapping
- **cameras:** chase, iso, birds-eye
- **genres:** mmo, moba, arpg, rpg
- **tones:** heroic, whimsical
- **refs:** World of Warcraft (2004), Torchlight (2009†), League of Legends (2009), Dota 2 (2013†), WildStar (2014†)
- **neighbours:** `stylized-pbr`: light computed, materials react; `painterly-3d`: frame-wide effect; `toon-cel`: hard bands, outlines
- **axes:** technique painted-3d · key mid · lineshade soft-painted · temperature split · post none
- **route:** `mixed` · 3d · `MeshBasicMaterial` or Lambert with painted maps (so engine light does not double the painted light); the textures are the look (E4): image-generated hand-painted textures on decimated models, or service models re-textured with a hand-painted prompt
- **needs:** `3d-models`, `image-gen`
- **cook-off:** 3d-models + imagegen hand-painted textures; code-3d primitives + imagegen textures
- **defaults:** fidelity full resolution, 256-1024 px textures · dither none · outline none · shading painted into diffuse · palette saturated, warm vs cool · light mostly painted, simple real-time key
- **prompt:** A third-person 3D fantasy game frame with hand-painted textures: chunky stylised models with oversized shapes, light and shadow painted directly into the textures (bright top edges, dark crevices), warm saturated colours against cool shadows, minimal specular shine, a timber-and-stone village under a warm sky.
- **avoid:** PBR, realistic, photogrammetry, cel shaded, outlines, watercolour, game names
- **sample:** Third-person: a chunky armoured traveller with a big painted lantern before a fat-stoned gate, the creature a horned beast. Must show: painted-in light, chunky proportions, warm/cool.
- **confidence:** medium

### `stylized-pbr` · Animated-Film 3D
- **aka:** stylized PBR, CG animated-film look, hero-shooter style
- **search:** Pixar-like
- **look:** Physically based light and materials on exaggerated, appealing shapes with clean simplified surfaces: an animated feature rendered live.
- **feel:** appealing, polished, heroic
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** PBR materials with simplified roughness (big clean areas, big painted edge wear); soft global light and ambient occlusion; warm key, cool fill; skin with a scattered look; big eyes, big hands, chunky forms; saturated harmonised palette; bevelled edges catching highlights; no outlines; squash-and-stretch animation
- **cameras:** chase, ots, first-person
- **genres:** fps, adventure, platformer, party
- **tones:** heroic, whimsical
- **refs:** Overwatch (2016), Fortnite (2017†), Sea of Thieves (2018†), It Takes Two (2021†), Ratchet & Clank: Rift Apart (2021†)
- **neighbours:** `hand-painted-3d`: light painted in; `toy-plastic`: one glossy material, simpler shapes; `toon-cel`: bands and lines; `grounded-real`: realistic proportions
- **axes:** technique pbr-3d · key bright · lineshade lit-smooth · temperature warm · post bloom
- **route:** `3d-models` · 3d · Three.js `MeshStandardMaterial`/`MeshPhysicalMaterial`, PMREM environment, ACES tone mapping, AO and bloom; the look needs appealing PBR models: the most direct fit for generated models, though appeal and rigging still need work
- **needs:** `3d-models`
- **cook-off:** 3d-models (rigged); code-3d primitives (props only)
- **defaults:** fidelity full resolution, AA, ACES · dither none · outline none · shading PBR, soft GI and AO · palette saturated, harmonised · light warm key, cool fill, moderate bloom
- **prompt:** A third-person 3D game frame with the look of an animated feature film: appealing characters with exaggerated proportions, physically based materials with clean simplified surfaces, soft global illumination and ambient occlusion, warm key light and cool fill, saturated harmonious colours, bevelled edges catching the light.
- **avoid:** photorealistic, gritty, skin pores, cel shaded, outlines, flat colours, clay, studio names
- **sample:** Third-person: a big-eyed traveller with a chunky brass lantern at a friendly-scary gate, the creature a round-bodied beast, golden-hour light. Must show: PBR materials, GI softness, exaggerated appeal.
- **confidence:** medium

### `material-3d` · Material World 3D
- **aka:** craft-material 3D, handmade 3D, tactile 3D
- **look:** A 3D world that pretends to be made of one physical material: glossy toy plastic, hand-pinched clay or folded paper.
- **feel:** tactile, charming, inventive
- **tree:** parent — · sub-styles `toy-plastic`, `claymation`, `papercraft-3d`
- **tier:** core
- **tells:** one dominant material across characters and world; the material's own tells carry the look (gloss and seams, fingerprints and lumps, cut edges and folds), and they show on every object, the ground included; soft studio light with contact shadows; a small-set or toy-box sense of scale, often with a slightly shallow depth of field; the sub-style is the material
- **cameras:** chase, side-3d, birds-eye
- **genres:** platformer, party, adventure, puzzle
- **tones:** whimsical, cute, cozy
- **refs:** Tearaway (2013), Fall Guys (2020), Astro Bot (2024†), Harold Halibut (2024)
- **neighbours:** `stylized-pbr`: many materials, polished; `cozy-3d`: soft pastel, no material conceit; `paper-cutout`: 2D paper layers
- **axes:** technique craft · key bright · lineshade lit-smooth · temperature warm · post dof
- **route:** `code-3d` · 3d · one material system per game (clear-coat plastic, a fingerprint-normal clay, a paper-fibre normal with white edges) on primitives, soft shadows and a slight depth of field; see each sub-style
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d material on primitives; 3d-models with the material applied
- **defaults:** fidelity full resolution, slight DOF · dither none · outline none (white cut edges for paper) · shading soft studio on the material · palette bright craft colours · light soft key, contact shadows
- **prompt:** A third-person 3D game frame where the whole world looks like a handmade miniature set made of one tactile physical material, soft studio lighting with contact shadows, a slightly shallow depth of field, bright friendly colours, a toy-box sense of scale.
- **avoid:** photoreal, gritty, cel shaded, outlines, mixed realistic materials
- **sample:** Third-person: the traveller and the gate built from one craft material (shown here in toy plastic), the creature of the same material, soft studio light. Must show: one material everywhere, contact shadows, small-set scale.
- **confidence:** medium; a new group over three entries; its sample must pick one material

### `toy-plastic` · Toy Box
- **aka:** chunky toy, vinyl figure look, plastic toy, jelly-bean style
- **look:** Rounded chunky shapes in candy-coloured glossy plastic, as if the world were a set of designer toys.
- **feel:** silly, bouncy, bright
- **tree:** parent `material-3d` · sub-styles —
- **tier:** sub
- **tells:** primitive-based forms (capsules, spheres, rounded boxes, big bevels); very saturated candy pastels; glossy clear-coat or satin plastic with broad soft speculars; bright even light, soft contact shadows; solid colours with no printed grain, made rich by the plastic itself (mould seams, bevels, pegs, screw caps, stickers, rubbed edges, translucent parts); a crowded toy-box set with small parts in every corner; toy scale cues (seams, pegs); physics wobble; sometimes shallow depth of field
- **cameras:** chase, birds-eye
- **genres:** party, platformer, arcade
- **tones:** cute, whimsical
- **refs:** Fall Guys (2020), Astro's Playroom (2020†), The Legend of Zelda: Link's Awakening (2019†, toy diorama), Astro Bot (2024†)
- **neighbours:** `stylized-pbr`: many materials; `claymation`: matte, fingerprints; `cozy-3d`: matte, lower saturation
- **axes:** technique pbr-3d · key bright · lineshade lit-smooth · temperature warm · post dof
- **route:** `code-3d` · 3d · Three.js capsules, spheres, rounded boxes, `MeshPhysicalMaterial` with clearcoat, `RoomEnvironment` reflections, soft shadows, spring wobble (E1); the finish is in seams, bevels, decals, a second gloss level per object and clutter, so give those the time a texture would take; generated models fit when prompted toy-like and kept simple
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d primitives; 3d-models kept low-detail
- **defaults:** fidelity full resolution, AA · dither none · outline none · shading glossy clear-coat PBR · palette candy pastel, saturated · light bright even studio, contact shadows
- **prompt:** A third-person 3D party game frame where everything looks like glossy designer vinyl toys: rounded chunky bean-shaped characters, candy-coloured shiny plastic with soft broad highlights, rounded obstacles with mould seams, pegs and stickers, a crowded toy-box set, bright even studio lighting, soft contact shadows, a slightly shallow depth of field.
- **avoid:** clay, fingerprints, realistic, detailed textures, gritty, cel shading, game names
- **sample:** Third-person: a jelly-bean traveller holding a toy lantern bouncing across spinning pegs to a toy gate, the creature a squishy plastic blob. Must show: glossy plastic, candy colours, rounded forms.
- **confidence:** medium

### `claymation` · Clay World
- **aka:** claymation, plasticine, stop-motion look, clay style
- **look:** Everything looks hand-sculpted from clay: matte, soft, slightly lumpy, with fingerprints and tool marks and choppy stop-motion.
- **feel:** handmade, quirky, warm
- **tree:** parent `material-3d` · sub-styles `clay-captured`
- **tier:** sub
- **tells:** matte waxy surface with a soft sheen; fingerprints, smudges and tool marks; rounded uneven pinched forms; saturated but earthy palette; soft studio light with contact shadows (a small-set feel); shallow depth of field; stepped animation at about 12 fps with boiling surfaces, or smooth capture on clay-looking puppets
- **cameras:** side-3d, fixed, chase
- **genres:** adventure, point-and-click, platformer, fighting
- **tones:** whimsical, cozy, eerie
- **refs:** ClayFighter (1993†), The Neverhood (1996, pre-rendered), Armikrog (2015), Kirby and the Rainbow Curse (2015†), Harold Halibut (2024)
- **neighbours:** `toy-plastic`: glossy, manufactured; `stylized-pbr`: polished forms; `papercraft-3d`: thin sheets; `clay-captured`: photographed real clay
- **axes:** technique craft · key mid · lineshade lit-smooth · temperature warm · post dof
- **route:** `code-3d` · 3d · rough `MeshStandardMaterial` with a procedural fingerprint normal map, small vertex noise, a clay matcap, animation sampled at 12 fps, depth of field (E2); convincing heroes need sculpted or scanned assets (E4); generated models prompted "clay" give usable props
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d clay shader on primitives; 3d-models + clay shader
- **defaults:** fidelity full resolution, shallow DOF · dither none · outline none · shading matte clay, soft studio · palette earthy saturated · light soft key, contact shadows
- **prompt:** A side-on 3D adventure game frame where everything is handmade plasticine claymation: matte slightly waxy clay with fingerprints and sculpting tool marks, lumpy hand-pinched characters, a miniature set with soft studio lighting and contact shadows, a shallow depth of field, earthy saturated colours.
- **avoid:** glossy plastic, vinyl toy, smooth CGI, cel shaded, studio names
- **sample:** Side-on: a clay traveller with a lumpy clay lantern at a clay-brick gate, the creature a googly-eyed clay blob, thumbprints visible. Must show: fingerprints, matte clay, small-set light, DOF.
- **confidence:** medium

### `clay-captured` · Photographed Clay
- **aka:** claymation sprites, stop-motion captured, handmade-model capture
- **look:** Real clay models photographed frame by frame and used as sprites, with real fingerprints, lumpy motion and odd colours.
- **feel:** surreal, tactile, strange
- **tree:** parent `claymation` · sub-styles —
- **tier:** sub
- **tells:** photographed real material and lighting baked into sprites; visible fingerprints and seams; low frame rate; saturated non-naturalistic palettes; low-res capture
- **cameras:** side, fixed
- **genres:** rpg, adventure, point-and-click
- **tones:** eerie, whimsical
- **refs:** The Neverhood (1996), Hylics (2015†), Hylics 2 (2020†)
- **neighbours:** `claymation`: shader-made clay; `prerendered-cg`: CG renders; `fmv`: live actors
- **axes:** technique captured · key mid · lineshade lit-smooth · temperature varies · post none
- **route:** `mixed` · 2d · display is trivial (sprite sheets in Phaser); the cost is capture: the creator photographs clay on green screen, code keys, trims and packs; image-generated clay frames do not hold together frame to frame
- **needs:** none · optional: image-gen (stills only); a camera and clay
- **cook-off:** photographed frames + code keying; clay shader 3D baked to sprites
- **defaults:** fidelity low-res capture, sprite sheets · dither none · outline none · shading photographic · palette saturated, surreal · light photographic, baked
- **prompt:** A surreal role-playing game battle screen made of photographed clay figures: lumpy plasticine creatures with visible fingerprints and seams, photographic lighting, saturated strange colours, low-resolution stop-motion stills on a flat painted backdrop, a simple menu box.
- **avoid:** 3D render, smooth, vinyl toy, plastic, studio names
- **sample:** Side-on battle: a clay traveller with a clay lantern facing a lumpy clay creature at a clay gate, a battle menu. Must show: photo-real clay texture, fingerprints, sprite staging.
- **confidence:** medium

### `papercraft-3d` · Paper World 3D
- **aka:** papercraft, craft-material 3D, folded paper world, cardboard craft
- **look:** A 3D world of folded, layered, cut and creased paper and card, with paper grain, white cut edges and folds.
- **feel:** crafty, cheerful, inventive
- **tree:** parent `material-3d` · sub-styles —
- **tier:** sub
- **tells:** thin sheets and shells with white cut edges; paper fibre and card grain; folds and creases as sharp normal changes; layered cut-outs; soft shadows between layers; printed flat patterns; curling and bending; tabs and glue; confetti and paper particles; flat-paper or folded-volume characters
- **cameras:** chase, side-3d
- **genres:** platformer, rpg, puzzle
- **tones:** whimsical, cozy
- **refs:** LittleBigPlanet (2008†, craft cousin), Tearaway (2013), Paper Mario: Color Splash (2016), Paper Mario: The Origami King (2020)
- **neighbours:** `low-poly`: solid and clean (papercraft is not just low polygon); `paper-cutout`: 2D layers; `standees-3d`: flat standees in a 3D world; `claymation`: soft solid volume
- **axes:** technique craft · key bright · lineshade lit-smooth · temperature warm · post none
- **route:** `code-3d` · 3d · planes and shapes with `alphaTest`, thin extrusions, a procedural paper-fibre normal map, white edge strips, layered planes at small offsets with soft shadows, hinged sub-meshes for folds (E2); generated models rarely give paper construction
- **needs:** none
- **cook-off:** code-3d only
- **defaults:** fidelity full resolution · dither none · outline white cut edges · shading soft studio on paper · palette bright craft colours · light soft, shows thickness
- **prompt:** A third-person 3D game frame of a world made of folded paper and cardboard: visible white cut edges, paper fibre texture, sharp creases and folds, layered paper cut-outs with soft shadows between layers, printed flat patterns, confetti in the air, bright craft colours, soft studio light.
- **avoid:** low poly, clay, plastic, realistic, pixel, origami (alone)
- **sample:** Third-person: a folded-paper traveller with a paper-lantern on a cardboard path to a folded gate that pops up, the creature a crumpled-paper beast. Must show: cut edges, folds, fibre, layers.
- **confidence:** medium

### `cozy-3d` · Cozy 3D
- **aka:** cozy pastel 3D, wholesome 3D, soft island village
- **look:** Soft rounded small worlds in pastel colours with gentle light, chunky cute characters and slow friendly motion.
- **feel:** cozy, gentle, cute
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** pastel and warm palette (mint, peach, butter yellow, sky blue); rounded soft-edged shapes; chibi characters; soft diffuse low-contrast light, mild bloom; fabric, wood and knit textures seen up close, and lived-in clutter on every surface (mugs, plants, rugs, washing, lit windows); a curved horizon or contained island; gentle day-night grading; bobbing squashy motion; foliage as soft blobs
- **cameras:** chase, birds-eye, iso
- **genres:** life-sim, farming, city-builder, exploration
- **tones:** cozy, cute
- **refs:** Slime Rancher (2017†), A Short Hike (2019†), Animal Crossing: New Horizons (2020), Townscaper (2021†), Tiny Glade (2024†)
- **neighbours:** `toy-plastic`: glossy candy; `stylized-pbr`: higher contrast, more materials; `cozy-flat`: the 2D version
- **axes:** technique toon-3d · key bright · lineshade soft-painted · temperature warm · post bloom
- **route:** `code-3d` · 3d · soft hemisphere light + low sun, pastel Lambert or Toon with a soft 3-step ramp, a vertex-shader world bend for the rolling horizon, mild bloom; chibi characters from primitives or generated "chibi, rounded, pastel" models simplified
- **needs:** none · optional: 3d-models (characters)
- **cook-off:** code-3d primitives; 3d-models simplified
- **defaults:** fidelity full resolution, AA · dither none · outline none · shading soft 3-step ramp · palette pastel mint, peach, butter, sky · light soft diffuse, mild bloom
- **prompt:** A cozy 3D life-sim game frame from a high third-person camera: a small island village with soft rounded shapes, pastel mint, peach and butter-yellow colours, a chunky cute character, gentle diffuse light with soft shadows, a curved horizon, blob-shaped trees, flower beds, washing lines, lit windows and small everyday objects, mild bloom, wholesome and calm.
- **avoid:** dark, gritty, high contrast, neon, realistic, glossy plastic, game names
- **sample:** High third-person: a chibi traveller with a little lantern on a flower path to a garden gate, the creature a round fluffy critter, the horizon curving away. Must show: pastel palette, rounded forms, soft light, curved world.
- **confidence:** medium
