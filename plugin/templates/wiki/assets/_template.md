---
type: Asset
title: "{{title}}"
description: "TODO(pixelriver): one sentence: what this asset (or asset family) is and where it appears in the game."
tags: [asset]
status: draft
generated: { by: "{{generated_by}}", at: "{{datetime}}" }
---

# {{title}}

Part of the [game wiki](/game.md). TODO(pixelriver): link this page from /art/direction.md (Asset production) or the page of the thing it depicts; an unlinked page is an orphan.

## Files

TODO(pixelriver): repo paths of the shipped files (e.g. `public/assets/sprites/player.png`), dimensions in px, format, transparency, frame layout for sheets.

## Source

TODO(pixelriver): how it was made: a recipe run (name its files in frontmatter `pixelriver_files` and run `pixelriver wiki sync`: its files block gives each file's recipe, revision, run and approval from the receipts; write "See the files block: written from the receipts." here and do not retype them), generated (`pixelriver image --purpose asset`, provider and model from .pixelriver/images-meta/), drawn in code (file and function), a 3D model (rendered live or baked to sprites), made by the user, or third-party; and why this method reaches the target look (its aspect's Look breakdown on /art/direction.md).

## Prompt or recipe

TODO(pixelriver): for files a recipe run made, "See the files block: written from the receipts." (do not retype its prompts); else the full generation prompt incl. the shared style block, or the drawing routine's parameters, so it can be regenerated consistently.

## License

TODO(pixelriver): license and attribution for third-party assets; "Generated for this project" or "Made for this project" otherwise.

## Integration

TODO(pixelriver): in-game scale, pivot/anchor, facing, post-processing (trim, downscale, palette snap), and the screenshot that shows it in the running game.

## Open questions

TODO(pixelriver): one bullet per undecided thing; write "None." when nothing is open.
