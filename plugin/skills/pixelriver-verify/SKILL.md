---
name: pixelriver-verify
description: Prove PixelRiver game work actually works before claiming it, with the evidence ladder, pixelriver playtest, committed scenarios, screenshots you look at, target-frame comparison, and the key and license scans before shipping. Use before saying anything is done, fixed or working in a PixelRiver project, at the end of every milestone, and when the user asks to test, check or verify the game.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Proving it works

A report that says "works" can mean you read the code or that you watched it happen in the game.
Those are opposite ends of one word, so every claim carries its rung.

## Calling the PixelRiver CLI

Run `pixelriver <command>` unpiped (no tail, head, grep, cut, sed: it fits one view; `--json` to parse;
on Windows the Bash tool has it on PATH where PowerShell may not). Else run the stable
launcher: in bash `node "${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>`; in PowerShell, which
reads that `${...}` as empty, the path the session-start hook's `PixelRiver CLI:` line prints (else
`node "<this skill's folder>/../../cli/pixelriver.mjs"`).
Subagent prompts and committed scripts use bare `pixelriver` or the launcher, never a versioned plugin path.
Load skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>;
Copilot or VS Code: its skill tool or /pixelriver:<name>); only a host with none reads `<this skill's folder>/../<name>/SKILL.md`.
`pixelriver guide <name>` prints a reference (long ones by `--section "<heading>"`; no name lists them); prompts
name it, never a plugin path.

## The evidence ladder

Rungs: **1** you said so; **2** the code exists; **3** it compiles and tests pass; **4** it ran (the
playtest report, the kit's state, a passing scenario or a script report shows it executing); **5**
you saw it in the running game (captures you opened show the effect after its input, and the state
confirms it). Floors: rung 5 for anything a player sees or does, rung 4 for wiring and sound
(quality by `pixelriver listen` when `pixelriver services status --need audio-understanding` shows a ready
judge, else "quality unverified by ear"); "(user judgment)" criteria are **awaiting your
judgment** and never block done. Below its floor a claim is **unproven**: never round up. The
ladder's one home, with the floor table, traps and checks one run misses:
[pixelriver-build references/verify.md](../pixelriver-build/references/verify.md).

## Running the game: `pixelriver playtest`

**Scenarios and scripts need the playtest kit,
which is required for a Vite game whose loop the kit can own through its phaser, three or canvas
binding (the phaser/three/canvas starters, or a hand-rolled Vite game with its own rAF loop);
Babylon Lite games
(the `babylon` starter) are `playtest kit: n/a (no binding yet)` and use `pixelriver playtest`; for
anything else write `playtest kit: n/a: <reason>` in `tech/verification.md` and use `pixelriver playtest`
plus ad-hoc scripts as evidence: the gate and its "0 skipped" rule do not apply.**

| Command | Use |
|---|---|
| `pixelriver playtest .` | **Shipping check.** Builds the project itself (`npm run build`; if that fails, the game's own `node_modules` Vite with `degradedBuild: true`, never a downloaded one), serves a copy of `dist/`, plays, cleans up. Production build: no console errors, non-blank, input response, sounds. `kit: absent` and `testHook` null are correct here (the kit is dev-only) |
| `pixelriver scenario run --all` | **The regression gate.** Every `pixelriver/scenarios/*.json` on a fresh, seeded game on the dev server (project port; started and stopped for you): PASS/FAIL/SKIP `[environment\|game\|spec]`; must pass at milestone close and Finishing (`--quick` between); skipped is never a pass (an `[environment]` skip may be committed over as "gate skipped: <reason>"; never a FAIL) |
| `pixelriver playtest script <steps.json>` | **Exact checks.** Inject deep content; keys, watches and screenshots at exact frames (pixelriver-build references/playtest-kit.md) |
| `pixelriver playtest --cmd "npm run dev -- --port <N>" --port <N> .` | **Dev state.** The one-shot run on the dev server (project port N from `tech/stack.md`); records `testHook`, `kit: present`, the clock and objectives |
| `pixelriver playtest <url>` | A server that is already running |

Options (all in `pixelriver playtest --help`): `--keys "Enter,Space"` (Playwright key names in order;
`Key:ms` holds, `wait:ms` waits; 3 captures per key, so keep it short), `--seconds N`, `--no-click`,
`--sizes auto` (touch on phones), `--sheet`, `--audio-coverage` (shipped audio that never played),
`--out <dir>`. Captures for a critic:
`pixelriver critic packet --round <n>`; scripts, sizes and audio evidence: references/playtest.md; slow captures and hitches: `pixelriver perf probe`, `perf hitch` (section 8). Prefer
these commands over starting servers yourself; stop any dev server you do start. If Playwright or
Chromium is missing: `npm i -D playwright`, then `pixelriver playtest install-browser` in the game folder (never
a bare `npx` install; a download of several hundred MB the first time: run it in the background).

Read `.pixelriver/playtest/<timestamp>/report.json`:

| Field | Healthy | If not |
|---|---|---|
| `loadOk` | true | The page failed to load: check the build and the served path (`base: './'`) |
| `consoleErrors`, `pageErrors` | empty | Every error is a bug until explained; fix or record it |
| `canvas.present`, `canvas.nonBlank` | true, true | Nothing rendered: crash, wrong container, or still on a black screen |
| `framesChanged` | true | Frozen game or a static screen |
| `inputChangedFrame` (`inputVerdict`) | true (`yes`) | Input not wired, wrong keys, or focus/click needed first; `inconclusive`: the scene moves by itself, prove input with a script |
| `audio.contextCreated`, `audio.soundStarts` | true, > 0 after input | No sound wired, or audio never unlocked on input; `audio.files` and `audio.warnings` say which file and why |
| `failedRequests` | empty | A missing file: the URL is named |
| `kit`, `testHook` | dev run: `present`, the game's state (babylon, no kit binding yet: `absent`, its `window.__pixelriver` state); production: `absent`, null | Kit not wired in dev, or wrongly present in production |
| `clock`, `objectives` (dev run) | the clock ran; the declared objectives | No objectives declared: add them with `definePlaytest` |
| `buildRecipe`, `degradedBuild` | the project's build, false | `npm run build` failed: fix the real build error |
| `screenshots` | paths | Open every one |
| `webgpu`, `browser` | `available` for a WebGPU game (babylon); `not-requested` for WebGL/2D games | `unavailable`: the game wanted WebGPU and ran without an adapter; read `notes` (`pixelriver playtest install-browser` adds the new-headless build) |

If the report has no sound counter, add `sfxPlayed` (a count of sounds started) to the playtest
`state()` and read it from `testHook`.

**Then open every screenshot and look at it.** Say what you see (scene, HUD values, entities,
effects) and whether it matches what the change should show. Never report a screenshot you did not
open.

## Checking a claim

1. State it in state or event terms and find or write its scenario: `pixelriver/scenarios/<name>.json`
   with `proves` naming the claim, listed in `pixelriver/wiki/tech/verification.md`. **A scenario must
   not prove its own outcome:** `inject` and `act` only set the starting point (deep content via a
   declared setup scenario); it reaches its `expect` through `keys`, actions a player's input maps
   to, the bot, or `watch` over real simulation.
2. Drive it: `pixelriver scenario run --name <name>`, or `pixelriver playtest script` for exploration (exact
   frames, `keys`, `pad`, `tap`, `watch`, `snapshot`/`restore`, `screenshot`); no hand-written
   harness or fake gamepad needed. Patterns: [references/playtest.md](references/playtest.md).
3. Look at the captures; compare state before and after input.
4. **Motion, facing and animation:** review as an input sequence (idle → move → turn → release;
   attack while moving → get hit → recover) with captures during the transitions, not one still.
5. **Against the target frame** (`pixelriver/wiki/art/targets/`): open the target, then
   `pixelriver compare <capture.png> <target.png>` and look at the sheet. Grade only the axes in
   `pixelriver-target-art` (Grading the game against the target), then its scene-review.md lenses.
   Each gap names an axis and a game change. Never claim a match to a target you did not open.

**Cite only what exists and what you opened.** A ticked item names files that exist (`pixelriver wiki
lint` flags a missing one: evidence-missing) and that you looked at; an effect is ticked only
when the cited capture shows it, not a neighbouring effect. Cite by reference so it never goes stale
(`pixelriver wiki tick <page> "<item>" --evidence scenario:<name>[/<shot>] capture:<name>`). Evidence for a
visible effect is a capture of the final build on the shipped art: placeholder shapes are no evidence.

## Before calling a milestone or the game done

- `pixelriver playtest .` on the **production build**: `loadOk`, no console or page errors, non-blank,
  frames change, input changes the frame, sounds start. Look at the screenshots.
- `pixelriver scenario run --all`: every scenario PASS (0 failed, 0 skipped), or `playtest kit: n/a: <reason>`
  in `tech/verification.md` for a game the kit does not apply to.
- **Ship checks:** `pixelriver ship-check` (after the production build): no "pixelriver" string but the PixelRiver credit and no playtest
  kit (`__playtest`) in `dist/`; `credit-missing` (an error with `--finishing`; `ship.credit` only on the owner's words); no URL-parameter read left in the build (a dev parameter sits in
  `if (import.meta.env.DEV) { … }` code); nothing user-controlled (URL,
  storage, messages) written into `innerHTML`; no placeholder, starter or assistant text in a string a
  player can reach (`words-residue`); its `automation-branch` and `waiver-cap` warnings are read and answered.
- **No key leaks:** `pixelriver scan` (the production build in `dist/`; `pixelriver scan <paths…>` for other
  output, `pixelriver scan --staged` before a commit) reports no hit. It names `file:offset → credential`,
  never the value; a hit is a blocker; `INCOMPLETE` (files it could not search) is reported as such.
- **Licenses before shipping:** `pixelriver services licenses` lists what every generated or downloaded
  asset owes; it exits 1 when a shipped asset is not cleared for commercial use in a commercial
  game. When it lists credit lines, run `pixelriver services licenses --write` (they go into
  CREDITS.md); report every blocker and conditional license to the user with its source (free
  plans often forbid commercial use: `pixelriver-services` references/licenses.md).
- **One game for the player and the checker** (the kit sets up and reads state, never a second
  code path; waivers listed, over five that silence an error is a known gap) and **download weight**
  (`pixelriver ship-check` prints the `weight:` line and its `weight-*` warnings): references/playtest.md §9-10.
- Every `plan.md` task you check has its evidence written next to it.
- `pixelriver/wiki/tech/verification.md` lists the commands, the playtest state fields, the declared
  objectives and setup scenarios, the scenario files with what each proves, and any flaky or
  unverifiable areas.

## Reporting

One line per claim: **claim — rung — evidence** (screenshot path, report field, state values).

```text
Pause menu opens on Esc and freezes enemies — rung 5 — shot-3.png shows panel; state.paused=true, enemy x unchanged across shots 3-4
Boss has three phases (Asked for) — rung 5 — scenario boss-three-phases PASS (boss_phase 2 and 3 fired, frames 412/980); boss-three-phases-phase-3.png shows the red form
Volume slider persists — rung 4 — localStorage key set after change; reload not captured
Jump and hit sounds play — rung 4 — audio.soundStarts 0 → 6 after Space and a hit; pixelriver listen: one family 8/10, no clicks 9/10
Music mood fits the brief (user judgment) — awaiting your judgment — matches audio/direction.md: 110 BPM, square lead, calm title loop
Gamepad moves and dashes — rung 5 — scenario input-devices PASS (stub pad: stick [-1,0] for 30 frames, player.x 412 → 268; A, dash 0 → 1); input-devices-pad-dash.png shows the dash
```

List what is unproven and what would prove it. Never ask the user to test it for you; run it
yourself (a gamepad is a `pad` step), and if something truly cannot be verified here (a real
phone's feel, audio quality with no ready audio judge), say exactly that.
