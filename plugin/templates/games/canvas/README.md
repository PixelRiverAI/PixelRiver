# __TITLE__

Canvas 2D and DOM, no engine, + Vite + TypeScript, set up by `pixelriver scaffold canvas`: for boards, puzzles, cards and
words.

<!-- toolkit/README.md -->

## Canvas and DOM

| File | What it is |
|---|---|
| `src/game/stage.ts` | The canvas and its size (sharp up to twice the pixels, letterboxed past `VIEW.maxAspect`), the shake, the particles; `render(paint)` draws one frame in game units, `room(margin)` is the part of the view clear of notches and thumbs, where a board fits, `boxOf(box)` says where a drawn thing is on the page (for `menu.over()`). |
| `src/game/drawn.ts` | What a frame draws and where, so a dev build can tell when words lie over each other (`src/ui/sight.ts`). Not to be edited. |
| `src/main.ts` | Boot, loop, what loads before the title, playtest surface. |

- **Taps, drags and hovers on the game come through `input.onPointer`** (`toLogical(p.x, p.y)` gives game units), never
  through listeners of its own, so a recording replays them. A `move` of a finger is a drag; an `up` with `onCanvas` false
  let go somewhere else: put the held piece back.
- **A board needs a cursor for keys and pads.** Keep the chosen cell or card in the state, move it on `input.onPress` (its
  directions; `neighbour()` in `src/ui/focus.ts` finds the next piece in any layout), act on `action`, and draw it whenever
  `input.lastSource` is a key or a pad. Keep a press that comes while the last move still slides, and play it next.
- A game played by touching it needs no stick: with no `data-touch="stick"` on the play screen every touch reaches the
  canvas, and the tools drag there.
- **Pieces may be DOM elements** instead: put them in `#game`, over the canvas, give `input.onPointer` the element that
  holds them all, and place them with `--view-left`, `--view-top` and `getView().scale`. Move them with `transform` in the
  game's step, not with a CSS transition, where a test has to see where they are.
- Text on the canvas: load its font before the title (`loads` in `main.ts`), measure with `measureText`, never guess a
  width. Draw what does not change (a board, a card's face) once, onto a canvas of its own, and copy it each frame; draw it
  again on that canvas's `contextrestored` event. Words of the interface in such a picture, or behind a `clip()` with a
  `Path2D`, need `words` in their `menu.over()`: only what `draw` writes itself is measured.
- **Pixel art** (`VIEW.pixelArt`, `--pixel-art`): one canvas pixel per game unit, shown at a whole number of the screen's.
  Draw at whole units; a larger look is a smaller `pixelShort`, never a fractional stretch. Text on the canvas is
  `drawPixelText()`; the interface may use the same font after `usePixelFont()` in `main.ts` (`"Pixel 5x7"`, at multiples of
  8 px).
