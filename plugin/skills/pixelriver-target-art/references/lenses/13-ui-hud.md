# UI and HUD lens

UI owns every pixel that tells the player their state, their options and what just happened: HUD, prompts, markers,
menus. A scene with a perfect render still fails when the player cannot read health, ammo or the objective in a
quarter-second glance, or when the HUD looks pasted on from another game.

## Critical areas of focus

1. **Information hierarchy.** Three tiers: always on (health, ammo, crosshair, objective), contextual (prompts,
   pickups, boss bar), on demand (map, inventory). Tier 1 reads in under 250 ms without moving the eyes far from
   the action.
2. **Legible type at play resolution.** On a TV at 1080p no text under 26 px (Xbox accessibility guideline); on a
   monitor 18-20 px minimum for body, 14 px only for tertiary labels. At 720p scale by 2/3 (17-18 px TV body).
3. **Contrast over any background.** Text at least 4.5:1 against the worst frame behind it, large text and icons at
   least 3:1 (WCAG). Check over the brightest sky and the darkest corner, not over a mid-grey mock.
4. **Safe areas and margins.** Critical HUD inside title safe (90% of the frame: 5% inset per side) on TV builds; on
   web 40-64 px corner margins at 1080p, plus `env(safe-area-inset-*)` on phones with notches and home bars.
5. **Layout fidelity to the target.** Each element at the target's position and size within 1% of frame width, the
   same anchor corner, the same gaps between elements.
6. **Style fit.** Panel shapes, corner cuts, stroke widths, transparency and palette come from the art direction:
   a gritty military HUD uses hairline strokes and stencil type, not rounded pastel pills.
7. **Icon clarity.** Every icon reads as a silhouette at 24-32 px (1080p) and as a black shape at 16 px; one stroke
   weight and one corner radius across the set.
8. **Motion and feedback.** Every value change animates (tween, roll, flash); nothing jumps silently. Damage reads on
   the HUD within one frame of the hit.
9. **Color coding with redundancy.** Color always paired with shape, icon or position. Red means harm, the same hue
   everywhere. Safe for deuteranopia and protanopia (about 6% of men).
10. **Input-aware layouts.** Controller, keyboard and mouse, and touch each get their own glyphs and layout; prompts
    swap glyphs on the last device used, within one frame.
11. **Diegetic consistency.** World markers, prompts and spatial labels share the HUD's type, color and stroke.
12. **Screen budget.** HUD covers under 10-15% of the frame during play; the center 50% stays clear but for the
    reticle.

## Critical techniques

- **Tabular numerals**: fixed-width digits (`font-variant-numeric: tabular-nums`, or a monospaced digit set in a
  bitmap font) so a counter does not jitter sideways as it ticks. Right-align counters to their anchor.
- **Tracking for caps**: all-caps labels get +5 to +10% letter spacing (`letter-spacing: 0.06em`); lowercase body
  gets none. Tight caps look cramped at small sizes.
- **Weight over moving backgrounds**: Medium or SemiBold for HUD text; never Light or Thin below 24 px. Bold only for
  one hero number (health, score).
- **Legibility backing**: a 1-2 px dark outline or a 2 px offset shadow at 60-80% opacity at 1080p, or a backing
  plate at 40-60% black. Pick the target's treatment; never stack all three.
- **Reference-resolution scaling**: author at 1920x1080, scale the whole HUD by `min(w/1920, h/1080)`, snap to whole
  pixels. Pixel-art HUDs scale by integer factors only.
- **Ghost (trail) bar**: on damage the health bar drops instantly, a lighter chunk behind it holds 300-500 ms, then
  drains over 200-400 ms. Shows how much was lost. Heals fill with a tween, no ghost.
- **Value tweens and roll-ups**: counters animate over 150-300 ms with ease-out; score roll-ups spin digits at a fixed
  rate (about 30 steps a second) and end with a 1.1-1.2x scale pop over 100 ms.
- **Damage flash**: the element flashes white or the harm color for 50-100 ms, with a 2-4 px shake on the bar, plus
  a vignette edge pulse on the hit side for directional damage.
- **Low-state pulse**: under 25% health or one magazine left, the value pulses at about 1.5 Hz with a color shift.
  Never faster than 3 flashes per second (photosensitivity).
- **UI taxonomy**: diegetic (in the world and fiction: an ammo counter on the gun), spatial (in the world, not the
  fiction: an outline, a waypoint), meta (in the fiction, not the world: blood on the screen edge), non-diegetic (the
  classic HUD). Match the target's mix; do not move info between categories.
- **Off-screen indicators**: edge-clamped arrows for threats and objectives, inset 5% from the edge, scaled by
  distance, colored by type.
- **Nine-slice panels**: corners fixed, edges and center stretched, so panels resize without blurring the cut corners.
- **Icon grid**: draw icons on a 64 px grid with a 2-4 px safe margin and a 3-4 px stroke, then test at the shipped
  size. Hand-hint the final size for pixel styles.
- **Touch ergonomics**: targets at least 44 pt (Apple) or 48 dp (Android), about 9 mm, 8 dp apart; primary actions in
  the bottom-corner thumb arcs; a floating virtual stick that spawns where the thumb lands, 10-15% dead zone.
- **Controller focus**: one visible focus state on menus (scale 1.05 plus highlight), D-pad and stick navigation with
  wrap, A/Cross confirms, B/Circle backs out on every screen.
- **Overlay A/B**: place the target over the capture at 50% opacity, or in difference blend, and nudge until edges
  cancel. Leftover edges are the layout errors.

## How a lead works

1. List every element the target shows, its tier, its anchor corner and the data it shows.
2. Measure the target at its native resolution: position and size in pixels and as a fraction of frame, type size by
   cap height, stroke widths, gaps. Sample each fill, stroke and text color.
3. Grey-box the layout with placeholder rectangles at those measurements; check safe area and the center clear zone.
4. Pick type: match the target's family class (grotesk, condensed, stencil, pixel), weight and tracking; set sizes by
   cap height, not point size.
5. Add the legibility treatment, then test over the worst backgrounds (brightest, busiest, darkest) in real captures.
6. Style pass: panels, cuts, transparency, palette from the art direction.
7. Motion pass: tweens, ghost bars, flashes, pops, prompt in and out (120-200 ms).
8. Input pass: controller, keyboard and touch layouts and glyph swapping.
9. Review habits: the glance test (show the frame 250 ms, ask what health and ammo were), squint test for hierarchy,
   grayscale test for color-only meaning, a colorblind simulation pass, and overlay A/B against the target.

## Failure tells

- Counters that jitter sideways as they tick: proportional digits.
- Text that vanishes over the sky or snow: no outline, shadow or plate; checked only over a dark mock.
- Values that jump with no tween or flash: state written straight to the label.
- HUD hugging the frame edge, cut off on a phone notch: no margins or safe-area insets.
- Default browser font (Times, Arial) or a system font in a stylized game: no font chosen.
- Thin type blurring at 720p, or a pixel font with half-pixel smearing: non-integer scale or no snapping.
- Five accent colors with no meaning: color not tied to information.
- Icons drawn in three different stroke weights: assets from mixed sources, not redrawn to one grid.
- A huge HUD covering the play space: authored at a large preview size, never checked at play size.
- Keyboard glyphs shown to a gamepad player, or touch buttons on desktop: no last-input detection.
- World markers in a different font and color from the HUD: built by a different code path.
- Health shown only as a red-to-green gradient: no shape or number for colorblind players.
- Every screen styled on its own: more type sizes, button looks or panel radii than the target shows; no shared
  scale (`pixelriver-polish` references/ui-system.md §5 has the counts).
- A health or progress bar that tweens `width` (layout on every frame), or each screen with its own timing: no
  shared motion values.
- Two names for one thing across the HUD, banners and end screens: no word sheet (`pixelriver-polish`
  references/words.md).
- Controller glyphs redrawn to look like one console maker's buttons, or a store badge drawn by hand: no licensed
  glyph set.

## Judging against the target

- Crop each HUD element from the target and the capture at the same framing (`pixelriver zoom <capture.png> --rect
  x,y,w,h`), plus the whole HUD layer side by side with `pixelriver compare`.
- Measure: each element's position and size as a fraction of frame width and height; cap height in pixels; stroke
  width; gaps. Sample hex values for fills, strokes, text and backing. Count elements present in each.
- Check legibility in the capture: contrast ratio of text against its local background, and whether the treatment
  (outline, shadow, plate) matches the target.
- Motion cannot show in a still: check one value change in a `pixelriver playtest` frame sequence for tween and flash.
- Score 0-10: 10, a UI lead signs it off beside the target (positions within 1% of frame, same type class and weight,
  colors within a few hex steps, values animate); 7, right layout and style with visible gaps (size or weight off,
  one missing element); 4, present but wrong in a deciding way (wrong corner, unreadable, generic font); 0, missing.
- A gap line names the element, the measured difference ("ammo counter cap height 14 px vs 22 px in target, anchored
  bottom-right not bottom-center"), the technique and the PixelRiver method.

## Making it in PixelRiver

- **No `backdrop-filter` on HUD panels** over a WebGL canvas: the blur re-reads the canvas every frame and doubles the
  screenshot readback in a software renderer. A semi-transparent fill (rgba(10,13,17,.55)) with a 1 px border reads
  the same at play distance.
- **DOM overlay** for most web HUDs: a fixed layer over the canvas, crisp at any DPI, CSS for type, `clamp()` sizes
  from a 1080p reference, `env(safe-area-inset-*)`, `font-variant-numeric`, `border-image` for nine-slice. Update text
  only when values change, never every frame, and animate with `transform` and `opacity` only.
- **Phaser**: `BitmapText` for pixel and stylized fonts (exact pixels, cheap updates), `NineSlice` game objects, a
  separate UI camera at zoom 1 so world zoom and shake do not move the HUD, tweens for values and flashes.
- **three.js**: screen HUD as DOM or an orthographic scene rendered after the main pass; spatial labels via
  `CSS2DRenderer` or SDF text (troika-three-text); world markers projected with `vector.project(camera)` and clamped
  to the screen edge for off-screen arrows.
- **Fonts**: OFL fonts (Google Fonts families) bundled locally with `font-display: block` for the HUD so it never
  flashes a fallback; record the license with the asset.
- **One system**: the type scale, spacing steps, radii and motion times are custom properties declared once in the
  UI stylesheet and read by every screen; a font, title layout, transition or panel style that neither the user nor
  the target settles is dealt, not picked by habit (`pixelriver-polish` references/ui-system.md).
- **Glyphs and marks**: key and controller prompts from one CC0 or OFL set stored in the game, its licence on the
  asset page; a platform or store named in text unless its own brand rules allow the mark for this use.
- **Assets**: icons and panels with `pixelriver image`, passing a crop of the target's HUD as `--ref`, on a flat
  background then cut to transparent; check them at shipped size with `pixelriver zoom`. Kenney UI packs (CC0) as a
  base for generic glyphs; controller glyphs from CC0 input prompt packs.
- **Verify**: capture each input mode and aspect (desktop, portrait, landscape) with `pixelriver playtest`; put the
  HUD crops beside the target with `pixelriver sheet`. Record what fixed legibility with `pixelriver wiki learn`.
- Does not work in a browser: platform system fonts that differ per OS (ship the font), true TV overscan (use the 90%
  safe frame anyway when the target is a console HUD).

Idea adapted from tasteskill (MIT) by Leonxlnx.
