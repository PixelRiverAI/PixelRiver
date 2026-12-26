# The floor: what players notice when it is missing

Not a to-do list for making a game special: that is the five claims only your game could make (SKILL.md, Plan it). These
are the faults a reviewer will circle in red, and the numbers PixelRiver measures. Take the ones this game needs into
`polish/juice.md`, rewritten with its names, colours and numbers. Values in brackets are starting points
([recipes.md](recipes.md)). Other pages cite these sections by number.

**What proves an item.** A command's output proves these: steady frames and hitches (`pixelriver perf hitch`), text and
tap-target sizes (the playtest `legibility` block), few text sizes and no layout animation (the playtest `ui-system`
line), every sound starting (`pixelriver audio coverage`), levels (`pixelriver audio levels`), an input reaching its
effect (a scenario), every action on pad and touch (`pixelriver ship-check` input-coverage), player-facing text free of
residue (`pixelriver ship-check` words). Everything else needs a capture you opened: tick it from the capture, never
from the code.

## 1. Input and game feel

- [ ] Every input has a visible response within one frame; movement has weight; the camera never jitters.
- [ ] Platformers: coyote time [100 ms], jump buffer [120 ms], variable jump height, faster fall than rise.

## 2. Impact, damage and death

- [ ] Hits have weight: hit-stop [40-80 ms, scaled with damage] or shake, and the thing hit reacts.
- [ ] The player taking damage is unmistakable, and followed by brief invulnerability [0.6-1.0 s] that shows.
- [ ] A scratch and a kill do not get the same reaction.

## 3. Motion, facing and animation

- [ ] Characters face their travel or aim in every supported heading, and feet do not slide.
- [ ] Idle, move, attack, hurt and death look different; no stale pose after release.
- [ ] Attached effects track their object and end when it dies.

## 4. Particles and VFX

- [ ] Each kind of event has its own effect, from the palette, at the point it happened; live particles stay readable
  [cap 300-500].

## 5. Screen effects

- [ ] Shake decays smoothly and obeys the reduce-shake setting; no flash is brighter than the play; nothing hides a threat.
- [ ] The background has depth and movement, lower in contrast than anything the player tracks.

## 6. Enemy telegraphs and readability

- [ ] Every attack has a wind-up the player can read [0.3-0.8 s]: a pose, flash, glow, sound or ground marker.
- [ ] The most dangerous thing on screen is the most salient, and the player is always findable at a glance.
- [ ] Player, enemies, both sides' shots and pickups are tellable apart by shape and colour, even mid-chaos.

## 7. Sound effects

- [ ] Every player action, game event and UI action has a sound, all of one sonic palette.
- [ ] One file per sound with play-time jitter [pitch +/-5-8%], plus [2-3 variants] only for the most frequent; every
  extra file must be covered and level-matched ([audio-checks.md](audio-checks.md) section 5).

## 8. Music, mix and audio settings

- [ ] Music plays on the title and in play, loops without a seam, and changes with the state of the game.
- [ ] Levels are measured: music at [-16 LUFS ± 2], no file above [-1 dBTP true peak], variants within [4 LU];
  `pixelriver audio levels` shows no flag, or each flag's trim is applied ([audio-checks.md](audio-checks.md)).
- [ ] Audio starts on the first input (the browser's autoplay rule) without an error or a missed first sound.
- [ ] Master, music and SFX volume and mute are in settings, a mute key [M] works in play, and choices survive a reload.
- [ ] The report says which sounds were verified to start (`pixelriver audio coverage --write`) and how quality was judged:
  what `pixelriver listen` heard, else "unverified by ear".

## 9. Title screen

- [ ] The title could belong to no other game, the world is alive in it, and a new player starts within seconds
  (`pixelriver guide interface-design`).

## 10. Menus

- [ ] Title, pause and settings pass the swap test: a fresh reader who sees only the picture, the name covered, says
  what kind of game this is and names no other game that could use it (`pixelriver guide ui-review`).
- [ ] Every menu works with mouse, touch, keyboard (arrows/WASD, Enter/Space, Esc to go back) and gamepad (d-pad or left
  stick, A confirms, B goes back, Start pauses); in any layout the focus reaches everything and is always visible.
- [ ] A press acts at once and the animation follows ([ui-system.md](ui-system.md) §2).

## 11. Pause

- [ ] Esc/P and Start stop everything (physics, timers, spawns), and so does losing focus; coming back brings no stray
  input. From there the player can go on, start over, leave and reach everything of §12.
- [ ] What stopping looks like is this game's own. No backdrop blur over the canvas: it re-reads the canvas every frame,
  which starves software rendering and stalls playtest screenshots.
- [ ] Between a run's end and its end card (the death or win beat) pause waits for the card: the result and the best score
  always arrive, and starting over or leaving never drops them.

## 12. Settings

- [ ] The loudness (all, music, sounds), mute, the toggles of §19 and the controls can be changed on every device, from
  the title and in the middle of a run; each change is heard or seen as it is made, and kept in localStorage under a key
  named after the game.

## 13. Transitions and key beats

- [ ] No hard one-frame cut between states [200-400 ms, skippable when longer], in the game's own visual language.
- [ ] Each transition and banner tells the player something, named on `ui/flow.md` `## Transitions`; one with nothing to
  say is cut.

## 14. HUD

- [ ] Critical state is legible at a glance, inside a safe margin, and covers no action; a changed value shows that it
  changed; low health or a last life looks different.
- [ ] No zero-value feedback: a floater, banner or counter change with nothing in it ("-0", "+0", "0 ROLLS") is not shown.
- [ ] One callout per event: a world floater or a banner, not both; callouts never stack on one spot or clip behind the
  HUD.
- [ ] Text reads upright with correct values: nothing mirrored, garbled, cut short or overlapping.

## 15. Game over and victory

- [ ] The end of a run names its cause and shows the run's stats and best score; from every ending one can try again or
  leave, and a retry restarts cleanly without a page reload.
- [ ] The end lines state a fact of the run, never a mood line alone ([words.md](words.md) §4).
- [ ] Victory is a celebration of its own; a new best is marked and saved.
- [ ] The credits are reached from the title and from victory, list every `CREDITS.md` line and each bundled
  font's licence, and end with the PixelRiver badge under Tools; nothing is credited over gameplay.

## 16. Onboarding and tutorial prompts

- [ ] The first 30 seconds teach the core verbs by doing; a prompt shows when its action becomes possible and goes once it
  is done.
- [ ] The first challenge is safe to fail; a new mechanic or enemy is met safely first.
- [ ] A prompt is the key and the verb, with the real binding for the device last used ([words.md](words.md) §3).

## 17. Asset integration

- [ ] Nothing on screen is a placeholder, a debug outline or a target, reference or draft image.
- [ ] Sizes agree with `art/direction.md` and with each other; pivots are right; no halo or box around a cut-out.

## 18. Layout and composition

- [ ] The eye lands on the most important thing first; nothing overlaps or clips.
- [ ] The layout holds at every size `pixelriver playtest . --sizes auto` names and when the window is resized.

## 19. Accessibility basics

- [ ] Body text and HUD labels are at least [16 px at 720p logical], with strong contrast.
- [ ] Colour is never the only signal for critical information.
- [ ] A reduce-motion option (and `prefers-reduced-motion`) turns shake and flashes down; no full-screen flash runs faster
  than 3 per second; every screen's text and buttons are in place and visible at once, only the movement goes.
- [ ] Controls are documented in the game.

## 20. Performance

- [ ] A steady 60 fps at peak load. For WebGL the evidence is `pixelriver perf hitch` green (title, Play to playable, every
  heavy event, first use and repeat): `--evidence perf:hitch` (the newest report, refused while it is not green or older
  than the last game change).
- [ ] No console errors or warnings in a full play session; nothing is loaded or compiled in the middle of play.
- [ ] The production build fits its download budget [15 MB in all, 2 MB for one file; music compressed, never WAV; no image
  more than twice the size it is drawn at], measured from `dist/` (`pixelriver ship-check` weight), with the numbers in
  the final note (`pixelriver-verify` references/playtest.md §10).

## 21. Robustness

- [ ] Restart, retry and returning to the title reset everything (no leftover enemies, timers or listeners).
- [ ] Every state has a way forward or back; resize and focus loss are handled; best score, settings and unlocks survive a
  reload.

## 22. Words

How to write them: [words.md](words.md).

- [ ] One name per thing on every screen, from the word sheet (`design/concept.md` `## Tone`) [0 second names].
- [ ] The title is this game's own, and the tagline would not be true of another game of the genre [under 10 words].
- [ ] Upgrade and item text names the change in the game's units; cards with different effects do not share one shape.
- [ ] No residue a player can reach: `TODO`, brackets or braces, markdown marks, starter text ("restyle me", "Untitled"),
  assistant phrasing, a promise of absent content or invented praise.

## 23. Reading and speed

The limits and why: [ui-system.md](ui-system.md) §3.

- [ ] At most [6 font sizes on one screen, 2 families]; nothing animates `width`, `height`, `top` or `left`.
- [ ] Key and controller prompts come from one licensed glyph set; no look-alike of a console maker's button marks or a
  store badge.

Idea adapted from tasteskill (MIT) by Leonxlnx.
