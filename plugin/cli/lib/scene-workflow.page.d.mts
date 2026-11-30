// Types for scene-workflow.page.mjs (the scene review's embedded functions, whose text ships into each round's
// workflow script): what boundGroups, scoredLenses, fillLenses and owedGroups take and give. scene-workflow.mts imports
// and re-exports them, so their importers name them there as before.

/**
 * The groups the script runs (embedded): at most CAPS.groups, each with its lenses, in the given order.
 */
export declare function boundGroups(groups: Array<{ group: string; lenses: string[] }>, caps: { groups: number }): Array<{ group: string; lenses: string[] }>;

/**
 * The lens ids the reviewers' answers scored (embedded): "03", "03 Lighting" and 3 are lens 03; with `titles` (the 15
 * lens titles in order, scene-record.mts LENSES) a title alone is too, as lensId reads it ("Lighting", "Audio (not
 * heard)", the one title a short name starts); a score outside 0-10 does not count.
 */
export declare function scoredLenses(answers: Array<{ lenses?: Array<{ lens?: unknown; score?: unknown }> } | null>, titles?: string[]): string[];

/**
 * The lenses the Fill reviewer scores (embedded): those in scope no answer scored, in order.
 */
export declare function fillLenses(inScope: string[], scored: string[]): string[];

/**
 * The groups whose Game Targets or hero elements the Fill reviewer scores (embedded): a group with targets (or the
 * heroes) whose reviewer died, or answered that it scored none of them. Every other target and hero keeps its
 * reviewer's score (the Fill reviewer is told to leave them out, and `pixelriver scene record` keeps the first file's).
 * @param answers in the groups' order (a reviewer's whole answer: its lenses pass through unread)
 */
export declare function owedGroups(groups: Array<{ group: string; targets?: number; heroes?: boolean }>, answers: Array<{ targets?: unknown; heroes?: unknown; lenses?: unknown } | null>): Array<{ group: string; targets: boolean; heroes: boolean }>;
