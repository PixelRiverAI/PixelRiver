# The services exchange in the interview

Read after a sent Studio brief or the first chat batch, once you know the game's look
and sound. The setup conversation, its
commands and how each connection is made live in `pixelriver-services`, Setting up services; this page holds what the
interview adds. Worked chat example: references/interview-guide.md §1b.

### Studio

Run steps 1 and 2 below on the current project. The creator may have connected a service in
the interview's top-bar **Settings**, which opens on first use. Use the sent preferences in
place of the checklist in step 3.
The separate key page is the only place for a key. A configured service can still be unavailable.

- Honor **No paid generation** with `services.paid=free-only`. **Ask before spending** and
  **Propose a cost estimate** keep paid calls on hold without specific permission. Estimate from
  current cards when requested. Neither access to a key nor sending the brief approves a call.
  Each explicit generation in Studio covered only that request. Reuse the chosen images.
  Never create extra targets unless the creator requests them.
  Obtain permission for any further paid generation or sending a reference to another service.
- For original work, plan original assets. Permission to use licensed sources still requires
  a compatible license for each item. For **Ask me first**, propose the sources before using them.
- Keep the creator's requested art reviews. A recommendation leaves the choice with the creator.
  Never convert a brief or an agent recommendation into permission to skip a review. Use all-art
  review if undecided. Follow step 5 for any custom approval wording.
- Summarize proposed sources and costs in the design review. Ask a focused follow-up only when an
  unresolved choice blocks design. If nothing is connected, offer code-made assets and sound.
  Complete steps 4–5 only for outstanding connections they want and the decisions actually made.

### Shared setup and chat questions

1. **Traits** from the pitch and the answers: the game styles that decide which sources fit (`2d`,
   `3d`, `pixel-art`, `2d-painted`, `vector`, `3d-lowpoly`, `3d-realistic`, `narrative`, `ui-heavy`,
   `music-heavy`, `voice`, `retro-audio`, `multiplayer`). Record them:
   `pixelriver project set traits=2d,pixel-art` (a comma list needs no quoting in any shell;
   `pixelriver project show` must list `traits` as an array).
2. **Look first: `pixelriver services setup`** (it reads those traits; under Codex `services_status`
   with `setup: true`): what is usable, per asset need the services the user may have, and the
   best 1-2 they lack (free ones and your own code-made work, `agent.*`, first).
3. **One message, at most 2 numbered questions, each with a default**, opened by one line on what
   is usable already. In plain text, end your turn after it; asked with a question tool, wait as
   `pixelriver guide question-handoff` says (an acknowledgement is not their answer).
   - **What they have:** one checklist built from `checklist` ("Do you have any of these? …"),
     default "none for now: free sources and code". Skip it when `found` already has usable image
     and audio providers and the user named none: say what you will use instead.
   - **Sources:** what you would make each major asset family with (one line, usable sources
     first), the 1-2 suggestions they do not have (why, cost, free tier, license; offered, never
     pushed), and four choices:
     - **allowance** for each paid service you would use: a budget in what the service bills ("up to
       $5 of OpenAI, 200 Meshy credits without asking"), ask before every paid call, or free only; say the license if a free plan
       is not cleared for commercial games;
     - **sourcing default**: for each major asset, ask you / I decide / bake-off (I make 2-3
       options, put them in the game and the best is picked blind);
     - **bake-off reviewer**: an agent, you, or both (an agent judge first, then you decide);
     - **art approval**: how much of the art you approve before it goes into the game: all of it,
       the early art (you approve the first results, I approve the rest), none of it, or in your
       own words.

   Prices and licenses come from the cards, never from memory.
4. **On the reply, connect what they said yes to, one at a time**, as `pixelriver-services` setup step 4
   says (keys on the page `pixelriver keys add <name>` opens, MCP servers before the build, an app
   detection missed: `pixelriver services app-path`). You never see, ask for or type a key.
5. **Record the answers** as `pixelriver-services` setup step 5 says (`pixelriver project set`, `tech/services.md`;
   "you decide" is `sourcing.default=decide`). Paid calls go ahead per `services.paid`: `approved`
   (within the allowances, under the stop rules), `ask` (default) or `free-only`. Art approval:
   `pixelriver project set art.approval.mode=all` (or `early`, `none`); their own words:
   `pixelriver project set art.approval.mode=words art.approval.words="<their words>"`, then say the
   rule back in one or two lines and run `pixelriver project set art.approval.confirmed=true` only
   once they confirm it (a part that maps per aspect: `art.approval.aspects.<aspect>=all|early|none`).

## Onboarding an existing game

`pixelriver-onboard` asks the art approval question of step 3, in the same words and with the same four answers, in
its report's closing question beside the services checklist, and records the answer as step 5 says. Only when the
work it proposes would make or change the game's art and `pixelriver project show` has no `art.approval` yet; once
set, it is not asked again. When the user's first message already named the work ("onboard it, then add a boss
fight") and that work makes or changes art, the brief report still ends with this one question, and the work starts
on the answer; work that leaves the art alone carries straight on.
