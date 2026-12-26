# Commits, owed runs and the owner's changes

`pixelriver guide commits --section "<heading>"` prints one part.

## Commits

Commit after each step you proved: work left uncommitted for hours is lost to one bad edit or a second session, and
session start names it (`unsaved work: …`) once the last commit is two hours old.

**Never commit over a FAIL.** Fix the game; change a scenario only when the design changed on purpose, never to get
green.

- **Between milestone closes:** `pixelriver scenario run --quick --commit -m "<msg>"` runs what the change reaches plus the
  smoke set, one size each, within 90 s; the rest is owed.
- **At a milestone close and at Finishing:** `pixelriver scenario run --all --commit -m "<msg>"`, every scenario on a
  fresh seeded game, in the background where the host can.
- **Wiki pages only:** `pixelriver scenario run --changed --commit -m "<msg>"`.
- **A game on an n/a path** (no kit) commits on its `pixelriver playtest` evidence.

Each commits what is staged, only when green. Do not pipe a gate into `git commit`: the pipe's exit code hides a FAIL.
Start no second gate beside one that runs, except a quick run: it stops an owed run or your own older quick run.

**A busy PC.** A scenario that runs out of time runs again alone, with twice the time. Late again while other programs keep
the PC busy, it is not proven and not wrong: `--commit` then commits a checkpoint that names it (exit 3, a `Not-proven:`
trailer) and keeps it owed. After three such runs the others count as not proven too. One whose page answers nothing, or
that is late on a quiet PC, refuses the commit: fix the game. An `M<n>` commit and every commit at Finishing need it
proven: run it when the PC is quiet.
A wrong result refuses every commit. An `[environment]` SKIP (no Chromium, port taken) may be committed by hand with
`gate skipped: <reason>` in the message and is fixed by the milestone close.

**Less testing on the owner's word.** When the owner asks for less ("a smoke test is fine"), use `--quick` at a close
too. At stage finishing `--quick` runs everything once the game changed, so name the smoke scenarios there:
`pixelriver scenario run <name> <name> --commit -m "<msg>"`. The final report says what was not run. It is their choice,
never yours, and it lifts no key, license or spending check.

**The wiki** only warns at a commit: a page that owns a staged file and did not change since the last `M<n>` commit, an
empty `learnings.md` from M2 on, a feel row whose number the code no longer has (with the one-line fix). Update what became
untrue and stage it, else say why it holds: `--wiki-unchanged "<page|all>: <why>"`, `--no-learnings "<why>"`. One thing is
refused: a commit from M2 on while a family that needs generated art has not started
(`pixelriver guide art-trial --section "8. Count the assets"`).

**Ticks.** A gate commit that is not `--quick` ticks an open milestone task whose accept asks only that `scenario:<name>`
passes, or that has no accept and is a passing scenario's `proves` word for word. An accept that asks for more stays open,
with a note: check it, then tick it. A tick leaves `plan.md` changed: stage it next.

**What to stage.** A game you ran git init for: `git add -A`, message `M<n>: <player-facing outcome>`. Another project:
commit only if it uses git, and only your files (`git add <paths>`), never the user's other work. No git identity: skip
the commit and say so; never change git config.

## Pay what is owed

Start `pixelriver scenario run --changed` in the background when the quick check or the status
line says it is due, or when the owner pauses. Owed is every scenario not green on the current inputs, failures
and time-outs included, and all of them before the first green `--all`, so it can be due with no quick commit
(`gate-preempted`: a quick run stopped it; start it again later).

## Size every change the owner asks for

The quick check says which it found and why; `--as tune|change` overrides.

- **Tune** (only values: a knob, a constant's literal, a colour, a timing, a volume): show it first. Edit, tell the owner
  "Done: <what> <old> → <new>. Reload to try it; checks are running and I'll tell you if anything breaks.", run the
  quick check in the background, and speak again only if it fails: "Heads up: <the change> broke <what> (<scenario>).
  Fixing it now." File it without a plan task: `pixelriver wiki request --at "<time>" --tune "<what> <old> → <new>"`.
- **Change** (new or changed logic): the quick check first, then tell the owner to reload.
- **Wide** (root config, dependencies, build setup, a module added, deleted, renamed or moved under src/, the playtest
  kit, more than 12 changed files, anything at Finishing): the full gate first, then show it. Before Finishing `--quick`
  refuses it (`quick-wide`).

Words match the state: a change only shown is never called checked (verify.md). Tweaks in a row ("higher", "too much"):
show each; a newer quick run replaces the older, so only the state the owner keeps is checked and committed. A tune that
arrives while a full gate runs is shown at once; its quick check waits (until then `--quick` exits 1 with `gate-running`).
