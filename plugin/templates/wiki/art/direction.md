---
type: Art Direction
title: Art direction
description: "The production spec for how {{title}} looks: palette in layers (key, ramp families by purpose, hierarchy rules, reserved signals), camera, on-screen sizes, silhouettes, shading, animation, UI type, avoid-list and the chosen target frames."
tags: [art, visual, direction]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Art direction

Part of [{{title}}](/game.md). What someone needs to build this game's look and check it: values, not adjectives. "Modern
retro" is no spec. An example: `pixelriver guide interview-guide --section "3. A concrete art direction"`.

## Style

TODO(pixelriver): the atlas style as `- Style: <id> (<name>)`, written by `pixelriver styles use <id>` (never by hand); its tells, defaults and recipe (`pixelriver styles show`) win over the general pixel-art defaults. No atlas style: two sentences on what makes this look its own, and where its richness comes from (light, wear, clutter, layers, motion), also in a simple style.

## Palette

Four layers, each colour with its purpose. A pixel-art game names ramps: their anchors seed the ramps, never cap the
palette. A flat-colour game fills the same layers with single colours. Every colour is `#RRGGBB`:
`pixelriver sprite check --palette` and `pixelriver sprite clean --palette` read this page's hexes.

### Key

TODO(pixelriver): how dark the frame runs and where the dark sits, the dominant hue family and temperature, the saturation ceiling, the hero's accents (at least as saturated as anything else), the ambient (shadow) hue and the key light's hue, each with its `#RRGGBB`. A style with a value key brings its own (`pixelriver styles show`). A state at another level (a daylight level, the title), or a style without one, gets a line `pixelriver pixel stats --key <state>` can check, the parts alone: `- Value key (gameplay): mean luminance 100-136 · near-black (luminance < 40) at least 13% of pixels · near-black (luminance < 40) at most 21% of pixels`; also `<top|middle|bottom> third mean luminance at most <n>` (or `at least <n>`) and `colours in a code-drawn frame at least <n>`. Take the numbers from the picked target (`pixelriver pixel stats <target> --height auto --style <id>`): its mean with 15% either side (10 at least) and its near-black share as a band, since a mean alone is met by a flattened frame too.

### Ramp families

| Family | Ramp | Purpose | Anchors (dark to light) | Steps | Used on | Value range | Never |
|---|---|---|---|---|---|---|---|
| TODO(pixelriver): one row per ramp: environment (sky, haze, far layers, each terrain), characters (hero, threats, others), pickups, light, effects, UI. Steps: 5-8 for a pixel-art ramp, 1 for a flat colour. Anchors sampled from the target say so. An additive light has a row of its own whose Ramp ends in `+` (`fire+ (additive)`: dim, left out of `--palette` checks). Never: what it must not do ("brighter than the hero") | | | | | | | |

### Ramp steps

Every step of every ramp, dark to light, one line per ramp: `- <ramp>: #RRGGBB #RRGGBB …`. The build writes them when it grows the ramps, before any `--palette` check or clean, with `pixelriver wiki append art/direction.md --section "Ramp steps" --replace --stdin` (the steps take this paragraph's place); until then `--palette` reads only the anchors. A flat-colour game writes "None: every family is a single colour."

### Hierarchy rules

TODO(pixelriver): one checkable line each: value ("background < terrain < characters and pickups"), saturation, temperature ("warm = light and the hero, cold = air"), contrast between layers. A readability rule the creator wrote outranks values sampled from a picture: the hero is never darkened to match one.

### Reserved signals

TODO(pixelriver): the colours kept for meaning (danger, pickup, interactable), one line each, `- #RRGGBB name: what it means` (`pixelriver compare` and `pixelriver pixel stats` measure each one's share of the frame); never used to decorate.

## Camera and perspective

TODO(pixelriver): 2D or 3D, the gameplay plane, camera type, angle and movement (e.g. "side-on 2D, follows with 15% look-ahead"; "3D third-person, 60° FOV, behind and above").

## Resolution and on-screen sizes

TODO(pixelriver): logical resolution and scaling rule ("1280x720 logical, letterboxed" for smooth art; "640x360 logical, whole-number device-pixel scale" for pixel art), and the size of the player, enemies, pickups, tiles and HUD text in px and as a share of the frame's height (`pixelriver pixel stats <frame> --item hero=<x,y,w,h>` measures both). The creator's picture's grid and sizes win over the style's default: record the departure.

## Silhouettes and readability

TODO(pixelriver): how player, threats, projectiles and pickups stay tellable apart at a glance; then `- Play lane: <where gameplay objects move>`: nothing decorative in it brighter or more saturated than a pickup, no large bright shape behind moving objects, every gameplay kind at least 20 L* from what it passes in front of; then `- Value plan (L*): background <lo>-<hi> · play lane <n> · player <n> · threats <n> · pickups <n>`, read off the target frame or planned from the palette, checked on a capture with `pixelriver pixel stats <capture> --item <name>=<x,y,w,h>`.

## Shading and lighting

TODO(pixelriver): rendering style (flat, cel, pixel ramps, low-poly, painted…), light direction, shadows and contact shadows, atmosphere, glow; a dither that departs from the style's. A light budget of the game's own: `- Light budget: at most <n> warm lights in view · warm-lit at most <p>% of the frame` (`pixelriver pixel stats` reads it).

## Animation style

TODO(pixelriver): frame counts or tween style, squash and stretch, what moves when nobody plays (wind, water, breathing), idle/move/attack/hit. A timing, speed or position the code reads is a knob row on design/feel.md `## Tuning`, linked from here and never restated.

## UI typography

TODO(pixelriver): fonts (web-safe or a bundled file, with its license) and colour roles; one type scale as a table | Role | Size at 720 logical | Weight | Font |; what the interface is made of in this world and how a chosen thing shows, both from the idea on /ui/flow.md, never from a kit (`pixelriver guide ui-system` has the limits).

## Avoid

TODO(pixelriver): what the look must not have (e.g. "gradients on sprites", "default system font", "single-colour ground", "an empty sky", "rounded translucent HUD cards").

## Target frames

TODO(pixelriver): the locked lead of each state as `![<state it shows>](targets/<state>.png)` with one caption line (what it settles), written at the lock; "Pending lock (round <r>): <draft paths>" while the look review runs; or "No target frame: <reason / fallback chosen>". Unlocked candidates stay in .pixelriver/drafts/images/ and are never the bar. What the images mean for the game: the Game Targets list (/targets/game-targets.md, generated).

## Look breakdown

TODO(pixelriver): "Pending the target pick" until the pick; after it one "### <aspect>" per art aspect (named as in pixelriver bakeoff new and pixelriver/project.json aspects) with five lines: "- Look:" the features that make the target look that way, the deciding ones first; "- Methods:" each usable method and why it can or cannot reach that; "- Decision:" the clear fit and why, or a bake-off of the 2-3 credible ones; "- Winner:" the source that won; "- Still differs:" what still differs in the running game and what was done; for a 3D family also "- Class:" how it is made in plain words (a target image does not decide it: tell the user). Winner and Still differs say "pending (art trial)" until known; for art drawn in code Winner names the code and Still differs waits as "pending (critic round: drawn in code, no art trial)". Nothing is pending at Finishing. No art aspects: "n/a: <reason>" (pixelriver guide matching-the-look).

## Art trial

Not run yet (keep this line until the first art trial, or replace it with "n/a: <reason>"; art drawn in code: "n/a: drawn in code, no bulk spend; look judged in the critic round", but a hero or another character on screen most of the time gets a trial against a generated one when the look is painted or detailed and an image provider is approved): before a family is made in bulk by a paid or generated method, one representative asset of it at game scale in the running game, accepted, as "### <family>" with "- Representative:", "- Covers:", "- Checks:" (pixelriver model check for 3D), "- Strip:" (idle, move, turn, attack, hurt in the game camera for a character) and "- accepted: <evidence>" (or "- rejected: <why>", "- pending: <what is left>"; method: pixelriver-target-art references/art-trial.md).

## Target match

Not filled yet (Finishing 3; keep this line until then. No target frame: "n/a: no target frame". With Game Targets, once pixelriver targets check is complete, a link to /targets/game-targets.md): at Finishing (and after each critic round), from capture-vs-target sheets (`pixelriver compare <capture> <target>`): one row per gradeable axis (palette, silhouette, scale, composition, contrast, lighting direction, UI legibility, visual density) as | Axis | Gap | Game change |; matching an offline render pixel for pixel is not the goal, but bare surfaces, flat light, missing contact shadows, repeated textures, empty distance and still scenery are gaps; a hero element (water, fire, smoke, hair: `pixelriver scene regions --hero`) is judged technique by technique in its close-up.

## Asset production

TODO(pixelriver): how the art gets made per aspect, the style block every asset prompt or drawing routine shares, and where the files live. Target frames never ship inside the game.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
