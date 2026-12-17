# Commits, owed runs and the owner's changes

The build skill keeps the two gate commands and one line for each part. Read `## Commits` before your first commit of
a session, `## Pay what is owed` when a run is owed, and `## Size every change the owner asks for` when the owner asks
for a change (`pixelriver guide commits --section "<heading>"` prints one part).

## Commits

Commit after each step you checked (a task ticked, a gate green): work left uncommitted for hours is lost to one bad
edit or a second session, and session start names it (`unsaved work: …`) once the last commit is two hours old.

Where the kit applies, a scenario gate passes first (fix the game; change
a scenario only when the design changed on purpose, never to get green; wiki-only commits run
`--changed` alone); a
game on an n/a path commits on its `pixelriver playtest` evidence instead. **Never commit over a FAIL.**
Mid-milestone, commit through the quick gate: `pixelriver scenario run --quick --commit -m "<msg>"` (what the change
reaches plus the smoke set, one size each, within 90 s; the rest is owed). At milestone close and Finishing, commit
through the full gate: `pixelriver scenario run --all --commit -m "<msg>"`. Each commits what is staged only when
green (never `… | tail && git commit`, which commits over a FAIL). Run gates in the background where the host
can; never start a second, except a quick run: it pre-empts an owed run or your own older quick run. The full gate runs every committed scenario on a fresh seeded
game.
Environment skips: an `[environment]` SKIP (no Chromium, port taken) may commit with `gate skipped: <reason>` in its
message, fixed by the milestone close. The gate also holds the
wiki: a page owning a staged file unchanged since the last `M<n>` commit, and an empty
`learnings.md` from M2 on, warn while building and refuse at Finishing. Update and stage it; only
when nothing became untrue pass `--wiki-unchanged "<page|all>: <why>"` (`--no-learnings "<why>"`). A game you ran git init for:
`git add -A`, message `M<n>: <player-facing outcome>`. Another project: commit only if it uses git,
and only your files (`git add <paths>`), never the user's other work. No git identity: skip the
commit, say so; never change git config.

## Pay what is owed

Start `pixelriver scenario run --changed` in the background when the quick check or the status
line says it is due, or when the owner pauses. Owed is every scenario not green on the current inputs, failures
included, and all of them before the first green `--all`, so it can be due with no quick commit (`gate-preempted`: run
it again later).

## Size every change the owner asks for

The quick check says which it found and why; `--as tune|change` overrides.

- **Tune** (only values: a knob, a constant's literal, a colour, a timing, a volume): show first (at Finishing the full
  gate runs first, as for **Wide**). Edit, tell the owner
  "Done: <what> <old> → <new>. Reload to try it; checks are running and I'll tell you if anything breaks.", run the
  quick check in the background (no background tool: in the foreground) and speak again only if it fails: "Heads up:
  <the change> broke <what> (<scenario>). Fixing it now." File it (no plan task):
  `pixelriver wiki request --at "<time>" --tune "<what> <old> → <new>"`.
- **Change** (new or changed logic): the quick check first, then tell the owner to reload.
- **Wide** (root config, dependencies, build setup, a module added, deleted, renamed or moved under src/, the playtest
  kit, more than 12 changed files, anything at Finishing): the full gate first, then show it (before Finishing `--quick` refuses it: `quick-wide`; at Finishing it runs as `--changed`).

Words match the state: never "checked" for a state only shown (verify.md). Tweaks in a row ("higher", "too much"): show
each; a newer quick run supersedes the older, so only the state the owner keeps is checked and committed. A tune that
arrives while a milestone gate runs is shown first; its quick check runs after that gate (until then `--quick` exits 1
with `gate-running`).
