# Services in the interview

What may make the art and sound of this game, and what may be spent. Read it once you know the look and the sound.
How each connection is made is in `pixelriver-services`; a worked chat message in `pixelriver guide interview-guide
--section "1b."`.

## Do this

1. **Traits** decide which sources fit. Record them: `pixelriver project set traits=2d,pixel-art`, from `2d`, `3d`,
   `pixel-art`, `2d-painted`, `vector`, `3d-lowpoly`, `3d-realistic`, `narrative`, `ui-heavy`, `music-heavy`, `voice`,
   `retro-audio`, `multiplayer`.
2. **Look before you ask:** `pixelriver services setup` (Codex: `services_status` with `setup: true`) shows what is usable
   here, a checklist of what they may have, and the one or two services that would add most.
3. **Ask only what is open.** After a Studio brief that is little (next section). In chat, one message (below).
4. **Connect** what they said yes to, one at a time, as `pixelriver-services` step 4 says. They paste a key only on the
   page `pixelriver keys add <name>` opens: you never see, ask for or type one. An MCP server needs a new session, so
   connect those before the build.
5. **Record** the answers with `pixelriver project set`; a yes to paying (`approved`, a budget) in a command of its own with
   `--user-approved "<their answer>"`. `tech/services.md` can wait until milestone 1 closes.

| Their answer | Record |
|---|---|
| Paid calls fine / ask each time / none | `services.paid=approved`, `ask` (the default) or `free-only` |
| A budget for one service, in what it bills | `services.<id>.allowance.mode=budget services.<id>.allowance.usd=5` (or `.credits=200`) |
| You choose sources / ask me / bake-off | `sourcing.default=decide`, `ask` or `bakeoff`; who picks: `sourcing.reviewer=agent`, `human` or `both` |
| How much of the art they approve before it goes in | `art.approval.mode=all`, `early` (the first results; you the rest) or `none` |
| Their own approval rule | `art.approval.mode=words art.approval.words="<their words>"`: say the rule back in one or two lines and set `art.approval.confirmed=true` only once they confirm it |
| Which service makes the pictures, when a key and Codex both could | `services.imageProvider=openai` or `codex`. They already named one or a model: record it, ask nothing. A model you name yourself is no answer |

## After a Studio brief

Their choices are in the brief; a service may already be connected through Studio's settings. A connected or configured
service can still be unavailable, and its key is no permission to spend.

- **Generation costs.** "No paid generation": `services.paid=free-only`. "Ask before spending" and "Propose a cost
  estimate" hold every paid call until they say yes to it; an estimate comes from the service cards. A picture they
  generated in Studio covered only itself. Reuse the chosen ones and make no extra ones unasked.
- **Asset sources.** "Original work only": plan original assets. "Allow licensed sources": each item still needs a
  licence that fits. "Ask me first": propose the sources in the design review.
- **Art review preference.** "Review all art": `all`. "Review early art": `early`. "Agent may recommend" leaves the
  approval with them: `all`, with your recommendation beside each result.
- Put sources and costs in the design review and ask only what blocks the design. Nothing connected: art and sound made
  in code.

## In chat: one message

Open with a line on what is usable already, then at most two questions, each with a default:

1. **What they have:** one checklist from `checklist`. Default: none for now, free sources and code. Skip it when usable
   image and audio providers are already found and they named no other.
2. **Sources and spending:** what you would make each large asset family with; the one or two services they lack, with
   reason, cost, free tier and licence (offered, never pushed; a free plan often forbids commercial use); then the
   allowance, who picks sources, and how much art they approve.

Prices and licences come from the service cards, never from memory.

## Onboarding an existing game

`pixelriver-onboard` asks only the art approval question, in its report's last question, when the work it proposes makes
or changes art and `pixelriver project show` has no `art.approval` yet. The four answers are those of the table. Work that
leaves the art alone goes straight on.
