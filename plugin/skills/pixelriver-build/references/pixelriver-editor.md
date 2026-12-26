# The PixelRiver Editor (`defineKnobs`, `defineEditor`)

The PixelRiver Editor is everything the game declares through the playtest kit for editing it live:
- the playtest window's side panel (`pixelriver play`, play-window.md: Tune, Scene, Live, Panels) and its Edit mode;
- menus drawn **on top of the game** (in-game menus and the tweak menu) and the game's **own Edit mode** (the same
  move / rotate / scale gizmos, a palette, object menus);
- the parts the developer chooses to **ship** in the production game, as player features (a Settings menu, a level
  builder), with player saves.

It shows what the game declares, and nothing else, so the editing surface is part of the game, built as the game
grows. Pong may declare two knobs; a rich game declares its physics, palettes, a level editor with handles on
everything, readouts, panels and a shipped Settings menu. Everything is development-only unless it says `ship: true`.
The code copied into games is neutral: players never see "PixelRiver".

## Open a public handheld release

Use `pixelriver editor open game.river` to inspect a release without source. For author updates, feed permissions,
compatible asset replacements and offline export follow [handheld.md](handheld.md). The release editor uses only
public player fields. Keep the development controls described below private.

## Continue a phone project on this computer

In the phone project's editor, choose **Tweaks → Desktop**. Export settings only or include a playable copy
for a private preview. Open the selected file with `pixelriver editor open "studio.river.json"` and use the
local URL it prints. Only press **Play preview** for your own trusted export. Freeze the game to compare
changes, then save the edits file. Press Ctrl+C in the terminal when finished.

On the phone, open the original project version and choose **Tweaks → Desktop → Review desktop edits**.
Check the list before applying it. The entire import has one Undo. If the same setting changed during the
handoff, export a fresh copy. The phone accepts only typed edits to existing controls. Play progress, local
credentials, spending choices and source revisions never travel back in the edits file.

Keep stable object and field IDs, units and ranges across builds. Map numbers, colors, booleans, choices and
text individually. A desktop world coordinate or angle in radians needs an explicit conversion before a
phone control expressed in screen pixels or degrees can use it. Keep testing actions and live measurements
separate from saved settings. Use the game brief transfer in Studio for design intent.

Contents: 1. When to add what · 2. Knobs · 3. Placement: show, ship, when · 4. A config that changes ·
5. Editor declarations · 6. Where changes land (sinks) · 7. Panels and in-game menus · 8. Edit mode in the game ·
9. Shipping · 10. The window and your loop · 11. Examples · 12. Gotchas

## 1. When to add what (declare as you build)

A game with the playtest kit declares its knobs **from its first playable commit**, so the owner who opens the play
window finds something to tune.

**Required:**

- **Feel values are knobs.** Every row of `design/feel.md` `## Tuning` and `design/controls.md` `## Feel parameters`
  names a knob in `defineKnobs` (its constant name or key path), with a file sink and `saved` (§2, §6). Read it where
  it is used, never copied into a const at startup: aliasing a group (`const P = T.player`) is fine, a leaf copy
  (`const SPEED = T.player.speed`) is not. A value that must stay a constant says `not a knob: <why>` on its row.
  Lint: `feel-not-knob`.

**Optional, for an owner who edits the game in the play window** (they use Edit mode, or asked to place, move or trigger
things):

- **Placed things as entity types.** Each kind that is placed (enemies, crates, pickups, platforms, spawn points) in
  `defineEditor({ view, types, entities })` (§5), with its `items` (§8; `items: []`: none).
- **Test actions as buttons, watched numbers as readouts.** An action written for scenarios (a setup, a spawn, win,
  lose, restart) gets `label` and `group`; the numbers worth watching (speed, enemies alive, the combo) are readouts.
- **A scenario that proves it:** `editor` steps (§10) that act on play, then play that reaches the change.

Everything is development-only (`defineEditor` inside `if (EDITOR_BUILD)`; `defineKnobs` returns plain values in
production) unless it says `ship: true` (§9).

The starters (phaser, three, canvas) declare some of this already: the `TUNING` knob set (Keep changes writes
`src/core/tuning.json`, which the game reads back as `saved`) and labelled test actions (start, win, lose, restart). As M1
replaces the placeholder, both become the game's; the first placed thing is your own. An existing game whose tuning is plain `export const NAME = <literal>` lines:
`pixelriver editor knobs <file>` shows the change, `--write` makes them live knobs (§2). **Settings** stay the
game's own screen (pad-navigable, stored by `save.ts`): `ship: true` knobs and a kit-drawn menu
only when the game wants the kit to draw and store its Settings or ship a builder (§9).

**Where it is checked.** `pixelriver editor` prints what the game declares (read from `src/`).
`pixelriver milestone close M<n>` prints an `editor:` line and refuses M1 while nothing is declared or a feel row's value
is a plain constant (`--skip-editor "<why>"`, logged); `pixelriver status --full` shows the same line. After that
`pixelriver wiki lint` and `pixelriver audit ready` only warn, and the done audit does not check it. At M1 close tell the
owner what Tweaks holds (play-window.md). A game without the kit (Babylon Lite: `playtest kit: n/a (no binding yet)`, or
`playtest kit: n/a: <reason>`) has no editor, so none of this applies.

Add anything the owner asks for ("let me tune the jump", "let me place the bricks") at once:

| You build | Declare | The player gets |
|---|---|---|
| A value tuned by feel (speeds, sizes, timings, colours, odds) | a knob in `defineKnobs` | a control in Tune, live |
| A thing that is placed (blocks, enemies, pickups, spawn points) | an entity type plus `entities` and `view` | pick, move, rotate, resize, inspect, add, duplicate, delete |
| A thing the owner will want to *do something to* (ripen a tree, open a door, wake an enemy) | `items` on its entity type, in the same edit that adds the type | that object's own menu in Edit mode: a click on it |
| A number you watch (speed, rally, fps, enemies alive) | a readout (`graph: true` for a trend) | live values and graphs, pinnable on the stage |
| A thing you trigger to test (serve, spawn a boss, win) | an action with `label` and `group` (`defineEditor({ actions })` when it belongs to one mode) | buttons |
| A value the built-in widgets do not fit (a paddle profile, a spawn map) | a custom value type and control | your own widget, drawn in the window |
| Presets, multi-step buttons, a focused layout | a panel | a panel in Panels |
| A control the player should reach on the game itself (a phone, a quick tweak) | `show: 'game'` or a fallback (§3) | the in-game tweak menu or a menu |
| A player feature (Settings, a level builder) | `ship: true` on the knobs, panel and types (§9) | menus and Edit mode in the production game |

A knob for a value no feel row names and nobody tunes is noise.

## 2. Knobs

```ts
import { defineKnobs, removeKnobs } from './playtest/index.js';
import saved from './tuning/classic.json'; // what a file sink wrote: { "classic": { ... } }

export const T = defineKnobs({
  paddle: {
    $label: 'Paddle', $hint: 'Player and CPU',
    speed: { value: 9, min: 1, max: 30, step: 0.5, unit: 'u/s', source: 'src/tuning.ts:6' },
    length: 2.4,                                   // a bare value: number
  },
  ballColor: '#ffcc33',                            // inferred: colour
  winScore: { value: 7, type: 'int', min: 1, max: 21 },
  cpu: { value: 'normal', options: ['easy', 'normal', 'hard'] },   // select
  sound: true,                                     // boolean
}, { name: 'classic', label: 'Classic', saved, sinks: [{ to: 'file', path: 'src/tuning/classic.json' }, { to: 'agent' }] });

// read T where the value is used, every time: T.paddle.speed (never copy it into a const at startup)
```

Knobs also drive `pixelriver scene variants`: declare the values you tune toward a target frame (`whilePaused: true`, an
`onChange` that reaches what it changes) and try 2-16 of them side by side at the scene's framing in one page load.
`pixelriver scene fit` searches up to four of them toward the target; its result is applied through the knobs' JSON file
sink, so give the knobs a fit tunes one `{ to: 'file' }` sink (and `saved` from that file).

- A leaf is a value or a spec `{ value, type?, label?, hint?, min?, max?, step?, unit?, options?, kind?, control?,
  multiline?, readOnly?, source?, sinks?, whilePaused?, show?, ship?, when?, onChange?(value, prev) }`. Any other plain
  object is a group, which may carry `$label`, `$hint`, `$sinks`, `$collapsed`, `$whilePaused`, `$show`, `$ship` and `$when`. Keys may not contain dots. `min` and `max` clamp the value and
  set the slider's ends.
- Give every knob and group a `label` in plain words, for the owner who has not read the code: "Jump forgiveness", never
  the key's "Buffer Ms".
- Value types (inferred when `type` is left out): `number`, `int`, `boolean`, `color` (`#rrggbb` or `#rrggbbaa`),
  `text` (`multiline`), `select` (`options`: a list, `[{ label, value }]` or a `{ label: value }` map), `vector2`
  `{x,y}`, `vector3` `{x,y,z}`, `range` `[low, high]`, `angle` (degrees, a dial), `curve` (cubic-bezier
  `[x1,y1,x2,y2]`, a graph you drag), `gradient` (`[{ at, color }]`), `asset` (a build file path; `kind`: texture,
  audio, model), and any custom value type (§5).
- The returned object is live: the window writes into it. Things built once from a value (materials, meshes, audio
  graphs) rebuild in `onChange`.
- **While paused** (Edit mode pauses the game) a value the game reads in its update step does not show. Make as many
  as possible show: read them in `render()`, rebuild in `onChange`, or give the editor a `refresh()` hook (below).
  `whilePaused: false` (on a knob, `$whilePaused` on a group, `whilePaused` on the set) marks one that truly cannot
  ("applies on the next serve": say when in `hint`); the window marks it while paused and offers Step (one frame).
- `name` (default `tuning`) names the set; knobs are addressed `name.path` (`classic.paddle.speed`). Declaring the
  same name again replaces the set and keeps every value (edited or applied) whose code default did not change.
  `removeKnobs(name)` drops it when a mode or scene ends; its values come back if it is declared again.
- `saved` lays a file sink's file (`{ [set name]: values }`) over the defaults, in production too, so saved tuning
  ships; a saved value that no longer fits (another type, not one of the options, out of limits) is dropped or
  clamped, the same in dev and production. `source` (on a knob or the set) says where the default lives, so the
  change note points you at it.
- A bare `[a, b]` is a range only when `a <= b`, four numbers a curve only when x1 and x2 are in 0..1; other arrays
  need `type`. An `asset` value is the path as the game serves it (`sfx/goal.wav` for `public/sfx/goal.wav`): the
  window's picker offers the build's files that way.
- **A feel row names its knob**: the constant name or the key path (`player.maxSpeed`, `T.player.maxSpeed`) in its
  first cell (the set's name first works too: `tuning.player.maxSpeed`), with the value the game runs: the one kept in
  the set's file sink when Keep changes wrote one, else the knob's `value` (lint `tuning-drift` compares the row with
  that, `feel-not-knob` flags a row whose constant is defined outside every `defineKnobs` schema).
- **A tuning file of plain constants** (an onboarded game, code written before its knobs): `pixelriver editor knobs
  <file>` prints what it would change, and `--write` turns each `export const NAME = <literal>` into `export let NAME`
  plus one `defineKnobs` block whose `onChange` sets that binding, so every import site keeps working and sees the
  live value. A string the kit would change (an upper-case hex colour, text past its length limit) stays a constant and is
  listed. Then check what it wrote (limits, units, a file sink and `saved`) and read values where they are used.

## 3. Placement: show, ship, when

Any knob, group (`$show`, `$ship`, `$when`), knob set (in `defineKnobs` opts), action, readout, panel and entity type
may say where it can be controlled:

```ts
show: 'panel' | 'game' | 'both' | 'hidden' | { panel: true | false | 'fallback', game: true | false | 'fallback' }
ship: true          // also in production builds (in the game only there: no window exists)
when: () => boolean // a live condition: absent while it returns false
```

| show | In the window | Without the window (a normal browser, a phone, headless runs) | Production (`ship: true`) |
|---|---|---|---|
| `'panel'` (default) | side panel | nowhere | in the game |
| `'game'` | in the game | in the game | in the game |
| `'both'` | side panel and game | in the game | in the game |
| `{ panel: true, game: 'fallback' }` | side panel | in the game | in the game |
| `{ panel: 'fallback', game: true }` | in the game | in the game | in the game |
| `'hidden'` | nowhere | nowhere | nowhere |

- `'fallback'` means "only when the other surface is not available". Without `ship`, a production build has none
  of it: `defineKnobs` returns the plain values.
- `'hidden'`: declared, shown nowhere. You, scripts, save targets and file sinks still read and set it.
- Inheritance: a set's values reach its knobs, a group's `$show` / `$ship` / `$when` override the set's, and a
  knob's own wins. A `when` on a group or set adds to the knob's own (all must hold).
- **A listing places the item**: a panel that lists a knob shows it wherever the panel shows, whatever the knob's own
  `show`; a shipped panel ships what it lists (those knobs become player settings in production).
- `describe()` reports each item's `show`, `ship`, `active` and `placed: { panel, game }` (where it is right now),
  and each knob's `listedIn`.

## 4. A config that changes

The editor config may differ at any moment: per level, per mode, menu open or closed.

- **Declarations by name** are the main tool. A level or game state declares its own set and editor
  (`defineKnobs(schema, { name: 'level2' })`, `defineEditor({ name: 'level2', ... })`) and removes them when it ends
  (`removeKnobs('level2')`, `removeEditor('level2')`). The window and the in-game UI follow within a frame.
- **`when`** adds conditions inside one declaration: `when: () => menuOpen`, `when: () => phase === 'between-serves'`.
  The kit checks it after every change and every 250 ms while any condition exists. A `when` that throws counts as
  false, with one console warning per message.

## 5. Editor declarations

```ts
import { defineEditor, removeEditor, EDITOR_BUILD } from './playtest/index.js';
if (EDITOR_BUILD) defineEditor({                 // EDITOR_BUILD: false in production, so these objects leave the bundle
  name: 'lab',                                   // declarations merge by name; the same name replaces; removeEditor('lab')
  view: { kind: '3d-plane', camera: () => camera, plane: 'xz' },
  types: {
    paddle: { create: false, remove: false, duplicate: false, transform: { move: 'y', resize: 'y' } },
    bumper: { shape: 'circle', transform: { move: true, resize: 'uniform' } },
    brick: { label: 'Brick', color: '#ff8844', icon: '▦',
    props: { hp: { value: 3, type: 'int', min: 1, max: 9 }, tint: '#ff8844', kind: { value: 'normal', options: ['normal', 'steel'] } },
    transform: { move: true, rotate: true, resize: true, snap: 0.25, rotateSnap: 15, minSize: 0.2 },
    items: [{ id: 'crack', label: 'Crack', hint: 'One hit: it loses 1 hp and shows it.', apply: (id) => level.hit(id) },
      { prop: 'hp' }],                           // what the owner can do to one brick, and its hp to set right there (§8)
    create: (at) => level.addBrick(at.x, at.y), save: 'level' } },
  entities: {
    list: () => level.bricks.map((b) => ({ id: b.id, type: 'brick', x: b.x, y: b.y, w: b.w, h: b.h, rotation: b.rot })),
    get: (id) => level.byId(id).props,           // nested like the type's props
    set: (id, patch) => level.update(id, patch), // any of x, y, w, h, rotation, plus changed props (nested)
    remove: (id) => level.remove(id),
    duplicate: (id) => level.duplicate(id),      // optional: without it the window creates one and copies the record
  },
  readouts: { ballSpeed: { get: () => ball.speed, unit: 'u/s', graph: true }, bricks: () => level.bricks.length },
  valueTypes: {
    Palette: { fields: { bg: '#101018', lines: '#33ffaa', ball: '#ffffff' } },      // a struct
    Profile: { control: 'profile', default: [0, 0.2, 0.5, 1], validate: (v) => v.slice(0, 8) },
  },
  controls: { profile: { height: 90, render(el, ctx) {
    const c = ctx.h('canvas', { width: 280, height: 90, onPointerdown: (e) => ctx.set(next(ctx.value, e)) });
    el.append(c); draw(c, ctx.value, ctx.theme);
    return { update: (v) => draw(c, v, ctx.theme), destroy: () => {} };
  } } },
  panels: { presets: { title: 'Presets', source: { items: [{ button: 'Chaos', set: { 'lab.physics.gravity': { x: 0, y: -30 } } }] } } },
  saves: { level: { label: 'Lab level', data: () => level.toJSON(), sinks: [{ to: 'file', path: 'public/levels/lab.json' }, { to: 'agent' }] } },
  actions: { multiball: { label: 'Multiball', group: 'Lab', params: { count: 'balls to add' }, apply: (p) => addBalls(Number(p.count) || 2) } },
  refresh: () => applyTuning(),                 // re-apply knobs and entities to meshes, no time passing (paused edits show)
  handlers: { levelSaved: (payload) => toast('Saved') },
  sinks: [{ to: 'agent' }],                      // default for anything that names none
});
```

- **view** maps the gameplay plane (2D world units) to the screen:
  - `{ kind: '2d', world: { width, height, x?, y? }, yUp?, fit?: 'contain' | 'stretch', canvas? }`;
  - `{ kind: '3d-plane', camera: () => camera, plane: 'xz' | 'xy', offset?, origin?, axes?: { x?, y? }, canvas? }`
    for 3D graphics with 2D gameplay. Any camera with `projectionMatrix.elements` and `matrixWorldInverse.elements`
    (three.js) works, and the kit does the projection and picking. `'xz'`: world x is X, world y is Z (pass
    `axes: { y: [0, 0, -1] }` when your gameplay y runs along -Z). Put `offset` at the meshes' mid-height so outlines
    sit on what the player sees. The camera is read as it was at the last paint (a paused game still paints);
  - `{ kind: 'custom', toScreen(world), toWorld(screen) }` (viewport pixels of the game page).
  `canvas` is an element, a selector or a function (default: the largest canvas).
- **camera** enables exploration while paused. Example `camera: { lookAround: pose => { preview = pose },
  orbit: true, player: ['tuning.camera.zoom'] }`. The kit calls refresh and paint after a move. Use the same
  temporary view for drawing, projection and picking. Keep HUD elements in screen space. `pose` holds
  `x, y` offsets in viewport widths and heights from the player view, a `zoom` multiplier and `yaw, pitch`
  offsets in degrees (zero unless orbit is enabled). A null pose restores the player view. Edit here keeps
  that view until Play or Return to player. A 2D camera can omit orbit and use a custom view to invert
  its pan and zoom. For persistent framing edits expose bounded numeric knobs under `player`. The controls
  use the same undo and Keep changes as Tune. Both camera features are optional and independent.
  With a 3D orbit camera, set `fly: true` if the adapter also applies `pose.lift` to the target's
  height in viewport heights. In Look around, WASD flies, Q/E descend and ascend, and F centers
  the selected object. Leaving the temporary view restores the player camera.
- **entities**: `list()` reports centre, size and rotation (radians, from +x toward +y) in world units. It runs every
  frame in Edit mode: keep it cheap. Ids must stay stable (numbers come back to your hooks as numbers). `locked: true`
  selects without handles. `pick(at, { tolerance, all })` overrides the hit test. Tolerance is a few pixels in world
  units. On a click with `all: true`, a custom picker can return the front-to-back array of IDs under the pointer.
  A single ID or null also works. By default the last visible hit in list order is on top. In 3D, use a raycast
  when a mesh extends beyond its ground footprint and return its entity ID for each hit.
  `set` must change what `list()` reports and the game must draw it in `render()`, because edits happen while
  the game is paused.
- **types**: `props` uses knob specs (no `onChange`; changes go through `entities.set`). `transform`: `true` or
  `{ move, rotate, resize }` (`move` / `resize` may be `'x'` or `'y'` only; `resize: 'uniform'` keeps proportions),
  plus `snap` and `rotateSnap` (the move grid step and the turn step in degrees while one of the type is selected,
  unless the user picks a step in the Edit bar), `minSize`, `maxSize`, `rotateRange: [lowest, highest]` (degrees) and
  `bounds { x0, y0, x1, y1 }`: limits hold for every move, turn and resize. `shape: 'circle'` draws
  and hit-tests the ellipse inside the box. `create(at)` returns the new id; `create` / `remove` / `duplicate: false`
  say this type never can (when `entities` has them for the others). `save` names the save target that holds the
  type. `palette: false` hides it from the add palette. `items`: the type's own rows in its object menu (§8).
- **controls**: `render(el, ctx)` draws into an element of the window. `ctx` holds `value`, `set(v)` (one undo step
  per edit), `spec`, `theme` (fg, muted, bg, panel, accent, border, font, mono), `document` (the window's: create
  elements with it) and `h(tag, attrs, ...children)` (attrs take style objects and `on<event>` handlers). Return a
  cleanup, or `{ update(value), destroy() }` to keep the element when the value changes (undo, presets). A built-in
  knob can use one too: `control: 'name'`.
- **refresh()**: re-apply knob- and entity-derived state (sizes, colours, materials, camera, text) without advancing
  time. The kit calls it after each change while the game is paused, then paints once (once per batch: Reset all, a
  panel button, undo of a delete). If it throws, change results carry `refreshError` and the window says so once.
- **theme**, **launcher**, **devKeys**, **storageKey**, **storage**, **objectMenu**: the in-game UI's look and entry,
  player storage, and where object menus show (§7, §8, §9). One declaration may give each.
- Types, actions, readouts and panels take `show`, `ship` and `when` (§3); a type also `items` and `menu` (§8).
- **readouts**: a function, or `{ get, label?, unit?, graph?, min?, max?, hint? }`. The window samples them 10 times
  a second while they are visible.
- **actions**: `definePlaytest({ actions })` (they stay for the page; scenarios drive them) and
  `defineEditor({ actions })` (same shape; they leave with `removeEditor`, so a mode's buttons leave with the mode).
  Add `label`, `group` and `hint` for the buttons. An action with `params` asks for them.

## 6. Where changes land (sinks)

Every knob, group (`$sinks`), knob set (`sinks`), entity type and save target can list several sinks. Changes collect
in the window's changes bar until the player presses **Keep changes**. Then each change goes to every sink:

- `{ to: 'file', path: 'src/tuning/classic.json' }`: PixelRiver writes JSON into the project. The path is relative, inside
  a folder, ends in `.json`, has no hidden, `.` or `..` segments, and is not under node_modules, dist, build or pixelriver.
  It is never a package or tsconfig file, and an existing file must hold plain JSON. Knob values merge into the file
  as `{ [set name]: values }`, which `saved` reads back, and a type without a save target merges as
  `{ [type]: [records] }`, so several sets and types may share one file. A save target's `data()` replaces its file,
  so nothing else may write that path. Files land in the game's next build ("Reload with fixes").
- `{ to: 'agent', note? }`: a note to you, with each change (from, to, code default, source).
- `{ to: 'event', name }`: the game's `handlers[name]({ kind, knobs, entities, saves })` runs, then `editor_commit` is
  emitted. Use it for the developer's own pipeline: their dev server, localStorage, a webhook.
- `{ to: 'copy' }`: the JSON goes to the clipboard.
- `{ to: 'player' }`: the player's own storage (a shipped save target, such as an arena a player built): production
  builds, or development with `?player=1` (§9). The window's Keep changes ignores it.

The order for a knob: its own `sinks`, then its group's `$sinks`, the set's `sinks`, `defineEditor({ sinks })`, and
finally `[{ to: 'agent' }]`. An entity type uses its save target's sinks, or its own `sinks`. Whenever PixelRiver writes a
file, you get a note about it.

## 7. Panels and in-game menus

A panel is JSON: `{ "title"?: "...", "items": [Item] }`. Each item has exactly one kind key:

- `{ "knob": "set.path", "label"? }`: the knob's own control;
- `{ "group": "Title", "items": [...], "collapsed"?: true }` · `{ "row": [...] }` · `{ "tabs": [{ "label", "items" }] }`;
- `{ "heading": "..." }` · `{ "text": "..." }` · `{ "separator": true }`;
- `{ "action": "id", "label"?, "params"?: {...} }`: runs an action; without `params` it asks for the declared ones;
- `{ "button": "Label", "set"?: { "set.path": value }, "do"?: [ { "action", "params"? } | { "set": {...} } |
  { "save": "id" } | { "apply": true } ], "hint"? }`: presets and multi-step buttons; `set` runs first, then `do` in
  order, and a refused action stops it;
- `{ "readout": "name", "label"?, "graph"?: true }` · `{ "custom": "control", "bind": "set.path" }`.

A panel whose knobs belong to a set that is not declared right now (the game is in another mode) shows those items
as inactive ("lab · other mode"), not as mistakes, and so are the panel's unknown actions, readouts, controls and
saves. A name one or two edits from a declared one (`tunning.speed`, `sreve`) is a typo and stays a problem.
`"for": "lab"` (a set or declaration name, or a list) leaves the whole panel out until one of them is declared; the
Panels tab lists the panels left out and what they are for.

Declare panels in `defineEditor({ panels: { id: { title?, source } } })` (`source`: the object, its JSON text, or a
function returning either). Or write them to **`pixelriver/editor/panels/<id>.json`**: the window reads that folder while it
is open, so a panel you write there appears without a rebuild. Mistakes show in the panel with their path and a "did
you mean" hint. Knob, action, readout, control and save ids are checked against what the game declares now (with
the other-mode rule above). Panel files are development-only: a production game never reads `pixelriver/`.

**In-game menus.** A panel shown in the game (`show: 'game'` or `'both'`) is an in-game menu, drawn by the kit over the
game in a shadow root (the game's CSS cannot break it). Its declaration may add:

- `at`: `'center'` (a modal with a scrim; the default), `'left'` / `'right'` (a drawer), `'top-left'`, `'top-right'`,
  `'bottom-left'`, `'bottom-right'` (a floating card) or `'pointer'` (beside the pointer);
- `open: { key?: 'KeyO', pad?: 'start' | 'select' | index }`: a key (`KeyboardEvent.code`) and a gamepad button that
  toggle it, in every build where the menu exists;
- `pause: true`: the game pauses while it is open; `icon`, `title`;
- `render(el, ctx)`: draw the whole menu yourself (`ctx.items`: each item's `label`, `spec`, `value`, `set(v)`,
  `act()`; `ctx.close()`, `ctx.theme`, `ctx.document`; `ctx.entity` when a type's object menu opened it). The kit
  handles opening and closing (its close button is in the focus ring); your own controls handle their keys;
- `reset: false`: no Reset to defaults in a shipped menu's footer; `onClose()`: runs when it closes.

Items placed in the game that no in-game menu lists gather in the automatic **tweak menu** (`'tweaks'`, top right or
`defineEditor({ tweaksAt })`, with search, groups and the other menus as chips). While the Play window frames the
game it stays closed and F10 opens nothing: the knobs are in the window's Tweaks tab. Without the window it has
**Copy changes**: a ready-made "Live edits" note for the user to paste to you (there is no channel back from a
phone yet).

- **The look**: a compact dark card by default; `defineEditor({ theme: { accent, bg, fg, muted, danger, font, radius, scale } })`
  gives it the game's colours and font (`accentText`: the text on the accent, white by default; `danger`: Delete and a
  refused value). `defineEditor({ safeArea: { top, bottom } })` names the px the game's HUD keeps: menus stay clear of them. A game-drawn `control` also works in-game (`ctx.document` is the game's).
- **Opening is the game's choice**: `openMenu(id, place?)`, `closeMenu(id?)`, `toggleMenu(id, place?)`, `isMenuOpen(id?)`
  from the kit's index.js (`place`: `{ x, y }` for a pointer menu, `{ at }` for another spot, `{ focus: false }` to leave
  the keys with the game, as for a floating menu opened from a HUD button) (a Settings button in the game's own pause menu, a dedicated editor mode). A menu's `open` keys
  work too. Development builds add F10 (the tweak menu, outside the Play window) and F8 (Edit mode, when the window is not there) unless the
  game sets `devKeys: false`. `launcher: { at: 'bottom-right' }` adds a small corner button (tap: menus, hold: Edit
  mode) for games without their own entry; it stays out of production unless it says `ship: true`. Nothing in-game opens by itself.
- **Input**: mouse and touch; keyboard and gamepad move a focus ring (arrows or d-pad, left and right adjust, Enter or A
  activates, Esc or B closes). While a menu or Edit mode has focus the kit takes the keys and the pointer, but a
  gamepad cannot be taken from the game: **while `inputTaken()` is true, keep reading the pad but act on nothing, and
  treat buttons still held when it turns false as needing a release** (the B that closed a menu must not also act);
  skip polled keys too. Key-downs the kit used never reach the game; other key-ups always do. The same answer is on a
  global hook, `globalThis[Symbol.for('game-editor.input-taken')]?.()`, for input code that does not import the kit:
  the starters' src/core/input.ts reads it in pollPad; the `input-taken` lint warns a game that reads a pad without it. A click on
  the game gives the keys back (a modal keeps them).

## 8. Edit mode in the game

`startEditing({ types?, tools?, onDone? })`, `stopEditing()`, `isEditing()`: the game's own Edit mode, over the game. The same
gizmos as the window (one implementation: the kit's editor-gizmo.js), a compact bar (Q select, W move, E rotate,
R scale, a palette of the types that can be created, undo and redo, Done), the type limits (`maxSize`, `rotateRange`,
`bounds`), Shift snapping to the type's `snap` / `rotateSnap`. It pauses the game while on. The bar shows what the
selected thing allows: a tool it is not made for is dimmed with the reason ("can't rotate"), limits are in the tooltips
("moves on X only", "scales evenly only"), and a short hint says so when the current tool does nothing for it (the
window's Edit bar does the same).

- `types`: what it may edit; default every type placed in the game. Name shipped types for a player-facing builder.
- **The bar** is icons with touch-sized buttons on touch screens, the palette behind a + button. It sits at the bottom
  in portrait (thumb reach) and the top in landscape, and takes the other edge when the selection is under it. The
  player can drag it by its grip anywhere (kept in their browser; a double-click on the grip puts it back).
  `startEditing({ safeArea: { top, bottom } })` sets the bands for that Edit mode alone.
  `startEditing({ bar })`: `{ at: 'top' | 'bottom' | 'auto' }` picks its edge; `false` hides it, and the game drives
  Edit mode from its own buttons with `editState()`, `setEditTool(tool)`, `undoEdit()`, `redoEdit()`, `placeType(type)`
  and `stopEditing()`; `{ render(el, ctx) }` draws the bar yourself (`ctx`: the same state plus `setTool`, `undo`,
  `redo`, `place`, `done`; called again on every change, return a cleanup).
- Floating in-game menus (the corners, the tweak menu) can be dragged by their header too.
- **The object menu**: a click on a thing in Edit mode (also right-click, and a finger held still) opens its
  menu: the type's `items`, its props, then Note about this, Duplicate, Reset, Copy changes and Delete. **Declare
  `items` when you build the type, not later**: you know then what the thing can do. An item is
  `{ id, label, hint?, group?, danger?, params?, legal?(id), whilePaused?, apply(id, params) }`, or `{ prop }` to
  put one prop's control in the menu. **A good item is a verb the owner would say about that thing ("Ripen",
  "Shake", "Open"), does something a slider cannot, and is specific to the type: at most six per type, never a
  prop restated as a button, never Duplicate, Reset or Delete again.** `legal` returns the reason as a sentence
  ("Not yet: no apple on it is ripe.") so a disabled item explains itself; `whilePaused: false` marks an item
  whose effect needs the game running. `apply` must change what `list()` and `get()` report: the editor records
  the difference and the owner's Keep changes sends it to you as `ran "Ripen" on …` and what it changed.
  `types.x.menu: 'panelId'` still puts a panel in the menu, under the items. Where the menu shows is the owner's
  choice in the window (on the game, in the panel, both, auto); `pixelriver project set play.objectMenu=<value>`
  sets the game's default and `defineEditor({ objectMenu })` its fallback. Never fight the owner's choice.
  The game's own Edit mode draws the same menu beside the thing, clear of its handles (docked along an edge on a
  page narrower than 520 px, or where no place beside the thing clears it), without Note about this; Enter opens
  the selected thing's menu from the keyboard, and there the runs join Copy as `ran …` lines. Check items from a
  script: `editor.itemsLegal(id)`, `editor.runItem(id, item, params)` (it reports the thing before and after,
  and what came and went with it).
- Without the window, F8 starts it when a type is placed in the game. Its edits are the session's, plus Copy.

## 9. Shipping

**A shipped menu the kit draws looks like the kit, not like your game:** it suits an editor, a level builder or a debug
build a player asks for, never the game's title, pause or settings. Those are the game's own (`pixelriver guide
interface-design`); a setting there can still be a shipped knob, moved with `setKnob` and stored for the player.

`ship: true` puts an item in production builds. A production build only records what `defineKnobs` / `defineEditor`
were given; the in-game UI and an editor core start when the game calls a shipping function, so a game that ships
nothing pays nothing (about 200 bytes).

- **Call `shipEditor()` once at startup** in a game that ships knobs or a builder: player settings are laid
  over the shipped knobs before the game reads them. `openMenu`, `toggleMenu`, `startEditing`, `setKnob`,
  `runSave`, `loadPlayer` and `resetPlayer` start it too.
- **Never declare shipped items inside `if (EDITOR_BUILD)`**: that block is dropped from production builds.
- **A type's menu items go with their type**: gone from the bundle inside `if (EDITOR_BUILD)`; on a `ship: true` type
  they show in the shipped Edit mode's object menu (with Duplicate, Reset and Delete; no note for an agent).
- **Pausing**: `pause: true` menus and Edit mode hold a `startLoop` game by themselves; a game with its own loop
  (Phaser in production) skips its updates while `editorPaused()` is true.
- **Buttons**: `definePlaytest` actions do not exist in production; a shipped button is a `defineEditor` action with
  `ship: true`.
- **Player settings**: a change to a shipped knob (a menu, or `setKnob(id, value)` from the game's own code) is stored
  per player in browser storage under `storageKey` (default: the page path), only where it differs from what the game
  shipped (the code default with `saved` laid over it), restored next launch, checked like
  `saved` (a value that no longer fits falls back to the default with one warning). A shipped menu's footer has Reset
  to defaults; `resetPlayer(ids?)` does it from code. `defineEditor({ storage: { load(key), save(key, value) } })`
  replaces browser storage (a cloud save, a platform's storage; either may return a Promise).
- **Player saves**: a save target with `sinks: [{ to: 'player' }]` (`data()`: a level, an arena) is written by
  `runSave(id)` and read back by `loadPlayer(id)`.
- **The value model in development**: every change from any surface (side panel, in-game menu, in-game Edit mode, a
  game-started builder) is a developer edit: the window's Changes bar and sinks, or the session plus Copy without the
  window. Player storage is neither read nor written, so new defaults always show and scenarios stay deterministic.
  Add `?player=1` to the URL to run the shipped parts as a player would (restore, store, no sinks).
- Production never has `window.__playtest`, agent or file sinks, panel files or unshipped items.

## 10. The window and your loop

- **The side panel**: Notes, Tweaks and Files. Tweaks holds the PixelRiver Editor's tabs as a second row (a game
  that declares nothing gets a notice there instead, saying so: §1's knobs are missing): Tune (knob sets and groups; a changed knob gets an amber edge and a reset
  arrow; rich values fold to a one-row preview), Scene (the selected object's section first: its items, what it
  allows, X Y W H R, its props and what every object gets; then type chips, the add palette, undo and redo, the list,
  Save now), Live (action chips, readout rows with sparklines, pinnable on the stage), Panels (a picker when there
  are more than two). Badges say what waits. The user can pin, hide, reorder and fold rows and groups (kept in their
  browser only). Changes that are not kept show in a bar at the bottom (Undo all, Keep changes). Only items placed in
  the side panel show there (§3); knob changes made from the game's own menus show too.
- **Play | Edit** (toolbar, F8; shown when the game declares things on the stage; the selected half is pressed, and a
  paused game shows a Paused pill in the top bar): Edit pauses the game, rings the stage and shows the Edit bar. Tools as in Unreal and Maya: Q select,
  W move (red X and green Y arrows, the square moves freely), E rotate (the ring), R scale (axis handles, the centre
  scales evenly), T box (corner and edge handles); Space cycles W E R; ` switches world and local axes; G shows the
  grid. Snapping per kind in the bar (move grid step, turn degrees, size steps), each on or off, Shift flips it while
  dragging: a world move lands on the grid, a local move goes whole steps, a turn lands on whole steps of the angle.
  Step (.) runs one frame. Resuming the game (F9, Pause) goes back to Play. The numbers show by the pointer while dragging.
  Arrows nudge position in Move, angle in Rotate and size in Scale. Shift makes a larger adjustment with snapping off. Del deletes,
  Ctrl+D duplicates, Ctrl+Z / Ctrl+Shift+Z undo and redo (a pill says what), Esc steps back (on macOS, Cmd works
  wherever Ctrl is named). A palette item, then a
  click on the stage, places one (a ghost shows where). A click on a thing opens its menu (§8); Tab walks the
  things on the stage and Enter opens the selected one's menu. Click the same spot again to cycle overlapping
  objects, or open the list on the card and choose one. The eye beside Menu toggles the selection card.
  Ctrl+B toggles the right panel independently. Both may be hidden while handles stay active.
  In Edit with a standard gamepad, A cycles visible objects, LT/RT choose editable properties in menu order
  and LB/RB return to transform tools. Adjust with the D-pad or left stick, undo/redo with X/Y and clear
  selection with B. Start returns to Play once released. Using the mouse or keyboard hides the button hints.
- Reloading, restarting, or a build that lands while changes are not kept asks first: keep them, drop them, or keep
  playing. "Keep changes, then continue" reloads only when everything landed.
- **End session** shows any pending edits and their destinations. **Keep and end** waits for saving to finish.
  A failed file write leaves its edits in Tweaks and holds the related instructions back from the agent.
  After a missing reply, retry the same save in the same window to check its receipt.
- In `pixelriver play wait`, a Keep changes arrives as a note named "Live edits: …". It lists each change (`knob classic.paddle.speed
  "Speed": 9 -> 12 (code default 9, defined at src/tuning.ts:6)`, entities added, changed or deleted, `ran "<item>" on …`
  for an item the owner pressed in an object's menu (what it changed follows), saves) and the files written. Make them permanent: a knob's new value becomes its default at its source line (unless the game loads
  the file that holds it: then leave the code), and you review and commit the written files. Then reply as for any
  note (`--status fixed`).
- **`pixelriver editor`** prints what the game declares, read from `src/` without a browser (the kit copy left out):
  knob sets and knobs (and how many ship), entity types with their item counts, readouts, labelled actions, panels,
  or "nothing declared". Parts built at run time count as one each; `window.__playtest.editor.describe()` is the
  truth of a running game. `pixelriver editor knobs <file> [--write]`: §2.
- **Scenarios drive the editor** with `editor` steps: one operation per step, through `window.__playtest.editor`,
  the API the window uses, so a committed scenario proves the surface acts on play:

  | Step | Does |
  |---|---|
  | `{"editor": {"knob": "tuning.player.maxSpeed", "value": 900}}` | sets a knob (`set.path`) |
  | `{"editor": {"entity": "<id>", "set": {"x": 300, "y": 200}}}` | changes a thing: `x`, `y`, `w`, `h`, `rotation`, props |
  | `{"editor": {"create": "pickup", "at": {"x": 300, "y": 200}}}` | places a new one of a type (world units) |
  | `{"editor": {"remove": {"type": "pickup"}}}` | deletes one |
  | `{"editor": {"item": "collect", "on": {"type": "pickup"}, "params": {}}}` | runs a type's menu item on one |
  | `{"editor": {"action": "<defineEditor action id>", "params": {}}}` | runs an editor action |

  A thing is named by its id or `{"type": "<type>", "nth": <n from 0>}` (the first by default, in `entities()`
  order). A refusal (an unknown knob, a value out of its limits, an item that is not legal, no such entity) fails
  the step. It needs the kit (refused under `--prod`), and it is a setup like `inject` and `stage`: it never proves
  its own outcome, so play reaches the change after it (feel rows leave out the pairs it set up).
  An `editor` step acts on what is declared at that moment: one that names a thing needs the mode that declares it
  (a run, not the title), so start that mode first, with a top-level `inject` or a start action and then a `tick`:

  ```json
  { "name": "editor-moves-pickup", "proves": "the editor acts on play: a pickup moved in Edit mode is collected there",
    "steps": [
      { "act": "start" },
      { "tick": 2 },
      { "editor": { "entity": { "type": "pickup" }, "set": { "x": 360, "y": 200 } } },
      { "keys": { "down": ["ArrowRight"], "frames": 40 } }
    ],
    "expect": { "events": [{ "name": "pickup" }] } }
  ```

## 11. Examples

- **Minimal** (Pong, with nothing placed): `const T = defineKnobs({ winScore: { value: 7, type: 'int', min: 1, max: 21 }, paddleLength: { value: 2.4, min: 1, max: 6 } }, { saved, sinks: [{ to: 'file', path: 'src/tuning/pong.json' }] });`,
  a `ballSpeed` readout, labelled Serve and Reset actions, and `entity types: n/a: nothing is placed` on
  `tech/verification.md`. Tune shows two sliders, Live the readout and two buttons, and Keep changes writes the file.
- **Medium**: an entity type for each placed kind (bumpers, bricks) with its items, a graph on `ballSpeed`, and
  more knob groups as the game grows.
- **Full**: the declaration in §5. One set per area (physics, visuals, rules, audio), entity types for everything
  placeable with a save target in `public/levels/`, a struct value type for palettes, a game-drawn control for one
  special value, and panels with presets.
- **Shipped** (the Pong showcase): a shipped `settings` set and a shipped `settings` panel
  (`show: 'game', ship: true, at: 'center', pause: true`) opened by the game's own Settings buttons; Lab's physics with
  `{ panel: true, game: 'fallback' }` and a Tweaks button (`toggleMenu('tweaks')`); a "Build your arena" mode calling
  `startEditing({ types: [...] })` on shipped types, saved with a `player` sink; Level buttons with a `when`.

## 12. Gotchas

- Values read once (a const at startup, a material built once) never change: read `T.x` where it is used, or rebuild
  in `onChange`.
- A mode or scene that ends calls `removeKnobs(name)` / `removeEditor(name)`. Otherwise the window keeps showing
  controls for things that no longer exist.
- 3D: if dragging moves things the wrong way along one axis, fix `axes`. The rotation is in the gameplay plane: map it
  to the mesh yourself (in three.js on `'xz'`, usually `mesh.rotation.y = -rotation`).
- `entities.set` must apply what it is given, so the next `list()` reports it (the overlay draws from `list()`).
- Custom controls run in the window's document, so create elements with `ctx.document` or `ctx.h`, not the game's
  `document`.
- A kit copied before the live editor has no `defineKnobs`: run `pixelriver kit add` (it updates copies you did not edit).
- Check your declarations from a script or `pixelriver playtest`: `window.__playtest.editor.describe()` lists them (with
  where each is placed), and `setKnob`, `setEntity`, `pick`, `toScreen` and `outlines` drive them, as in the window.
- A shipped thing that does nothing in production: it is inside `if (EDITOR_BUILD)`, its button is a
  `definePlaytest` action, or the game never called `shipEditor()`. Check with `vite build` and `vite preview`.
- An in-game menu whose A or B also acts in play: the game reads the pad without `inputTaken()`.
