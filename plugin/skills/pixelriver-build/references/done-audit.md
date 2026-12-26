# Done audit (Finishing 7)

The agent that built the game is the worst judge of whether it is done. So done ends with one fresh agent that did not
build it: it plays and breaks the production build, and grades no paperwork. Records are `pixelriver wiki lint` warnings,
and none of them holds up done.

1. Stage finishing, everything committed, no new features from here on.
2. Run the long runs yourself until `pixelriver audit ready` says ready.
3. `/pixelriver:done-audit` where workflows are allowed, else one `pixelriver:auditor` agent (Codex: a fresh
   `spawn_agent` with `fork_turns="none"`).
4. Fix each blocker and give the fix one fresh auditor. Record, then `stage=done`.

## Before the auditor starts (you)

On the audited commit, one at a time, never beside another browser run, so the auditor's time goes to judging:
- `pixelriver playtest . --sizes auto` (the run of Finishing 3 stands while no game file changed since);
- `pixelriver playtest script pixelriver/audit/behaviour.json --prod --sizes auto --audio-coverage`, with the game's own round,
  end screens and modes added and played with held keys and its actions, never a round of waits;
- with touch controls, `pixelriver playtest script pixelriver/audit/touch.json --prod` (a game without them deletes the file);
- a WebGL game, or one with a hitch report: `pixelriver perf hitch`, until it is green (a red one is never a known gap);
- `pixelriver audio coverage --write`;
- `pixelriver audit ready`, until it says ready: it names each blocker PixelRiver already knows and its fix. Lint
  `audit-control-missing` names a script step that taps a control the game no longer shows: fix the script.

Give the auditor the game folder, the audited commit, its minutes (`agentMinutes`), the paths of the runs `audit ready`
names, `pixelriver review status` and `pixelriver/sources/brief.md` (the owner's requests, word for word). The workflow reads
all of that itself: args `{"commit": "<sha>"}`, plus `"game"` when the session's folder is another, `"reports"` for other
runs, and `"despite": "<why>"` for a blocker that cannot be fixed here (no graphics card for the hitch check).
Meanwhile do only what does not change the game.

## The checks

Each runs on the production build with real input (keys, clicks, taps; never `act` or injected state for the input). A
run handed over counts when it started after the last change to `index.html`, `src/` or `public/`; for the rest run
`pixelriver playtest script <steps.json> --prod --sizes auto` yourself (references/playtest-kit.md §6). A `--preview` run may
`inject` a setup only to reach a late segment.

1. **URL values.** Every URL parameter read is dev-only (`import.meta.env.DEV`) and nothing user-controlled reaches
   `innerHTML`: `pixelriver ship-check` is clean, read each URL read and HTML write it lists, and a
   `{"goto": {"query": {"level": "99"}}}` step changes nothing on the production build.
2. **Every sound plays, at sane levels.** Each shipped file starts in a real-input run, music after the first gesture
   (`audioCoverage.neverStarted` empty, or `tech/verification.md` `## Audio coverage`), and `pixelriver audio levels` flags
   no file. Sound made in code has no files: every declared name started on the current source, and no mix peak flag.
   Without ffmpeg the levels are a known gap.
3. **Settings survive a reload.** Change volume, mute and every toggle, then `{"storage": true}`, `"reload"`,
   `{"storage": true}` and a screenshot: the values read back the same.
4. **Music resumes** after pause (`audio.music.resumedAfterPause: true`) and after the tab was hidden and shown.
5. **One input, one action.** `"blur"`, then one Enter (and Space, and a `tap` on phone) on the title, on pause and on
   game over, a screenshot after each: each does exactly one thing.
6. **A full run.** From Start to an ending on desktop and on the phone size of `orientation`, with held keys and the
   game's actions: no softlock, crash, console error, page error or failed request, and every mode behind the menu starts
   and ends. A player who only waits proves nothing, unless the script's `"idle"` field gives a reason that fits the
   game. Touch controls pass their own path (`touch.json`). Look at each screen you pass: starter or placeholder text,
   words cut short, a wrong value or a callout under the HUD fails. Under a time budget: the opening at both sizes,
   plus one desktop `--preview` run that injects the last segment and plays it to the ending.
7. **Asked for and the hook.** Every `design/scope.md` `## Asked for` item, every player-facing item of
   `pixelriver/sources/brief.md` and the `## Signature hook` show in the main mode, read literally. Only the owner's own
   words change or drop an item. A picture the owner asked for (a showcase, a store shot) shows this build.
8. **Ship checks.** `pixelriver playtest . --sizes auto` passed with no missing frame, texture or file and no failed
   `gpu check`; pixel art has a whole-number pixel scale at every size; the hitch report is green and current;
   `pixelriver scan` has no hit; the credits screen shows the PixelRiver badge and `pixelriver ship-check --finishing` has no
   `credit-missing` error (`ship.credit` holds a license exception only in the owner's words).
9. **Ticks.** About ten ticked items of `plan.md`, `polish/juice.md` and the gameplay checklist, each about something a
   player sees, the last critic round's "Changes built" first. Open the cited capture or take one: it shows the claimed
   effect, not a neighbouring one, on this build. A look item rests on a picture or a scorer's check, never on
   `pixelriver compare` numbers.
14. **Correctness review.** `pixelriver review status` counts no kept or unverified finding open: each is fixed with a
    regression scenario, or closed as unscriptable or not a defect. Do not repeat the review. Game files changed since
    the last covered review get one, or go on the `Known gaps:` line once the review cap is reached.
16. **Asset licenses.** `pixelriver services licenses` has no blocker and no shipped file without provenance; no row of
    `pixelriver audit receipts` is `receipt damaged`, `run open`, `record owed`, `changed` or set aside after approval.
    `by hand`, `no receipt` and `not on this machine` are no fail. Note what a stand-in approved.

(10 to 13 and 15 were the asset pages, the critic log, the look record, the wiki and the editor: lint warnings now.)

## What blocks, and when the audit stops

- **Blockers:** any failed check 1-8 or 16, and an open finding under 14. A crash, a softlock, a broken mode or a missing
  asked-for item is one of them. Fix it, then one fresh auditor on that fix and the checks it touches:
  `{"recheck": "<the fix>", "checks": [<numbers>], "round": <k>}`. A blocker always blocks, however many re-audits ran.
- **A failed 9, or unreviewed files under 14:** fix it, or name it on the `Known gaps:` line. No re-audit.
- **Not reached:** every check needs a line, 1-8 and 16 one of an auditor's. Those without one go to one more fresh
  auditor (its notes: `.pixelriver/audit/notes-2.md`); until then the audit is incomplete, never a pass.
- **Re-audits:** at most `auditReruns` (`pixelriver budget`). At the budget's end with a blocker open, take back the change
  that caused it or cut the broken mode to `design/scope.md` `## Out`. Never ship a softlock or crash in the main mode.

## Record

The auditor's lines in `.pixelriver/audit/notes.md` are its own: never edit them. Yours go below its `Elapsed:` line, each
marked `(lead)`. A fail of 1-8, 16 or an open 14, whoever wrote it, stands until a fresh auditor passes the fix, and
`pixelriver critic record --audit` refuses a "Result: pass" over it. On a host with no SubagentStop hook (Codex, Copilot)
run `pixelriver agent done <auditor>` when it hands back.

Under `pixelriver/wiki/tech/verification.md` `## Done audit` write the date and who ran it, each check with its result and
what it ran, then these lines:

- `Audited commit: <sha>`;
- `Gamepad: emulated standard pad (behaviour script); real controller: not tested`, or `real controller: tested
  (device:<what was pressed>)` only with that evidence;
- `Approved by a stand-in, not judged by the owner: <files>`, when `pixelriver audit receipts` shows such an approval;
- `Known gaps: …` for what was recorded instead of fixed;
- last, `Result: pass` or `Result: fail (<what blocks>)`. Gaps go on their own line, never "pass with …".

Then `pixelriver critic record --audit --mode workflow --agents <n>` (the workflow's `recordCommand` as it is), or
`--mode subagents|single --agents <n> --fallback "<why not a workflow>"`; a re-audit adds `--round <k> --checks <numbers>`.

`stage=done` is refused until that record is there, covers 1-8 and 16, holds no fail that blocks and is as new as the
game: after a fix under 9 record again. Only the owner's own words finish without it. With nobody to ask and no way to
pass, leave the stage at finishing and name what is missing under `Known gaps:`; `pixelriver wiki note final` then says
"Not done yet" and why.

Idea adapted from tasteskill (MIT) by Leonxlnx.
