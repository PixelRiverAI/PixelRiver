# Verify: evidence before claims

"Works" can mean you read the code or that you watched it happen in the game, so every claim carries its rung. This page
is the ladder's one home; `pixelriver-verify` adds the playtest commands and report fields.

## The ladder

1. **You said so.** No verification.
2. **The code exists.** You can name the file, function or test.
3. **It compiles and tests pass.** Build, typecheck or unit tests ran green.
4. **It ran.** A playtest report, the kit's state, a passing scenario or a script report shows it executing: an event
   fired, a sound started, the state changed, read from the running game at exact frames.
5. **You saw it in the running game.** Captures you opened show the effect after the input that causes it, and the state
   change confirms it. A scenario or script whose captures you opened and that show the effect is rung 5.

| Claim | Floor |
|---|---|
| Anything a player sees or does (controls, visuals, menus, juice, content, win/lose) | **Rung 5** |
| Wiring (a save written, an event emitted) | **Rung 4** |
| Sound | **Rung 4**: it starts after its triggering input; quality by `pixelriver listen` when `pixelriver services status --need audio-understanding` shows a ready judge, else "quality unverified by ear" |
| "(user judgment)" criteria (taste, mood, fun) | Checked against the written spec, listed as **awaiting your judgment**; never blocks done |

Below its floor a claim is **unproven**: say so, never round up. An HTTP 200 is not gameplay; a game's own win flag can
lie; one still proves neither motion nor facing; `pixelriver look` is a quick look, not evidence.

**Shown is not checked.** A change shown to the owner before its quick check passed is reported as shown, never "checked"
or "verified", until that check passes; what the check left owed stays unproven until `pixelriver scenario run
--changed` or `--all` passes it.

## Checks a single run misses

- **Motion, facing and animation:** an input sequence with captures during the transitions
  (idle, move, turn, release; attack while moving, get hit, recover), never one still.
- **Pixel art up close** (the `pixel-art` trait): the playtest report's `crispness` has no errors at any size (a
  whole-number scale), and `pixelriver zoom <capture.png> --rect x,y,w,h` on the player, a HUD digit and an edge shows one
  pixel size and hard edges. A soft, mixed or stretched pixel is a defect, not a style.
- **Against the target frame:** open the target, run `pixelriver compare <capture.png> <target.png>` (`--at
  name=x,y,w,h` for matching regions: whole-frame numbers hide a bare corner) and look at the sheet. Each gap names an
  axis and a change in the game. Do not chase the renderer of a picture an image model painted; bare surfaces, flat light,
  an empty view and missing detail are real gaps. The verdict on the look comes from fresh scorers, never from you or
  from the numbers (pixelriver-target-art references/game-targets.md).
- **Every input device:** keyboard, pointer, touch on a phone size, and the gamepad through pad steps (`{"pad":
  {"press": ["a"]}}`).
- **What a pad step proves:** the game's pad code and mapping on an emulated standard pad (a stub behind
  `navigator.getGamepads()`), never a real controller. Say "emulated standard pad; real controller: not tested" until
  `device:` evidence exists (a real pad pressed in the play window's gamepad check, or the owner saying one works). Menus
  need more than "A starts, the stick moves": focus lost then A, held directions, a reconnect mid-menu, a held A across a
  screen change, every value moved.
- **The editor surface:** `pixelriver editor` lists what is declared, which is rung 2; a scenario with `editor` steps and
  play after them is rung 4 (pixelriver-editor.md §10).
- **A scenario never proves its own outcome:** `inject` and `act` only set the starting point; it reaches its `expect`
  through `keys`, input-mapped actions, the bot, or `watch` over real play.
- **Is it clear, is it fun?** No scenario knows. Fresh players do (the build skill, "See it and play it").

## Citing

Cite only files that exist and that you opened; an effect is ticked only when the cited capture shows it, on the shipped
art. Cite by reference so it never goes stale: `pixelriver wiki tick <page> "<item>" --evidence
scenario:<name>[/<shot>] capture:<name>`. Other proof kinds: `unit:<test file>[#<test>]`, `browser:` / `boot:<script>`,
`device:<real hardware check>`, `owner:<area>` (an accepted verdict), `perf:hitch` (the newest `pixelriver perf hitch`
report: green and not older than the last game change; or `perf:<its hitch.json>`). Add `--covers <files>` so the tick
turns historical (lint `evidence-historical`) when those files change.

When the owner asks for feedback on how the session went, `pixelriver feedback export` writes a bundle they read first.

## Reporting

One line per claim: **claim — rung — evidence**.

```text
Pause menu opens on Esc and freezes enemies — rung 5 — shot-3.png shows the pause; state.paused=true, enemy x unchanged across shots 3-4
Boss has three phases (Asked for) — rung 5 — scenario boss-three-phases PASS (phases 2 and 3 at frames 412/980); its phase-3 capture shows the red form
Gamepad jump and pause — rung 5 — scenario pad-controls PASS on the emulated standard pad (pad a → player.vy < 0; pad start → state.paused=true); real controller: not tested
Music loudness persists — rung 4 — storage key set after the change; reload not captured
Jump and hit sounds — rung 4 — audio.soundStarts 0 → 6 after Space and a hit; quality unverified by ear
Music mood fits the brief (user judgment) — awaiting your judgment — matches audio/direction.md: 110 BPM, square lead
Jump 12 → 13.5 — shown, not yet checked — quick check running (jump-gap, boot-smoke); owed: 58 scenarios
```

List what is unproven and what would prove it. If something truly cannot be checked here (audio quality by ear, a real
phone), say exactly that.
