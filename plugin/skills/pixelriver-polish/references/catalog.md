# The "turn it to 11" catalog

Each item is a checkable claim about the running game. Copy the ones that apply into
`polish/juice.md`, rewritten with this game's names, colors and numbers. Defaults in brackets are
starting values (tuning recipes: recipes.md). "Avoid" lines are what a reviewer will circle in red.

**What proves an item.** A command's output proves these: steady frames and hitches (`pixelriver perf hitch`), text
and tap-target sizes (the playtest `legibility` block), the UI system counts (the playtest `ui-system` line), every sound starting (`pixelriver audio coverage`), levels
(`pixelriver audio levels`), an input reaching its effect (a scenario), every action on pad and touch
(`pixelriver ship-check` input-coverage), player-facing text free of residue (`pixelriver ship-check` words).
Everything else needs a capture you opened: tick it from the capture, never
from the code.

## Contents

1. Input and game feel
2. Impact, damage and death
3. Motion, facing and animation
4. Particles and VFX
5. Screen effects
6. Enemy telegraphs and readability
7. Sound effects
8. Music, mix and audio settings
9. Title screen
10. Menus and buttons
11. Pause
12. Settings
13. Transitions and key beats
14. HUD
15. Game over and victory
16. Onboarding and tutorial prompts
17. Asset integration
18. Layout and composition
19. Accessibility basics
20. Performance
21. Robustness
22. Words
23. One UI system

## 1. Input and game feel

- [ ] Every input produces a visible response within one frame (a move starts, a shot leaves, a button reacts).
- [ ] Movement accelerates and decelerates [0.06-0.12 s to full speed / to stop]; never a rigid on/off slide.
- [ ] Platformers: coyote time [100 ms], jump buffer [120 ms], variable jump height (release cuts rise), faster fall than rise [gravity x1.6 when falling], capped fall speed.
- [ ] Attacks and shots feel punchy: muzzle flash or swipe arc at the source, recoil/kickback [2-4 px], the projectile leaves fast.
- [ ] Landing, dashing and turning have a small visual (dust puff, squash, trail).
- [ ] The camera follows smoothly [lerp 0.1/frame] with look-ahead in the movement direction; it never jitters.
- Avoid: input lag, mushy controls, rigid movement, limp firing, a camera that snaps.

## 2. Impact, damage and death

- [ ] Hits have weight: hit-stop [40-80 ms, scaled with damage] and/or screenshake [trauma 0.2-0.4].
- [ ] Damaged things flash [white, 60-100 ms] and get knocked back [4-12 px].
- [ ] The player taking damage is unmistakable: flash, shake, a hurt sound, HUD reaction, brief invulnerability [0.6-1.0 s] shown by blinking.
- [ ] Deaths are moments: a burst, a sound, a brief slow-down [0.3x for 300-500 ms] for the player's own death.
- [ ] Damage numbers or score popups float up and fade [30-40 px over 600 ms] when the genre uses them.
- Avoid: hits with no feedback, the same reaction for a scratch and a kill, shake on every tiny event.

## 3. Motion, facing and animation

- [ ] Characters face their movement or aim direction in every supported heading; strafing or backing up is distinguishable from a flipped sprite.
- [ ] Idle, move, attack, hurt and death states each look different and enter/leave on the right input or event; no stale pose after release.
- [ ] Idle is alive (bob, breathe, blink) rather than frozen.
- [ ] Squash and stretch on jumps, landings and impacts [1.2/0.8 for 80-120 ms].
- [ ] Attached effects (trails, glows, muzzle flashes) track their object and end when it dies.
- Avoid: judging facing from one still, sliding feet, effects detached from or lagging behind their owner.

## 4. Particles and VFX

- [ ] Every impactful event spawns a burst: hit [6-12 particles], kill [12-30], pickup [8-16 sparkles].
- [ ] Particles ease and fade out [200-600 ms lifespan, shrink + alpha to 0]; none pop out abruptly.
- [ ] Colors come from the palette; energy and light effects use additive blending so they read as light.
- [ ] Effects spawn at the right point (muzzle, impact point, the enemy that died).
- [ ] Bigger events read bigger: a boss kill is not the same puff as a grunt kill.
- [ ] Density stays readable [cap ~300-500 live particles]; the action is never buried.
- Avoid: silent events, off-palette or muddy effects, one effect for everything, unpooled particles that hitch.

## 5. Screen effects

- [ ] Screenshake uses a trauma model (decays smoothly, scales with event size) and respects a reduce-shake setting.
- [ ] Big moments get a screen flash [palette color, 50-120 ms, low alpha] or a brief zoom punch [1.02-1.05x].
- [ ] Low health or danger has a persistent cue (vignette pulse, desaturation, heartbeat) that is readable but not blinding.
- [ ] Background has depth or motion (parallax, drifting particles, animated water/sky) so the world never looks like a flat fill, its detail lower in contrast and saturation than anything the player tracks.
- Avoid: effects that hide threats, constant shake, full-screen flashes brighter than the gameplay.

## 6. Enemy telegraphs and readability

- [ ] Every attack has a wind-up the player can read [0.3-0.8 s]: a pose, flash, glow, sound or ground marker.
- [ ] Threats always stand out from the background; the most dangerous thing on screen is the most salient.
- [ ] Player, enemies, enemy projectiles, player projectiles and pickups are tellable apart by shape and color even mid-chaos.
- [ ] The player is always findable at a glance.
- Avoid: instant unreadable attacks, threats camouflaged by effects or background, friendly and hostile shots that look alike.

## 7. Sound effects

- [ ] Every player action has a sound: move/jump/land, attack/shoot, dash, interact, pickup.
- [ ] Every game event has a sound: hit, enemy death, player hurt, player death, power-up, level clear, game over, victory.
- [ ] Every UI action has a sound: hover/focus, confirm, back, toggle.
- [ ] Repeated sounds vary [pitch +/-5-8% random] so rapid repeats do not machine-gun.
- [ ] Variants are few: one file per sound with play-time jitter, plus [2-3 variants] only for the most frequent sounds (steps, hits); every extra file must be covered and level-matched ([audio-checks.md](audio-checks.md) section 5).
- [ ] Sounds match the audio direction and each other (one sonic palette, not a grab-bag).
- Avoid: silent actions, harsh or clipping sounds, one beep for everything, a dozen generated variants of one sound.

## 8. Music, mix and audio settings

- [ ] Music plays on the title and in gameplay, looping seamlessly; scenes that change mood change track or intensity (boss, game over, victory).
- [ ] The mix keeps music under SFX [music bus ~0.4-0.6 of SFX]; no clipping when many sounds overlap [cap simultaneous voices].
- [ ] Levels are measured, not guessed: music files at [-16 LUFS ± 2], no file above [-1 dBTP true peak], variants of one sound within [4 LU]; `pixelriver audio levels` shows no flag, or each flag's trim is applied per sound ([audio-checks.md](audio-checks.md)).
- [ ] Audio starts on the first user input (the browser's autoplay rule) without an error or a missed first sound.
- [ ] Master, music and SFX volume plus mute exist in settings, and a mute key [M] works in game; choices persist across reloads.
- [ ] Audio honesty: the report says which sounds were verified to start (`pixelriver audio coverage --write` over the runs) and how quality was judged: what `pixelriver listen` heard (the median of its runs) when an audio judge is ready, else "unverified by ear".
- Avoid: no music at all, music louder than gameplay sounds, settings that reset on reload, unmeasured levels (one file at +2.7 dBTP, music 5 LU too hot).

## 9. Title screen

- [ ] The title is a designed focal point: a styled logo or type treatment, not a default font.
- [ ] How to start is obvious ("Press Space", "Click to start" or a Play button) and it reacts to hover/press.
- [ ] The screen is alive: animated title, ambient motion, background scene or particles.
- [ ] It sets the game's tone in its palette and music from the first frame.
- [ ] Clear hierarchy: title, then start, then secondary items (settings, controls, best score).
- Avoid: a static text card, dropping straight into gameplay with no framing.

## 10. Menus and buttons

- [ ] Every button has hover/focus, pressed and disabled states [hover scale 1.05 + brighten over 80-120 ms; press 0.95].
- [ ] Menus work with mouse, keyboard (arrows/WASD + Enter/Space + Esc to go back) AND, in web games, a gamepad (d-pad or left stick moves focus, A confirms, B goes back, Start pauses); focus is always visible.
- [ ] Menu items animate in (stagger or slide) rather than appearing all at once.
- [ ] Text is legible against its panel [contrast ratio ~4.5:1 or better].
- [ ] Menu and HUD motion reads the game's motion tokens [press 60-100 ms, hover 80-120 ms, a panel 150-250 ms; one plain ease-out], moves `transform` and `opacity` only, and never delays input: a press acts at once and the animation follows; the focus ring appears with no transition ([ui-system.md](ui-system.md) §4).
- Avoid: buttons that do not react, mouse-only menus, menus a gamepad cannot drive, unstyled browser defaults.

## 11. Pause

- [ ] Esc/P (and Start on gamepad) pauses gameplay completely (physics, timers, spawns) and dims the game behind a pause panel (no backdrop blur over the game canvas: it re-reads the canvas every frame, which starves software rendering and stalls the playtests' screenshots).
- [ ] Between a run's end and its end card (the death or win beat), pause waits for the card: the result and the best score always arrive, and a Restart or Quit never drops them.
- [ ] Pause offers Resume, Restart, Settings and Quit to title; resume returns control without a stray input.
- [ ] The game auto-pauses when the tab or window loses focus.
- Avoid: timers or enemies that keep running while paused, no way back to the title.

## 12. Settings

- [ ] Volume sliders (master/music/SFX) and mute that apply immediately with a preview sound.
- [ ] A controls reference (what each key does), and remapping if the plan includes it.
- [ ] Accessibility toggles: reduce screenshake/flashes, and others from section 19 that apply.
- [ ] Settings persist (localStorage under a key named after the game) and are reachable from title and pause.
- Avoid: settings that only exist on the title screen, changes that need a reload.
- Build on the starter's own Settings screen (themed, pad-navigable, stored by `save.ts`); a kit-drawn menu of
  `ship: true` knobs only when the game wants the kit to draw and store its Settings (pixelriver-build
  references/pixelriver-editor.md §9).

## 13. Transitions and key beats

- [ ] Every state change has a transition [fade, wipe or slide, 200-400 ms]: title→play, level→level, death→game over, game over→retry.
- [ ] Key beats get a styled moment: "Level clear" / "Wave 5" / "Boss" banners [1.0-1.5 s] in the game's type and palette.
- [ ] Transitions are snappy: the player is back in control fast; long ones can be skipped.
- [ ] Transitions use the game's visual language (palette colors, themed wipes), not a default black fade everywhere.
- [ ] Each transition and banner tells the player something (a new stage, a death, a reward), named on `ui/flow.md` `## Transitions`; a motion with nothing to say is cut.
- Avoid: hard one-frame cuts, silent swaps on important beats, transitions that stall the loop.

## 14. HUD

- [ ] Critical state (health/lives, score, timer, ammo, wave/level) is on screen and legible at a glance.
- [ ] Changing values animate [pop 1.3x + flash, 150-200 ms]; low-health or last-life states look different (color/pulse).
- [ ] HUD sits at the screen edges inside a safe margin; nothing clips or covers the action.
- [ ] HUD styling matches the art direction (font, palette, icons rather than bare labels where possible).
- [ ] All text reads upright and left-to-right with correct values (no mirrored, garbled or overlapping text).
- [ ] No zero-value feedback: a floater, banner or counter change with nothing in it ("-0", "+0", "0 ROLLS") is not shown.
- [ ] One callout per event: each event gets a world floater or a banner, not both, and callouts never stack on one spot or clip behind a HUD panel.
- Avoid: numbers that swap silently, central clutter, low-contrast text in motion, "-0" penalties, the same event announced twice.

## 15. Game over and victory

- [ ] Game over names the cause and shows the run's stats (score, time, kills/level reached, best score).
- [ ] Victory is a celebration: banner, effects, music sting, stats, and credits or a thanks line.
- [ ] Both offer Retry/Play again and Title, selectable by keyboard and mouse; retry restarts cleanly without a page reload.
- [ ] New best scores are celebrated and persisted.
- [ ] The game-over and victory lines state a fact of the run (what ended it and where, the furthest point, the distance to the next goal), never a mood line alone ([words.md](words.md) §4).
- [ ] Credits are one screen reached from the title and from victory, listing every `CREDITS.md` line and each bundled font's licence, and ending with the PixelRiver badge under Tools; nothing is credited over gameplay.
- Avoid: a frozen frame with "Game Over" in default text, a reload as the only way to restart.

## 16. Onboarding and tutorial prompts

- [ ] The first 30 seconds teach the core verbs by doing: contextual prompts ("Space: jump") appear when needed and disappear once the action is performed.
- [ ] Controls are shown on the title or pause screen with the real keys/icons.
- [ ] The first challenge is safe to fail; difficulty ramps after the player has used each verb.
- [ ] New mechanics or enemies get a short introduction (a safe first encounter, a banner, a hint).
- [ ] Every prompt is the key and the verb in the game's one format ("Space: hop"; a title's start prompt may read "Press Space"), with the real binding for the device last used ([words.md](words.md) §3).
- Avoid: a wall of text before play, prompts that never go away, untaught mechanics.

## 17. Asset integration

- [ ] Every visible thing has its designed look: no grey boxes, default-colored rectangles, missing textures or debug outlines.
- [ ] Sizes are consistent with `art/direction.md` and with each other.
- [ ] Pivots are right (things rotate and scale around their center/feet); transparent edges have no halo or box.
- [ ] Every sprite faces the way it moves or acts.
- [ ] Target, reference and draft images are not used inside the game.
- Avoid: placeholder primitives, mismatched styles, stretched or blurry scaling.

## 18. Layout and composition

- [ ] Related elements are grouped (label next to value, icon next to count).
- [ ] Consistent margins and alignment on a shared grid; nothing jammed against an edge.
- [ ] The frame is balanced and the eye lands on the most important thing first.
- [ ] Layout holds at the target aspect ratio and when the window is resized (letterbox or responsive).
- Avoid: overlapping or clipped text, everything crammed into one corner.

## 19. Accessibility basics

- [ ] Text is at least [16 px at 720p logical] for body and HUD labels, with strong contrast.
- [ ] Color is never the only signal for critical information (add shape, icon or text).
- [ ] A reduce-motion option scales screenshake and flashes down (or off); no full-screen flashing faster than 3 per second.
- [ ] Controls are documented in game; one-handed or remappable input where the plan includes it.
- [ ] Under reduce motion every screen's text and buttons are visible at once and in place; only the movement goes.
- Avoid: tiny low-contrast text, red/green-only distinctions, unavoidable strobing.

## 20. Performance

- [ ] A steady 60 fps at peak load (most enemies, particles and effects on screen), measured with a dev-only FPS counter or frame-time log; for WebGL, `pixelriver perf hitch` green (title, Play to playable, every heavy event first use and repeat) is the evidence: tick it with `--evidence perf:hitch` (the newest report, refused while it is not green or older than the last game change).
- [ ] Bullets, particles and enemies are pooled; no per-frame allocations in hot loops; delta time is clamped after tab switches.
- [ ] Textures and sounds are prepared at load, not during gameplay; the first load takes a few seconds at most with a styled loading state if longer.
- [ ] No console errors or warnings during a full play session.
- [ ] The production build fits its download budget [15 MB in all, 2 MB for one file; music compressed, never WAV; no image more than twice the size it is drawn at], measured from `dist/` (`pixelriver ship-check` weight) with the numbers in the final note (`pixelriver-verify` references/playtest.md §10).
- Avoid: framerate dips in the busiest moments, garbage-collection hitches, errors in the console.

## 21. Robustness

- [ ] Restart, retry and returning to the title fully reset state (no leftover enemies, timers or listeners).
- [ ] No softlocks: every state has a way forward or back.
- [ ] Window resize and focus loss are handled (scale to fit; auto-pause).
- [ ] Progress that should persist (best score, settings, unlocks) survives a reload.

## 22. Words

How to write them: [words.md](words.md). On `polish/juice.md` these go under `## HUD and onboarding` and
`## Menus, screens and transitions`.

- [ ] One name per thing: every screen, HUD label, banner, prompt and card uses the name on the word sheet (`design/concept.md` `## Tone`) for the currency, each enemy, pickup, upgrade and stage [0 second names].
- [ ] The title is this game's own, and the tagline says what the player does and where [under 10 words], in the word sheet's words; it would not be true of another game of the genre (the rival test).
- [ ] Upgrade and item text names the change in the game's units ("recharges in 1.2 s (was 2 s)"), and cards with different effects do not share one sentence shape.
- [ ] Every line follows the voice card: humour only where it allows, functional text (settings, prompts, errors) plain.
- [ ] No residue a player can reach: no `TODO`, placeholder in brackets or braces, markdown marks, starter text ("restyle me", "Untitled") or assistant phrasing in any string or in `index.html`.
- [ ] Nothing promises what the build lacks ("Coming soon"), and no invented praise or rating is shown.
- Avoid: an adventure-opener tagline, hype questions, praise that fits any result, a control explained instead of named, "Level 2" in a world that has places.

## 23. One UI system

How to build it: [ui-system.md](ui-system.md). On `polish/juice.md` these go under `## Menus, screens and transitions`.

- [ ] Sizes, spacing, radii, durations and easings are declared once (custom properties on `:root` in the UI stylesheet, the same numbers in one constants module for canvas text) [0 literal values outside it].
- [ ] One size per kind of text on every screen [at most 6 sizes and 2 families in use; each step about 1.25x the next].
- [ ] One button recipe and one panel recipe on every screen [at most 2 button looks, 2 panel radii].
- [ ] One rhythm of motion [at most 6 duration tokens for menus and chrome, HUD feedback reusing them or named; loops and game-time holds not counted; 0 transitions on `width`, `height`, `top`, `left`, `margin` or `padding`; bars fill with `scaleX`].
- [ ] The UI font, title layout, transition and panel style that nothing settled were dealt and recorded on `decisions/ui-picks.md` ([ui-system.md](ui-system.md) §6).
- [ ] Key and controller prompts come from one licensed glyph set; no look-alike of a console maker's button marks or a store badge.
- Avoid: each screen styled on its own, a third button look, a bar that tweens `width`, the same face on every game.

Idea adapted from tasteskill (MIT) by Leonxlnx.
