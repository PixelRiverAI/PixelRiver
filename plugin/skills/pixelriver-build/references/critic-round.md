# Critic round (Finishing 4)

Fresh agents that did not build the game play it, score it and name its worst flaws. You fix what a player would notice
most; other fresh agents judge the fixes. It outweighs a generic review only when they see what this game was meant to be.

1. `pixelriver critic packet --round <n> --play <steps.json>`, in the background (section 1).
2. Fresh critics on `.pixelriver/critic/r<n>/judge.md` (section 2). Keep building meanwhile.
3. Log scores and flaws, `pixelriver critic record`, post `pixelriver critic scores` (section 3).
4. Fix the three flaws a player would notice most, at their source (section 4). Next round: new critics.
5. Beside a round: two or three players who see only pictures (section 5).

**The look verdict belongs to the target scorers** (`pixelriver targets check`: pixelriver-target-art
references/game-targets.md §8). A `graphicsArt` at the bar never ends look work.

## 1. Prepare the packet (you, before any critic starts)

- `pixelriver audio levels` first, then `pixelriver critic packet --round <n>`. It takes minutes; start no other browser run
  of the game until it ends. It films the title, the opening from real input and the declared setup scenarios
  (`--states a,b` picks, `--states win@6/18/40` films a strip) into `.pixelriver/critic/r<n>/`, with `judge.md`, the
  critics' whole brief. `brief.md` is yours.
- **Give it the game's play:** `--play <steps.json>` (`[{"keys": {"down": ["ArrowRight"], "frames": 40}}, {"keys":
  ["Space"]}]`) loops from Start; without it the first declared bot plays. A warning such as "idle opening", "start not
  confirmed" or "the opening drove nothing" means the pictures show no play: fix that (`--start <steps.json>` for
  another way in) before a critic reads it.
- **The menus show only through a scenario:** one that opens the title, the pause and the settings by real input, with
  screenshots under those names, fills `sheets/ui-swap.png` for the swap test.
- **Late content shows only through setups:** declare one per stage, boss and ending in
  `definePlaytest({ scenarios })`.
- Fill the genre benchmark once in `design/concept.md`: two named games of the genre and, for each, one thing they do
  that this build does not. The brief also takes `design/scope.md` `## Asked for` and `## Signature hook`, the Keep
  list and the `## Difficulty curve`.
- Pixel art: a pixel scale that is not a whole number is fixed first. A non-web engine has no packet: give the
  `pixelriver:critic` agents its own captures (the workflow reads a packet).

## 2. The critics (fresh context, never you)

As many as `pixelriver budget` says (`criticsPerRound`), each a new session for every round, fill and retest:
`/pixelriver:critic-round` where workflows are allowed (`{"packet": "<absolute path>", "round": <n>}`, plus `"game"`
when the session's folder is another), else the `pixelriver:critic` agent (Codex: a fresh `spawn_agent` with
`fork_turns="none"`). Give each its packet folder, its number, its minutes (`agentMinutes`) and the CLI as bare
`pixelriver`. Earlier scores and this conversation stay with you. Dimensions nobody reached go to one more fresh critic; a judgment
by an agent that built the game is logged as unverified.

> Play this game as a first-timer. If you score uiUx, two pictures come before anything else you read. On
> `sheets/ui-swap.png` (title, pause, settings; none there: your own captures of them, opened by input) write for each
> screen, giving no credit for what the name tells you: what kind of game this is, what one does in it, and whether
> another game could use this screen by changing its colours. On `sheets/ui-glance.png` write for each frame what you
> would do next, what is ready or low and what threatens you. Then follow `pixelriver guide ui-review` and give uiUx the
> lower of the HUD and menu scores: a screen another game could use scores at most 5 on art direction and originality,
> and goes back.
>
> Play before you score `coreLoop`, `controlsFeel` and `challengePacing`: from Start, with real input, a few minutes,
> no injected state. `pixelriver playtest step critic-<k> new` keeps the game open and `pixelriver playtest step
> critic-<k> "<moves>"` answers each move with pictures (`end` closes it). For timing and feel, one
> `pixelriver playtest script .pixelriver/critic/r<n>/play-<k>.json --preview --reuse-build` in the foreground, its steps
> starting with `"resume"`, then the game's bot or held keys, with screenshots. Score those three from your own play.
>
> Score each dimension from 0 to 10, halves allowed, with its single biggest flaw and the picture or state value that
> shows it. A score of 8 or more needs a capture. Compare with the target frames (palette, silhouette, scale,
> composition, contrast, light direction, UI legibility, density) and with a released game of this kind. Matching an
> offline render pixel for pixel is not the goal, but bare surfaces, flat light, missing contact shadows, repeated
> textures, empty distance and still scenery are gaps. So is a technique the target shows and the game lacks. A hero
> element (water, fire, smoke, hair: `closeups/`) is judged technique by technique. Check that the signature hook is in
> the main mode and the Keep list is kept. What would a player of the benchmark's games miss here?
>
> Write each row to `.pixelriver/critic/r<n>/scores.md` (critic k of several: `scores-<k>.md`) as soon as you have it:
> `| <id> | <score> | <biggest flaw> | <evidence> |`. You have <N> minutes. Name the one change you would make first.
> End the file with your handoff: "Depth: <the furthest point you reached>; ending: seen | not seen", "Top fun issue:
> <…>", "Top bug: <… or none found>" and "Own run: <the command you played with, how long, what it reached, or none>",
> then "Elapsed: <minutes used> of <N> minutes". An ending you saw only in a key state or a scenario capture is
> "not seen (injected)".

The definitions are PixelRiver's game-quality rubric; the critic may read the game's code and content data too.

Anchors for every dimension: 0 = broken or absent · 3 = placeholder · 5 = functional but plain · 7 = good, with some juice · 9 = polished · 10 = exceptional. A dimension that lists its own anchors is scored with those.

**Gameplay**
- `coreLoop` (Core loop): Moment-to-moment play is engaging; the mechanics work and interact with each other.
- `controlsFeel` (Controls & feel): Input is responsive, movement has weight and easing, and inputs are buffered or forgiving where it matters.
- `challengePacing` (Challenge & pacing): Difficulty ramps fairly, threats are readable before they hurt you, and the pace varies instead of staying flat.
- `contentVariety` (Content & variety): Distinct enemies, items and mechanics, and how different the stages are from each other.
  Anchors: 1–2 = one enemy or obstacle type and one mechanic · 3–4 = a few types that look or behave alike, or reskins · 5–6 = several distinct ones; stages differ a little · 7–8 = many; stages that play differently · 9–10 = rich variety that keeps changing how you play.
- `progressionGoals` (Progression & goals): Clear goals, rewards or upgrades, and a sense of advancement while you play.
  Anchors: 1–2 = no clear goal or fail state · 3–4 = a score or timer only · 5–6 = clear goals with a success and a fail state, and some rewards · 7–8 = meaningful rewards or upgrades, a felt sense of advancement · 9–10 = every few minutes a new goal or a reward worth chasing.
- `completeness` (Completeness): A complete game, not a demo: a beginning, a structure whose content escalates and is sized to the brief's target playtime, and a reachable ending or, for endless games, a real long-term loop. A count your play contradicts (an empty level, a stub boss) does not count.
  Anchors: 1–2 = one basic level or loop · 3–4 = a second stage that is thin, a reskin or unreachable · 5–6 = several stages with real differences, a short or absent ending · 7–8 = a full structure for the target playtime, an ending or meta loop, most of it seen in play · 9–10 = also has replay value, all of it verified.

**Presentation**
- `graphicsArt` (Graphics & art): Visual quality, a cohesive style and palette, readable shapes, and a match to the brief's look. Look at three moments, the opening, the busiest moment and the widest view, and score the worst of the three; name which one it was.
  Anchors: 5 = coherent but plain · 7 = rich in places · 8 = the opening, the busiest moment and the widest view all hold up beside the target and beside a released game of this kind · at most 6 when one of them is bare.
- `effectsJuice` (Effects & juice): Particles, screen shake, hit-stop, flashes, animation and transitions that make actions feel impactful.
- `audio` (Audio): Music and sound-effect coverage and mix. You cannot hear: use the measured sound starts and levels; no sound start at all scores 0.
- `uiUx` (UI & UX): An interface that is part of this game's world and of no other (the swap test), in which every device can start, stop, go on, start over, leave and change the sound and the controls; the player's state read at a glance; endings that say what happened; onboarding that teaches how to play. Use the lower applicable score from HUD and menus (`pixelriver guide ui-review`).

**Technical**
- `stabilityPerf` (Stability & performance): No bugs, crashes, console errors, soft-locks or broken states, and a smooth frame rate. 10 means nothing wrong was found.

**Fidelity**
- `briefFidelity` (Brief fidelity): Delivers what the player wanted: genre, mechanics, setting and the specific details in the brief, and the Keep list.

**Scored too, reported separately**
- `mobileReadiness` (Mobile readiness): Plays on a phone: in the phone captures the game fits the screen, stays readable, starts by touch, and its touch controls overlap neither each other nor the HUD.

**Easy to misread**
- Software-renderer tearing, and a banner lingering in a kit-stepped capture, are capture artifacts unless a real-input shot shows them.
- What no capture shows is not absent: play it or read its code before you call it missing.
- uiUx includes the words: one name per thing, an end screen that says what ended the run, no starter or placeholder text, nothing cut short ("-30" that is a "-300").

## 3. Log the round (you) in `polish/juice.md` `## Critic pass`

Oldest round first. Where critics disagree by more than 1, take the lower score and say why.

```markdown
### Round 2 (2026-10-17)

Rated commit: 1a2b3c4 (the packet's commit: brief.md's first line)

| Dimension | Score | Biggest flaw | Evidence |
|---|---|---|---|
| coreLoop | 7 | Classic plays like plain Suika | .pixelriver/critic/r2/shots/play-10s-desktop-browser.png |

| Critic | Furthest point | Ending | Top fun issue | Top bug |
|---|---|---|---|---|
| 1 | beat the level 12 boss | seen | combos never matter after level 4 | none found |

Next round: authored layouts for levels 1-8; a combo meter
Changes built: … (after they land)
```

Then run the workflow's `recordCommand`, or `pixelriver critic record --round <n> --mode subagents --agents <n>
--fallback "<why not a workflow>"`; it names a critic that never played. Post `pixelriver critic scores` to the owner.

- All 13 get a number from 0 to 10; a scoped round (its "Scoped round: <ids>" line) scores only its own.
- With no target pictures, a round made while the content is still being built is a look check: `critic record` writes
  its "Look check:" line, and it uses up none of the rounds. The finished game still gets the pass itself.
- **The bar is 8** (`critic.bar` may raise it). After one round with something below it, a second round by fresh critics
  judges the fixes (lint `critic-below-bar`; under a time budget, while `pixelriver budget` says one fits). What is
  still below after that is a known gap, which `pixelriver wiki note final` lists by itself.
- **Never compare two rounds' numbers.** Each has its own judges, so a score that fell is no reason to undo a change and
  one that rose is no proof. Read the flaws; ask a blind pick (section 4).
- **Capped by the brief:** `contentVariety`, `progressionGoals` and `completeness` listed under `design/scope.md`
  `## Capped by the brief` with the user's own words from `pixelriver/sources/brief.md` count as met.
- **No pass** ("n/a: <reason>" instead of rounds) only when `design/scope.md` Shape of work is no one-shot, vertical
  slice, polished or full game, and the build is not Tiny.

## 4. Build the round

Deepen what the brief and `## Asked for` describe: no new systems.

**Look gaps go back to the art.** A flaw on a sprite, a background, a prop or a tile is fixed in the script or file that
draws it and re-exported through a run (`pixelriver recipe fork <run> --at <step>`, or a `custom` run to its path with
`--replace`); art drawn in code at load is redrawn in its draw function. Never a tint, an overlay or a second layer over
it: the asset stays as it was. Then re-run Finishing 1-3 and the scenario gate, and commit only if they pass.

**Late rounds: a blind pick.** Film this build as the last kept one was filmed, on the same renderer; `pixelriver critic
pick --old r1 --new r2` (or `check-<n>`, or two playtest run folders) makes shuffled pairs of the same moments for one
fresh judge, and `pixelriver critic pick --result <k>` says which build won and why. It is an extra check, never the only
one: still pictures show no feel, pacing or bugs. Two or three passes is the default; go on while the new build wins,
without limit only on the owner's word ("keep going", "no limit").

## 5. The fun pass: players who see only pictures

A fresh `pixelriver:player` agent gets the controls and pictures, no source, wiki or packet, and plays a turn at a time
(`pixelriver playtest step <session> new [--from <setup scenario>]`, then `"<moves>"`, then `end`). It says what it
thinks the place wants before each try; stuck for about 25 moves is its most valuable finding.

- **Who:** 2 to 3 players, each on another stretch, the ones most likely to confuse. New players every time: one who
  has solved it cannot be confused again.
- **No playtest kit** (Babylon Lite, no Vite): the player reads the pictures of its own runs, `pixelriver playtest .
  --shots 6 --keys <Key:ms,wait:ms,…>`.
- **When:** at the first complete playable loop, after each content batch, and beside a critic round, never after the
  last one, which rates the change it leads to.
- **Cost:** one measured round of nine helpers used about 2 million tokens and 2.5 hours on a busy PC, so plan about
  0.2 million a player and tell the owner before a large round.
- **Its limit:** a turn at a time cannot judge reaction and timing: those need a critic's scripted run or the owner.

Fix where players got stuck first, then what they called boring or unfair; note it on `polish/juice.md` under
`### Fun pass`. Under a time budget its top item is built when it fits before Finishing, else it is a known gap.

Idea adapted from tasteskill (MIT) by Leonxlnx.
