---
type: Art Direction
title: Art direction
description: "The production spec for how {{title}} looks: palette in layers (key, ramp families by purpose, hierarchy rules, reserved signals), camera, on-screen sizes, silhouettes, shading, animation, UI type, avoid-list and the chosen target frames."
tags: [art, visual, direction]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Art direction

Part of [{{title}}](/game.md). An empty palette and adjectives such as "modern retro" are not a
production spec: every section below needs values someone can build to and check.

## Style

TODO(pixelriver): the atlas style as `- Style: <id> (<name>)`, written by `pixelriver styles use <id> --from pick|picture|named [--why "<reasons and departures>"]` (never by hand) when the style round settles it, when the creator's picture is matched to its closest style, or when the user names one; its tells, defaults and recipe (`pixelriver styles show`) win over the generic pixel-art defaults.

## Palette

Four layers, each colour with its purpose and context. A pixel-art game names ramps: their anchors seed the ramps,
never cap the palette (the build grows each ramp to its full steps and writes every step under Ramp steps). A flat-colour game fills
the same layers with single colours. Write every colour as `#RRGGBB`: `pixelriver sprite check --palette` and
`pixelriver sprite clean --palette` read this page's hexes.

### Key

TODO(pixelriver): the frame's value and colour key: the value band (the style's value key when it has one, `pixelriver styles show`: mean luminance and near-black share; else e.g. "mid-key, backgrounds below 40% luminance") and its structure, where the dark sits (the thirds' mean luminance, e.g. "the bottom third at most 24": a frame can be in key with a grey lower half; the play band lit only on cap stones, lights and the hero), the dominant hue family and temperature, the saturation ceiling, the hero's accents (at least as saturated as anything else on screen: the creator's readability hierarchy sets the hero's ramps, never a target picture's soft pixels), the ambient (shadow) hue and the key light's hue, each with its `#RRGGBB`. The style's value key holds the main gameplay frames; a state that runs at another level (a daylight level, a lit interior, the title) gets its own line, `- Value key (<state>): <parts as pixelriver styles show prints them>` (one line, the parts alone: words about it go on the line before; `pixelriver wiki lint` checks it as `pixel stats` reads it), and `- Value key (gameplay): …` replaces the style's when the user chose another level; a style that names no value key gets the game's own gameplay line, written from the picked target's measured mean luminance and near-black share (`pixelriver pixel stats <target> --height auto --style <id>`; to start from: the measured mean, 15% of it either side and never less than 10, in whole numbers, so a target at 118 gives `mean luminance 100-136`; then the near-black share as a band around the target's, since a mean alone is met by a flattened frame too: `near-black (luminance < 40) at least 13% of pixels · near-black (luminance < 40) at most 21% of pixels`; the parts: `mean luminance <lo>-<hi>`, `near-black (luminance < <n>) at least <p>% of pixels`, `… at most <p>% of pixels`, `<top|middle|bottom> third mean luminance at most <n>` or `at least <n>`, `colours in a code-drawn frame at least <n>`); `pixelriver pixel stats --key <state>` checks a frame against it.

### Ramp families

| Family | Ramp | Purpose | Anchors (dark to light) | Steps | Used on | Value range | Never |
|---|---|---|---|---|---|---|---|
| TODO(pixelriver): one row per ramp, grouped by family: environment (sky and air, fog and haze, far layers, each terrain material), characters (the hero, threats, others), pickups and interactables, light (each light family: its placed colours, and its additive colours in a row of their own whose Ramp says additive or ends in +, e.g. `fire+ (additive)`: dim, since they add to what is under them, and left out of `--palette` checks), effects, UI (text, panels, HUD accents). Anchors as `#RRGGBB`, dark to light (a creator's palette named without values keeps its names, with anchors sampled from the target and said so); Steps the full count (5-8 for a pixel-art ramp; 1 for a flat colour); Value range where it sits in the frame (e.g. "the darkest three steps"); Never what it must not do (e.g. "never brighter than the hero") | | | | | | | |

### Ramp steps

Every step of every ramp, dark to light, one line per ramp: `- <ramp>: #RRGGBB #RRGGBB …`. The build writes them when it grows the ramps, before any `--palette` check or clean, with `pixelriver wiki append art/direction.md --section "Ramp steps" --replace --stdin` (the steps take this paragraph's place); until then `--palette` reads only the anchors. A flat-colour game writes "None: every family is a single colour."

### Hierarchy rules

TODO(pixelriver): one checkable line each: value (e.g. "background < terrain < characters and pickups"), saturation (strong colour only where it means something), temperature (e.g. "warm = light and the hero, cold = air") and the contrast between layers. The creator's written readability rule (e.g. "the player the highest-contrast element") outranks values sampled from a target picture: the hero is never darkened to match one.

### Reserved signals

TODO(pixelriver): the colours kept for meaning (danger, pickup, interactable, any the game adds), one line each, `- #RRGGBB name: what it means` (`pixelriver compare` and `pixelriver pixel stats` measure each hex's share of the frame); never used to decorate.

## Camera and perspective

TODO(pixelriver): 2D or 3D graphics, gameplay plane, camera type and angle (e.g. "side-on 2D, camera follows the player with 15% look-ahead"; "3D third-person, 60° FOV, behind and above").

## Resolution and on-screen sizes

TODO(pixelriver): logical resolution and scaling rule (e.g. "1280x720 logical, letterboxed" for smooth art; "640x360 logical, whole-number device-pixel scale" for pixel art), and the on-screen size of key things in px and as a share of the frame's height (player, enemies, pickups, tiles, HUD text; `pixelriver pixel stats <frame> --item hero=<x,y,w,h>` measures both). The creator's picture's measured grid and sizes win over the style's default resolution: record the departure.

## Silhouettes and readability

TODO(pixelriver): how player, threats, projectiles and pickups stay tellable apart at a glance (shape language, outline, value contrast); then `- Play lane: <where gameplay objects move>`: no decoration in it brighter or more saturated than a pickup, no large bright shape (a sun, a glow) behind moving objects, and every gameplay kind at least 20 L* from what it passes in front of; then `- Value plan (L*): background <lo>-<hi> · play lane <n> · player <n> · threats <n> · pickups <n>`, each group's fill in CIE L*, read off the target frame or planned from the palette when there is no target frame (pixelriver-target-art references/code-art.md §1 and §8; per kind, where the Key's value key is the whole frame), each kind's separation measured on a capture with `pixelriver pixel stats <capture> --item <name>=<x,y,w,h>`.

## Shading and lighting

TODO(pixelriver): rendering style (flat, cel, pixel art with N-color ramps, low-poly with vertex color…), light direction, shadows, glow/bloom use; the dither style when it departs from the style's default (the pixel kit starts in the style's); the light budget when the game sets its own (a style's recipe gives the default), as `- Light budget: at most <n> warm lights in view · warm-lit at most <p>% of the frame` (either part alone; `pixelriver pixel stats` reads it). A gameplay timing, speed or position the code reads (a pulse, a flash) is a knob row on design/feel.md `## Tuning`, linked from here, never restated; a style's light and fog layout stays here.

## Animation style

TODO(pixelriver): frame counts or tween style, squash-and-stretch, idle/move/attack/hit states (e.g. "hits flash white"). Every gameplay timing, speed and position (a hit flash, an attack window, a move speed) is a knob row on design/feel.md `## Tuning`, linked from here, never restated.

## UI typography

TODO(pixelriver): font families (web-safe or bundled file, with its license) and color roles from the palette; the type scale as a table | Role | Size at 720 logical | Weight | Font | (title, heading, HUD value, body, label: one size per kind of text on every screen, each step about 1.25x the next); the spacing steps (one list every gap, margin and padding uses); one button recipe and one panel recipe (fill, border, radius, padding) used on every screen; a font or panel style that neither the user nor the target settled is marked "(dealt: seed <n>, option <k> of <m>)" (pixelriver-polish references/ui-system.md).

## Avoid

TODO(pixelriver): bullet list of things the look must not have (e.g. "gradients on sprites", "pure black backgrounds", "default system font", "placeholder rectangles").

## Target frames

TODO(pixelriver): the locked lead image of each state as `![<state it shows>](targets/<state>.png)` with one caption line each (state, what it settles), written at the lock (pixelriver targets lock; alternates in targets/alternates/, subject images in targets/subjects/<slug>/); "Pending lock (round <r>): <draft paths>" while the look review runs; or "No target frame: <reason / fallback chosen>". Unlocked candidates stay in .pixelriver/drafts/images/ and are never the bar. What the images mean for the game is the Game Targets list (/targets/game-targets.md, generated by pixelriver targets).

## Look breakdown

TODO(pixelriver): "Pending the target pick" until the pick; right after it, one "### <aspect>" per art aspect (named as in pixelriver bakeoff new and pixelriver/project.json aspects) with five lines: "- Look:" what makes the target look that way (rendering style, shading and light, edges and line, palette, texture and detail density, camera, motion; the deciding features first); "- Methods:" each usable method and why it can or cannot reach that look; "- Decision:" the one that clearly fits and why, or a bake-off of the 2-3 credible ones; "- Winner:" the source that won; "- Still differs:" what still differs from the target in the running game, and what was done and, for a 3D family, "- Class:" how it is made (reference only, drawn in code, imported model, rigged and animated model, textured production model, or other words; a target image does not decide it: tell the user) (Winner and Still differs say "pending (art trial)" until known; art drawn in code, with no art trial: Winner names the code that draws it, and Still differs is written from an in-game capture beside the target, or the written direction with no target frame, at the milestone close (until then "pending (critic round: drawn in code, no art trial)"), never "pending (art trial)"; at Finishing no line is pending; a game with no art aspects: "n/a: <reason>"; method: pixelriver-target-art references/matching-the-look.md).

## Art trial

Not run yet (keep this line until the first art trial, or replace it with "n/a: <reason>"; art drawn in code: "n/a: drawn in code, no bulk spend; look judged in the critic round"): before a family is made in bulk by a paid or generated method, one representative asset of it at game scale in the running game, accepted, as "### <family>" with "- Representative:", "- Covers:", "- Checks:" (pixelriver model check for 3D), "- Strip:" (idle, move, turn, attack, hurt in the game camera for a character) and "- accepted: <evidence>" (or "- rejected: <why>", "- pending: <what is left>"; method: pixelriver-target-art references/art-trial.md).

## Target match

Not filled yet (Finishing 3; keep this line until then. No target frame: "n/a: no target frame". With Game Targets, once pixelriver targets check is complete, a link to /targets/game-targets.md): at Finishing (and after each critic round), from capture-vs-target sheets (`pixelriver compare <capture> <target>`): one row per gradeable axis (palette, silhouette, scale, composition, contrast, lighting direction, UI legibility, visual density) as | Axis | Gap | Game change |; render fidelity is never a gap, except for a hero element (water, fire, smoke, hair: `pixelriver scene regions --hero`), judged per technique in its close-up.

## Asset production

TODO(pixelriver): how in-game art gets made, per aspect as decided under Look breakdown (generated with `pixelriver image --purpose asset`, drawn in code/procedurally, 3D models, or provided by the user), the shared style block used in every asset prompt or drawing routine, and where files live in the repo. Target frames never ship inside the game.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
