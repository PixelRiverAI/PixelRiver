# The words a game shows

Players read a game's words before they feel its controls. Words left to habit read the same in every game ("Embark on an
epic journey", "Game Over", "+10% damage" three times), and they are cheap to fix. Use this page when the design pages
are written and whenever a screen, prompt, banner, item or upgrade gets its text. The examples use one invented game: a
frog mail carrier hopping across lily pads in a storm.

## Contents

1. The word sheet: one name per thing
2. The voice card
3. Prompts: the key and the verb
4. Game over and victory: a fact of the run
5. Items, title and tagline
6. Tells of generic game text, with rewrites
7. Rules that over-fire
8. Checking the words

## 1. The word sheet: one name per thing

Before any screen text is written, list the game's own nouns and verbs on `design/concept.md` under `## Tone`, as
`### Word sheet`:

| Thing | Its one name | Where it shows |
|---|---|---|
| What the player collects or scores | letters (1 letter) | HUD counter, game over, upgrade cards |
| The unit of progress | pad | HUD, game over, medals |
| The main verb | hop | prompts, tutorial, upgrade cards |
| Each threat | the heron; a gust | banners, game-over cause |
| The fail state | swept away; caught | game over |
| Each stage or area | Reed Bank, Open Water, the Weir | banner, level select |

- One row per thing a player reads about, with one short form for the HUD when the name is long. A second name for one
  thing ("letters" on the HUD, "mail" on game over) is a bug, reported like a wrong number.
- Take names from this game's world. A stock word ("coins", "XP", "Level 1") goes on the sheet only when it really is this
  game's name for the thing.
- An optional fourth column, `Never called`, lists the names this game rejected ("mail, parcels"): `pixelriver ship-check`
  warns `words-drift` when a string uses one, or uses another word of a stock set (coins / gold / gems / money / credits /
  cash; lives / hearts / HP / health; enemies / foes / monsters / baddies; level / stage / world / zone / floor; points /
  score) than the one the sheet names.

## 2. The voice card

Three to five lines on the same page, as `### Voice card`: who speaks (the world's own signage, a narrator, a plain system
voice); sentence length, person and tense; where humour may show and where never (settings, controls, errors); which marks
are used (capitals, exclamation marks); two lines this game would never say. With nothing in the brief, use a plain
system voice for menus and prompts and the world's voice only in flavour text and end lines, not one friendly, wry,
all-purpose voice for every game.

## 3. Prompts: the key and the verb

- "Space: hop", "Hold E: open": at most about four words, one format per game. A title's start prompt may read "Press
  <key>". The key is the real binding for the device last used (the starters print it with
  `data-key="<action>"` or `input.nameOf()`, and show a part for one device with `data-for`).
- A prompt shows when its action first becomes possible and goes once it is done. It names the control; it does not
  explain it.
- A choice in a menu may carry the world's own word when a new player still knows at once what it does. Test it: ask a
  fresh reader what each one will do.

## 4. Game over and victory: a fact of the run

- What ended the run and where: "Caught by the heron at pad 41." Then the furthest point, and the distance to the next
  goal: "6 pads short of silver." Every cause of failure has its own line, chosen by the cause the game recorded.
- Victory says what the player did, in the run's numbers: "All 30 letters delivered in 4:12, none lost". A new best names
  both values: "New best: 47 pads (was 41)".
- One line in the world's voice may follow the fact.

## 5. Items, title and tagline

- An upgrade names the change in the game's units, with the old value: "Hop recharges in 1.2 s (was 2 s)". Three cards of
  one shape ("+10% speed", "+10% reach", "+10% luck") hide which one matters.
- The title is built from the word sheet, one to three words, sayable and spellable after hearing it once. When you coin
  it, follow `pixelriver-new-game` references/interview-guide.md §7 (stock stems to avoid, the search that checks the name
  is free).
- The tagline says what the player does and where, in under 10 words: "Hop the storm. Deliver every letter." An empty
  tagline beats a generic one.
- **The rival test:** put the name of another game of the genre in front of the tagline, each banner and each store line.
  If the line could sit under that title unchanged, write it again.
- The page `<title>` and the store description use the same names, and state only what is in the build.

## 6. Tells of generic game text, with rewrites

| Tell | Example | Rewrite |
|---|---|---|
| A journey or adventure opener | "Embark on an epic adventure" | "Deliver 30 letters before the storm breaks" |
| A hype question | "Are you ready?", "Can you survive?" | the start prompt alone: "Press Enter" |
| The control explained, not named | "Use the jump button to cross gaps" | "Space: hop" |
| A mood-only end line | "The darkness takes you…" | "Swept off pad 17 by a gust. Best: 23." |
| Process talk | "Welcome to the demo", "This screen shows your stats" | the stats, under a one-word heading |
| Name drift | letters, mail and parcels for one thing | the word sheet's one name |
| Cards of one shape | "+10% speed", "+10% reach", "+10% luck" | "Hop one pad further", "Gusts push half as far" |
| Stock stage names in a world with places | "Level 2", "World 3" | "Reed Bank", or "Route 2: Reed Bank" |
| Praise that fits any result | "Great job!", "Awesome!" | what was done: "Route cleared, 0 letters lost" |
| Adjectives in threes | "A fast, fun, frantic experience" | one verb and one place |
| A promise of absent content | "Coming soon", "More levels on the way" | remove the item |
| Invented praise | "The #1 frog game", star ratings | never shown |
| A trailing ellipsis for drama | "And so it begins…" | a full stop |
| Template or assistant residue | "TODO", "Lorem ipsum", "[Boss name]", "{{level}}", "**Wave 2**", "Here is the game-over text:" | a blocker: the real text |

## 7. Rules that over-fire

| Rule | What it breeds | Counter |
|---|---|---|
| End lines state a fact | a dry table and no character | one line in the world's voice after the fact |
| Avoid stock words | strained coinages nobody can say | a plain word is fine when it is literal here |
| One name per thing | long names crammed into the HUD | the sheet gives one short form |
| No hype | flat screens at the big beats | a level-clear banner may shout, as the voice card allows |

Leave alone: all-caps HUD labels, an exclamation mark on a clear banner, genre terms players expect (HP, combo, Game Over)
when the word sheet lists them, and a stock word used literally (a game about neon signs says "neon").

## 8. Checking the words

1. Collect every player-facing string: screens and HUD labels, content data, `index.html` (`<title>`, description), and in
   a starter-made game `GAME.title` in `src/core/constants.ts`. Captures show what really renders.
2. Check each against the word sheet, the voice card and the rival test.
3. `pixelriver ship-check`: `words-residue` and `words-zero` clean; read its warnings (`words-stock`, `words-drift`,
   `words-default-name`, and a line that only reads like an assistant's reply). Fix every hit a player can reach before
   the Finishing 3 commit. A line the game means as it is gets a recorded reason,
   `pixelriver project set ship.words.<residue|zero|stock|drift|default-name>="<file:line or phrase>: <why>"`; one that
   answers an error counts toward the waiver cap (`pixelriver-verify` references/playtest.md §9). Third-party code is not
   searched (`vendor/`, `third_party/`, a `.js` file under `lib/`, `.min.js`, a one-line bundle; a note names the files):
   a file of the game's own taken for one is named with `--src <file>` or moved out of `lib/`.
4. Write the claims into `polish/juice.md` from catalog §22 and tick each from a capture.

Idea adapted from tasteskill (MIT) by Leonxlnx.
