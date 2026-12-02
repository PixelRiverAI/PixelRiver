# Verify: evidence before claims

Read this at M1 close and whenever you check a claim. "Works" can mean you read the code or that you
watched it happen in the game, so every claim carries its rung. This page is the ladder's one home;
`pixelriver-verify` (a standalone "test or verify this" request) summarises it and adds the playtest
commands and report fields.

## The ladder

1. **You said so.** No verification.
2. **The code exists.** You can name the file, function or test.
3. **It compiles and tests pass.** Build, typecheck or unit tests ran green.
4. **It ran.** The playtest report, the kit's state, a passing scenario (`pixelriver scenario run`) or a
   script report (`pixelriver playtest script`) shows it executing: an event fired, a sound started, the
   state changed (events, objectives and state read from the running game at exact frames).
5. **You saw it in the running game.** Captures you opened show the effect after the input that
   causes it, and the state change confirms it. A scenario or script whose captures you opened and
   that show the effect is rung 5.

| Claim | Floor |
|---|---|
| Anything a player sees or does (controls, visuals, menus, juice, content, win/lose) | **Rung 5** |
| Wiring (a save written, an event emitted) | **Rung 4** |
| Sound | **Rung 4**: it starts after its triggering input; quality by `pixelriver listen` when `pixelriver services status --need audio-understanding` shows a ready judge, else "quality unverified by ear" |
| "(user judgment)" criteria (taste, mood, fun) | Checked against the written spec, listed as **awaiting your judgment**; never blocks done |

**Shown is not checked.** A change shown to the owner before its quick check passed (a tune: "Reload to try it;
checks are running") is reported as shown, never "checked", "verified" or "fixed and verified", until that check
passes; then it holds at the rung that run reached, and what it left owed is unproven until
`pixelriver scenario run --changed` or `--all` passes it.

Below its floor a claim is **unproven**: say so, never round up. Traps: an HTTP 200 is not
gameplay; a screenshot alone is not gameplay (input, then effect, then state change is); a game's
own win flag can lie; compiling is not working; one still proves neither motion nor facing.

## Checks a single run misses

- **Motion, facing and animation:** an input sequence with captures during the transitions
  (idle, move, turn, release; attack while moving, get hit, recover), never one still.
- **Pixel art up close** (the `pixel-art` trait): the playtest report's `crispness` must have no
  errors at any size (a whole-number scale), and `pixelriver zoom <capture.png> --rect x,y,w,h` on the
  player, a HUD digit and an edge must show one pixel size everywhere and hard edges. A soft, mixed
  or stretched pixel is a defect, not a style.
- **Against the target frame:** open the target, run `pixelriver compare <capture.png> <target.png>` and
  look at the sheet. Grade palette, silhouettes, scale (player and key objects as a share of the
  frame), composition, contrast, lighting direction, UI legibility and visual density (objects and
  materials, not speckle); each gap names an axis and a game change. Render fidelity is never a
  gap (pixelriver-target-art "Grading the game against the target"), except for a hero element (water,
  fire, smoke, hair: `pixelriver scene regions --hero`), judged per technique in its close-up. With Game
  Targets this stays your working check; the target checks at a milestone's end and at Finishing are scored by a fresh agent, never you
  (`pixelriver targets score`, typed evidence per target; pixelriver-target-art references/game-targets.md §8).
- **Every input device the scope names:** keyboard, pointer or touch on a phone size, and the
  gamepad through pad steps (`{"pad": {"press": ["a"]}}` in a scenario or script): never
  "unproven: no gamepad headless".
- **What a pad step proves:** it drives an emulated standard pad (a stub behind
  `navigator.getGamepads()`), so it proves the game's pad code and mapping, never a real controller.
  Say "emulated standard pad" in the claim and add "real controller: not tested" until `device:`
  evidence exists (a real pad pressed in the play window's gamepad check, or the owner saying one
  works). Menus need more than "A starts, the stick moves": focus lost then A, held directions
  (navigation repeats, A never does), a reconnect mid-menu, a held A across a screen change, every
  slider and switch (the starters' `pad-menu-*` scenarios).
- **The editor surface** (a game with the kit; pixelriver-editor.md §1): `pixelriver editor` lists what is
  declared, which is rung 2. A committed scenario with `editor` steps (a knob set, a thing moved or added, an item
  run, then play reaching the change: pixelriver-editor.md §10) makes it rung 4, its captures rung 5. A declaration
  no scenario drives is unproven in the running game.
- **A scenario never proves its own outcome:** `inject` and `act` only set the starting point; it
  reaches its `expect` through `keys`, input-mapped actions, the bot, or `watch` over real play.

## Citing

Cite only files that exist and that you opened; an effect is ticked only when the cited capture
shows it, on the shipped art (placeholder shapes are no evidence). Cite by reference so it never
goes stale: `pixelriver wiki tick <page> "<item>" --evidence scenario:<name>[/<shot>] capture:<name>`. Other proof kinds:
`unit:<test file>[#<test>]`, `browser:` / `boot:<script>`, `device:<real hardware check>`, `owner:<area>` (an accepted
verdict), `perf:hitch` (the newest `pixelriver perf hitch` report: green and not older than the last game change; or
`perf:<its hitch.json>`). Add `--covers <files>` so the tick turns historical (lint `evidence-historical`) when those files change.
When the owner asks for feedback on how the session went, `pixelriver feedback export` writes a bundle they read first.

## Reporting

One line per claim: **claim — rung — evidence**.

```text
Pause menu opens on Esc and freezes enemies — rung 5 — shot-3.png shows the panel; state.paused=true, enemy x unchanged across shots 3-4
Boss has three phases (Asked for) — rung 5 — scenario boss-three-phases PASS (phases 2 and 3 at frames 412/980); its phase-3 capture shows the red form
Gamepad jump and pause — rung 5 — scenario pad-controls PASS on the emulated standard pad (pad a → player.vy < 0; pad start → state.paused=true); pad-controls-paused.png; real controller: not tested
Menus keep their place on a pad — rung 5 — scenarios pad-menu-focus, pad-menu-hold, pad-menu-reconnect PASS (emulated standard pad: blur then A opens the highlighted Settings); real controller: not tested
Editor: hop knob, pads in Edit mode with their Sink item — rung 5 — scenario editor-pads PASS (knob tuning.hop.time set to 240 ms, a pad moved under the frog sinks); editor-pads-sunk.png shows it
Volume slider persists — rung 4 — storage key set after the change; reload not captured
Jump and hit sounds — rung 4 — audio.soundStarts 0 → 6 after Space and a hit; quality unverified by ear
Music mood fits the brief (user judgment) — awaiting your judgment — matches audio/direction.md: 110 BPM, square lead
Jump 12 → 13.5 — shown, not yet checked — quick check running (jump-gap, boot-smoke); owed: 58 scenarios
```

List what is unproven and what would prove it. Never ask the user to test for you; if something
truly cannot be checked here (audio quality by ear, a real phone), say exactly that.
