# The style round

The user picks named art styles in the Style Browser before the target frames; each pick gets a frame of its own.

A specific gallery choice in the sent Studio brief already names a direction. Check its name and
route with `pixelriver styles show <id>`. For chosen target images, use `pixelriver-target-art`
references/game-targets.md §4. A style example never stands in for their gameplay frame. Use
references for the aspects the owner named. Reopen the Style Browser only to resolve an open look
or at their request.

A **Custom style** in the sent Studio brief already sets the direction. Use its description
and selected main target. The Style Browser also links to the custom composer in an open
pre-build interview. If the creator requests a preview, follow the
[Studio chat handoff](interview-guide.md#studio-chat). Keep preset picks separate.

**When:** the look is open (no picture, reference look or concrete direction yet), they say only "2D", "3D" or
"pixel art", or they ask to see styles. Skip it when a picture or a named look sets the style, and record that style
the same way (below).

**How many:** 2-4, by how open the look is (`--max 2`: two credible directions; `--max 4`: wide open).

**Commands:**
1. `pixelriver styles browse --max <n> --note "<the game in a line>"`: its link line
   (`**[Your turn: pick your look](<url>)**`) ends your message.
2. `pixelriver turn wait` in the background, then `pixelriver styles picks --json`: the picks in order, each with its
   route and "can make now" or the service it lacks.
3. `pixelriver styles show <id>` per pick: tells, defaults and the prompt block for the `Style:` slot
   (`pixelriver-target-art` references/style-recipes.md).

**A setup request** ("setup asked: <service>: <what to do>"): run the named command for the user. `pixelriver keys add
openai` returns at once with a page: give the user its link, then `pixelriver keys wait openai` (or `turn wait`).
`pixelriver services setup --need 3d-gen`: then the `pixelriver-services` setup steps. Blender: the user installs it.
Once it is ready: `pixelriver styles browse` and wait again.

**Frames:** each pick is its own target frame of the same moment, camera and HUD; only the style varies. Send them in
one look-review round (a `--title` per style), side by side. The pick settles the style; the other states' frames
follow in it (the next round), then the lock. **One pick:** no style comparison is needed, so the first round already
shows every state in that style.

**Record the style** once the look review settles it: `pixelriver styles use <id> --from pick` (it writes
`pixelriver/project.json` and the `- Style:` line under `## Style` on `art/direction.md`; never edit that line by hand).
- **A creator's picture** sets the look. The CLI shortlists, you decide by looking:
  1. `pixelriver styles guess <picture>` measures the picture (grid and logical size, colours, dither share,
     outline, and whether it reads as pixel art, flat colour, glow on black, cel banding or smooth shading) and
     shortlists about 6 styles with a reason each; it writes a comparison sheet `.pixelriver/styles/guess-<n>.png` (the picture beside each candidate's gallery pictures) and `guess-<n>.json`
     (their tells, defaults and the measurements). The picture may be a PNG, JPEG, WebP or GIF; every step below
     takes the picture itself.
  2. Open the sheet, and the picture up close (`pixelriver zoom <the picture> --scale 4`). Check each
     candidate's tells against the picture, pass or fail per tell. The shortlist is a starting point: bring in what you
     need to be confident (the output lists every style by family and the gallery folder; `--compare <id>,<id>…` or
     `--family <family>` on the same picture puts any styles side by side with it; `styles show <id>` for tells).
  3. Choose one style, or the closest with named departures (moody-pixel with lighter dither); it may be outside the
     shortlist (`pixelriver styles show <id>` to check its tells).
  4. Tell the user in a line which and why, how confident you are and what you compared, and offer to show it: `pixelriver styles browse --max 1 --suggest <id>`
     (`--max 2 --suggest <id>,<alternative>` when a second style is close; every pick becomes a target frame).
     Opened: `pixelriver turn wait`, then `pixelriver styles picks --json`. They kept your style: step 5. They changed
     it: `pixelriver styles use <their pick> --from pick --why "chosen over <yours> in the Style Browser"`, then step
     6 with their pick. Not opened, or they said yes in chat: step 5. The user's override always wins.
  5. Record it: `pixelriver styles use <id> --from picture --why "<the reasons and departures>"`. **The picture's grid
     and sizes win over the style's defaults:** when step 1 measured its art grid (its logical size, e.g. about
     384x216, `styles guess` prints it as `art grid:`), the game's resolution is that grid or the nearest
     whole-number grid that fills the screen, not the atlas default (hi-bit's 640x360): set it with `pixelriver
     scaffold --pixel-art --short <its rows>` (90-1080). The hero, tiles and HUD take the picture's sizes as shares
     of the frame: `pixelriver pixel stats <the picture> --height <its own rows> --item hero=<x,y,w,h>` with the
     rect in the picture's own pixels, as you see it. With `--height auto` the rect is in art-grid pixels (the first
     line's "measured at WxH"): divide the picture's coordinates by the grid's scale; the share is the same. Name
     the departure in `--why` and on `art/direction.md` under Resolution and on-screen sizes ("384x216 from the
     creator's picture; the style's default is 640x360").
  6. **A style with a recipe** (`styles use` prints it; moody-pixel): measure the picture against the recipe's dither
     band, `pixelriver pixel stats <the picture> --height auto --style <id>` (`--height auto` finds the art's own
     grid; never a fixed row count, which resamples the dither away). A JPEG or lossy WebP gives the dither lines as
     information only: ask the user for the picture as PNG before the band question, or skip the band question and
     say why. Outside the band (the whole frame,
     or the rim zone), ask the user in a line: the picture's level or the recipe's. File the answer with
     `pixelriver wiki decision "<the level>" --why "<the numbers>" --at "<the answer's brief.md block>" --changes
     art/direction.md`, and run step 5 again with the level in `--why`. An image model's picture with no steady grid
     (`pixel stats` says so, or most of its ordered pixels do not repeat): once the palette is written, its numbers
     for the studio come from `--height <the game's rows> --palette art/direction.md` (the frame's grid and colours).
  7. **Which screen it shows**, before it locks as the gameplay target: ask (unless the spec says, e.g. "title = the
     reference composition") whether the picture is gameplay or the title. A title picture locks as `title`; the
     gameplay frame then follows the style's value key and the creator's written rules. A written readability rule
     ("the player the highest-contrast element") outranks the picture's sampled values: never darken the hero to match it.
     A vista or establishing shot is not a gameplay frame: it sets the look, while the gameplay frame's composition
     comes from the game's own camera, level and play space, at the style's value structure; record that departure
     with `pixelriver wiki decision`.
- **A style the user names** (an atlas name, or a look `pixelriver styles list` matches): `pixelriver styles use <id>
  --from named`.

**Without image generation:** you make code-route picks (code-pixel, code-vector, code-3d) as code-drawn frames;
other picks use their gallery picture as the reference (its path is in `pixelriver styles show <id>`).

**One-shot path:** no browser. Pick 2-3 styles yourself from `pixelriver styles list --json` (prefer "can make now");
say why in a line each. Once you pick the strongest frame, record its style: `pixelriver styles use <id> --from pick
--why "agent's pick (hands-off): <why>"`.
