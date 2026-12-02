---
type: UI Flow
title: UI flow
description: "Every screen of {{title}} (boot, title, menus, settings, pause, HUD, game over, victory), what each shows, and how they connect."
tags: [ui, menus, hud, flow]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# UI flow

Part of [{{title}}](/game.md). Look and type come from [Art direction](/art/direction.md).

## Screens

| Screen | Shows | Entered from | Exits to |
|---|---|---|---|
| Boot / title | TODO(pixelriver): logo or title treatment, start prompt, ambient motion | launch | TODO(pixelriver) |
| Main menu | TODO(pixelriver): items (Play, Settings, Credits…) or "merged into title" | TODO(pixelriver) | TODO(pixelriver) |
| Settings | TODO(pixelriver): volume (master/music/SFX), mute, controls help, accessibility toggles (the starter's own screen, stored by its save.ts; a kit-drawn menu of `ship: true` knobs only when the game chooses one: pixelriver-build references/pixelriver-editor.md §9) | TODO(pixelriver) | TODO(pixelriver) |
| HUD (gameplay) | TODO(pixelriver): every readout and where it sits (see HUD below) | TODO(pixelriver) | TODO(pixelriver) |
| Pause | TODO(pixelriver): resume, restart, settings, quit to title | TODO(pixelriver) | TODO(pixelriver) |
| Game over | TODO(pixelriver): cause, stats of the run, retry and title options | TODO(pixelriver) | TODO(pixelriver) |
| Victory / credits | TODO(pixelriver): final stats, credits, return to title | TODO(pixelriver) | TODO(pixelriver) |

TODO(pixelriver): delete rows this game truly does not have and add any it does (shop, level select, dialogue, inventory).

## HUD

TODO(pixelriver): each readout (score, health, timer, ammo, combo, minimap…), its corner or edge, size in px, and how it reacts when it changes (pop, flash, color shift).

## Transitions

TODO(pixelriver): how each screen change happens (fade, wipe, slide, zoom) with duration in ms and what it tells the player (a new stage, a death, a reward); key beats (level clear, death, victory) get a styled moment, never a silent cut; the motion times for press, hover, panel and screen that every menu and the HUD share.

## Navigation and input

TODO(pixelriver): how menus are driven (mouse, keyboard arrows + Enter/Esc, gamepad, touch), hover/focus/press states, and the pause key.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
