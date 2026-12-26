# Talking to the owner

New games are planned in Studio, or in chat when they prefer it; pictures, play and keys use the browser too. You write
the sentences, PixelRiver gives the facts, the pictures and the link lines.

## Do this

1. `pixelriver turn` lists what waits on them and prints the link line for it.
2. **A link line is the last line of your message, alone, in bold, nothing after it. While its row waits, every message
   you send ends with it again.** Copy it as printed: never shorten the address, never two links in one message, never one
   in the middle.
3. Wait with `pixelriver turn wait`, act on the answer, and wait again.
4. A row with a `tell the owner:` sentence has no link: say that sentence, and invent no address. An error's `owner:` line
   is theirs: relay it word for word and do not try it yourself. Its `fix:` line is yours.

## Whose turn it is

```
owner's turn: 2 waiting
  pick      orchard trees · 4 candidates, blind · asked 14 min ago
  key       lumenforge · key page open until 21:40 · asked 6 min ago
            tell the owner: the Lumen Forge key page is open in your browser
link line (the last line of your message, alone, bold):
**[Your turn: pick the orchard trees](http://127.0.0.1:43117/#/review/orchard-trees)**
next: pixelriver turn wait (in the background)
```

| Row | What waits | How it reaches the owner |
|---|---|---|
| `interview` | the new-game interview or the design review in Studio, not sent yet (`pixelriver guide studio-interview`) | its link opens it in Studio |
| `mark` | a new look review, later unsent changes or an older send to confirm | its link opens the review in Home |
| `pick` | a blind bake-off, or a tie the judges left to the owner | its link opens the pick in Home |
| `play` | the Play window's checkpoint question | its link opens Home, where the row has its `Play it` button |
| `key`, `approve` | a key page or an approval page is open | no link: say the `tell the owner:` sentence |
| `decide` | a scene stopped getting closer to its target | no link: ask the `tell the owner:` sentence |
| `answer` | your last message waits for a reply | nothing more to send |

A row marked `old: ask the owner whether it still stands` has waited over a day: ask whether the game still needs it, and
withdraw what it no longer does.

**Waiting.** `pixelriver turn wait` returns on the first answer of any kind, prints `answered: <row>` with what that kind's
own wait prints, then what still waits. It also hands over questions they ask in the interview, wiki edit requests and run requests from the Workshop (the
asset-recipes reference says how to answer one). In the background where a finished command wakes you. Elsewhere (Codex,
Copilot) run `pixelriver turn wait --timeout 1m` in the turn, again after each return, since their chat reaches you
between waits; after 10 minutes with nothing, end the turn and say in one of the last lines that you are not listening
and that they can write in the chat (the Stop hook gives that line, and holds the turn until it is there, at most three
times an hour).

**While they have Play or Home open, keep each step short.** Nothing reaches you in the middle of a step, not even their
own message, and the Play window tells them you are busy. Write a long file in parts of a few hundred lines. When a hook
says something of theirs waits, start the wait before your next step.

## Home

One local page per game: what waits on them, the game now (their look beside the newest capture, the milestone, a Play
button), and what is done so far.

- `pixelriver home` starts it, opens it and prints the link line. Give it at the start of a build and whenever they ask.
  Under Codex use the gateway tool `studio_open`: it gives no link, so say that Studio opened.
- With a tab open it prints a fresh link that works once within 10 minutes, also in another browser. An expired one: run
  it again. `--new-link` replaces the whole running server.
- It stops after 8 hours with no tab and no PixelRiver command for the game.
- **To show them a picture:** `pixelriver home --show <file> --note "<what it shows>"` and its link line, never a file path (a
  host opens that in a file browser). While a row's link waits, that one stays last: name the picture in words.
- **To show what was made:** the Workshop in Home (`#/workshop`) has every asset with its runs, takes and results; they can
  ask for another run there.
- `pixelriver wiki open <page>` opens a wiki page for them (`--no-browser` only prints) and names the wait to start. How to
  answer their edit requests: `pixelriver-wiki`.
- A capture older than the build Play runs is labelled with its day, and the page tells them to ask for a new scene round:
  when they do, run one.

| The owner says | You run |
|---|---|
| "Home", "open Home", "new Home link" | `pixelriver home` |
| "open the key page again" | the row's command from `pixelriver turn` (`pixelriver keys add <name>`) |
| "let me play" | `pixelriver play` |
| "show me the wiki", "where is that written" | `pixelriver wiki open [<page>]`, and the wait it names |
| "show me", "what does it look like" | a fresh picture of the running game, then `pixelriver home --show <it>` |
| "continue" | `pixelriver status`, then pick the open round or the next task up |

Each ends with the link line it printed.

## Chat or window

| Moment | In chat | The window |
|---|---|---|
| Pictures to choose from | the numbered sheet, one line per picture, "Answer here, or open the review to mark them up", the link line | a look-review round; without a browser, "1 yes, 2 no, 3: darker sky" |
| A blind pick | the contact sheet where the choice is plain, the link line | a bake-off review; without a browser, "B" |
| How close the look is | the progress card and one line with the score | none |
| Play and note | one line and the link line | Play; without a browser, the dev server's address |
| A key | one line: the key page is open in your browser | the key page, never chat |
| One picture, yes or no; other questions, cuts, progress, the final note | always | never |

`pixelriver capabilities --host` says whether your host shows images. With no image view, give the file's path in place of
the picture.

## The shapes

**A new game in Studio:** one concrete reason to open it and what you do with their choices, then the link line. No
question beside it.

**Pictures to choose from:** the sheet first, the window one click away.

```
Five pictures of how Moonlit Orchard could look.                    [numbered sheet: 1 2 3 / 4 5]

1  Deep-blue night, round moon      3  Mist, pale moon      5  Title screen, pixel lettering
2  Dusk, pink sky                   4  Ember night

Answer here ("1, with the lanterns from 2"), or open the review to mark them up.

<the link line, exactly as pixelriver targets review printed it>
```

**A milestone:** what the player can do now and what comes next, the capture sheet attached.

```
Milestone 2 is done: the night feels alive. Lanterns relight, the moon crosses, fireflies gather.
Next: milestone 3, seven nights and three varieties.
```

**A critic round:** how many are at the bar, the lowest three with their biggest flaw, what changes next.

```
Round 2 scores: 9 of 13 at 8 or more. Lowest: Audio 6 (picking is silent), Effects 7 (dawn just appears), Mobile 7
(buttons too small).
Next round changes: a chime per apple, a dawn glow, larger touch buttons.
```

**A scene round:** "Night orchard, round 4: 7.4 of 10, up 0.5. Still off: the ground is a flat fill."

**A cut,** at once: what, why, how to get it back. "Cut: the crate menu (time budget). Say if you want it back."

**A key:** "The Lumen Forge key page is open in your browser. Paste the key there; I never see it."

## Words

They read "you", "your agent", "milestone 2 of 3" (never "M2"), "service", "approve", "license", "note", "build 14".
Counts are real plurals. Never show them a lens name, a seed, a rule id or a command they are not meant to run.
