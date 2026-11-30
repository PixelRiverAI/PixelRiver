# Hybrid family (2D and 3D mixed)

Looks that mix 2D and 3D. Three questions tell every entry apart: which layer is 2D (characters, world, or both), when
the 2D is made (hand-drawn, offline render, real-time post, physical capture), and the projection (perspective,
orthographic, side-on, fixed cuts). Engine fit: Phaser for the offline-render families (sprite sheets, parallax,
sprite scaling, video); Three.js or Babylon for the real-time families (pixel dioramas, standees, pixelated 3D, fixed-camera
backgrounds).

The recurring risk is pixel shimmer: keep whole-number texel-to-screen ratios, nearest filtering and, for real-time
pixelation, a texel-snapped camera.

**Homed elsewhere:** 1-bit dithered 3D (`one-bit-3d`, pixel.md); billboard sprites in first-person 3D (`retro-fps`,
stylized-3d.md); photographed clay sprites (`clay-captured`, stylized-3d.md); paper worlds (`papercraft-3d`,
stylized-3d.md); 3D-as-2D anime (`anime-2d-faithful`, stylized-3d.md). **Cameras, not styles:** isometric 3D and the
2.5D side-scroller are cameras (`iso`, `side-3d`) over any 3D style. **Methods, not looks:** 3D models baked to tiny
pixel frames (the Dead Cells method, under `lit-pixel`), 3D-rendered characters over painted 2D (under
`luminous-painted` and `inked-painterly`), layered 2D planes in a 3D camera (multiplane): see choosing.md § Methods.
† marks unverified years or examples.

---

### `pixel-diorama` · Pixel Diorama
- **aka:** 2D-HD, pixel diorama, 2.5D sprite diorama
- **search:** HD-2D
- **look:** 16-bit-style pixel sprites standing in a fully 3D, lit, miniature-looking world with soft focus at the top and bottom.
- **feel:** nostalgic, grand, storybook
- **tree:** parent — · sub-styles `sprites-on-polygons`
- **tier:** core
- **tells:** pixel character sprites as flat billboards (~32-64 px tall) that stay crisp; 3D environments with pixel-art-like textures; point lights so characters cast shadows; tilt-shift and depth-of-field blur bands, bloom, volumetric light, fog, particles; a perspective camera looking down at a fixed pitch with slow pans; the geometry, light and blur are not on a pixel grid
- **cameras:** birds-eye, chase
- **genres:** jrpg, tactics
- **tones:** nostalgic, heroic, cozy
- **refs:** Octopath Traveler (2018), Triangle Strategy (2022†), Live A Live remake (2022†), Dragon Quest III HD-2D Remake (2024), Eiyuden Chronicle: Hundred Heroes (2024)
- **neighbours:** `sprites-on-polygons`: no modern light or post; `pixel-3d`: everything is 3D then pixelated; `lit-pixel`: a 2D world lit live; `standees-3d`: illustrated, not pixel
- **axes:** technique sprite-3d · key mid · lineshade outline-banded · temperature warm · post dof
- **route:** `mixed` · hybrid · characters as code-drawn pixel sprite sheets on camera-facing quads with `NearestFilter` and `alphaTest`, a `customDepthMaterial` so they cast shaped shadows; low-poly environments with small pixel textures; point lights; a screen-y tilt-shift pass (cheaper and truer than full DOF), bloom, light-shaft cards; Three.js or Babylon (Phaser cannot do the 3D world)
- **needs:** none · optional: 3d-models (environment pieces), image-gen (textures)
- **cook-off:** code-pixel sprites + code-3d world; code-pixel sprites + 3d-models re-textured with pixel textures
- **defaults:** fidelity full-res 3D, sprites at an integer 3-4x texel ratio · dither light (sprites only) · outline sprite selout · shading sprites banded, world lit · palette 16-bit ramps on sprites, warm world · light point lights, bloom, tilt-shift
- **prompt:** A JRPG gameplay frame where crisp 16-bit-style pixel-art character sprites stand in a fully 3D miniature town: pixel-textured 3D buildings, warm lantern point lights casting the sprites' shadows, tilt-shift blur at the top and bottom of the frame so the town looks like a diorama, bloom, light shafts, floating dust, a high camera looking down.
- **avoid:** flat 2D background, voxel, 3D characters, anime 3D, cel-shaded, low poly flat shading, orthographic isometric, game names
- **sample:** High perspective view: the pixel traveller with a lantern on a cobbled 3D street to a lit gate, the pixel creature on a bridge, tilt-shift bands, lantern light pools. Must show: crisp pixel sprites, 3D world, sprite shadows, tilt-shift.
- **confidence:** high on the definition; the style is reported as overused by critics

### `sprites-on-polygons` · Sprite Tactics Map
- **aka:** 2D sprites on 3D polygon maps, sprite-on-polygon
- **search:** proto-HD-2D
- **look:** Small pixel sprites standing on low-poly rotatable 3D terrain, with flat light and no post effects.
- **feel:** tactical, retro, crunchy
- **tree:** parent `pixel-diorama` · sub-styles —
- **tier:** sub
- **tells:** sprites with 4 or 8 facings swapped by camera angle; textured polygon maps with seams and warping; camera rotating in 45 or 90 degree steps; flat light, blob shadows
- **cameras:** iso, birds-eye
- **genres:** tactics, jrpg
- **tones:** nostalgic
- **refs:** Grandia (1997†), Final Fantasy Tactics (1997†), Xenogears (1998†)
- **neighbours:** `pixel-diorama`: modern light, bloom, blur; `retro-fps`: first person
- **axes:** technique sprite-3d · key mid · lineshade outline-flat · temperature warm · post none
- **route:** `mixed` · hybrid · the Pixel Diorama recipe without post effects, plus PS1 texture settings; the sprite facing chosen from the camera yaw
- **needs:** none
- **cook-off:** code-pixel sprites + code-3d terrain
- **defaults:** fidelity low internal resolution optional · dither light · outline sprite outline · shading flat · palette 16-bit ramps · light flat, blob shadows
- **prompt:** A late-1990s tactics RPG frame: small pixel-art character sprites standing on a rotatable low-polygon 3D terrain map with low-resolution textures, a high three-quarter camera, flat lighting with round blob shadows, a grid overlay on the tiles, a unit status box.
- **avoid:** tilt-shift, bloom, HD, voxel, game names
- **sample:** High angle: a tiled hill with the gate on top, the pixel traveller and creature on grid squares, a move-range overlay. Must show: sprites on polygons, flat light, grid.
- **confidence:** medium

### `pixel-3d` · 3D Pixel Art
- **aka:** real-time pixelated 3D, low-res 3D, pixel-shader 3D, pixel-perfect 3D
- **look:** A live 3D world rendered small and blown up with hard pixels, with 1-pixel outlines and toon light, so the moving 3D world reads as pixel art.
- **feel:** cozy, crisp, wonder
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** everything visible at one pixel size; 1-pixel outlines from depth and highlights on convex edges from normals; toon light with soft shadow falloff; a reduced palette and grade; billboard grass; a camera snapped to the texel grid (then offset in screen space) so pixels do not crawl; orthographic or narrow-FOV views
- **cameras:** iso, chase, birds-eye
- **genres:** exploration, adventure, tactics, life-sim
- **tones:** cozy, whimsical, melancholic
- **refs:** A Short Hike (2019†); in-development real-time 3D pixel-art demos (†)
- **neighbours:** `pixel-diorama`: only characters are pixel art; `ps1-horror`: unstable wobble, dither, grime; `voxel`: real cubes; `hi-bit`: drawn 2D
- **axes:** technique sprite-3d · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `code-3d` · hybrid · Three.js `RenderPixelatedPass` (built-in depth and normal edges) or a small `WebGLRenderTarget` with nearest upscale; toon ramp material; texel-snapped camera with sub-pixel screen offset; integer upscale; palette LUT; primitives or generated low-poly models (pixelation hides surface noise)
- **needs:** none · optional: 3d-models
- **cook-off:** code-3d primitives; 3d-models through the pixel pass
- **defaults:** fidelity internal 640x360 (or 320x180 crunchy), integer upscale · dither none · outline 1 px depth edges + convex highlights · shading toon, 2-3 bands · palette reduced, LUT-graded · light toon sun, cloud shadows
- **prompt:** A 3D game frame rendered at a low 320x180 internal resolution and upscaled with crisp hard square pixels: a cozy island seen from a high orthographic camera, 1-pixel dark outlines on silhouettes and bright 1-pixel highlights on convex edges, toon lighting in a few bands, a reduced warm palette, billboard grass tufts, stable pixels.
- **avoid:** voxel, isometric pixel art tiles, PS1 wobble, blurry, anti-aliased, low poly flat shading, 8-bit
- **sample:** High orthographic view: the traveller climbing a trail toward a gate on a hilltop, lantern glow banded, the creature on a rock, grass tufts. Must show: one pixel size, 1-px outlines and edge highlights, toon light, 3D perspective of the world.
- **confidence:** medium; rendering details come from secondary write-ups and an independent recreation

### `standees-3d` · Paper Standees
- **aka:** paper cutout characters in a 3D world, 2D puppets in 3D, 2.5D cutout
- **look:** Flat hand-drawn or paper-like characters and props standing up in a 3D space under a mostly fixed perspective camera.
- **feel:** charming, storybook, quirky
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** flat illustrated characters as upright cards that shrink with depth; drawn or paper look with outlines; soft drop or contact shadows; a 3D or tiled ground; nearly everything a billboard except the ground (community analysis of one reference); cut-out skeletal animation; camera fixed or turning in 45-degree steps
- **cameras:** birds-eye, three-quarter
- **genres:** rpg, survival, roguelite, management
- **tones:** whimsical, grim, cute
- **refs:** Paper Mario (2000), Paper Mario: The Thousand-Year Door (2004), Don't Starve (2013†), Cult of the Lamb (2022†)
- **neighbours:** `pixel-diorama`: pixel sprites, lit diorama; `papercraft-3d`: the world itself is folded paper; `retro-fps`: first person, angle sets
- **axes:** technique sprite-3d · key mid · lineshade outline-flat · temperature warm · post none
- **route:** `mixed` · hybrid · Three.js alpha-tested quads as Y-axis billboards, a ground mesh, a perspective camera at 35-50 degrees pitch; characters as code-vector or generated art rigged as puppets; blob or alpha-depth shadows; Phaser can fake it with y-sorting and scale by depth
- **needs:** none · optional: image-gen (character art)
- **cook-off:** code-vector puppets on code-3d ground; imagegen character art + puppet rig
- **defaults:** fidelity full resolution · dither none · outline drawn outlines on standees · shading flat standees, lit ground · palette set by the chosen 2D look · light soft, contact shadows
- **prompt:** A three-quarter top-down game frame where flat hand-drawn paper cut-out characters stand upright in a 3D world: thin card-like figures with ink outlines and soft drop shadows, a 3D ground plane receding in perspective, flat props as standees, a fixed high perspective camera, cosy storybook colours.
- **avoid:** 3D character models, pixel art, orthographic isometric, cel-shaded 3D, papercraft diorama
- **sample:** High perspective: the traveller as an inked paper standee with a lantern beside a standee gate on a grassy ground plane, the creature a standee with a drop shadow. Must show: flat standees in 3D perspective, shadows, ground plane.
- **confidence:** medium; the reference pipelines are community analysis

### `prerendered` · Pre-Rendered
- **aka:** pre-rendered graphics, offline-rendered art
- **look:** Art rendered offline from 3D (or painted over renders) and shipped as images, with characters and effects composited on top.
- **feel:** rich, retro, staged
- **tree:** parent — · sub-styles `prerendered-cg`, `fixed-camera-stills`, `paintover-backdrops`
- **tier:** core
- **tells:** detail and lighting far beyond what moves live; a fixed light direction baked into every image; fixed or limited camera angles because the art is a still; a visible seam between the rendered art and whatever is drawn live; the sub-style says what is pre-rendered: the characters, the rooms, or painted-over backdrops
- **cameras:** side, iso, fixed, birds-eye
- **genres:** platformer, horror, crpg, arpg, jrpg
- **tones:** nostalgic, eerie, melancholic
- **refs:** Donkey Kong Country (1994), Resident Evil (1996†), Diablo II (2000), Disco Elysium (2019†)
- **neighbours:** `pixel-diorama`: a live 3D world; `pixel-3d`: a live camera; `luminous-painted`: painted 2D, not rendered
- **axes:** technique sprite-3d · key mid · lineshade lit-smooth · temperature warm · post none
- **route:** `mixed` · hybrid · render a 3D model or blockout (a service model, or code primitives) offline in a headless Three.js page or Blender into sheets or stills, optionally painted over by image edit with the render as a reference; Phaser for sprites, Three.js for depth-matched rooms
- **needs:** `3d-models` · optional: image-gen (paint-over)
- **cook-off:** 3d-models baked offline; code-3d blockout baked offline + imagegen paint-over
- **defaults:** fidelity offline renders at native size · dither none · outline optional dark pass on sprites · shading baked CG · palette set by the sub-style · light one fixed rig
- **prompt:** A 1990s game frame built from pre-rendered computer graphics: richly lit offline-rendered 3D art shipped as still images, a fixed camera angle, smooth baked shading and highlights all lit from one direction, smaller live elements placed on top.
- **avoid:** real-time 3D, hand-drawn pixel art, flat cel shading, modern engine
- **sample:** The Lantern Path as a pre-rendered side-on scene: a glossy rendered traveller and creature on a rendered stone path to the gate, one fixed light. Must show: baked CG shading, fixed angle, the live/rendered seam.
- **confidence:** medium; a new group over three entries

### `prerendered-cg` · 90s CG Sprites
- **aka:** pre-rendered 3D sprites, rendered sprites
- **search:** SGI look
- **look:** Characters modelled and lit in 3D software, rendered offline and shipped as 2D sprites that keep a glossy CG volume.
- **feel:** shiny, retro-futurist, chunky
- **tree:** parent `prerendered` · sub-styles —
- **tier:** sub
- **tells:** smooth CG shading and specular baked into every frame; fixed light direction; limited facings (side-on, or 8-16 in isometric games); rich animation counts; sometimes an outline pass over the render
- **cameras:** side, iso
- **genres:** platformer, arpg, fighting, rts
- **tones:** nostalgic, heroic
- **refs:** Donkey Kong Country (1994), Killer Instinct (1994†), StarCraft (1998†), Diablo II (2000)
- **neighbours:** `lit-pixel` (3D-baked method): tiny, aliased, pixel read; `pixel-3d`: live camera; `standees-3d`: hand-drawn flats
- **axes:** technique sprite-3d · key mid · lineshade lit-smooth · temperature warm · post none
- **route:** `mixed` · 2d · render a 3D model (a generated, rigged GLB, or code primitives) from fixed angles into sprite sheets in a headless Three.js page or Blender; Phaser plays them, normal maps optional for its light pipeline; memory scales with angles x frames
- **needs:** `3d-models`
- **cook-off:** 3d-models baked to sheets; code-3d primitives baked to sheets
- **defaults:** fidelity sprites at native size, smooth CG shading · dither none · outline optional dark pass · shading baked CG speculars · palette saturated CG · light one fixed rig for all frames
- **prompt:** A 1990s 2D side-scrolling game frame whose characters are pre-rendered 3D sprites: glossy computer-rendered creatures with smooth baked shading and specular highlights, all lit from the same fixed direction, on a detailed jungle level of pre-rendered 3D tiles, rich saturated colour.
- **avoid:** hand-drawn pixel art, flat cel shading, real-time 3D, low poly, modern engine
- **sample:** Side view: a glossy CG traveller with a chrome lantern on a pre-rendered jungle path to a stone gate, the creature a shiny reptile. Must show: baked CG gloss, fixed light, 2D staging.
- **confidence:** medium

### `fixed-camera-stills` · Pre-Rendered Rooms
- **aka:** pre-rendered backgrounds with fixed cameras, classic survival-horror look, field-screen style
- **look:** Real-time polygon characters walking through detailed still CG backgrounds, each room seen from a fixed dramatic angle that cuts as you move.
- **feel:** suspenseful, cinematic, uncanny
- **tree:** parent `prerendered` · sub-styles —
- **tier:** sub
- **tells:** high-detail CG light and materials in backgrounds against simpler real-time characters (the visible seam); dramatic high-corner or low angles; backgrounds split so characters pass behind objects; small looping animated pieces; planar shadows; tank controls in homages
- **cameras:** fixed
- **genres:** horror, jrpg, adventure, crpg
- **tones:** eerie, nostalgic, grim
- **refs:** Resident Evil (1996†), Final Fantasy VII (1997†), Resident Evil 2 (1998†), Tormented Souls (2021†)
- **neighbours:** `paintover-backdrops`: painted, scrolling; `ps1-horror`: real-time low-poly world; `fmv`: video and actors
- **axes:** technique sprite-3d · key dark · lineshade lit-smooth · temperature cool · post grain
- **route:** `mixed` · hybrid · each background a colour image plus depth (from a Blender or Three.js offline render, or generated and then depth-estimated); a fullscreen pass writes the depth so real-time characters occlude correctly (or invisible occluder proxies); a navmesh; matched lens; characters from a service or low-poly code
- **needs:** `3d-models` · optional: image-gen (backgrounds)
- **cook-off:** offline-rendered rooms + real-time models; imagegen rooms + occluder proxies
- **defaults:** fidelity backgrounds high, characters ~4-5k triangles · dither none · outline none · shading baked CG backgrounds, simpler real-time characters · palette moody, per room · light baked in backgrounds, matched on characters
- **prompt:** A late-1990s survival-horror game frame: a low-poly real-time character walking through a detailed pre-rendered CG mansion hallway seen from a fixed high corner camera angle, moody lamplight baked into the background image, the character slightly simpler and flatter-lit than the room, a dark mood.
- **avoid:** modern remake, over-the-shoulder camera, pixel art, ray tracing, first-person
- **sample:** Fixed high-corner camera: the traveller with a lantern entering a pre-rendered gatehouse hall, the creature behind a pillar the character passes behind. Must show: fixed angle, rich still background, the character-background seam, occlusion.
- **confidence:** medium; depth matching needs manual tuning

### `paintover-backdrops` · Painted-Over Backdrops
- **aka:** painted 3D backgrounds, render paint-over, painterly isometric, painted pre-renders
- **look:** Big hand-painted backgrounds made by painting over 3D renders, with small real-time characters and effects composited on top.
- **feel:** literary, moody, rich
- **tree:** parent `prerendered` · sub-styles —
- **tier:** sub
- **tells:** mostly painted environments with bold impasto brushwork holding the style together; 3D elements only where needed; rendered height or depth data so water and characters sit correctly; plants painted on transparent layers; a high fixed angle that scrolls (no cuts) with limited zoom; small characters
- **cameras:** iso, birds-eye
- **genres:** crpg, rpg, tactics
- **tones:** melancholic, grim, gritty
- **refs:** Baldur's Gate (1998†), The Temple of Elemental Evil (2003), Pillars of Eternity (2015), Disco Elysium (2019†)
- **neighbours:** `fixed-camera-stills`: CG stills with cuts; `luminous-painted`: side-on 2D; `inked-painterly`: inked, not impasto
- **axes:** technique painted-2d · key mid · lineshade soft-painted · temperature split · post none
- **route:** `mixed` · hybrid · block out in 3D (code or service models), render, generate the paint-over from the render (image edit with the render as a reference), tile it on an orthographic plane with a matching height map for occlusion; small real-time characters (3D models or 2D sprites) lit to match
- **needs:** `image-gen` · optional: 3d-models (characters)
- **cook-off:** imagegen paint-over of a code-3d blockout + 3d-model characters; imagegen paint-over + 2D sprites
- **defaults:** fidelity large painted tiles (4096 px), small characters · dither none · outline none · shading impasto paint · palette per district, painterly · light painted, characters matched
- **prompt:** A high three-quarter role-playing game screenshot on a large hand-painted background: bold impasto oil brushwork over a rainy harbour district, small realistic characters standing on the painting, a fixed high camera, muted ochres against cold blue-greys, a dialogue panel on the right side.
- **avoid:** 3D render, low poly, pixel art, cel-shaded, concept art, painting on canvas, frame
- **sample:** High three-quarter: a painted rain-soaked gate district, the small traveller with a lantern, the creature in an alley, a dialogue panel. Must show: impasto background, small characters, high fixed angle.
- **confidence:** medium

### `sprite-scaling` · Into-the-Screen Racer
- **aka:** pseudo-3D sprite scaling, "into-the-screen" pseudo-3D
- **search:** Mode 7, Super Scaler
- **look:** 2D sprites scaled by distance and a ground plane stretched toward the horizon to fake driving or flying into the screen.
- **feel:** speedy, sunny, arcade
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** a striped road that curves by offset; a horizon skyline layer; chunky scaling roadside sprites; a flat rotating ground texture with sprites on top; saturated arcade colour; no polygons
- **cameras:** into-screen
- **genres:** racing, shmup
- **tones:** nostalgic, whimsical
- **refs:** Turbo (1981), Space Harrier (1985), Out Run (1986), F-Zero (1990†), Super Mario Kart (1992†)
- **neighbours:** `retro-fps`: true 3D levels; `synthwave`: the iconography, not the technique
- **axes:** technique pixel · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `code-pixel` · 2d · per-scanline road projection and scaled code-drawn pixel sprites in Phaser or Canvas; a ground-plane shader for the rotating floor (or a Three.js plane with a low camera and nearest filtering)
- **needs:** none
- **cook-off:** code-pixel only
- **defaults:** resolution 320x224 or 320x180 · dither light · outline sprite outlines · shading 16-bit ramps · palette saturated arcade · light flat, sunny
- **prompt:** A mid-1980s arcade racing game frame in pixel art: a striped road curving toward the horizon, roadside palm trees and signs scaled by distance in chunky steps, the player's car at the bottom centre, a skyline layer and a bright sky, saturated arcade colours, a speedometer and timer.
- **avoid:** 3D render, polygonal, modern racing, photoreal, trademarked game names
- **sample:** Into-screen: the traveller's cart racing down a striped road toward a distant gate, the creature as a roadside sprite growing closer, coins on the road. Must show: scaling sprites, striped road, horizon layer.
- **confidence:** medium

### `fmv` · Live Action
- **aka:** FMV, full-motion video, interactive movie, digitized actors
- **look:** Pre-recorded live-action or rendered video replaces or sits inside the game: whole video branches, actors on green screen over CG, or filmed actors as sprites.
- **feel:** intimate, campy, mysterious
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** real actors with video compression and period lighting; interface framing (a database desktop, security-cam or VHS frames); green-screen edge halos on CG sets; photographic fighters with few frames in the digitized-sprite variant
- **cameras:** front, fixed, first-person
- **genres:** adventure, narrative, horror, fighting
- **tones:** eerie, nostalgic, melancholic
- **refs:** Dragon's Lair (1983), Night Trap (1992), The 7th Guest (1993), Her Story (2015), Immortality (2022†)
- **neighbours:** `fixed-camera-stills`: CG stills and polygon characters; `bodycam`: simulated recording; `desktop-os`: the interface it often lives in
- **axes:** technique captured · key mid · lineshade lit-smooth · temperature neutral · post lens
- **route:** `mixed` · 2d · HTML video or WebCodecs, a Three.js `VideoTexture`, Phaser video; chroma key in a shader; real actors need release and likeness rights; generated "actor" video must never imitate real people; adaptive streaming for anything long
- **needs:** none · optional: filmed footage (the creator's own)
- **cook-off:** filmed footage + code UI
- **defaults:** fidelity video, compressed to era · dither none · outline none · shading photographic · palette period video · light set lighting
- **prompt:** A 1990s full-motion-video game frame: a live-action actor composited over a computer-generated set with a faint green-screen halo, interlaced video lines and compression artefacts, framed inside a simple game interface with a small video window and three choice buttons.
- **avoid:** 3D render, illustration, cartoon, real actor or celebrity names
- **sample:** Front view: a video window of an actor in a traveller's coat holding a lantern at a CG gate, three choice buttons below. Must show: live-action look, compression, interface framing.
- **confidence:** medium; image generation of people needs care (no real likenesses)
