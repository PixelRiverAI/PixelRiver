# One UI system for the game's own screens

The title, menus, pause, settings, HUD, banners and end screens are one product. Built one screen at a time they
drift: a 22 px heading here and a 28 px one there, three button looks, panels with three corner radii, eleven
different animation times. A player feels that as unfinished well before they can put a name to it. This page makes the look of
the UI a handful of numbers, declared once and used everywhere, and gives a way to settle the choices nobody made
for you. Gameplay juice (hit-stop, shake, particles: recipes.md) is not bound by it.

## Contents

1. Declare the tokens once
2. The type scale
3. Spacing, radii, one button and one panel
4. Motion for menus and the HUD
5. The counts
6. Choices you make alone: deal them
7. Glyphs, marks and credits
8. Rules that over-fire

## 1. Declare the tokens once

In a web game with a DOM UI, the tokens are CSS custom properties on `:root` in the game's UI stylesheet (a
starter-made game: `src/ui/ui.css`, whose `:root` block already holds the colours, fonts, `--radius` and
`--panel-radius` that `ui.ts` sets from `src/core/constants.ts`, and declares the type sizes `--t-*`, the spacing steps
`--space-*` and the motion times `--d-*` and `--ease-*`). Give those the values from `art/direction.md`, then make
every other rule read `var(--…)`:

```css
:root {
  /* type: one size per role, each step about 1.25x the next */
  --t-title: clamp(40px, 8.4vmin, 60px);
  --t-heading: clamp(24px, 4.4vmin, 32px);
  --t-hud-value: clamp(20px, 3.5vmin, 25px);
  --t-body: clamp(16px, 2.8vmin, 20px);
  --t-label: clamp(14px, 2.3vmin, 18px);
  /* spacing: every gap, margin and padding is one of these */
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-5: 24px; --space-6: 32px; --space-7: 48px;
  /* motion: menus and HUD chrome (movement only) */
  --d-press: 80ms; --d-hover: 120ms; --d-panel: 200ms; --d-screen: 300ms;
  --ease-ui: cubic-bezier(0.2, 0, 0, 1);            /* no overshoot: menu steps, panels, focus */
  --ease-juice: cubic-bezier(0.34, 1.56, 0.64, 1);  /* overshoots: pops, banners, score */
}
```

- The values are examples: take this game's type scale, spacing steps, button and panel recipe from
  `art/direction.md` `## UI typography`, its motion times from `ui/flow.md` `## Transitions`, and check both against
  the target frames.
- How long a banner stays is a hold on game time, kept in the constants module (starter: `ui.ts` times it), never a
  CSS duration: CSS animations run on wall time and linger in kit-stepped captures. Only the banner's entrance uses
  a duration token.
- Outside `:root`, no literal font size, radius, duration or easing (a 1 px border, `0` and `100%` are fine).
- Text and tweens drawn on the canvas (Phaser text, a world-space label, a tweened banner) read the same numbers from
  one constants module, so the DOM and the canvas agree. A game with no DOM UI declares them there only.
- A pixel-art game uses whole logical pixels for sizes and spacing, and no radius or one chunky step.

## 2. The type scale

- Five or six roles at most (title, heading, HUD value, body, label), each one variable.
- One size per kind of text on every screen: every button label, every panel heading, every HUD label.
- Each step is about 1.25 times the next, so levels read as levels. The title may jump further.
- The smallest role stays above the legibility floor: 16 px at 720 logical (catalog §19) and never under 12 CSS px
  at a phone size (the playtest `legibility` block warns below that).
- At most two families (a display face and a body face) and two weights; HUD numbers use tabular numerals
  (`pixelriver-target-art` references/lenses/13-ui-hud.md).
- Write the scale on `art/direction.md` `## UI typography` as a table: Role, Size at 720 logical, Weight, Font.

## 3. Spacing, radii, one button and one panel

- Every gap, margin and padding is a step of one list. One gap between a heading and its content, everywhere.
- One radius family: a control radius and a panel radius, from the target's shapes.
- One button recipe (fill, border, radius, padding, label role) with two looks: the primary (one per screen: Play,
  Resume, Retry) and the quiet one. One panel recipe (fill, border, radius, padding, shadow). No screen invents a
  third.
- An element that breaks the system on purpose (a wooden sign in the world, a boss's name card) is written on
  `ui/flow.md` with its reason and counted apart.

## 4. Motion for menus and the HUD

Menu and HUD motion is read dozens of times a session; it wants one rhythm. Starting values: press 60-100 ms, hover
and focus 80-120 ms, a panel 150-250 ms, a screen change 200-400 ms. A banner holds 1.0-1.5 s of game time (§1).

- **Two easings.** A plain ease-out for menu steps, panels and focus moves; one that may overshoot for pops, banners
  and score changes.
- **Animate `transform` and `opacity`** (and colour). Never `width`, `height`, `top`, `left`, `margin` or `padding`:
  those re-lay-out the page on every frame of the tween. A health or progress bar fills with
  `transform: scaleX(<0 to 1>)` and `transform-origin: left`.
- **Input first.** A press acts when it lands and the animation follows. No menu step waits for an animation to end.
- **The focus ring appears at once**, with no transition.
- **Every motion has a message.** Each transition and banner on `ui/flow.md` `## Transitions` names what it tells
  the player (a new stage, a death, a reward). One with nothing to say is cut. Nothing loops or pulses unless it
  shows a live state (low health, a ready ability, the start prompt).
- **Reduce motion** (the game's own toggle and `prefers-reduced-motion`): every screen's text and buttons are in
  place and visible at once; only the movement goes. One rule on `:root` that sets the movement tokens (press, hover,
  panel, screen) to `0ms` does it; holds keep their time, so a banner still stays long enough to read.

## 5. The counts

Write these into `polish/juice.md` (catalog §23). The playtest report's `ui-system` line gives the counts per size
(`pixelriver playtest .`, a script or a scenario run), with a warning above a limit and on an animated layout
property, never a failure:

| Count | Limit |
|---|---|
| Literal font sizes, radii, durations and easings outside `:root` | 0 |
| Font sizes in use | 6 |
| Font families | 2 |
| Duration tokens declared for menus and chrome | 6 |
| Button looks | 2 |
| Panel radii | 2 |
| Transitions or animations on a layout property | 0 |

HUD feedback from `pixelriver-target-art` references/lenses/13-ui-hud.md (a ghost bar's drain, a roll-up, a pop, a
flash, a prompt in and out) reuses a token or gets a named one of its own within the six. Loops that show a live
state (a spinner, a low-health pulse) and holds on game time (a banner, a ghost bar's hold) are not counted.

What the line counts: the font sizes, font families, button looks, panel radii and transition or animation times
the DOM UI shows, and motion on `width`, `height`, `top`, `left`, `right`, `bottom`, `margin` or `padding`. Buttons,
text and motion inside an element with the attribute `data-playfield` are the game, not its UI, and are left out
of the ui-system count (a board, a hand of cards, a keyboard of letter keys built from DOM elements). UI drawn on a
canvas is not counted: count it on a sheet of every screen's capture (`pixelriver sheet <out.png> <folder>`).

The first and fourth rows are read in the stylesheet, which the line does not see: `font-size:` without `var(`;
`border-radius:` without `var(`; `transition` or `animation` lines with a number of `s` or `ms`; the `--d-*`
tokens declared on `:root`.

## 6. Choices you make alone: deal them

Some choices are settled by nobody: the brief is silent, the user said "you choose", the locked target frames do not
show them. Left to habit they come out the same in every game (the same pixel font, a dark rounded panel, a centred
logo over a pulsing prompt, a black fade). Four are dealt instead: the **UI font**, the **title layout**, the
**transition style** and the **panel style**. The user's words and the target frames always win, and the palette
and art style are never dealt.

1. **Write a short list per choice**: four to six options that fit this game's genre, traits and target, in
   alphabetical order (so the order is not a choice). Starting points:
   - Title layout: the logo low and to one side over the live attract demo; the logo at the top with the play field
     visible and the start prompt where the player stands; the title set into the world (a sign, a banner, carved
     stone); art on one side and the menu list on the other; the title as the first playable screen (move to start).
   - Transition: an iris closing on the player; a wipe in the direction of travel; a flash to an accent colour; tiles
     flipping; a curtain of the game's own material (water, leaves, ink, static); a zoom through to the next scene;
     a fade through the background colour.
   - Panel: a hairline frame with square corners; a solid fill with a thick offset shadow; cut corners; a card with a
     slight tilt on its heading; no panel, text on a darkened band; a nine-slice frame drawn from the game's art.
   - UI font: families of the class the target shows (pixel, condensed, rounded, stencil, serif, geometric) that are
     licensed for bundling (check the licence file in the font's own download), bundled locally and above the
     legibility floor at the smallest role.
2. **Strike what you know the last games took.** Strike from each list what the user says their recent games used,
   and what `decisions/ui-picks.md` of another of their PixelRiver games says when you can read it. Nothing known
   strikes nothing: the seed already differs from game to game.
3. **Deal.** The seed is the number of letters and digits in the game's title plus the minute of `created` in
   `pixelriver/project.json` (`pixelriver project show`). For choice k (font 1, title layout 2, transition 3,
   panel 4) take option `((seed + k) mod <options left>) + 1` of the list as written. Take that result. Moving to
   the next option needs a reason written beside the pick: it clashes with the locked target, it fails legibility,
   its licence forbids bundling.
4. **Record.** Each pick goes where it belongs (font and panel on `art/direction.md` `## UI typography`, the title
   layout on the title row of `ui/flow.md` `## Screens`, the transition on `ui/flow.md` `## Transitions`), ending
   "(dealt: seed <n>, option <k> of <m>; struck: <names or none>)". Then one decision page that lists the four
   picks, each short list and what was struck:

   ```bash
   pixelriver wiki new decisions/ui-picks.md --type Decision --title "UI picks dealt for <title>" --description "The UI font, title layout, transition and panel style, dealt from short lists."
   ```

   The picks are a record, not a learning: never write them with `pixelriver wiki learn` (`learnings.md` is for what
   cost more than one attempt, and an entry there answers the commit gate's learnings check).
5. When you also write the target prompts yourself (a hands-off or "you choose" run), deal before the title frame's
   prompt and use the dealt title layout as its composition line, so the target and the build agree.

## 7. Glyphs, marks and credits

- Key and controller prompts come from one glyph set with a licence that allows shipping it (CC0 or OFL), stored in
  the game with the licence on its asset page. Never a drawn or generated look-alike of a console maker's button
  marks or of a store badge.
- A platform or store is named in text, unless its own brand rules allow the mark for this use; then the rule and its
  source go on the asset page.
- Credits are one screen, reached from the title and from victory, listing every line of `CREDITS.md`
  (`pixelriver services licenses --write`) and each bundled font with its licence, then ends with the PixelRiver badge under
  Tools (the starter's Credits screen is reached from the title; adding it to victory is a polish item). Nothing is credited over gameplay.

## 8. Rules that over-fire

| Rule | What it breeds | Counter |
|---|---|---|
| One type scale | every text the same size, no hierarchy | the scale has five roles: use the title and heading |
| Menu motion is quick and plain | gameplay juice flattened too | the tokens bind menus and HUD chrome; pops keep the overshoot, hits keep their stop and shake |
| No hard cuts (catalog §13) | a slow fade on every menu step | state changes take the screen time; steps inside a menu are instant or the panel time |
| Every motion has a message | a dead, static title | ambient motion that shows the world is alive is a message (catalog §9) |
| No shake on tiny events (catalog §2) | no feedback at all on small hits | keep the flash and the sound; drop only the shake |
| Threats stand out (catalog §6) | everything outlined and glowing | only threats and the player get the treatment |
| Deal the choice | a pick that fights the target | the target wins: move to the next option and write why |

Leave alone: all-caps HUD labels with tracking, overshoot on a score pop, an exclamation mark on a clear banner, and a
recorded element that sits outside the system on purpose.

Idea adapted from tasteskill (MIT) by Leonxlnx.
