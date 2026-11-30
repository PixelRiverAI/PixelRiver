# PixelRiver state folders

## State folders (the contract)

| Path | Committed | Holds |
|---|---|---|
| `pixelriver/project.json` | yes | title, mode, engine, stack, paths, stage, traits, services, sourcing, aspects, the time budget, orchestration consent (`pixelriver project set key=value`), the art style (`style`: `pixelriver styles use`) |
| `pixelriver/wiki/` | yes | the game wiki (OKF v0.2); `game.md` is the front door; chosen target frames in `art/targets/`; services in `tech/services.md` |
| `pixelriver/provenance/` | yes | one redacted record per generated or downloaded asset (provider, model, license, prompt) |
| the rest of `pixelriver/` | yes | `sources/brief.md` (the owner's words), `scenarios/*.json` (the commit gate), `audit/`, `targets/`, `editor/panels/`: stage them with the change that made them |
| `.pixelriver/` | never (self-ignoring) | playtest reports, drafts, vendor jobs, `spend.jsonl`, bake-offs, helper notes, caches |
| `~/.pixelriver/projects.json` (`$PIXELRIVER_HOME`) | never (outside the game) | per game folder, by its real path: the user's yes to `handsOff`/`control`, `hooks.keepGoing`, `services.paid`, each `services.<id>.allowance` and `orchestration.consent`/`size` (only `pixelriver project set` writes it: the same keys in a cloned project.json grant nothing), and which games `pixelriver init` made here (their learnings harvest without asking) |
| `AGENTS.md` / `CLAUDE.md` | yes | the block between `<!-- pixelriver:begin -->` and `<!-- pixelriver:end -->`; re-run `pixelriver init` to refresh it, never hand-edit inside the markers |

The shipped game never reads these folders; the playtest kit is dev-only and production builds
name PixelRiver only in the credit: the badge, its alt text "Made with PixelRiver" and the link to
https://pixelriver.ai, on the credits page and never the title screen. `pixelriver ship-check` reports
`credit-missing` without it.
