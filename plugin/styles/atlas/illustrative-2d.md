# Illustrative 2D family

Hand-made-looking 2D that is not on a pixel grid: painted, inked, cartoon, anime, traditional media, illustration
traditions and physical craft. The line treatment and the fill treatment tell these apart fastest (no line + rendered
paint; clean ink + flat fill; heavy black + hatching; brush gesture + wash; wobbly pencil; dots and panels).

**Look and method are separate choices.** The same watercolour look can be animated frame by frame or rigged as a
puppet. Methods are listed in choosing.md (§ Methods, not styles), never as styles: frame-by-frame cel, cut-out puppet
rig (Spine-like, Live2D), 3D-rendered characters over painted 2D (the Ori and Hades method), and layered 2D planes in a
3D camera (multiplane).

**What PixelRiver can and cannot do here.** Code supplies the medium's surface (paper grain, watercolour edge
darkening, halftone, outlines, procedural line boil, parallax, light), never the drawings themselves. Painted
backgrounds are the strongest fit for image generation; animated characters are safest as one generated or code-drawn
key illustration split into parts and rigged in code. Frame-by-frame generation drifts in identity: only the one-row
strip or `.gif` route of `pixelriver-target-art` holds a character, checked side by side.

**Homed elsewhere:** silhouette looks (`silhouette`, graphic-2d.md); claymation (`claymation`, stylized-3d.md);
paper standees in a 3D world (`standees-3d`, hybrid.md); papercraft 3D worlds (`papercraft-3d`, stylized-3d.md).
**Not catalogued yet** (the notes flag them as plausible): oil-painted expressionist portraits, fantasy splash art,
Art Deco / Art Nouveau poster, rotoscoped polygon.

`(obs.)` in the notes marks descriptions from how the games look, with no source: the confidence lines say where an
entry rests on them. † marks years from general knowledge.

---

### `luminous-painted` · Glowing Painted World
- **aka:** hand-painted 2D, "living painting", painterly 2.5D
- **search:** the Ori look
- **look:** Lush glowing painted scenery with almost no outlines, deep layered depth and strong backlight.
- **feel:** magical, lush, emotional
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** no outlines, forms separated by value and colour; dense rendered foliage and rock; saturated jewel tones (teal against gold); bloom and bioluminescence; light shafts and haze; many parallax layers with dark foreground silhouettes; smooth digital brushwork, no paper grain
- **cameras:** side
- **genres:** metroidvania, platformer
- **tones:** heroic, melancholic, whimsical
- **refs:** Ori and the Blind Forest (2015†), Ori and the Will of the Wisps (2020†), Bō: Path of the Teal Lotus (2024), Ender Lilies (2021†)
- **neighbours:** `inked-atmospheric`: clear ink outlines, flat fills, muted; `watercolour`: paper grain and pigment bleed; `pastoral-anime`: cel characters over painted backgrounds
- **axes:** technique painted-2d · key mid · lineshade soft-painted · temperature split · post bloom
- **route:** `imagegen` · 2d · generated painted parallax layers (separate fore, mid, back plates); characters as one generated key illustration rigged as a puppet or a 3D model rendered to sprites; code adds bloom, light shafts, particles and parallax (Phaser)
- **needs:** `image-gen` · optional: 3d-models (characters)
- **cook-off:** imagegen layers + rigged character; imagegen layers + 3D-model character baked to frames
- **defaults:** resolution painted at 2x display, 1920x1080 frame · dither none · outline none · shading soft painted gradients, rim and backlight · palette saturated jewel tones, one key per zone · light strong backlight, bloom, god rays
- **prompt:** A side-scrolling 2D game frame in luminous hand-painted digital art: a glowing forest with no outlines, forms separated by value and colour, dense painted foliage, strong backlight and rim light on every silhouette, shafts of light through atmospheric haze, many layered parallax depths with dark foreground silhouettes, saturated teal shadows against warm gold light, bioluminescent accents.
- **avoid:** 3D render, octane, photoreal, cel shaded, outlines, comic, watercolour paper, pixel
- **sample:** Side view, Lantern Path in a glowing forest: traveller small with lantern, the gate overgrown, creature glowing, pickup glowing, 4 layers. Must show: no outlines, backlit rims, haze between layers, teal/gold split.
- **confidence:** medium; palette and UI (obs.); the 3D-rendered characters rest on a forum post

### `inked-atmospheric` · Ink and Fog
- **aka:** hand-drawn atmospheric, ink-and-fog
- **search:** the Hollow Knight look
- **look:** Small crisply inked characters read as shapes against soft, muted, fog-layered painted worlds.
- **feel:** melancholic, eerie, elegant
- **tree:** parent — · sub-styles `inked-painterly`
- **tier:** core
- **tells:** confident outlines of varying weight on characters and props, backgrounds losing their line with depth; flat or near-flat fills; little shading on characters, depth from blue-grey haze; one muted colour key per zone; soft glow sources (lanterns, motes); ornate curling ink UI
- **cameras:** side
- **genres:** metroidvania, platformer
- **tones:** melancholic, eerie
- **refs:** Hollow Knight (2017†), Hollow Knight: Silksong (2025), Ender Lilies (2021†)
- **neighbours:** `luminous-painted`: outline-free, rendered, saturated; `gothic-ink`: heavy black spotting, hatching, grimmer; `silhouette`: pure black shapes
- **axes:** technique ink-cartoon · key dark · lineshade outline-flat · temperature cool · post fog
- **route:** `imagegen` · 2d · generated painted background plates; characters small, so code-drawn vector (`code-vector` paths with variable-width ink) or generated and cleaned; code adds fog layers, glows, parallax
- **needs:** `image-gen` · optional: none for a code-vector character set
- **cook-off:** imagegen backgrounds + code-vector characters; imagegen backgrounds + imagegen characters (strip method)
- **defaults:** resolution 1920x1080 frame · dither none · outline variable-weight dark ink on characters, none far back · shading flat fills, depth by haze · palette muted, one hue key per zone · light soft glows, vignette
- **prompt:** Hand-drawn 2D side-scrolling game frame: small characters drawn with clean confident ink outlines of varying weight and flat muted fills, set against a soft painted background that loses its outlines with depth, layered blue-grey fog between parallax planes, dim glowing lanterns, a dark vignette, one muted colour key for the whole area, a melancholic underground mood.
- **avoid:** realistic, 3D, detailed rendering, vibrant, saturated, pixel, anime
- **sample:** Side view, an underground Lantern Path: small inked traveller with lantern, gate in a cavern, creature, glowing mote pickup. Must show: inked small characters, fog layers losing line with depth, one muted colour key.
- **confidence:** medium; palette and UI (obs.)

### `inked-painterly` · Bold Ink Painting
- **aka:** comic-book painterly, illustrated isometric
- **search:** the Supergiant look
- **look:** Bold ink lines and strong graphic shapes filled with saturated painted colour, with big painted portraits.
- **feel:** bold, mythic, stylish
- **tree:** parent `inked-atmospheric` · sub-styles —
- **tier:** sub
- **tells:** comic-strength bold lines and strong shapes; saturated painted fills with hard-edged shadow shapes; one strong colour key per area; high three-quarter camera; Art Nouveau or Art Deco frames and display serifs; full-body painted dialogue portraits
- **cameras:** iso, three-quarter
- **genres:** arpg, roguelike, narrative
- **tones:** heroic, grim
- **refs:** Bastion (2011†), Transistor (2014†), Pyre (2017†), Hades (2020†), Hades II (2025)
- **neighbours:** `comic-halftone`: dots, panels, lettering; `luminous-painted`: no outlines; `oil-painted-anime`: softer line, anime faces
- **axes:** technique painted-2d · key mid · lineshade outline-banded · temperature warm · post none
- **route:** `mixed` · 2d · generated painted environments and portraits; characters as 3D models rendered to sprites with an outline and shading pass (as the reference games made theirs), or generated key poses posed as puppets in code
- **needs:** `image-gen` · optional: 3d-models (characters)
- **cook-off:** imagegen environment + 3D-model sprites with outline pass; imagegen environment + rigged imagegen character
- **defaults:** resolution 1920x1080 frame · dither none · outline bold dark ink · shading saturated paint, hard-edged shadow shapes · palette one strong key per area · light dramatic key with coloured accents
- **prompt:** A high three-quarter top-down 2D action game frame in bold inked illustration: thick confident ink lines and strong graphic shapes, saturated painterly colour fills with hard-edged shadow shapes, one strong colour key (deep red stone and gold fire), Art Nouveau ornament on the interface frame, a full-body painted character portrait in the dialogue box.
- **avoid:** soft airbrush, photoreal, anime eyes, watercolour, pixel, 3D render
- **sample:** High three-quarter view: the traveller fighting the creature on a stone floor before the gate, lantern fire as the colour key. Must show: bold ink line, hard shadow shapes, Art Nouveau HUD frame, one portrait.
- **confidence:** medium; fills and palette (obs.); the 3D pipeline is cited

### `oil-painted-anime` · Oil-Painted Anime
- **aka:** painterly anime 2D, oil-painted sprites
- **search:** the Vanillaware school
- **look:** Anime-proportioned characters and lavish backgrounds painted with a thick, glossy oil-paint quality.
- **feel:** lavish, ornate, rich
- **tree:** parent `anime-cel` · sub-styles —
- **tier:** sub
- **tells:** heavy, thick oil-painting quality; thin or absent outlines, volume from paint; rich saturation and glossy specular highlights; famously detailed food and armour; jointed puppet-like motion that breathes; ukiyo-e wave motifs in some works
- **cameras:** side
- **genres:** arpg, beat-em-up, tactics, adventure
- **tones:** heroic, whimsical
- **refs:** Odin Sphere (2007†), Muramasa: The Demon Blade (2009†), Dragon's Crown (2013†), 13 Sentinels: Aegis Rim (2019†), Unicorn Overlord (2024†)
- **neighbours:** `anime-cel`: hard cel shadows, crisp lineart; `inked-painterly`: heavy outlines, Western faces
- **axes:** technique painted-2d · key mid · lineshade soft-painted · temperature warm · post none
- **route:** `imagegen` · 2d · generated characters split into parts and rigged as puppets (cut-out method); generated painted backgrounds; code for parallax and VFX
- **needs:** `image-gen`
- **cook-off:** imagegen + puppet rig; imagegen strip frames
- **defaults:** resolution 1920x1080 frame · dither none · outline thin or none · shading thick glossy oil paint · palette rich saturated · light warm, glossy speculars
- **prompt:** Side-scrolling 2D game frame in painterly anime style: anime-proportioned characters in ornate fantasy armour painted with a thick glossy oil-paint quality, thin or no outlines, rich saturated colour with glossy highlights, a lush painted forest background with wide parallax, Japanese folklore motifs.
- **avoid:** cel shading, flat colours, chibi, 3D, pixel, watercolour
- **sample:** Side view: an armoured traveller with lantern facing the creature before a lavishly painted gate, a roast on a stall nearby. Must show: thick glossy paint, thin or no outlines, anime proportions.
- **confidence:** medium; the pipeline is unconfirmed

### `rubber-hose` · 1930s Cartoon
- **aka:** rubber hose, inkblot cartoon, golden-age cartoon
- **search:** the Cuphead look
- **look:** 1930s theatrical-cartoon characters with noodle limbs, pie-cut eyes and white gloves, hand-inked over watercolour backgrounds with old-film grain.
- **feel:** bouncy, vintage, mischievous
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** jointless rubber-tube limbs; pie-cut eyes, black noses, white gloves; hand-inked black line with organic wobble and "boil"; flat colour fills; hand-painted watercolour backgrounds; muted early-colour-film palette; film grain, dust, flicker, vignette; vintage title cards
- **cameras:** side
- **genres:** run-and-gun, platformer
- **tones:** whimsical, nostalgic
- **refs:** Cuphead (2017†), Cuphead: The Delicious Last Course (2022†), Bendy and the Ink Machine (2017†, 3D)
- **neighbours:** `feature-animation`: realistic anatomy; `tv-cartoon`: modern design, clean digital line; `flash-cartoon`: uniform vector line, no boil
- **axes:** technique ink-cartoon · key mid · lineshade outline-flat · temperature warm · post grain
- **route:** `mixed` · 2d · characters as code-vector puppets (ink paths, procedural line boil by cycling a small noise displacement) or generated key poses; generated watercolour backgrounds; code adds the film overlay (grain, dust, flicker, vignette)
- **needs:** `image-gen` · optional: none if backgrounds are code-drawn too
- **cook-off:** code-vector puppets + imagegen backgrounds; imagegen strip frames + boil in code
- **defaults:** resolution 1920x1080 frame · dither none · outline hand-inked black with boil · shading flat fills · palette muted vintage colour · light flat, vignette
- **prompt:** 2D side-on boss-arena game frame in a 1930s rubber-hose cartoon style: characters with noodle limbs without elbows, pie-cut eyes and white four-finger gloves, hand-inked wobbly black lines, flat muted vintage colour, a hand-painted watercolour background, old-film grain, scratches and a soft vignette over the whole frame, a vintage hand-lettered score card.
- **avoid:** vector, clean line, gradient, anime, 3D, glossy CG feature-film look
- **sample:** Side-on arena: the traveller as a rubber-hose character with a lantern, the creature as a grinning bouncing boss, the gate painted behind. Must show: noodle limbs, pie eyes, wobbly ink, film grain and vignette.
- **confidence:** medium; palette and film overlay (obs.)

### `feature-animation` · Classic Feature Animation
- **aka:** golden-age feature, full animation, ink-and-paint feature film
- **look:** Feature-film ink-and-paint characters with natural anatomy over flat, decorative, patterned painted backgrounds.
- **feel:** epic, elegant, timeless
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** thin tapered clean ink lines; naturalistic anatomy; flat cel colour with one shadow tone; flattened geometric, highly patterned backgrounds (vertical trunks, decorative foliage) in muted earthy palettes; layered parallax of those paintings
- **cameras:** side, iso
- **genres:** tactics, narrative, adventure
- **tones:** heroic, melancholic
- **refs:** Dragon's Lair (1983†), Space Ace (1984†), The Banner Saga (2014†), The Banner Saga 3 (2018†)
- **neighbours:** `rubber-hose`: jointless comic timing; `tv-cartoon`: thicker lines, saturated; `storybook`: textured media, not cel
- **axes:** technique ink-cartoon · key mid · lineshade outline-flat · temperature warm · post none
- **route:** `imagegen` · 2d · generated decorative background plates split into parallax layers; characters generated as key illustrations and rigged, or code-vector
- **needs:** `image-gen`
- **cook-off:** imagegen + puppet; imagegen + code-vector characters
- **defaults:** resolution 1920x1080 frame · dither none · outline thin tapered ink · shading flat cel, one shadow tone · palette muted earthy autumn · light soft, painted
- **prompt:** 2D side-scrolling game frame in classic 1950s hand-drawn feature-animation style: characters in clean tapered ink-and-paint cel with natural proportions and one shadow tone, against a flattened, decorative, geometric painted background with tall vertical tree trunks and patterned foliage in a muted autumn palette, layered for parallax.
- **avoid:** studio or film names, glossy CG feature-film look, 3D, anime, chibi, rubber hose, photo
- **sample:** Side view: a caravan-like scroll of the Lantern Path through a patterned autumn forest, traveller and creature in cel. Must show: tapered ink, one shadow tone, patterned decorative background.
- **confidence:** medium; details (obs.); no rotoscoping confirmed

### `tv-cartoon` · TV Cartoon
- **aka:** Saturday-morning cartoon, cartoon 2D, hand-drawn HD
- **look:** Bright, clean-lined, exaggerated TV-animation characters with bold flat colour and snappy squash and stretch.
- **feel:** energetic, funny, bright
- **tree:** parent — · sub-styles `flash-cartoon`
- **tier:** core
- **tells:** thick clean confident outlines, sometimes coloured; flat cel colour with one or two shadow tones; saturated palette; exaggerated shapes (huge hands or feet, tiny bodies, angular villains); hand-drawn backgrounds that look lifted from an animation cel; smears, anticipation and squash-stretch
- **cameras:** side
- **genres:** platformer, beat-em-up, stealth, adventure
- **tones:** whimsical, heroic
- **refs:** Shank (2010†), Rayman Origins (2011†), Mark of the Ninja (2012†), Rayman Legends (2013†), Streets of Rage 4 (2020†)
- **neighbours:** `flash-cartoon`: uniform vector line, simpler shapes; `rubber-hose`: vintage, jointless; `anime-cel`: anime faces, hard cel shadows
- **axes:** technique ink-cartoon · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `mixed` · 2d · code-vector puppets (SVG parts, transform rigs) or generated key poses rigged; generated or code-drawn backgrounds
- **needs:** none · optional: image-gen (backgrounds, key poses)
- **cook-off:** code-vector puppet; imagegen key pose + puppet rig; imagegen strip frames
- **defaults:** resolution 1920x1080 frame · dither none · outline thick clean, sometimes coloured · shading flat cel, 1-2 shadow tones · palette saturated · light bright, even
- **prompt:** 2D side-scrolling game frame in a modern TV-cartoon style: exaggerated characters with bold clean outlines, flat saturated cel colours and one hard shadow tone, a dynamic action pose with a smear frame, a hand-drawn cartoon background with simple shapes and bright even light.
- **avoid:** 3D, glossy CG feature-film look, anime, realistic, vector flat icon, corporate flat, pixel
- **sample:** Side view: the traveller mid-leap swinging the lantern, the creature exaggerated and angular, gate behind. Must show: thick clean line, one shadow tone, exaggerated proportions, a smear frame.
- **confidence:** medium; visual features (obs.); frame counts cited

### `flash-cartoon` · Web Flash Cartoon
- **aka:** vector cartoon
- **search:** Flash-era vector cartoon, Newgrounds style
- **look:** Thick uniform vector outlines, flat bright fills and goofy, big-headed comic characters from 2000s web games.
- **feel:** goofy, chunky, irreverent
- **tree:** parent `tv-cartoon` · sub-styles —
- **tier:** sub
- **tells:** heavy near-uniform black vector stroke (or Flash-brush thick-thin); flat bright fills, occasional simple gradient; rounded blobby bodies, dot eyes, big heads; symbol-tweened puppet motion plus some redrawn frames; snappy comic timing
- **cameras:** side
- **genres:** beat-em-up, platformer, roguelike, party
- **tones:** whimsical, cute
- **refs:** Alien Hominid (2002 Flash / 2004†), Castle Crashers (2008†), Super Meat Boy (2010†), The Binding of Isaac (2011†)
- **neighbours:** `tv-cartoon`: hand-drawn varied line, more polish; `glossy-casual`: glossy, cute; `crayon-doodle`: wobbly hand line on paper
- **axes:** technique vector-flat · key bright · lineshade outline-flat · temperature warm · post none
- **route:** `code-vector` · 2d · characters authored as SVG parts and rigged with transform hierarchies and tweens (Canvas or SVG); outline by drawing the shape twice; backgrounds in code
- **needs:** none
- **cook-off:** code-vector puppet; imagegen key art traced to vector parts
- **defaults:** resolution vector, any · dither none · outline thick black, near-uniform · shading flat, one hard shadow · palette bright saturated · light flat
- **prompt:** 2D side-scrolling brawler frame in a 2000s web-game vector cartoon style: goofy big-headed characters with dot eyes, thick uniform black vector outlines, flat bright fills with one hard shadow, simple rounded shapes, a simple flat background, exaggerated comic action.
- **avoid:** painterly, texture, realistic, watercolour, 3D, anime, pixel
- **sample:** Side view: a big-headed traveller knight with a lantern smacking a blobby creature, gate behind, coins flying. Must show: thick uniform outlines, flat fills, dot eyes, goofy shapes.
- **confidence:** medium

### `anime-cel` · Anime Action
- **aka:** anime cel 2D, HD anime sprites, manga style
- **look:** Crisp anime line art with hard-edged cel shadows, big expressive eyes and dynamic foreshortened poses.
- **feel:** dynamic, sharp, intense
- **tree:** parent — · sub-styles `oil-painted-anime`, `chibi`, `visual-novel`
- **tier:** core
- **tells:** clean thin-to-medium lineart, often coloured on skin; flat base plus 1-2 hard shadow tones and a highlight; glossy hair-clump highlights; large layered eyes; speed lines, impact frames, bright VFX; angular high-contrast HUD
- **cameras:** side
- **genres:** fighting, platformer, metroidvania
- **tones:** heroic, gritty
- **refs:** Guilty Gear XX (2002†), BlazBlue: Calamity Trigger (2008), Skullgirls (2012†), Nine Sols (2024†)
- **neighbours:** `oil-painted-anime`: painted volume, no hard cel edges; `visual-novel`: static portraits; `chibi`: 2-5 heads tall; `anime-3d`: 3D models
- **axes:** technique anime-2d · key mid · lineshade outline-banded · temperature cool · post bloom
- **route:** `imagegen` · 2d · generated key poses with strip-method frames checked side by side, or rigged parts; hand-drawn frame counts (1,000-1,800 per fighter) are out of reach, so keep the move set small
- **needs:** `image-gen` · optional: 3d-models (the 3D-as-2D route, `anime-2d-faithful`)
- **cook-off:** imagegen strip frames; imagegen key pose + puppet rig; 3D model toon-rendered to frames
- **defaults:** resolution 1920x1080 frame · dither none · outline crisp thin lineart · shading 2-tone hard cel plus highlight · palette saturated, cool shadows · light hard key, bright VFX
- **prompt:** 2D anime action game frame, side-on: hand-drawn high-resolution characters with crisp thin lineart, hard-edged two-tone cel shading and glossy hair highlights, a dynamic foreshortened attack pose, speed lines and a bright impact flash, an angular high-contrast HUD with two health bars.
- **avoid:** 3D anime, toon shader, gacha, painterly, oil, chibi, photo, pixel
- **sample:** Side-on duel: the traveller as an anime swordfighter with a lantern blade, the creature, gate behind, an impact flash. Must show: crisp lineart, hard two-tone shadows, speed lines.
- **confidence:** medium; visual details (obs.); frame counts cited

### `visual-novel` · Visual Novel
- **aka:** VN art, ADV art, tachi-e plus event CG, bishōjo / bishōnen
- **look:** Anime character portraits in several expressions, layered over reused location backgrounds, with a text box.
- **feel:** intimate, expressive, storied
- **tree:** parent `anime-cel` · sub-styles —
- **tier:** sub
- **tells:** transparent anime portraits (full, half, bust) over one background per location; soft cel shading with airbrushed gradients on skin and hair; a bottom text box with a name plate (or full-screen text); fully painted event images for key moments; portraits still or rigged to breathe and blink
- **cameras:** front
- **genres:** visual-novel, adventure, narrative
- **tones:** cozy, melancholic, cute
- **refs:** Phoenix Wright: Ace Attorney (2001†), Higurashi When They Cry (2002†), Steins;Gate (2009†), Doki Doki Literature Club! (2017†)
- **neighbours:** `anime-cel`: animated action; `chibi`: often paired in gameplay; `pc98-anime`: 16-colour dithered
- **axes:** technique anime-2d · key bright · lineshade outline-banded · temperature warm · post none
- **route:** `imagegen` · 2d · generated backgrounds and portraits with an expression set held by reference images (`--ref`); DOM/Canvas for text, name plates and choices; optional puppet rig for breathing
- **needs:** `image-gen`
- **cook-off:** imagegen with reference-held expressions; imagegen + puppet rig
- **defaults:** resolution 1920x1080 frame · dither none · outline clean anime line · shading soft cel with airbrushed gradients · palette soft, warm · light soft, bloom on event images
- **prompt:** Visual-novel game screen: an anime character bust-up portrait with clean line art and soft cel shading layered over a painted location background, a semi-transparent text box across the bottom with a name plate and two lines of legible dialogue, soft warm light.
- **avoid:** 3D, realistic, chibi, busy background behind the portrait, cropped head
- **sample:** Front view: the traveller's bust portrait smiling, holding the lantern, before a painted ruined gate at dusk; text box "TRAVELLER: The gate is open." Must show: portrait over background, name plate, legible text box.
- **confidence:** medium

### `chibi` · Chibi
- **aka:** chibi, super-deformed (SD), Q-version, big-head
- **look:** Characters two to five heads tall with huge heads, tiny limbs and simple faces, bouncy and cute.
- **feel:** cute, bouncy, friendly
- **tree:** parent `anime-cel` · sub-styles —
- **tier:** sub
- **tells:** head a third to a half of total height; huge eyes, minimal nose, mitten hands; clean lines, flat cel colour, soft blush; candy palettes in mobile games; skeletal bounce and squash rather than redrawn frames; often paired with full-proportion portraits
- **cameras:** side, iso, three-quarter, front
- **genres:** rpg, tower-defense, tactics, idle
- **tones:** cute, whimsical
- **refs:** Disgaea: Hour of Darkness (2003†), Princess Connect! Re:Dive (2018†), Arknights (2019†), Cookie Run: Kingdom (2021†)
- **neighbours:** `anime-cel`: full anime proportions; `cute-macabre`: Western chibi-like with occult themes; `cozy-3d`: chibi in 3D
- **axes:** technique anime-2d · key bright · lineshade outline-flat · temperature warm · post none
- **route:** `mixed` · 2d · code-vector chibi built from simple parts and rigged (strong fit: big readable shapes); or generated units split into parts and rigged; Spine-like bounce in code
- **needs:** none · optional: image-gen
- **cook-off:** code-vector rig; imagegen + puppet rig
- **defaults:** resolution 1920x1080 frame · dither none · outline clean · shading flat cel, soft blush · palette candy, saturated · light bright, flat
- **prompt:** 2D game frame with chibi super-deformed characters about 2.5 heads tall: oversized heads, tiny bodies, stubby limbs, big sparkling eyes, clean outlines, flat cel colour with soft blush, a battle line on a bright simple field, bouncy idle poses.
- **avoid:** realistic proportions, tall, detailed anatomy, 3D figure, vinyl toy, pixel
- **sample:** Side-on battle line: a chibi traveller with a lantern facing a chibi creature by the gate, coins and hearts. Must show: 2-3 heads tall, huge eyes, flat cel colour.
- **confidence:** medium; gacha pipelines unconfirmed

### `pastoral-anime` · Pastoral Anime
- **aka:** cozy anime pastoral
- **search:** Ghibli-like, Miyazaki-esque
- **look:** Simple clean-lined characters in lush gouache-painted countryside with towering clouds and warm daylight.
- **feel:** gentle, nostalgic, warm
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** simple faces with modest eyes, clean thin line, flat cel colour; richly painted gouache nature, detailed grass and foliage; towering cumulus skies; rustic architecture; warm dappled sunlight; fresh greens, sky blues, warm earth; non-violent gentle mood
- **cameras:** side, three-quarter
- **genres:** adventure, platformer, jrpg, life-sim
- **tones:** cozy, whimsical, solarpunk
- **refs:** Ni no Kuni: Wrath of the White Witch (2011†), Child of Light (2014†, partial), Spiritfarer (2020†), Hoa (2021)
- **neighbours:** `watercolour`: pigment bleed and paper grain everywhere; `luminous-painted`: dramatic, glowing, no outline; `storybook`: Western picture-book media
- **axes:** technique painted-2d · key bright · lineshade outline-flat · temperature warm · post none
- **route:** `imagegen` · 2d · generated gouache background plates; characters code-vector or generated and rigged; code adds dappled light and wind
- **needs:** `image-gen`
- **cook-off:** imagegen backgrounds + code-vector characters; imagegen backgrounds + rigged imagegen characters
- **defaults:** resolution 1920x1080 frame · dither none · outline thin clean on characters, none on backgrounds · shading flat cel characters, painted world · palette fresh greens, sky blue, warm earth · light warm daylight, dappled
- **prompt:** 2D game frame in a pastoral hand-painted anime style: a simple clean-lined character in flat cel colour walking through lush gouache-painted summer countryside, towering cumulus clouds, detailed grass, a rustic cottage, warm dappled sunlight, fresh greens and sky blues, gentle and nostalgic.
- **avoid:** studio or director names, 3D, glossy CG feature-film look, dark dramatic lighting, glossy anime eyes, pixel
- **sample:** Side view in summer daylight: traveller with an unlit lantern on a meadow path to a mossy gate, a fluffy creature, huge clouds. Must show: cel character on a painted world, cumulus sky, dappled light.
- **confidence:** medium; naming the studio risks a refusal (image models refuse a living artist's style)

### `watercolour` · Watercolour
- **aka:** watercolor, aquarelle, wash painting
- **look:** Transparent washes that bloom, bleed and pool at their edges on visibly grainy paper, in a restrained palette.
- **feel:** delicate, poetic, emotional
- **tree:** parent — · sub-styles `storybook`
- **tier:** core
- **tells:** layered transparent washes; wet-in-wet blooms; dark tide-line edges where pigment pools; granulation in paper texture; white paper as highlight; little or soft pencil line; limited palette per scene that can grow with the story
- **cameras:** side
- **genres:** platformer, adventure, puzzle, narrative
- **tones:** melancholic, cozy
- **refs:** Child of Light (2014†), Gris (2018†), Hoa (2021), Dordogne (2023†), Neva (2024†)
- **neighbours:** `sumi-e`: monochrome ink, calligraphic gesture; `storybook`: gouache or pencil, narrative framing; `pastoral-anime`: crisp cel characters
- **axes:** technique media-2d · key bright · lineshade soft-painted · temperature cool · post paper
- **route:** `imagegen` · 2d · generated watercolour plates (ask for full-bleed, no border); a code shader adds edge darkening, granulation and paper grain so code-drawn shapes and characters match; characters rigged
- **needs:** `image-gen` · optional: none for a fully shader-made look (lower fidelity)
- **cook-off:** imagegen plates + watercolour shader on code shapes; code shapes + watercolour shader only
- **defaults:** resolution 1920x1080 frame · dither none · outline none or soft pencil · shading transparent layered washes · palette limited, muted · light soft, white-paper highlights
- **prompt:** Full-bleed 2D side-scrolling game frame in loose watercolour: transparent layered washes, wet-in-wet blooms, pigment pooling into darker edges, granulation, visible cold-press paper texture, white paper as highlights, soft bleeding edges, a limited muted palette, small figures with harder deliberate strokes than the backdrop.
- **avoid:** digital painting, smooth gradient, sharp detail, 3D, photo, white border, painting on a table, art supplies
- **sample:** Side view: the traveller small on a washed hillside path, the gate and creature in bleeding blue-grey washes, the lantern a warm bloom. Must show: pooled edges, paper grain, white-paper highlights, full bleed.
- **confidence:** medium; shader techniques cited (academic)

### `sumi-e` · Ink Wash
- **aka:** ink brush, sumi-e, shuimo, brush-and-ink
- **look:** Black ink and grey washes with expressive visible brush strokes on rice paper, lots of empty space and a red seal accent.
- **feel:** serene, fierce, poised
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** calligraphic strokes that swell and taper; dry-brush streaks; graded grey washes; soft blurry black edges from wet brush on absorbent paper; fibrous rice-paper texture; generous negative space; one accent (vermilion seal); brush-stroke wipes and ink-splash effects; scroll-like pans
- **cameras:** side
- **genres:** adventure, puzzle, platformer
- **tones:** melancholic, heroic
- **refs:** Ōkami (2006†, 3D with an ink filter), Muramasa: The Demon Blade (2009†), Ōkamiden (2010†), Sumioni: Demon Arts (2012†)
- **neighbours:** `watercolour`: colour, transparent pooling; `pen-and-ink`: technical pen and hatching; `silhouette`: flat shapes, no brush; `painterly-3d`: the 3D shader version
- **axes:** technique media-2d · key bright · lineshade ink-hatched · temperature mono · post paper
- **route:** `imagegen` · 2d · generated ink plates and stroke textures; code adds rice-paper multiply, brush-stroke wipes and ink-splash VFX; characters as ink-stroke puppets
- **needs:** `image-gen` · optional: none for a code-stroke look
- **cook-off:** imagegen plates + paper shader; code brush strokes (extruded stroke textures) + paper shader
- **defaults:** resolution 1920x1080 frame · dither none · outline calligraphic brush · shading grey washes · palette black, greys, one red · light none, value only
- **prompt:** 2D side-scrolling game frame as a sumi-e ink wash painting: black ink on fibrous rice paper, expressive calligraphic brush strokes that swell and taper, dry-brush texture, soft grey wash gradients, generous empty space, a single red seal stamp accent, ink-splash effects.
- **avoid:** colourful, saturated, anime, cel shading, 3D, digital painting, watercolour, tattoo
- **sample:** Side view: the traveller as a few brush strokes walking toward a gate brushed in dry strokes, the creature an ink blot with red eyes, lantern the single red accent. Must show: brush gesture, grey washes, negative space, red seal-style accent.
- **confidence:** medium; few pure-2D references

### `pen-and-ink` · Pen and Ink
- **aka:** line art, ink illustration, cross-hatched, hidden-object style
- **look:** Dense, finely hatched pen illustration on white paper, black-and-white or lightly coloured, full of tiny detail.
- **feel:** intricate, curious, crafted
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** uniform or slightly varied technical-pen line; hatching and cross-hatching for tone; scanned paper and ink density; monochrome, mostly grey, or warm muted colour over pencil; many tiny characters in one big scrollable image; sparse looped animation
- **cameras:** front, top-down
- **genres:** hidden-object, puzzle, point-and-click, narrative
- **tones:** whimsical, cozy
- **refs:** Gorogoa (2017†), Hidden Folks (2017†), Later Alligator (2019†)
- **neighbours:** `crayon-doodle`: crude and wobbly; `gothic-ink`: heavy blacks, grim; `manuscript-woodcut`: historic print grammar
- **axes:** technique media-2d · key bright · lineshade ink-hatched · temperature mono · post paper
- **route:** `mixed` · 2d · code-vector line art with procedural hatching (SVG paths, hatch fills) for objects and scenery; generated ink scenes for density; DOM for hidden-object interaction
- **needs:** none · optional: image-gen
- **cook-off:** code-vector hatching; imagegen ink scenes
- **defaults:** resolution vector or 2x display · dither none · outline technical pen · shading hatching and cross-hatching · palette black on white, optional muted wash · light none, value by hatching
- **prompt:** A large flat 2D game scene drawn in black-and-white pen and ink: fineliner lines, fine cross-hatching for shadow, a dense detailed town with many tiny characters, white paper with a scanned ink texture, no colour.
- **avoid:** colour, painterly, shading gradients, 3D, vector, rough sketch, manga screentone
- **sample:** Front-on wide scene: a busy hatched village around the gate, the traveller hidden among tiny figures, the creature peeking from a barrel. Must show: hatching, many tiny figures, white paper.
- **confidence:** medium

### `crayon-doodle` · Crayon & Doodle
- **aka:** crayon, chalk, pastel, colouring-book, pencil doodle, notebook sketch, scribble
- **look:** A child's drawing come to life: scratchy crayon or wobbly pencil lines, scribbled fills and paper showing through.
- **feel:** playful, childlike, warm
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** rough broken scratchy outlines (crayon) or wobbly single-weight pencil and ballpoint lines with overshoots (doodle); scribble or hatched fills with the paper tooth showing, or no fill at all; pastel or playground colours, chalk on dark slate as a variant; lined, graph or plain drawing paper; line boil from redrawing; handwritten UI; sometimes the player draws or colours the world in
- **cameras:** side, top-down, front
- **genres:** platformer, puzzle, adventure, endless-runner, sandbox
- **tones:** cute, whimsical, cozy
- **refs:** Super Mario World 2: Yoshi's Island (1995), Crayon Physics Deluxe (2009), Doodle Jump (2009), Knights and Bikes (2019†), Chicory: A Colorful Tale (2021†)
- **neighbours:** `pen-and-ink`: skilled precise hatching; `storybook`: polished painterly; `watercolour`: wet and transparent; `flash-cartoon`: clean vector strokes
- **axes:** technique media-2d · key bright · lineshade outline-flat · temperature warm · post paper
- **route:** `code-vector` · 2d · procedural wobbly strokes (jittered polylines with overshoot, boil by re-jittering every few frames), shapes filled with a crayon-stroke texture and a paper-tooth multiply, ruled or plain paper backgrounds; ideal for player drawing; optional generated crayon plates and textures
- **needs:** none · optional: image-gen (crayon plates and textures)
- **cook-off:** code-vector + crayon texture; imagegen plates
- **defaults:** resolution vector, any · dither none · outline scratchy crayon or wobbly pencil · shading scribble hatching or none · palette pastel crayon, or blue ballpoint and pencil grey on ruled paper · light flat
- **prompt:** Full-bleed 2D game frame drawn like a child's picture: scratchy wax-crayon outlines and wobbly pencil lines with overshoots, scribbled crayon fills with the paper tooth showing through, soft pastel colours on cream drawing paper, a handwritten score in the corner, no border.
- **avoid:** clean vector, professional illustration, digital painting, smooth gradient, 3D, photo of crayons, art supplies, border
- **sample:** Side view on drawing paper: a crayon traveller with a yellow-scribble lantern jumping to a scribbly gate, a spiky doodle creature, handwritten "coins: 42". Must show: scratchy and wobbly line, scribble fills, paper tooth.
- **confidence:** medium; the textures are observed in the games, with no source; a merge of two earlier entries (crayon-chalk and notebook-doodle)

### `manuscript-woodcut` · Illuminated Manuscript
- **aka:** illuminated manuscript, marginalia, woodcut print, Gothic book art
- **look:** Flat, perspective-free figures in ink outline with gold and mineral colours on parchment, or blocky black woodcut lines.
- **feel:** scholarly, wry, ancient
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** manuscript-style inked outlines or gouged woodcut lines with parallel hatching; flattened, abstracted perspective; parchment, gold leaf, lapis blue, vermilion, verdigris; blackletter type and text that writes itself; the page itself as the playfield; marginal beasts
- **cameras:** side, front
- **genres:** narrative, adventure, strategy
- **tones:** whimsical, melancholic
- **refs:** Pentiment (2022†), Inkulinati (2024)
- **neighbours:** `pen-and-ink`: modern illustration; `storybook`: modern picture-book media; `comic-halftone`: mechanical print dots
- **axes:** technique media-2d · key bright · lineshade ink-hatched · temperature warm · post paper
- **route:** `mixed` · 2d · code-vector flat figures and borders with parchment textures; generated illuminated plates; public-domain manuscripts as style references; blackletter in the DOM
- **needs:** none · optional: image-gen
- **cook-off:** code-vector + parchment shader; imagegen plates
- **defaults:** resolution vector or 2x display · dither none · outline iron-gall ink or woodcut gouge · shading flat, parallel hatching · palette parchment, gold, lapis, vermilion, verdigris · light none
- **prompt:** A 2D game scene in the style of a 16th-century illuminated manuscript page: flat medieval perspective, figures in iron-gall ink outline, gold leaf, lapis blue and vermilion pigments on parchment, a marginalia beast in the border, woodcut-style parallel hatching on one figure, blackletter caption.
- **avoid:** fantasy concept art, realistic perspective, 3D, anime, modern cartoon, tarot
- **sample:** A manuscript page as the screen: the traveller as an inked figure on a flat path to a gilded gate, the creature as a marginal beast, lantern in gold leaf. Must show: flat perspective, parchment, gold, marginalia.
- **confidence:** medium

### `storybook` · Storybook
- **aka:** children's picture-book illustration, fairy-tale illustration, living storybook, pop-up book
- **look:** Soft textured painterly illustration from fairy-tale and children's books, framed by narration or page turns.
- **feel:** whimsical, tender, enchanted
- **tree:** parent `watercolour` · sub-styles —
- **tier:** sub
- **tells:** soft pencil or painted edges, gentle outlines; gouache, watercolour or coloured-pencil texture; rounded friendly slightly elongated fairy-tale figures; book and page-turn conceits, pop-up camera moves; storybook serif and drop caps
- **cameras:** side
- **genres:** rpg, adventure, puzzle, narrative
- **tones:** whimsical, cozy, melancholic
- **refs:** Yoshi's Story (1997†), Child of Light (2014), Tengami (2014†), Old Man's Journey (2017†), Wandersong (2018†)
- **neighbours:** `watercolour`: defined by the medium, not the framing; `paper-cutout`: physical paper edges and shadows; `pastoral-anime`: anime cel characters
- **axes:** technique media-2d · key mid · lineshade soft-painted · temperature warm · post paper
- **route:** `imagegen` · 2d · generated gouache and coloured-pencil plates; characters rigged as puppets; code adds page turns, drop caps, paper grain
- **needs:** `image-gen`
- **cook-off:** imagegen + puppet rig
- **defaults:** resolution 1920x1080 frame · dither none · outline soft pencil · shading gouache and coloured pencil · palette warm, misty · light soft storybook glow
- **prompt:** 2D side-scrolling game frame as a children's picture-book illustration: gouache and coloured-pencil texture, whimsical rounded fairy-tale characters, a misty enchanted forest, soft warm storybook light, a narration line in a storybook serif with a drop cap.
- **avoid:** glossy CG feature-film look, 3D, anime, photo, comic panels, flat vector
- **sample:** Side view: the traveller and a friendly-strange creature meet at a mossy gate in a misty wood, a rhymed narration line above. Must show: gouache and pencil texture, rounded figures, storybook serif.
- **confidence:** medium

### `comic-halftone` · Comic Book
- **aka:** comic style, graphic novel, Ben-Day dots, bande dessinée, pop-art comic
- **look:** Inked comic linework with heavy black shadows, printed dot shading, panel borders, speech balloons and sound-effect lettering.
- **feel:** punchy, loud, pulpy
- **tree:** parent — · sub-styles —
- **tier:** core
- **tells:** brush-inked contour with thick-thin variation; heavy black spotting; Ben-Day dots (even flat tints) or halftone (graded); four-colour print look, slight misregistration; panels and gutters; balloons, caption boxes, "POW" lettering
- **cameras:** side
- **genres:** beat-em-up, adventure, narrative
- **tones:** heroic, gritty, whimsical
- **refs:** Comix Zone (1995), Max Payne (2001†, cutscenes), Valiant Hearts: The Great War (2014†), Hi-Fi Rush (2023†, 3D cross-medium)
- **neighbours:** `inked-painterly`: painted fills, no dots or panels; `tv-cartoon`: animation-derived, no print artefacts; `comic-cel-3d`: the 3D version
- **axes:** technique ink-cartoon · key mid · lineshade ink-hatched · temperature warm · post paper
- **route:** `mixed` · 2d · code-vector shapes with a halftone and outline shader and DOM lettering; generated inked plates for density; keep details simple (halftone fights fine texture)
- **needs:** none · optional: image-gen
- **cook-off:** code-vector + halftone shader; imagegen inked plates + halftone in code
- **defaults:** resolution 1920x1080 frame · dither none (halftone dots instead) · outline brush ink, thick-thin · shading black spotting + dots · palette four-colour print · light hard, graphic
- **prompt:** 2D side-scrolling game frame staged inside a comic-book panel: bold brush-inked lines, heavy black shadows, Ben-Day dot shading and halftone gradients, a four-colour print look with slight misregistration, a speech balloon and a hand-lettered sound effect, panel borders and gutters.
- **avoid:** photo, 3D render, painterly, soft airbrush, manga screentone, superhero names
- **sample:** Side view in a panel: the traveller swinging the lantern, the creature reeling, "WHAM!" lettering, the gate in the next panel. Must show: brush ink, dots, panel gutters, balloon.
- **confidence:** medium

### `gothic-ink` · Gothic Ink
- **aka:** gothic dark hand-drawn, grimdark ink
- **search:** Lovecraftian hand-drawn
- **look:** Heavy black masses, hard angular edges and scratchy ink over a desaturated earthy palette with blood-red accents.
- **feel:** grim, dreadful, stylish
- **tree:** parent — · sub-styles `cute-macabre`
- **tier:** core
- **tells:** hard edges and thick contour; large flat black shadow shapes, few mid-tones; scratchy hatching and sketch line; desaturated browns, ochres and greys with red or sickly-green accents; torchlight radius and deep vignette; gothic serif or blackletter, parchment and iron frames
- **cameras:** side, three-quarter
- **genres:** roguelike, rpg, survival
- **tones:** grim, eerie
- **refs:** Don't Starve (2013†), Darkest Dungeon (2016†), Darkest Dungeon II (2023†)
- **neighbours:** `silhouette`: no interior line or colour; `cute-macabre`: dark themes, cute shapes; `inked-atmospheric`: softer, cuter, foggier
- **axes:** technique ink-cartoon · key dark · lineshade ink-hatched · temperature warm · post grain
- **route:** `mixed` · 2d · all in code works: ink drawn on a canvas (variable-width broken contours, hatching that follows the form, flat black-mass shadows; code-art.md, Ink drawn in code) for figures and props, a torchlight vignette in code; or generated painted parts posed as cut-out puppets in code, as the reference games rig theirs (PixelRiver ships no puppet-rig tool)
- **needs:** none · optional: image-gen (painted parts)
- **cook-off:** code-vector ink with hatching; imagegen parts posed as puppets in code
- **defaults:** resolution 1920x1080 frame · dither none · outline thick hard ink · shading flat black masses, scratchy hatching · palette desaturated earth + blood red · light torchlight radius, vignette
- **prompt:** 2D side-on party-lineup game frame in gothic hand-drawn dark fantasy: heavy black ink shadow shapes, hard angular forms, scratchy cross-hatching, a desaturated palette of browns, ochres and greys with one blood-red accent, a torchlit dungeon with a deep vignette, a gothic iron-framed interface.
- **avoid:** bright, saturated, cute, anime, photoreal, 3D
- **sample:** Side-on lineup: the traveller with a torch-like lantern facing a looming creature at the dungeon gate. Must show: big black masses, hatching, red accent, torchlight vignette.
- **confidence:** medium; the line and black-pooling quote is second-hand

### `cute-macabre` · Cute Macabre
- **aka:** cute-creepy, kawaii horror, sinister-cute
- **look:** Chubby big-eyed critters in a bright friendly cartoon style, surrounded by candles, bones and occult symbols.
- **feel:** sweet, sinister, cheeky
- **tree:** parent `gothic-ink` · sub-styles —
- **tier:** sub
- **tells:** round chubby bodies, big eyes and heads (Western chibi-like); clean outlines and flat colour, soft shading; saturated or pastel base with blood red, black and occult purple; pentagrams, candles, bones, robes; 2D sprites in a 3D-perspective space
- **cameras:** three-quarter, top-down
- **genres:** roguelike, management, arpg
- **tones:** cute, grim
- **refs:** The Binding of Isaac (2011†), Don't Starve (2013†), Cult of the Lamb (2022†)
- **neighbours:** `gothic-ink`: grim, heavy blacks; `chibi`: anime-derived, not macabre; `standees-3d`: the 2D-in-3D staging it often uses
- **axes:** technique vector-flat · key mid · lineshade outline-flat · temperature split · post none
- **route:** `code-vector` · 2d · round code-vector critters rigged (bounce, squash) with occult props; generated parts optional
- **needs:** none · optional: image-gen
- **cook-off:** code-vector rig; imagegen parts + rig
- **defaults:** resolution vector, any · dither none · outline clean dark · shading flat, soft · palette pastel base + blood red, black, occult purple · light candle glows
- **prompt:** Three-quarter top-down 2D game frame in a cute macabre cartoon style: chubby big-eyed woolly creatures in hooded robes, clean outlines and flat bright colour with soft shading, candles, bones and a chalk ritual circle, a playful-sinister mood, pastel ground with blood-red and occult-purple accents.
- **avoid:** realistic gore, horror photo, 3D render, anime
- **sample:** Three-quarter view: a chubby big-eyed traveller in a robe with a lantern, a cute-creepy creature at a candle-lit gate. Must show: round cute shapes, occult props, clean flat colour.
- **confidence:** medium

### `paper-cutout` · Paper Cut-Out
- **aka:** papercraft flat, layered paper, pop-up book, kirigami, construction paper
- **look:** Flat shapes that read as cut paper: slightly uneven edges, paper fibre and small shadows between stacked layers.
- **feel:** handmade, gentle, tactile
- **tree:** parent — · sub-styles `felt-and-yarn`
- **tier:** core
- **tells:** crisp or deckled cut edges, sometimes a white paper core; stacked flat layers with soft drop shadows; paper or card grain, folds, creases; matte paper-dye colours (cream, indigo, vermilion) or bold construction-paper colours; no outlines; hinge and pop-up motion, stepped timing
- **cameras:** side
- **genres:** puzzle, adventure, platformer, narrative
- **tones:** cozy, whimsical, melancholic
- **refs:** Patapon (2007†), Tengami (2014), Lumino City (2014†), Night in the Woods (2017†)
- **neighbours:** `storybook`: painted, not physical; `papercraft-3d`: a 3D world of folded paper; `flat-scenic`: perfectly smooth vector, no layer shadows
- **axes:** technique craft · key mid · lineshade none-flat · temperature warm · post paper
- **route:** `code-vector` · 2d · filled paths with per-layer drop shadows, a fibre-noise multiply generated once, deckled edges from jittered vertices, pop-up folds as hinge skews
- **needs:** none
- **cook-off:** code-vector; imagegen paper plates
- **defaults:** resolution vector, any · dither none · outline none · shading flat layers, soft drop shadows · palette matte paper colours · light soft, from above, shadows between layers
- **prompt:** 2D side-on game frame built from layered paper cut-outs: flat shapes with slightly uneven cut edges, visible paper fibre texture, soft drop shadows between stacked layers, matte construction-paper colours, a pop-up-book depth, no outlines.
- **avoid:** flat vector, 3D render, plastic, glossy, origami, paper quilling, lightbox
- **sample:** Side view: the traveller cut from cream paper with an orange-paper lantern, layered hills, a paper gate and creature. Must show: layer shadows, fibre, uneven cut edges.
- **confidence:** high (code recipe straightforward)

### `felt-and-yarn` · Felt and Yarn
- **aka:** yarn craft, felt craft, textile world
- **look:** A world stitched from felt, yarn and buttons, with soft fuzzy edges and visible seams.
- **feel:** soft, cuddly, playful
- **tree:** parent `paper-cutout` · sub-styles —
- **tier:** sub
- **tells:** fabric and yarn textures over flat shapes; stitched seams, buttons, zips; fuzzy edges; outline-like yarn strands; pull-the-thread interactions
- **cameras:** side
- **genres:** platformer, puzzle
- **tones:** cute, cozy
- **refs:** Kirby's Epic Yarn (2010†), Yoshi's Woolly World (2015†)
- **neighbours:** `paper-cutout`: paper, crisp edges; `claymation`: sculpted volume
- **axes:** technique craft · key bright · lineshade outline-flat · temperature warm · post none
- **route:** `mixed` · 2d · code-vector shapes with generated or photographed fabric textures, stitch-line strokes, yarn outlines
- **needs:** none · optional: image-gen (fabric textures)
- **cook-off:** code-vector + fabric textures; imagegen plates
- **defaults:** resolution vector, any · dither none · outline yarn strand · shading soft fabric · palette bright felt colours · light soft, even
- **prompt:** 2D side-scrolling game frame made of felt and yarn: shapes cut from fuzzy felt with stitched seams, characters outlined in a single strand of yarn, button and zip details, soft even light, bright cosy colours.
- **avoid:** 3D render, plastic, realistic fabric photo, paper
- **sample:** Side view: a yarn-outlined traveller with a button lantern, felt hills, a stitched gate, a pom-pom creature. Must show: felt texture, stitches, yarn outline.
- **confidence:** medium

### `collage` · Collage
- **aka:** mixed media, cut-out collage
- **look:** Scenes assembled from cut-up found imagery: photographs, old paintings, engravings, with drawn creatures on top.
- **feel:** surreal, witty, organic
- **tree:** parent — · sub-styles —
- **tier:** more
- **tells:** found imagery cut and composited; mismatched scale and lighting; visible cut edges; jointed limbs on pivots; nothing redrawn; two branches: photographed moss, bark and rust with tiny drawn creatures and pictogram bubbles, or fragments of old paintings rigged as jerky comic puppets
- **cameras:** side, fixed
- **genres:** point-and-click, puzzle, adventure
- **tones:** whimsical, eerie
- **refs:** Samorost (2003†), Machinarium (2009†), Botanicula (2012†), Four Last Things (2017), The Procession to Calvary (2020)
- **neighbours:** `paper-cutout`: plain coloured paper; `manuscript-woodcut`: drawn in a historic idiom
- **axes:** technique craft · key mid · lineshade none-flat · temperature warm · post none
- **route:** `mixed` · 2d · public-domain source images (museum scans, photographs) masked with clip paths and rigged as jointed puppets in code; or generated isolated parts assembled in code
- **needs:** none · optional: image-gen (parts); public-domain source imagery
- **cook-off:** public-domain imagery + code masks and rigs; imagegen parts assembled in code
- **defaults:** resolution 1920x1080 frame · dither none · outline cut edges · shading kept from the sources · palette from the sources · light from the sources, mismatched on purpose
- **prompt:** A 2D point-and-click game scene assembled as a surreal cut-out collage: figures and props cut from photographs and old paintings with visible cut edges, mismatched scales and lighting, jointed paper-puppet limbs, flat cut shapes layered over each other.
- **avoid:** single coherent painting, scrapbook tape, photomontage realism, clean vector, 3D
- **sample:** Side-on tableau: a collaged traveller (cut from an old portrait) with a photographed lantern at a gate cut from an engraving, a creature of mismatched parts. Must show: cut edges, mismatched scale, puppet joints.
- **confidence:** medium
