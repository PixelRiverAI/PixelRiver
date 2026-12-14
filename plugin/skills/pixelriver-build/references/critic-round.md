# Critic round recipe (Finishing 4)

A critic round outweighs a generic review only when the critics see what PixelRiver knows about
the game: the target frames, the measured difficulty, what the user asked for, and what the best
games of the genre do. Run it the same way every time.

## 1. Prepare the packet (you, before any critic starts)

- First, `pixelriver audio levels` on the shipped files (needs ffmpeg): the packet reads its saved
  `.pixelriver/audio/levels.json` into the brief's audio section. A game whose sound is made in code
  ships no audio file: once a run has heard it, the command says so (exit 0, no ffmpeg) with the mix
  of the real-time runs on the current source, and the packet measures the opening's mix itself.
- The captures: `pixelriver critic packet --round <n>`. It takes minutes (its first line says how many): start it
  in the background (Claude Code: `run_in_background`) and keep building, but leave commits (the scenario gate) and
  every other browser run of the game until it ends: a gate, playtest, `targets packet`, `perf hitch`, `perf probe`,
  `sweep`, `scene packet`, `scene variants`, `scene fit`, the bake-off close-ups, `hold check`, `rig check` or
  `feel check --run` would wait for it (up to 15 min); two browser runs of one game at once starve each other, and the
  packet waits in turn for one already running. Its last line is the `critic record` command the round ends with.
  It writes `.pixelriver/critic/r<n>/`:
  the title and real-time captures at about 3 s, 10 s and 60 s after Start (real input on the production code path)
  and the declared setup scenarios (end screen, deep content: declare them in `definePlaytest({ scenarios })`; every one up to 12, else 12 spread over them: the
  last declared, the end, boss, finale, last-life and near-win states, each numbered series' last and
  an even sample of the rest, with a warning naming the others; `--states a,b` picks), each at the look sizes of `pixelriver/project.json` `orientation` (`--sizes auto`:
  `desktop-browser`, a 1920x969 window that shows a stretched canvas, the orientation's phone sizes,
  and the small phone unless the game is landscape-only; the other orientation would only show the
  rotate card); one sheet per screen in `sheets/` (hand the critic these, not the single shots, and
  keep a packet to about 40 images), plus `sheets/scenario-events.png`, the scenario gate's newest
  event captures (`.pixelriver/scenarios/latest/`); `pixelriver compare` sheets against the target frames (at a
  pixel-art game's logical height, with the regions emptier than the target); `packet.json` (audio
  and its levels, errors, unique console warnings, failed requests, renderer, the pixel scale per
  size, how each size started, the commit) and `brief.md` (those numbers, Asked for, Signature hook,
  the Keep list from `design/concept.md` `## References and inspirations`, the `art/direction.md`
  rules and the art learnings, Difficulty curve, the highest round's table, a "Changes built since
  round N" draft from `git log` to rewrite, the genre benchmark carried from the last brief or a
  `design/concept.md` `## Genre benchmark`, and the brief below). A re-run of the same round rewrites
  the brief's marked blocks and keeps your own text, a filled benchmark and an edited draft
  (`--keep-brief` keeps it all).
- Pixel art (`traits` has `pixel-art`): the packet measures CSS width x DPR / canvas backing width at
  every size; a scale that is not one whole number ("pixel scale 1.6") is a warning to fix before the
  round, and `zoom/` holds a 4x nearest-neighbour crop of the look capture for the critic.
- The window: the last round waits for its budget window (`pixelriver budget`: not before `lastRoundAt`,
  with `criticRoundMinLeft` minutes left). Before it opens the packet refuses at once, before it builds
  anything, and says when it opens and what the minutes until then are for: the round's fixes still
  open, the lowest dimensions' Mandatory-first changes and the lowest target-check gaps (`pixelriver
  targets check`). Build that, never a timer; the Stop hook names the same work. `--early` builds the
  packet anyway (lint `critic-round-early`: the changes after it go unrated). A round with too little
  time left is warned about, first in the packet's output. Right after the round cap, one optional
  extra round fits while time allows; the packet names it and its brief asks the critics to score
  only the dimensions below the bar.
- Start: it clicks the title's `[data-primary]`, `[data-action="play"]` or `[data-action="start"]` (the
  starters' markers: keep them on your start button), else a Play/Start button by its text, else the
  canvas centre (a warning names a button that tap hit), then the first choice of a menu Play opens
  (Level 1); when the game starts another way, pass `--start <steps.json>` (click, tap, keys, wait,
  screenshot). Wait for the game, not the clock: `{"until": {"event": "level_ready"}}` waits for one of
  its events (or an objective or a state), so a long animation never shifts the script by a turn.
  An event counts from the start of the last input step before the wait (the click on Play that
  fires `level_ready` at once is seen), or from page load when no input came before it.
  Every start is checked: "start not confirmed: <why>" (the 3 and 10 s shots still show the title, a
  `data-screen` menu or a dialog with buttons, or the start button) or "no start input changed the
  frame" means its play shots do not show play: fix how the game starts there, or say so to the critic.
- Play in motion: with no `--play` and no bot, the opening gets no input after Start, so a game that
  waits for the player shows the same frame at 3, 10 and 60 s. Pass `--play <steps.json>` (click,
  tap, keys, wait: the run right, jump, swing, knock over, as `[{"keys": {"down": ["ArrowRight"], "frames": 40}}, {"keys": ["Space"]}]`);
  it loops from Start while the timed shots are taken, so the critics see squash, dust and hits in
  motion. Keep the file in the game and pass it every round. A timed shot identical to an earlier one
  is left off the sheets with an "idle opening" warning, first in the packet and bold in the brief;
  with neither `--play` nor a bot the packet warns "no --play" (a game with its own motion, an idle bob
  or drifting clouds, still shows no play): add or fix `--play` or a bot and run the packet again.
  Each play sheet says what drove it after Start: the `--play` steps, the game's bot, or no input.
- The game's bot: with no `--play`, the first bot the game declares (`definePlaytest({ bots })`) plays
  the opening from Start (`--bot <id>` picks another, `--bot none` turns it off; `--bot <id>` beside
  `--play` is refused: put a `{"bot": "<id>"}` step in the steps instead). A bot, or an `until`
  or `bot` step in `--start`/`--play`, runs the opening on the playtest-mode build with the kit on and
  its clock running: real input on wall time, the game's own loop, its events counted after Start.
  When none fired, the packet's first warning and the brief's first line say "the opening drove
  nothing": give it real input or a bot that plays, and run the packet again before the critics read it.
  Without the kit (plain `--play`, or no kit) the events are not counted, and the brief says so.
- Strips: `shots/motion-*.png` after each timed shot, after the first inputs of `--start` and `--play`
  (whole or not at all: one that would make a timed shot late is not taken, and a note says which)
  and after each key state's last frame (6 kit-stepped frames, 5 apart), on the first size.
- A busy machine: a size or key state whose load or capture timed out runs again alone before it
  counts; a stall reads "load ok | capture timed out", never as a page that did not load, and a key
  state whose page never loaded reads "load timed out".
- States in motion: each state is injected and ticked 60 frames (`--frames N`); a single frame of a
  moving state can read as an empty level, so capture a strip, one sheet row per frame:
  `--states victory@6/18/40,boss` (that state's frames) or `--frames 6,18,40` (every state's).
- A non-web engine: its own production build and captures.
- The playtest numbers from `packet.json` (or a `.pixelriver/playtest/<timestamp>/report.json`):
  `audio.soundStarts` and `audio.contextCreated` (audio is scored from them; `--audio-coverage`
  names shipped files that never started), `consoleErrors`, `pageErrors` and `failedRequests`
  (stability), `inputVerdict` (controls), and `renderer`: on SwiftShader (software), half-drawn
  sprites or tearing in a capture are not game flaws until a production capture shows them.
- The target frames (`pixelriver/wiki/art/targets/`) and one `pixelriver compare <capture> <target>` sheet per
  frame (the packet's `compare/`).
- The clumsy-bot numbers: `design/progression.md` `## Difficulty curve` (band, target, measured,
  seeds) and the opening captures.
- `design/scope.md` `## Asked for` and `## Signature hook` (the hook must be in the main mode),
  and the Keep list: what the named reference game does that this build keeps.
- A genre benchmark of 3-5 lines: two named games of the genre and, for each, one thing they do that
  this build does not (from your knowledge, the interview and `pixelriver-new-game` references/genre-content.md).
  Write it once (round 1's brief or `design/concept.md`): later packets carry it forward.
- The last round's table (from round 2 on).

## 2. The critics (fresh context, never you)

Two or three critics (under a time budget: `criticsPerRound` from `pixelriver budget`, 1), each in a
fresh context that did not build the game, with the strongest orchestration your tools offer
([orchestration.md](orchestration.md)):
- a workflow tool the user opted in to, or the user typed it: the `/pixelriver:critic-round` workflow (args
  `{"packet": "<the absolute path of .pixelriver/critic/r<n>>", "round": <n>}`, optional `"focus"`: the
  dimension ids the round's changes target, and `"game"`: the game's absolute folder, needed when
  the session's folder is not the game's, where a relative `.pixelriver/...` would be another game's);
  it starts the critics, fills unscored dimensions and returns how it ran (`recordCommand`). The scoped extra round scores only the packet's `window.extra.dims` (or a
  `"scope"` list), and no critic, not even the fill one, scores outside it;
- else subagents. On Codex these are fresh `spawn_agent` calls with no forked turns, so the critic
  never sees this conversation;
- `claude -p` or `codex exec` in a temp folder only for runs outside a session (a nested `codex exec`
  in the sandbox likely fails).

Give each the packet, the CLI as bare `pixelriver` (or `node` with the launcher path the session-start hook's `PixelRiver CLI:` line prints,
never a versioned plugin path) if they run commands, its time box (`agentMinutes` from `pixelriver budget`: 10 min
for a budget of 6 hours or less, else 15) and this brief:

> Play this game as a first-timer, then score it on the 13 dimensions below (0-10, halves allowed),
> each with its single biggest flaw and the capture or state value that shows it. Play first: before
> you score `coreLoop`, `controlsFeel` and `challengePacing`, one run of your own from Start with real
> input, a few minutes long, in the foreground (`pixelriver playtest script <steps.json> --preview
> --reuse-build`, starting with `"resume"`, then the game's bot or held keys, with screenshots; no
> `inject`), and score those three from it. Its steps file is the one file besides your scores you
> may write: `.pixelriver/critic/r<n>/play-<k>.json` (k: your critic number, 1 when alone). A score of 8 or more
> needs a capture. Compare with the target frames on palette, silhouette, scale, composition,
> contrast, lighting direction, UI legibility and visual density (objects and materials, not
> speckle); flat shapes with no counterpart in the target (hard bands used as light or fog) are
> flaws, and so is a technique the target shows that the game lacks (materials, wear, light, VFX,
> animation: pixelriver-target-art scene-review.md); offline-render fidelity alone is not, except on a
> hero element (water, fire, smoke, hair: `closeups/` hero strips), where each technique it lacks
> is a flaw. Check that
> the signature hook is in the main mode and that the build keeps the brief's Keep list. Use the genre
> benchmark: what would a player of those games miss here? Say what you would change first. Write
> each score to `.pixelriver/critic/r<n>/scores.md` (critic k of several: `scores-<k>.md`) as soon as you
> have it; you have <N> minutes. End the file with your handoff: "Depth: <the furthest point you
> reached>; ending: seen | not seen", "Top fun issue: <…>", "Top bug: <… or none found>" and "Own
> run: <the command you played with, how long, what it reached, or none>", then "Elapsed: <minutes
> used> of <N> minutes". An end screen seen only in a key state or a scenario capture is an injected
> setup: "ending: not seen (injected)".

Start the critics in the background and keep building while they run (the next fix, captures,
records); read their files when they report or when the box ends, and score from what is there.
Dimensions no critic reached go to one more fresh critic, for those only, with the same box.

The definitions are PixelRiver's game-quality rubric, word for word. Read "the judge" as the critic, "the
depth run" as the deep-content captures and the long play, and "the source" or "code inventory" as
the game's code and content data, which the critic may read. A critic cannot hear either: no sound
start in `report.json` means `audio` 0.

Anchors for every dimension (0–10, halves allowed): 0 = broken or absent · 3 = placeholder · 5 = functional but plain · 7 = good, with some juice · 9 = polished · 10 = exceptional. A dimension that lists its own anchors is scored with those.

**Gameplay**
- `coreLoop` (Core loop): Moment-to-moment play is engaging; the mechanics work and interact with each other.
- `controlsFeel` (Controls & feel): Input is responsive, movement has weight and easing, and inputs are buffered or forgiving where it matters.
- `challengePacing` (Challenge & pacing): Difficulty ramps fairly, threats are readable before they hurt you, and the pace varies instead of staying flat.
- `contentVariety` (Content & variety): Variety: distinct enemies, items and mechanics, and how different the stages are from each other (the source inventory counts kinds of content the judge could not reach).
  Anchors for `contentVariety`: 1–2 = one enemy or obstacle type and one mechanic · 3–4 = a few types that look or behave alike, or reskins · 5–6 = several distinct enemies, items and mechanics; stages differ a little · 7–8 = many distinct enemies, items and mechanics; stages that play differently · 9–10 = rich variety that keeps changing how you play.
- `progressionGoals` (Progression & goals): Objectives and rewards: clear goals, rewards or upgrades, and a sense of advancement while you play (visible progress, new abilities, rising stakes).
  Anchors for `progressionGoals`: 1–2 = no clear goal or fail state, and no feedback on progress · 3–4 = a score or timer only · 5–6 = clear goals with both a success and a fail state, and some rewards · 7–8 = clear objectives, meaningful rewards or upgrades, a felt sense of advancement · 9–10 = every few minutes brings a new goal or a reward worth chasing.
- `completeness` (Completeness): A complete game, not a demo: a beginning, a structure of stages, levels, waves or modes whose content escalates and is sized to the brief's target playtime, and a reachable ending or, for endless games, a real long-term loop. Judge it from what the depth run reached, and beyond that from the code inventory's reachable structure. A count the depth run contradicts (an empty level, a stub boss) does not count.
  Anchors for `completeness`: 1–2 = one basic level or loop with nothing after it · 3–4 = a second stage or wave tier exists but is thin, a reskin, or unreachable · 5–6 = several stages with real differences, a short or absent ending · 7–8 = a full structure for the target playtime, an ending or meta loop, most of it seen in play · 9–10 = also has replay value (modes, unlocks, varied runs), all of it verified.

**Presentation**
- `graphicsArt` (Graphics & art): Visual quality, a cohesive style and palette, readable shapes, and a match to the brief's look (no placeholder rectangles or default fonts).
- `effectsJuice` (Effects & juice): Particles, screen shake, hit-stop, flashes, animation and transitions that make actions feel impactful.
- `audio` (Audio): Music and sound-effect coverage and mix. The judge cannot hear: it uses the measured sound starts, and a game with no sound start at all scores 0.
- `uiUx` (UI & UX): Title screen, pause, settings, game over or victory, restart, a readable HUD, and onboarding that teaches how to play.

**Technical**
- `stabilityPerf` (Stability & performance): No bugs, crashes, console errors, soft-locks or broken states, and a smooth frame rate. 10 means nothing wrong was found.

**Fidelity**
- `briefFidelity` (Brief fidelity): Delivers what the player wanted: genre, mechanics, setting and the specific details in the brief, including the ones they only gave when asked.

**Scored too, reported separately**
- `mobileReadiness` (Mobile readiness): Plays on a phone: in the standard phone portrait and landscape captures the game fits the screen, stays readable, starts by touch and has touch controls.

**What PixelRiver asks you to look at** (inside the definitions above, never a new dimension):
- graphicsArt: zoom one capture 4x (the packet's `zoom/` crop for pixel art, else `pixelriver zoom <shot>
  --scale 4`) and check that there is one pixel size everywhere: 1- and 3-pixel runs in a 2x game
  mean uneven scaling. A pixel scale the brief marks NOT whole is a flaw.
- graphicsArt (round 2 on): the brief's "Art changed since round N" line. A look flaw the last
  round named on an art asset whose image file is not listed, or, for art drawn in code at load,
  whose draw function was not redrawn (open it: a tint or an overlay added is not a redraw), was
  patched at runtime: score the asset as it looks, not as addressed.
- briefFidelity: the brief's Keep list. A departure from the named reference game that the user did
  not approve there is a flaw.
- uiUx: the scenario event captures (`sheets/scenario-events.png`: penalties, combos, banners)
  against `pixelriver-polish` references/catalog.md §14 HUD and §18 Layout: callouts overlapping HUD panels
  or each other, clipped text, wrong values ("-30" that is a "-300" cut short, a "-0").
- uiUx: the words on screen across the captures, against the word sheet and voice card on
  `design/concept.md` `## Tone` when the game has them (`pixelriver-polish` references/words.md): two
  names for one thing, a tagline that would fit any game of the genre, a game-over screen that does
  not say what ended the run, a prompt that explains a control without naming its key, leftover
  starter or placeholder text. And one UI system: more type sizes, button looks or panel shapes
  across the screens than the target shows.
- mobileReadiness: touch controls that overlap each other, the HUD or the play area in the phone
  captures.
- audio: the sound starts and the measured levels in the brief (a flagged file is a mix flaw); with a
  ready audio judge (`pixelriver services status --need audio-understanding`), `pixelriver listen <clip> --prompt
  "<check>"` (3 runs, the median) is your listening report.
- Kit-stepped captures (key states, scenario captures): a DOM overlay (banner, toast) timed in
  wall-clock time can linger there. It is a capture artifact, not a flaw, unless a real-input play-*
  shot shows it too.

## 3. Log the round (you) in `polish/juice.md` `## Critic pass`

Append rounds oldest-first (Round 1 on top); the packet's "Last round" is the highest Round number
below its own (a round re-scored and logged again: the later block).
Take the lower score where critics disagree by more than 1 and say why. Score all 13 dimensions in
every round, each as one number from 0 to 10 (words, percentages or a missing row count as no
score; two rows for one dimension count the lower). Name each dimension by its id
(`challengePacing`; the display name "Challenge & pacing" is read too). `pixelriver wiki lint` reads this
shape, so keep it:

```markdown
### Round 2 (2026-10-17)

Rated commit: 1a2b3c4 (the packet's commit: brief.md's first line)
Mandatory first: challengePacing — 11 authored blocker layouts — evidence: bot wins 100% → 55% (design/progression.md)

| Dimension | Score | Biggest flaw | Evidence | Last round's flaw |
|---|---|---|---|---|
| coreLoop | 7 | Classic plays like plain Suika | .pixelriver/critic/r2/shots/play-10s-desktop-browser.png | not addressed: chains now melt blockers in Journey only |
| challengePacing | 6 | the bot clears every level first try | design/progression.md sweep 2026-10-17 | addressed: authored layouts; still too easy in levels 1-8 |

| Critic | Furthest point | Ending | Top fun issue | Top bug |
|---|---|---|---|---|
| 1 | beat the level 12 boss | seen | combos never matter after level 4 | none found |
| 2 | reached the level 12 boss, lost twice | not seen | the boss has one attack | the pause menu eats the first A press |

Next round: authored layouts for levels 1-8; a combo meter (the changes this round leads to)
Changes built: … (after they land; the last round's changes are listed as unrated in the final report)
```

The handoff table (one row per critic: how far they got, the ending seen or not, the top fun issue,
the top bug) sits beside the scores: two critics at 7.5 differ when one beat the boss and one only
reached it, so say it when you weigh their scores. `pixelriver critic record` reads each critic's handoff
lines from its scores file into the round's record; lint warns when the last round has no handoff.
An ending seen only in an injected setup is "not seen (injected)": a critic with no run of its own
saw only the packet, whose end states are injected, so the record counts its "seen" as not seen.
`pixelriver critic record` warns when a critic shows no run of its own ("Own run:" missing or none)
and used under a third of its box: its `coreLoop`, `controlsFeel` and `challengePacing` come from
stills. Give those to a fresh critic that plays first, or say so in the round.

Right after logging a round:
- post `pixelriver critic scores` to the user (all 13 dimensions, the change from the last round, what is
  below the bar, each critic's depth, top fun issue and top bug, and the "Next round:" line);
- record how it ran: `pixelriver critic record --round <n> --mode workflow --agents <n>` (run the
  workflow result's `recordCommand` as it is), or `--mode subagents|single --agents <n> --fallback
  "<why not a workflow>"`. A flag left out comes from `pixelriver/project.json` `orchestration` and the critic
  runs in `.pixelriver/agents.jsonl` when they say it (the output names each). `pixelriver status` and the final
  report show it ("critic 2: 3 subagents (workflows not opted in)").

The bar is 8. A higher bar (`pixelriver/project.json` `critic.bar`, or a "Bar: 8.5" line in the section)
raises it; a lower one is ignored, and lint says so.

Scores are of the build the packet captured ("Rated commit:", else the commit `pixelriver critic record`
stored). Once game files change after it, `pixelriver status` shows the round as historical, and at
Finishing lint warns (`evidence-historical`): a later redesign is not covered by an older round.

Rules (lint errors at Finishing):
- **All 13.** The last round scores every dimension, or a `### Could not raise` row explains one.
  The scoped extra round after the round cap logs only the dimensions its packet names
  (`packet.json` `window.extra.dims`) and a "Scoped round: <those dimensions>" line under its
  heading (`pixelriver critic record` writes it); lint, the floor, `pixelriver status` and the final note read
  the others from the rounds before it, so copy no "carried" rows.
- **Below the bar.** A dimension whose latest score is below the bar needs another round (up to 4
  rounds) or a row under `### Could not raise`. Stopping early, or leaving it out of the last
  round, does not clear it.
- **Capped by the brief.** `contentVariety`, `progressionGoals` and `completeness` listed under
  `design/scope.md` `## Capped by the brief` with the user's words quoted from
  `pixelriver/sources/brief.md` (a whole sentence, clause or list item with a count or a limit: "One
  full battle you can win or lose") count as met: no round, row or floor holds them to the bar, the
  brief tells the critics never to ask for content outside `## Asked for`, and `pixelriver status` and
  the final note name each cap with its words. Lint `brief-cap-invalid` names a line that does not hold.
- **Rounds under a time budget** (the agent and PixelRiver decide; `pixelriver status` says whether another
  round fits). Round 1 runs while it fits: before Finishing time (87.5% of the budget; under 2 hours 15 min before the end, never before 70%). A build that
  gets there with no round skips it and records "no critic round (time budget)" as a known gap
  (lint warns; `pixelriver wiki note final` lists it). A further round runs only below the round cap
  (`criticMaxRounds`) and with at least `criticRoundMinLeft` minutes left: with time left, run it,
  scoped to the dimensions below the bar (right after the cap, one optional scoped extra round
  still may). Once no round fits, each dimension still below the bar
  gets a `### Could not raise` row whose why cites the budget ("the time budget allows no further
  critic round: 52 min left, a round needs 75"); lint warns until the row is there. A row that
  blames the budget while a round still fits is a warning (`critic-budget-cited`): run the round, or
  give the real reason.
- **Mandatory first.** A dimension below the bar in two rounds in a row is named on the next round's
  "Mandatory first:" line, with the concrete change and measured evidence (difficulty: a clumsy-bot
  sweep on several seeds before and after, numbers on `design/progression.md`). Several can be
  named, separated by ";". A line that names only the dimension or filler (tbd, n/a), or keeps a
  `<placeholder>` (code goes in backticks), does not count.
- **Addressed or not.** From round 2, every row's "Last round's flaw" starts with "addressed:",
  "partly addressed:" (what changed and what is left; "addressed in part:" reads the same) or
  "not addressed:" and says what happened in words (a bare "addressed" or "addressed: n/a" does not).
- **Could not raise.** A dimension below 7 in its last two rounds needs a row under
  `### Could not raise` (Dimension | Tried | Measured result | Why it could not be raised: what was
  tried and why in words, the result in words or numbers; filler such as tbd or n/a is no row), or
  Finishing cannot pass.
- **No pass.** "n/a: <reason>" instead of rounds only when `design/scope.md` Shape of work is not a
  one-shot, vertical slice, polished or full (complete, finished) game, and the build is not Tiny
  (`budget.hours=1` with `budget.playtimeMinutes=2`, whose offer named one critic round), and the
  reason says why in words.
- A dimension that never moved over three rounds is a warning: list it in the final report.

## 4. Build the round

Round 1 builds the 3 changes a player would notice most; later rounds start with the mandatory items.
Changes deepen what the brief and `## Asked for` describe: no new systems or modes.

**Look gaps go back to the art.** A look flaw a critic or a target check names on an art asset (a
sprite, a background layer, a prop, a tile) is fixed in the art script or file that draws it: redraw
it there, re-export it through a run (a fork of the run that shipped it, `pixelriver recipe fork <run> --at <step>`,
or a `custom` run to its path, approved with `--replace`; art drawn in code at load: redraw it in its draw function), and check it with
the art reference's own self-check (code-art.md section 6, pixel-art.md section 8). Never fix it with
a runtime tint, an overlay, a second copy of the layer or shapes drawn over it in the game code: that
hides the drawing the critic named and leaves the asset as it was. Log the row as "addressed: redrew
<asset> in <script>, re-exported <file>" (or "redrew <asset> in <draw function> in <file>"). The next
packet's brief lists the art files and source files changed since this round ("Art changed since
round N"); a look row marked addressed whose image file is not on that list, or whose draw function
was not redrawn, is a runtime patch, and the next round scores the asset as it still looks. Run the milestone
loop on a "Critic pass" milestone, then re-run Finishing 1-3 (its playtest as one desktop
`pixelriver playtest .`: `--sizes auto` runs at the first Finishing 3, and the sizes `pixelriver audit ready` names run again before the done
audit) and the scenario gate, and commit only if they pass; revert a
round that breaks one. When a dimension's score drops, revert the change made for that dimension (not
the whole round), or log in the round why it stays ("stays: <why the trade is worth it>").

Re-measure after each Target-match change (`pixelriver compare` on the `desktop-browser` capture): a gap
still above about 30% on density or composition stays an open item, or becomes a known gap the
user accepts in their own words, never a note. At the round's hand-off, list every
`code-path-missing` and `tuning-drift` finding `pixelriver wiki lint` gives (page:line, the wiki's value
and the code's) and fix them with the round.

## 5. The fun pass (beside round 2, never after the last round)

One more fresh agent (a subagent; on Codex a fresh `spawn_agent` with no forked turns) plays the
production build with real input (Playwright keys or taps through `pixelriver playtest script --preview`,
not injected state; start each script with `"resume"` so its waits play the game on wall time: with the kit a run
starts paused and a wait on a paused clock only sleeps, while `--prod` and `critic packet --start` always run on
wall time. After `"resume"`, `wait` plays on wall time with nothing held, each `keys` step holds its keys over exact
frames and a `screenshot` pauses the clock for its readback, so play the moments you judge with `keys` and `wait`,
not with idle shots) and answers, with captures: What is boring?
What is too easy? What is too hard? What is confusing? What one change would most raise the fun?
Which three lines of text could be from any other game?

Run it beside round 2 (or right after round 1's fixes), at the latest before the last round, never
after it: the last round must rate the change it leads to.

It is time-boxed (`funPassMinutes` in `pixelriver budget`: 10 min for a budget of 6 hours or less, else 15), in the
background while you keep working. The player:
- plays in at most `funPassRuns` (4) one-shot `pixelriver playtest script --preview --reuse-build` runs
  (every run starts from the title, so each one covers a segment: the opening, a mid stage reached
  with `inject`, the ending), never one run per move; `--reuse-build` serves the unchanged build
  instead of rebuilding, and each build has its own folder, so runs never clobber each other;
- writes `.pixelriver/funpass/notes.md` after each run (findings so far, with captures, and the top
  change);
- reports any crash or console error at once, with its report path.

When the box ends, use what the notes say. Build the top item (it goes through the milestone loop
like any change), then re-run the sweep of any band it touches; note it on `polish/juice.md`
under `### Fun pass`. Under a time budget the pass is optional (`funPass`), and skipped under 2 hours. Its top item is built
when it fits before Finishing, otherwise it is a known gap in the final note, never a blocker.

Idea adapted from tasteskill (MIT) by Leonxlnx.
