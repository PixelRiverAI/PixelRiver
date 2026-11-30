# PixelRiver brand files

These are the official PixelRiver logo and badge files (the Brand Kit of the PixelRiver License) and the rules for
showing them. The license (`../LICENSE`, section 5) says what a released game must show and where; the trademark
policy (`../TRADEMARKS.md`) says what else the name and the logo may be used for. This page sets only the smallest
size, the clear space and which badge suits which background. Where it differs from the license, the license wins.

## Files

- `pixelriver-logo.svg`: the logo, as vectors. Use this one wherever SVG works. Its ids start with `prl-`, so it can be
  inlined beside other SVGs.
- `pixelriver-logo-64.png`, `-128.png`, `-256.png`, `-512.png`: the same logo as transparent PNGs, for places that
  take no SVG. Pick the size at or above the size you show it at.
- `made-with-pixelriver-dark.svg` and `made-with-pixelriver-dark@2x.png`: the credit badge for dark backgrounds.
- `made-with-pixelriver-light.svg` and `made-with-pixelriver-light@2x.png`: the credit badge for light backgrounds.
  Each badge is 256 x 48; the PNG is 512 x 96, to be shown at 256 x 48.

## Using the files

- Use the files unaltered. Do not recolour, redraw, stretch, rotate, crop or outline the logo or a badge, and do not
  add effects to it.
- These are fine: resizing without stretching, converting a file to another image format (a PNG in a sprite sheet or
  texture atlas, for example), and letting the credit scroll or fade in and out with the rest of the credits.

## Crediting PixelRiver in a game

- The wording is "Made with PixelRiver", in English. You may add a translation beside it.
- The credit goes on the game's credits page: the screen that names the people, tools or assets behind the game. It is
  asked for nowhere else, and it is not for a splash or title screen.
- Show one badge (it holds the logo and the words), or the logo with the words "Made with PixelRiver" beside it: on
  the same line, or on the line under the logo. Words beside the logo may be in the game's own font.
- The words must be readable on the smallest screen the game supports, for as long as the other credits.
- Where the medium allows links, link the credit to https://pixelriver.ai.
- Plain text with the same wording, without the logo, is enough only where the license allows it (section 5(c)):
  where an image cannot be shown, or where the written rules of a platform, store or jam forbid it, and only for that
  place. A badge that does not fit is not such a case: use the logo with the words beside it.

## Smallest size

- A badge: at least 160 px wide (160 x 30). The starters show it at 256 x 48.
- The logo: at least 24 px tall.
- A low-resolution game, where those sizes are too big: the logo at least 16 of the game's own pixels tall with the
  words beside it, for example 16 px tall in a 320 x 180 game, scaled up with the game. The badge is not made for that
  size: its words stop being readable.
- Nothing bigger is asked. The credit may be smaller than the game's own name and logo.

## Clear space

Leave clear space around the logo or the badge of at least a quarter of its height, free of text and other marks. The
words that go with the logo sit just outside that space.

## Which badge on which background

- Dark background: `made-with-pixelriver-dark`. Light background: `made-with-pixelriver-light`. Each badge has its own
  panel, so it reads on its matching background without a frame.
- A mid-tone or coloured background: the badge whose words stand out more against it.
- A photograph, a pattern or a moving scene: put a plain panel behind the badge or the logo first.
- The logo alone works on light and dark backgrounds.

## The font in the badges

The brand typeface is Courier Prime Bold. The SVG badges embed its Latin subset as a `data:` URL, with its notice in a
comment at the top of each file: Copyright 2015 The Courier Prime Project Authors, SIL Open Font License 1.1. Keep that
comment when you copy the SVG. The licence text is in `../cli/vendor/courier-prime/LICENSE`. The PNG badges contain
no font.
