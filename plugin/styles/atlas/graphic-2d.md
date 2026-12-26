# Graphic 2D family

Flat, vector, minimalist and interface-led looks. The tells are the fill rule (solid, gradient, or line only), the
edge (clean, glowing, torn, glyph), the palette (limited, pastel, neon on black, 1-bit), the light model (none, ambient
gradient, glow, silhouette backlight) and how much of the screen is interface.

**The strongest code family.** About two thirds of these are fully code-drawable in Canvas 2D, SVG or the DOM (grade
A in the notes), most of the rest need only a few authored shapes. Anything built from text, glyphs or UI (terminal,
ASCII, desktop, desk documents, Swiss type, pop-graphic menus) must be made in code: image models garble text and
grids. Image generation helps only for authored-art slots (card illustrations, vaporwave busts, cartoon characters).

**Homed elsewhere:** 1-bit dither (`one-bit`, pixel.md); paper cut-out (`paper-cutout`, illustrative-2d.md); collage
(`collage`, illustrative-2d.md); Flash cartoon (`flash-cartoon`, illustrative-2d.md). **Moved to the finishing layers:** pop-graphic menus (choosing.md §9). **Not catalogued yet:** stained
glass or mosaic, blueprint or schematic, Memphis and Y2K "glossy aero" UI.

Many names here ("flat scenic", "shape minimal", "pop-graphic UI") are working labels from the notes, not industry
terms. † marks years from general knowledge.

---

### `flat-scenic` · Flat Landscape
- **aka:** gradient-flat landscape, minimalist landscape, layered-parallax flat, "moving art"
- **look:** Big simple landscape shapes in flat colour, layered in parallax, where mood comes from the sky, time of day and weather.
- **feel:** calm, airy, elegant
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** large silhouette-like hills and simple tree and rock glyphs; no outlines; each layer one flat fill tinted toward the sky with distance; 2-3 stop gradient skies; a soft sun or moon disc with glow; sparse particles (snow, dust, fireflies); richness from the number of layers, varied silhouettes along each ridge, small lit landmarks and weather, never from texture; thin widely tracked sans type
- **cameras:** side
- **genres:** endless-runner, exploration, platformer, narrative
- **tones:** melancholic, cozy
- **refs:** Tiny Wings (2011†), Badland (2013†, staging), Alto's Adventure (2015†), Alto's Odyssey (2018)
- **neighbours:** `silhouette-colour`: black foreground; `shape-minimal`: abstract, not a landscape; `cozy-flat`: rounder, domestic; `low-poly`: faceted 3D
- **axes:** technique vector-flat · key bright · lineshade none-flat · temperature split · post fog
- **route:** `code-vector` · 2d · Canvas: per-layer 1D-noise terrain filled flat, `createLinearGradient` sky, parallax by camera x times a layer factor, a palette keyframe table for day and night interpolated in OKLab, particle pools
- **needs:** none
- **cook-off:** code-vector only (the hard part is palette and silhouette direction, not drawing)
- **defaults:** resolution vector, any · dither none · outline none · shading flat layers, aerial perspective · palette 5-8 per time of day · light sky gradient, glowing sun disc
- **prompt:** 2D side-scrolling game frame as a flat vector landscape: large simple layered hills in flat colours, each farther layer lighter and closer to the sky colour, a soft three-stop dusk gradient sky with a glowing sun disc, varied tree and rock silhouettes along every ridge, a small lit cabin, birds and drifting mist, a few fireflies, no outlines, a limited palette of about six colours.
- **avoid:** detailed, realistic, photoreal, painterly, brush texture, watercolour, low poly, cartoon, vector icon, logo
- **sample:** Side view at dusk: a tiny traveller with a glowing lantern on a long slope toward a gate silhouette, a small creature, fireflies, 5 layers. Must show: flat layered fills, aerial perspective, gradient sky.
- **confidence:** high (code recipe), medium on prompt words

### `transit-diagram` · Transit Map
- **aka:** diagrammatic minimalism, schematic map, infographic game
- **look:** The game is a diagram: thick coloured lines at 45 and 90 degrees, simple shape nodes, a near-empty background.
- **feel:** clean, clever, calm
- **tree:** parent `shape-minimal` · sub-styles —
- **tier:** sub
- **tells:** straight thick round-capped lines at 45 and 90 degrees; outlined geometric glyph nodes (circle, triangle, square); colour paired with shape for colour-blind play; no gradients, shadows or texture; warm off-white day, charcoal night; pale blue rivers
- **cameras:** top-down
- **genres:** puzzle, management, strategy
- **tones:** cozy, melancholic
- **refs:** DEFCON (2006, neon variant), Mini Metro (2015), Freeways (2016†), Mini Motorways (2019†)
- **neighbours:** `swiss-modernist`: the parent idiom; `shape-minimal`: shapes as characters; `wire-grid`: glowing lines on black
- **axes:** technique vector-flat · key bright · lineshade none-flat · temperature neutral · post none
- **route:** `code-vector` · 2d · Canvas or SVG strokes with `lineCap='round'`, segments snapped to 45 and 90 degrees, offset parallel lines; DOM for numbers
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline none · shading flat · palette 6-8 line colours on off-white · light none
- **prompt:** Top-down game screen as a schematic transit diagram: thick coloured round-capped lines meeting at 45 and 90 degree angles, small white station circles, triangles and squares, a warm off-white background with a pale blue river, flat design, minimal, no text.
- **avoid:** city map, satellite, isometric city, neon, hand-drawn, 3D, labels
- **sample:** Top-down: the Lantern Path as a network: route lines linking gate, camp and ruins as glyph nodes, a lantern-shaped station glyph, a creature glyph blocking one line. Must show: 45/90 angles, shape-coded nodes, off-white field.
- **confidence:** high

### `shape-minimal` · Shapes with Feelings
- **aka:** geometric minimalism, primitive-shape minimalism, rectangle platformer
- **look:** Characters and worlds are plain geometric shapes in flat colour; personality comes from size, colour, motion and words.
- **feel:** minimal, witty, heartfelt
- **tree:** parent — · sub-styles `transit-diagram`
- **tier:** core
- **tells:** rectangles and polygons as characters, no faces; saturated primary accents on a grey or black world; soft cast shadows and a light vignette (common modern addition); narration captions; squash and stretch, character-specific jump arcs; richness from light and motion: moving shadows, dust in the beam, depth in the grey, parts of the level that react
- **cameras:** side, front
- **genres:** puzzle, platformer, arcade, narrative
- **tones:** melancholic, whimsical
- **refs:** Thomas Was Alone (2012), Super Hexagon (2012†), Duet (2013†), Hue (2016†), Holedown (2018†)
- **neighbours:** `swiss-modernist`: type grid and poster composition; `hyper-casual`: brighter, rounder, juicier; `rhythm-abstract`: shapes pulse to music
- **axes:** technique vector-flat · key dark · lineshade none-flat · temperature split · post none
- **route:** `code-vector` · 2d · Canvas rectangles, shadow polygons extruded away from the light, gradient vignette; juice (tweened scale, puffs, camera ease) is the art
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline none · shading flat + projected soft shadows · palette primaries on dark grey · light one soft light, vignette
- **prompt:** Minimalist 2D platformer frame: characters are plain flat coloured rectangles of different sizes with no faces, a simple geometric level of dark grey blocks, soft projected shadows away from one light, a light vignette, saturated primary accents, a short narration caption in a clean sans.
- **avoid:** pixel art, faces, eyes, cute characters, isometric, low poly, neon
- **sample:** Side view: the traveller as a small orange rectangle with a yellow square "lantern", the gate as a block arch, the creature a jagged dark polygon. Must show: faceless shapes, soft shadows, a caption line.
- **confidence:** high

### `tri-tone-diorama` · Tri-Tone Diorama
- **aka:** flat isometric illustration, impossible-geometry diorama, "little worlds"
- **look:** Small floating worlds drawn in parallel projection, every face one flat tone: light top, mid left, dark right.
- **feel:** serene, puzzling, precious
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** perfectly parallel lines, no vanishing point; three flat tones per block; thin or no outlines; pastel or jewel palette per level; soft vertical gradient around a floating island; slow eased rotations; Escher-like connections; richness from architecture: arches, steps, windows, trims, tiny trees and flags, water that falls off the edge
- **cameras:** iso
- **genres:** puzzle, city-builder, strategy, tactics
- **tones:** cozy, melancholic, whimsical
- **refs:** Monument Valley (2014), Hitman GO (2014†), The Battle of Polytopia (2016†), Monument Valley 2 (2017†)
- **neighbours:** `hi-bit` seen isometrically: pixel steps and dither; `low-poly`: perspective camera and real light; `flat-scenic`: side view, not volumes
- **axes:** technique vector-flat · key bright · lineshade none-flat · temperature warm · post none
- **route:** `code-vector` · 2d · 2:1 transform (`sx=(x-y)*w/2`, `sy=(x+y)*h/2 - z*h`), each block three polygons, painter's sort by (x+y, z); SVG for static scenes; or Three.js with an orthographic camera and flat unlit tones
- **needs:** none
- **cook-off:** code-vector; code-3d orthographic
- **defaults:** resolution vector, any · dither none · outline none · shading three flat tones per block · palette pastel or jewel per level · light fixed top-left, baked into the tones
- **prompt:** Isometric orthographic puzzle game frame as a flat illustration: a small floating architectural island drawn with perfectly parallel lines and no perspective, each face a single flat tone (light top, mid left, dark right), a pastel palette, a soft vertical gradient background, clean shapes with arches, steps, windows and tiny trees, impossible architecture.
- **avoid:** perspective, wide angle, voxel, low poly render, pixel art, realistic lighting, depth of field
- **sample:** Iso view: the gate as a floating stone island, the traveller tiny on stairs with a lantern, the creature on a far ledge. Must show: parallel lines, three-tone faces, floating island on a gradient.
- **confidence:** high; often rendered in 3D with an orthographic camera

### `hyper-casual` · Toy Shapes
- **aka:** hyper-casual, one-tap minimal, simple-shader casual
- **look:** Instantly readable basic shapes, one hero colour against calm pastel surroundings, and loud bouncy feedback.
- **feel:** snappy, clean, satisfying
- **tree:** parent `glossy-casual` · sub-styles —
- **tier:** sub
- **tells:** basic geometry told apart by colour; one hero colour on pastel; smooth simple shading (soft shadow, gentle gradient); confetti and coin bursts; elastic easing; richness from finish: a soft bevel and highlight on every shape, a shadow that moves with it, a background with slow depth; a big central score that pops; chunky rounded type; portrait framing
- **cameras:** front, top-down, side
- **genres:** arcade, puzzle, endless-runner
- **tones:** cute, whimsical
- **refs:** Color Switch (2015†), Stack (2016†), Paper.io (2016†), Helix Jump (2018†)
- **neighbours:** `shape-minimal`: moodier, artier; `glossy-casual`: illustrated glossy characters; `cozy-flat`: slower, warmer
- **axes:** technique vector-flat · key bright · lineshade none-flat · temperature cool · post none
- **route:** `code-vector` · 2d · Canvas or SVG primitives, tweens and particles (feedback matters more than art); the 3D variant is `toy-plastic`
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, portrait 9:16 · dither none · outline none · shading smooth, soft shadow · palette pastel + one bright accent · light soft, even
- **prompt:** Portrait 9:16 hyper-casual mobile game frame: simple geometric shapes, a calm pastel background with one bright accent colour on the player shape, smooth soft shadows, a big rounded score number at the top centre, a confetti burst, clean and toy-like.
- **avoid:** detailed, realistic, gritty, pixel art, cartoon characters, neon, ad banners, text other than the score
- **sample:** Portrait: the traveller as a bright ball with a glowing dot, dodging a spinning gate ring, a coin burst, score "42". Must show: pastel field, one accent, soft shadows, big score.
- **confidence:** medium; sources disagree on pastel vs bright

### `glossy-casual` · Candy Glossy
- **aka:** casual glossy mobile, candy style, bevel-and-shine
- **look:** Rounded outlined cartoon objects with glossy highlights and candy colours, framed by chunky bevelled buttons.
- **feel:** sweet, shiny, cheerful
- **tree:** parent — · sub-styles `hyper-casual`
- **tier:** core
- **tells:** thick dark outlines; gradient fills with a white shine blob and inner shadow; saturated candy primaries; big-eyed characters; bevelled rounded UI panels and gradient buttons with outlined display type; elastic popups, sparkles
- **cameras:** front, side
- **genres:** match-3, puzzle, endless-runner, idle
- **tones:** cute, whimsical
- **refs:** Angry Birds (2009†), Cut the Rope (2010†), Candy Crush Saga (2012†)
- **neighbours:** `hyper-casual`: no characters or gloss; `flash-cartoon`: looser, edgier line, less gloss
- **axes:** technique vector-flat · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `code-vector` · 2d · gradients, shine blobs, clip paths and `shadowBlur` in Canvas or SVG; UI in DOM/CSS; characters as authored SVG blobs
- **needs:** none
- **cook-off:** code-vector; imagegen characters traced to vector
- **defaults:** resolution vector, any · dither none · outline thick dark · shading radial gradient + shine blob · palette candy saturated · light top-left specular
- **prompt:** Casual mobile puzzle game frame in a glossy cartoon style: rounded candy-coloured pieces with thick dark outlines, gradient fills and white shine highlights, a cute big-eyed mascot, chunky bevelled rounded UI buttons with gradients, sparkles, a bright saturated palette.
- **avoid:** flat design, minimalist, realistic, trademarked games, garbled text
- **sample:** Front view: a match board of glossy gems, the traveller as a cute mascot holding a shiny lantern beside it, the creature as a sulky blob, bevelled buttons. Must show: shine blobs, thick outlines, bevelled UI.
- **confidence:** medium; visual features inferred

### `cozy-flat` · Cozy Flat
- **aka:** cozy pastel flat, wholesome, slice-of-life illustration
- **look:** Soft low-contrast pastel or warm colours, rounded forms and small intimate rooms that feel safe and slow.
- **feel:** cozy, gentle, tactile
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** bright or pastel, low-contrast colour; rounded corners everywhere; thin warm outlines (brown or plum, not black) or none; gentle paper grain; soft drop shadows; a full room of small particular things (plants, mugs, books, pets, a rug, notes on the wall), light from a lamp or window falling across them; rounded or handwritten-feel type; slow bobs and satisfying snaps
- **cameras:** top-down, three-quarter, side, iso, front
- **genres:** life-sim, puzzle, narrative, farming
- **tones:** cozy, cute
- **refs:** Florence (2018†), Wilmot's Warehouse (2019†), A Little to the Left (2022†)
- **neighbours:** `hyper-casual`: colder, score-driven; `flat-scenic`: landscapes, not interiors; `watercolour`: painterly; `cozy-3d`: the 3D version
- **axes:** technique vector-flat · key bright · lineshade outline-flat · temperature warm · post paper
- **route:** `code-vector` · 2d · rounded rects and blobs (SVG `rx`, Canvas `roundRect`), a noise grain overlay; expressive characters need authored vector parts
- **needs:** none · optional: image-gen (character illustration)
- **cook-off:** code-vector; imagegen character art
- **defaults:** resolution vector, any · dither none · outline thin warm brown or plum · shading flat + soft drop shadows · palette pastel, warm, low contrast · light warm, soft
- **prompt:** Cozy flat illustration game frame: a small warm room seen from above, rounded furniture, plants, a mug and books, soft pastel low-contrast colours, thin warm brown outlines, soft drop shadows, a gentle paper grain, warm soft light from a window with rain outside.
- **avoid:** kawaii mascots, neon, high contrast, dramatic lighting, studio names, watercolour, childish
- **sample:** Top-down: the traveller's little gatehouse room, lantern on the table, the creature curled on a rug, rain at the window. Must show: rounded forms, warm outlines, low contrast, soft shadows.
- **confidence:** medium

### `swiss-modernist` · Swiss Poster
- **aka:** Swiss / Bauhaus modernist, International Typographic Style, De Stijl, grid modernism
- **look:** A strict grid, huge sans-serif type used as image, asymmetric balance and primary colours, like a 1960s design poster.
- **feel:** crisp, bold, intellectual
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** strict modular grid; huge sans numerals and words as graphic elements; flat red, yellow, blue, black, white; circle, square, triangle; bold diagonals; generous negative space; no gradients, texture or shadows; kinetic type, 90-degree rotations, hard cuts
- **cameras:** front, side, top-down
- **genres:** puzzle, rhythm, arcade, strategy
- **tones:** retro-futurist, melancholic
- **refs:** Thomas Was Alone (2012), Mini Metro (2015), Control (2019, signage and UI only)
- **neighbours:** `mid-century-poster`: ragged cut edges, figures; `transit-diagram`: map-specific child
- **axes:** technique vector-flat · key bright · lineshade none-flat · temperature split · post none
- **route:** `code-vector` · 2d · CSS Grid and SVG, real web fonts (open grotesques, not licensed ones), type sizing is the craft
- **needs:** none
- **cook-off:** code-vector only (type must be real)
- **defaults:** resolution vector, any · dither none · outline none · shading flat · palette red, yellow, blue, black, white · light none
- **prompt:** A puzzle game screen designed as a Swiss International Typographic Style poster: a strict modular grid, huge abstract sans-serif numerals as graphic elements, flat red, yellow, blue, black and white, circles, squares and triangles, an asymmetric layout with generous negative space, no gradients, no texture.
- **avoid:** vintage, retro, distressed, grunge, paper texture, Art Deco, Memphis, readable words
- **sample:** Front view: the traveller as a red circle moving through a grid "gate" of black bars, the creature a yellow triangle, a huge "3" for lives. Must show: grid, primaries, huge type as image.
- **confidence:** medium; few pure games use it whole

### `mid-century-poster` · Mid-Century Poster
- **aka:** cut-paper poster, jazz-poster, film-title-sequence style, angular silhouette pop
- **look:** Two to four bold flat colours, blocky objects and jagged cut-paper figures, like a 1950s film title or jazz record cover.
- **feel:** jazzy, wild, graphic
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** 2-4 flat colours per scene (orange, red or teal ground, black figures, white accent); slightly irregular scissor-cut edges; angular humanoid figures; paint splatter that persists; paper grain; bold condensed or hand-cut lettering; stepped stop-motion timing and hard cuts
- **cameras:** top-down, side
- **genres:** arcade, stealth, beat-em-up
- **tones:** gritty, retro-futurist
- **refs:** Ape Out (2019)
- **neighbours:** `swiss-modernist`: clean geometry, no figures; `silhouette-colour`: organic silhouettes; `collage`: found imagery
- **axes:** technique vector-flat · key mid · lineshade none-flat · temperature warm · post grain
- **route:** `code-vector` · 2d · jittered polygon vertices for cut edges, radial splatter stamps, a polygon puppet rig for figures
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline cut edges, none drawn · shading flat · palette 3 colours per scene · light none
- **prompt:** Top-down action game frame in a mid-century modern cut-paper poster style: a limited three-colour palette of burnt orange, black and off-white, angular jagged-edged figures and blocky objects with rough scissor-cut edges, flat colour fields, paint splatter, a 1960s film-title graphic feel.
- **avoid:** designer names, retro diner, pin-up, atomic kitsch, gradient, 3D
- **sample:** Top-down: the traveller as a jagged black figure with a white lantern shape crossing an orange floor toward a cut-paper gate, the creature an angular splash. Must show: 3 colours, cut edges, splatter.
- **confidence:** low; one confirmed game

### `silhouette` · Shadow Play
- **aka:** silhouette noir, monochrome silhouette, noir platformer
- **search:** the Limbo look
- **look:** Black silhouettes in front of fogged grey depth layers, with grain and a heavy vignette: ominous and minimal.
- **feel:** ominous, quiet, haunting
- **tree:** parent — · sub-styles `silhouette-colour`
- **tier:** core
- **tells:** pure black foreground; mid and back layers stepping to light grey through fog; no colour at all; film grain and vignette; light shafts; glowing eyes as the only bright points; organic thorny shapes; weighty physics motion
- **cameras:** side
- **genres:** platformer, puzzle, horror
- **tones:** eerie, melancholic, grim
- **refs:** Limbo (2010), Albert and Otto (2015†), Inside (2016†, 3D successor)
- **neighbours:** `silhouette-colour`: vivid backgrounds; `one-bit`: two tones with dither; `gothic-ink`: interior line and detail; `sumi-e`: brushy washes
- **axes:** technique silhouette · key dark · lineshade none-flat · temperature mono · post grain
- **route:** `code-vector` · 2d · black paths, grey fog layers, far layers downsampled or blurred, a radial vignette and a scrolled noise grain; organic shapes from authored paths or branch generators
- **needs:** none
- **cook-off:** code-vector; imagegen silhouette plates
- **defaults:** resolution vector, any · dither none · outline none (shape only) · shading value by fog depth · palette greyscale · light backlit fog, god rays
- **prompt:** Side-scrolling 2D game frame in black silhouette: pure black foreground shapes of a thorny forest and a small boy figure, misty grey depth layers fading toward light grey, backlit fog, faint light shafts, film grain, a heavy vignette, two glowing white eyes the only bright points, no colour at all.
- **avoid:** colour, dark fantasy detail, rim light, detailed textures, anime, cartoon, shadow (alone)
- **sample:** Side view: black traveller with a faint lantern glow, the gate and creature as black shapes against grey fog layers. Must show: pure black shapes, fog steps, grain, vignette.
- **confidence:** high

### `silhouette-colour` · Shadow on Sunset
- **aka:** silhouette on colour, shadow-puppet over gradient, coloured-backdrop silhouette
- **look:** Black silhouetted characters and foreground against vivid gradient or painted backgrounds like sunsets and jungles.
- **feel:** striking, rhythmic, dreamy
- **tree:** parent `silhouette` · sub-styles —
- **tier:** sub
- **tells:** solid black foreground with crisp edges; rich gradient or painted backgrounds; characters marked by one bright feature (eyes, a mask, a glowing tip); the inverse (colourful shapes on black) also appears
- **cameras:** side
- **genres:** platformer, rhythm, fighting
- **tones:** whimsical, eerie
- **refs:** Patapon (2007†), Insanely Twisted Shadow Planet (2011†), Badland (2013†), Shadow Fight 2 (2013†)
- **neighbours:** `silhouette`: greyscale; `flat-scenic`: coloured foreground; `mid-century-poster`: angular cut figures
- **axes:** technique silhouette · key mid · lineshade none-flat · temperature warm · post none
- **route:** `code-vector` · 2d · gradient backgrounds with noise, black fills, procedural organic outlines; a strong "art in code, simple characters" fit
- **needs:** none
- **cook-off:** code-vector; imagegen painted backdrops + code silhouettes
- **defaults:** resolution vector, any · dither none · outline none · shading flat black over gradients · palette black + a vivid gradient · light backdrop glow
- **prompt:** Side-scrolling 2D game frame: solid black silhouette foreground and characters with crisp edges, against a vibrant sunset gradient background of orange to magenta to violet, layered parallax jungle shapes, characters marked only by glowing eyes, a shadow-puppet feel.
- **avoid:** monochrome, rim light, detailed character, papercut, 3D
- **sample:** Side view at sunset: black traveller with a glowing lantern tip, black gate and creature with glowing eyes, orange-violet sky. Must show: pure black over a vivid gradient, one bright feature per character.
- **confidence:** medium

### `neon-vector` · Neon Vector
- **aka:** neon vector glow, bloom vector, glow-on-black
- **search:** retro-evolved
- **look:** Saturated neon-line shapes on an inky black void, drowned in bloom and particle explosions over a warping grid.
- **feel:** electric, frantic, hypnotic
- **tree:** parent — · sub-styles `vector-line`, `wire-grid`, `wireframe-3d`
- **tier:** core
- **tells:** glowing outline shapes on pure black; heavy bloom; one hue per enemy type; dozens of neon particles on every kill; a spring-mass background grid warping around blasts; additive overlaps to white-hot centres; screen shake, hit-stop
- **cameras:** top-down
- **genres:** shmup, arcade, survival
- **tones:** neon, retro-futurist
- **refs:** Tempest 2000 (1994†), Geometry Wars: Retro Evolved (2005†), Geometry Wars 3: Dimensions (2014†)
- **neighbours:** `vector-line`: thin, monochrome, no heavy bloom; `synthwave`: sunsets, chrome, 80s iconography; `rhythm-abstract`: music-driven
- **axes:** technique glow-vector · key dark · lineshade glow · temperature cool · post bloom
- **route:** `code-vector` · 2d · Canvas `lighter` compositing with pre-rendered glow sprites, or WebGL bloom (bright pass, half-res blur, combine; UI after bloom); Phaser or Three.js with selective bloom, following the recipe `pixelriver-target-art` references/recipes/neon-vector.md; in Phaser the camera under the bloom filter gets an opaque background (`this.cameras.main.setBackgroundColor`) first, or additive sprites draw as dark boxes
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline glowing line · shading none, additive light · palette 5-6 neon hues on black · light bloom, additive
- **value:** mean luminance 15-55 · near-black (luminance < 40) at least 65% of pixels
- **prompt:** Top-down twin-stick arena game frame: glowing neon geometric outline shapes on pure black, each enemy type its own hue (cyan, magenta, green, yellow, orange), heavy bloom, a burst of dozens of neon particles, a faint neon grid warping around an explosion, additive light with white-hot centres.
- **avoid:** cyberpunk, synthwave, neon sign, 3D render, chrome, realistic
- **sample:** Top-down: the traveller as a cyan glowing ship-shape with a lantern-bright core, the creature as magenta spinning shapes, the gate as a neon ring, the grid warping. Must show: lines on black, bloom, particles, warping grid.
- **confidence:** high

### `vector-line` · Vector Monitor
- **aka:** vector arcade line art, oscilloscope graphics, XY display
- **look:** Thin bright unfilled lines on pure black, as drawn by an early vector screen: wireframe ships, rocks and terrain.
- **feel:** stark, precise, retro
- **tree:** parent `neon-vector` · sub-styles —
- **tier:** sub
- **tells:** unfilled polylines; white, green or a few saturated colours; bright vertices; slight phosphor bloom and persistence trails; vector-stroke type; inertia physics and line-shatter explosions
- **cameras:** front, first-person
- **genres:** arcade, shmup
- **tones:** retro-futurist, nostalgic
- **refs:** Lunar Lander (1979), Asteroids (1979), Battlezone (1980†), Tempest (1981)
- **neighbours:** `neon-vector`: heavy bloom and particles; `terminal`: text-based
- **axes:** technique glow-vector · key dark · lineshade glow · temperature mono · post bloom
- **route:** `code-vector` · 2d · Canvas strokes at 1-2 px on black, persistence by filling black at alpha 0.2-0.4 each frame, `shadowBlur` glow
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline 1-2 px bright line · shading none · palette white or green, a few accents · light phosphor glow
- **prompt:** 1979-style vector arcade game frame: thin glowing white unfilled lines on pure black, wireframe ships and rocks, brighter dots at line ends, slight phosphor glow and faint persistence trails, vector-stroke numerals for the score.
- **avoid:** neon, synthwave, pixel art, 8-bit, hologram, filled shapes
- **sample:** Front view: the traveller as a wireframe lander with a lantern dot, the creature a wireframe rock, the gate a line arch. Must show: unfilled lines on black, phosphor glow, vector score.
- **confidence:** high

### `wire-grid` · Cyber Grid
- **aka:** tactical grid, holographic war-room display, blueprint wireframe
- **search:** Tron-like wireframe
- **look:** Luminous wireframe and grid lines on black or deep blue: "inside the computer" spaces or military war-room maps.
- **feel:** cold, tactical, retro-futurist
- **tree:** parent `neon-vector` · sub-styles —
- **tier:** sub
- **tells:** grids receding to a horizon or a flat tactical map; cyan, white or orange lines; occasional translucent faces; scanline flicker; monospace or squared techno type; vector world maps with blinking icons; light-trail ribbons, radar sweeps
- **cameras:** top-down, birds-eye
- **genres:** strategy, tactics, arcade
- **tones:** retro-futurist, eerie
- **refs:** Tron (arcade, 1982†), Darwinia (2005†), DEFCON (2006), Frozen Synapse (2011†)
- **neighbours:** `neon-vector`: chaotic multicolour bloom; `synthwave`: decorative sunset floor; `terminal`: text-first
- **axes:** technique glow-vector · key dark · lineshade glow · temperature cool · post crt
- **route:** `code-vector` · 2d · perspective grid by divide, trails as glowing polylines, conic-gradient radar, public-domain coastline data for maps, a scanline overlay
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline glowing cyan line · shading none · palette cyan, white, one alert orange on deep blue-black · light glow, scanlines
- **prompt:** Top-down strategy game screen as a 1980s war-room vector display: glowing cyan wireframe lines of a map on a deep blue-black background, blinking unit icons, a radar sweep, light-trail lines, faint scanlines, a squared monospace readout.
- **avoid:** trademarked film names, synthwave sunset, cyberpunk city, hologram figures, circuit board
- **sample:** Top-down: the Lantern Path as a tactical map, the traveller a blinking cyan icon, the creature an orange contact, the gate a wireframe glyph, a radar sweep. Must show: glowing lines on dark blue, icons, scanlines.
- **confidence:** medium

### `wireframe-3d` · Wireframe 3D
- **aka:** vector wireframe 3D, neon wireframe, glowing-edge 3D
- **look:** A 3D world of glowing edges on black, seen from a cockpit or a rail, with bloom and speed lines.
- **feel:** fast, immersive, retro-futurist
- **tree:** parent `neon-vector` · sub-styles —
- **tier:** sub
- **tells:** edges only, or emissive edges over dark solids; black or deep purple space; magenta, cyan, orange; infinite grid floors; heavy bloom, scanlines, chromatic aberration; particles and speed lines
- **cameras:** first-person, into-screen, chase
- **genres:** shmup, rhythm, racing, arcade
- **tones:** neon, retro-futurist
- **refs:** Battlezone (1980†), Star Wars arcade (1983†), Rez (2001†), Thumper (2016†)
- **neighbours:** `white-minimal`: bright matte; `low-poly`: filled faces; `synthwave`: sunset iconography
- **axes:** technique glow-vector · key dark · lineshade glow · temperature cool · post bloom
- **route:** `code-3d` · 3d · Three.js `EdgesGeometry` + `LineSegments`, emissive materials, bloom (Babylon `EdgesRenderer`, `GlowLayer`); any mesh works as wireframe
- **needs:** none
- **cook-off:** code-3d only
- **defaults:** fidelity full resolution, edges only · dither none · outline glowing edges · shading none or dark solids · palette magenta, cyan, orange on black · light emissive, bloom
- **prompt:** First-person 3D rail game frame of glowing wireframe geometry on black: emissive magenta and cyan edges, an infinite grid floor receding to a horizon, heavy bloom, speed lines, faint scanlines and chromatic aberration.
- **avoid:** realistic cyberpunk city, pixel art, watercolour, filled textures
- **sample:** Into-screen rail: flying through a wireframe gate toward a wireframe creature, the traveller's lantern as a glowing reticle. Must show: edges only, grid floor, bloom.
- **confidence:** low; no sources were fetched for this entry

### `synthwave` · Synthwave
- **aka:** outrun, retrowave, 80s neon, retro-futurist sunset
- **look:** An imaginary 1980s: a striped setting sun over a magenta laser-grid horizon, chrome lettering and palms, in pink, purple, cyan and orange on near-black.
- **feel:** nostalgic, cool, driving
- **tree:** parent — · sub-styles `vaporwave`
- **tier:** core
- **tells:** a sun disc sliced by horizontal gaps with a yellow-to-magenta gradient; a perspective grid floor scrolling toward the viewer; wireframe mountains; chrome or neon script with stars; palms and sports cars; VHS scanlines, chromatic aberration, tracking noise; pulsing on the beat
- **cameras:** into-screen, side, top-down
- **genres:** racing, endless-runner, arcade, rhythm
- **tones:** neon, retro-futurist, nostalgic
- **refs:** OutRun (1986), Hotline Miami (2012†, pixel), Far Cry 3: Blood Dragon (2013†, 3D), Katana Zero (2019†, pixel)
- **neighbours:** `vaporwave`: pastel, ironic, early internet; `wire-grid`: functional grids; `neon-vector`: abstract arena
- **axes:** technique glow-vector · key dark · lineshade glow · temperature warm · post crt
- **route:** `code-vector` · 2d · striped sun clipped by rects, perspective grid, `lighter` glow, chrome text via stacked gradients, an RGB-offset VHS pass; cars and palms as authored silhouettes; Three.js for a 3D road
- **needs:** none
- **cook-off:** code-vector; code-3d road
- **defaults:** resolution vector, any · dither none · outline neon line · shading gradients · palette pink, purple, cyan, orange on near-black · light neon, VHS
- **prompt:** Behind-the-car racing game frame in a retro 1980s synthwave look: a striped setting sun with a yellow-to-magenta gradient, a magenta laser grid floor rushing toward the camera, wireframe mountains, palm silhouettes, chrome lettering, neon pink and cyan on near-black night, VHS scanlines.
- **avoid:** vaporwave, cyberpunk rain, daytime, realistic photo, trademarked film or game names
- **sample:** Into-screen: the traveller's car-like cart with a lantern headlight racing toward a neon gate under a striped sun, the creature a silhouette on the road. Must show: striped sun, grid floor, neon palette, VHS lines.
- **confidence:** medium; the word "synthwave" drags its whole iconography in

### `vaporwave` · Vaporwave
- **aka:** A E S T H E T I C, mallsoft visuals, Y2K-retro internet (adjacent)
- **look:** A dreamy ironic remix of 80s-90s consumer and early-internet imagery: pastel pink and teal, marble busts, checkerboards and old OS windows.
- **feel:** dreamy, ironic, surreal
- **tree:** parent `synthwave` · sub-styles —
- **tier:** sub
- **tells:** pastels meeting neon (#A653F5, #8F8CF2, #65B8BF, #F96CFF, #FA92FB); pink-to-teal gradient skies; marble busts, palms, dolphins; pastel grid floors and checkerboards; 90s OS window chrome; low-res image artefacts; wide-spaced Latin text and katakana; slow drift
- **cameras:** first-person, front, side
- **genres:** exploration, puzzle, platformer, narrative
- **tones:** retro-futurist, melancholic
- **refs:** Ecco the Dolphin (1992, as an influence), Islands: Non-Places (2016†), Hypnospace Outlaw (2019), Cyber Hook (2020†)
- **neighbours:** `synthwave`: dark, cool, driving; `desktop-os`: working UI, not decoration
- **axes:** technique vector-flat · key bright · lineshade none-flat · temperature cool · post crt
- **route:** `mixed` · 2d · gradients, grids, checkerboards and OS windows in code (DOM/CSS); busts and photo textures from public-domain scans or image generation
- **needs:** none · optional: image-gen (busts, textures)
- **cook-off:** code-vector + public-domain scans; imagegen props + code layout
- **defaults:** resolution vector, any · dither none · outline none · shading gradients · palette pastel pink, teal, lavender · light flat, dreamy
- **prompt:** Surreal 2D game frame in a vaporwave aesthetic: a pastel pink-to-teal gradient sky, a marble classical bust on a pastel checkerboard floor, palm trees, a floating 1990s-style operating-system window with bevelled grey chrome, low-resolution image artefacts, dreamy and ironic.
- **avoid:** synthwave, outrun, cyberpunk, dark neon, real OS screenshots, garbled text
- **sample:** Front view: the gate as a marble arch on a checkerboard, the traveller as a small figure with a dolphin-shaped lantern, a pop-up window "LANTERN.EXE". Must show: pastel gradient, bust, checkerboard, an old window.
- **confidence:** low; no authoritative game list exists

### `interface-game` · Interface Game
- **aka:** diegetic UI game, paperwork desk, inspection UI, desk sim, interface-led
- **look:** The interface is the world: documents, stamps and a small window on a desk you work at, or a screen of windows, a terminal or a glyph map.
- **feel:** tense, tactile, clever
- **tree:** parent — · sub-styles `desktop-os`, `terminal`, `ascii-glyph`
- **tier:** core
- **tells:** the lead look is the paperwork desk: a split screen (world window on top, desk below), draggable documents told apart by shape, size and colour, drab greens, browns and greys with red stamps, low-res pixel or flat document art, printed-form type, drag lag and stamp thunks; every text element is real text drawn by the game
- **cameras:** front
- **genres:** sim, narrative, management, puzzle
- **tones:** gritty, melancholic, eerie
- **refs:** Papers, Please (2013), Beholder (2016†), Not Tonight (2018†), Mars After Midnight (2024†)
- **neighbours:** `desktop-os`: a computer desktop; `terminal`: a command line; `ascii-glyph`: glyphs as the world map; `card-frame`: cards on a table
- **axes:** technique glyph · key mid · lineshade outline-flat · temperature neutral · post none
- **route:** `code-vector` · 2d · DOM: draggable documents, CSS paper, web fonts for forms; portraits procedural (feature combinations) or code-pixel; never image generation for anything that carries text
- **needs:** none
- **cook-off:** code-vector only (documents carry real text)
- **defaults:** resolution vector, or a 320x180 pixel UI · dither none · outline dark · shading flat · palette drab green, brown, grey + red stamps · light flat
- **prompt:** A desk-inspection game screen: a top-down desk below with draggable documents, a booklet of travel papers and a red ink stamp, a small window above showing a queue at a border gate, a muted drab green, brown and grey palette with red stamps, flat low-resolution document art, blank forms with no readable text.
- **avoid:** office, modern workspace, laptop, realistic, cyberpunk, garbled text
- **sample:** Front view: the gate checkpoint seen through the top window, the traveller's papers and a lantern permit on the desk, a red stamp mid-thunk. Must show: split view, documents, red stamp.
- **confidence:** medium; a new group over four earlier entries

### `desktop-os` · Fake Desktop
- **aka:** desktop / OS simulation, interface game, screen-life game, Y2K web
- **look:** The whole game is a fictional computer desktop: windows, icons, browsers and chats styled after one computer era.
- **feel:** uncanny, nosy, nostalgic
- **tree:** parent `interface-game` · sub-styles —
- **tier:** sub
- **tells:** era-accurate window chrome (bevelled grey, glossy, or flat modern); system-like fonts, icons and cursors; a taskbar; 90s web pastiche (tiled backgrounds, marquee text, under-construction banners); typing indicators and dial-up delays as drama
- **cameras:** front
- **genres:** adventure, narrative, horror, puzzle
- **tones:** nostalgic, eerie
- **refs:** Her Story (2015), Emily Is Away (2015†), Orwell (2016†), Hypnospace Outlaw (2019)
- **neighbours:** `terminal`: text-command first; `interface-game`: a physical desk; `vaporwave`: OS imagery as decoration
- **axes:** technique glyph · key bright · lineshade outline-flat · temperature neutral · post none
- **route:** `code-vector` · 2d · the DOM is a window system: draggable divs, CSS-recreated chrome (a pastiche, never a copied trademark), fake browsers; never image generation
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline 1 px bevel · shading bevel highlights · palette grey chrome, teal desktop, one accent · light none
- **prompt:** A fictional late-1990s desktop operating system screen as a game: bevelled grey windows with title bars, pixel icons on a teal desktop, a retro web page with a tiled background and a blinking banner, a taskbar with a clock, low-resolution interface, a CRT feel.
- **avoid:** real operating system names, modern macOS, hacker, garbled text
- **sample:** Front view: a desktop with a window "gate_cam.avi" showing the creature at the gate, a chat window from the traveller, an icon "lantern.txt". Must show: bevelled windows, icons, taskbar.
- **confidence:** medium

### `terminal` · Green Terminal
- **aka:** terminal / hacker CRT, command-line aesthetic, green-screen, phosphor terminal
- **look:** Monospace text and box-drawn panels glowing on a dark CRT; the player types or clicks commands.
- **feel:** focused, secret, tense
- **tree:** parent `interface-game` · sub-styles —
- **tier:** sub
- **tells:** monospace fonts; green, amber or white phosphor on near-black; scanlines, bloom, slight barrel curve; box-drawing characters for panels; a blinking block cursor about once a second; character-by-character reveal; glitch on errors
- **cameras:** front
- **genres:** puzzle, horror, adventure, sim
- **tones:** eerie, retro-futurist
- **refs:** Uplink (2001†), Hacknet (2015†), TIS-100 (2015†), Duskers (2016†), Exapunks (2018†)
- **neighbours:** `ascii-glyph`: glyphs draw a world map; `desktop-os`: windowed GUI; `wire-grid`: vector lines
- **axes:** technique glyph · key dark · lineshade glow · temperature cool · post crt
- **route:** `code-vector` · 2d · DOM `<pre>` with a `text-shadow` glow or Canvas `fillText` on a monospace grid; optional WebGL CRT pass; keep contrast high
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline none · shading none · palette green or amber phosphor on near-black · light phosphor glow, scanlines
- **prompt:** A retro CRT terminal game screen: green phosphor monospace text and box-drawing panels on a near-black background, a blinking block cursor after a command prompt, a schematic ASCII map pane, faint scanlines and gentle screen curvature, soft phosphor glow.
- **avoid:** code rain, hacker in hoodie, cyberpunk HUD, hologram, readable-looking gibberish
- **sample:** Front view: a drone-control terminal showing the gate as a box-drawn map, the creature as a blinking "?" contact, the command line "> light lantern". Must show: monospace phosphor text, box panels, cursor.
- **confidence:** high (its quotes come from search summaries)

### `ascii-glyph` · ASCII Dungeon
- **aka:** ASCII roguelike, text-mode graphics, CP437 art, "@ and #"
- **look:** The world drawn with typed characters on a grid: @ for you, letters for monsters, # for walls, colour as a second code.
- **feel:** cerebral, classic, imaginative
- **tree:** parent `interface-game` · sub-styles —
- **tier:** sub
- **tells:** letter choice outranks colour (colour tells individuals within a letter class); square or 2:1 cells; box-drawing and shade blocks; a 16-colour palette or a curated modern one; black background; light radius dims far glyphs; turn-based steps; modern ceilings: shaded glyph art, multi-tile machines
- **cameras:** top-down
- **genres:** roguelike, sim, tactics
- **tones:** nostalgic, eerie
- **refs:** Rogue (1980), NetHack (1987†), Dwarf Fortress (2006†), Brogue (2009†), Caves of Qud (2015†), Cogmind (2015-16)
- **neighbours:** `terminal`: text as UI, not world; `one-bit`: pixel patterns, not characters
- **axes:** technique glyph · key dark · lineshade none-flat · temperature varies · post none
- **route:** `code-vector` · 2d · Canvas glyph atlas on a grid (or DOM `<pre>` with spans), FOV tinting by distance; a bitmap font for alignment; never image generation
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution grid of glyph cells, 80x45 typical · dither none · outline none · shading glyph density, shade blocks · palette 16 terminal colours on black · light FOV radius
- **prompt:** A top-down roguelike game screen drawn entirely in monospace characters on a black grid: an @ for the hero, letters for monsters, # walls and . floors, box-drawing borders, colour as a secondary code in a 16-colour terminal palette, distant glyphs dimmed outside a light radius.
- **avoid:** ASCII art portrait, code rain, pixel art
- **sample:** Top-down: @ with a yellow light radius, the gate as a doorway glyph in # walls, the creature as a red letter, a $ pickup, a status line. Must show: a coherent glyph grid, light radius, colour coding.
- **confidence:** high

### `rhythm-abstract` · Music Made Visible
- **aka:** synaesthetic abstract, music-visualiser game, abstract rhythm
- **look:** Abstract shapes and colour fields that pulse, morph and attack in time with the music.
- **feel:** hypnotic, intense, euphoric
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** one danger colour against a safe player colour (pink versus cyan); whole-screen pulses on the beat; hue rotation; radial symmetry; screen-filling flashes (photosensitivity option needed); camera spin and zoom punches
- **cameras:** front, side, into-screen
- **genres:** rhythm, shmup, arcade
- **tones:** neon, retro-futurist
- **refs:** Rez (2001†, 3D), Lumines (2004†), Super Hexagon (2012†), Thumper (2016†), Just Shapes & Beats (2018)
- **neighbours:** `neon-vector`: gameplay-driven; `ambient-generative`: calm and slow; `shape-minimal`: static shapes as characters
- **axes:** technique glow-vector · key dark · lineshade none-flat · temperature split · post bloom
- **route:** `code-vector` · 2d · Web Audio analyser or a beat map driving scale, colour and spawns; Canvas polygons, HSL rotation; WebGL full-screen shader backgrounds
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline none · shading flat pulses · palette two-colour danger vs safe on black · light flashes on the beat
- **prompt:** Abstract rhythm game frame: pulsing geometric shapes in radial symmetry on a black background, a small cyan square player dodging waves of hot pink shapes, bars like an equaliser sweeping across, kaleidoscopic and fast, motion streaks.
- **avoid:** concert, DJ, speakers, psychedelic, neon city
- **sample:** Front view: the traveller as a cyan square with a lantern-dot, pink shapes bursting from a gate-shaped ring on the beat. Must show: two-colour danger code, radial pulse, black field.
- **confidence:** high

### `ambient-generative` · Ambient Glow
- **aka:** ambient organic, generative abstract, zen abstract, microorganism games
- **look:** Soft glowing cells, orbs, tendrils or mathematical patterns drifting through calm fields of colour.
- **feel:** calm, meditative, alive
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** translucent layered circles with radial gradients; additive glow; depth by scale and blur; slow colour shifts; rosettes, spirographs, tessellations; springy tendrils; everything drifting slowly
- **cameras:** top-down, front
- **genres:** arcade, puzzle, sandbox
- **tones:** cozy, melancholic
- **refs:** flOw (2006†), PixelJunk Eden (2008†), Osmos (2009†), Hohokum (2014†), Engare (2017)
- **neighbours:** `rhythm-abstract`: beat-locked and aggressive; `flat-scenic`: representational; `neon-vector`: hard lines and combat
- **axes:** technique glow-vector · key mid · lineshade soft-painted · temperature cool · post bloom
- **route:** `code-vector` · 2d · radial-gradient circles with `lighter`, verlet chains, noise flow fields, parametric curves (epitrochoids), seeded random
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, any · dither none · outline none · shading radial gradients · palette soft deep blues and bioluminescent accents · light additive glow
- **prompt:** Ambient abstract game frame: glowing translucent cells and soft orbs drifting in deep blue water, soft radial gradients, bioluminescent cyan and gold accents, a faint generative geometric rosette in the background, zen and calm.
- **avoid:** microscope photo, fractal, psychedelic, space nebula photo
- **sample:** Top-down: the traveller as a glowing cell carrying a gold light-mote, the gate as a slowly turning rosette, the creature a drifting spiky cell. Must show: translucent glow, drift, soft palette.
- **confidence:** high

### `card-frame` · Card Table
- **aka:** card-frame illustration, digital card game style, ornate card frame
- **look:** Illustrated cards with cost gems, stat badges and type-coded ornate borders, played on a table or board.
- **feel:** collectible, tactile, epic
- **tree:** parent — · sub-styles `card-flat`
- **tier:** core
- **tells:** portrait cards about 5:7 with an art window in the top half, a name banner, a type line and a rules box; a cost gem top-left, attack and health badges; border shape or colour codes type; gem or metal trim for rarity; a painted illustration inside a crisp frame; hover lift, fanned hand, foil shimmer
- **cameras:** front
- **genres:** deckbuilder, card, roguelike, strategy
- **tones:** heroic, whimsical
- **refs:** Hearthstone (2014†), Slay the Spire (2017†/2019†), Monster Train (2020†), Marvel Snap (2022†)
- **neighbours:** `card-flat`: flat portrait, no ornate frame; `luminous-painted` or `inked-painterly`: candidates for the art window itself
- **axes:** technique painted-2d · key mid · lineshade outline-banded · temperature warm · post none
- **route:** `mixed` · 2d · frames, gems, badges, text and borders in code (SVG/DOM, foil as a moving gradient with blend modes); art windows generated and composited, or code-drawn emblem icons as a deliberate style
- **needs:** none · optional: image-gen (art windows)
- **cook-off:** code frames + imagegen art; code frames + code emblems
- **defaults:** resolution vector frames, art at 2x card size · dither none · outline crisp frame · shading painted art, bevelled frame · palette type-coded borders · light warm table light
- **prompt:** A digital fantasy card game screen: a fanned hand of portrait cards with ornate bevelled frames, a gem cost icon at each top-left corner, round attack and health badges, painted illustrations in the art windows with clear silhouettes, type-coloured borders, a wooden table board, blank rules boxes.
- **avoid:** playing cards, tarot, trademarked game names, garbled rules text
- **sample:** Front view: a hand with "Lantern", "Gate Ward" and "Creature" cards, one lifted on hover over the board, the creature's card on the enemy side. Must show: ornate frames, gems, badges, painted art windows.
- **confidence:** medium

### `card-flat` · Flat Swipe Card
- **aka:** flat minimal card, swipe card, minimalist card sim
- **look:** Big single cards with flat geometric portraits on solid colour, minimal frames and large type, made for swiping.
- **feel:** clean, decisive, witty
- **tree:** parent `card-frame` · sub-styles —
- **tier:** sub
- **tells:** faceted flat-shaded portraits (a low-poly look in 2D); limited palette per faction; thick plain card border; a top bar of 4 resource icons; drag-tilt that follows the finger and springs back or flings away
- **cameras:** front
- **genres:** card, narrative, management
- **tones:** whimsical, melancholic
- **refs:** Reigns (2016), Reigns: Her Majesty (2017†), Cultist Simulator (2018†), Stacklands (2022†)
- **neighbours:** `card-frame`: painted art, ornate frames; `shape-minimal`: no cards or portraits
- **axes:** technique vector-flat · key mid · lineshade none-flat · temperature warm · post none
- **route:** `code-vector` · 2d · DOM or Canvas cards and drag physics; portraits assembled from triangles with per-facet shading
- **needs:** none
- **cook-off:** code-vector only
- **defaults:** resolution vector, portrait · dither none · outline thick plain border · shading per-facet flat · palette limited per faction · light baked into facets
- **prompt:** A portrait-orientation card game screen: one large card with a flat faceted geometric portrait of a character on a solid colour background, a thick plain border, a limited palette, four simple resource icons in a top bar, a minimal clean layout, blank space for the game's own text.
- **avoid:** 3D low poly render, tarot, ornate, realistic portrait, garbled text
- **sample:** Front view: a card showing the creature's faceted portrait at the gate, tilted mid-swipe, the four resource icons (lantern oil, coins, health, trust). Must show: faceted portrait, plain border, resource bar.
- **confidence:** medium
