# Post-processing and color grade lens

Post owns how scene light becomes screen color: the tone curve, exposure, grade, bloom, atmosphere and lens
character. Wrong post makes correct lighting look washed out, crushed or cheap, and it is the fastest single lever
toward or away from the target's look.

## Critical areas of focus

1. **HDR pipeline.** Lighting and bloom work in linear, scene-referred float (half float targets); one tone mapper
   converts to display; sRGB output encoding happens exactly once.
2. **Tone curve.** Contrast and highlight rolloff match the target: shoulders where its brights compress, toe where
   its shadows lift or crush. Middle gray (0.18 linear) lands near the target's mid value.
3. **Exposure.** Mean brightness within about 1/3 stop of the target; highlights clip only on light sources and
   speculars, never on large surfaces.
4. **Eye adaptation.** If used, it is clamped to a narrow range (about +-1.5 EV) and asymmetric: dark to bright in
   0.3-1 s, bright to dark in 2-4 s. Gameplay readability never depends on it settling.
5. **White balance and grade.** Neutrals sit where the target's do (a gray wall reads the same tint); split toning
   matches: shadow hue, highlight hue and their strength.
6. **Saturation and contrast in the grade.** Overall chroma within about 10% of the target; skin, the player's
   accent and danger colors stay on hue after the grade.
7. **Bloom.** Only emissives and highlights above white bloom; the halo size and intensity match the target's lamps;
   no veil over the whole frame.
8. **Atmospheric fog.** Density and color per depth layer match the target; fog color agrees with the sky and light;
   the play plane keeps full contrast.
9. **Lens effects.** Vignette, grain, chromatic aberration, lens dirt and flare at the target's amount, usually
   subtle; none of them at the center of action.
10. **Sharpness and anti-aliasing.** Edges clean on thin geometry (rails, cables) without a soft, smeared frame;
    no shimmer in motion.
11. **Depth of field and motion blur.** Usually none on the play plane; allowed for menus, cutscenes and far
    backgrounds only.
12. **Cost.** The whole post chain fits about 2-4 ms per frame on the target device at its resolution.

## Critical techniques

- **ACES filmic**: the common film-like curve (three.js uses Stephen Hill's fit). Strong contrast and a saturated
  look; bright saturated colors skew in hue (blue to purple, red to orange-yellow) and clip. Good for punchy action.
- **AgX**: Troy Sobotka's curve; bright colors desaturate toward white as they brighten, so lamps and fire look
  physical. Lower contrast and saturation by default; add contrast or a "punchy" look in the grade.
- **Khronos PBR Neutral**: keeps base colors near their authored values up to the highlights; good for stylized
  and product-like looks where palette accuracy matters more than a film look.
- **Filmic curve anatomy**: toe (shadow lift or crush), linear section (mid contrast), shoulder (highlight
  compression). Name which part differs from the target before touching anything else.
- **Exposure in stops**: change exposure by powers of 2 (one stop = 2x); match exposure before contrast, contrast
  before color.
- **Eye adaptation (auto exposure)**: meter average log luminance (center-weighted), map it to exposure, clamp the EV
  range and smooth it with separate up and down speeds.
- **LUT grading**: render a neutral (identity) LUT strip with a capture, grade the capture in an image editor,
  apply the same moves to the strip, and load it as a 3D LUT (32 or 33 cubed). Grade after tone mapping, on display
  values.
- **Lift, gamma, gain (ASC CDL slope, offset, power)**: per-range color moves; lift tints shadows, gain tints
  highlights, gamma moves mids. The basis of split toning.
- **Split toning**: shadows pushed toward one hue (teal 190-210 degrees), highlights toward its complement (orange
  30-40 degrees), each at 5-15% strength. Keep skin and accents protected.
- **Bloom threshold**: in HDR, threshold at or above 1.0 so only above-white pixels bloom; mip-chain (dual filter)
  bloom with a wide, soft falloff; intensity 0.3-1.0. In LDR, threshold 0.8-0.9 and smaller radius.
- **Selective bloom**: bloom only tagged objects (emissive layer), for stylized glow without lifting the scene.
- **Exponential and height fog**: density falls with height so valleys fill and skies stay clear; fog color
  sampled from the horizon sky; a second, denser layer for the far background.
- **Vignette**: corners 10-25% darker with a wide, soft falloff, offset so the center 60% is untouched.
- **Film grain**: animated per frame, 1 px at native resolution, 2-4% luminance amplitude, stronger in shadows than
  highlights; it hides banding in dark gradients.
- **Chromatic aberration**: radial, 1-2 px at 1080p at the corners, zero at center; a hit-reaction spike up to 4-6
  px for 100-200 ms works as feedback.
- **Sharpening**: contrast adaptive sharpening (CAS-style) at 0.2-0.4 after anti-aliasing, never before.
- **Anti-aliasing choice**: MSAA 4x for geometry edges (costly in bandwidth, misses shader aliasing), SMAA for
  post-process edge AA (sharp, cheap), FXAA (cheapest, softest), TAA (best on specular shimmer, but ghosting and
  softness; needs motion vectors and jitter).

## How a lead works

1. Check the pipeline: linear lighting, half float buffers, one tone mapper, one sRGB encode. Fix this first.
2. Neutral base: post off except the tone mapper; exposure set so middle gray sits right.
3. Choose the curve against the target: ACES, AgX or Neutral by the highlights' look (hue skew vs desaturation).
4. Match exposure, then contrast (toe and shoulder), then white balance, then saturation, in that order.
5. Grade: split toning and per-range moves, baked into a LUT once stable.
6. Bloom on emissives, then fog per layer, then lens effects (vignette, grain, CA) at the lowest amount that reads.
7. Anti-aliasing and sharpening last, checked in motion.
8. Review habits: A/B with post off and on, A/B against the target at the same framing, check a gray card and a
   saturated swatch in the scene, view the luminance histogram, play in motion for shimmer, and check on a second
   display or in a lit room.

## Failure tells

- Washed-out, gray frame: tone mapping applied twice or sRGB encoded twice; or no tone mapper with lights clipped.
- Hue-shifted fire and neon (cyan-blue lamps, yellow reds): ACES pushing saturated highlights; try AgX.
- Haze over everything: bloom threshold below 1.0 in HDR, or bloom on the whole frame at high intensity.
- Banding in skies and dark fog: 8-bit buffers or no grain or dither.
- Crushed blacks the target does not have: high contrast grade or negative lift.
- Every surface clips to white in daylight: exposure set for the dark interior; no eye adaptation or zone exposure.
- Heavy CA, grain and vignette on gameplay: lens effects as a style substitute.
- Soft, smeared frame: FXAA plus a low pixel ratio and no sharpening.
- Shimmer on rails and specular highlights: no MSAA or SMAA, pixel ratio 1 on a high-DPI screen.
- Fog that flattens the play plane: fog tuned for the background applied at one density to all depths.
- Depth of field blurring gameplay objects: cinematic setting left on.

## Judging against the target

- Crop with `pixelriver zoom` at the same rects: the brightest light and its halo, the darkest shadow region, a
  neutral surface (wall, concrete), a saturated accent, a sky or fog gradient, and one frame corner.
- Sample hex values in both: the neutral (tint and value), the darkest dark and the brightest non-source light
  (curve endpoints), the accent (hue drift after the grade), the halo radius around a lamp as a fraction of frame
  width, and fog color at two depths.
- From `pixelriver compare <capture.png> <target.png>`, read brightness and contrast; then compare histograms by eye
  (toe and shoulder shape).
- Inspect corners for vignette darkening (percent below center) and CA (color fringe width in px); inspect thin
  edges for aliasing.
- Score 0-10: 10, a post and grade lead signs it off beside the target; 7, right curve and grade with visible
  gaps (bloom a little wide, shadows slightly too cool); 4, present but wrong in a deciding way (wrong curve
  family, half a stop off, grade tint reversed, haze veil); 0, no tone mapping or grade relation to the target.
- A gap line names the region, both measurements (neutral wall #6b6f73 vs #75706a), the technique (warm the gain,
  cool the lift by 8%) and where it is set (ToneMappingEffect mode, LUT, BloomEffect threshold).

## Making it in PixelRiver

- **HDR pipeline in three.js with postprocessing**: create the renderer with `antialias: false, stencil: false,
  depth: false`; set `renderer.toneMapping = THREE.NoToneMapping` and keep `outputColorSpace = SRGBColorSpace`.
  `new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 })`, add a `RenderPass`,
  then `new EffectPass(camera, bloom, toneMapping, lut, vignette, noise)`. Effects run in the order listed: bloom on
  HDR before tone mapping, grade after it.
- **Tone mapping**: `new ToneMappingEffect({ mode: ToneMappingMode.AGX })` (also `ACES_FILMIC`, `NEUTRAL`).
  `ToneMappingMode.REINHARD2_ADAPTIVE` with `adaptationRate`, `middleGrey`, `whitePoint` gives auto exposure. Cheaper
  stand-in: per-zone exposure values, lerped with separate up and down rates. Without postprocessing, use
  `renderer.toneMapping = THREE.AgXToneMapping` and `toneMappingExposure`.
- **Bloom**: `new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.0, luminanceSmoothing: 0.03, intensity:
  0.6, radius: 0.7 })`; push emissive intensity above 1 on lamps so only they bloom. `SelectiveBloomEffect` for
  tagged objects.
- **LUT**: load a `.cube` with `LUTCubeLoader`, then `new LUT3DEffect(lut, { tetrahedralInterpolation: true })`
  after the tone mapper. Make the LUT by grading a capture plus an identity strip in an image editor.
- **Lens**: `VignetteEffect({ offset: 0.35, darkness: 0.4 })`; `NoiseEffect` with `blendFunction:
  BlendFunction.OVERLAY` and opacity 0.03-0.06; `ChromaticAberrationEffect({ offset: new Vector2(0.0008, 0.0008),
  radialModulation: true, modulationOffset: 0.3 })`.
- **Anti-aliasing**: MSAA via `multisampling` (WebGL2), plus `SMAAEffect` in its own `EffectPass` (convolution
  effects such as SMAA and CA cannot share one pass with each other). postprocessing has no production TAA; avoid
  heavy specular aliasing at the material level (roughness above about 0.2 on thin parts). Use
  `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`.
- **Fog**: `THREE.FogExp2(color, density)` sized to the scene scale, color matched to the horizon; height fog via
  `onBeforeCompile` on materials; a far background layer can carry its own fog painted in.
- **Phaser and canvas**: Phaser 4 filters (code-art.md section 2): camera `filters.external.addVignette`,
  `filters.internal.addColorMatrix()` (`.colorMatrix.saturate()`, `.contrast()`, `.brightness()`), bloom through
  `Phaser.Actions.AddEffectBloom(camera, { threshold, blurRadius })` (v4 has no Bloom filter) and per-object
  `enableFilters().filters.internal.addGlow`; canvas 2D `ctx.filter` (`contrast()`, `saturate()`) and gradient
  overlays for vignette and split tone. There is no HDR there: bloom works on LDR, so threshold high.
- **Measure and log**: check post cost with `pixelriver perf probe` (each effect on and off); record grade settings
  that matched with `pixelriver wiki learn` and failed ones with `pixelriver wiki tried`.
