# UI and HUD lens

UI owns everything that tells the player their state, their options and what just happened: readouts, prompts,
markers, menus. A perfect render still fails when the player cannot read the objective in a quarter-second glance, or
when the interface looks pasted on from another game.

## Critical areas of focus

1. **Belongs to this world.** Its materials, light, lettering and motion come from the picture around it. Cover the
   names: could another game use this screen after changing its colours? Then it is wrong however well it is drawn
   (`pixelriver-ui` references/ui-review.md, The swap test).
2. **Information hierarchy.** Always there, there when needed, there when asked for. The first tier reads in under 250
   ms without the eyes leaving the action far.
3. **Legible type at play resolution.** On a TV at 1080p no text under 26 px (Xbox accessibility guideline); on a
   monitor 18-20 px for body, 14 px only for the least important. At 720p scale by 2/3.
4. **Contrast over any background.** Text at least 4.5:1 against the worst frame behind it, large text and marks 3:1
   (WCAG): over the brightest sky and the darkest corner, not over a mid-grey mock.
5. **Safe areas.** Inside 90% of the frame on TV builds; on phones clear of `env(safe-area-inset-*)`.
6. **Layout fidelity to the target.** Each element at the target's position and size within 1% of the frame's width.
7. **Marks.** Each reads as a silhouette at 24-32 px (1080p) and as a black shape at 16 px, in the hand the rest is
   drawn in.
8. **Change shows.** Nothing jumps silently; harm reads within one frame of the hit. No more than 3 flashes a second.
9. **Never colour alone.** Paired with shape, mark or place, and the same colour means the same thing everywhere. Safe
   for deuteranopia and protanopia (about 6% of men).
10. **Every device.** Controller, keyboard and mouse, and touch each get their own glyphs and layout, swapped within
    one frame of the last input. The focus is unmistakable.
11. **Screen budget.** In an action game under 10-15% with the centre clear. For a board, cockpit or interface-led
    game protect the region where the player acts.

## Critical techniques

- **Fixed-width digits** (`font-variant-numeric: tabular-nums`, or a monospaced digit set in a bitmap font), anchored
  on the side that does not move, so a counter does not jitter.
- **Weight over moving backgrounds:** medium or heavier; never light or thin below 24 px. All-caps labels get +5 to
  +10% letter spacing.
- **What makes text legible** is one treatment, the target's own: an outline, a shadow, or a surface that belongs to
  the world. Never all of them stacked.
- **Four homes for information:** in the world and the fiction, in the world only, in the fiction only, in neither.
  Match the target's mix; do not move a thing from one to another.
- **Small screens first.** Start at the smallest supported play area and reflow before text or touch targets get too
  small. The world scales on its own. Pixel art snaps to whole pixels at whole factors.
- **What was just lost** stays a moment beside what is left (300-500 ms), then goes, so a hit reads at a glance.
- **Quiet at rest.** When play is busy only what needs the player moves; everything else holds still.
- **What is out of sight** is pointed to from inside the edge (5%), by distance and by kind.
- **Touch:** targets at least 44 pt (Apple) or 48 dp (Android), 8 dp apart; what is pressed most sits in the thumbs'
  arcs.
- **Overlay:** the target over the capture at 50% opacity or in difference blend, nudged until edges cancel. What is
  left over is the layout error.

## How a lead works

1. List every element the target shows, its tier, its anchor and the data it shows.
2. Measure the target at its native resolution: position and size as a share of the frame, cap height, stroke widths,
   gaps, the colour of each fill, stroke and text.
3. Block it out at those measures; check the safe area and the clear region.
4. Match the type: its class, weight and tracking, sized by cap height.
5. Test it over the worst backgrounds in real captures, then draw it in the world's own hand.
6. Then what moves, then each device's layout and glyphs.
7. Review by glance (250 ms, then ask), by squint, in greyscale, in a colour-blind simulation, and by the swap test.

## Failure tells

- A box over a dimmed game with its choices in a stack, or rows of sliders and switches: nobody designed this screen.
- Every screen the same screen with another heading.
- Counters that jitter sideways as they tick: proportional digits.
- Text that vanishes over the sky or snow: checked only over a dark mock.
- Values that jump with nothing to show it: state written straight to the label.
- Something cut off on a phone's notch: no safe-area insets.
- The browser's own font in a stylized game: no font chosen.
- Thin type blurring at 720p, or a pixel font with half-pixel smearing: no whole-number scale.
- Accent colours with no meaning, or a value shown by colour alone.
- Marks in different hands: assets from mixed sources.
- An interface that covers the play: judged at a large preview size, never at play size.
- Keyboard glyphs shown to a gamepad player: no last-input detection.
- A value that animates `width` (layout on every frame).
- Two names for one thing across screens: no word sheet (`pixelriver-polish` references/words.md).
- Controller glyphs redrawn to look like one console maker's buttons, or a store badge drawn by hand: no licensed set.

## Judging against the target

- Crop each element from the target and the capture at the same framing (`pixelriver zoom <capture.png> --rect
  x,y,w,h`), plus the whole layer side by side with `pixelriver compare`.
- Measure position and size as a share of the frame, cap height, stroke width and gaps. Sample the colours. Count the
  elements present in each.
- Contrast of text against its local background, and whether what makes it legible is the target's treatment.
- Motion cannot show in a still: check one value change, and one screen opening, in a `pixelriver playtest` sequence.
- Score 0-10: 10, a UI lead signs it off beside the target (positions within 1% of the frame, same type class and
  weight, colours within a few hex steps, change shows); 7, right layout and style with visible gaps; 4, present but
  wrong in a deciding way (wrong place, unreadable, a stock box); 0, missing.
- A gap line names the element, the measured difference ("ammo counter cap height 14 px vs 22 px in target, anchored
  bottom-right not bottom-center"), the technique and the PixelRiver method.

## Making it in PixelRiver

- **No `backdrop-filter` over a WebGL canvas:** the blur re-reads the canvas every frame and doubles the screenshot
  readback in a software renderer.
- **It can live in the DOM, on the canvas or in the scene.** The starters' behaviour (focus, press, values, touch)
  takes all three. DOM text is crisp at any DPI; update it when a value changes, never every frame, and animate
  `transform` and `opacity` only.
- **Phaser**: `BitmapText` for pixel and stylized fonts, and a camera of its own at zoom 1, so world zoom and shake do
  not move what must be read.
- **three.js**: objects in the scene, an orthographic scene rendered after the main pass, `CSS2DRenderer` or SDF text
  (troika-three-text) for words in space; markers projected with `vector.project(camera)`.
- **Fonts**: OFL fonts bundled locally with `font-display: block`, so a readout never flashes a fallback; the licence
  goes on the asset page.
- **Glyphs and marks**: key and controller prompts from one CC0 or OFL set stored in the game, its licence on the
  asset page; a platform or store named in text unless its own brand rules allow the mark for this use.
- **Assets**: `pixelriver guide asset-recipes`, with a crop of the target as reference; check them at shipped size.
- **Verify**: capture each device and aspect with `pixelriver playtest` and put the crops beside the target with
  `pixelriver sheet`. Record what fixed legibility with `pixelriver wiki learn`.

Idea adapted from tasteskill (MIT) by Leonxlnx.
