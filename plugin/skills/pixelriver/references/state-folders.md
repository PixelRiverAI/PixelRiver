# PixelRiver state folders

## State folders (the contract)

| Path | Committed | Holds |
|---|---|---|
| `pixelriver/project.json` | yes | title, mode, engine, stack, paths, stage, traits, services, sourcing, aspects, who approves made art (`art.approval`), the time budget, orchestration consent (`pixelriver project set key=value`), the art style (`style`: `pixelriver styles use`), `start` (the owner's words for a hands-off build, for building with no target images and for the build's start, written by `pixelriver project set … --user-approved`, never by hand; `pixelriver status` shows them) |
| `pixelriver/wiki/` | yes | the game wiki (OKF v0.2); `game.md` is the front door; chosen target frames in `art/targets/`; services in `tech/services.md` |
| `pixelriver/provenance/` | yes | one redacted record per generated or downloaded asset (provider, model, license, prompt, the file's content hash and the receipt that made it) |
| `pixelriver/recipes/` | yes | the game's own asset recipes, one folder each (`recipe.json`, `prompts/`, `presets/`; `pixelriver recipe copy` starts one), taking the place of the user's own and a shipped recipe of the same id; a folder with only `presets/` adds presets to the shipped one |
| `pixelriver/receipts/` | yes | receipts, values only (`<run id>/header.json` and `events.jsonl`; no takes): every recipe run's that shipped a result (a fork's also those its reused steps and picks came from, once they are sealed), and a one-step command's only where a provenance record names it, so a clone can read and verify them (`pixelriver receipt show | verify`); written and removed by PixelRiver, never by hand, and committed with the asset by you. They hold a run's brief, inputs and prompts and the words given with its picks and approvals (`--why`, Home's "Say why"), as the provenance record keeps the prompt, and are published with the game whenever its repository is: only key shapes are refused, so keep private addresses, tokens, machine paths and anything private out of a brief, a prompt and a why |
| the rest of `pixelriver/` | yes | `sources/brief.md` (the owner's words), `scenarios/*.json` (the commit gate), `audit/`, `targets/`, `editor/panels/`: stage them with the change that made them |
| `.pixelriver/` | never (self-ignoring) | playtest reports, drafts, vendor jobs, `spend.jsonl`, bake-offs, helper notes, caches; `recipes/runs/` the receipts of every command that made or changed an asset, sealed, and every recipe run on this machine (its log, its takes, the choices made in Home, its worker's lock and log; `pixelriver recipe status` reads them), `recipes/ready.json` what each recipe step needs that this machine had when `recipe run` or `recipe show` last looked (Home reads it to show which variant a run would take), and `recipes/moves.jsonl` the files `pixelriver provenance move` and `retire` moved (`pixelriver library` lists them by asset, `pixelriver receipt show <path>` gives one, `pixelriver receipt verify` checks them; nothing clears their kept copies yet). When a command says `no receipt was written`, the asset was made and is untouched, and the Library lists it as recorded without a receipt: never run the command again only for a receipt (a paid call would be paid again) |
| `~/.pixelriver/projects.json` (`$PIXELRIVER_HOME`) | never (outside the game) | per game folder, by its real path: the user's yes to `handsOff`/`control`, `hooks.keepGoing`, `services.paid`, each `services.<id>.allowance` and `orchestration.consent`/`size` (only `pixelriver project set` writes it: the same keys in a cloned project.json grant nothing), and which games `pixelriver init` made here (their learnings harvest without asking) |
| `~/.pixelriver/recipes/` (`$PIXELRIVER_HOME`) | never (outside the game) | the user's own recipes for every game, one folder each like a game's (`pixelriver recipe copy <id> --to home` starts one), taking the place of a shipped recipe of the same id; a game's recipe of that id takes theirs; a folder with only `presets/` is not read (`recipe check` names it); a run of one keeps its files in its receipt, so a clone reads it without this folder |
| `AGENTS.md` / `CLAUDE.md` | yes | the block between `<!-- pixelriver:begin -->` and `<!-- pixelriver:end -->`; re-run `pixelriver init` to refresh it, never hand-edit inside the markers |

**Studio interviews.** Keep agent proposals and `.pixelriver/game-brief.json` in local scratch.
Studio stores the interview mode and welcome state in `$PIXELRIVER_HOME/interview.json` and the current
round per project in `$PIXELRIVER_HOME/interviews/` (default home `~/.pixelriver/`). The round
includes recent chat and the draft attached to an outstanding question. Use `pixelriver status --json`
and `pixelriver home --wait-for <round> --json`. Answer chat with `pixelriver home --reply-to`.
Never supply the owner's reply or copy one across projects. Record agreed game decisions in the wiki.

The shipped game never reads these folders; the playtest kit is dev-only and production builds
name PixelRiver only in the credit: the badge, its alt text "Made with PixelRiver" and the link to
https://pixelriver.ai, on the credits page and never the title screen. `pixelriver ship-check` reports
`credit-missing` without it.
