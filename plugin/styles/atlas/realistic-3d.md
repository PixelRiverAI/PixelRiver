# Realistic 3D family

The realistic end of 3D splits less by technology (almost everything is PBR plus scanned or scan-like materials) than
by art direction over that base: neutral photoreal, graded semi-realism, desaturated military, recorded-footage
optics, fidelity-controlled dark fantasy and close low-key horror. Five dials tell them apart: fidelity (full,
controlled, degraded), grade (neutral, painted, desaturated, low-key), camera optics (cinematic lens, bodycam, fixed),
subject (contemporary, historical, mythic) and asset method (hand, library, scan, splat).

**Browser reality.** glTF PBR + PMREM image-based lighting + ACES tone mapping + a post stack (AO, bloom, fog, grade)
reaches convincing grounded realism in small scenes. Full AAA photoreal (ray-traced light, dense photogrammetry,
multi-GB textures) does not fit. Feasibility, easiest first: `bodycam`, `horror-real`, `dark-fantasy` (darkness, fog
and composition hide the budget), then `grounded-real` (small scenes), then `photoreal` (small vignettes, or Gaussian
splats via Spark or three.js r186 with proxy collision). Baked lightmaps are the cheapest static realism in WebGL.
Every style here needs 3D models from a service (or a library) for anything beyond primitives.

**Homed elsewhere:** realistic subjects with late-1990s hardware limits (`ps1-horror`, stylized-3d.md: the most
browser-friendly "realistic" look). **A method, not a look:**
photogrammetry and scan-based assets are how `photoreal` and `military-gritty` get their surfaces; Gaussian-splat
capture is a route note under `photoreal`. † marks unverified years or examples.

---

### `photoreal` · Photoreal
- **aka:** photorealistic, next-gen realism, physically based realism, scanned realism
- **look:** Physically based materials, scanned surfaces and physically motivated light aimed at frames that could pass for photographs.
- **feel:** immersive, convincing, weighty
- **tree:** parent — · sub-styles `military-gritty`, `bodycam`
- **tier:** core
- **tells:** materials respond correctly to light (roughness, metalness); scanned non-repeating detail at close range (rock, bark, debris, worn objects); captured faces and bodies; extreme detail in eyes and teeth; volumetric fog; soft area shadows; HDR with filmic tone mapping
- **cameras:** first-person, ots
- **genres:** fps, adventure, horror, racing, sports
- **tones:** gritty, grim, heroic
- **refs:** The Vanishing of Ethan Carter (2014), Star Wars Battlefront (2015†), Resident Evil 7 (2017†), Call of Duty: Modern Warfare (2019†), The Last of Us Part II (2020†)
- **neighbours:** `grounded-real`: same tech, graded and composed for mood; `military-gritty`: desaturated war-film grade; `stylized-pbr`: exaggerated shapes
- **axes:** technique pbr-3d · key mid · lineshade lit-smooth · temperature neutral · post dof
- **route:** `3d-models` · 3d · glTF PBR in Three.js `MeshStandardMaterial`/`MeshPhysicalMaterial` or Babylon `PBRMaterial`, PMREM-prefiltered HDR environments, ACES and an OutputPass, AO; practical ceiling is a small, carefully lit interior or vignette; captured locations can ship as Gaussian splats (Spark, three.js r186 WebGPU) with proxy collision and baked lighting
- **needs:** `3d-models` · optional: image-gen (textures, decals)
- **cook-off:** 3d-models (props) + library scans; Gaussian-splat capture + proxy meshes
- **defaults:** fidelity full resolution, PBR, ACES · dither none · outline none · shading physically based · palette natural, neutral grade · light HDRI + one sun or key, soft area shadows
- **prompt:** In-engine first-person gameplay screenshot of a realistic game: physically based materials, scanned real-world surface detail on weathered stone, wood and metal, soft natural overcast light with an HDR environment, subtle volumetric haze, filmic tone mapping, a small unobtrusive HUD.
- **avoid:** photograph (alone), DSLR photo, concept art, digital painting, product render, hyper-detailed 8k, stylized, cel-shaded, engine brand names
- **sample:** First person: a weathered stone gate at dawn, the traveller's gloved hand holding an old brass lantern, the creature half-seen in the trees, tiny ammo-style counter. Must show: PBR materials, scanned grime, natural light, game framing.
- **confidence:** medium; the browser ceiling is inference

### `grounded-real` · Grounded Realism
- **aka:** grounded semi-realism, art-directed realism, naturalistic
- **look:** Realistic people, materials and physics, but light, colour and composition art-directed like landscape painting or film.
- **feel:** emotional, grounded, beautiful
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** adherence to real-world physical properties; mostly overcast or golden-hour skies; ambient light and atmospheric fog doing much of the work; light used to lead the eye (taking load off waypoints); warm-against-cool split grading; composed vistas; readable silhouettes against haze
- **cameras:** ots, chase, first-person
- **genres:** adventure, survival, narrative
- **tones:** melancholic, gritty, heroic
- **refs:** Red Dead Redemption 2 (2018†), God of War (2018†), The Last of Us Part II (2020†), Ghost of Tsushima (2020†)
- **neighbours:** `photoreal`: physical accuracy as the goal; `dark-fantasy`: mythic, fidelity played down on purpose
- **axes:** technique pbr-3d · key mid · lineshade lit-smooth · temperature split · post fog
- **route:** `3d-models` · 3d · PBR materials, one strong directional sun, HDRI ambient through PMREM, height or exponential fog, bloom, a colour-grade LUT, SSAO; overcast light forgives low shadow resolution; keep scenes to a valley or a few streets with impostor trees far away
- **needs:** `3d-models`
- **cook-off:** 3d-models + code-3d light and grade
- **defaults:** fidelity full resolution, PBR, LUT grade · dither none · outline none · shading physically based · palette muted naturalistic, warm/cool split · light golden hour or overcast, atmospheric haze
- **prompt:** Third-person over-the-shoulder gameplay screenshot of a grounded realistic game: a lone traveller on horseback in a wide valley, realistic proportions and materials, soft golden-hour light with long shadows, atmospheric haze layering the distant hills like a landscape painting, a muted naturalistic palette graded warm in the light and cool in the shadows, a minimal HUD.
- **avoid:** photoreal 8k, fantasy, glowing, neon, stylized, skin-pore close-up, letterbox
- **sample:** Over the shoulder at golden hour: the traveller lifting a lantern as dusk falls at a ruined frontier gate, the creature as a wolf in the haze. Must show: realistic materials, painterly grade, haze, readable silhouette.
- **confidence:** medium; the painter influences come from a secondary source

### `military-gritty` · War-Film Grit
- **aka:** cinematic desaturated military realism, gritty military, war-film grade
- **look:** Scanned modern or historical warzones graded toward desaturated, contrasty war-film imagery with smoke, dust and shafts of light.
- **feel:** tense, visceral, heavy
- **tree:** parent `photoreal` · sub-styles —
- **tier:** sub
- **tells:** scanned debris, wrecked vehicles, tyres, sandbags; volumetric light through smoke; desaturated olive, khaki and concrete with teal shadows and warm highlights [grade inferred]; film grain, lens dirt; muzzle-flash bloom; weapon-forward first-person framing; night-vision or thermal variants
- **cameras:** first-person
- **genres:** fps
- **tones:** gritty, grim
- **refs:** Star Wars Battlefront (2015†, same scan pipeline), Call of Duty: Modern Warfare (2019†), Escape from Tarkov (†), Ready or Not (†)
- **neighbours:** `bodycam`: cheap wearable-camera optics; `photoreal`: neutral grade
- **axes:** technique pbr-3d · key dark · lineshade lit-smooth · temperature cool · post grain
- **route:** `3d-models` · 3d · small arenas: PBR crates, walls and vehicles from a service or library, baked lightmaps for statics, a few dynamic lights, soft-particle smoke, bloom, a desaturating LUT, film grain; god rays faked with additive light-shaft cards
- **needs:** `3d-models`
- **cook-off:** 3d-models + code-3d grade
- **defaults:** fidelity full resolution, PBR · dither none · outline none · shading physically based · palette desaturated olive, khaki, concrete · light smoky shafts, muzzle flash, teal/orange grade
- **prompt:** First-person military shooter gameplay screenshot: a weapon held in the lower right, a rubble-strewn concrete street with sandbags and a burnt-out car, dust and smoke with sunlight shafting through, a desaturated olive and grey palette with teal shadows and warm highlights, subtle film grain, a compact HUD.
- **avoid:** colourful, heroic fantasy armour, sci-fi neon, clean, stylized, anime, real operations or real atrocities
- **sample:** First person: a shelled checkpoint gate in smoke, the traveller's lantern clipped to a rifle, the creature as a shape in the dust. Must show: desaturated grade, smoke shafts, weapon framing.
- **confidence:** medium; the grade description is inference

### `bodycam` · Found Footage
- **aka:** bodycam realism, recorded-footage realism, camcorder realism
- **look:** Realistic 3D seen through the optics and glitches of a wearable or handheld camera, so it reads as recorded video.
- **feel:** raw, nervous, voyeuristic
- **tree:** parent `photoreal` · sub-styles —
- **tier:** sub
- **tells:** wide fisheye field of view; chest-height viewpoint; weapon or hands low and off-centre; exposure pumping; motion blur and rolling-shutter smear; sensor noise in low light; compression blocking; a timestamp overlay; vignette and lens falloff
- **cameras:** first-person
- **genres:** fps, horror
- **tones:** gritty, eerie
- **refs:** Unrecord (announced, no date), Bodycam (2024†, early access)
- **neighbours:** `military-gritty`: clean cinematic lens; `ps1-horror`: degrades the geometry, not the camera; `fmv`: actually recorded
- **axes:** technique pbr-3d · key dark · lineshade lit-smooth · temperature neutral · post lens
- **route:** `3d-models` · 3d · the camera stack is very browser-friendly and hides missing fidelity: barrel distortion, vignette, chromatic aberration, noise, slight blur and a timestamp over a modest PBR scene; one flashlight and dark interiors keep model demands low
- **needs:** `3d-models` · optional: none for primitive interiors under heavy optics
- **cook-off:** 3d-models + code-3d camera stack; code-3d primitives + camera stack
- **defaults:** fidelity modest PBR under heavy camera post · dither none · outline none · shading physically based · palette sensor-neutral, crushed blacks · light one flashlight, exposure pumping
- **prompt:** First-person frame that looks like police body-camera footage: a chest-mounted wide fisheye view of a dim corridor, hands holding a flashlight low in the frame, motion blur, low-light sensor noise, compression artefacts, vignette and lens distortion at the edges, a white timestamp in the corner, no game HUD.
- **avoid:** film still, depth of field bokeh, studio lighting, sharp 8k, crosshair HUD, letterbox
- **sample:** First person through the bodycam: approaching the gate at night with a flashlight, the creature lit for a frame, timestamp "03:12:44". Must show: fisheye, noise, compression, timestamp.
- **confidence:** low; the reference game has no release

### `dark-fantasy` · Dark Fantasy Realism
- **aka:** dark fantasy painterly realism, controlled-fidelity realism
- **search:** soulslike look
- **look:** Realistically rendered but deliberately restrained mythic worlds, composed like fantasy illustration, with colossal silhouettes, mist and decay.
- **feel:** awe-struck, grim, lonely
- **tree:** parent — · sub-styles `horror-real`
- **tier:** core
- **tells:** fidelity tuned so imagination stays engaged; production concentrated on composed viewpoints; giant architecture and creatures dwarfing the player; golden or sickly sky tints; heavy mist and atmospheric perspective; worn stone and rusted armour; restrained saturation with one glowing focal element
- **cameras:** chase, ots
- **genres:** arpg, adventure
- **tones:** grim, heroic, melancholic
- **refs:** Bloodborne (2015†), Dark Souls III (2016†), Elden Ring (2022†), Elden Ring Nightreign (2025†)
- **neighbours:** `grounded-real`: plausible real world; `horror-real`: close and claustrophobic; `hand-painted-3d`: painted textures, not PBR
- **axes:** technique pbr-3d · key dark · lineshade lit-smooth · temperature warm · post fog
- **route:** `3d-models` · 3d · suited to the browser because it rewards composition over texel density: modular ruins from a service or kitbashed from stock parts, strong exponential height fog, a warm sky HDRI, impostor silhouettes far away, bloom on one focal light, depth of field on vistas; spend the budget on a few composed viewpoints
- **needs:** `3d-models`
- **cook-off:** 3d-models (modular ruins) + code-3d fog and grade
- **defaults:** fidelity controlled, composed viewpoints · dither none · outline none · shading physically based · palette restrained, golden or sickly tint · light one glowing focal light, heavy mist
- **prompt:** Third-person dark fantasy action game screenshot: a lone armoured knight small in the frame before a colossal ruined cathedral, golden mist and deep atmospheric perspective, weathered stone and rusted plate armour, restrained colour with one glowing golden tree on the horizon as the focal light, composed like a fantasy illustration, a minimal health and stamina HUD.
- **avoid:** painting, oil painting, bright high fantasy, anime, cel-shaded, cute, glossy, neon
- **sample:** Third-person, wide: the tiny traveller with a lantern before a colossal gate in golden mist, the creature a towering silhouette. Must show: tiny player, colossal scale, mist layers, one focal light.
- **confidence:** medium

### `horror-real` · Horror Realism
- **aka:** survival-horror realism, close realism, gross realism
- **look:** Close, claustrophobic, low-key realistic rendering where wet, decaying surfaces and darkness carry the dread.
- **feel:** dreadful, oppressive, visceral
- **tree:** parent `dark-fantasy` · sub-styles —
- **tier:** sub
- **tells:** lighting is the core: a flashlight cone as the main light, deep blacks; scanned grime and decay; wet specular sheen, mould and rot; uncanny human detail; narrow corridors; film grain, chromatic aberration; dust in light shafts
- **cameras:** first-person, ots, fixed
- **genres:** horror
- **tones:** eerie, grim
- **refs:** Resident Evil 7 (2017†), Resident Evil 2 remake (2019†), Resident Evil Village (2021†), Silent Hill 2 remake (2024†)
- **neighbours:** `ps1-horror`: same genre, opposite fidelity (hides instead of shows); `photoreal`: neutral, well lit; `dark-fantasy`: dread by scale
- **axes:** technique pbr-3d · key dark · lineshade lit-smooth · temperature cool · post grain
- **route:** `3d-models` · 3d · darkness is the browser's ally: one shadow-casting spotlight with a cookie texture, small interiors, a few high-quality PBR hero props and grime decals, everything else in shadow; grain, vignette, chromatic aberration; few shadowed lights
- **needs:** `3d-models` · optional: image-gen (decals)
- **cook-off:** 3d-models + code-3d flashlight and post
- **defaults:** fidelity small interiors, hero props · dither none · outline none · shading physically based, wet speculars · palette desaturated, sickly · light one flashlight cone, deep blacks
- **prompt:** First-person survival horror gameplay screenshot: a flashlight beam cutting through a rotting farmhouse hallway, wet grime and mould on peeling walls, deep black shadows, dust in the light, low-key realistic rendering, film grain and slight chromatic aberration, a minimal HUD.
- **avoid:** bright, clean, wide vista, cartoon, low poly, explicit gore terms
- **sample:** First person: the flashlight-lantern on a mouldy gatehouse door, the creature's wet hand at the frame edge. Must show: one light source, wet decay, deep blacks, grain.
- **confidence:** medium
