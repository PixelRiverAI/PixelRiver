---
type: Progression
title: Progression
description: "The content of {{title}}: roster of content kinds with counts, the authored sequence, goal cadence, difficulty curve, economy, minutes per segment and the gameplay checklist."
tags: [design, progression, content, difficulty, goals]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# Progression

Part of [{{title}}](/game.md). Scope limits are on [Scope](/design/scope.md).

## Content roster

One row per content kind: threat, enemy or obstacle kinds; pickups and power-ups; authored stages; bosses or elites; goal systems (missions, medals); meta unlocks (cosmetic skins are never a roster kind). Counts are the user's own numbers wherever they gave one (as on `design/scope.md` `## Asked for`), otherwise the genre set in the `pixelriver-new-game` reference `genre-content.md`.

| Kind | Count | Members and how each changes play |
|---|---|---|
| TODO(pixelriver): e.g. Obstacle kinds | 5 | log: jump · low branch: slide · gap: long jump · boulder: switch lane · crumbling bridge: keep moving |

TODO(pixelriver): at least 3 kinds. Each member changes what the player does (a recolor or a faster copy is not a new kind). Each kind is an acceptance criterion in /plan.md, seen in play. A genre-standard kind left out needs a design reason in /design/scope.md (`- Power-ups — design reason: one-button purity`); "not asked" is not a reason. If the user asked for a minimal game, write the line `minimal-by-request: <their words>` here instead.

## Content list

TODO(pixelriver): the authored sequence: every level / wave / stage / arena in order with its name, what makes it different and which roster members it introduces (e.g. "Canyon (stage 2, from 45 s): adds gaps and boulders, dusk palette"), each linking its page once created (/world/levels/<slug>.md).

## Goals

TODO(pixelriver): what the player is working toward minute by minute: a new goal or reward every 1-2 minutes (stage banner, medal, unlock, mission, upgrade), with the minute or score each lands at; for endless games the missions (how many active, pool size) or medal thresholds and where the next target is shown; what persists between runs.

## Difficulty curve

TODO(pixelriver): how challenge rises and where it breathes (e.g. "new enemy type every 2 waves; wave 5 is a breather; boss at wave 10"), with the knobs that change (spawn rate, enemy HP, speed: knobs in defineKnobs, so the owner tunes them in the play window's Tune tab; named as their feel rows name them: the knob's key path or constant name). Difficulty is measured, not felt: set a target clumsy-bot outcome per band (early bands the bot usually clears, middle 30-60% wins, late 10-30%; for endless play, time or score bands), run bot sweeps on several seeds at each content milestone, tune to the band and write the numbers below. "n/a: <reason>" only for a game with no failure.

| Band | Target clumsy-bot outcome | Measured | Knobs |
|---|---|---|---|
| TODO(pixelriver): e.g. Levels 1-5 | bot wins 70-90% | 8 of 10 seeds won (sweep 2026-10-17) | spawn 1.2/s, 3 colors |

## Economy and upgrades

TODO(pixelriver): currencies, rewards, costs and upgrade list with numbers; write "None." if the game has no economy.

## Estimated minutes per segment

| Segment | Minutes | Notes |
|---|---|---|
| TODO(pixelriver): one row per segment; the total should match the target playtime on /design/scope.md | | |

## Gameplay checklist

TODO(pixelriver): at least 6 checkable claims about this game from the `pixelriver-polish` gameplay catalog (variety, goals, pacing, threat readability, and multiplayer fairness when it applies), each with this game's names and numbers, as "- [ ] <claim>". Tick each only with evidence from the running game: "- [x] <claim> — evidence: <screenshot path, bot median, or scenario / playtest-state numbers (the test hook's on the n/a path)>". Write "n/a: <reason>" for a catalog section that truly does not apply.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
