# Talking to the owner

Use Studio to plan a new game by default, or chat if the owner prefers it. The browser also handles
visual reviews, play and keys. You write the sentences. PixelRiver supplies the facts, pictures
and link lines.

## Whose turn it is

A Studio interview or design review has its own round ID. Use `pixelriver home --wait-for <round> --json`
and `pixelriver status --json` as in `pixelriver-new-game` references/interview-guide.md.
For other decisions `pixelriver turn` lists what waits on the owner, blocking rows first.

```
owner's turn: 2 waiting
  pick     orchard trees · 4 candidates, blind · asked 14 min ago
  key      lumenforge · key page open until 21:40 · asked 6 min ago
           tell the owner: the Lumen Forge key page is open in your browser
link line (the last line of your message, alone, bold):
**[Your turn: pick the orchard trees](http://127.0.0.1:43117/#/review/orchard-trees)**
next: pixelriver turn wait (in the background)
```

| Row | What waits | How it reaches the owner |
|---|---|---|
| `mark` | a look-review round not sent | the link line `pixelriver turn` prints (and `pixelriver targets review` printed): it opens the review in Home |
| `pick` | a blind bake-off, or a tie the judges left to the owner | the link line `pixelriver turn` prints (and `pixelriver bakeoff review <aspect>` printed): it opens the pick in Home |
| `play` | the Play window's checkpoint question | the link line `pixelriver turn` prints: it opens Home, where the row has its `Play it` button |
| `key`, `approve` | a key page or an approval page is open | no link: say the `tell the owner:` sentence |
| `decide` | a scene stopped getting closer to its target | no link: ask the `tell the owner:` sentence |
| `answer` | your last message waits for a reply | nothing more to send |

A row marked `old: ask the owner whether it still stands` has waited over a day and comes last: ask whether the
game still needs it, and withdraw what it no longer does (a run's result you replaced, a pick made moot).

`pixelriver turn wait` blocks until the owner answers anything and prints `answered: <row>`, then what
that kind's own wait prints (`targets wait`, `bakeoff wait`, `play wait`, `keys wait`, `services wait`,
`wiki edits wait` for a wiki edit request the owner sent, and `recipe requests wait` for a run request from the
Workshop: the pixelriver-build skill's asset-recipes reference says how to answer one), then what still waits. Run it in the
background where your host wakes you on its end, act on the answer, and run it again. Where no finished command wakes
you (Codex, Copilot), run `pixelriver turn wait --timeout 1m` in the turn, again after each return (the owner's chat
reaches you between waits); after 10 minutes with nothing, end the turn with a last line telling the owner you are not
listening and to write in the chat (the Stop hook gives the line, and holds the turn until one of your last lines says so, at most three times an hour). `pixelriver
status` says `owner's turn:` on its third line while something waits, and the status line leads with
`your turn: N`.

To show the owner what was made, name the **Workshop** in Home (`#/workshop`): every thing made with its runs, their
takes and results, side by side, and the recipes; there they can ask you for another run, a re-roll or a fork (a run
request, above). A pick or an approval still opens its own page in Home, by its link line.

When a row has a place in Home, `pixelriver turn` ends with the link line itself:

```
owner's turn: 1 waiting
  play     core loop · the window asks "Is this fun yet? What's missing?" · asked 12 min ago
link line (the last line of your message, alone, bold):
**[Your turn: play the core loop](http://127.0.0.1:43117/#/)**
next: pixelriver turn wait (in the background)
```

## Home

Home is one local page per game, in the owner's words: Your turn (the rows above), The game now (the look
they picked beside the newest capture, the milestone in work, what done means, a button that starts
Play) and So far (looks picked, picks, milestones done). A capture older than the build Play runs is labelled
with its round and day, and a line tells the owner to ask you for a new scene round: when they do, run one. Its header says what you are doing, from the
hooks' activity record.

- `pixelriver home` starts it when it does not run, opens it in the browser and prints the link line
  `**[Open Home](…)**`. Give it at the start of a build and whenever the owner asks for Home.
- While a tab shows Home, the link is the plain address `http://127.0.0.1:<port>/` and nothing opens
  again: the open tab shows the new row and counts it in its title. Otherwise the link carries a token
  and opens in the browser. Copy either form exactly as printed.
- Home stops after 8 hours with no tab and no PixelRiver command for the game. Its tab then says so.
- A mark or pick row has no button in Home yet: it reads "Open it from your agent's last link.", so
  keep ending your message with that row's own link line.
- Studio can start key setup. The key field lives only on the separate key page.
- Home holds the wiki too: the owner reads any page there and sends you edit requests from it.
  `pixelriver turn wait` hands them over (the pixelriver-wiki skill says how to answer each), and
  `pixelriver turn` counts the ones that wait (`wiki edit requests: N from the owner wait`).
  `pixelriver wiki open <page>` opens a page in their browser (starting Home when no tab shows it;
  `--no-browser` only prints) and prints its link line, for when you want them to look at it, and
  names the wait to start: `turn wait --only wiki` when no tab shows Home yet.

What the page tells the owner to say, and what you do when they say it:

| The owner says | You run |
|---|---|
| "Home", "open Home" | `pixelriver home`, and end with its link line |
| "new Home link" | `pixelriver home --new-link`, and end with its link line |
| "open the key page again" | the row's command from `pixelriver turn` (`pixelriver keys add <name>`) |
| "let me play" | `pixelriver play`, and end with its link line |
| "show me the wiki", "where is that written" | `pixelriver wiki open [<page>]`, start the wait it names, and end with its link line |
| "continue" | read `pixelriver status --json`, then resume the current interview, review or build |

## The one link rule

**A link line is the last line of your message, alone, in bold, with nothing after it. While its row
waits, every message you send ends with it again.**

- Copy the link line exactly as the command printed it. Never shorten the address, never put two
  links in one message, never put a link in the middle of a message.
- For an interview, recover only a pending round's link with `pixelriver home --interview --json`.
  For other reviews, recover the link through `pixelriver turn` while the row still waits.
- A row with `tell the owner:` has no link. Say its sentence in your own message; never invent an
  address for it, and never ask for a key in chat.
- An error's `owner:` line is for the owner: relay it word for word and do not try it yourself. Its
  `fix:` line is yours.

## When no window opens

| Moment | In chat | The window |
|---|---|---|
| New game interview and design review | the link, or the interview itself if requested or Studio is inaccessible | Studio opens on the current round |
| Pictures to choose from, no pointing needed | the sheet, one line per picture, "Answer here, or open the review to mark them up", then the link line | a look-review round |
| Marking pictures, sounds or models with notes | the link line | a look-review round; without a browser, numbered answers in chat ("1 yes, 2 no, 3: darker sky") |
| A blind pick | the contact sheet where the choice is plain, then the link line | a bake-off review; without a browser, "B" in chat |
| How close the look is | the progress card and one line with the score, after every scene round | none needed |
| Play and note | one line and the link line | Play; without a browser, the dev server's address and notes in chat |
| A key | one line: the key page is open in your browser | the key page; never chat |
| One picture, yes or no | the picture and the question | never |
| Other questions, cuts, progress, the final note | always | never |

`pixelriver capabilities --host` says whether your host shows images; never assume it does. With no
image view, give the file's path in place of the picture.

## The shapes

**A new game in Studio.** Give one concrete reason to open the interview and what happens after they
send their choices. End with the exact link line from `pixelriver home --interview --json`. Wait on
its round ID. Keep this handoff free of duplicate questions.

**A new game in chat.** Explain what PixelRiver wrote and how this goes, then ask at most three
questions, each with a default (through your host's question tool where available, see question-handoff.md).

```
PixelRiver is set up in this folder. The game's notes live in pixelriver/, and nothing leaves
your computer until you connect a service.

How this goes: a few questions, then pictures of how the game could look for you to pick from,
then I build it milestone by milestone. You can play it at any point.

1. What ends a night badly: only the dawn clock, or something in the dark too?
   Or I'll go with the clock only.
2. About 4 hours of building for a 5-minute first playthrough; or Tiny (1 h / 1-2 min), 2 h / 3 min,
   or 8 h / 15 min.
   Or I'll go with 4 h / 5 min.
3. Do you have a picture of the look you want? If not, I make target images and you mark what
   you like. Or I'll make them.
```

**Pictures to choose from:** the sheet first, the window one click away.

```
Five pictures of how Moonlit Orchard could look.                    [numbered sheet: 1 2 3 / 4 5]

1  Deep-blue night, round moon      3  Mist, pale moon      5  Title screen, pixel lettering
2  Dusk, pink sky                   4  Ember night

Answer here ("1, with the lanterns from 2"), or open the review to mark them up.

<the link line, exactly as pixelriver targets review printed it>
```

**A milestone:** what the player can do now, what comes next, the clock; the capture sheet attached.

```
Milestone 2 is done: the night feels alive. Lanterns relight, the moon crosses, fireflies gather.
Next: milestone 3, seven nights and three varieties. 1:42 of 4:00 used.
```

**A critic round:** how many are at the bar, the lowest three with their change, what changes next.

```
Round 2 scores: 9 of 13 at 8 or more. Lowest: Audio 6 (+1), Effects 7 (+2), Mobile 7 (=).
Next round changes: a chime per apple, a dawn glow, larger touch buttons.
```

**A scene round:** the score, the gain, the one thing still off; the progress card attached.

```
Night orchard, round 4: 7.4 of 10, up 0.5. Still off: the ground is a flat fill.
```

**A cut:** what, why, how to get it back, at once.

```
Cut: touch controls for the crate menu (time budget). Say if you want them back.
```

**A key:** one line, and nothing about the key itself.

```
The Lumen Forge key page is open in your browser. Paste the key there; I never see it.
```

## Words

The owner reads "you", "your agent", "milestone 2 of 3" (never "M2"), "service", "approve", "license",
"note", "build 14". Counts are real plurals ("5 pictures", "1 picture"). Never show the owner a lens
name, a seed, a rule id or a command they are not meant to run.
