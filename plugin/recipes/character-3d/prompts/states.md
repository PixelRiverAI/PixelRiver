Write this character's animation states file: {{brief}}

The run hands you the packed model (a GLB whose clips are named by role) and its clips data (each clip's seconds, whether it loops, and its measured ground speed). Write the states as the brief describes the character, where it differs from what PixelRiver drafts from the roles alone.

1. Start from the draft: `pixelriver model states <the packed GLB> --clips <the clips data> --out .pixelriver/drafts/models/<name>.anim.json` (<name>: the character's name in lower case with hyphens). Read the states and triggers it prints.
2. Change what the brief asks for in the format the draft is written in (the playtest kit's three-anim module, which the game plays it with, describes each field): a state of its own for a stance the brief names, a trigger taken from fewer states, a one-shot that stays. Every state plays a clip the model has; the moving band's speeds are the clips' measured speeds, never guessed.
3. Check it as the run will: `pixelriver model check <the packed GLB> --states .pixelriver/drafts/models/<name>.anim.json` names no error and no anim-band-speed.
4. Hand it in with the submit command the run printed: `--file states=<the .anim.json>`. The run checks it against the model and plays every state on the neutral stage, and ships it beside the model.
