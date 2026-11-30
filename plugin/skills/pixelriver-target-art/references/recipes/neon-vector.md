# Neon Vector: the style recipe

The recipe a lead starts from for the `neon-vector` style (`pixelriver styles show neon-vector`): glowing outline
shapes on a black void, one hue per kind of thing, bloom and additive light. Read it with
[code-art.md](../code-art.md) (section 2, Phaser: glow, filters and particles) and
[style-recipes.md](../style-recipes.md) (measuring a game that is not pixel art).

## 1. The value key

The atlas key: `mean luminance 15-55 · near-black (luminance < 40) at least 65% of pixels` (its own gallery frames
measure a mean of 26-36 and 72-81% near-black). Copy it to `art/direction.md` as `- Value key (gameplay): …`, or
write the target's own numbers there (style-recipes.md step 4). `pixelriver pixel stats <capture> --style neon-vector`
checks a gameplay frame against it; a frame whose black lifts to grey under the bloom fails it.

## 2. Drawing the frame

- **Lines, not fills:** each shape a 1-3 px white-hot core line with a halo of its hue fading into the black; fills
  stay black or a dim tint of the hue. Pre-render each shape and its glow to a texture once (code-art.md, Glow).
- **One hue per kind** (player, each enemy type, pickups, bullets) from 5-6 saturated hues, named on
  `art/direction.md` under Reserved signals so `pixelriver compare` counts each one's share.
- **Additive light:** glow sprites and particles with `blendMode: 'ADD'`; overlaps go white-hot, which is the look.
- **The background:** pure black or a near-black tint, with at most a faint grid that bends around blasts; the grid
  stays under the near-black line of the key.

## 3. Bloom in Phaser 4

```ts
this.cameras.main.setBackgroundColor(PALETTE.bg);           // first: opaque, or ADD sprites draw dark boxes
const [bloom] = Phaser.Actions.AddEffectBloom(this.cameras.main, { threshold: 0.55, blurRadius: 3, blendAmount: 0.8 });
```

- **The opaque camera background comes first.** A camera with filters renders into a buffer that clears
  transparent; additive sprites over it show as dark rectangles under the bloom. It is never the sprites' rotation or
  the texture atlas.
- **Strength:** start at threshold 0.5-0.6, blurRadius 2-4, blendAmount 0.6-1. Raise it while the lines still read
  as lines at 1x and the near-black share stays in the key; past that the halo turns the void into fog.
- **UI and text** on a second camera without filters (`this.cameras.add()` with `ignore` lists), so the score stays
  crisp. Animate `bloom.blur` or `bloom.parallelFilters.blend.amount` for a kill or a combo, briefly.

## 4. Pitfalls

- **A full-screen white flash turns the frame grey:** every compare and target check that catches it reads flat grey
  with no strong colour. Flash the hit thing, the frame's edges in its hue, or a short bloom boost, for 2-3 frames;
  never an opaque white fill over the whole screen.
- **Dark boxes behind glow sprites:** the camera background (section 3).
- **A black lifted to grey:** too much bloom or a grid too bright; check the near-black share.
- **Measuring:** `pixelriver compare` takes saturation and the palette distance over the lit pixels and prints the
  near-black share as its own axis; the palette distance runs both ways, so a lost hue lifts it, and the strong-colour
  share and each reserved hue's share say which hue is lost.

## 5. What goes on art/direction.md

The value key line, the background hex, the hue of each kind under Reserved signals, the core line width, and the
bloom settings (threshold, blurRadius, blendAmount) with the decision behind any change.
