# The interview in chat, with worked examples

For an interview in chat. In Studio read `studio-interview` instead and use the examples here for depth. They follow one
invented pitch. Borrow the shape, never the furniture: your game gets its own questions.

> Pitch: "I want a game about a frog mail carrier hopping across lily pads in a storm."

## Do this

1. **First message:** the effort and cost line (`pixelriver guide starter`), their game in two or three sentences that show
   you got the idea and add the hook, then at most three questions, each with your default: what the player does; the
   size; the look (an example: `pixelriver guide interview-guide --section "1. First reply"`).
   **You write every question, the first one too,** for this person and this game: never a stock one, never one from this
   page. No pitch at all: open with a question of your own that helps them find a game, from what they said and what is
   in the folder.
2. **Wait.** In plain text, end your turn. With a question tool, `pixelriver guide question-handoff`. No building while
   an answer is owed.
3. **Services** in one more message (`pixelriver guide services-exchange`).
4. **More rounds only while a page cannot be written** without a guess that changes play. Offer everything else as an
   editable choice in the design. Be curious about the specifics, and push back gently where two wishes collide.
5. **The look, then the design:** `pixelriver guide style-round` while the look is open, then
   `pixelriver guide design-round`.

`pixelriver capabilities --json` says whether pictures can be made here: your host's own image tool counts too. With no
way to make one, ask for a picture ("a screenshot of a game you like is the best shortcut") or offer one frame drawn in
code.

## Contents

1. First reply · 1b. The services exchange · 2. Design round · 3. A concrete art direction · 4. A plan excerpt ·
5. Content roster, goals and gameplay checklist · 6. Handling common answers · 7. Naming the game and its cast ·
8. Provenance on the pages you write

## 1. First reply

> <the effort and cost line>
>
> A storm-chase delivery game: you're a frog carrier hopping pad to pad, racing to drop letters before the pads sink or
> lightning strikes. The fun lives in reading the water and timing each hop. Three things to pin down:
>
> 1. **What the frog does.** I'm picturing *hop* (tap a direction), *charged leap* (hold to jump two pads) and *deliver*
>    (land on a lit mailbox pad). Anything else, like a tongue-grab for letters floating by? Or I'll go with those three.
> 2. **How big.** About 5 minutes for a first playthrough: 3 storm routes and a finale delivery; 3 hazards (sinking pads,
>    lightning, gusts that push your leap); a leaf umbrella that saves one fall; the heron on the finale; stamp medals
>    for replay. Or about 15 minutes with 3 districts of 4 routes. If there is a time the build has to fit in, say so.
>    Or I'll go with 5 minutes.
> 3. **The look.** Do you have a picture of the look you want (a game, a sketch, a photo)? If not, I make a few target
>    frames, mock screenshots of your game, and you mark what you like and dislike on them until the look is right. I
>    recommend it even for a simple game. Or I'll just make them.

The read-back is an interpretation they can correct. Every question has a default, so "sounds good" builds a whole game.
Nothing asks about stack or controls: the design does not hang on the stack, and every game gets every input. Where
workflows need their yes, question 2 ends with that clause.

## 1b. The services exchange (after batch 1)

They answered "all three, 5 minutes is right, generate frames". The agent recorded the traits (`2d`, `retro-audio`), ran
`pixelriver services setup` and wrote:

> I can already use ZzFX for sound effects and Tone.js for music (free, nothing to set up), and I draw the frog, pads and
> storm in code. Two quick ones:
>
> 1. **Do you have any of these?** An OpenAI or PixelLab account, an ElevenLabs account, or Aseprite installed somewhere I
>    didn't look. Or I'll go with: none for now, free sources and code.
> 2. **Sources.** Target frames need an image service: with OpenAI they cost about <the price `setup` shows> each; you own
>    them. For each big family of art: ask you, I decide, or a bake-off (two or three options in the game, picked blind)?
>    And how much of the art do you want to approve before it goes in: all, the first results, none, or your own rule? Or
>    I'll go with: ask before any paid call, I decide the rest, you approve the first results.

On "1: I have OpenAI. 2: fine" the agent ran `pixelriver keys add openai` (they pasted the key on the page that opened),
then `pixelriver keys wait openai`, said "OpenAI is connected (key valid)", recorded the answers and went on.

## 2. Design round

The pitch and batch 1 settled a look (a storm-lit pond, flat fills in 2 px outlines), so there was no style round. The
agent wrote `art/direction.md`, started four frames in the background, wrote on, looked at each frame when it landed,
opened the look review and sent at once:

> The target frames are ready (the design follows in a few minutes): mid-route gameplay (two takes), the title screen and
> the finale. Give each a check if it's nearly right or an X if nothing in it works (an X can still keep its palette or
> layout), and mark what you like or dislike right on the picture. Then press "Send round". Mixes are fine ("palette of
> the gameplay frame, layout of the finale").
>
> **[Your turn: mark 4 target images](http://127.0.0.1:51234/k/…)**

Then the pages and the plan, the save, and the read-back. The round is still unsent, so it asks nothing about frames and
repeats the link line last:

> I've written the design down. Here's the game as it stands:
> - **Pond Post** (my title; or tell me yours): hop, charge a leap and deliver across sinking lily pads before the storm
>   peaks. What makes it its own: the pad you charge on is the one that sinks. That is the main game, behind Play.
> - **First playable:** one route from the first hop to a win or a third fall, with sinking pads only.
> - **Size:** about 5 minutes to beat. 3 routes and a finale; sinking pads, lightning, gusts; the leaf umbrella; the heron;
>   1-3 stamp medals per route.
> - **Feel** (change these now): a delivery every 20-40 s, back in play within 1 s of a fall.
> - **Look:** top-down with a slight tilt; dark green-blue water, green pads, an orange frog that is always the warmest
>   thing on screen, cream letters; the frog 48 px. Frog, pads, storm and HUD are drawn in code. The frames are the bar,
>   nothing from them ships.
> - **Sound:** a light jazz-hop loop that speeds up as the storm builds; croak, splash and paper for every action.
> - **Built with** Phaser on the web, portrait on phones; keyboard and mouse, gamepad and touch.
> - **Editor:** in the play window you tune the hop, leap and sink times live, and Keep changes writes them into the
>   game. Say so if you also want to place pads and mailboxes there.
> - **Order:** one whole route → the pond, frog and title in their final look → all routes and the finale → screens and
>   sound → polish → the final checks.
> - **My assumptions:** falling in three times ends a route; medals go by time left.
>
> Does this match? Yes, or tell me what to change.
>
> **[Your turn: mark 4 target images](http://127.0.0.1:51234/k/…)**

**The round comes back.** An abridged wait result:

```
Look review (The whole game's look), round 1: the player sent it. Session 20261217T153000Z-a4b3.
Overall: "cozier, less scary"
Image 1 (round 1, Gameplay: dusk storm): ✓ almost perfect  [.pixelriver/play/20261217T153000Z-a4b3/images/1.png]
  note 1.1 (Like) [keep box at centre, 2% of the frame]: the frog's size is perfect
  note 2.1 [change box at top-left, 4% of the frame]: HUD too small to read on my phone
Image 2 (round 1, Gameplay: harbor dusk): ✗ not this · keep: palette  [.pixelriver/play/20261217T153000Z-a4b3/images/2.png]
Image 3 (round 1, Title): — between  [.pixelriver/play/20261217T153000Z-a4b3/images/3.png]
Answer this round with
pixelriver targets summary <file.md> --reply-to 20261217T153000Z-a4b3/1
```

The agent answered the HUD note (`pixelriver play reply 2 --session 20261217T153000Z-a4b3 --status working --say "Bigger HUD
in round 2"`), wrote the summary with that receipt, and made the next versions:

> **Heard.** Gameplay 1 and the finale are close; keep the frog's size and image 2's night palette; HUD too small; cozier
> overall. **Settled.** Camera, frog size, pad shapes. **Open.** Dusk or night, the HUD size. **Decision.** Round 2: three
> images (gameplay 1 in image 2's palette with a bigger HUD, the title with a hand-drawn logo, the finale in that
> palette), about $0.40.

Round 2 came back checked: the agent locked it, wrote its Game Targets, and asked about a stall nobody had mentioned
("Want a shop where medals buy umbrella upgrades? Or I'll leave it out."). Their "yes, build it" to the read-back had
come first; the build started once the look was locked.

**No window opens:** the message lists the frames by file and what each shows, and the read-back ends with two questions:
which frame sets the look, and does this match.

## 3. A concrete art direction (excerpt of `art/direction.md`)

```markdown
## Palette

### Key

Cool mid-dark key: the frame below 50% luminance but the frog and letters; teal-green dominant, saturation high only
on the frog; ambient hue #0E2A2F, key light a cool moon from the top-left.

### Ramp families

| Family | Ramp | Purpose | Anchors (dark to light) | Steps | Used on | Value range | Never |
|---|---|---|---|---|---|---|---|
| environment | water | deepest background | #0E2A2F | 1 | the pond | darkest | lighter than the pads |
| environment | pads | safe ground | #1F5C4A, #3E8E6B | 2 | lily pads, rim | low-mid | warm |
| characters | frog | the hero | #FF8A1F | 1 | the frog | brightest | shared with anything else |
| pickups | letters | what to collect | #F6E7B0 | 1 | letters, pickups | bright | on the water as decoration |
| UI | ui | words, and what they are written on | #10171A, #E8F1F2 | 2 | reed tags, words | tags dark, words light | over the frog |

### Ramp steps

None: the anchors above are every colour (flat colours, no grown ramps).

### Hierarchy rules

Value: water < pads < letters < frog. Saturation and warmth: the frog and letters only; everything else cool.

### Reserved signals

- #7FE3FF lightning: lightning and danger telegraphs only.

## Resolution and on-screen sizes

1280x720 logical, scaled to fit with letterbox. Frog 48 px; pads 64-96 px; letters 24 px; HUD
text 20 px (labels) and 32 px (counters), 24 px safe margin.

## Avoid

- Gradients on the frog (flat fill + 2 px dark outline only)
- Default system font; text baked into images
- Rain particles denser than 1 per 40x40 px (they bury the pads)

## Look breakdown

### frog-sprite
- Look: flat #FF8A1F fill inside a 2 px dark outline, no gradient, squash on landing; the
  warmest thing on screen.
- Methods: code-drawn: flat fill, outline and squash exact, every frame the same frog, credible;
  OpenAI asset: adds shading and soft edges the target lacks, frames drift, out.
- Decision: code-drawn, the clear fit (no bake-off; `sourcing.default=decide`).
- Winner: agent.code-2d (agent:decide, the clear fit above).
- Still differs: pending (critic round: drawn in code, no art trial).
```

## 4. A plan excerpt (`plan.md`)

```markdown
### M1: One route is playable start to finish
- [ ] Hop / charge-leap with the feel values in /design/controls.md — accept: tap moves one pad in 180 ms with squash on landing; holding 400 ms leaps two pads
- [ ] Sinking pads and falling in — accept: a pad sinks 1.5 s after landing, flashing from 1.0 s; falling in costs a life and respawns on the last safe pad
- [ ] Deliveries and route end — accept: landing on a lit mailbox pad delivers (counter decrements with a pop); route clears at 0 letters left
- [ ] The hop and sink values as knobs — accept: they are in Tune in the play window, and a changed hop time plays at once

### M2: The pond, the frog and the title look finished
- [ ] Reed Shallows in the locked look: water with depth, pads, reeds and light, the frog in every state — accept: a gameplay capture beside the locked frame matches on palette, silhouette, contrast and the outline (GT-chars-01, GT-env-02); what still differs is on the Look breakdown
- [ ] Title, pause and settings from their target frames — accept: captures beside the frames; a fresh reader's swap test names this game's kind and no other game; every device starts, stops, goes on and leaves

### M3: Three routes and the heron finale
- [ ] Gusts (route 3) push the leap downwind — accept: a route-3 screenshot shows a gust bending a hop; the clumsy bot meets one
- [ ] Stamp medals per route by time left — accept: the route-clear screen shows the medal earned (1-3 stamps) and "2 s faster for gold"
```

A task's text names only what its accept checks. The template's `## Finishing` follows the last milestone unchanged.

## 5. Content roster, goals and gameplay checklist (excerpt of `design/progression.md`)

```markdown
## Content roster

| Kind | Count | Members and how each changes play |
|---|---|---|
| Hazards | 3 | sinking pad: keep hopping · lightning (ground ring 0.6 s ahead): change route · gust: aim the leap upwind |
| Pickups | 1 | leaf umbrella: one free fall, take a risky leap |
| Routes | 3 + finale | Reed Shallows (sinking pads only) · Spark Flats (adds lightning) · Gale Docks (adds gusts) · Storm Roofs finale (all three, the heron) |
| Elites | 1 | heron: dives at your pad after a 0.8 s shadow, keep moving |

## Goals

Minute 1: first delivery and first stamp medal. About every minute: a route clear with a banner and a new hazard. 4:00: the
heron finale. Medals persist; the route select shows them.

## Gameplay checklist

- [ ] Each hazard asks for a different move (keep hopping, reroute, aim upwind)
- [ ] A new hazard or the heron about every minute; all 3 hazards met by 3:00 (bot median)
- [ ] Lightning rings show 0.6 s before the strike; the heron's shadow 0.8 s before the dive
- n/a: multiplayer fairness (single player).
```

The roster is written before the build; goals and the checklist (six claims or more) when milestone 1 closes.

## 6. Handling common answers

| They say | You do |
|---|---|
| "idk, you decide" | Decide, say it in one line, record it as your assumption. It is that choice only: never a hands-off build, and the read-back still asks |
| "No time limit", or nothing about time | No budget. Write "No time budget" under Target playtime on `design/scope.md` |
| "Four hours", "by tonight" | `pixelriver project set budget.hours=4 budget.by=user`. `pixelriver budget suggest --hours 4 --genre <closest>` shows what fits. "Stop when it's done" needs no setting: a finished game may end early |
| "Quick", "an hour" | Tiny: `pixelriver project set budget.hours=1 budget.playtimeMinutes=2 budget.by=user`. A 1-2 minute game with one critic round, the playtest gate and an independent audit |
| "Keep it small", "just a prototype" | A hard cap: `minimal-by-request: <their words>` on `design/progression.md`. A prototype's aim: `pixelriver targets aim --min 7 --why "<their words>"` |
| "Just one battle", "only three levels" | Quote them under `## Capped by the brief` on `design/scope.md`, a line per dimension they limit (`- completeness: "One full battle you can win or lose"`: contentVariety, progressionGoals or completeness only), word for word from `pixelriver/sources/brief.md`; "None." when their words cap nothing. Lint `brief-cap-invalid` names a line that does not hold |
| "Fully polished" | A polish milestone, and `pixelriver targets aim --min 9 --why "<their words>"` |
| "Show me everything first", "I want to OK each part" | `pixelriver project set control=close`: ask before each look round after the first, and they OK each finding |
| "Just build it", before you read the design back | An order: `pixelriver project set build=ordered --user-approved "<their words>"`; with "don't ask me" `handsOff=true` instead: `pixelriver guide one-shot` |
| "No power-ups" (any limit) | A hard cap: `- Power-ups — design reason: the user asked for none[^interview]` under `## Out` |
| "Like Celeste but cozy" | Take / Keep / Do not take on `design/concept.md` ("Take: the climb and instant retries. Keep: side view, one screen a room. Do not take: its mountain, its heroine, the air dash"). Each departure from the original is a question with the original as the default |
| "Like Paperboy, but houses on both sides" | Their own departure: record it with a `[^interview]` footnote. Never slip one into a default yourself: ask "Keep Paperboy's one-sided street? Or I'll keep it." |
| A huge vision (open world, 40 hours) | Say yes to it and build it in whole games: "First the harbor district as a complete 10-minute game, then a district per milestone, the city joined up at the end. Which district would you open with?" |
| A 3D game, or a frame that looks 3D | The read-back names how each family is made in plain words (reference only, drawn in code, imported model, rigged and animated model, textured production model, or others): "the hero and the wolves: rigged and animated models from Meshy, one accepted in the game before the rest; trees and rocks: drawn in code". Say that a target image does not decide the method; ask only when two are credible and their cost differs |
| "Just 2D", "pixel art", "show me some styles" | The style round before the target frames |
| "No images", "skip the look" | A concrete written art direction and `pixelriver project set look=waived --user-approved "<their words>"` |
| "Make it for my phone" | Every game already has touch, keyboard and mouse, and gamepad. Take the orientation from the camera and ask only when it is open |
| "No gamepad", "touch only" | Their own words drop it: an `[^interview]` footnote on `design/controls.md` and `design/scope.md` |
| "Use Godot", "Unity" | Honour it. `pixelriver playtest` is for web games, so that engine's own run is the proof |
| Answers only some questions | Your defaults for the rest, said in one line. One still shown on a question card stays open (`pixelriver guide question-handoff`) |

**Shapes of work** for `design/scope.md`: *demo* (a clear hook, playable, agreed what is simplified), *vertical slice* (one
representative piece at final gameplay AND presentation quality), *full game* (beginning and end, an honest definition of
finished), *staged* (the next playable result plus their review points), *exploration* (one creative question, small
experiments). Infer it; never ask for it as a choice of its own.

## 7. Naming the game and its cast

A title they gave is theirs: keep it as said. This is for a title you coin and for the names of characters, bosses and
places.

1. **Coin two or three candidates from the game itself**: the pitch's own nouns and verbs (they become the word sheet on
   `design/concept.md` `## Tone`), one to three words, sayable and spellable after hearing it once. For the frog pitch:
   "Pond Post", "Storm Round", "Dead Letter Pond".
2. **Drop the stock stems.** Titles drift to the same few words whatever the game is: Neon, Void,
   Echo, Nova, Ember, Shard, Rift, Drift, Aether, Chrono, Astral, Shadow, Eternal, Legends,
   Chronicles, Saga, Odyssey, Quest, "Rise of", "Tales of", and the endings -fall, -bound, -born
   and -forge. Stock names for people do the same: Kai, Luna, Aria, Nova, Finn, Zara, Elara, Lyra,
   Orion, Kael. Drop a candidate built on one, unless the word is literal here (a game about neon signs).
3. **Check the title is free**, where a web search tool is listed: search each candidate in quotes with the word "game",
   then with "itch.io" and with "Steam". A shipped game of that exact name on the first page drops it. With no search
   tool, take the first and say the check was not run.
4. **Say it in one line of the read-back**, and record it after their reply:
   `pixelriver project set title="Pond Post"` and a decision with the candidates, the searches and the pick
   (`pixelriver wiki decision "Title: Pond Post" --why "<what the searches returned>" --by agent --changes game.md`).
5. **The cast** is named by a rule from the world ("herons are named after weather: Squall, Mizzle"), checked against the
   stock names only.

Every other line a player reads: `pixelriver guide words`.

## 8. Provenance on the pages you write

A page that holds their answers gets the interview as a source, and a `[^interview]` footnote on each claim they confirmed:
`sources: [{ id: interview, resource: "pixelriver-interview <YYYY-MM-DD>", title: "Interview with the project owner", author: "human:project-owner" }]`.
Your own choices are assumptions, with no footnote. Set `generated: { by: "<host>/<model>", at: "<ISO 8601 with offset>" }`
(`claude-code/<model>`, `codex/<model>`) on the pages you wrote.

Idea adapted from tasteskill (MIT) by Leonxlnx.
