# Done audit (Finishing 7)

The agent that built the game is the worst judge of whether it is done: in one test build, a fresh
agent writing asset facts found a false polish tick, a URL injection and ten other defects after
"done" was declared. So done ends with an audit by a fresh-context agent that did not build the
game: the `/pixelriver:done-audit` workflow, or a subagent (on Codex a fresh `spawn_agent` with no forked
turns); `claude -p` or `codex exec` in a temp folder only for runs outside a session. The behaviour
and security checks come first: across the 4-hour builds they found every real ship bug (an
unescaped URL value, sounds that never played, Space that skipped and putted, a phone softlock, one
input doing two things), while the record checks found mostly paperwork.

The audit starts once the stage is finishing (`pixelriver project set stage=finishing`). Under a time
budget that waits for the quality floor: the minutes before it go to the lowest critic dimensions,
never to the audit. The workflow does not start an auditor before then, `pixelriver critic record
--audit` refuses to record one, and `pixelriver wiki tick` refuses the plan's Done audit task.

## Before the auditor starts (you)

The long runs are yours, on the audited commit, so the auditor's box goes to judging, not waiting
(the behaviour script alone took 3.5 of a 10-minute box on a 3D game under SwiftShader; in a 1-hour
build two auditors each started their own production playtest, and the audit took 17 minutes). Run them one
at a time, never beside another browser run (a critic packet, the scenario gate, another playtest: two
software-rendered runs starve each other), and on a slow machine one size at a time (`--sizes desktop`,
then the phone size): `pixelriver audit ready` counts each run started after the last game change for its sizes
(a size that loaded and captured counts though another size of that run stalled), so finish the edits before you
start one.
- `pixelriver playtest . --sizes auto`, the production playtest check 8 reads (its asset warnings,
  `gpu check` and pixel scale): Finishing 3's run stands while no game file changed since; after a
  later fix, run the sizes `pixelriver audit ready` names again. Under a 2-hour budget milestone closes
  run none;
- `pixelriver playtest script pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage`;
- for a game with touch controls, `pixelriver playtest script pixelriver/audit/touch.json --prod` (it carries
  its own sizes: the phone sizes, the only ones that show the touch controls);
- `pixelriver perf hitch` when the game has a hitch report or is WebGL (`--prod` times only boot, the
  title and Play of the production build; hitch scenarios run on the default preview build, and a
  `--prod` run never stands for them: the checks read the newest report that played them): lint
  `hitch-stale` errors at Finishing, and `stage=done` refuses, while the newest report is older than the
  last game change (hitch.json records its commit). A report that is NOT green fails check 8: make it
  green first (its causes name the fix; a spike that comes and goes shows as one over two rounds), never
  hand it to the auditor as a known gap;
- `pixelriver audio coverage --write`, after the behaviour run;
- then `pixelriver audit ready`: the blockers PixelRiver already knows, each with the check it fails and
  what to do (the production playtest or the `--prod` behaviour run missing at a size, or started before the
  last game change: checks 8 and 6; the touch run missing at a phone size, for a game with
  `pixelriver/audit/touch.json` (a game without touch controls deletes that file): check 6; a behaviour run whose last
  round gives no input for 15 s after Play, a round of waits: check 6 (a game whose player rightly gives no input
  that long, such as a puzzle that waits, says why in the script's top-level `"idle": "<why>"` field: a note for the
  auditor to judge instead); a NOT green or stale hitch report: check 8; a shipped file of a recipe run, one line
  per run and kind, check 8: its run's receipt does not verify (`receipt damaged`: `pixelriver receipt verify <run>`,
  then restore `pixelriver/receipts/<run>/` as git has it), the run is not sealed (`run open`: `pixelriver recipe
  status <run>` says what it waits on, then `pixelriver recipe advance <run>` seals it; one that should not ship:
  `pixelriver recipe cancel <run> --why "<reason>"`, then `pixelriver provenance retire` its files), it is sealed and
  owes its record (`record owed`: `pixelriver recipe advance <run>`), the file changed since with no recorded step
  between, a hand record in its place included (`changed`: to keep the edit, bring it into a run, `pixelriver recipe
  run <recipe> --from <step> --bring <input>=<path> --out <result>=<path>`, and have its result approved over the
  file with `--replace`; else `pixelriver recipe fork <run> --at <step>`), or the person set its result aside after
  approving it (`set aside`: make it again and approve that over the file, or `pixelriver provenance retire` it);
  hand work, files made before receipts and receipts not on this machine never block; a ticked item
  citing a picture of an older build, such as a showcase the owner asked for: check 7, unless the item is marked "(as of <sha>)" as
  history; sounds started only on older builds or by dev
  runs before the last game change: check 2; a game with the playtest kit that declares nothing to the
  PixelRiver Editor: check 15). Fix each and run it again until it says ready. The
  workflow's reader runs it too and starts no auditor while one stands (`"despite": "<why>"` in its args
  runs the audit anyway, for a blocker that cannot be fixed here, such as no GPU for the hitch check; the
  auditor gets the list).

Before them, `pixelriver wiki lint`: `audit-control-missing` names a script step that taps or drags a
control the game does not show (a removed button, the stick in a `direct` or `dpad` touch layout, the d-pad
in a `stick` one). Fix the script
first, or the audit fails on it, not on the game.

Hand the auditor their paths (the workflow's `"reports"` list; `pixelriver audit ready` names the runs that
stand on its "runs of the current code" line, and the workflow's reader passes them on): it checks each other
one is of the audited commit's game, by the same test as `pixelriver audit ready` (newer than the commit's last
change to index.html, src/ or public/, so a commit of records only after your runs leaves them standing;
`hitch.json` and the audio coverage block record their commit and any uncommitted game changes), reads them
and runs a check itself only for what they miss or for a report of another build.

## Give the auditor

- The game folder and the CLI as bare `pixelriver` (or `node` with the launcher path the session-start hook's `PixelRiver CLI:` line prints,
  never a versioned plugin path).
- The request the game was built from, when there is one beyond the wiki: the first request and
  every later request from the user, word for word (`pixelriver/sources/brief.md` holds them).
- The audited commit (`git rev-parse --short HEAD` when the audit starts). Build no new features
  once the audit starts; only its fixes land after it.
- Its time box (`agentMinutes` in `pixelriver budget`: 10 min for a budget of 6 hours or less, else 15).
  The auditor measures it with `date +%s` (agents/auditor.md) and ends its notes with
  `Elapsed: <minutes> of <box> min`.
- `pixelriver review status` output, so it checks the open correctness-review findings and does not repeat
  the review.
- How it runs commands in its box: a long command (a playtest, a script run, `perf hitch`) runs in the
  foreground with a timeout inside the box (the Bash tool's timeout, up to 10 minutes), never in the
  background: a boxed subagent is not woken by its own background command, so it stops waiting and its
  checks are never written. It never ends its turn while a command of its own still runs, and never stops a
  process by its command line or a bare pid (`Get-CimInstance … | Stop-Process`, `pkill -f`): that stops other
  sessions' runs too; a command that runs too long ends at its own timeout. It gives `pixelriver playtest`
  and `pixelriver playtest script` `--max-seconds` about 20 s under that timeout, so the run stops itself,
  closes its own browser and server and writes the report of what finished (exit 3, or 1 when what did
  run failed; its last line names what it cut and how to run the rest).
- This brief:

> Audit this PixelRiver game for done. You did not build it; assume nothing. Run the behaviour and
> security checks first, on the production build with real input, then the record checks. Run each
> check, open every file you cite, and answer per check: pass, or fail with the file and line, what
> is wrong and whether it is a blocker. Your first command is `date +%s`: write the number at the top of
> `.pixelriver/audit/notes.md`, then the audited commit. Write each result there as soon as you
> have it, one line per check; you have <N> minutes. Run long commands in the foreground with a timeout
> inside your box (your own background command never wakes you), and never end your turn while a command
> of yours runs. Under a budget below 2 hours, record checks 9-13 are the lead's, and you still check one
> record item as your check 9 line: each change the last critic round lists under "Changes built" shows in
> a capture of the audited commit (agents/auditor.md item 5).

Run it in the background (`/pixelriver:done-audit`, args `{"commit": "<sha>"}`, plus `"game": "<the game's
absolute folder>"` when the session's folder is not the game's, and `"reports": [<the paths above>]`, when the user opted in to workflows
or typed it; else one subagent) and keep doing what does not change the game (records,
lint, the final note). When the box ends, take the results from its notes. On a host with no SubagentStop
hook (Codex, Copilot), run `pixelriver agent done <auditor>` as soon as it hands back, before you add any line
to its notes: that close keeps its notes as it left them (`.pixelriver/audit/at-stop.jsonl`). Every check it did not
reach (a "not reached" or "partial" line, or no line at all; under a time budget too) goes to one
more auditor, for those only, with the same box; its notes file is the first one's name with `-2`
(`.pixelriver/audit/notes-2.md`). Past the budget only behaviour checks (14 while a finding may
be open, and 15 while `pixelriver audit ready` listed it) get that auditor: you run the record checks left in their short form
(references/budget-mode.md, Past the budget). Under a budget below 2 hours the auditor gets only the behaviour and
security checks (and 14 and 15), from the first audit, plus one record item, its check 9 line: each change the last
critic round lists in `polish/juice.md` `## Critic pass` (its `Changes built:` line, the changes separated by ";", or
the list under a line that starts "Changes built") shows in a capture of the audited commit (a screenshot of a run
`pixelriver audit ready` names as of the current code, or one it takes; a picture the record cites may be older than
the change and show the old build); anything else wrong it sees that check 9 covers (a banner over the HUD) goes on
that one line, which fails when any part fails. You still write 9-13 in that short form, 9 too. The two lines for a
check merge, and a fail from either stands: what the auditor found wrong on a record check (its check 9 line, or a
fail line it wrote under another record check) fails your line for that check, which names it, and it goes on the
`Known gaps:` line. Once you fix it, your line may pass only by citing a capture or run report made after the
auditor stopped (`pixelriver critic record --audit` refuses a "Result: pass" over it otherwise). Mechanical ones (`pixelriver wiki lint --finishing`,
`pixelriver ship-check`, `pixelriver audio levels`) you may run yourself and add their lines to the
notes, below the auditor's (Record). A pass needs every check run, each with its line: while one has none, or a "not reached" or
"partial" one, the audit is incomplete, its record ends "Result: fail (checks not reached: …)",
`pixelriver critic record --audit` refuses a "Result: pass", `pixelriver status` shows it, and lint
`done-audit-incomplete` errors at Finishing.

## Behaviour and security (first: a failure here is a blocker)

Each check runs on the production build with real input: keys, clicks and taps, never `act` or
injected state for the input itself. The tool is one steps file run with
`pixelriver playtest script <steps.json> --prod --sizes auto --audio-coverage` (the production build, no
kit, wall-time input; the recipe "Behaviour checks on the production build" in
references/playtest-kit.md §6), plus the lead's `pixelriver playtest .` (check 8). `--sizes auto` is desktop plus the phone
size `orientation` in `pixelriver/project.json` names: `phone-landscape` (landscape), `phone-portrait`
(portrait), both (any); on a landscape game a phone-portrait run only confirms the rotate card
shows, never input behind it. A game made from the phaser, three or canvas starter has
`pixelriver/audit/behaviour.json` (title, settings with a reload, a dev URL override, `blur` with Enter and
Space on the title and on pause, pause and resume, pad steps, and the controller menu checks: `blur`
then pad A on a highlighted row, a slider after a blur, a held direction, a reconnect); run it first
and add the game's end screens and modes. Its pad is an emulated standard pad: it proves the game's
pad code, never a real controller. Its last run plays with held keys and the game's action; the game's own round
goes there, played the same way. Then the touch controls: `pixelriver playtest script pixelriver/audit/touch.json --prod` (it
carries its own sizes; `pixelriver audit ready` lists it while no run of the current code passed). Only to reach a late segment, a `--preview` run may `inject` a setup
scenario first.

1. **URL values.** Every URL-parameter read is dev-only (`if (import.meta.env.DEV) { … }` or after
   `if (!import.meta.env.DEV) return …`), and nothing user-controlled goes into `innerHTML`:
   `pixelriver ship-check` is clean (no kit, and no "pixelriver" in `dist/` but the credit, and no `template-defaults` error: the
   starter's favicon, theme-color and grey page background are replaced; confirm it on purpose),
   the auditor reads each remaining URL read and HTML write it lists, and a
   `{"goto": {"query": {…}}}` step with a dev override (`level=99`) changes nothing on the
   production build (its screenshot shows the title).
2. **Every sound plays, at sane levels.** Each shipped audio file starts at least once in a
   real-input run, music included, and music starts after the first gesture. Evidence: the report's
   `audioCoverage` (`neverStarted` empty; a file only some runs reach may be covered by a second
   script) and `audio.music.startedAfterFirstInput: true`, plus the game's per-name counter
   (`sfxPlayed`) where it has one. `pixelriver audio coverage --write` merges the runs into
   `tech/verification.md` `## Audio coverage`: cite that block. List any file that never played.
   Music made in code has no file: the report reads the game's `<html data-music>` (`playing`;
   `ducked` or `paused` is a pause; `stopped` an end such as game over; the starters'
   `core/audio.ts` sets it). A game without that signal: `state game.music` (or its own music
   state) in a `--preview` run, before and after a pause, is the evidence. The levels:
   `pixelriver audio levels` (by default the game's `public/` and `src/`, the files the build ships)
   flags no file: no true peak above -1 dBTP (clipping), music within -16 ± 2 LUFS, variants of one
   sound within 4 LU, no silent file. A flagged file fails the check until its trim lands; only a
   flagged file blocks. A game that ships no audio file ("no audio files ship") has no file levels:
   its code-made audio is judged by the `data-music` and sfx evidence above, every name in
   `window.__gameSounds` started on the current source (`pixelriver audio coverage` leads with them and
   fails on one never played, or played only by builds older than the current source or by dev runs
   before the last game change: read its "on the current source" count, never the all-history union),
   and no real-time run on the current source has a mix peak over -1 dBFS (the command reads them all;
   kit runs and older builds are left out). Without ffmpeg (the
   command says it is not installed) the levels are not measured: install ffmpeg (`pixelriver services
   status` then reads it ready) and re-run, or record a known gap; never a blocker. A file ffmpeg
   cannot read ("not measured") is checked with `ffprobe -hide_banner <file>`.
3. **Settings survive a reload.** Change volume, mute and every toggle with real input, then
   `{"storage": true}`, `"reload"`, `{"storage": true}` and a screenshot: the values and the
   settings screen read back the same.
4. **Music resumes** after pause (pause and resume in the script: `audio.music.resumedAfterPause:
   true`, no audio warnings), and after the tab is hidden and shown again.
5. **One input, one action.** `"blur"`, then one `{"keys": ["Enter"]}` (and Space, and a `tap` on
   phone) on the title, on pause and on game over, with a screenshot after each: each does exactly
   one thing. A game made from a PixelRiver template keeps `pixelriver/scenarios/one-press-one-action.json`
   green too.
6. **A full run.** Play from Start to an ending with real input (`click`/`tap` the real buttons; a
   click that lands on another element fails the step), on desktop and on the phone size of the
   recorded orientation: no softlock, crash, console error, page error or failed request
   (`failedRequests` in report.json), and every mode behind the menu starts and ends. Real input plays
   the game: held movement keys (`{"keys": {"down": ["ArrowRight"], "frames": 60}}`) and the game's
   actions (a dash, a jump, a shot) between short waits. A round of waits after Start leaves the
   player idle: it is no full run. A game with touch controls also passes its touch path at the phone
   size (`pixelriver/audit/touch.json`: the stick or d-pad, the action button, pause and resume). Under a time
   budget (`--prod` input runs on wall time, so a 5-minute game is 5 minutes per size): the `--prod`
   opening at both sizes (title, Start, about a minute of play with held keys: the behaviour script) plus one
   `--preview` run on desktop that injects the last segment's setup scenario and plays it to the
   ending with real keys.
7. **Asked for and the hook.** Each `design/scope.md` `## Asked for` item and the
   `## Signature hook` are visible in the main mode of the running game, read literally. The
   player-facing items of the first request or a later request handed to the auditor count too;
   an item is changed or dropped only by the user's own words there (a later request replaces what
   it says it replaces), never by a wiki page the builder wrote. Process instructions in them
   (sourcing mode, reviewer, stop rules) are checked by their own evidence, not by visibility in
   the game. A list of methods, tools or services given for sourcing ("OpenAI vs code-drawn vs
   3D-rendered sprites") is a means to the look: check 12 judges it, never by a count of methods or
   services tried. Pictures the owner asked for (a showcase, store shots) are compared with a capture
   of the audited commit: one that shows an older build fails (lint `evidence-picture-stale` names a
   committed one older than the game's last change).
8. **Ship checks.** The lead's `pixelriver playtest . --sizes auto` of the audited commit passes (the
   auditor reads its report and screenshots, which `pixelriver audit ready` names, and runs one itself
   only when none of that commit was handed over; a non-web engine: its own production
   build runs and a capture shows the game, as the build log says): its asset and animation
   warnings (a missing frame, texture or file) fail the check, other warnings are reported, and its
   `gpu check` (when it ran) is not FAILED. The behaviour script's `credits` screenshot shows the PixelRiver badge under Tools
   on the credits page, and `pixelriver ship-check --finishing` has no `credit-missing` error (or `ship.credit` records a license
   exception in the owner's words: a project with no screens of its own, or written terms from Pixel River Inc.; any
   other reason fails). A
   pixel-art game (`traits` has `pixel-art`) needs a whole-number pixel scale at every size (CSS
   width x DPR / canvas backing width; the report's crispness check): a scale such as 1.6 fails
   the audit. `pixelriver scan` has no hit; `pixelriver services licenses` has no blocker and no shipped media
   without provenance; no row of `pixelriver audit receipts` is `receipt damaged`, `run open`, `record owed` or
   `changed`, or has `setAsideAfter`. A WebGL
   game, or any game with a hitch report: read loading and hitches from the critic packet's hitch block (its brief's `Hitches` line, from `pixelriver perf hitch`) or the newest
   hitch report, never from code: red or stale fails; for a WebGL game none fails unless the log has a
   `--skip-hitch` reason (no GPU).

## Record checks (second)

Checks 8, 10 and 12 read the record, never a page about it: `pixelriver audit receipts --json` on the audited commit
(read-only; it reads the committed receipts in `pixelriver/receipts/`, so it answers on a clone). One row per shipped
file with a provenance record or a receipt: `path`, `generated`, `match`, `run`, `recipe` (`id`, `revision`,
`preset`, `aspect`), `approval` (`by`: `person`, `stand-in` or `agent`, its `rule`; `approves`: `this file` or `an
earlier link`) and `steps` (each step's provider, capability and licence). By `match`:
- `result` (the file its recipe run shipped) and `derived` (made from that result by recorded steps, its `chain`):
  pass;
- `receipt damaged` (its run's log or header does not verify: no approval is shown), `run open`, `record owed` and
  `changed`: fail check 8 (`pixelriver audit ready` lists each with its fix), and so does a row with
  `setAsideAfter` (the person set its result aside after approving it);
- `by hand` (a one-step command, or a record from `provenance add` or `provenance derive`), `no receipt` (made before
  receipts) and `not on this machine` (its receipt is neither here nor committed): listed as such, never a fail by
  itself (check 12 still holds an aspect's files to the recipe its Decision names);
- an approval `by` `stand-in`: listed in the record as not judged by the owner (Record), never a fail.

9. **Evidence.** For every ticked item in `pixelriver/wiki/plan.md`, `polish/juice.md` and the
   `design/progression.md` gameplay checklist: the cited files exist (`pixelriver wiki lint --finishing`
   reports evidence-missing), the auditor opens each cited screenshot, and it shows the claimed
   effect (not a neighbouring one). Spot-check at least 10 items, every one about a visible effect.
   Then the scenario gate's event captures (`.pixelriver/scenarios/latest/`: penalties, combos, banners;
   the critic packet's `sheets/scenario-events.png`), judged against `pixelriver-polish`
   references/catalog.md §14 HUD and §18 Layout: a callout under a HUD panel or another callout,
   clipped text or a wrong value (a "-300" cut to "-30", a "-0") is a fail. A DOM overlay lingering
   in a kit-stepped capture is a capture artifact unless a real-input capture shows it too.
   The words in those captures and on the title and end screens, against `pixelriver-polish`
   references/catalog.md §22 Words: placeholder or starter text a player can reach ("TODO", a name
   in brackets or braces, "restyle me") is a fail; two names for one thing, or a game-over screen
   that does not say what ended the run, is reported. And the evidence is of the game a player
   gets: report `pixelriver ship-check`'s `automation-branch` warnings (game code outside the kit
   and outside dev-only code that reads `navigator.webdriver`, the renderer string or the kit's
   global to change behaviour) and its `kit-edited` warnings, and list every `ship.*` waiver with
   its reason from the waiver list it ends with. Only waivers that silence an
   error are counted (`ship.urlParams`, `ship.urlDependency`, `ship.templateColors`, `ship.credit`, each
   `ship.words.<rule>` waiver that answers an error, all
   `ship.inputCoverage.*` keys together as one); `Wiki-unchanged:` and `No-learnings:` commit
   trailers are listed, not counted. More than five counted is a known gap for the final report,
   never a blocker (`pixelriver-verify` references/playtest.md §9).
10. **Asset pages.** Every `pixelriver/project.json` aspect and every shipped generated file has an
    `assets/` page with real Files, Source, Prompt or recipe, License and Integration (the
    integration names the file and function that uses it, and a capture shows it). The line under each file of the
    page's files block (recipe, revision, run, who approved, the match) is written by `pixelriver wiki sync` from that
    file's row of `pixelriver audit receipts --json`: compare each with the row, never take the page on trust. A line
    that differs from its row fails, with the fix `pixelriver wiki sync`; so does a recipe-made file's Source or Prompt
    or recipe that names another recipe or retypes another prompt, with the fix "See the files block: written from the
    receipts." in their place.
11. **Critic log and difficulty.** `polish/juice.md` `## Critic pass` follows the rules of
    references/critic-round.md: all 13 dimensions scored 0-10 in the last round, mandatory-first
    items, addressed or not per flaw, and every dimension whose latest score is below the bar raised
    by another round or under Could not raise (under a budget, the row cites the budget once no
    round fits), as is anything below 7 in its last two rounds. The fun pass's top item was built
    (under a budget: built, or a known gap). `design/progression.md` `## Difficulty curve`: every
    band has a measured clumsy-bot outcome from several seeds, inside its target (under a budget, a
    band outside after its tuning passes is a known gap with its numbers); the auditor re-runs one
    band's sweep and gets a number close to the recorded one.
12. **Look** (every game with art). `art/direction.md`
    `## Look breakdown` has a `### <aspect>` per art aspect (the visual `pixelriver/project.json` aspects
    and the asset families the game ships) with Look, Methods, Decision, Winner and Still differs,
    as `pixelriver-target-art` references/matching-the-look.md says. It is thin, and fails, when one of
    the five lines is missing, Look names no deciding feature, Methods gives no why for a method, or
    Still differs is empty or pending. The auditor checks that it is true:
    - a bake-off Decision has in-game captures and a blind review (`pixelriver bakeoff show <aspect>`, or
      `decisions/<date>-<aspect>-source.md`);
    - a clear-fit or `decide` Decision: an in-game capture beside the target frame
      (`pixelriver compare <capture> <target>`) reaches the deciding features, or Still differs says
      honestly that it does not;
    - a Decision that names a recipe, or `pixelriver/project.json` `aspects.<aspect>.recipe` (a bake-off pick writes
      it): each shipped file of the aspect (its rows of `pixelriver audit receipts --json` with that `recipe.aspect`,
      and the game paths its asset page lists, not the run's takes under `.pixelriver/`) has that recipe's id as its row's `recipe.id`. A file made another way
      (another recipe, by hand, before receipts) fails, with the fix in the honest-record paragraph below;
    - `git log -- pixelriver/wiki/art/direction.md` against the aspect's first shipped file: the same
      commit counts as first; it fails only when the breakdown's first commit is later than the
      aspect's first shipped file and the Decision does not say so.

    `## Target match`: every game change was re-measured after it landed (`pixelriver compare` on the
    `desktop-browser` capture, the one the critic packet's `compare/` measures; a phone capture
    only when compared by hand), on the gradeable axes, scale included (player and key objects as
    a share of the frame). A gap still above about 30% on density or composition (the 3x3
    regions the compare flags) is an open item or a known gap the user accepted in their own words,
    never a note. Flat shapes with no counterpart in the target (hard bands or quads used as light or fog)
    are gaps too; additive bands the target also has are not. With no target frame in `art/targets/`, the
    section's "n/a: no target frame" passes it.

    **With Game Targets** (`pixelriver/targets/game-targets.json` has a lock), the target checks replace
    `## Target match`: `pixelriver targets check` is complete (every accepted target scored, no finding
    still proposed, and the aim met or a decision recorded after the latest pass), the scores came
    from a fresh scorer (`--by` names one that is not the builder) with typed evidence and a gap
    line below 10, and every accepted target has a task or a deferral reason (lint
    `target-untasked`). The auditor re-checks three of the lowest-scoring important targets against
    their evidence (one `pixelriver compare` re-run for a state-frame target) and records the weighted
    score, the aim and any decision. A recorded stop leaves its remaining gaps as known gaps. `## Target match`
    then only links to /targets/game-targets.md.

    An aspect whose assets were made before its breakdown passes with an honest record: the method
    used and why, the methods not weighed then, Still differs, and work inside the method; its
    Decision says it was recorded after the assets were made, and the final report lists that as a
    process miss. Never fail any
    aspect for methods not tried: the fix for a fail is the honest record, plus work inside the
    chosen method where the art falls short of the target, never new candidates after the build.
    Audio aspects are judged the same way against `audio/direction.md` (the sound to match, the
    method used and why, any bake-off; the aspect's decision page or its asset page's Source also
    counts as the record), never by a count.
13. **Wiki.** `pixelriver wiki lint --finishing` has 0 errors; `generated.at` times are real (no
    future-datetime warning). List every `code-path-missing` and `tuning-drift` finding in the
    record (page:line, the wiki's value and the code's): at Finishing they are errors, so each is
    fixed before "Result: pass". Then compare `design/controls.md` with the code, which lint cannot:
    the devices its description and Input map name (every one the code handles: keyboard, gamepad,
    touch), each claim about when the touch controls show or hide (the code's own event: a
    `pointerup`, not a key press it does not listen for), and the gamepad API it names
    (`navigator.getGamepads()` or the engine's plugin, as the code calls it). A false claim fails.
14. **Correctness review.** A review covers the game files up to the audited commit (`pixelriver review
    status`: no game file changed since the last covered review), and every kept or unverified
    finding is closed: fixed with a regression scenario (`pixelriver review log --round <n> --fixed <id>
    --scenario <name>`; held input uses hold steps, `{"pointer": {"down": "#sel"}}` until
    `{"pointer": "up"}`, `{"pad": {"hold": ["rb"], "frames": 30}}`), or closed honestly without
    one: `--fixed <id> --unscriptable "<why>" --evidence <file:line>` (fixed in code, no scenario
    can drive it) or `--fixed <id> --not-a-defect "<measured evidence>"`. Rows that read fixed,
    fixed (unscriptable) or not a defect count as closed, as `pixelriver review status` counts them. A
    kept or unverified finding with neither is a blocker, never a known gap (the Finishing task
    "Correctness review" and lint's review-open hold done for it). Game files changed since the last
    covered review get a review, or go on the `Known gaps:` line. Once the budget's reviews are spent
    (`pixelriver review status` says the review cap is reached; under 2 hours one review, so its own
    fixes always come after it), those files are a known gap by design: check 14 passes with them
    named on the `Known gaps:` line, while no kept or unverified finding is open.
15. **The editor.** A game with the playtest kit is built with the PixelRiver Editor (references/pixelriver-editor.md),
    so the owner tunes and places things in the play window's Tweaks tab and Play | Edit; a game without the kit
    ("playtest kit: n/a", such as the Babylon starter) is n/a. `pixelriver editor` prints what the game declares.
    A game that declares nothing at all (no knobs, entity types, readouts or labelled test actions: the owner's
    Tweaks tab is empty) fails as a blocker, as a missing mode would: `pixelriver audit ready` lists it before the
    audit starts (an onboarded game's is a record failure). The rest are partial gaps, record failures fixed before
    done (lint makes each an error at Finishing): the auditor confirms that every feel row of `design/feel.md`
    (`## Tuning`) and `design/controls.md` is a knob in `defineKnobs`, read where it is used (`pixelriver wiki lint
    --finishing` has no `feel-not-knob` finding; a row that says "not a knob: <why>" is answered); each kind of thing
    the game places (enemies, crates, pickups, platforms) is an entity type with its items (no `editor-no-types` or
    `editor-items-missing` finding, or `entity types: n/a: <why>` on `tech/verification.md`); the numbers worth
    watching are readouts and the test actions carry a label (Live buttons); and a committed scenario with `"editor"`
    steps (a knob set, an entity moved or added, an item run) passes in the scenario gate.

## What blocks, and when the audit stops

- **Blockers:** a crash, a softlock, a broken mode, a missing asked-for feature, any failed
  behaviour or security check (1-8, a pixel-art scale that is not whole and flagged audio levels
  among them), or an open finding under check 14: it blocks done, and the done-audit workflow marks it a blocker as it
  does checks 1-8. So does a game with the playtest kit that declares nothing to the PixelRiver Editor (check 15). Fix each, then re-audit only that fix and the checks it
  touches, with 1 fresh auditor (`/pixelriver:done-audit` with `{"recheck": "<the fix>",
  "checks": [<numbers>], "round": <k>}`, k the re-audit's number, 1 for the first, and `"game"` as
  above; its notes go to
  `.pixelriver/audit/reaudit-<commit>.md`). A blocker always blocks, however many re-audits ran.
- **Record failures (9-13, check 14's unreviewed files and check 15's partial gaps):** fix them (re-capture,
  re-cite, fill the page, turn a constant into a knob; most are a lint error away). They never call for another audit. Under a time budget,
  fix one if it is quick; otherwise record it as a known gap: they never block done.
- **Re-audits:** at most `auditReruns` (`pixelriver budget`: 1 under a budget, else 2), each scoped to a
  fixed blocker. Smaller findings in a re-audit are fixed if quick or become known gaps.
- **At the budget's end with a blocker still open:** revert the change that caused it (back to the
  last commit where that mode worked), or cut the broken mode to `design/scope.md` `## Out` so the
  main mode ships whole; record it under `Known gaps:` and in the final note. Never ship a softlock
  or crash in the main mode.

## Record

Under `pixelriver/wiki/tech/verification.md` `## Done audit`, write:
- the date, and who ran it;
- each check with its result, citing what it ran (the `report.json` path, `scenario:<name>`, the
  `## Audio coverage` block, the `pixelriver audio levels` result), and under check 13 every
  `code-path-missing` and `tuning-drift` finding (page:line, the wiki's value and the code's);
- `Audited commit: <sha>`, the audited commit (once the project says done, lint warns when
  src/, public/ or index.html changed after it: `done-audit-stale`; a re-audit of a fix records
  the new commit);
- a gamepad line, worded as tested: `Gamepad: emulated standard pad (behaviour script, pad-menu-*
  scenarios); real controller: not tested`, or `real controller: tested (device:<what was pressed>)`
  only when that `device:` evidence exists; the final report repeats it;
- `Approved by a stand-in, not judged by the owner: <files>`, when a row of `pixelriver audit receipts` has an
  approval `by` `stand-in` (the workflow's record has the line; `pixelriver wiki note final` repeats it beside the
  core loop), as the core-loop stand-in is reported;
- `Known gaps: …` for what was recorded instead of fixed;
- the last line, "Result: pass" (or "Result: fail" and what blocks).

Keep the gaps on their own line, never "Result: pass with …": lint reads only the last "Result:"
line, and refuses a project that says done (`pixelriver/project.json` stage or `game.md` Current
status) unless it is "Result: pass".

The auditor's notes are its own: its lines end with its `Elapsed:` line. Yours (the short-form record checks,
the mechanical ones, a check you ran again) go below that line, each marked "(lead)" (`- 9 Evidence (lead): fail —
…`); never edit the auditor's lines or its "Result:" line: your overall result goes in `tech/verification.md`. When
the auditor stops, PixelRiver keeps a copy of its notes (`.pixelriver/audit/at-stop.jsonl`), and with that copy any
line not in it is yours, wherever it sits: an auditor's line rewritten in place reads as your line.
`pixelriver wiki note final` lists who ran each audit run and quotes the auditor's own result line. With a gamepad
in `design/controls.md`'s Input map, lint `done-audit-gamepad` errors at done until the Gamepad line says whether a
real controller was tested.

Then record how the audit ran: `pixelriver critic record --audit --mode workflow --agents <n>` (run the
workflow result's `recordCommand` as it is), or `--mode subagents|single --agents <n> --fallback
"<why not a workflow>"`; a re-audit adds `--round <k> --checks <its numbers>`. `pixelriver status` and the
final report show it. It reads the auditors' notes: a check the audit owes (all 15; a re-audit's
`--checks`) whose last line is not pass, fail or n/a, or that has no line, records the audit as
incomplete, and a "Result: pass" with such a check is refused. So is a "Result: pass" over an auditor's fail that a
later line of yours passes: a record check (9-15) until the `Known gaps:` line names it ("check 9: …") or your line
cites a capture or run report made after the auditor stopped; a blocker (1-8, a 14 with a finding open, a 15 for a game
that declares nothing to the editor) always, as its fix gets a fresh auditor's re-audit, recorded with `--round <k>`.
Recorded with another Result line, such a fail stays in the record (`overridden`), and lint `done-audit-overridden`
errors at Finishing while `tech/verification.md` says "Result: pass", until a later record clears it.

Idea adapted from tasteskill (MIT) by Leonxlnx.
