---
type: Audio Direction
title: Audio direction
description: "How {{title}} sounds: music per scene, the sound effect for every action, mix rules and how audio is implemented."
tags: [audio, music, sfx, direction]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Audio direction

Part of [{{title}}](/game.md). Audio nobody has listened to is reported as unverified, never as done.

## Music

TODO(pixelriver): genre anchor first (a mainstream genre, then the niche flavor), lead instrument and instrumentation, tempo in BPM, and mood as an arc (e.g. "tension building toward a hopeful release"), not a single adjective. Write "No music: <reason>" if intentionally silent.

| Scene | Track / loop | Notes |
|---|---|---|
| TODO(pixelriver): one row per scene (title, gameplay, boss, game over, victory) | | |

## Sound effects

| Action / event | Sound | Notes |
|---|---|---|
| TODO(pixelriver): one row per player action and game event (move, jump, shoot, hit, hurt, death, pickup, UI hover/confirm/back, level clear, game over), with the call site that plays it; one file per sound with pitch/volume jitter, extra variants only for the most frequent sounds | | |

## Mix rules

TODO(pixelriver): loudness targets: music at -16 LUFS ± 2, no file above -1 dBTP true peak, variants of one sound within 4 LU (measured with `pixelriver audio levels`; the per-sound volume trims it suggests, applied in code); relative levels (music under SFX), ducking, max simultaneous voices, pitch variation on repeated sounds, and the master/music/SFX volume and mute settings players get.

## Implementation

TODO(pixelriver): how sound is produced (Web Audio synthesis, audio files in the repo, Howler, engine audio), how audio unlocks on first input in browsers, and where the code lives; then per audio aspect: the method used and why it reaches the sound (one line each).

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
