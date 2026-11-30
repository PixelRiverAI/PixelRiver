# The words a game shows

A player reads a game's words before they feel its controls: the title, the tagline, the start prompt, the first
hint, the line on the game-over screen. Words left to habit read the same in every game ("Embark on an epic
journey", "Game Over", "+10% damage" three times). They are cheap to fix and seen in the first 30 seconds. Use this
page when the design pages are written (the word sheet and the voice card), whenever a screen, prompt, banner, item
or upgrade gets its text, and in the polish milestone. The examples use one invented game: a frog mail carrier
hopping across lily pads in a storm.

## Contents

1. The word sheet: one name per thing
2. The voice card
3. Prompts: the key and the verb
4. Game over and victory: a fact of the run
5. Items, upgrades and numbers
6. Title and tagline
7. The rival test
8. Tells of generic game text, with rewrites
9. Rules that over-fire
10. Checking the words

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

- One row per thing a player reads about: the currency, each enemy and pickup kind, each upgrade, each stage, the
  main verbs, the fail states, the unit of progress. Give the singular and plural when they differ, and one short
  form for the HUD when the name is long.
- The name on the sheet is the name on every screen, HUD label, banner, prompt, entity page title and store text. A
  second name for one thing ("letters" on the HUD, "mail" on game over, "parcels" on a card) is a bug, reported like
  a wrong number.
- Take names from this game's world. A genre's stock word ("coins", "gems", "XP", "Level 1") goes on the sheet only
  when it really is this game's name for the thing.
- New content gets its row first, then its text.
- An optional fourth column, `Never called`, lists the names this game rejected for a row's thing ("mail, parcels"
  for letters): `pixelriver ship-check` warns `words-drift` when a string uses one, and when it uses another word
  of a stock set (coins / gold / gems / money / credits / cash; lives / hearts / HP / health; enemies / foes /
  monsters / baddies; level / stage / world / zone / floor; points / score) than the one the sheet names.

## 2. The voice card

Three to five lines on the same page, as `### Voice card`:

- **Speaker:** who is talking: the world's own signage, a narrator character, or a plain system voice.
- **Sentences:** length, person and tense ("short, second person, present tense").
- **Humour:** where it may show (item flavour text, the game-over cause, an empty best-score table) and where never
  (settings, controls, errors, anything the player must act on).
- **Marks:** whether HUD labels are capitals, whether a banner may take an exclamation mark.
- **Never:** two lines this game would never say.

The voice is the same on every screen; what changes is how much of it shows. Functional text (settings, prompts,
errors) is nearly bare. When the brief says nothing, use a plain system voice for menus, settings and prompts, and
the world's voice only in flavour text and end-screen lines. Never one friendly, wry, all-purpose voice for every game.

## 3. Prompts: the key and the verb

- A prompt is the key and the verb, at most about four words: "Space: hop", "Hold E: open". One format per game
  (`<key>: <verb>` by default), kept on every prompt, hint and controls list. A title's start prompt may read
  "Press <key>".
- The key is the real binding for the device last used (the starters swap hints with the `only-keys`, `only-pad` and
  `only-touch` classes). The verb is the word sheet's.
- A prompt shows when its action first becomes possible and goes once the player has done it (catalog §16).
- A hint never explains what the screen already shows, and never describes the control ("Use the jump button to
  cross gaps"): it names it.
- Menu items keep the convention players scan: Play, Resume, Restart, Settings, Quit. One word each.

## 4. Game over and victory: a fact of the run

- The game-over line states what ended the run and where: "Caught by the heron at pad 41." Then the furthest point,
  and the distance to the next goal when there is one: "6 pads short of silver."
- Every cause of failure in the game has its own line, chosen by the cause the game recorded. Never a random quip
  that does not know how the run ended, and never a mood line alone ("The storm claims another…").
- Victory says what the player did, in the run's numbers ("All 30 letters delivered in 4:12, none lost"), then the
  thanks or credits.
- A new best names both values: "New best: 47 pads (was 41)".
- One line in the world's voice may follow the fact, where the voice card allows humour there.

## 5. Items, upgrades and numbers

- An upgrade or item names the change in the game's own units, with the old value when it replaces one: "Hop
  recharges in 1.2 s (was 2 s)", "Gusts push half as far".
- Each card's wording follows what it does. Three cards of one shape ("+10% speed", "+10% reach", "+10% luck") hide
  which one matters; a player should be able to tell them apart from the verbs alone.
- Numbers carry their unit and are never zero-value feedback (catalog §14).
- Flavour text is optional, one line, in the voice card's voice, and never the only description of what a thing does.

## 6. Title and tagline

- The title is built from the word sheet: this game's nouns and verbs, one to three words, sayable and spellable
  after hearing it once. When you coin it, follow `pixelriver-new-game` references/interview-guide.md §7 (the stock
  stems to avoid, the search that checks the name is free, the decision page that records it).
- The tagline says what the player does and where, in under 10 words, with the sheet's words: "Hop the storm. Deliver
  every letter." An empty tagline beats a generic one.
- The page `<title>` and the store or itch description use the same title, tagline and names. The description states
  what is in the build (the number of stages, the modes, the inputs), nothing the plan does not have.

## 7. The rival test

Put the name of another game of the genre in front of the tagline, each banner and each store line. If the line could
sit under that other game's title unchanged, it is generic: write it again from a word-sheet noun and the signature
hook on `design/scope.md`.

- "An addictive arcade challenge that tests your reflexes": true of every arcade game. Fails.
- "Deliver the mail across a pond that the storm keeps rearranging": only this game. Passes.

## 8. Tells of generic game text, with rewrites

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

## 9. Rules that over-fire

A rule followed too hard breeds its own tell. Each has a counter:

| Rule | What it breeds | Counter |
|---|---|---|
| End lines state a fact | a dry table and no character | one line in the world's voice after the fact |
| The key and the verb | every menu item written as an instruction | menu items stay one word |
| Avoid stock words | strained coinages nobody can say | a plain word is fine when it is literal here |
| One name per thing | long names crammed into the HUD | the sheet gives one short form, used everywhere it is short |
| No hype | flat screens at the big beats | a level-clear banner may shout, in the voice card's marks |

Leave alone: all-caps HUD labels with tracking, an exclamation mark on a clear banner, the genre terms players expect
(HP, combo, Game Over) when the word sheet lists them, and any listed stock word used literally (a game about neon
signs says "neon").

## 10. Checking the words

1. Collect every player-facing string: the screen text and HUD labels in the game's UI code, the content data
   (items, upgrades, stages, banners), `index.html` (`<title>`, description) and, in a starter-made game,
   `GAME.title` and `GAME.tagline` in `src/core/constants.ts`. Captures of every screen show what really renders.
2. Check each against the word sheet (one name), the voice card, sections 3-6 and the rival test.
3. `pixelriver ship-check`: `words-residue` and `words-zero` clean; read its `words-*` warnings (`words-stock`,
   `words-drift`, `words-default-name`, and a line that only reads like an assistant's reply). Fix every hit in
   text a player can reach before the Finishing 3 commit. A line the game means as it is gets a recorded reason,
   `pixelriver project set ship.words.<residue|zero|stock|drift|default-name>="<file:line or phrase>: <why>"`; one
   that answers an error counts toward the waiver cap (`pixelriver-verify` references/playtest.md §9). Third-party
   code is not searched (a file under `vendor/` or `third_party/`, a `.js` file under `lib/`, a `.min.js` file, a
   one-line bundle; a note names those files): text the game shows from such a file is read on the captures, and a file of
   the game's own taken for one is named with `--src <file>` or moved out of `lib/`.
4. Write the claims into `polish/juice.md` from catalog §22 and tick each from a capture
   (`pixelriver wiki tick polish/juice.md "<item>" --evidence scenario:<name>/<shot>`).
5. The critic reads the captures against the word sheet (`uiUx`), and the fun pass lists three lines it could not
   tell from another game's (`pixelriver-build` references/critic-round.md).

Idea adapted from tasteskill (MIT) by Leonxlnx.
