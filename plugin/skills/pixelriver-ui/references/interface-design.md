# Game interface design

**Contents:** 1. One idea, before any code · 2. What every player can do · 3. How much stays on screen ·
4. Readouts · 5. Picture it · 6. Build it

## 1. One idea, before any code

The bar: a stranger sees only the pause, its name covered, and says what kind of game this is and what one does in it.

The habit to break: one card over a dimmed or blurred game with its choices in a stack, the same card with rows of
sliders and switches for the settings, a column of buttons beside a picture for the title. New colours do not change it.

1. **Collect** this game's places, tools, creatures, sounds and verbs, then ask: what does this world do when time
   stops? What does the hero do with a quiet minute? What gets louder and quieter here? What does one touch first? What
   is left behind when a run ends?
2. **Write at least eight ideas** for what the menu *is*, a line each: somewhere to be, something to handle, something
   to do. No screens yet, no list of choices.
3. **Throw away the first ones,** which are what everyone writes, and every idea another game could use after changing
   its colours.
4. **Keep one.** It comes from a verb or a place only this game has, it has room for all of section 2, it answers every
   touch, and you want to play with it.
5. **Let each screen follow from it and do something of its own:** how the game begins, what stopping looks like, how
   the loudness is changed by handling something, how each kind of ending is told, what the HUD is made of. They share a
   world and its light, not a layout. Two screens that differ only in their heading are one, not designed yet.

Write on `ui/flow.md` `## Interface direction`: the idea in a sentence, the ideas it beat and why, and what the player
does on each screen. What the owner asked for or marked on a frame wins.

## 2. What every player can do

Outcomes, whatever the screens look like and however many there are:

- tell from the title, at once, how to start;
- stop the game at any moment, with nothing moving and nothing lost; go on, start over, leave. Coming back brings no
  stray input, and no careless press costs a run. The guard belongs to the action: what is held on its thing is held on
  its key, its pad button and its touch too;
- reach the loudness, mute, reduced motion and the controls, from the title and in the middle of a run, notice each
  change as it is made and find it kept after a reload. A loudness each for music and sounds is for a game where the mix
  matters;
- do all of it with keys and mouse, a pad and a finger;
- see where the focus is, always, by more than colour, without its marker hiding a name or a value. An arrow goes where
  the eye expects, or stays;
- read every word: 16 px at 720 logical, never under 12 CSS px on a phone, 4.5:1 against what is really behind it. A
  label belongs to its thing and covers neither the game's name nor another label, at any size;
- hit every touch target: 44 CSS px or more, clear of notches and of the other thumb;
- learn from an ending what happened, how far they got and what the next press costs;
- find the credits, from the title and from the winning end.

A choice may carry the world's own name. Put the plain word beside it wherever a stranger could guess wrong, and let a
switch say how things are now, not what a press will do.

The settings are this game's too: ask what its players would want to change that others would not, and set the first
loudness by ear. So is the turn-your-phone screen, the first thing many phone players see.

## 3. How much stays on screen

The interview asks this once (`uiMode`; `uiPlan` in `pixelriver status --json`): carry the answer, never ask again.
Hands-off with no preference: Standard, unless the loop needs another, recorded as your decision. A mode never says what
the menus look like, adds a mechanic or changes the art style, and section 2 holds in every mode.

| Mode | During play |
|---|---|
| Standard | The few essentials stay in view |
| Minimal | Only the signal needed to act, possibly none at rest |
| Contextual | A readout or prompt appears on approach, change or danger |
| Diegetic | Things in the world carry the state |
| Detailed | Several live values, grouped by the decision they support |
| Interface-led | The board, cards, map or console is the game |

## 4. Readouts

One row per decision on `ui/flow.md` `## HUD`: the question the player asks, its source in the game's state, when it
shows, where, the longest value, and the narrow screen. No decision, no readout: a corner may stay empty.

- **The core verb has a cue of its own,** made from what the player already looks at. When the world shows it, a bar
  beside it is noise.
- Take three things from the world and use them everywhere: what makes text legible, what says "this one", what says
  "this changed".
- Name the region that stays clear for aiming, landing or reading the road, thumbs included. A short landscape phone
  gets its own composition.
- Show a gain or a cost before the player commits, and pair a quantity with a quick read.
- At rest, focused, held, chosen and unavailable are told apart without colour, on every device.

An atlas style gives materials, lettering and colours (`style.ui` in `pixelriver styles show <id> --json`): what the
interface can be made of. What it is comes from the game.

## 5. Picture it

- **With an image source that is free or approved, the title, the pause and the settings get target frames of their
  own,** locked beside gameplay (`pixelriver targets lock title=… pause=… settings=…`). Ask for a picture of this world
  at that moment and say what the player touches there; "UI", "menu screen" and "panel" tend to bring back the card.
  With none, sketch the idea in code on a real frame of play, throw-away.
- **When the choice is open, picture two ideas, not two arrangements,** at the same moment, camera and size, side by
  side: `pixelriver sheet .pixelriver/drafts/ui-options.png <a.png> <b.png>`. A new palette or a moved column is the
  same idea.
- **Choosing:** the swap test (`pixelriver guide ui-review`), then the owner. Hands-off: a fresh judge, told nothing;
  with no independent reader the judgment is unverified. Never add paid work without the owner's authorization, and the
  user picks in a paid bake-off.

Keep the pick and its reason on `ui/flow.md`, type and colour roles on `art/direction.md`, and what the frames settle as
Game Targets (`GT-ui-…`).

## 6. Build it

- **Its own designer, where helpers exist,** briefed with the idea, the frames, section 2, the starter README's part on
  wiring the interface, and the files it owns: the screens and their art. Show it no other game's screens.
- **The starter gives behaviour only.** Mark your own elements, or lay an unseen one over a thing the game draws on its
  canvas or in its scene: focus, press, hold, back, values, rebinding and touch work the same for both. Say where a drawn
  thing's words stand too, and a dev build names what they cover at each size. An existing game keeps its architecture.
- **Design the motion too.** Opening the menu is a move in the world, not a curtain in front of it; moving the focus
  makes something happen; leaving puts the player back where they were. A press acts when it lands and the show follows.
  With motion reduced or sound muted everything still reads.
- **Its art is made like the world's,** by the same recipes, light and hand (`pixelriver guide asset-recipes`). Words,
  digits and key glyphs stay live in code.
- **Before M1 closes** put the built title, pause and settings beside their frames (`pixelriver compare <capture>
  <target>`, both opened full size) and fix what the frame has and the build lacks.
- **No `backdrop-filter` over the game:** it re-reads the canvas every frame, which starves software rendering and
  stalls the playtests' screenshots.
- **Hooks the tools read:** `data-hud` or `data-ui-zone` on separate DOM readouts, `data-action` on what is pressed,
  `data-play-safe` on a real protected play rectangle, `data-playfield` on a DOM board (the game, not its interface).
  Decoration lets the pointer through. An interface drawn on the canvas puts its visible values in the playtest
  snapshot's `game.hud`.
- Text sizes, menu motion, glyph licences and credits: `pixelriver guide ui-system`. Words: `pixelriver guide words`.

Then `pixelriver guide ui-review` on the live game.
