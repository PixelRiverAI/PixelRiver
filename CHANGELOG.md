# Changelog

Notable changes to PixelRiver, newest first. Versions follow the `version` in the plugin manifests; hosts cache a
plugin by its version, so every release bumps it.

## 0.10.1

- **README banner.** The README opens with the PixelRiver banner: the logo and the pixel-river wordmark.

## 0.10.0

The first public release.

- **What PixelRiver is.** A plugin for Claude Code, Codex and GitHub Copilot that helps an AI agent build a game: an
  interview, target images, a game wiki, starter projects, playtests, critic rounds and a done audit.
- **What is in the box.** Skills, a zero-dependency Node CLI (`pixelriver`), agents, workflows and hooks, four starter
  projects (Phaser, three.js, canvas and Babylon.js Lite), the playtest kit, service cards, and a style atlas of 112
  art styles with example pictures.
- **License: PixelRiver License 1.1.** This release changes the license from 1.0 to 1.1. PixelRiver is free to use,
  including for games you sell. You may not redistribute PixelRiver or a changed version of it, train AI models on it,
  or use it to build a competing product. It is source-available, not open source. The files are LICENSE,
  TRADEMARKS.md and LICENSE-FAQ.md.
- **The credit.** Every public release of a game made with PixelRiver shows the PixelRiver logo and the words "Made
  with PixelRiver" on its credits page, linked to https://pixelriver.ai where links work. The starters have a Credits
  screen with the badge. `pixelriver ship-check` reports `credit-missing` when a build shows no credit: a warning
  before the finishing gate, an error at it. `ship.credit` in `pixelriver/project.json` records one of the license's
  two exceptions (a project with no screens of its own, or written terms from Pixel River Inc.); it waives nothing, and
  the agent sets it only on the owner's words.
- **Notices.** `pixelriver init` prints a three-line license note once per project. Starter source files open with a
  one-line notice, and `PIXELRIVER-NOTICE.md` sits beside the playtest kit.
- **Style atlas.** `pixelriver styles show "<words>"` finds a style by its name, an alias or a search word.
- **Hosts.** Claude Code is the primary host. Codex is supported. GitHub Copilot is experimental: its manifest and hooks
  follow its documented formats and pass PixelRiver's tests, but no game has been built in a live Copilot session yet.
  Cursor and Gemini CLI are not supported: PixelRiver detects them and says so.
- **A cloned game brings no yes.** A hands-off build, keep-going, paid approval, an allowance or workflow consent in a
  game's `pixelriver/project.json` counts only once you give it on your machine (`pixelriver project set` records it in
  `~/.pixelriver/projects.json` for that folder); until then the Stop hook does not keep going, no paid call is
  approved, and session start names what is not confirmed. A finished game's learnings reach your other games without
  asking only when `pixelriver init` made it on your machine, and session start counts them rather than naming them.
- **Install.** From GitHub with each host's plugin commands, or from the zip of a GitHub release.
- **Known limits.** Node.js 24 or newer is required. The Babylon.js Lite starter is a preview. Its test suite passes
  on Windows 11 and on Linux (Ubuntu 24.04, Node 24 and 26); games have been built end to end only on Windows, and
  macOS is not tested yet.
- **Playtest kit types.** The TypeScript declarations of the kit's three.js helpers (`three-pose`, `three-hold`,
  `three-warmup`) ask of each argument only the members the helper reads, so a stand-in object type-checks and a real
  three.js object fits. `lightPool`'s declaration uses `NoInfer`: a game that type-checks with `tsc` needs
  TypeScript 5.4 or newer.
