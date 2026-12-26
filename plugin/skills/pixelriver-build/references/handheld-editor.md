# Fill the on-device editor

Players open a game that allows remixing in an editor on their handheld or phone. It sorts everything they can
change into five groups. The app draws the editor. The game fills it through `objects()` and `guide()`.
Work through this page for every new game, and again when an update adds something to change.

| Group | The player asks | Give at least |
| --- | --- | --- |
| Look `look` | What does it look like? | a color or a slot for other art on the hero, on every kind of thing and on the sky |
| Place `place` | Where is it? | a level with layers, things with spare ones, the start place of the hero |
| Moves `moves` | How does it move? | speed and jump of the hero, speed or way of whatever else moves |
| Sound `sound` | What do I hear? | one sound for each moment that matters, the music |
| Rules `rules` | What wins, what loses? | the goal, lives or time, what a touch does |

An empty group stays gray. Fill it if the game has anything for it. Never add a setting that does nothing.

## Settings and the guide

`objects()` lists what can be changed, with the live values. `guide()` says in plain words what it is about. The
app reads the guide once, when the game starts. A path is `objectId/setting`.

```ts
export const guide: Guide = {
  // An object, one of its settings or one of its tools. The longer path wins.
  sections: { hero: 'look', 'hero/speed': 'moves', 'hero/x': 'place', 'hero/y': 'place', finish: 'rules', caught: 'sound' },
  // What matters most, best first. The first three are always in reach.
  stars: ['finish/goal', 'hero/speed', 'hero/leap'],
  // Settings that stand nowhere in the level, and the things they are about.
  about: { finish: ['Fallen star'], caught: ['Fallen star'] },
  // Plain words. Always give them for choices, whose values are raw.
  words: { 'finish/touch': { label: 'The moth touches you', options: { star: 'You drop a star', start: 'Back to the start' } } },
  many: { 'Fallen star': 'Fallen stars' },
  clips: { hero: [{ id: 'walk', label: 'Walk', slot: 'walk', frames: 'walkFrames', speed: 'walkSpeed', loop: 'walkLoop', hold: 'walkHold' }] },
  sounds: [{ object: 'caught', label: 'Star caught', slot: 'file', loudness: 'loudness', pitch: 'pitch', start: 'start', end: 'end' }],
  ways: { moth: 'way' },
  keepsRun: true,
  restarts: ['hero/x', 'hero/y'],
};
```

* **Groups.** Name the group of every object. Without a guide the app guesses from the words of a setting.
* **Stars.** Choose what changes play the most: the goal, the speed, the jump. Three or more, up to 12.
* **About.** A player taps a coin and finds its worth, its sound and its rule in one place.
* Put nothing new into an object, a setting or a slot. Installed apps refuse words they do not know there. Everything
  extra belongs in the guide, which older apps ignore.

## Plain names

Name a thing as the player sees it and a setting as what it does: “Walking speed”, “Stars to win”, “The moth
touches you”. Leave out IDs, code words and abbreviations. Use the same word for the same thing everywhere. Give a unit that
can be read aloud (“squares a second”, “%”, “s”). Labels in the guide have 1 to 32 characters. Two objects never
share a label. IDs stay the same in every version, labels may improve.

## Things, layers and the start place

Use `LevelMap` from the SDK’s `level` for a level made of squares. Draw, collide and pick from the same rows.

* **Things.** A sprite with a `palette` name is a kind of thing (“Fallen star”). Add two or more spare ones with
  `enabled: false`, so that the player can add some. Leave switched-off ones out of drawing, collisions and picks.
* **Layers.** Use at least two, for example ground and scenery. `extras: true` adds the settings for the name,
  see-through, scroll and on or off. `spares: 1` adds an empty layer the player can take. The game then draws
  `seeThrough` and `scroll`, and leaves out a layer that is off together with everything on it.
* **Squares.** Say what a square does after a dot: “Pond · leap over it”, “Cloud · jump through”.
* **Start place.** Give the hero `kind: 'player'` with whole numbers `x` and `y`. The player can then drag it.
* `drawLevel(context, view, { layer, without })` draws any part of the level as it looks at rest. The editor’s big
  picture comes from it. Use the drawing code of the game. Change nothing, and return what can be touched.
  If the app asks for no certain part, the view is the whole level. In a game without one, or with its own `editorDeck`,
  it is what `viewBounds()` returns, and without that hook the whole screen in pixels.

## Movements

A movement is one strip of square pictures side by side, and four settings on the same object.

| Setting | Field |
| --- | --- |
| Pictures (slot) | text with `asset: { kind: 'sprite', height: 64, tileWidth: 64, tileHeight: 64 }` |
| Number of pictures | number, 1 to 64 |
| Pictures a second | number, 1 to 24, start with 10 |
| Repeat | enum `loop`, `bounce`, `once`, with plain words in the guide |
| Pictures that stay longer | text such as `3:2,5:1`, up to 120 characters. Picture 3 stays two turns longer |

Leave `frames`, `fps` and `width` out of the slot. It refuses art with other numbers than those it names, and a
player’s strip may have any length. `clipFrame(seconds, { frames, speed, loop, hold })` from `clips` says which
picture to draw, counted from 0. Name each movement in `clips` of the guide: Stand, Walk, Jump, Hurt. The picture may
change, the size the game collides with stays.

## Ways and jumps

* A thing on a fixed way keeps its points in one text setting, `0,0;2,-1;4,0`. They count in squares from its start
  place. Up to 24 points and 250 characters. Read it with `readWay(text)` and follow it with
  `alongWay(points, distance, closed)` from `ways`. Refuse broken text in `validateEdit`. Name the setting in `ways`.
* `movement(id)` returns the points of a way or of the hero’s jump, in squares of the level. For a jump add handles:
  `{ at: 12, path: 'hero/leap', axis: 'x', per: 1 }` lets the player pull point 12 sideways. One square
  changes the setting by `per`. Calculate the points from the same numbers the game uses.

## Sounds

Make one object for each moment (“Star caught”, “Jump”, “You win”), with `kind: 'sound'` and these settings.

| Setting | Field |
| --- | --- |
| Sound (slot) | text with `asset: { kind: 'audio' }`, empty for the game’s own sound |
| Loudness | number, 0 to 100 %, start with 80 |
| Higher or lower | number, -12 to 12, start with 0 |
| Start, End | number, 0 to 60 s in steps of 0.01. End 0 plays to the end |

`createSounds(api)` from `sound` plays all of it: `play({ url, buffer, loudness, pitch, start, end })`. `url` is
the player’s file and wins over `buffer`, the game’s own sound. Return that buffer from `soundWave(objectId)` too,
made with an `OfflineAudioContext`, so that the editor can draw and play it. Music is one more moment. Name them all
in `sounds`.

## Room for other art

Give the hero, every kind of thing, the ground, the sky and each sound a slot: a text field with
`asset: { kind: 'image' }`, or `sprite`, `tileset`, `audio`, `model`, `font`. An empty value shows the game’s own
art. Name a size only if the game cannot draw another one. Fit the picture into the space of the old one and keep
its proportions. Draw the old art until the new file is loaded, and if it never loads.

## Change while playing

Players change a setting and go on at once. `apply(id, changes)` must never move the hero, set back the clock or
return what was collected. Then set `keepsRun: true`. List settings that need a new start in `restarts`. The
app says so before it changes them. Check combinations in `validateEdit` and refuse in one plain sentence (“A wish
holds at most twelve stars.”). `snapshot()` saves progress. The app saves the settings itself.

Every save has to open again, or the player loses the game. `restore()` takes back whatever `snapshot()` can have
written, in any level a player can build. Keep the hero inside the level in every step, even when he walks out of a wall that
was painted over him. Move a place outside the level back inside. Refuse only what was never a save of this game.

* `progress()` returns `{ text: '3 / 5 stars', next: 'Find 2 more', share: 0.6 }`.
* `workshop()` offers the action `{ id: 'here', label: 'Start here' }`. With `tryAction(id, spot)` the player
  starts from any square of the level, also one with a tree on it. Put him on the closest free one. Give nothing
  away and save nothing.
* A readout with `id` and `field` stands next to its setting, for example the speed the hero has right now.
* An object’s `tools` are ready changes, such as “Double goal”. `tool(tool, id)` returns values and changes nothing.

## Limits

| What | At most |
| --- | --- |
| Guide | 48 KB. Longer or of a wrong shape, and all of it is ignored |
| Stars | 12 |
| `about` | 32 objects with 8 targets each. The keys are object IDs |
| Movements | 12 for each object |
| Sounds | 32, one for each object. A file longer than ten minutes stays silent, like a broken one |
| `progress()` | 40 characters, 60 for `next` |
| `movement()` | 96 points, 4 handles |
| Level | 160 × 40 squares, 32 layers, 26 kinds of squares on each layer. If it is wider than 100 squares, players with an older Pixel River app can play it but not draw in it. Stay at 100 for now |
| Spare layers | They count toward the 32. In an older app a spare layer has to be switched on before what you draw on it shows |
| All of `objects()` | 512 KB in a game made in the app. A full layer of 160 × 40 takes 9.5 KB, a thing 0.5 KB |

A path that does not exist drops that one line, with a warning in the browser console.

## Check it

Run `checkGuide(guide, objects, skipped)` from `guide` in a test. `skipped` must stay empty.

In a project with the PixelRiver command line, let the build write the guide into the page as well. The handheld
starter does it in `vite.config.mts` as `<meta name="pixelriver-guide" content="…">`. `pixelriver feed pack` and
`pixelriver feed verify` then print the five groups, stars, layers, movements, sounds and slots, and what is missing.

Finally open the editor and change one setting of each group during play. Look at the result, undo it, put it back,
start again and reopen the game. Paint a square, add a spare thing, switch a layer off, swap the hero’s art and one
sound, and draw a way.
