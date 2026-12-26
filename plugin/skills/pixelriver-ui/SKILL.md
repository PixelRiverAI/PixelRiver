---
name: pixelriver-ui
description: Design a game's title, pause, settings, HUD and touch controls so they could belong to no other game, and check them in play. Use after choosing a look in PixelRiver, before the first playable milestone, when an existing game needs a new interface, when its menus look like every other game's, or when feedback, inventory or navigation is hard to read.
license: PixelRiver License 1.1 (LICENSE at the plugin root)
---

# Make the interface part of the game

## Calling the PixelRiver CLI

Run `pixelriver <command>` in the shell; on Windows use the Bash tool, PowerShell may not have it. Not found: use the
path on the session-start `PixelRiver CLI:` line, else `node "<this skill's folder>/../../cli/pixelriver.mjs"`.
`pixelriver guide <name> --section "<heading>"` prints part of a reference page, `--all` a long one whole. Load another
PixelRiver skill with your host's skill tool; a host with none reads `<this skill's folder>/../<name>/SKILL.md`. In prompts
for helpers and in committed scripts write bare `pixelriver`, never a versioned plugin path.

## The menu is a place, a thing or an act in this game's world

Title, pause and settings are the part most often left to habit, and then every game has the same ones. Make them what
players talk about: opening the menu, moving in it and leaving it feel like playing. PixelRiver ships behaviour (focus,
press, hold, back, values, every device) and, on purpose, no look and no example. The design is yours.

1. Read `pixelriver wiki brief ui art design` and open the locked frames.
2. **The idea before any code**: several, the obvious ones thrown away, one kept because it could not move to another
   game. Title, pause, settings, results and HUD follow from it, and each does something of its own:
   [Interface design](references/interface-design.md).
3. **Give it its own time** in the plan, about a level's worth, its own target frames (title, pause and settings, not
   only gameplay) and, where helpers exist, its own designer.
4. **Check it** with the swap test and in play, before the first milestone closes and whenever a screen changes:
   [UI review](references/ui-review.md). Fix the weakest part first; the evidence and what is left go in
   `polish/juice.md`.

In an existing game look at its screens first, and keep what its players rely on: keys, saves and names.
