Make this asset: {{brief}}
What kind of thing it is: {{kind}}
Make it with: {{tool}}

This recipe is for an asset no other recipe fits (`pixelriver recipe list` shows them: when one fits, cancel this run
and run that one). The run starts no paid call itself. A tool that can spend (a provider's API, `pixelriver image` or
`pixelriver http`, an MCP tool that generates) is used only as the game's spending rules allow it anywhere else, and
named in your account of the work below. The run is held to a paid recipe's rules for it: --trial or --production, and
when another recipe calls that kind of tool, the run's `why` input says why none fits, which you told the owner before
spending.

1. Make the file with the tool named: your own image tool, Blender through its MCP, a desktop app, a script of your
   own. The record the run writes reads its licence from that tool: a capability id (`blender.mcp`,
   `codex-native-image.host`, `agent.code-2d`: `pixelriver services list` names them) gives the card's licence; words
   leave it not known. Write it in the game folder under `.pixelriver/drafts/` (a draft: the run ships it only after
   approval), in the format the game loads (a PNG or WebP picture, a GLB model, an OGG or MP3 sound, a WOFF2 font).
2. Look at it (or listen to it) where the game will show it, and fix what does not match the brief.
3. Hand it in with the submit command the run printed, `--file file=<the draft>`, and one `--how "<words>"` for each
   step you took, in order: the tool and what you did with it (`--how "Blender MCP: modelled a crate from boxes,
   bevelled its edges" --how "Blender MCP: exported it as GLB"`). Those words are the steps a recipe captured from
   this run (`pixelriver recipe capture <the shipped file>`) asks of the next asset of this kind: write them so another
   agent could follow them.
4. The run waits for approval by the game's rule, then ships the file to the path its `--out asset=<path>` names.
