# Style atlas

Every art style PixelRiver can offer a creator, in one tree: family, then **core** style, then its sub-styles, with the
rest marked **more**. The style round draws from core styles; a sub-style is a variant of its core style (offered as a
refinement, or when it fits the camera better); a "more" style is offered when the creator names it or asks to see
more. One line each: the tier, the id, the name a creator sees, what it looks like in plain words, three games that
show it, and the route PixelRiver would use to make it. Details are in each family file; `pixelriver styles show <id>`
gives one entry to the agent; [choosing.md](choosing.md) says how the agent picks 2-4 options. The entries were written
from six research notes (pixel; illustrative 2D; graphic and vector 2D; stylized 3D; realistic and hybrid; genres,
cameras and choosing) that do not ship: "the notes" in a family file means those.

**Menus and HUD.** A style says what an interface can be made of, never what its menus are: those come from the game
(`pixelriver guide interface-design`). In `pixelriver styles show <id> --json`, `style.ui` holds the material, the
lettering and sample colours. **Interface look** in the Style Browser shows them with a frame of play from another
game. `style.hud` describes what the gallery picture shows. Take the game's actual readouts and the amount of interface
from the interview and the chosen gameplay frame.

**Names.** Games, studios and platforms are named here only as well-known examples of a style. They belong to their
owners, and PixelRiver is not affiliated with them or endorsed by them.

**Route tags.** `code-pixel`: pixel art drawn in plain code at its native resolution (pixel.md). `code-vector`: drawn
in code with Canvas, SVG or the page itself. `code-3d`: built in code in Three.js (shapes, materials, shaders).
`imagegen`: made with an image generator, then cleaned up. `3d-models`: needs 3D models from a model service. `mixed`:
two or more together.
**Badges.** "needs image-gen" or "needs 3d-models" marks a style that requires a service; such a style is always shown,
with the badge, never hidden.

**Not in the tree on purpose.** Cameras (isometric, top-down, side view, first person) are chosen from the genre and
held fixed. Tones (cozy, eerie, heroic) are a separate dial, except where a tone has its own look (`cozy-flat`,
`cozy-3d`, `cute-macabre`). Density and dither are dials on `hi-bit`. Animation methods (frame by frame, puppet rig, 3D
baked to sprites) and finishing layers (CRT, tilt-shift, film grain, VHS, bloom, pop-graphic menus) are in
choosing.md.

**Counts**

<!-- counts:start -->
| Family | Core | Sub | More | Total |
|---|---|---|---|---|
| Pixel | 10 | 7 | 3 | 20 |
| Illustrative 2D | 12 | 8 | 4 | 24 |
| Graphic 2D | 10 | 11 | 4 | 25 |
| Stylized 3D | 12 | 13 | 2 | 27 |
| Realistic 3D | 3 | 3 | 0 | 6 |
| Hybrid 2D/3D | 4 | 4 | 2 | 10 |
| **All** | **51** | **46** | **15** | **112** |

Routes: `code-pixel` 17 · `code-vector` 26 · `code-3d` 24 · `imagegen` 11 · `3d-models` 9 · `mixed` 25. Services: need nothing 83 · need image-gen 16 · need 3d-models 14.
<!-- counts:end -->

## The tree

<!-- tree:start -->

### Pixel (10 core, 7 sub, 3 more) · [pixel.md](pixel.md)

- [core] `nes-8bit` **8-Bit Console**: Small, flat, high-contrast sprites in three colours each, on tile backgrounds, often against solid black. *Super Mario Bros., The Legend of Zelda, Castlevania* · `code-pixel`
  - [sub] `8bit-plus` **8-Bit Plus**: 8-bit proportions with brighter colours and two or three shades per material, so sprites look rounder and softer. *Alex Kidd in Miracle World, Phantasy Star, Wonder Boy III: The Dragon's Trap* · `code-pixel`
  - [sub] `micro-8bit` **8-Bit Home Computer**: Odd fixed palettes and platform quirks: colour that changes in 8x8 blocks, wide pixels, heavy dither. *Manic Miner, Impossible Mission, Head Over Heels* · `code-pixel`
- [core] `pocket-4shade` **Pocket 4-Shade**: A small square-ish screen in exactly four shades of green (or grey), outlined in the darkest shade. *Tetris, Kirby's Dream Land, The Legend of Zelda: Link's Awakening* · `code-pixel`
  - [sub] `gbc` **Pocket Colour**: The pocket screen with small four-colour palettes per tile, giving bright blocky zones of colour. *Pokémon Gold/Silver, Wario Land 3, The Legend of Zelda: Oracle of Seasons/Ages* · `code-pixel`
- [core] `snes-16bit` **16-Bit Classic**: Rich but soft colour with smooth shading ramps, gentle translucency and blue-gradient menus. *Super Mario World, The Legend of Zelda: A Link to the Past, Super Metroid* · `code-pixel`
  - [sub] `genesis-16bit` **16-Bit Arcade Punch**: A wider screen with fewer colours, so the art is darker, contrastier and more dithered. *Sonic the Hedgehog, Streets of Rage 2, Gunstar Heroes* · `code-pixel`
  - [sub] `gba` **Bright Handheld**: 16-bit-class art on a small screen, pushed brighter and more saturated with clean outlines and cel-like shading. *Advance Wars, Golden Sun, Metroid Fusion* · `code-pixel`
- [core] `dos-vga` **DOS Adventure**: Rich near-painted backgrounds in 256 colours with small characters, like an early-1990s point-and-click adventure. *The Secret of Monkey Island, Another World, Flashback* · `code-pixel`
  - [sub] `ega-dither` **16-Colour PC**: The adventure layout in 16 fixed colours, with patterned dither standing in for every gradient. *Maniac Mansion, The Secret of Monkey Island* · `code-pixel`
- [core] `fantasy-console` **Tiny Console**: A tiny square screen and one fixed 16-colour palette, with 8x8 sprites and flat colour. *Celeste Classic, PICO-8 jam games* · `code-pixel`
- [core] `hi-bit` **Modern Pixel**: Fine modern pixel art with no hardware limits: widescreen, many layers, rich colour, light that spills and glows. *Owlboy, Celeste, Hyper Light Drifter* · `code-pixel`
- [core] `moody-pixel` **Moody Dithered Pixel**: Dark pixel art where patterned dither carries the fog, the glow of lamps and every shadow. *World of Horror, Return of the Obra Dinn* · `code-pixel`
- [core] `painterly-pixel` **Painted Pixel**: Still on a strict grid, but with many colours and soft little clusters, so from a distance it reads like a painting. *Owlboy, Eastward, Blasphemous 2* · `code-pixel`
- [core] `lit-pixel` **Lit Pixel**: Crisp pixel sprites lit live by coloured lights, with rim light, glow and fog moving across them. *Dead Cells, Timespinner, Eastward* · `mixed`
- [core] `one-bit` **1-Bit**: Only two colours; shape, pattern and dither do all the shading. *Dark Castle, Minit, Gato Roboto* · `code-pixel`
  - [sub] `one-bit-3d` **1-Bit 3D**: A real 3D world, usually first person, rendered in two colours with dither standing in for light. *Return of the Obra Dinn* · `code-3d`

More:

- [more] `arcade-sprite` **Arcade Fighter Sprites**: Big, densely animated characters with rich shading, exaggerated poses, smears and flying debris. *Street Fighter II, Metal Slug, Street Fighter III: 3rd Strike* · `mixed` · needs image-gen
- [more] `pc98-anime` **90s Computer Anime**: High-resolution 16-colour anime illustration with dense patterned dither and neon or pastel accents. *Policenauts, YU-NO, the PC-98 Touhou games* · `imagegen` · needs image-gen
- [more] `minimal-pixel` **Tiny-Figure Pixel**: Characters reduced to a handful of pixels (tall, thin, faceless) in big atmospheric scenes of flat shapes. *Superbrothers: Sword & Sworcery EP, Fez* · `code-pixel`

### Illustrative 2D (12 core, 8 sub, 4 more) · [illustrative-2d.md](illustrative-2d.md)

- [core] `luminous-painted` **Glowing Painted World**: Lush glowing painted scenery with almost no outlines, deep layered depth and strong backlight. *Ori and the Blind Forest, Ori and the Will of the Wisps, Bō: Path of the Teal Lotus* · `imagegen` · needs image-gen
- [core] `inked-atmospheric` **Ink and Fog**: Small crisply inked characters read as shapes against soft, muted, fog-layered painted worlds. *Hollow Knight, Hollow Knight: Silksong, Ender Lilies* · `imagegen` · needs image-gen
  - [sub] `inked-painterly` **Bold Ink Painting**: Bold ink lines and strong graphic shapes filled with saturated painted colour, with big painted portraits. *Bastion, Transistor, Pyre* · `mixed` · needs image-gen
- [core] `rubber-hose` **1930s Cartoon**: 1930s theatrical-cartoon characters with noodle limbs, pie-cut eyes and white gloves, hand-inked over watercolour backgrounds with old-film grain. *Cuphead, Cuphead: The Delicious Last Course, Bendy and the Ink Machine* · `mixed` · needs image-gen
- [core] `tv-cartoon` **TV Cartoon**: Bright, clean-lined, exaggerated TV-animation characters with bold flat colour and snappy squash and stretch. *Shank, Rayman Origins, Mark of the Ninja* · `mixed`
  - [sub] `flash-cartoon` **Web Flash Cartoon**: Thick uniform vector outlines, flat bright fills and goofy, big-headed comic characters from 2000s web games. *Alien Hominid, Castle Crashers, Super Meat Boy* · `code-vector`
- [core] `anime-cel` **Anime Action**: Crisp anime line art with hard-edged cel shadows, big expressive eyes and dynamic foreshortened poses. *Guilty Gear XX, BlazBlue: Calamity Trigger, Skullgirls* · `imagegen` · needs image-gen
  - [sub] `oil-painted-anime` **Oil-Painted Anime**: Anime-proportioned characters and lavish backgrounds painted with a thick, glossy oil-paint quality. *Odin Sphere, Muramasa: The Demon Blade, Dragon's Crown* · `imagegen` · needs image-gen
  - [sub] `chibi` **Chibi**: Characters two to five heads tall with huge heads, tiny limbs and simple faces, bouncy and cute. *Disgaea: Hour of Darkness, Princess Connect! Re:Dive, Arknights* · `mixed`
  - [sub] `visual-novel` **Visual Novel**: Anime character portraits in several expressions, layered over reused location backgrounds, with a text box. *Phoenix Wright: Ace Attorney, Higurashi When They Cry, Steins;Gate* · `imagegen` · needs image-gen
- [core] `pastoral-anime` **Pastoral Anime**: Simple clean-lined characters in lush gouache-painted countryside with towering clouds and warm daylight. *Ni no Kuni: Wrath of the White Witch, Child of Light, Spiritfarer* · `imagegen` · needs image-gen
- [core] `watercolour` **Watercolour**: Transparent washes that bloom, bleed and pool at their edges on visibly grainy paper, in a restrained palette. *Child of Light, Gris, Hoa* · `imagegen` · needs image-gen
  - [sub] `storybook` **Storybook**: Soft textured painterly illustration from fairy-tale and children's books, framed by narration or page turns. *Yoshi's Story, Child of Light, Tengami* · `imagegen` · needs image-gen
- [core] `sumi-e` **Ink Wash**: Black ink and grey washes with expressive visible brush strokes on rice paper, lots of empty space and a red seal accent. *Ōkami, Muramasa: The Demon Blade, Ōkamiden* · `imagegen` · needs image-gen
- [core] `crayon-doodle` **Crayon & Doodle**: A child's drawing come to life: scratchy crayon or wobbly pencil lines, scribbled fills and paper showing through. *Super Mario World 2: Yoshi's Island, Crayon Physics Deluxe, Doodle Jump* · `code-vector`
- [core] `comic-halftone` **Comic Book**: Inked comic linework with heavy black shadows, printed dot shading, panel borders, speech balloons and sound-effect lettering. *Comix Zone, Max Payne, Valiant Hearts: The Great War* · `mixed`
- [core] `gothic-ink` **Gothic Ink**: Heavy black masses, hard angular edges and scratchy ink over a desaturated earthy palette with blood-red accents. *Don't Starve, Darkest Dungeon, Darkest Dungeon II* · `mixed`
  - [sub] `cute-macabre` **Cute Macabre**: Chubby big-eyed critters in a bright friendly cartoon style, surrounded by candles, bones and occult symbols. *The Binding of Isaac, Don't Starve, Cult of the Lamb* · `code-vector`
- [core] `paper-cutout` **Paper Cut-Out**: Flat shapes that read as cut paper: slightly uneven edges, paper fibre and small shadows between stacked layers. *Patapon, Tengami, Lumino City* · `code-vector`
  - [sub] `felt-and-yarn` **Felt and Yarn**: A world stitched from felt, yarn and buttons, with soft fuzzy edges and visible seams. *Kirby's Epic Yarn, Yoshi's Woolly World* · `mixed`

More:

- [more] `feature-animation` **Classic Feature Animation**: Feature-film ink-and-paint characters with natural anatomy over flat, decorative, patterned painted backgrounds. *Dragon's Lair, Space Ace, The Banner Saga* · `imagegen` · needs image-gen
- [more] `pen-and-ink` **Pen and Ink**: Dense, finely hatched pen illustration on white paper, black-and-white or lightly coloured, full of tiny detail. *Gorogoa, Hidden Folks, Later Alligator* · `mixed`
- [more] `manuscript-woodcut` **Illuminated Manuscript**: Flat, perspective-free figures in ink outline with gold and mineral colours on parchment, or blocky black woodcut lines. *Pentiment, Inkulinati* · `mixed`
- [more] `collage` **Collage**: Scenes assembled from cut-up found imagery: photographs, old paintings, engravings, with drawn creatures on top. *Samorost, Machinarium, Botanicula* · `mixed`

### Graphic 2D (10 core, 11 sub, 4 more) · [graphic-2d.md](graphic-2d.md)

- [core] `flat-scenic` **Flat Landscape**: Big simple landscape shapes in flat colour, layered in parallax, where mood comes from the sky, time of day and weather. *Tiny Wings, Badland, Alto's Adventure* · `code-vector`
- [core] `shape-minimal` **Shapes with Feelings**: Characters and worlds are plain geometric shapes in flat colour; personality comes from size, colour, motion and words. *Thomas Was Alone, Super Hexagon, Duet* · `code-vector`
  - [sub] `transit-diagram` **Transit Map**: The game is a diagram: thick coloured lines at 45 and 90 degrees, simple shape nodes, a near-empty background. *DEFCON, Mini Metro, Freeways* · `code-vector`
- [core] `tri-tone-diorama` **Tri-Tone Diorama**: Small floating worlds drawn in parallel projection, every face one flat tone: light top, mid left, dark right. *Monument Valley, Hitman GO, The Battle of Polytopia* · `code-vector`
- [core] `glossy-casual` **Candy Glossy**: Rounded outlined cartoon objects with glossy highlights and candy colours, framed by chunky bevelled buttons. *Angry Birds, Cut the Rope, Candy Crush Saga* · `code-vector`
  - [sub] `hyper-casual` **Toy Shapes**: Instantly readable basic shapes, one hero colour against calm pastel surroundings, and loud bouncy feedback. *Color Switch, Stack, Paper.io* · `code-vector`
- [core] `cozy-flat` **Cozy Flat**: Soft low-contrast pastel or warm colours, rounded forms and small intimate rooms that feel safe and slow. *Florence, Wilmot's Warehouse, A Little to the Left* · `code-vector`
- [core] `silhouette` **Shadow Play**: Black silhouettes in front of fogged grey depth layers, with grain and a heavy vignette: ominous and minimal. *Limbo, Albert and Otto, Inside* · `code-vector`
  - [sub] `silhouette-colour` **Shadow on Sunset**: Black silhouetted characters and foreground against vivid gradient or painted backgrounds like sunsets and jungles. *Patapon, Insanely Twisted Shadow Planet, Badland* · `code-vector`
- [core] `neon-vector` **Neon Vector**: Saturated neon-line shapes on an inky black void, drowned in bloom and particle explosions over a warping grid. *Tempest 2000, Geometry Wars: Retro Evolved, Geometry Wars 3: Dimensions* · `code-vector`
  - [sub] `vector-line` **Vector Monitor**: Thin bright unfilled lines on pure black, as drawn by an early vector screen: wireframe ships, rocks and terrain. *Lunar Lander, Asteroids, Battlezone* · `code-vector`
  - [sub] `wire-grid` **Cyber Grid**: Luminous wireframe and grid lines on black or deep blue: "inside the computer" spaces or military war-room maps. *Tron, Darwinia, DEFCON* · `code-vector`
  - [sub] `wireframe-3d` **Wireframe 3D**: A 3D world of glowing edges on black, seen from a cockpit or a rail, with bloom and speed lines. *Battlezone, Star Wars arcade, Rez* · `code-3d`
- [core] `synthwave` **Synthwave**: An imaginary 1980s: a striped setting sun over a magenta laser-grid horizon, chrome lettering and palms, in pink, purple, cyan and orange on near-black. *OutRun, Hotline Miami, Far Cry 3: Blood Dragon* · `code-vector`
  - [sub] `vaporwave` **Vaporwave**: A dreamy ironic remix of 80s-90s consumer and early-internet imagery: pastel pink and teal, marble busts, checkerboards and old OS windows. *Ecco the Dolphin, Islands: Non-Places, Hypnospace Outlaw* · `mixed`
- [core] `interface-game` **Interface Game**: The interface is the world: documents, stamps and a small window on a desk you work at, or a screen of windows, a terminal or a glyph map. *Papers, Please, Beholder, Not Tonight* · `code-vector`
  - [sub] `desktop-os` **Fake Desktop**: The whole game is a fictional computer desktop: windows, icons, browsers and chats styled after one computer era. *Her Story, Emily Is Away, Orwell* · `code-vector`
  - [sub] `terminal` **Green Terminal**: Monospace text and box-drawn panels glowing on a dark CRT; the player types or clicks commands. *Uplink, Hacknet, TIS-100* · `code-vector`
  - [sub] `ascii-glyph` **ASCII Dungeon**: The world drawn with typed characters on a grid: @ for you, letters for monsters, # for walls, colour as a second code. *Rogue, NetHack, Dwarf Fortress* · `code-vector`
- [core] `card-frame` **Card Table**: Illustrated cards with cost gems, stat badges and type-coded ornate borders, played on a table or board. *Hearthstone, Slay the Spire, Monster Train* · `mixed`
  - [sub] `card-flat` **Flat Swipe Card**: Big single cards with flat geometric portraits on solid colour, minimal frames and large type, made for swiping. *Reigns, Reigns: Her Majesty, Cultist Simulator* · `code-vector`

More:

- [more] `swiss-modernist` **Swiss Poster**: A strict grid, huge sans-serif type used as image, asymmetric balance and primary colours, like a 1960s design poster. *Thomas Was Alone, Mini Metro, Control* · `code-vector`
- [more] `mid-century-poster` **Mid-Century Poster**: Two to four bold flat colours, blocky objects and jagged cut-paper figures, like a 1950s film title or jazz record cover. *Ape Out* · `code-vector`
- [more] `rhythm-abstract` **Music Made Visible**: Abstract shapes and colour fields that pulse, morph and attack in time with the music. *Rez, Lumines, Super Hexagon* · `code-vector`
- [more] `ambient-generative` **Ambient Glow**: Soft glowing cells, orbs, tendrils or mathematical patterns drifting through calm fields of colour. *flOw, PixelJunk Eden, Osmos* · `code-vector`

### Stylized 3D (12 core, 13 sub, 2 more) · [stylized-3d.md](stylized-3d.md)

- [core] `retro-console-3d` **Retro Console 3D**: Late-1990s console 3D on purpose: few polygons, tiny textures, vertex lighting and fog. *Super Mario 64, Spyro the Dragon, Silent Hill* · `code-3d`
  - [sub] `ps1-bright` **32-Bit Bright**: Colourful late-1990s 32-bit 3D: chunky mascots in sunny worlds with crisp warping textures and a little jitter. *Final Fantasy VII, Spyro the Dragon* · `code-3d`
  - [sub] `ps1-horror` **32-Bit Lo-Fi Horror**: Realistic subjects in late-1990s 32-bit 3D: wobbling vertices, swimming tiny textures, heavy dither, grain and dark fog. *Resident Evil, Silent Hill, Nun Massacre* · `code-3d`
  - [sub] `n64-soft` **64-Bit Soft**: Rounded low-poly shapes with smooth vertex-colour lighting and small heavily blurred textures, wrapped in coloured fog. *Super Mario 64, Banjo-Kazooie, The Legend of Zelda: Ocarina of Time* · `code-3d`
- [core] `retro-fps` **Retro Shooter**: 1990s first-person shooter look: chunky crisp low-res textures, blocky levels, sprite or low-poly enemies, at modern speed. *Wolfenstein 3D, Doom, Duke Nukem 3D* · `code-3d`
  - [sub] `retro-fps-sprites` **Sprite-Enemy Shooter**: Blocky textured levels full of flat pixel-art enemies and items that always turn to face you. *Wolfenstein 3D, Doom, Duke Nukem 3D* · `code-3d`
  - [sub] `retro-fps-models` **Low-Poly Shooter**: Fast first-person action in blocky levels with chunky crisp textures and low-poly enemies, lit by coloured lights. *Quake, Dusk, Amid Evil* · `code-3d`
- [core] `low-poly` **Low-Poly**: Few, visible polygons, each face one flat colour lit per face, usually with no textures. *Kentucky Route Zero, Lara Croft GO, Grow Home* · `code-3d`
  - [sub] `low-poly-gradient` **Graphic Flat 3D**: Simple 3D shapes in big smooth fields of graphic colour, with gradient skies and strong colour grading. *Firewatch* · `code-3d`
- [core] `voxel` **Voxel**: The world and often the characters built from small cubes in solid colours, soft shadows in the corners. *3D Dot Game Heroes, Crossy Road, Cube World* · `code-3d`
  - [sub] `voxel-blocks` **Block World**: A world of big cubes, each face wearing a tiny crisp pixel texture. *Minecraft, Dragon Quest Builders* · `code-3d`
- [core] `white-minimal` **White Minimal**: A near-colourless white or grey world of clean geometry, where one or two accent colours carry all the meaning. *Mirror's Edge, The Unfinished Swan, Antichamber* · `code-3d`
- [core] `toon-cel` **Cartoon Cel 3D**: 3D lit in two or three flat bands with crisp shadow edges and dark outlines, so it reads like a cartoon. *Jet Set Radio, The Legend of Zelda: The Wind Waker, Sly Cooper and the Thievius Raccoonus* · `code-3d`
  - [sub] `soft-cel` **Soft Painted Cel**: Cel-shaded characters with softer gradients, thin or no outlines, and painterly skies and grass. *The Legend of Zelda: Breath of the Wild* · `code-3d`
- [core] `anime-3d` **Anime 3D**: Anime-proportioned characters with controlled cel shading and painted face shadows in softly lit, bloom-heavy, painterly-sky worlds. *Genshin Impact, Tales of Arise, Honkai: Star Rail* · `3d-models` · needs 3d-models
  - [sub] `anime-2d-faithful` **Hand-Drawn-Looking 3D**: 3D characters engineered to pass for hand-drawn anime frames, with drawn-on lines and stepped held-pose animation. *Guilty Gear Xrd -SIGN-, Dragon Ball FighterZ, Granblue Fantasy Versus* · `3d-models` · needs 3d-models
- [core] `painterly-3d` **Living Painting 3D**: Real-time 3D rendered to look like a painting: ink wash, watercolour or gouache with paper texture and brushy edges over the whole frame. *Ōkami, Valkyria Chronicles, Ni no Kuni: Wrath of the White Witch* · `code-3d`
- [core] `hand-painted-3d` **Hand-Painted 3D**: Chunky low-to-mid-poly models whose light, shadow, wear and colour are painted straight into their textures. *World of Warcraft, Torchlight, League of Legends* · `mixed` · needs 3d-models + image-gen
- [core] `stylized-pbr` **Animated-Film 3D**: Physically based light and materials on exaggerated, appealing shapes with clean simplified surfaces: an animated feature rendered live. *Overwatch, Fortnite, Sea of Thieves* · `3d-models` · needs 3d-models
- [core] `material-3d` **Material World 3D**: A 3D world that pretends to be made of one physical material: glossy toy plastic, hand-pinched clay or folded paper. *Tearaway, Fall Guys, Astro Bot* · `code-3d`
  - [sub] `toy-plastic` **Toy Box**: Rounded chunky shapes in candy-coloured glossy plastic, as if the world were a set of designer toys. *Fall Guys, Astro's Playroom, The Legend of Zelda: Link's Awakening* · `code-3d`
  - [sub] `claymation` **Clay World**: Everything looks hand-sculpted from clay: matte, soft, slightly lumpy, with fingerprints and tool marks and choppy stop-motion. *ClayFighter, The Neverhood, Armikrog* · `code-3d`
    - [sub] `clay-captured` **Photographed Clay**: Real clay models photographed frame by frame and used as sprites, with real fingerprints, lumpy motion and odd colours. *The Neverhood, Hylics, Hylics 2* · `mixed`
  - [sub] `papercraft-3d` **Paper World 3D**: A 3D world of folded, layered, cut and creased paper and card, with paper grain, white cut edges and folds. *LittleBigPlanet, Tearaway, Paper Mario: Color Splash* · `code-3d`
- [core] `cozy-3d` **Cozy 3D**: Soft rounded small worlds in pastel colours with gentle light, chunky cute characters and slow friendly motion. *Slime Rancher, A Short Hike, Animal Crossing: New Horizons* · `code-3d`

More:

- [more] `ink-line-3d` **Comic Line 3D**: Flat or barely shaded colour fields defined by drawn ink lines, sometimes with hatching, like a bande dessinée panel come to life. *XIII, Viewtiful Joe, Sable* · `code-3d`
  - [more] `comic-cel-3d` **Comic Book 3D**: 3D with thick ink lines drawn into the textures and comic-style shading, often with halftone dots. *XIII, Borderlands, MadWorld* · `mixed` · needs 3d-models

### Realistic 3D (3 core, 3 sub, 0 more) · [realistic-3d.md](realistic-3d.md)

- [core] `photoreal` **Photoreal**: Physically based materials, scanned surfaces and physically motivated light aimed at frames that could pass for photographs. *The Vanishing of Ethan Carter, Star Wars Battlefront, Resident Evil 7* · `3d-models` · needs 3d-models
  - [sub] `military-gritty` **War-Film Grit**: Scanned modern or historical warzones graded toward desaturated, contrasty war-film imagery with smoke, dust and shafts of light. *Star Wars Battlefront, Call of Duty: Modern Warfare, Escape from Tarkov* · `3d-models` · needs 3d-models
  - [sub] `bodycam` **Found Footage**: Realistic 3D seen through the optics and glitches of a wearable or handheld camera, so it reads as recorded video. *Unrecord, Bodycam* · `3d-models` · needs 3d-models
- [core] `grounded-real` **Grounded Realism**: Realistic people, materials and physics, but light, colour and composition art-directed like landscape painting or film. *Red Dead Redemption 2, God of War, The Last of Us Part II* · `3d-models` · needs 3d-models
- [core] `dark-fantasy` **Dark Fantasy Realism**: Realistically rendered but deliberately restrained mythic worlds, composed like fantasy illustration, with colossal silhouettes, mist and decay. *Bloodborne, Dark Souls III, Elden Ring* · `3d-models` · needs 3d-models
  - [sub] `horror-real` **Horror Realism**: Close, claustrophobic, low-key realistic rendering where wet, decaying surfaces and darkness carry the dread. *Resident Evil 7, Resident Evil 2 remake, Resident Evil Village* · `3d-models` · needs 3d-models

### Hybrid 2D/3D (4 core, 4 sub, 2 more) · [hybrid.md](hybrid.md)

- [core] `pixel-diorama` **Pixel Diorama**: 16-bit-style pixel sprites standing in a fully 3D, lit, miniature-looking world with soft focus at the top and bottom. *Octopath Traveler, Triangle Strategy, Live A Live remake* · `mixed`
  - [sub] `sprites-on-polygons` **Sprite Tactics Map**: Small pixel sprites standing on low-poly rotatable 3D terrain, with flat light and no post effects. *Grandia, Final Fantasy Tactics, Xenogears* · `mixed`
- [core] `pixel-3d` **3D Pixel Art**: A live 3D world rendered small and blown up with hard pixels, with 1-pixel outlines and toon light, so the moving 3D world reads as pixel art. *A Short Hike* · `code-3d`
- [core] `standees-3d` **Paper Standees**: Flat hand-drawn or paper-like characters and props standing up in a 3D space under a mostly fixed perspective camera. *Paper Mario, Paper Mario: The Thousand-Year Door, Don't Starve* · `mixed`
- [core] `prerendered` **Pre-Rendered**: Art rendered offline from 3D (or painted over renders) and shipped as images, with characters and effects composited on top. *Donkey Kong Country, Resident Evil, Diablo II* · `mixed` · needs 3d-models
  - [sub] `prerendered-cg` **90s CG Sprites**: Characters modelled and lit in 3D software, rendered offline and shipped as 2D sprites that keep a glossy CG volume. *Donkey Kong Country, Killer Instinct, StarCraft* · `mixed` · needs 3d-models
  - [sub] `fixed-camera-stills` **Pre-Rendered Rooms**: Real-time polygon characters walking through detailed still CG backgrounds, each room seen from a fixed dramatic angle that cuts as you move. *Resident Evil, Final Fantasy VII, Resident Evil 2* · `mixed` · needs 3d-models
  - [sub] `paintover-backdrops` **Painted-Over Backdrops**: Big hand-painted backgrounds made by painting over 3D renders, with small real-time characters and effects composited on top. *Baldur's Gate, The Temple of Elemental Evil, Pillars of Eternity* · `mixed` · needs image-gen

More:

- [more] `sprite-scaling` **Into-the-Screen Racer**: 2D sprites scaled by distance and a ground plane stretched toward the horizon to fake driving or flying into the screen. *Turbo, Space Harrier, Out Run* · `code-pixel`
- [more] `fmv` **Live Action**: Pre-recorded live-action or rendered video replaces or sits inside the game: whole video branches, actors on green screen over CG, or filmed actors as sprites. *Dragon's Lair, Night Trap, The 7th Guest* · `mixed`

<!-- tree:end -->

## How this version is organised

- **Core set:** 51 core styles; every other entry is a sub-style of one or marked "more". The ready-made sets in
  choosing.md use core styles only (the build checks it).
- **New core groups:** `moody-pixel` (promoted from the dithered sub-style of `hi-bit`; 2-colour gloom stays a note
  pointing to `one-bit`), `interface-game` (Paperwork Desk as the lead; Fake Desktop, Green Terminal, ASCII Dungeon
  under it), `retro-console-3d` (32-Bit Bright, 32-Bit Lo-Fi Horror, 64-Bit Soft), `material-3d` (Toy Box, Clay World
  with Photographed Clay, Paper World 3D), `prerendered` (90s CG Sprites, Pre-Rendered Rooms, Painted-Over Backdrops).
- **Merged:** `crayon-doodle` (crayon and chalk + notebook doodle); `collage` (its two sub-styles folded in).
- **Split:** the PS1 look into `ps1-bright` and `ps1-horror`; `retro-fps` into `retro-fps-sprites` and
  `retro-fps-models`.
- **Dropped:** the early-2000s 3D entry. **Became dials:** chunky density and heavy dither on `hi-bit`.
- **Prompts** may name console eras ("SNES-era", "PS1-era", "PICO-8"), never games, studios or artists.
- **Era pixel looks** default to 16:9 at the era's colour rules; the original screen is an option in each entry.
- **Gallery.** Each shipped example picture shows its style in a scene of the game type it is best known for (the
  entry's `scene` and `hud`). The `sample` line of an entry in a family file is a brief for the same style on one
  shared moment, the Lantern Path: a small traveller holding a lit lantern on a path at dusk beside a ruined stone
  gate, one creature approaching, one glowing pickup, 3 hearts top-left and a coin counter "0042" top-right. Use it
  to compare styles on one scene.

## Merged across the research notes

Each of these appeared in two or more of the notes and now has one home (the others point to it):

| Look | Home | Merged from |
|---|---|---|
| Pixel diorama | `pixel-diorama` (hybrid) | pixel, stylized 3D and hybrid notes; PS1-era sprite maps became its sub-style |
| 1-bit dither | `one-bit`, `one-bit-3d` (pixel) | pixel, graphic and stylized 3D notes |
| Silhouette | `silhouette`, `silhouette-colour` (graphic) | illustrative and graphic notes |
| Paper | `paper-cutout` (2D), `papercraft-3d` (3D world), `standees-3d` (flat figures in 3D) | four entries across illustrative, graphic, stylized 3D and hybrid |
| Claymation | `claymation`, `clay-captured` (stylized 3D, under `material-3d`) | illustrative, stylized 3D and hybrid notes |
| Collage | `collage` (photo collage and old-masters cut-out folded in) | illustrative and graphic notes |
| Flash cartoon | `flash-cartoon` (illustrative, under `tv-cartoon`) | illustrative and graphic notes |
| Vector glow and wireframe | `neon-vector` with `vector-line`, `wire-grid`, `wireframe-3d` | graphic and stylized 3D notes |
| 3D rendered as pixels | `pixel-3d` (live) and a method under `lit-pixel` (baked sprites) | pixel, stylized 3D and hybrid notes |
| Billboard sprites in first person | `retro-fps-sprites` (stylized 3D) | pixel, stylized 3D and hybrid notes |
| PS1 look and lo-fi realism | `ps1-bright`, `ps1-horror` under `retro-console-3d` | stylized 3D and realistic notes |
| Anime 3D and 3D posing as 2D | `anime-3d` with `anime-2d-faithful` | stylized 3D and hybrid notes |
| Photoreal and photogrammetry | `photoreal` (scanning is its method) | realistic notes |
| Isometric (flat, pixel, 3D) | a camera; `tri-tone-diorama` keeps the flat three-tone look | pixel, graphic, hybrid and genre notes |
| Tilt-shift diorama, CRT, layered 2D, 2.5D side-scroller | layers or cameras in choosing.md | stylized 3D, pixel and hybrid notes |

## Decisions

Settled before shipping. A group's card (`retro-console-3d`, `material-3d`, `prerendered`, `interface-game`) shows
the group's general look, as written, not its most typical sub-style. A ready-made set with no buildable alternate
(`iso-2d`, `first-person-3d`) runs one shorter for a creator without 3D models. Visual Novel stays a sub-style of
Anime Action. Photographed Clay keeps its third level, under Clay World. `soft-cel` stays separate from `toon-cel`.
The names stay as they are. Low-confidence entries ship with their `confidence` line, and none is hidden.
