# The services exchange in the interview

Read at the interview's services step (`pixelriver-new-game`), once batch 1 is answered and you know the game's look
and sound. The setup conversation, its
commands and how each connection is made live in `pixelriver-services`, Setting up services; this page holds what the
interview adds. Worked example: references/interview-guide.md §1b.

1. **Traits** from the pitch and the answers: the game styles that decide which sources fit (`2d`,
   `3d`, `pixel-art`, `2d-painted`, `vector`, `3d-lowpoly`, `3d-realistic`, `narrative`, `ui-heavy`,
   `music-heavy`, `voice`, `retro-audio`, `multiplayer`). Record them:
   `pixelriver project set traits=2d,pixel-art` (a comma list needs no quoting in any shell;
   `pixelriver project show` must list `traits` as an array).
2. **Look first: `pixelriver services setup`** (it reads those traits; under Codex `services_status`
   with `setup: true`): what is usable, per asset need the services the user may have, and the
   best 1-2 they lack (free ones and your own code-made work, `agent.*`, first).
3. **One message, at most 2 numbered questions, each with a default**, opened by one line on what
   is usable already. End your turn after it.
   - **What they have:** one checklist built from `checklist` ("Do you have any of these? …"),
     default "none for now: free sources and code". Skip it when `found` already has usable image
     and audio providers and the user named none: say what you will use instead.
   - **Sources:** what you would make each major asset family with (one line, usable sources
     first), the 1-2 suggestions they do not have (why, cost, free tier, license; offered, never
     pushed), and three choices:
     - **allowance** for each paid service you would use: a budget ("up to $5 / 200 credits
       without asking"), ask before every paid call, or free only; say the license if a free plan
       is not cleared for commercial games;
     - **sourcing default**: for each major asset, ask you / I decide / bake-off (I make 2-3
       options, put them in the game and the best is picked blind);
     - **bake-off reviewer**: an agent, you, or both (an agent judge first, then you decide).

   Prices and licenses come from the cards, never from memory.
4. **On the reply, connect what they said yes to, one at a time**, as `pixelriver-services` setup step 4
   says (keys on the page `pixelriver keys add <name>` opens, MCP servers before the build, an app
   detection missed: `pixelriver services app-path`). You never see, ask for or type a key.
5. **Record the answers** as `pixelriver-services` setup step 5 says (`pixelriver project set`, `tech/services.md`;
   "you decide" is `sourcing.default=decide`). Paid calls go ahead per `services.paid`: `approved`
   (within the allowances, under the stop rules), `ask` (default) or `free-only`.
