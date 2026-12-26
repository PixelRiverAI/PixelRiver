---
name: pixelriver-build
description: Build, continue or finish a PixelRiver game after interview or onboarding. Also use for handheld player games, .river editing and creator feed publishing.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Build a PixelRiver game

Make a game people want to show a friend: fun from the first minute, good to look at everywhere, nothing broken. Get it
playable early, then better pass by pass. Look at it and have it played far more often than seems necessary. Go further
than these rules ask wherever that makes the game better.

Handheld player game, `.river` file or creator feed, asked for by name: read [handheld.md](references/handheld.md) first.

**Keep building until Finishing is done.** A closed milestone or an answered side question is not the end. End your turn
only when a question blocks all work (`pixelriver guide question-handoff`), when only background work is left (your last
line says what runs; [orchestration.md](references/orchestration.md) §6), or when the owner asks you to pause or stop:
`pixelriver hold "<their words>"`, and `pixelriver hold --end` to go on.

**After a compaction:** `pixelriver status`, `pixelriver/wiki/plan.md`, rebuild your task list from
`pixelriver status --tasklist --json`, and reread only pages others changed. Host names and limits:
[Claude Code](references/host-claude-code.md), [Codex](references/host-codex.md).

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## Playable first

- **The owner's words are the plan.** The first request goes word for word into `pixelriver/sources/brief.md` and all of
  it into `plan.md`. A later one gets a line back to them and `pixelriver wiki request "<their words>" --task "<task> —
  accept: <what can be seen>"`: after the work when this turn finishes it, else first. If it changes the look, change the
  target frame it touches first.
- **Set up** by [first-milestone.md](references/first-milestone.md): what to read, the scaffold, the playtest kit.
- **The whole loop before content:** start, play at the feel values of `design/controls.md`, win, lose, restart. The first
  minute survives sloppy play and shows the core idea within 10 seconds. A small game gets there in about 15 minutes,
  under an owner's time limit by a quarter of it; if not, get the loop running with fewer parts, then add the rest back.
  Little content is fine here, wrong feel is not, and the real look starts right after it.
- From then on **every commit is the best playable version so far.** Revert a change that still fails when you move on.

## The milestone loop

In plan order, the art trial before bulk content:

1. `pixelriver wiki brief <area>`: what is known and decided. 3D: `pixelriver guide 3d-models --section "Plan the models"`.
2. Build to the wiki's numbers, and with the code:
   - a scenario for each asked-for item that is an event or a state (the boss has 3 phases): `proves` names it, and play
     reaches it, never a setter;
   - a setup scenario (`inject`) for each stage, level, boss and ending: only through it do judges and players see late
     content;
   - feel values as knobs (`defineKnobs`), read where used: M1 cannot close without any.

   Optional, for an owner who will use them: item menus and readouts
   ([pixelriver-editor.md](references/pixelriver-editor.md)), [objects.json](references/game-objects.md), a wiki page per
   character or level.
3. `pixelriver scenario run <names>`, look at the result, fix until the acceptance holds. After three different failed
   approaches write "- [ ] <task> — left open: <what you tried>" and go on; the final report names it.
4. Tick what is proven, at once: `pixelriver wiki tick plan.md "<task>" --evidence scenario:<name>[/<shot>]`.
5. Close: new content seen on screen, the clumsy bot (`pixelriver sweep`) inside `## Difficulty curve`, `pixelriver
   playtest .` on the production build with its screenshots opened, then `pixelriver milestone close M<n> --playable
   "<what the player can do now>"`, which names what is still missing and moves the owner's later requests that are still
   open to the next milestone. M1 also: first-milestone.md §5.

**Helpers** take whatever splits into separate files: asset families, places, enemies, menus, look gaps grouped by the
files they touch. Keep the hero, the camera and the shared files yourself. Ordinary helpers need nobody's consent; briefs,
limits and workflows: [orchestration.md](references/orchestration.md).

**Assets:** every file the game loads comes from a recipe run the owner can follow (`pixelriver recipe list`). Your own
work goes to drafts and is handed in, a folder at once: `pixelriver recipe run custom --file …`. Read
[art-and-audio.md](references/art-and-audio.md) before the first asset, `pixelriver guide asset-recipes --section "In
short"` before the first run. Paid calls need the owner's yes.

## See it and play it

- **Look** after every visible change: `pixelriver look [<scene or setup>...] [--beside <picture>]`, the running game on
  the real graphics card in one sheet (a quick look, never gate evidence). Open every picture you make.
- **Play** it yourself: `pixelriver playtest step <session> new [--from <setup scenario>]`, then `"<moves>"` as often
  as you like, then `end`. Each call returns the end picture, a strip and the events heard.
- **Look check**, when the first real art is on screen and after each content batch or batch of look requests:
  `pixelriver targets packet`, then fresh scorers. The verdict on the look is theirs, not yours and not `compare`'s numbers.
- **Play check**, at the first complete loop and after each content batch: 2 or 3 fresh players (`pixelriver:player` on
  Claude Code, else new isolated helpers registered with `--role player`), each on a stretch likely to confuse. They get
  the controls, a start scenario and pictures; no source, wiki or solution. They report where they were stuck, what they
  thought the place wanted, what was dull, unfair or good. New players each time. Timing needs `pixelriver feel check`
  and the owner instead.

  It costs about 0.2 million tokens a player. A small game needs one or two for minutes. Say so to the owner before the
  first round.

`pixelriver status` names the check that is due. What a player sees or does counts as done when you saw it happen in the
running game; anything less is reported as unproven ([verify.md](references/verify.md)).

## Quality

A plain result that passes every check is not finished. From the first real art on, make the best-looking and
best-feeling version you can, and say so in the brief of every helper that draws, models or builds a place.

- **Places** each have their own shapes, light and movement, near, middle and far.
- **Light and surfaces:** shadows, contact shadows where things meet the ground, darker corners, materials with wear and
  variation. A simple style gets its richness from gloss, layered light and clutter.
- **Life:** plants, cloth and water move; what the player hits or brushes reacts; every core action answers at once with
  motion, sound and effect.
- **Characters:** a clean skeleton, weight, wind-up and recovery. Check them moving and close up (`pixelriver rig check`,
  `hold check`).
- **Title, menus and HUD:** one idea only this game has.
- **Plain means:** ball-on-stick trees, plain boxes, capsule limbs, one-colour ground, empty sky, evenly spaced props, one
  area recoloured as another, a card over a dimmed game.

Load pixelriver-ui before the first screen and pixelriver-polish before you polish.

**Raise the bar from your own picture** (first-milestone.md §6). With the first real art in, and again with the content,
capture the opening and the busiest moment, make a much richer picture of each from the same camera, and rebuild towards
it. Such pictures never ship.

**Keep going while it gets better,** when the content is in or the owner wants more polish:

1. Commit, and capture the opening, the busiest view, each place and the core action with one script you can run again.
2. Players, a look check and a helper who tries to break it, side by side. Fix what they found, worst first.
3. Run the script again. A fresh judge picks blind from shuffled pairs (`pixelriver critic pick --old <folder> --new
   <folder>`); where the old one wins, take the change back or redo it once.

Two or three passes, more only while the new build wins, without limit only on the owner's word. Their time, spending limit
or word ends it.

## Commits

Commit whenever the game is playable and better. **Never commit over a FAIL.** Between closes: `pixelriver scenario run
--quick --commit -m "<msg>"`; at a close and at Finishing: `--all --commit`, in the background, one at a time. Time-outs on
a busy PC stay owed. The owner's words ("a smoke test is fine") can reduce the gate to `--quick`; your report then says
what was not run. Owed runs, changes the owner asks for: [commits.md](references/commits.md).

## Finishing

`pixelriver project set stage=finishing`, then follow [finishing.md](references/finishing.md), read whole and again after a
compaction: the plan, every asked-for item seen, the asset pass, critics and fresh players, the
[correctness review](references/correctness-review.md) (also earlier, whenever a lot of code changed), ship checks, lint,
the done audit by a fresh agent, the final report. A request after done is a new milestone (`stage=building`).

## Rules

- No keys in game code and no paid API at runtime: AI in a game goes through a server proxy with a fallback
  (`pixelriver-services`). No CDN: `pixelriver play` blocks other origins.
- Every game takes keyboard, pointer, touch and gamepad.
- Do not ask the owner to test for you; they play when they like or at the checkpoint
  ([play-window.md](references/play-window.md)). Answer "not fun" by changing the loop, not with particles.
- Never weaken an acceptance criterion to pass it. The plan changes with the owner, or as a logged decision they left to
  you. Tell them at once about a cut or a late milestone.
- Never set a time limit the owner did not name; when they did: [budget-mode.md](references/budget-mode.md).
- Delete only paths named in full. Stop only what you started. In an existing project follow its conventions.
