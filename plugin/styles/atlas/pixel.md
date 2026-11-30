# Pixel family

Art on one visible pixel grid, shown at a whole-number scale. Every style here is drawn in plain code at its native
resolution (named palette ramps, ordered dither and outlines, in a game set up with `pixelriver scaffold --pixel-art`)
unless its route says otherwise, and every one obeys the crisp rules of `pixelriver-target-art`
references/pixel-art.md (one grid, integer scale, no blur, 1-bit alpha, light in hard bands). Generated pixel art
always goes through `pixelriver sprite clean --palette` before it ships.

What separates these styles in a picture: the logical resolution, the colours inside one sprite, the colours on
screen, whether dither or gradients appear, and the outline rule. Density (chunky or fine), dither (none, light,
heavy) and palette size are dials on every entry, not separate styles.

**Homed elsewhere:** pixel dioramas (`pixel-diorama`, hybrid.md), real-time pixelated 3D (`pixel-3d`, hybrid.md), Doom-style billboard
sprites (`retro-fps`, stylized-3d.md), PC-98-like anime portraits stay here. **Cameras, not styles:** isometric pixel
art, top-down RPG tiles and side-view platformer art are any style below seen through the `iso`, `three-quarter` or
`side` camera (choosing.md). **Era looks** default to 16:9 at the era's colour rules (the original screen is an option on each entry); their prompts may name the console era ("SNES-era"), never a game. **Layers, not styles:** CRT scanlines (`crt` layer in choosing.md). **A use, not a style:**
a demake is an era entry below applied to a modern subject. **A method, not a look:** 3D models rendered tiny without
anti-aliasing into sprite frames (the Dead Cells pipeline) is a production route of `lit-pixel` and `hi-bit`.

Hardware numbers come from the research notes' cited sources (NESdev, Wikipedia palette lists, Lexaloffle, Lospec);
`[unverified]` marks the ones they flagged; † marks years from general knowledge.

---

### `nes-8bit` · 8-Bit Console
- **aka:** "8-bit", retro 8-bit
- **search:** NES style, Famicom style
- **look:** Small, flat, high-contrast sprites in three colours each, on tile backgrounds, often against solid black.
- **feel:** punchy, nostalgic, simple
- **tree:** parent — · sub-styles `8bit-plus`, `micro-8bit`
- **tier:** core
- **tells:** 3 colours + transparent per sprite (often one is black, so sprites read dark-outlined); fixed ~54-colour master palette, ~25 on screen; 8x8 tile grid, characters 16x16 to 16x32; flat fills, no gradients; big solid-black backgrounds; 8x8 uppercase font and a black HUD bar
- **cameras:** side, top-down, three-quarter
- **genres:** platformer, adventure, shmup, rpg, arcade
- **tones:** nostalgic, whimsical
- **refs:** Super Mario Bros. (1985†), The Legend of Zelda (1986†), Castlevania (1986†), Mega Man 2 (1988†), Shovel Knight (2014, NES-inspired)
- **neighbours:** `8bit-plus`: more colours per sprite, rounder shading; `snes-16bit`: 15-colour palettes, soft ramps, gradients; `pocket-4shade`: 4 shades, no colour
- **axes:** technique pixel · key mid · lineshade outline-flat · temperature varies · post none
- **route:** `code-pixel` · 2d · drawn in plain code at native resolution, the palette locked to an NES-like master palette; a validator checks 3 colours + transparent per 8x8 sprite tile and 4 background subpalettes; Phaser + `pixelriver scaffold --pixel-art --short 180` (`--short 240` for the 4:3 option)
- **needs:** none
- **cook-off:** code-pixel (palette-locked); imagegen + `sprite clean` (heavy quantise, tends to come out 16-bit-ish)
- **defaults:** resolution 320x180 (16:9) with the era's colour rules; option: the original 256x240 (4:3) · dither light (background tiles only) · outline black, spent as one of the 3 sprite colours · shading flat or one shadow tone · palette fixed master palette, 3 + transparent per sprite · light implied, no gradients
- **prompt:** NES-era 8-bit console pixel art at a 320x180 logical resolution shown with hard square pixels, every pixel the same size. Each sprite uses only three colours plus transparent, from a limited fixed palette of flat saturated colours; characters 16 to 32 pixels tall with dark outlines; backgrounds built from 8x8 tiles on solid black; flat fills, no shading gradients, no anti-aliasing, no blur; blocky 8x8 uppercase pixel font in a black HUD bar.
- **avoid:** 16-bit, detailed, shading gradient, anti-aliasing, glow, bloom, soft light, pixelated, mosaic, retro (alone)
- **sample:** Side view. The traveller (16x24 px) on a tiled stone path by a ruined gate, one bat-like creature, a coin; solid-black sky with a few star pixels. Must show: 3-colour sprites, the black outline colour, 8x8 tiling, a black HUD bar with 3 hearts and "0042".
- **confidence:** high on hardware numbers; years †; sprite-flicker and frame counts [unverified]

### `8bit-plus` · 8-Bit Plus
- **aka:** late 8-bit
- **search:** Sega Master System style, PC Engine / TurboGrafx-16 style
- **look:** 8-bit proportions with brighter colours and two or three shades per material, so sprites look rounder and softer.
- **feel:** bright, chunky, cheerful
- **tree:** parent `nes-8bit` · sub-styles —
- **tier:** sub
- **tells:** 256x192 screen (Master System, 64-colour palette, 32 on screen) or 256x240 (PC Engine, 15 colours per sprite); 2-3 shade ramps per material; brighter pastel-to-saturated colour than NES; black outlines still common
- **cameras:** side, top-down
- **genres:** platformer, shmup, arpg
- **tones:** whimsical, nostalgic
- **refs:** Alex Kidd in Miracle World (1986†), Phantasy Star (1987†), Wonder Boy III: The Dragon's Trap (1989†), Castlevania: Rondo of Blood (1993†)
- **neighbours:** `nes-8bit`: 3 colours per sprite, flatter; `snes-16bit`: larger sprites, more parallax and ramps
- **axes:** technique pixel · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `code-pixel` · 2d · drawn in plain code at native resolution with a 64-colour master palette (SMS) or a 15-colours-per-sprite validator (PC Engine)
- **needs:** none
- **cook-off:** code-pixel; imagegen + `sprite clean`
- **defaults:** resolution 320x180 (16:9) with the era's colour rules; option: the original 256x192 (4:3) · dither light · outline black · shading 2-3 tones per material · palette 64-colour master, 32 on screen · light top-left, implied
- **prompt:** Sega Master System and PC Engine era 8-bit pixel art at a 320x180 logical resolution shown with hard square pixels, every pixel the same size. Small rounded sprites with black outlines and two or three shades per material, bright saturated palette of about 32 colours on screen, simple tile backgrounds, light from the top-left; no anti-aliasing, no blur, no smooth gradients.
- **avoid:** 3-colour sprites, 16-bit, gradient, realistic, painterly, pixelated
- **sample:** Side view, the Lantern Path moment: traveller, creature, coin, gate. Must show: 2-3 shade rounded sprites with black outline, a bright sky colour, 4:3 framing, a tile-bordered HUD.
- **confidence:** medium; palette counts cited, the visual result is inferred from the limits

### `micro-8bit` · 8-Bit Home Computer
- **aka:** "attribute clash"
- **search:** C64 style, ZX Spectrum style, MSX / CPC look
- **look:** Odd fixed palettes and platform quirks: colour that changes in 8x8 blocks, wide pixels, heavy dither.
- **feel:** quirky, raw, retro
- **tree:** parent `nes-8bit` · sub-styles —
- **tier:** sub
- **tells:** Spectrum: 256x192, 15 colours, 2 colours per 8x8 cell (attribute clash), saturated primaries on black; C64: 320x200 with 16 muted brownish colours, multicolour mode with 2:1 wide pixels and heavy dither [unverified details]; flick-screen rooms
- **cameras:** side, iso, top-down
- **genres:** platformer, arcade, adventure, shmup
- **tones:** nostalgic, whimsical
- **refs:** Manic Miner (1983†), Impossible Mission (1984†), Head Over Heels (1987†), Turrican (1990†)
- **neighbours:** `nes-8bit`: square pixels, sprite hardware, its own palette; `dos-vga`: later, more colours
- **axes:** technique pixel · key mid · lineshade dither · temperature varies · post none
- **route:** `code-pixel` · 2d · drawn in plain code at native resolution, plus a renderer rule: 2 colours per 8x8 cell (Spectrum) or draw at 160x200 and show 2:1 (C64)
- **needs:** none
- **cook-off:** code-pixel only (the cell rule is mechanical; image models cannot hold it)
- **defaults:** resolution 320x180 (16:9) with the platform's cell or wide-pixel rule; option: the original 256x192 (Spectrum) or 320x200 (C64) · dither heavy (C64) / none (Spectrum) · outline none, colour cells do the separation · shading 1-2 tones · palette fixed 15 or 16 · light flat
- **prompt:** ZX Spectrum era 8-bit home computer pixel art at a 320x180 logical resolution with hard square pixels. Bright primary colours on black, each 8x8 block of the screen holding only two colours so colour clashes where sprites overlap scenery, small monochrome character sprites, flick-screen room framing; no anti-aliasing, no gradients, no blur.
- **avoid:** console, 16-bit, smooth, gradient, soft shading, pixelated
- **sample:** Side view, one flick-screen room: traveller on brick platforms, creature, coin, gate. Must show: two colours per 8x8 cell with visible clash where the traveller crosses a coloured block, primaries on black, a text-line score at the top.
- **confidence:** medium; the cell and wide-pixel rules are unverified

### `pocket-4shade` · Pocket 4-Shade
- **aka:** pea-soup green, 2-bit
- **search:** Game Boy style, DMG palette, GB Studio style
- **look:** A small square-ish screen in exactly four shades of green (or grey), outlined in the darkest shade.
- **feel:** cosy, nostalgic, tiny
- **tree:** parent — · sub-styles `gbc`
- **tier:** core
- **tells:** 160x144; exactly 4 shades (classic ramp #081820 #346856 #88c070 #e0f8d0, or greys); darkest shade outlines everything; flat bands, at most a checkerboard dither; 8x8 tiles, tile-bordered dialogue boxes; low frame counts
- **cameras:** three-quarter, side
- **genres:** rpg, adventure, puzzle, platformer
- **tones:** nostalgic, cozy, melancholic
- **refs:** Tetris (1989†), Kirby's Dream Land (1992†), The Legend of Zelda: Link's Awakening (1993†), Pokémon Red/Green (1996†)
- **neighbours:** `one-bit`: 2 tones, must dither; `gbc`: same screen with per-tile colour; `nes-8bit`: wider screen, colour
- **axes:** technique pixel · key mid · lineshade outline-flat · temperature mono · post none
- **route:** `code-pixel` · 2d · drawn in plain code with a palette of 4 indices; `--short 144` widescreen, or the original 160x144 as fixed framing letterboxed at the largest integer scale (pixel-art.md section 5)
- **needs:** none
- **cook-off:** code-pixel; imagegen + `sprite clean` to exactly 4 colours
- **defaults:** resolution 256x144 (16:9) with exactly 4 shades; option: the original 160x144, letterboxed · dither light (checkerboard only) · outline darkest shade · shading flat bands, 4 tones total · palette exactly 4 · light implied by the lightest shade
- **prompt:** Original Game Boy era pixel art at a 256x144 logical resolution, hard square pixels, every pixel the same size, using exactly four shades of yellow-green (#081820, #346856, #88c070, #e0f8d0) and nothing else. Darkest shade outlines every sprite, flat shading bands, 8x8 tiles, a tile-bordered text box; no other colours, no gradients, no anti-aliasing, no blur.
- **avoid:** colour, gradient, LCD glow, screen bezel, backlit, realistic, pixelated
- **sample:** Three-quarter top-down: traveller with lantern on a path, gate, one creature, a chest. Must show: exactly 4 shades, darkest-shade outlines, the 160x144 frame letterboxed, a bordered dialogue box.
- **confidence:** high on palette and resolution; tile and sprite sizes [unverified]

### `gbc` · Pocket Colour
- **aka:** 8-bit handheld colour
- **search:** Game Boy Color style
- **look:** The pocket screen with small four-colour palettes per tile, giving bright blocky zones of colour.
- **feel:** bright, compact, playful
- **tree:** parent `pocket-4shade` · sub-styles —
- **tier:** sub
- **tells:** 160x144; background tiles 4 colours each, sprites 3 + transparent; colour changes at tile edges; flat fills, dark outlines, saturated picks; up to ~56 colours on screen ("citation needed" in the source)
- **cameras:** three-quarter, side
- **genres:** rpg, adventure, platformer
- **tones:** whimsical, nostalgic
- **refs:** Pokémon Gold/Silver (1999†), Wario Land 3 (2000†), The Legend of Zelda: Oracle of Seasons/Ages (2001†)
- **neighbours:** `pocket-4shade`: no colour; `nes-8bit`: wider screen, fixed master palette
- **axes:** technique pixel · key bright · lineshade outline-flat · temperature warm · post none
- **route:** `code-pixel` · 2d · drawn in plain code at native resolution, plus a palette-per-8x8-tile validator
- **needs:** none
- **cook-off:** code-pixel only (per-tile palettes)
- **defaults:** resolution 256x144 (16:9) with the per-tile palette rule; option: the original 160x144, letterboxed · dither none · outline dark · shading flat · palette 4 per background tile, 3 + transparent per sprite · light implied
- **prompt:** Game Boy Color era pixel art at a 256x144 logical resolution, hard square pixels. Each 8x8 tile uses only four bright flat colours, sprites three colours plus transparent with dark outlines, colour zones change at tile edges; no gradients, no soft shading, no anti-aliasing.
- **avoid:** 16-bit, gradient, soft shading, painterly, pixelated
- **sample:** Three-quarter top-down Lantern Path: grass, path, gate, creature, chest. Must show: colour changing at 8x8 tile edges, 3-colour sprites, the 160x144 frame.
- **confidence:** medium

### `snes-16bit` · 16-Bit Classic
- **aka:** "16-bit", 16-bit JRPG look
- **search:** SNES / Super Famicom style
- **look:** Rich but soft colour with smooth shading ramps, gentle translucency and blue-gradient menus.
- **feel:** warm, nostalgic, storybook
- **tree:** parent — · sub-styles `genesis-16bit`, `gba`
- **tier:** core
- **tells:** 256x224 (stretched about 8:7 on a CRT); up to 15 colours per sprite, up to 256 on screen; 3-5 step ramps per material with hand anti-aliasing; dark coloured outlines and selective outlines; light dither in skies; translucent fog, water and shadows; blue gradient window boxes in RPGs
- **cameras:** three-quarter, side
- **genres:** jrpg, adventure, platformer, metroidvania, racing
- **tones:** nostalgic, cozy, heroic
- **refs:** Super Mario World (1990†), The Legend of Zelda: A Link to the Past (1991†), Super Metroid (1994†), Chrono Trigger (1995†), Sea of Stars (2023†, homage)
- **neighbours:** `genesis-16bit`: wider screen, fewer colours, crunchier contrast and more dither; `gba`: smaller, brighter; `hi-bit`: no per-tile limits, widescreen, modern light
- **axes:** technique pixel · key mid · lineshade outline-banded · temperature warm · post none
- **route:** `code-pixel` · 2d · drawn in plain code with named 15-colour sprite ramps; `pixelriver scaffold --pixel-art --short 216` (`--short 224` for the 4:3 option)
- **needs:** none
- **cook-off:** code-pixel; imagegen + `sprite clean` (15-colour sprites survive quantisation well); pixel-art service
- **defaults:** resolution 384x216 (16:9) with the era's colour rules; option: the original 256x224 (4:3) · dither light (skies, gradients) · outline dark coloured, selective · shading 3-5 step soft ramps, hand AA · palette 15 per sprite, ≤256 on screen · light soft warm top-left, translucent overlays as hard bands
- **prompt:** SNES-era 16-bit console pixel art at a 384x216 logical resolution shown with hard square pixels, every pixel the same size. Soft warm palette, sprites of up to 15 colours with 3-5 step shading ramps and dark coloured selective outlines, hand-placed anti-aliasing inside sprites, light dithering in the sky, light from the top-left, a blue gradient menu box; no blur, no smooth digital gradients, no anti-aliased outer edges.
- **avoid:** 8-bit, HD, high resolution, smooth gradient, 3D, cel-shaded, pixelated, digital painting
- **sample:** Three-quarter top-down Lantern Path at dusk: traveller (16x24), gate, creature, chest, a lamp glow as hard bands. Must show: 3-5 step ramps, coloured outlines, dithered sky, a blue gradient dialogue box.
- **confidence:** high on hardware numbers; translucency and Mode 7 details [unverified]

### `genesis-16bit` · 16-Bit Arcade Punch
- **aka:** contrasty 16-bit, dithered 16-bit
- **search:** Mega Drive / Genesis style, 16-bit Sega look
- **look:** A wider screen with fewer colours, so the art is darker, contrastier and more dithered.
- **feel:** fast, loud, edgy
- **tree:** parent `snes-16bit` · sub-styles —
- **tier:** sub
- **tells:** 320x224; 4 palette lines of 16 colours (61 on screen) from 512; strong contrast; dither (often vertical lines) faking extra tones [unverified]; bold black outlines; saturated primaries; fast parallax
- **cameras:** side
- **genres:** platformer, beat-em-up, run-and-gun, shmup
- **tones:** nostalgic, gritty
- **refs:** Sonic the Hedgehog (1991†), Streets of Rage 2 (1992†), Gunstar Heroes (1993†), Sonic Mania (2017†)
- **neighbours:** `snes-16bit`: more colours, softer; `arcade-sprite`: bigger sprites, more frames
- **axes:** technique pixel · key dark · lineshade dither · temperature split · post none
- **route:** `code-pixel` · 2d · drawn in plain code with a whole-screen budget of 4 ramps x 16 and heavy ordered dither
- **needs:** none
- **cook-off:** code-pixel; imagegen + `sprite clean`
- **defaults:** resolution 384x216 (16:9) with the 4 x 16 palette budget; option: the original 320x224 · dither heavy (ordered) · outline bold black · shading 2-3 hard tones · palette 4 lines x 16 · light hard, high contrast
- **prompt:** Sega Mega Drive era 16-bit action pixel art at a 384x216 logical resolution with hard square pixels. High contrast, darker palette limited to four 16-colour palettes, ordered dither faking extra tones, bold black outlines, saturated primary accents, layered parallax background; no anti-aliasing, no blur, no smooth gradients.
- **avoid:** pastel, soft, gradient, glow, painterly, pixelated
- **sample:** Side view, Lantern Path as a fast beat: traveller mid-run, creature leaping, coin, gate, 3 parallax layers. Must show: dithered shadows, black outlines, high contrast, a 320-wide frame.
- **confidence:** medium; the dither habit is inferred

### `gba` · Bright Handheld
- **aka:** 32-bit handheld, Advance-era pixel art
- **search:** Game Boy Advance style
- **look:** 16-bit-class art on a small screen, pushed brighter and more saturated with clean outlines and cel-like shading.
- **feel:** bright, clean, upbeat
- **tree:** parent `snes-16bit` · sub-styles —
- **tier:** sub
- **tells:** 240x160 [unverified]; lifted values and saturation (unlit screen habit, [unverified]); clean dark coloured outlines; 2-3 tone cel-like shading; small chibi field sprites; rich animation in action games
- **cameras:** three-quarter, side
- **genres:** tactics, rpg, metroidvania, platformer
- **tones:** whimsical, heroic
- **refs:** Advance Wars (2001), Golden Sun (2001†), Metroid Fusion (2002†), Castlevania: Aria of Sorrow (2003†), The Legend of Zelda: The Minish Cap (2004†)
- **neighbours:** `snes-16bit`: darker, larger screen; `hi-bit`: no limits
- **axes:** technique pixel · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `code-pixel` · 2d · drawn in plain code as `snes-16bit` is, with values one step lighter than its ramps
- **needs:** none
- **cook-off:** code-pixel; imagegen + `sprite clean`; pixel-art service
- **defaults:** resolution 288x162 (16:9) with lifted handheld values; option: the original 240x160 (3:2) · dither none · outline clean dark coloured · shading 2-3 cel tones · palette bright, lifted values · light flat, bright
- **prompt:** Game Boy Advance era pixel art at a 288x162 logical resolution, hard square pixels, every pixel the same size. Bright saturated light-valued palette, clean dark coloured outlines, 2-3 tone cel shading, small chibi character sprites on crisp tiles; no dither, no blur, no anti-aliasing.
- **avoid:** dark, gritty, realistic, green four-shade, pixelated
- **sample:** Three-quarter Lantern Path in daylight: traveller, gate, creature, chest. Must show: lifted bright palette, 2-3 tone cel shading, clean coloured outlines, 3:2 frame.
- **confidence:** medium; resolution and palette habit [unverified]

### `arcade-sprite` · Arcade Fighter Sprites
- **aka:** fighting-game sprites
- **search:** Neo Geo style, CPS sprite style, Metal Slug style
- **look:** Big, densely animated characters with rich shading, exaggerated poses, smears and flying debris.
- **feel:** explosive, lavish, kinetic
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** characters 80-120+ px tall [unverified]; many frames per move; colour-shift ("sub-pixel") idles that breathe; multi-step ramps; dark coloured outlines; smear frames; debris and particle sprites; 320x224 to 384x224 screens [conflicting sources]
- **cameras:** side
- **genres:** fighting, run-and-gun, beat-em-up, shmup
- **tones:** heroic, gritty, whimsical
- **refs:** Street Fighter II (1991†), Metal Slug (1996†), Street Fighter III: 3rd Strike (1999†), Garou: Mark of the Wolves (1999†)
- **neighbours:** `genesis-16bit` / `snes-16bit`: smaller sprites, fewer frames; `hi-bit`: same density with free palette and modern light
- **axes:** technique pixel · key mid · lineshade outline-banded · temperature warm · post none
- **route:** `mixed` · 2d · image-gen keyframes cleaned with `sprite clean` and animated with the strip method, or a rigged 3D model baked to tiny un-anti-aliased frames; effects, debris and the stage are drawn in code
- **needs:** `image-gen` · optional: 3d-models (baked route)
- **cook-off:** imagegen one-row strip + `sprite clean`; 3D model baked to pixel frames; pixel-art service with animation
- **defaults:** resolution 384x216 (16:9) near the arcade width; option: 384x224 or 320x224 [unverified board sizes] · dither none · outline dark coloured · shading rich 4-6 step ramps · palette rich per sprite · light strong key, rim
- **prompt:** Neo Geo and CPS arcade-era fighting-game pixel art at a 384x216 logical resolution, hard square pixels, every pixel the same size. Large detailed character sprites about half the screen height in exaggerated action poses, rich 4-6 step shading ramps, dark coloured outlines, a smear frame on the attack, flying debris and spark sprites, a detailed animated stage behind; no anti-aliasing, no blur.
- **avoid:** chibi, minimal, 8-bit, vector, flash animation, smooth, digital painting, pixelated
- **sample:** Side view, the Lantern Path as a duel: a large traveller (about 100 px) swinging the lantern at a large creature, sparks, debris. Must show: big sprites, smear frame, rich ramps, a fighting-game HUD with two health bars and a timer.
- **confidence:** medium; resolutions conflict across sources; animation cost is the known problem

### `pc98-anime` · 90s Computer Anime
- **aka:** Japanese computer visual-novel style
- **search:** PC-98 style, PC-98 aesthetic
- **look:** High-resolution 16-colour anime illustration with dense patterned dither and neon or pastel accents.
- **feel:** moody, nostalgic, stylish
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** 640x400; exactly 16 colours from a 4,096-colour space; heavy ordered (Bayer) dither in shadows and backgrounds; solid saturated colours for lights and UI; thin dark anime line art; big character portraits; cel skin with dithered transitions
- **cameras:** front, top-down
- **genres:** visual-novel, adventure, shmup
- **tones:** nostalgic, neon, melancholic
- **refs:** Policenauts (1994†, PC-98 version), YU-NO (1996†), the PC-98 Touhou games (1996†-1998†), VA-11 Hall-A (2016†, homage claim unverified)
- **neighbours:** `dos-vga`: lower resolution, Western comic look; `moody-pixel`: the dither technique without anime
- **axes:** technique pixel · key dark · lineshade dither · temperature cool · post none
- **route:** `imagegen` · 2d · anime art generated, then posterised in code to a fixed 16-colour palette with one ordered-dither matrix on a 640x400 canvas; UI and text drawn in code or in the DOM
- **needs:** `image-gen`
- **cook-off:** imagegen + 16-colour posterise and ordered dither in code; code-pixel for backgrounds only
- **defaults:** resolution 640x360 (16:9) with exactly 16 colours; option: the original 640x400 · dither heavy (Bayer) · outline thin dark line art · shading cel with dithered transitions · palette exactly 16 · light neon accents
- **prompt:** NEC PC-98 era Japanese computer adventure pixel art at a 640x360 logical resolution, hard square pixels, exactly 16 colours. A large anime character portrait with thin dark line art and cel-shaded skin, shadows and backgrounds rendered with dense ordered checkerboard dithering, solid saturated neon accents in lights and the interface, a text box below; no smooth gradients, no anti-aliasing, no blur.
- **avoid:** modern anime, cel-shaded 3D, soft gradients, watercolour, HD, glossy, pixelated
- **sample:** Front view: the traveller as a bust portrait in a lantern-lit ruined gateway at night, creature eyes in the dark behind. Must show: exactly 16 colours, ordered dither in shadows, neon lantern accent, a bottom text box with a name plate.
- **confidence:** medium; specs come from community and vendor sources read via search summaries

### `dos-vga` · DOS Adventure
- **aka:** VGA 256-colour, point-and-click era, "cinematic platformer" look
- **search:** Amiga look
- **look:** Rich near-painted backgrounds in 256 colours with small characters, like an early-1990s point-and-click adventure.
- **feel:** storied, warm, curious
- **tree:** parent — · sub-styles `ega-dither`
- **tier:** core
- **tells:** 320x200; 256 colours from a huge palette; smooth painted pixel backgrounds; small characters (about 30-50 px tall [unverified]) against detailed scenes; rotoscoped fluid motion in cinematic platformers [unverified]; verb or icon interface bar
- **cameras:** side, fixed
- **genres:** point-and-click, adventure, platformer
- **tones:** nostalgic, whimsical, melancholic
- **refs:** The Secret of Monkey Island (1990†), Another World (1991†), Flashback (1992), Day of the Tentacle (1993†), Thimbleweed Park (2017†)
- **neighbours:** `pc98-anime`: higher resolution, anime; `painterly-pixel`: modern, often with dynamic light; `snes-16bit`: tile-based, smaller palettes
- **axes:** technique pixel · key mid · lineshade soft-painted · temperature warm · post none
- **route:** `code-pixel` · 2d · backgrounds drawn in plain code as layered scenes with the pixel kit (`pixelriver pixel add`: named ramps, banded light); optional image-gen backgrounds quantised to the ramps with `sprite clean`; characters drawn in code
- **needs:** none · optional: image-gen (backgrounds)
- **cook-off:** code-pixel; imagegen backgrounds + palette snap
- **defaults:** resolution 320x180 (16:9) with 256 colours; option: the original 320x200 · dither light · outline sparse, dark coloured on characters · shading painted ramps in backgrounds · palette 256 · light painted, warm
- **prompt:** DOS VGA and Amiga era point-and-click adventure pixel art at a 320x180 logical resolution, hard square pixels, every pixel the same size. A richly painted pixel background in about 256 colours with warm light, small characters about a quarter of the screen tall, a verb-and-inventory interface bar along the bottom; no anti-aliasing, no blur, no smooth digital gradients.
- **avoid:** console, 8-bit, chibi, HD, digital painting, pixelated
- **sample:** Side-on scene: the ruined gate at dusk as a full painted room, the traveller small at the left, the creature half-hidden, an interface bar with verbs and an inventory slot holding the lantern. Must show: 256-colour painted background, small characters, the bottom interface.
- **confidence:** medium

### `ega-dither` · 16-Colour PC
- **aka:** EGA 16-colour, early PC adventure
- **look:** The adventure layout in 16 fixed colours, with patterned dither standing in for every gradient.
- **feel:** crunchy, quaint, retro
- **tree:** parent `dos-vga` · sub-styles —
- **tier:** sub
- **tells:** 320x200; the fixed 16-colour PC palette; ordered-dither skies and shadows; hard flat colour elsewhere
- **cameras:** side, fixed
- **genres:** point-and-click, adventure
- **tones:** nostalgic
- **refs:** Maniac Mansion (1987†), The Secret of Monkey Island (1990†, 16-colour version)
- **neighbours:** `dos-vga`: 256 colours and smooth painting; `moody-pixel`: moody modern dither
- **axes:** technique pixel · key mid · lineshade dither · temperature varies · post none
- **route:** `code-pixel` · 2d · drawn in plain code with the pixel kit (`pixelriver pixel add`), a fixed 16-colour palette and heavy ordered dither
- **needs:** none
- **cook-off:** code-pixel only
- **defaults:** resolution 320x180 (16:9) in the fixed 16 colours; option: the original 320x200 · dither heavy (ordered) · outline none · shading dithered pairs · palette fixed 16 · light flat
- **prompt:** DOS EGA era adventure pixel art in the fixed 16-colour EGA palette at a 320x180 logical resolution, hard square pixels. Skies and shadows built from ordered checkerboard and line dither between two palette colours, flat hard colour elsewhere, small characters, a text parser line at the bottom; no gradients, no anti-aliasing, no blur.
- **avoid:** 256 colours, smooth, painterly, HD, pixelated
- **sample:** The dos-vga scene in 16 colours. Must show: ordered-dither sky bands, the fixed 16-colour palette, a parser line.
- **confidence:** medium

### `fantasy-console` · Tiny Console
- **aka:** palette-locked, "16-colour"
- **search:** PICO-8 style, TIC-80 style
- **look:** A tiny square screen and one fixed 16-colour palette, with 8x8 sprites and flat colour.
- **feel:** cute, tight, jam-game
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** 128x128; the 16-colour palette #000000 #1D2B53 #7E2553 #008751 #AB5236 #5F574F #C2C3C7 #FFF1E8 #FF004D #FFA300 #FFEC27 #00E436 #29ADFF #83769C #FF77A8 #FFCCAA (navy rather than grey darks); 8x8 sprites; black or navy outlines; flat shading
- **cameras:** side, top-down
- **genres:** arcade, platformer, puzzle
- **tones:** cute, whimsical, nostalgic
- **refs:** Celeste Classic (2015†), PICO-8 jam games
- **neighbours:** `nes-8bit`: per-sprite limits instead of one named palette; `hi-bit` at its chunky dial: density without the lock
- **axes:** technique pixel · key bright · lineshade outline-flat · temperature warm · post none
- **route:** `code-pixel` · 2d · drawn in plain code with the palette set to the 16 hexes; 240x135 widescreen, or the console's 128x128 as fixed framing letterboxed
- **needs:** none
- **cook-off:** code-pixel only (exact palette check)
- **defaults:** resolution 240x135 (16:9) with the 16-colour palette; option: the original 128x128, letterboxed · dither light · outline black or navy · shading flat, 1 shadow tone · palette exactly the 16 hexes · light flat
- **prompt:** PICO-8 fantasy-console pixel art at a 240x135 logical resolution, hard square pixels, every pixel the same size, using only these 16 colours: #000000 #1D2B53 #7E2553 #008751 #AB5236 #5F574F #C2C3C7 #FFF1E8 #FF004D #FFA300 #FFEC27 #00E436 #29ADFF #83769C #FF77A8 #FFCCAA. 8x8 sprites with black or navy outlines, flat colours, a small square frame; no other colours, no gradients, no anti-aliasing.
- **avoid:** 16-bit, detailed, gradient, pastel, off-palette colours, pixelated
- **sample:** Square side view of the Lantern Path: tiny traveller, gate, creature, coin, 3 hearts. Must show: only the 16 hexes, 8x8 sprites, the 128x128 square framing.
- **confidence:** high (palette and resolution cited)

### `hi-bit` · Modern Pixel
- **aka:** hi-bit, HD pixel art, neo-retro, modern pixel art
- **look:** Fine modern pixel art with no hardware limits: widescreen, many layers, rich colour, light that spills and glows.
- **feel:** polished, atmospheric, alive
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** one fixed grid at 640x360 (fine) shown at an integer scale; hue-shifted ramps, 32-128+ colours; selective coloured outlines; layered parallax with air between layers; light pools and glows as hard bands; particles and screen shake on the grid; lived-in specific detail. **Dials, not entries:** density (fine 640x360 by default; chunky 320x180 with 28-32 px sprites, 1-2 shade shading and bold silhouettes, as in Downwell, Minit, Loop Hero, Vampire Survivors) and dither (`none`, `light`, `heavy`; at heavy the look becomes `moody-pixel`)
- **cameras:** side, three-quarter, top-down, iso
- **genres:** platformer, metroidvania, roguelite, adventure, rpg, life-sim
- **tones:** cozy, melancholic, heroic, eerie
- **refs:** Owlboy (2016), Celeste (2018), Hyper Light Drifter (2016†), Dead Cells (2018†), Blasphemous 2 (2023)
- **neighbours:** `snes-16bit`: hardware limits, 4:3; `painterly-pixel`: more colours, soft clusters, light painted in; `lit-pixel`: engine lights on normal-mapped sprites
- **axes:** technique pixel · key mid · lineshade outline-banded · temperature split · post none
- **route:** `code-pixel` · 2d · PixelRiver's default pixel look, drawn in plain code with the pixel kit (`pixelriver pixel add`) at native resolution: named palette ramps, ordered dither, outlines, banded light and parallax layers composed into one frame, on Phaser with `pixelriver scaffold --pixel-art`; generated assets only through `sprite clean --palette`
- **needs:** none · optional: image-gen, pixel-art service
- **cook-off:** code-pixel; imagegen + `sprite clean`; pixel-art service; 3D model baked to pixel frames for heavy animation
- **defaults:** resolution 640x360 (dial: 320x180 chunky; a creator's picture's measured grid wins) · dither light (at most: only where the target shows dither, on flat fills, never in air or haze it draws as clean bands; a banded or clean target wants none, so measure it first with pixel stats; dial: none or heavy) · outline 1 px coloured selective, darker on the shadow side · shading 3-5 step hue-shifted ramps · palette 32-128+, one ramp per material and light · light key light plus warm secondary spill, 2-4 hard bands
- **prompt:** Modern pixel art for a 2D game at a 640x360 logical resolution, shown with hard square pixels, every pixel the same size, no anti-aliasing, no blur, no smooth gradients. Hue-shifted colour ramps (shadows cool, highlights warm), 1-pixel coloured selective outlines on sprites, several parallax layers with haze between them drawn as stepped bands, a warm lamp light spilling onto nearby surfaces in 2-4 hard-edged bands, specific lived-in detail in every material.
- **avoid:** 8-bit, retro console, pixelated, mosaic, voxel, low poly, smooth digital painting, glow on sprites, soft shadows, bokeh, depth of field
- **sample:** Side view at dusk, the full Lantern Path: traveller (about 44 px) holding a lantern whose light spills in hard bands, ruined gate with chipped stone courses, a creature, a glowing pickup, 3 parallax layers with banded mist. Must show: 640x360 grid at integer scale, ramps, selective outlines, banded light, HUD hearts and coin counter.
- **confidence:** high as PixelRiver's default; "hi-bit" has no authoritative definition

### `moody-pixel` · Moody Dithered Pixel
- **aka:** heavy ordered dither, ditherpunk, Bayer-dither style, dithered gloom
- **look:** Dark pixel art where patterned dither carries the fog, the glow of lamps and every shadow.
- **feel:** eerie, textured, foreboding
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** a dark low-key palette (dark named ramps in small even, hue-shifted steps, plus a separate additive light colour); one ordered (Bayer 4x4) matrix for fog, glows and shadows, anchored to the screen or to each light so it never swims; lamp and fire light as an UNBANDED dither falloff (every level down to 1/16) laid over sky, stone and fog alike; drifting dotted fog layers and a front fog wisp; masonry dissolving into a dithered dark core; cast shadows dithered down and away from the light; heavy dither at all four frame edges (a vignette over everything); about 9-17% of the frame's pixels in an ordered pattern. Deliberately breaks the "dither sparingly" rule. The extreme form is 2-colour gloom (near-black and one tint), which is `one-bit` with a horror tone
- **cameras:** side, three-quarter, iso, first-person, fixed
- **genres:** horror, adventure, roguelite, metroidvania
- **tones:** eerie, grim, melancholic, cozy
- **refs:** World of Horror (2023†), Return of the Obra Dinn (2018†, as the 2-colour extreme)
- **neighbours:** `one-bit`: only 2 colours; `hi-bit`: clean clusters, dither only on flat fills; `ega-dither`: fixed bright PC palette
- **axes:** technique pixel · key dark · lineshade dither · temperature cool · post none
- **route:** `code-pixel` · 2d · drawn in plain code with the pixel kit (`pixelriver pixel add`) following the recipe `pixelriver-target-art` references/recipes/moody-pixel.md, at native resolution with heavy ordered dither on one Bayer 4x4 matrix: a dark palette of named ramps plus additive light colours, light presets, unbanded additive light glows, a fog stack with a mist stripe and a fade at the figures' feet, a dark core in the masonry, classic cast shadows, a vignette that never adds ink, and lifted edges; measured by the share of the frame in an ordered pattern and by rim and light statistics, with speckle as information only
- **needs:** none
- **cook-off:** code-pixel only (image models never hold one consistent matrix; a generated reference is a mood guide only)
- **defaults:** resolution 320x180 (640x360 for finer detail) · dither heavy (one Bayer 4x4 matrix, grid-aligned; 9-17% of the frame ordered, heaviest at the edges) · outline near-black or none · shading dither between adjacent ramp steps · palette 20-24 dark named ramps of 5-8 hue-shifted steps (about 120-150 colours in a whole frame), plus dim additive light colours · light 1-3 warm sources as unbanded dithered falloff against cold fog, cut only by sprites
- **value:** mean luminance 18-36 · near-black (luminance < 40) at least 75% of pixels · bottom third mean luminance at most 24 · colours in a code-drawn frame at least 90
- **prompt:** Heavily dithered dark pixel art for a 2D game at a 320x180 logical resolution, hard square pixels, every pixel the same size. A deep night: most of the frame in the dark steps of a low-key palette of dark ramps in small even steps, the near-black only in shadows, cores and outlines; sky, ground and walls dark but with visible detail, light only in many small warm pools (lamps, windows, flames); fog thin and dark, never a lit cloud or fog sea; fog, lamp glows and shadows all made from one regular ordered dither pattern aligned to the pixel grid, a warm lantern light thinning through ever sparser dots into cold blue fog, the frame's edges darkened through the same dither; no smooth gradients, no film grain, no random noise, no anti-aliasing, no blur.
- **avoid:** film grain, noise, halftone dots, smooth gradient, bokeh, volumetric light, pixelated, random speckle, daylight, twilight, sunset glow, pastel colours, bright sky, evenly lit
- **sample:** Side view at night: the traveller with a lantern in dithered fog by the gate, the light falling off through the dither, the creature emerging from the dark. Must show: one consistent ordered dither for fog, glow and shadow, a dark palette, a crisp grid.
- **confidence:** high for the code route (two independent builds reached the look from these rules); the reference list is short

### `painterly-pixel` · Painted Pixel
- **aka:** pixel painting, high-colour pixel art, illustrative pixel art
- **look:** Still on a strict grid, but with many colours and soft little clusters, so from a distance it reads like a painting.
- **feel:** lush, dreamy, luminous
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** small-cluster "pointillist" handling; 64-128+ hue-shifted colours; soft manual AA; outlines absent or selective; strong atmospheric perspective; layered warm and cool light; the grid stays visible up close
- **cameras:** side, three-quarter
- **genres:** adventure, metroidvania, narrative
- **tones:** melancholic, cozy, heroic
- **refs:** Owlboy (2016), Eastward (2021), Blasphemous 2 (2023), The Last Night (in development)
- **neighbours:** `hi-bit`: cleaner clusters, fewer colours; `lit-pixel`: the light comes from the engine; `luminous-painted`: no grid at all (the main failure risk)
- **axes:** technique pixel · key mid · lineshade soft-painted · temperature split · post fog
- **route:** `code-pixel` · 2d · scenes drawn in plain code with the pixel kit (`pixelriver pixel add`), wide ramps and many light maps; or image-gen then grid-snap and palette-snap (64-128 colours) with `sprite clean`; never accept soft brush edges
- **needs:** none · optional: image-gen
- **cook-off:** code-pixel; imagegen + `sprite clean` + cluster cleanup
- **defaults:** resolution 640x360 · dither light · outline none or selective · shading many-step ramps, soft small clusters · palette 64-128+ · light layered atmospheric, warm against cool
- **prompt:** Painterly pixel art for a 2D game at a 640x360 logical resolution, on a strict grid of hard square pixels, every pixel the same size. A high colour count in soft small pixel clusters, hue-shifted ramps, hand-placed anti-aliasing inside shapes, deep atmospheric perspective with far layers fading toward the sky colour, warm lamp light against cool shadow; crisp pixels, no brush strokes, no blur.
- **avoid:** oil painting, brush strokes, impasto, digital painting, watercolour, soft focus, bokeh, concept art, pixelated
- **sample:** Side view at golden hour: the gate on a hill, the traveller small on the path, layered valley behind, creature in tall grass. Must show: many-colour soft clusters that stay on the grid up close, deep atmosphere, warm/cool light.
- **confidence:** medium; placement of the reference games is a judgement

### `lit-pixel` · Lit Pixel
- **aka:** dynamic-lit pixel art, normal-mapped sprites, "low-fi assets, hi-fi rendering"
- **look:** Crisp pixel sprites lit live by coloured lights, with rim light, glow and fog moving across them.
- **feel:** moody, punchy, modern
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** base sprites on a fixed grid; per-sprite normal maps lit by coloured point lights; rim light on sprites; glow and fog; wet reflective floors; the light itself quantised to a few bands at sprite resolution (or it reads as smooth 3D)
- **cameras:** side, top-down
- **genres:** roguelite, metroidvania, adventure
- **tones:** neon, gritty, eerie
- **refs:** Dead Cells (2018†), Timespinner (2018†), Eastward (2021), The Last Night (announced 2017†)
- **neighbours:** `hi-bit`: light baked into the art; `pixel-diorama`: sprites in a lit 3D world; `pixel-3d`: the whole world is 3D
- **axes:** technique pixel · key dark · lineshade outline-banded · temperature split · post bloom
- **route:** `mixed` · 2d · code-drawn pixel sprites plus normal maps (derived from the sprites' shape masks, or from 3D models rendered tiny without anti-aliasing, the Dead Cells method) lit by Phaser's light pipeline with banded toon falloff at sprite resolution
- **needs:** none · optional: 3d-models (baked sprites)
- **cook-off:** code-pixel + normal maps; 3D model baked to pixel frames + normals
- **defaults:** resolution 640x360 · dither none · outline 1 px selective · shading engine light, 2-4 toon bands, computed per art pixel · palette 32-64 ramps · light coloured point lights, rim, banded bloom
- **prompt:** Pixel art for a 2D side-scrolling game at a 640x360 logical resolution, hard square pixels, every pixel the same size, lit by coloured point lights: a warm lantern and a cold blue glow cast banded light and rim light across crisp pixel sprites, light falloff in 2-4 hard steps, wet floor reflections, thin fog layers; the pixel grid preserved on every surface.
- **avoid:** 3D render, ray tracing, photoreal, smooth shading, soft gradients on sprites, pixelated, octane
- **sample:** Side view at night: the traveller's lantern and the creature's cold glow lighting each other's rims, wet stones under the gate. Must show: two coloured lights shading the same sprites in bands, rim light, a reflective floor.
- **confidence:** medium; normal-map pipelines cited, smoothing risk documented

### `minimal-pixel` · Tiny-Figure Pixel
- **aka:** minimalist low-detail pixel, abstract pixel, few-pixel figures
- **look:** Characters reduced to a handful of pixels (tall, thin, faceless) in big atmospheric scenes of flat shapes.
- **feel:** quiet, mysterious, poetic
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** figures a few pixels wide, no faces [unverified sizes]; large flat geometric clusters; mood carried by palette and silhouette; gradients as bands; few or no outlines
- **cameras:** side
- **genres:** adventure, narrative, rhythm
- **tones:** melancholic, eerie, whimsical
- **refs:** Superbrothers: Sword & Sworcery EP (2011), Fez (2012)
- **neighbours:** `hi-bit` at its chunky dial: chunky but not abstract; `silhouette-colour`: smooth vector shapes
- **axes:** technique pixel · key dark · lineshade none-flat · temperature cool · post none
- **route:** `code-pixel` · 2d · flat shapes, banded gradients and tiny figure sprites drawn in plain code; very code-friendly
- **needs:** none
- **cook-off:** code-pixel only
- **defaults:** resolution 320x180 · dither none · outline none · shading flat clusters, banded gradients · palette 12-24 · light mood light as bands
- **prompt:** Minimalist pixel art for a 2D game at a 320x180 logical resolution, hard square pixels. Tiny tall faceless figures only a few pixels wide in a large atmospheric landscape of flat geometric colour shapes, skies as stepped colour bands, strong silhouettes, very low detail; no outlines, no anti-aliasing, no blur.
- **avoid:** detailed, expressive face, chibi, cute, gradient, pixelated
- **sample:** Side view, a wide dusk landscape: a tiny traveller with a one-pixel lantern on a path, the gate as a dark geometric shape, the creature a few pixels. Must show: tiny faceless figures, big flat shapes, banded sky.
- **confidence:** medium

### `one-bit` · 1-Bit
- **aka:** 1-bit, monochrome pixel art, two-tone dithered, ditherpunk
- **search:** Mac Plus style
- **look:** Only two colours; shape, pattern and dither do all the shading.
- **feel:** stark, mysterious, crisp
- **tree:** parent — · sub-styles `one-bit-3d`
- **tier:** core
- **tells:** exactly 2 colours per screen (any pair: ink and paper, green and black); tone as dither density (ordered Bayer reads printed, blue noise reads smoother); outlines black on light, white on dark; inverted selection bars and classic window chrome; a single accent colour makes it a different style
- **cameras:** side, top-down, front
- **genres:** adventure, horror, puzzle, arcade
- **tones:** eerie, melancholic, nostalgic
- **refs:** Dark Castle (1986), Minit (2018†), Gato Roboto (2019†), Mars After Midnight (2024†)
- **neighbours:** `pocket-4shade`: 4 tones, can shade with bands; `moody-pixel`: more colours; `silhouette`: continuous greys, no dither
- **axes:** technique pixel · key bright · lineshade dither · temperature mono · post none
- **route:** `code-pixel` · 2d · drawn in plain code with the pixel kit (`pixelriver pixel add`), a 2-colour palette and heavy ordered dither; or render greyscale and threshold against a Bayer or blue-noise matrix kept stable under camera motion
- **needs:** none
- **cook-off:** code-pixel only (image output always has greys; threshold it)
- **defaults:** resolution 320x180 (or 512x342 for a classic window feel) · dither heavy (Bayer or blue noise) · outline black on light, white on dark · shading dither density · palette exactly 2, tintable · light rim and dither gradients
- **prompt:** 1-bit pixel art for a 2D game at a 320x180 logical resolution, hard square pixels, exactly two colours: warm off-white paper and near-black ink, no greys at all. All shading made from ordered dither patterns, bold black outlines on light areas and white edges on dark areas, an inverted white-on-black menu bar; no gradients, no anti-aliasing, no blur.
- **avoid:** greyscale, monochrome photo, pencil sketch, ink wash, noir film, soft shadows, gradient, grainy, halftone dots
- **sample:** Side view of the Lantern Path at night in ink and paper: traveller, lantern light as a dither falloff, gate, creature. Must show: exactly 2 colours, dither shading, outline inversion, an inverted HUD bar.
- **confidence:** high on the technique; dither details from secondary write-ups

### `one-bit-3d` · 1-Bit 3D
- **aka:** dithered 3D, engraving 3D
- **search:** Obra Dinn style
- **look:** A real 3D world, usually first person, rendered in two colours with dither standing in for light.
- **feel:** uncanny, etched, investigative
- **tree:** parent `one-bit` · sub-styles —
- **tier:** sub
- **tells:** 3D geometry thresholded to 2 colours; edge-detected black outlines; dither anchored to the world or camera so it does not swim; low internal resolution so pixels show; tintable pair (amber, green, white)
- **cameras:** first-person, chase
- **genres:** adventure, puzzle, horror, narrative
- **tones:** eerie, melancholic
- **refs:** Return of the Obra Dinn (2018†; 640x360, later 800x450)
- **neighbours:** `one-bit`: 2D; `ink-line-3d`: colour fills with lines; `white-minimal`: smooth greys
- **axes:** technique pixel · key mid · lineshade dither · temperature mono · post none
- **route:** `code-3d` · hybrid · Three.js: render greyscale to a 640x360 target, Sobel outlines, then a Bayer or blue-noise threshold pass with world-anchored dither; primitives or any mid-poly models
- **needs:** none · optional: 3d-models for content volume
- **cook-off:** code-3d shader; 3d-models through the same shader
- **defaults:** fidelity internal 640x360, nearest upscale · dither heavy (blue noise or Bayer, world-stable) · outline edge-detected black · shading threshold only · palette exactly 2 · light one key, read as dither density
- **prompt:** First-person 3D game frame rendered in exactly two colours, black and warm off-white, at a low 640x360 internal resolution with visible square pixels. All shading is ordered or blue-noise dither, crisp black edge outlines on every object, an engraving-like look of a ship's interior; no grey, no colour, no smooth gradients.
- **avoid:** grayscale photo, pencil sketch, pixel art colour, film grain, soft shadows, halftone
- **sample:** First person, standing in the ruined gateway at night, the traveller's hand holding the lantern at the bottom of the frame, the creature in the arch. Must show: 3D perspective in exactly 2 colours, dither shading, edge outlines.
- **confidence:** medium; practically one canonical game
