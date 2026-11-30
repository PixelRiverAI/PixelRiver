# Choosing styles for a creator

How the agent turns a vague brief ("a 2D game", "something 3D") into 2-4 deliberately different, named style options,
each shown as one in-game screen of the same moment. Sources: the genre, camera and presentation research note
(INDEX.md), which cites its specific claims (OpenAI's prompting guide, the style-frame practice of 2-3 frames, the
choice-overload moderators, the cozy-games aesthetic). The axis ranking and the spread rule are an inference, not a
tested result: a small preference test would settle them.

## 1. The axes

Five axes change how different two screens look at a glance, in this order. Every entry carries one value for each
(`axes`).

| Axis | Values |
|---|---|
| **technique** | `pixel`, `vector-flat`, `silhouette`, `glow-vector`, `glyph`, `ink-cartoon`, `anime-2d`, `painted-2d`, `media-2d` (watercolour, ink, crayon, pencil), `craft` (paper, clay, collage), `low-poly`, `voxel`, `toon-3d`, `painted-3d`, `pbr-3d`, `retro-3d`, `sprite-3d` (2D figures in a 3D world), `captured` (video, photographed clay) |
| **key** (value and saturation) | `bright` (high-key), `mid`, `dark` (low-key) |
| **lineshade** (line and shading) | `none-flat`, `outline-flat`, `outline-banded`, `ink-hatched`, `soft-painted`, `lit-smooth`, `dither`, `glow` |
| **temperature** | `warm`, `cool`, `neutral`, `split` (warm light, cool shadow), `mono`, `varies` |
| **post** (finish) | `none`, `grain`, `bloom`, `fog`, `dof`, `crt`, `paper`, `lens` |

Dials that are **not** spread axes: the camera (fixed from the genre, §3), dimension (2D or 3D, from the creator), tone
(§5), shape language and proportion (chibi to realistic), density and resolution (chunky or fine), and the animation
method (§8). A key or temperature value is each style's default: tone can move it.

## 2. Picking 2-4 options that span the axes

1. **Fix the camera and dimension first** (§3). Only styles whose `cameras` include that camera are candidates.
   The round draws from **core** styles (`tier: core`); a sub-style or a "more" style is offered when the creator
   names it or asks to see more, or as the refinement of a picked core style.
2. **Keep genre fit soft.** A style's `genres` is a prior, not a filter: almost any style serves almost any genre.
3. **Check services.** Run `pixelriver capabilities --json` and `pixelriver services status --need image-gen,3d-gen`.
   A style whose `needs` the creator lacks is never hidden: it is shown with a badge ("needs an image generator"
   or "needs 3D models"), from the shipped gallery sample when it cannot be generated, with one line: "Without
   one I would make it as …" (its set's alternate, or the nearest code route).
4. **Spread the set.** Every pair differs on at least 3 of the 5 axes, and no two share a technique. Cover both ends
   of the key (one bright, one dark) and of fidelity (one more graphic, one more rendered) unless the creator's words
   rule an end out.
5. **Size.** 3 by default (a bold one, a safe one, one in between); 4 at most; 2 only when the creator has already
   narrowed it ("pixel or painted?"). More options raise choice overload when preferences are uncertain, which is
   exactly the vague creator.
6. **Tone.** Keep tone near what the creator said ("a farming game" implies cozy) and vary technique. With no tone
   given, vary the key too.

### Ready-made sets

Checked by the atlas build: core styles only, every pair 3+ axes apart, no shared technique, every member lists the
camera, and the set still passes with each alternate swapped in. An alternate is what the build would make instead
when a member's service is missing (the member is still shown, badged); "—" means no core alternate fits, so the set
runs one shorter for a creator who wants only buildable options.

| Set | Camera | For | Members | Alternates |
|---|---|---|---|---|
| `side-2d` | side | a 2D game seen from the side | `hi-bit`, `luminous-painted`, `tv-cartoon`, `silhouette` | `luminous-painted` → `paper-cutout` |
| `side-2d-code` | side | the same, no image generation | `hi-bit`, `flat-scenic`, `silhouette`, `paper-cutout` | — |
| `three-quarter-2d` | three-quarter | 2D from above at a tilt (adventure, RPG, farming) | `hi-bit`, `pastoral-anime`, `gothic-ink` | `pastoral-anime` → `cozy-flat` |
| `top-down-2d` | top-down | 2D straight down (arena, shooter, puzzle, sim) | `hi-bit`, `cozy-flat`, `neon-vector` | — |
| `iso-2d` | iso | 2D isometric (tactics, builder, crawler) | `tri-tone-diorama`, `moody-pixel`, `prerendered` | `prerendered` → — |
| `front-cards-puzzle` | front | cards, board, puzzle, UI-led | `card-frame`, `shape-minimal`, `interface-game` | — |
| `front-story` | front | story first (investigation, document and diary games) | `interface-game`, `one-bit`, `crayon-doodle` | — |
| `third-person-3d` | chase | 3D with the camera behind the player | `toon-cel`, `grounded-real`, `low-poly`, `retro-console-3d` | `grounded-real` → `painterly-3d` |
| `first-person-3d` | first-person | first-person 3D | `retro-fps`, `white-minimal`, `photoreal` | `photoreal` → — |
| `iso-3d` | iso | 3D from a high fixed angle | `low-poly`, `pixel-3d`, `hand-painted-3d` | `hand-painted-3d` → `cozy-3d` |

Any other set of core styles is fine if it passes the same rule; each entry's `axes` are what it is checked on. For a
visual novel, offer `anime-cel` and let its `visual-novel` sub-style be the screen; the same goes for any core style
whose sub-style fits the camera better than the lead (a core option is shown through its best-fitting sub-style).

## 3. Camera from genre (held constant across options)

Camera follows genre; style is free. Settle the camera before any style screen, or the options differ in camera as
well as style. If the genre is unknown, ask one camera question or use these defaults.

- **A vague "2D game":** `side` if the creator mentions jumping or running; `three-quarter` for exploring, farming or
  RPG; `iso` for strategy, tactics or a dungeon crawler; `front` for cards, puzzle or story.
- **A vague "3D game":** `chase` (third person), unless they say shooter or immersive (`first-person`) or strategy
  (`birds-eye`).

| Camera id | What it is |
|---|---|
| `side` | side view, orthographic, often parallax |
| `top-down` | straight down |
| `three-quarter` | top-down with a tilt (oblique): front faces of walls visible, square tiles |
| `iso` | isometric; in games almost always 2:1 dimetric (lines about 26.6 degrees) |
| `birds-eye` | high fixed-pitch perspective (RTS, ARPG, MOBA, pixel dioramas) |
| `side-3d` | 3D render with play on a side-on plane (2.5D) |
| `chase` | third person, following from behind |
| `orbit` | third person, player-controlled orbit |
| `ots` | over the shoulder |
| `first-person` | first person, often with a weapon or hands in frame |
| `fixed` | fixed cinematic angles that cut between rooms |
| `front` | front-on static screen (visual novel, card table, puzzle board, UI) |
| `into-screen` | behind the vehicle or rail, moving into the screen |

Pixel art suits the orthographic cameras (side, top-down, three-quarter, iso) and fights free perspective; the pixel
diorama is the named exception.

## 4. Genre map (condensed)

Typical camera is a hard default; common styles are only soft priors († = general knowledge, unverified).

| Genre | Camera | Styles often seen |
|---|---|---|
| Platformer 2D, metroidvania, run-and-gun | side | `hi-bit`, `inked-atmospheric`, `luminous-painted`, `rubber-hose`, `tv-cartoon` |
| Platformer 3D | chase, orbit | `toon-cel`, `n64-soft`, `ps1-bright`, `stylized-pbr` |
| Beat-'em-up, fighting | side (fighting often `side-3d`) | `arcade-sprite`, `genesis-16bit`, `anime-cel`, `anime-2d-faithful` |
| Shmup, bullet hell | top-down or side | `hi-bit`, `neon-vector`, `rhythm-abstract` |
| Roguelike (traditional) | top-down grid | `ascii-glyph`, `hi-bit` |
| Action roguelite, ARPG, dungeon crawler | iso, birds-eye, side | `inked-painterly`, `hi-bit`, `lit-pixel`, `dark-fantasy` |
| Puzzle, match-3, idle | front | `shape-minimal`, `glossy-casual`, `hyper-casual`, `swiss-modernist` |
| Tower defense, RTS, city builder, MOBA | iso, birds-eye | `tri-tone-diorama`, `hand-painted-3d`, `low-poly`, `voxel` |
| Farming, life sim, cozy | three-quarter, chase | `hi-bit`, `cozy-flat`, `cozy-3d` |
| Survival, crafting | first-person, chase | `voxel-blocks`, `low-poly`, `grounded-real` |
| Survival horror | fixed, ots, first-person | `ps1-horror`, `fixed-camera-stills`, `horror-real`, `one-bit-3d`, `moody-pixel` |
| FPS, boomer shooter | first-person | `retro-fps`, `military-gritty`, `stylized-pbr` |
| Racing | chase, into-screen | `sprite-scaling`, `synthwave`, `toon-cel` |
| Rhythm | front, into-screen | `rhythm-abstract`, `wireframe-3d` (+ the `pop-graphic-ui` layer) |
| Visual novel, investigation | front | `visual-novel`, `pc98-anime`, `desktop-os`, `fmv` |
| JRPG | three-quarter, birds-eye | `snes-16bit`, `pixel-diorama`, `anime-3d` |
| CRPG | iso, birds-eye | `paintover-backdrops`, `inked-painterly` |
| Tactics | iso | `pixel-diorama`, `sprites-on-polygons`, `gba`, `tri-tone-diorama` |
| Deckbuilder, card† | front | `card-frame`, `card-flat` |
| Endless runner† | side, chase | `flat-scenic`, `hyper-casual`, `toy-plastic` |
| Party | birds-eye, chase | `toy-plastic`, `flash-cartoon` |
| Narrative, walking sim† | first-person, chase | `low-poly`, `low-poly-gradient`, `ink-line-3d` |

## 5. Tone families

Tone is crossed with technique, never merged: an option card states both ("pixel art, cozy" versus "pixel art,
eerie"). Cozy is the best documented (warm, low-contrast, soft light from a clear source, handmade materials, enclosed
framing; broken by danger, vast distance and opulence); the rest rest on journalism or general knowledge (†).

| Tone id | Palette | Light | Shape and space | Pairs well with |
|---|---|---|---|---|
| `cozy` | warm, mid-value, low contrast | warm point sources, soft shadows | rounded, handmade, enclosed | `hi-bit`, `cozy-flat`, `cozy-3d`, `paper-cutout` |
| `cute`† | pastel, high-key | bright, flat | round, chibi | `chibi`, `toy-plastic`, `hyper-casual` |
| `whimsical` | saturated primaries | bright, even | exaggerated | `tv-cartoon`, `toon-cel`, `flash-cartoon` |
| `heroic`† | rich jewel tones | golden hour, rim light | heroic proportions | `hand-painted-3d`, `inked-painterly`, `luminous-painted` |
| `grim`† | desaturated, low-key, rust, bone, blood | hard, chiaroscuro | angular, ruined | `gothic-ink`, `dark-fantasy`, `moody-pixel` |
| `eerie`† | near-monochrome, sickly green, one accent | fog, one source | empty space, odd scale | `silhouette`, `ps1-horror`, `one-bit` |
| `melancholic`† | limited, cool or muted | haze | silhouettes, vast space | `inked-atmospheric`, `watercolour`, `flat-scenic` |
| `retro-futurist` | loud contrasting colours, 70s-80s beige and orange | practical light, CRT glow | geometric, chunky hardware | `swiss-modernist`, `wire-grid`, `terminal` |
| `neon` | saturated glow on dark | emissive, wet reflections | dense verticals | `neon-vector`, `synthwave`, `lit-pixel` |
| `solarpunk` | greens, sky blue, warm white | daylight, dappled | organic plus clean tech | `pastoral-anime`, `cozy-3d`, `soft-cel` |
| `nostalgic` | restricted palette | flat or baked | era colour rules at 16:9 | era pixel entries, `retro-console-3d` |
| `gritty`† | desaturated earth | natural, overcast | real proportions | `military-gritty`, `grounded-real` |

## 6. Naming and presenting the options

- **The option card:** the style's name, its one-line `description`, its three `adjectives`, the tone, and a "feels
  like" anchor in generic era and genre words ("feels like a 90s console RPG"). Game names may appear on the card as
  examples (the creator can look them up), never in an image prompt.
- **Order:** show all screens together without names first; then reveal the names; ask "which feels like your game,
  and why?"; offer "mix A's palette with B's line" and "show me 3 more" as escape hatches. Ask for reasons, not votes.
- **After a pick:** refine one axis at a time (warmer or cooler, more or less outline, chunkier or finer) with edits of
  the picked screen, not a new spread.
- **A mix** keeps one technique (the one whose route the build will use) and borrows the other option's palette,
  line or light as written values; two techniques cannot both be the production route.
- **Record the pick as values,** not only a name: style id, the axes, the defaults actually used, the palette hexes
  (on `art/direction.md`), so target frames and asset prompts restate the exact style block.

## 7. The screenshot prompt template (only STYLE varies)

Built on `pixelriver-target-art` references/prompts.md: the moment paragraph first, then the shared spec block. Every
line except STYLE (and the style's AVOID words) is identical across the 2-4 options, word for word.

```text
[MOMENT] <one paragraph that could only describe this game's core moment: who is where doing what, the threat,
the pickup, the dominant light, what the player feels>.

In-game screenshot of a <2D/3D> <genre> web game, gameplay mid-action, exactly as the player sees it on a 16:9
screen. Not concept art, not key art, not a poster, not a character sheet.
CAMERA: <the fixed camera from §3, in words: "side view, orthographic, three parallax layers" /
"third person, 8 m behind and 3 m above, 20 degrees down">.
SCENE: <the level beat: place, 1-2 enemies or props, a readable play space>.
SUBJECT: <the player character's role, pose, position, and size as a share of the frame height>.
HUD: <each element concretely, with any text in quotes: "3 hearts top-left, coin counter top-right '0042'">,
within a safe margin; no other text.
STYLE: <the style's `prompt` (pixelriver styles show <id>), with its resolution and palette words>.
CONSTRAINTS: silhouettes readable against the background; no border, frame, callouts, labels, watermark, signature,
logos or letterboxing; no recognisable commercial game characters or UI. Avoid: <the style's `avoid` list>.
```

- Console and platform era names are allowed in STYLE ("SNES-era", "PS1-era", "PICO-8"); game, studio and
  living-artist names never are (the atlas build checks prompts against every reference title).
- Era pixel styles default to 16:9 at the era's colour rules; the original 4:3 (or handheld) screen is the option
  in each entry's `defaults`.
- Never write "cinematic", "octane render", "8k", "artstation", "highly detailed", "dramatic lighting" or "concept
  art"; say what they stood for (the light source and its colour, the materials and their wear, the camera's height,
  where the detail sits). The atlas build checks every `prompt` for these words.
- Size: `--size 1536x864` for 16:9 (`864x1536` portrait, `1024x1024` square), `--purpose target`.
- Pixel styles carry the pixel-art.md section 9 wording, already inside their `prompt`.
- Comparability: either generate every option from the same text with only STYLE swapped, or generate A and make B-D
  as edits of A ("change only the art style to …; keep layout, camera, HUD positions, pose and composition"). The edit
  route should hold layout better; the text route avoids carrying A's style into B. Untested.
- Open every image and check the camera, the HUD and that it reads as a screenshot; regenerate with the fix first.

## 8. Methods, not styles

These decide how a look is produced, not what it looks like; they go on `art/direction.md` `## Look breakdown`
(method class) and into the cook-off, never into the style round.

| Method | What it gives | Fits |
|---|---|---|
| Frame-by-frame | every pose redrawn: silhouette changes, smears, line boil; cost scales with frames | small casts; image generation only through the one-row strip or `.gif` route |
| Cut-out puppet rig (Spine-like, Live2D) | painted parts on bones and meshes: smooth motion at any frame rate | most `illustrative-2d` characters, `chibi`, `visual-novel` |
| 3D rendered to 2D sprites | consistent volumes and rotations from one model (Ori, Hades) | `luminous-painted`, `inked-painterly`, `prerendered-cg` |
| 3D baked tiny without anti-aliasing (Dead Cells method) | pixel-read frames plus normal maps; known flicker, less designed detail | `lit-pixel`, `hi-bit`, `arcade-sprite` |
| Layered 2D planes in a 3D camera (multiplane) | free parallax, depth fog and light | any painted side view |
| Photogrammetry, Gaussian splats | real-world surfaces; splats are baked and need proxy collision | `photoreal`, `military-gritty` |

## 9. Finishing layers, not styles

Post effects that go over a style; offer them after the pick, never as their own option. Keep them out of asset
prompts and add them in the engine.

| Layer id | What | Notes |
|---|---|---|
| `crt` | scanlines, phosphor mask, slight bloom, curvature | a shader over a correctly integer-scaled image; optional; can hide small features |
| `tilt-shift` | blur bands at top and bottom, a miniature-diorama read | screen-y blur is cheaper than true depth of field; built into `pixel-diorama` |
| `film-grain` | animated grain, dust, flicker, vignette | built into `rubber-hose`, `silhouette`, `horror-real` |
| `vhs` | chromatic aberration, tracking noise | `synthwave`, analog-horror moods |
| `bloom` | glow on bright pixels | on pixel art, only as hard bands (pixel-art.md) |
| `pop-graphic-ui` | menus as the art: tilted angular panels in two or three hard colours (one signature colour, often red, with black and white), ransom-note collage type, halftone, silhouette cut-ins, fast slide-ins with overshoot | DOM/CSS (`skew`, `clip-path`, back-out easing); pairs with any world style; test legibility; refs Persona 5 (2016†), Persona 3 Reload (2024), Metaphor: ReFantazio (2024†) |

## 10. When the creator has no image generator

Show the shipped gallery picture of each chosen style instead of generated screens (the Style Browser,
`pixelriver styles browse`). Each picture shows its style in a scene of the game type it is best known for, not the
creator's game. Say so in one sentence. Then offer a code-drawn mockup of the creator's own main screen in the picked
style (any `code-*` route style can be mocked up directly), or a written art direction.
