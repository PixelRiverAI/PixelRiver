---
type: Enemy
title: "{{title}}"
description: "TODO(pixelriver): one sentence: what this enemy does and why the player must respect it."
tags: [world, enemy]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# {{title}}

Part of the [game wiki](/game.md). TODO(pixelriver): link this page from /game.md (World and content) or the levels that use it; an unlinked page is an orphan.

## Behavior

TODO(pixelriver): movement and attack pattern as a state machine or sequence (e.g. "patrol → spot within 200 px → wind-up 0.4 s → lunge → 1 s recovery").

## Telegraph

TODO(pixelriver): what the player sees and hears before each attack lands (flash, pose, sound, ground marker) and how long they have to react.

## Stats

| Stat | Value |
|---|---|
| TODO(pixelriver): HP, damage, speed (px/s), attack range, cooldown, score/drop value | |

## Counterplay

TODO(pixelriver): how a player beats it (dodge timing, weak point, safe zone) and what it teaches.

## Look

TODO(pixelriver): silhouette, on-screen size in px, palette hexes from /art/direction.md, hit and death effects; it must read as a threat at a glance.

## Implementation

TODO(pixelriver): code paths, asset files, which levels or waves spawn it, and how to reach it in a playtest. Until the code exists, write "Not built yet (planned: M<n>)" and name no files.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
