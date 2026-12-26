# What every interface owes the player

How the screens look is the game's own (`pixelriver guide interface-design`). This page holds the limits that do not
depend on the look: text a player can read, motion that costs no frames, glyphs and credits that may ship. Players feel a
break of them as unfinished well before they can put a name to it.

## Contents

1. Text
2. Motion
3. The counts
4. Glyphs, marks and credits
5. Rules that over-fire

## 1. Text

- The smallest text is 16 px at 720 logical and never under 12 CSS px at a phone size (the playtest's `legibility` block
  warns below that). A word over a moving scene keeps 4.5:1 against the worst frame behind it.
- One size per kind of text, each about 1.25 times the next, held in one place in the code. More than six on one screen
  and nothing leads. One family to display, one to read, bundled with the game.
- Digits that change use tabular numerals.
- A pixel-art game uses whole logical pixels.

Write the sizes on `art/direction.md` `## UI typography`: Role, Size at 720 logical, Weight, Font.

## 2. Motion

- **Input first:** a press acts when it lands and the animation follows; the focus shows at once. A screen change is
  usable within 0.4 s of its press, however long the show goes on.
- **In a DOM interface animate `transform` and `opacity`** (and colour), never `width`, `height`, `top`, `left`,
  `margin` or `padding`: each lays the page out again on every frame. A value that fills grows by `transform: scaleX(<0
  to 1>)`.
- **Reduce motion** (the game's own setting and `prefers-reduced-motion`): everything is in its place at once and can
  still be told apart; only the travel goes.
- How long a banner stays is counted in game time and kept with the game's other numbers, never as a CSS duration: CSS
  runs on wall time and lingers in kit-stepped captures.

## 3. The counts

The playtest report's `ui-system` line gives them per size (`pixelriver playtest .`, a script or a scenario run). Above
a limit it warns, never a failure. It says nothing about how a control or a box looks:

| Count | Limit |
|---|---|
| Font sizes on one screen | 6 |
| Font families | 2 |
| Transitions or animations on a layout property | 0 |

It reads what the DOM shows. Text and motion inside an element with the attribute `data-playfield` are the game (a
board, a hand of cards) and are left out. What is drawn on the canvas or in the scene is not counted: judge it on
captures.

## 4. Glyphs, marks and credits

- Key and controller prompts come from one glyph set with a licence that allows shipping it (CC0 or OFL), stored in the
  game with the licence on its asset page. Never a drawn or generated look-alike of a console maker's button marks or of
  a store badge.
- A platform or store is named in text, unless its own brand rules allow the mark for this use; then the rule and its
  source go on the asset page.
- The credits are reached from the title and from the winning end. They hold every line of `CREDITS.md` (`pixelriver
  services licenses --write`) and each bundled font with its licence, and end with the PixelRiver badge under Tools.
  Nothing is credited over gameplay, and the badge is never on the title.

## 5. Rules that over-fire

| Rule | What it breeds | Counter |
|---|---|---|
| Few text sizes | every text the same size | use the whole range: one very large, the rest small |
| Motion never holds a player up | gameplay juice flattened too | hits keep their stop and shake, a menu keeps its show |
| No hard cuts (catalog §13) | a slow fade on every step | a step inside a screen is instant |
| Every motion has a message | a dead, static title | a world that is alive is a message (catalog §9) |
| Threats stand out (catalog §6) | everything outlined and glowing | only threats and the player get the treatment |

Idea adapted from tasteskill (MIT) by Leonxlnx.
