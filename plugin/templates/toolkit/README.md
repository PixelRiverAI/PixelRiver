This is a toolkit and a placeholder, not a game: a grey box that every device can move and press, and one line of plain
text per screen. The game, its rules, its look and its whole interface are yours to make. This page says all you need to
know of the toolkit to start; its files open when something in them has to change.

```bash
npm install
npm view typescript dist-tags.latest                   # the newest stable TypeScript (the latest tag only)
npm install -D --save-exact typescript@<that version>  # not pinned in this template: install what was found
npx tsc -v                                             # confirm it
pixelriver playtest install-browser                    # the browser the playtests drive
npm run dev       # http://localhost:__PORT__/  (dev build)
npm run dev:lan   # the same, for a phone on the same Wi-Fi
npm run build     # tsc --noEmit && vite build -> dist/
npm run preview   # serve dist/ on the same port
npm test          # tests/*.test.ts, type-checked, then run in Node: the rules, once you have written them
```

Node ^20.19 or >=22.12 (Vite 8). The game is TypeScript (`strict`): if a newer TypeScript flags code, fix the code. To
play on a phone, stop `npm run dev` (they share the port), run `npm run dev:lan` and open the Network address it prints;
Windows may ask whether Node.js may use the network: allow it on private networks, or the firewall keeps the phone out.
It serves the source and the project folder to that network: only on one you trust, and stop it when done.

## Where the game goes

1. **The rules**, in files of their own that import no engine (`src/sim/`, see Rules apart from the picture).
2. **`src/game/game.ts`**: replace the placeholder. It reads the devices, steps the rules, shows their state and turns
   what happened into sounds, effects and screens. `core/flow.ts` calls `title()`, `start()` and `over()`; the loop calls
   `update(dt)`; the game calls `flow.gameOver({ score })` or `flow.victory({ score })` once, after its end beat, and
   answers `over()` with true from the run's end until then. A mouse gives no action in play: say what it does, with
   `input.onPointer` for a press and `input.axis(box)` for a thing it leads.
3. **The interface**, in the game's own files, called from `src/main.ts` where it says so (Wire the interface). Then
   delete `src/game/placeholder.ts`.
4. **`src/core/constants.ts`**: `GAME`, `VIEW` (`--orientation` and `--pixel-art` rewrite its lines), `CREDITS`, `AUDIO`
   (sounds and songs as data; three stock beeps now) and `TUNING`, every feel value as a knob the playtest window moves
   while the game runs. Read a knob where it is used (`TUNING.box.speed`), never into a const at startup.
5. **`src/core/controls.ts`**: a row per action: its keys, and a pad button other than B (B is back on every menu). A touch
   control is an element or drawn thing with `data-touch="<action>"`.
6. **`index.html`**: the favicon, `theme-color` and page background, then delete its "Template defaults" comment. A loading
   screen of the game's own keeps `aria-busy="true"`: `pixelriver perf hitch` knows it by that.

`pixelriver ship-check` fails while any placeholder is left.

## The toolkit

Behaviour that is easy to get wrong, as source this game owns. Nothing in it has a look.

| File | What it gives | Open it when |
|---|---|---|
| `src/core/input.ts` | `input.axis()`, `isDown(a)`, `pressed(a)`, `pointer`, `onPointer(canvas, fn)` (clicks, taps and drags on the game itself), `onPress(fn)`, `lastSource`, `grace()`; for the player's own keys `nameOf(a)`, `listen(a, done)`, `listening` (the action that waits for one) and `resetBindings()`. A pad's stick always steers, also where `nameOf` says the d-pad | a new kind of device |
| `src/core/flow.ts` | `flow.screen`, `paused`, `result`, `start()`, `pause()`, `resume()`, `restart()`, `toTitle()`, `open(screen)`, `back()`, `on(action, fn)`; pause when the player leaves, the best score, music per screen | a run with other stages |
| `src/ui/menu.ts` | the parts of the interface: which show, the focus in any layout (`focus.ts`), press, hold, values, rebinding, and in dev what a player could not read or press (`sight.ts`) | a new kind of part |
| `src/ui/touch.ts` | the touch stick and buttons; `stick`, to draw one; `touchInsets()`: how much of the view the thumbs cover | a new touch control |
| `src/ui/readouts.ts` | `formatNumber`, `trail` (what was just lost, draining), `edgeOf` (where a pointer to something out of sight goes), `say(el)` (text for a while) | |
| `src/core/audio.ts` | `play(name, pitch)`, `music`, `loadSound` and `playBuffer` for files; one context, unlocked by the first press | a new synth |
| `src/core/juice.ts` | `shake`, `hitStop`, `Particles`, `Tweens`, `ease`, `damp`, `approach`; `rand` and `pick` for play, `fxRand` and `fxPick` for show | |
| `src/core/save.ts` | `store.data.settings`, `best`, and `game` for the game's own data; `store.persist()`; `store.pretend({ best, game })` for a setup scenario | a new setting |
| `src/core/scale.ts` | `getView()`: the short side is always 720 units; `toLogical`, `safeLogical` (notches), `onViewChange` (from the next size on: lay out once yourself) | |
| `src/core/text.ts`, `pixel-font.ts` | text and data files from `public/` without `\r`; a 5x7 font drawn in code | |
| `src/core/kit.ts`, `testhook.ts`, `fatal.ts` | the playtest kit's names; the state, actions and recording every game shares; what a player reads when the game cannot start | |

`src/playtest/` is the kit: never edit it, never name `window.__playtest` in the game.

## Wire the interface

The interface is this game's own work, drawn from its target pictures, and nothing here suggests one. Take the way in, the
way to stop and the loudness from the game's world: things that stand in it, are held, worn, opened or turned. A title
over a list, a card over a dimmed game and rows of sliders are what every game has; when an idea could move to another
game, look for a better one. Compare two on a real frame of play, at desktop and phone size, before building either.

The toolkit takes the game's elements in `#ui`, marked by these attributes, and things it draws itself, as they are.

| Attribute | It means |
|---|---|
| `data-screen="<name>"`, `data-show="<names>"` | shows on that screen, or on any of those: `boot`, `title`, `play`, `pause`, `gameover`, `victory`, or a name of the game's own |
| `data-action="<name>"` | pressing it does `play`, `resume`, `pause`, `restart`, `title`, `back` or `reset-controls`, opens the screen of that name, or calls `flow.on(name, fn)` |
| `data-setting="<name>"` | holds a value (Settings, below). A drag along it or left and right move a number (`data-axis="y"`: up and down), a press flips a switch. `--value` is 0..1, `data-on` a switch that is on |
| `data-out="<name>"`, `data-key="<action>"` | its text is that value, or the key or button of that action for the device in hand (empty on touch, whose control is on the screen) |
| `data-rebind="<action>"` | takes the next key or pad button; `data-listening` while it waits |
| `data-hold="<ms>"` | must be held, on its thing and on the key of its own that does the same (R and Y start over); `--hold` runs 0..1 |
| `data-touch="stick"`, `data-touch="<action>"` | a touch control of the play screen: `data-held`, `--stick-x`, `--stick-y` |
| `data-primary`, `data-up`, `-down`, `-left`, `-right` | starts with the focus; names the neighbour that way, where the nearest thing is the wrong one |
| `data-scroll`, `data-for="keys"`, `"pad"`, `"touch"` or `"keys pad"` | scrolls when the focus can go no further; shows for those devices |
| `data-rotate` | shows when a phone is held the wrong way: a game that locks `VIEW.orientation` makes one (without it a plain line shows) |

**A thing the game draws** (a mesh in the scene, a shape on a canvas) becomes part of a screen with `menu.over()`, which lays
an unseen element over it. The names are the same; the stage's `boxOf()` says where a thing is:

```ts
menu.over({
  screen: 'title pause', label: 'the bell', // where, and its name for a screen reader: text, or () => text
  box: () => stage.boxOf(bell),             // { x, y, w, h } in CSS pixels of the window, or null while out of sight
  words: () => sign.box,                    // where its words stand: only for words in a 3D scene or in a picture
  action: 'play',                           // or setting, rebind, touch; none of them: it is only looked at
  hold: 700, axis: 'y', primary: true,      // all optional, like the four neighbours and the callbacks
  up: 'credits', left: 'settings',          // up, down, left, right: the action, setting or rebind of the neighbour
  onFocus: (on) => {},                      // draw the focus; never called on touch, where nothing has it
  onValue: (value, share) => {},            // a setting moved: share is 0..1
  onHold: (share) => {},                    // 0..1, and back to 0 when let go
  onKey: (name, waiting) => {},             // rebind: its key or button, and whether the next one is taken
});                                         // returns the element: remove() it with the thing
```

- `box()` is asked the moment its screen opens, before your next frame, then in every frame: work it out from the state. A
  thing that comes into sight later gets the focus then.
- `game.update(dt)` stands still on the pause. Draw what the interface shows in the loop's `render` (`main.ts`), which goes
  on there and while a test holds the clock. What moves on the pause too (a thing that sways, the camera's way to the menu)
  steps in the loop's `update`, above `if (flow.paused) return`. In Phaser a scene of its own does both.
- `box()` covers all that is drawn of the thing, at every size: art that grows on a phone takes its box along.
- Words in a scene must stay readable. Best they stand on the thing itself (a sign, a page, carved in). Give what has to stay in
  sight (the game's name, a readout) a `menu.over()` without an action. Words on the page, on a 2D canvas and in Phaser are
  measured as they are drawn, turned, squeezed or cut off, with the plate under them, and only where they show; words in a 3D
  scene's texture need `words`. A dev build says in the console, at the size the window has, what lies over what and by how
  much: words over other words, over another thing or on its plate, words past the safe area, a thing under another, one its
  card cuts off, and one that no direction reaches. `game.menu.faults` holds the same.
- `pixelriver/scenarios/screens-read.json` checks it at desktop and phone size: add each screen the game opens to it. It looks
  twice, as a new player and after the setup scenario `full` in `main.ts`: keep `full` at the most the game can ever show
  (everything open, the longest names, the largest numbers), since that is where a screen runs out of room. It gives them with
  `store.pretend()`, as each setup does that opens or earns something: the player's own save is left as it is.

`data-focused` marks the focused thing; until the game draws it, a dashed ring shows. Each press, drag and move of the focus
works the same from keys, mouse, pad and touch, also from a second finger while the first steers, and is recorded and
replayed. Elements added, shown or hidden on a screen that is on: `menu.refresh()`.

**Settings.** The player must reach the loudness, mute, reduced motion and the controls. More than that is this game's
choice, not a list to fill: `master` alone is a loudness (`music` and `sfx` apart are for a game where the mix matters), and
`muted` and `reducedMotion` are switches. What else this game needs (a slower clock, larger words, a left-handed layout)
is `menu.value(name, { get, set, min, max, step })`. `menu.watch(fn)` hears every change: M mutes on any screen, and the
game shows it in its own way.

Whatever it looks like, the player can always: tell at once how to play; pause, go on, start over and leave; reach those
settings; do all of it on every device; see where the focus is; read the text (16 px or more, clear of notches:
`--safe-top` and its three sisters); hit a touch control (56 px or more). In play the interface takes no focus. Nothing
blurs the game behind it (`backdrop-filter` re-reads the canvas every frame).

## Rules apart from the picture

Keep the run as one plain object that `step(state, input, dt)` moves on. Randomness comes from a seed in the state, what
happened comes back as events, and the file imports no engine, sound or device. `game.ts` then shows the state and turns the
events into sounds, effects and screens. In `tests/rules.test.ts` one bot plays whole runs to a win and one to a loss
(`npm test`, a second in Node; imports name the real file, `./rules.ts`): a change that makes the game impossible to win or
to lose fails there first. Give the playtest surface in `main.ts` a setup scenario for each stage, boss and ending, an
objective for each way to win, and a label and group on every action. A dev build opens a screen by its name:
`?screen=pause`.

## Rules that hold

- **One press does one thing.** A game's own key handler checks `p.handled` and `p.screen === 'play'`, and sets
  `p.handled = true` when it acts. A card that opens during play is a screen: `flow.open('<name>')`, with `input.grace()`
  when it comes unasked.
- **Pause waits for the end screen**, and the end screen ignores mashed presses. Point `card-no-skip.json`,
  `end-card-through-pause.json`, `one-press-one-action.json` and `input-devices.json` (`pixelriver/scenarios/`) at the game's
  own events as they come (`pressed` is the grey box's), and drop their `"example"` field.
- **Play is seeded**: `rand` and `pick`, never `Math.random()`, for anything that moves a body or a hit test. Timers of play
  use game time (`gameTime()`); a fade that must show in a stepped capture runs on wall time (CSS).
- **Frame play clear of the thumbs** on phones: `touchInsets()`.
- Placed things (enemies, crates) are entity types of the editor in the same change that adds them
  (`pixelriver guide pixelriver-editor`).
- Keep `base: './'` and the port in `vite.config.ts`, and `<html data-music>`, `window.__gameSfx` and `window.__gameSounds`
  when the sound player is replaced: the checks read them in a production build.
- `pixelriver/audit/behaviour.json` and `touch.json` drive the production build for the done audit: add the game's own
  screens, settings and ways out, by the attributes above.

## Credits and notices

- Every public release shows the PixelRiver badge with the words "Made with PixelRiver" on the game's credits, never on its
  title: `creditBadge(el, 'dark')` or `'light'` (`src/ui/credit.ts`) puts it, unaltered, last in the credits the game makes
  from `CREDITS`. `dist/` holds "pixelriver" only as that credit: `pixelriver ship-check` judges the build (`kit-in-build`,
  `pixelriver-in-build`, `credit-missing`).
- `PIXELRIVER-NOTICE.md` in `src/playtest/` and the notice line of each `.ts` file name this code as PixelRiver Game Code: use
  it inside this game, never on its own as a template or tool. When the game's source is published, keep both, and say in
  its README, in words like these: "This project holds PixelRiver Game Code (the files its PIXELRIVER-NOTICE.md lists) under the
  PixelRiver License 1.1, copyright Pixel River Inc.: anyone who gets it may use that code only as part of this project, or of
  one built on it, on the same terms, the PixelRiver credit included." A built copy needs no notice.
- Rename the game in `GAME` (a new `saveKey` drops the saves), `index.html` and `package.json`, and rewrite this page for
  it.
