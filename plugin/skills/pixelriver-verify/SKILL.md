---
name: pixelriver-verify
description: Prove PixelRiver game work actually works before claiming it, with the evidence ladder, pixelriver playtest, committed scenarios, screenshots you look at, target-frame comparison, and the key and license scans before shipping. Use before saying anything is done, fixed or working in a PixelRiver project, at the end of every milestone, and when the user asks to test, check or verify the game.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Proving it works

A report that says "works" can mean you read the code or that you watched it happen in the game. So every claim carries
its rung, and three questions get an answer of their own: does it work, does it look right, is it clear and fun?

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## The evidence ladder

**1** you said so; **2** the code exists; **3** it compiles and tests pass; **4** it ran (a report, the kit's state or a
passing scenario shows it executing); **5** you saw it in the running game (captures you opened show the effect after its
input, and the state confirms it). What a player sees or does needs rung 5, wiring and sound rung 4. Below its floor a
claim is **unproven**: never round up. "(user judgment)" items are listed as awaiting the owner's judgment. The full table,
traps and what one run misses: [pixelriver-build references/verify.md](../pixelriver-build/references/verify.md).

## Which check answers what

| Question | Check |
|---|---|
| Does it load, run and take input as shipped? | `pixelriver playtest .`: builds the production build, serves a copy of `dist/`, plays, cleans up. `kit: absent` is right there |
| Does everything still work? | `pixelriver scenario run --all`: every `pixelriver/scenarios/*.json` on a fresh seeded game, PASS / FAIL / SKIP. At a milestone close and at Finishing; `--quick` between; a skip is not a pass |
| Did exactly this happen? | `pixelriver playtest script <steps.json>`: inject deep content; keys, watches and screenshots at exact frames ([references/playtest.md](references/playtest.md)) |
| What does it look like now? | `pixelriver look [<scene or setup>...] [--beside <picture>]`: the running game on the real graphics card in one sheet. A quick look, never evidence |
| How does it play? | `pixelriver playtest step <session> new [--from <setup scenario>]`, then `"<moves>"`, then `end`: one browser stays open, each call returns the end picture, a strip and the events heard |
| Is it clear, is it fun? | 2 or 3 fresh players who see only pictures (`pixelriver:player` on Claude Code): pixelriver-build, "See it and play it" |
| Does it look as good as the target? | fresh scorers on `pixelriver targets packet`; `pixelriver compare` is your own working check |
| How does it run in the dev build? | `pixelriver playtest --cmd "npm run dev -- --port <N>" --port <N> .`: `kit: present`, the clock and objectives; `pixelriver playtest <url>` for a server that already runs |

Scenarios, scripts and steps need the playtest kit: a Vite game whose loop it can own (phaser, three, canvas). Babylon Lite
games write `playtest kit: n/a (no binding yet)` and anything else `playtest kit: n/a: <reason>` in
`tech/verification.md`; their evidence is `pixelriver playtest` plus ad-hoc scripts, and the gate does not apply.

Options of `pixelriver playtest` (all in `--help`): `--keys "Enter,Space"` (`Key:ms` holds, `wait:ms` waits; 3 captures per
key, so keep it short), `--seconds N`, `--no-click`, `--sizes auto` (touch on phones), `--sheet`, `--audio-coverage`,
`--out <dir>`. Slow captures and hitches: `pixelriver perf probe`, `perf hitch` (references/playtest.md §8). No Playwright or
Chromium: `npm i -D playwright`, then `pixelriver playtest install-browser` in the game folder (never a bare `npx`
install; several hundred MB the first time: run it in the background).

Read `.pixelriver/playtest/<timestamp>/report.json`:

| Field | Healthy | If not |
|---|---|---|
| `loadOk` | true | The page failed to load: check the build and the served path (`base: './'`) |
| `consoleErrors`, `pageErrors` | empty | Every error is a bug until explained |
| `canvas.present`, `canvas.nonBlank` | true, true | Nothing rendered: crash, wrong container, or still on a black screen |
| `framesChanged` | true | Frozen game or a static screen |
| `inputChangedFrame` (`inputVerdict`) | true (`yes`) | Input not wired, wrong keys, or focus or a click needed first; `inconclusive`: the scene moves by itself, prove input with a script |
| `audio.contextCreated`, `audio.soundStarts` | true, > 0 after input | No sound wired, or audio never unlocked on input; `audio.files` and `audio.warnings` say which file and why. No counter at all: add `sfxPlayed` to the playtest `state()` |
| `failedRequests` | empty | A missing file: the URL is named |
| `kit`, `testHook` | dev run: `present`, the game's state (babylon: `absent`, its `window.__pixelriver` state); production: `absent`, null | Kit not wired in dev, or wrongly in production |
| `clock`, `objectives` (dev run) | the clock ran; the declared objectives | Add them with `definePlaytest` |
| `buildRecipe`, `degradedBuild` | the project's build, false | `npm run build` failed and the game's own Vite built it instead: fix the build |
| `screenshots` | paths | Open every one |
| `webgpu`, `browser` | `available` for a WebGPU game (babylon), else `not-requested` | `unavailable`: read `notes` |

**Open every screenshot and say what you see** (scene, HUD values, entities, effects) before you say whether it matches.
Never report one you did not open.

## Checking a claim

1. Say it as a state or an event and find or write its scenario, with `proves` naming the claim. **A scenario must not
   prove its own outcome:** `inject` and `act` only set the starting point; it reaches its `expect` through `keys`,
   actions a player's input maps to, the bot, or `watch` over real simulation.
2. Run it (`pixelriver scenario run <name>`), open the captures, compare the state before and after the input. No fake
   gamepad or harness of your own: `pad`, `tap`, `drag` and the rest are steps.
3. Motion, facing and animation: a sequence with captures during the transitions, not one still.
4. Against the target frame: open the target, then `pixelriver compare <capture.png> <target.png>` (`--at
   name=x,y,w,h` for matching regions). Each gap names an axis and a change in the game. Never claim a match to a target
   you did not open, or because the numbers are close.
5. Cite only what exists and what you opened, by reference (`scenario:<name>[/<shot>]`, `capture:<name>`), from the final
   build on the shipped art.

## Before calling a milestone or the game done

- `pixelriver playtest .` is `CLEAN` and `pixelriver scenario run --all` has 0 failed and 0 skipped. If the owner asked for
  less testing, the report says what was not run.
- **`pixelriver ship-check`** after the production build: no playtest kit and no "pixelriver" string but the credit in
  `dist/` (`credit-missing`: an error with `--finishing`; `ship.credit` only on the owner's words); no URL parameter read
  in the build (a dev one sits in `if (import.meta.env.DEV) { … }`); nothing user-controlled (URL, storage, messages)
  written into `innerHTML`; no placeholder, starter or assistant text a player can reach (`words-residue`); its
  `automation-branch` and `waiver-cap` warnings answered; its `weight:` line read (references/playtest.md §9-10).
- **`pixelriver scan`** finds no key (the production build; `pixelriver scan <paths…>` for other output, `--staged` before a
  commit). It names `file:offset → credential`, never the value. A hit is a blocker; `INCOMPLETE` is reported as such.
- **`pixelriver services licenses`** lists what every generated or downloaded asset owes, and exits 1 when one is not
  cleared for commercial use in a commercial game. `--write` puts the credit lines into CREDITS.md. Report every blocker
  and conditional license to the user with its source (`pixelriver-services` references/licenses.md).
- Each ticked `plan.md` task has its evidence, and `tech/verification.md` names what is flaky or cannot be verified here.

## Reporting

One line per claim: **claim — rung — evidence**.

```text
Pause menu opens on Esc and freezes enemies — rung 5 — shot-3.png shows the pause; state.paused=true, enemy x unchanged across shots 3-4
Music loudness persists — rung 4 — localStorage key set after change; reload not captured
Jump and hit sounds play — rung 4 — audio.soundStarts 0 → 6 after Space and a hit; pixelriver listen: one family 8/10, no clicks 9/10
Gamepad moves and dashes — rung 5 — scenario input-devices PASS (emulated standard pad: stick [-1,0] for 30 frames, player.x 412 → 268); input-devices-pad-dash.png shows the dash; real controller: not tested
Music mood fits the brief (user judgment) — awaiting your judgment — matches audio/direction.md: 110 BPM, square lead
```

List what is unproven and what would prove it. Do not ask the user to test it for you; if something truly cannot be
verified here (a real phone's feel, sound quality with no ready audio judge), say exactly that.
