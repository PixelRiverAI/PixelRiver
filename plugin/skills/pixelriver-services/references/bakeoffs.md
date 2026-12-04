# Bake-offs

Several sources make the same part of the game, the candidates are judged **blind** (shuffled into
A, B, C…), and the winner becomes that aspect's standing source. Read this when an aspect's mode is
`bakeoff`, when the user asks for one, or before you offer one.

## Contents

1. When to run one
2. The flow, command by command
3. Who reviews
4. Agent judges
5. Picks, ties and what gets recorded
6. Refusals you will meet

## 1. When to run one

- An **aspect** is a named part of the game that must look or sound consistent: `player-sprite`,
  `enemy-models`, `ui-icons`, `sfx-set`, `music` (lowercase letters, digits and dashes).
- The mode comes from `pixelriver/project.json`: `aspects.<aspect>.mode`, else `sourcing.default`
  (`ask`, `decide` or `bakeoff`). You may *offer* a bake-off for a major aspect when two or more
  methods can credibly reach its look, stating the extra cost. Unattended runs use `decide`.
- **Candidates are the methods likely to reach the target look** (art: the aspect's
  `art/direction.md` `## Look breakdown`, `pixelriver-target-art` references/matching-the-look.md; audio:
  the sound in `audio/direction.md`), usually 2-3, never one entered to fill a slot, and never once
  the aspect's sourcing is settled (matching-the-look.md section 4). They come from
  `pixelriver services suggest --need <kind>`, which lists every source with its state: enter only
  `ready`, `free` and `unverified` ones, plus your own code-made work (`agent.code-2d`,
  `agent.procedural-3d`, `agent.procedural-sfx`, `agent.procedural-music`) when it can reach the
  target. Two or more candidates are needed; at most 26.
- **Cost first.** Before generating, tell the user the bake-off's total cost (every candidate's
  generation plus the judge): it counts against each service's allowance.
- **Bake-off mode covers audio.** With `sourcing.default` bakeoff, run at least one audio bake-off
  (music or the SFX set), or write why not as a line `No audio bake-off: <why>` on
  `tech/services.md` (or `audio/direction.md`) and tell the user in one line: `pixelriver wiki lint` warns
  (`audio-bakeoff-missing`) until one of the two is there.
- **Generated 3D: one bake-off per asset class.** When two image-to-3D services are ready (Meshy and Tripo),
  their strengths differ by class, so bake them off per class the game needs: characters, hard-surface vehicles and
  machines, weapons, organic or complex props, a boss. Same input for both (the target crop isolated with
  `pixelriver image --ref`, plus front, side and back views where the service takes several), both at their best settings
  (3d-models.md), placed in the scene at gameplay size under its light and judged blind against the target crop
  (silhouette, proportions, surface and texture quality, topology for rigging, clean-up cost). The winner is per
  class and is recorded on the asset page; the rest of that class uses it.
- **Make the candidates in parallel** where the host can (the orchestration ladder in `pixelriver-build`
  references/orchestration.md: one subagent per candidate, each owning its own files); judging
  stays with `pixelriver bakeoff review` (section 4).

## 2. The flow

```bash
pixelriver bakeoff new enemy-sprites --brief "A 64 px slime enemy, three-frame idle" [--criteria "c1; c2"] [--target <image|sound>] [--kind image-gen]
# make each candidate from the SAME brief (pixelriver http, pixelriver image, pixelriver run, or your own code),
# put it in the game, and capture in-game screenshots (pixelriver playtest script … screenshot)
pixelriver bakeoff add enemy-sprites --label openai --source openai.image-gen --files public/assets/slime-openai.png --evidence .pixelriver/playtest/<ts>/slime-openai.png
pixelriver bakeoff add enemy-sprites --label code --source agent.code-2d --files src/art/slime.ts --evidence .pixelriver/playtest/<ts>/slime-code.png
pixelriver bakeoff review enemy-sprites            # [--reviewer auto|agent|human|both] [--agent-judge model|session|<capability-id>]
pixelriver bakeoff wait enemy-sprites              # blocks until the judge or the user decided
pixelriver bakeoff show enemy-sprites              # the live record: candidates, reviews, decision
```

- `new` makes `.pixelriver/bakeoffs/<aspect>/<time>/` (local, never committed). The criteria default to
  "matches the art direction; reads clearly in play; fits the target image" (the last only when
  there is a target); the target defaults to the wiki's chosen target frame (`art/targets/`).
- **Audio** (`--kind sfx-gen|music-gen|voice-tts`, or a sound as `--target`): the criteria default
  to "matches the audio direction; sounds clean and fits in play; fits the target sound", the
  target is a sound to match (WAV, MP3 or OGG; the wiki frame is never used), and judges get
  `audio/direction.md`. Pass `--kind` for audio; without it, an aspect named like audio (a word
  `sfx`, `sound(s)`, `music`, `bgm`, `jingle`, `soundtrack`, `voice` or `narration`: `jump-sfx`,
  `menu-music`, `voice`) gets that audio kind by its name (`new` says so; `--kind` or an image
  `--target` overrides it), and any other name is visual (the wiki image frame and the art criteria).
  A target clip a judge cannot take fails that judge (the next one or the user takes over). Judges
  listen to audio files only: render a code-made sound (ZzFX, Tone.js) to a WAV file first (an
  `OfflineAudioContext` render) and add it with `--files` or `--evidence`. Up to 4 clips per
  candidate reach a model judge.
- **Fewer variants per sound** when sourcing audio: one good file per sound, varied at play time
  (pitch, volume), and a 2nd or 3rd variant only for the most frequent sounds (steps, hits,
  pickups). Every extra file must be covered by a run and level-matched (`pixelriver audio levels`);
  pixelriver-polish `references/audio-checks.md` §5 has the numbers.
- **Checking audio outside a bake-off** (a code-made sound, a generated file, the winner in the
  game): `pixelriver listen <clip…> --prompt "<what to check>"` has a ready audio-understanding judge score
  it (3 runs in shuffled orders, the median); its calls are paid and logged.
- `add` copies the files and screenshots (they must be inside the project) and shows the
  candidate's license note for the user's plan. A candidate that is not commercial-clear is
  **flagged, never dropped** (the user may upgrade). The same label again replaces the candidate.
- **Judge in context:** the evidence is in-game screenshots, not loose files. A sprite that looks
  fine alone can vanish against the game's background.
- `review` judging can take minutes (two fresh sessions, a third on a tie): run it in the
  background, then `pixelriver bakeoff wait`. A review that waits for the user (`pending: true`)
  is a pick in the game's Home page (`#/review/<aspect>`), a row of Your turn there: `review` prints
  the link line. Tell the user in one line what to pick and end the message with that line, alone
  on its last line, in bold (`**[Your turn: pick the <aspect>](<url>)**`), nothing after it. Keep
  building meanwhile (`pixelriver turn wait` in the background returns when they pick), but the
  message that ends your turn while the pick still waits ends with the link line again:
  `pixelriver turn` prints it, and so does `pixelriver bakeoff review <aspect>`, which judges nothing
  again while a pick waits. A pick has no deadline. When nobody is there to pick, the agent
  reviewer takes it over: `review --reviewer agent`, `sourcing.reviewer` `agent` or an unattended
  run judges again and decides, replacing the waiting pick. A new candidate (`add`) or a new
  bake-off closes a waiting pick (its place in Home says that you will ask again): review again
  when the candidates are ready.
- `add` moves the copies into place with a rename; when Windows refuses it (a watched `.pixelriver`) it
  copies instead and warns about a staging folder it could not remove. A label added again is
  replaced new-first: the new files move into a folder of their own, bakeoff.json is saved, and only
  then is the old folder removed, so a failed `add` leaves the old candidate as it was.

## 3. Who reviews

The reviewer is `--reviewer`, else `pixelriver/project.json` `sourcing.reviewer`, else `both`. A
`sourcing.reviewer` that is not one of its values (a typo such as `agnet` or `Agent`, a hand edit)
stops `review` with `project-invalid` naming the key: fix it with
`pixelriver project set sourcing.reviewer=<value>` (`null` clears it).

| Reviewer | What happens |
|---|---|
| `agent` | An agent judge reviews blind, twice (the second time in reverse order); its pick wins. **It never asks the user to pick**: a tie is judged once more first (section 5), and one that survives goes to the higher-mean tie-break, recorded as a tie. |
| `human` | The pick in the game's Home page shows the candidates blind (A, B, C…): each in the game or alone beside the target, side by side, flipped or one at a time with a magnifier, sounds with play controls for quick A/B listening. The user picks one with a reason (or chips from the criteria); the page then turns over to who made what. They may also leave a note on any one picture or clip (a layer, a screenshot): the notes go with the pick or a tie handed back, and `wait` prints each with its blind letter, candidate, picture, file and the path you added it from (`notes` in `--json`; the decision page lists them too). Act on each for that file. |
| `both` | The agent judge reviews first; the pick holds its ranking, scores and reasons, closed until the user opens them, and the user makes the final pick: agree or override. When the judge could not separate the best, the user may also hand it back (`Let your agent decide`): nothing is recorded, and `wait` tells you to make two closer candidates and review again. |
| `auto` | Counts as unset (the chain above). |

- **Unattended** (`PIXELRIVER_UNATTENDED=1` or `CI=true`): always `agent`, whatever is set.
- **Hands-off** (nobody will pick): `pixelriver project set sourcing.reviewer=agent`
  (`pixelriver services setup --no-questions` prints the whole line, with `sourcing.default=decide`).
  Then no bake-off asks the user: ties go to the tie-break, and audio
  no judge can hear is `bakeoff-no-judge` (decide with `pick --by agent`).
- **Audio** (`sfx-gen`, `music-gen`, `voice-tts`) is judged by an `audio-understanding` model
  (section 4) under `agent` and `both`, like images. With none ready it goes to the user under
  `auto`, `human` or `both` (a session judge cannot listen); under `agent` (and unattended), or when
  every audio judge fails, there is no judge (`bakeoff-no-judge`), never a pick for the user: decide by rule with
  `pixelriver bakeoff pick <aspect> <label> --by agent --why "…"`.

## 4. Agent judges

`--agent-judge auto` (the default) tries, in order:

1. **A vision model**: a ready `kind: vision` capability: a structured JSON verdict with a score
   per criterion and a one-line reason per candidate, so the decision page says why.
2. **A decision model**: a ready `kind: decision` capability that can choose or check images
   (OpenAI `/v1/decisions` today): one choice over the labels plus a score per candidate per
   criterion; it gives no reasons.
3. **A fresh session**, started by `pixelriver bakeoff review` itself (never by you, and never a subagent
   standing in for it): isolation is the point, so the CLI runs two locked-down sessions at once in
   an OS temp folder holding only blind copies: `claude -p`, or `codex exec` (read-only) when Claude
   Code is missing or cannot start or sign in. Costs the host's usage; can take minutes. Where no
   host CLI can start from your shell (inside the Codex sandbox it likely cannot; Copilot
   without either CLI installed), use a model judge (`--agent-judge model`) or, when the user
   reviews, `--reviewer human`.

**Audio** has one step only: **an audio-understanding model**, a ready `kind: audio-understanding`
capability (`openai.audio-understanding`, `google-gemini.audio-understanding`; the next one is
tried when one fails). It hears every candidate's clips blind (raw base64, only the types its card
`accepts`: OpenAI WAV and MP3, Gemini also OGG), the target clip first when there is one, in both
orders, with the brief, criteria and audio direction, and returns the same JSON verdict as a
vision model: ties, the record and `both` work as for images.

Model judges run through the broker with the card's `request` / `response` templates and need a
usable key; their cost is printed first and logged to `.pixelriver/spend.jsonl`. A card with `modelFrom`
names no model: one GET of the vendor's model list per review picks the newest model matching its
pattern (logged too), and the decision page names the model used. `--agent-judge model` or
`session` forces one kind (`session` is refused for audio); a capability id forces that judge (an
audio judge for audio, a decision or vision judge for images).

**You never judge a bake-off you entered**: you made the `agent.*` candidate. Every verdict comes
from a model call or a fresh session, never from you or a subagent you started. Under Codex a
model judge needs network and a session judge a host CLI the sandbox may not start: run `review`
with an approved sandbox escalation, or use `--reviewer human`.

## 5. Picks, ties and records

- **Tie:** the two orders disagree, their pick leads by less than 0.1, or a conflict (below). A tie
  is no decision yet: the judge runs **once more in a third order** (B, C, …, A; two candidates get
  the first order again), one more call, logged in the spend ledger like the others (counted in the
  estimate when it judged); when that
  judge cannot run, the next judge in the order above gives the third run. A candidate two of the
  three runs ranked first then wins if it leads the means by 0.1 or more, unless both those runs
  showed it in the same place (that can be a preference for the place).
- **A tie that survives** under the agent reviewer (and in every unattended run) is settled by the
  tie-break, recorded as `tie`, and never asks the user: the user never picks anything under
  `agent`. The `auto`, `human` and `both` reviewers' reviews end with the user's pick in Home,
  tie or not.
- **The tie-break** picks among the candidates some run ranked first, by the higher mean over all
  runs: a candidate no run ranked first is never shipped.
- **3D models: in-scene close-ups.** A whole lead where the part is a few dozen pixels, beside renders in
  another light, tells two good models apart by chance. `pixelriver bakeoff review` of a 3D bake-off first
  puts each candidate's close-up first in its evidence: the model at its use size (the target crop's
  height in a 720 px frame) beside that crop, by the game's own script when one loads a candidate
  (`--script`, `{{label}}`/`{{file}}`: its `--shot` screenshot step, else its first, is the shot, and a
  script without that step is refused), else a three-angle turntable with the game's three.js under a
  light rig and exposure matched to the crop. A tie already waiting: `pixelriver bakeoff closeups <aspect>
  --rejudge` (look at the sheet first). A tie that survives goes to the owner with closeups/tie.md
  (one page, the judge's one-line recommendation); `pixelriver status` lists every tie waiting and for how long.
- **Conflict:** both orders choose X but the judge's own scores rank another candidate higher. It
  is re-judged like any tie; if the third run chooses X too, the next judge in the order above
  reviews (a `bakeoff-judge-conflict` failure is recorded). With no other judge, it is a tie and
  the judge's own choice (X) is kept, never the mean that contradicts it.
- **How a tie went** is on the decision page and in bakeoff.json `decision.settled`: `re-judge`
  (the third run settled it) or `higher-mean` (the re-judge's outcome, where the rule came from,
  and the candidates it chose among).
- **The target** is chosen by aspect when `--target` is not given: title, logo, UI, HUD, menu and
  icon aspects (and `splash-screen`, `cover-art`, or an aspect named just `splash` or `cover`; a
  `water-splash` or `ground-cover` is gameplay art) use the `title-*` frame (any case, `_` or `-`:
  `Title.png`, `title_screen.png`), else a logo, menu or splash frame; the others use the
  `core-gameplay-*` frame, else `gameplay-*`, else the first frame that is not a title, logo, menu
  or splash frame. `pixelriver bakeoff new` prints which one and why.
- **`pixelriver bakeoff pick <aspect> <label> [--why "…"]`** (`--by human`, the default) records a pick
  the USER told you (recorded as `human`, via `cli`: relayed by you). Agreeing with or overriding
  the agent judge is recorded only from the pick in Home. The label is a candidate label or a blind
  label (A, B…). A pick replaces an earlier decision and decides a pick that still waits in Home.
- **`--by agent`** is your own pick in `decide` mode (`agent:decide`). While a pick waits for the
  user in Home it is refused (`bakeoff-review-pending`) unless the run is unattended or hands-off,
  or `--why` quotes the user; it then decides the waiting pick. Under `sourcing.reviewer` `human` or
  `both` the user picks in Home, so it is also refused (`bakeoff-user-picks`) unless
  the run is unattended or hands-off
  (`project.handsOff`), or `--why` quotes the user handing the pick over:
  `--why 'the user said "you pick the closest to the target"'` (two or more of their real words,
  attributed to the user; a copied `<placeholder>` is refused). After a tie the user handed back,
  make two closer candidates and review again. A pick the user made (`human`, `both:*`) is replaced only with their quoted words,
  even unattended or hands-off. A user who chose the bake-off is asked first:
  `pixelriver bakeoff review <aspect>`.
- **The record:** `pixelriver/project.json` `aspects.<aspect> = { source, mode, decidedBy, via, bakeoff }`
  with `decidedBy` one of `agent:<judge>`, `human`, `both:agreed`, `both:overridden`,
  `agent:decide`, plus a wiki page `decisions/<date>-<aspect>-source.md` with every verdict, the
  scores and the reasons (the index and log are updated), and the asset page `assets/<aspect>.md`
  (a draft: the winner's files, source, prompt from the provenance records, license, and an
  Integration section you fill from the running game; a later decision rewrites only its managed
  block). `pixelriver wiki lint` requires an asset page for every aspect (an error at Finishing).
  Overrides are kept as evidence of how well agent judges match the user.
- **After:** later assets for that aspect use the winner unless the user changes it. Add its row
  (or update it) on `tech/services.md`.

## 6. Refusals you will meet

| Code | Meaning |
|---|---|
| `bakeoff-too-few` | a review needs at least two candidates |
| `bakeoff-review-pending` | a pick waits for the user in Home: `pixelriver bakeoff wait <aspect>` (`review` prints its link line again; `add` closes it; `pick --by agent` decides it only unattended, hands-off or with the user's quoted words) |
| `bakeoff-review-running` | a review is still judging: `pixelriver bakeoff show` / `wait` |
| `bakeoff-user-picks` | `pick --by agent` under the `human` or `both` reviewer, or over the user's own pick: `pixelriver bakeoff review <aspect>` then `wait`; relay their choice with `--by human`; or quote their words in `--why` |
| `bakeoff-decided` | already decided: change it with `pixelriver bakeoff pick`, or start again with `new` |
| `bakeoff-no-judge` | no agent judge could review: connect a decision or vision service, install a host CLI for a session judge, or (only when the user reviews) `--reviewer human`; for audio, an audio-understanding service with a key and clips it `accepts` (each failure says why), else under the agent reviewer or unattended `pick --by agent` |
| `project-invalid` | `pixelriver/project.json` `sourcing.reviewer` is not one of its values (or `sourcing` is not an object): fix it with `pixelriver project set sourcing.reviewer=<value>` |
| `bakeoff-unknown-source` | `--source` is not a capability on a loaded card (`pixelriver services suggest --need <kind>`) |
| `network-blocked` | under Codex a model judge has no network (see section 4) |

A bake-off picks among candidates. To get the user's notes on the one you made (a model, an animation, a track), use the look review instead (pixelriver-target-art references/look-review.md, "Any content").
