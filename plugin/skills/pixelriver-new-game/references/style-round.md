# The style round

They pick named art styles in the Style Browser; each pick becomes one target frame of the same moment.

## Do this

**When:** the look is open: no picture, no named look, only "2D", "3D" or "pixel art", or they ask to see styles. Skip it
when Studio's brief, a picture or a named look already says what it is, and only record the style (Record it).

1. `pixelriver styles browse --max <2-4> --note "<the game in a line>"`: 2 for two credible directions, 4 when wide open. Its
   link line (`**[Your turn: pick your look](<url>)**`) ends your message.
2. `pixelriver turn wait` (in the background where a finished command wakes you), then `pixelriver styles picks --json`:
   the picks in order, each with its route and "can make now" or the service it lacks.
3. `pixelriver styles show <id>` for each pick: what sets it apart, its defaults, and the prompt block for the `Style:`
   slot.
4. One target frame per pick: the same moment, camera and HUD, only the style differs. Send them in one look-review round
   (`pixelriver guide look-review`), a `--title` per style.
5. Their pick settles the style: record it. The other screens follow in that style, then the lock. One pick needs no
   comparison: show every screen in it from the first round.

No image service: make the picks whose route is `code-pixel`, `code-vector` or `code-3d` as frames drawn in code; for the
others their gallery picture (its path is in `styles show`) is the reference.

## Record it

`pixelriver styles use <id> --from pick|picture|named|agent [--why "<reasons and departures>"]` writes `pixelriver/project.json` and
the `- Style:` line on `art/direction.md`: never edit that line by hand. A style with a recipe prints it. For a style
they named, `pixelriver styles list` finds the closest entry.

A **gallery style** in a sent Studio brief: check its name and route with `styles show <id>` and record it. Its gallery
picture never replaces the gameplay frame they chose. A **custom style** there sets the direction by its description and
the chosen frame together; it has no atlas entry to record. A style says what the interface can be made
of; what the menus are comes from this game (`pixelriver guide interface-design`).

## A setup request

`pixelriver turn wait` prints "setup asked: <service>: <what to do>" when they want a service from the Style Browser. Run
the named command for them: `pixelriver keys add openai` returns at once with a page (give them its link, then
`pixelriver keys wait openai`); `pixelriver services setup --need 3d-gen`, then the steps of `pixelriver-services`; Blender
they install themselves. Then `pixelriver styles browse` and wait again.

## Their own picture

The CLI measures and shortlists; you decide by looking.

1. `pixelriver styles guess <picture>` (PNG, JPEG, WebP or GIF) prints the art grid, colours, dither share, outline and
   kind of rendering, and shortlists about six styles with reasons. It writes a comparison sheet,
   `.pixelriver/styles/guess-<n>.png`, and `guess-<n>.json`.
2. Look at the sheet and at the picture up close (`pixelriver zoom <the picture> --scale 4`), and check each candidate's
   tells against the picture. Bring in others: `--compare <id>,<id>…` or `--family <family>` on the same picture.
3. Choose one, or the closest with its departures named. It may be outside the shortlist.
4. Tell them which, why and how sure you are, and offer to show it: `pixelriver styles browse --max 1 --suggest <id>` (two
   when a second one is close). They change it: `pixelriver styles use <their pick> --from pick --why "chosen over <yours> in
   the Style Browser"`. Their choice always wins.
5. Record it with `--from picture`. **The picture's grid and sizes win over the style's defaults:** an art grid of about
   384x216 makes the game's resolution that grid, or the nearest whole-number grid that fills the screen
   (`pixelriver scaffold --pixel-art --short <its rows>`, 90 to 1080). The hero, tiles and HUD take their shares of the
   frame from it: `pixelriver pixel stats <the picture> --height <its own rows> --item hero=<x,y,w,h>`, the box in the
   picture's own pixels. (With `--height auto` the box is in art-grid pixels, named on the first line: divide by the
   grid's scale. The share is the same.) Say the departure in `--why` and under Resolution and on-screen sizes.
6. **A style with a recipe:** measure the picture against its dither band,
   `pixelriver pixel stats <the picture> --height auto --style <id>` (never a fixed row count: it resamples the dither
   away). A JPEG or lossy WebP gives dither lines for information only, so ask for a PNG or skip the question and say
   why. Outside the band, ask them: the picture's level or the recipe's. File the answer
   (`pixelriver wiki decision "<the level>" --why "<the numbers>" --source "<their words>" --changes art/direction.md`) and
   run step 5 again with the level in `--why`. A picture from an image model with no steady grid (`pixel stats` says so):
   once the palette is written, read its numbers with `--height <the game's rows> --palette art/direction.md`.
7. **Which screen does it show?** Ask before it locks as gameplay, unless their words say. A title picture locks as
   `title`; the gameplay frame then follows the style's value key and their written rules. A rule they wrote ("the player
   the highest-contrast element") outranks the picture's sampled values: never darken the hero to match it. A vista is no
   gameplay frame: it sets the look, while the composition comes from the game's own camera and play space. Record that
   departure with `pixelriver wiki decision`.

## Hands-off

No browser. Pick two or three styles from `pixelriver styles list --json`, "can make now" first, and say why in a line
each. Once you chose the strongest frame:
`pixelriver styles use <id> --from agent --why "<why>"`.
