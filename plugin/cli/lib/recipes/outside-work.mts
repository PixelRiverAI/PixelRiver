// What made a file recorded outside a recipe run (`pixelriver made`: a `hand` receipt), in the words every reader says it
// in: `pixelriver library`, `audit receipts`, the wiki's asset pages and the Workshop. It is never called "by hand": a tool
// or a script made it, as the record says, and nothing more than the record says is claimed.

/** What a `hand` receipt says made its files: the tool in the words given, the script that wrote them, who; `brought`: in the game before it was tracked, nothing of it known. */
export type OutsideWork = { tool: string | null; script: string | null; by: 'agent' | 'person'; brought: boolean };
/** That work in a few words: never "by hand" of what a tool or a script made, and never more than the receipt says. */
export const workWords = (w: OutsideWork): string => (w.brought ? 'brought into the game, its maker not known' : w.script !== null ? `by the script ${w.script}${w.tool !== null ? ` (${w.tool})` : ''}` : `${w.by === 'person' ? 'by a person ' : ''}with ${w.tool ?? 'a tool not named'}`);
