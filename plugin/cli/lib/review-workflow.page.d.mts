// Types for review-workflow.page.mjs (the correctness review's embedded rules, whose text review-workflow.mts copies
// into both Workflow scripts) and the shapes they read, which review-workflow.mts re-exports.

/** What the embedded rules take of a parsed JSON value they check themselves: any value but a class instance or a function. */
export type JsonInput = Record<string, unknown> | unknown[] | string | number | boolean | null | undefined;
/** One skeptic's answer to a finding (a skeptic that gave none is null or undefined). */
export type SkepticAnswer = { verdict?: string; reason?: string } | null | undefined;
/** A finding as the finders hand it over and the review carries it: the fields the embedded rules read. */
export type ReviewFinding = { id?: string; file?: string; line?: number | null; title?: string; scenario?: string; evidence?: string; severity?: string; lens?: string; status?: string; skeptics?: SkepticAnswer[]; [key: string]: unknown };
/** The review's caps (CAPS, or the literal a script carries). */
export type ReviewCaps = { lenses: number; skeptics: number; maxPerLens: number; minAgents: number; maxAgents: number; defaultAgents: number };
type DecideFindingFn = (skeptics: SkepticAnswer[] | undefined) => 'kept' | 'refuted' | 'unverified';
type TitleOverlapFn = (a: unknown, b: unknown) => number;
type DedupeFindingsFn = (candidates: Array<ReviewFinding | null | undefined> | null | undefined, existing?: ReviewFinding[] | null) => { unique: ReviewFinding[]; duplicates: number };
type SimilarPairsFn = (findings: ReviewFinding[] | null | undefined) => string[][];
type NormalizeFindingFn = (f: ReviewFinding | null | undefined, lens: string) => { severity: string | undefined; file: string; line: number | null; title: string; scenario: string; evidence: string; lens: string };
type AssignIdsFn = (findings: ReviewFinding[] | null | undefined, round: number, existing?: Array<{ id?: string }> | null) => Array<ReviewFinding & { id: string }>;
type CountFindingsFn = (findings: Array<{ status?: string } | null | undefined> | null | undefined) => { findings: number; kept: number; refuted: number; unverified: number };
type PlanBatchesFn = <T>(items: T[], slots: number) => T[][];
type SkepticBoxFn = (count: number, perFinding: number, whole: number) => number;
type DigestOfFn = (value: unknown) => string;
type ReadArgsFn = (args: JsonInput) => { packet: string | null; round: number | null; recheck: boolean; game: string | null };
type SlashPathFn = (p: unknown) => string;
type IsAbsolutePathFn = (p: unknown) => boolean;
type SamePathFn = (a: unknown, b: unknown) => boolean;
type ReviewRootOfFn = (p: unknown) => string | null;
type GameLineFn = (root: string) => string;
type QuotedFn = (s: string) => string;
type CheckInputFn = (input: JsonInput, want?: { round?: number | null; recheck?: boolean }) => string | null;
/** A review config as boundCaps reads it. */
export type ReviewConfig = { lenses?: unknown; skeptics?: unknown; maxAgents?: unknown; maxPerLens?: unknown; [key: string]: unknown };
type BoundCapsFn = (config: ReviewConfig | null | undefined, caps: ReviewCaps) => { config: ReviewConfig; clamped: string[]; problem: string | null };
type OrchestrationProblemsFn = (o: JsonInput) => string[];
type ResultErrorsFn = (r: JsonInput, round?: number | null) => string[];
/** The part of a round's config that startingResult reads (`recheck` is the earlier result of a recheck). */
export type StartingConfig = { round?: unknown; range?: unknown; recheck?: { findings?: unknown; lenses?: unknown; notes?: unknown } | null; [key: string]: unknown };
type StartingResultFn = (config: StartingConfig | null | undefined, agents: number | undefined) => Record<string, unknown>;

/**
 * The decision rule (embedded). A finding is kept unless both skeptics refute it: any confirmation keeps it, two
 * refutations (and no confirmation) refute it, and anything else is unverified, because a skeptic with no answer
 * (null, or the verdict "unverified") never counts as a refutation.
 */
export declare const decideFinding: DecideFindingFn;

/**
 * How much two finding titles share (embedded): the shared words (3+ letters, common words left out) over the smaller
 * title's word count, 0 to 1.
 */
export declare const titleOverlap: TitleOverlapFn;

/**
 * Merge the same bug reported by more than one lens (embedded): same file, lines at most 3 apart (or unknown), and
 * titles sharing at least half of their words. The more severe copy is kept, with both lenses named ("input+rules").
 * A candidate that repeats one of `existing` (an earlier run's findings) is dropped. Distinct bugs on nearby lines
 * stay apart: a missed merge costs two skeptics, a wrong merge loses a bug (similarPairs warns about the near misses).
 */
export declare const dedupeFindings: DedupeFindingsFn;

/**
 * Findings that may be one bug but were not merged (embedded): the same file, lines more than 3 apart, titles sharing
 * at least half of their words. Only a warning for the builder: nothing merges automatically.
 * @returns id pairs, in the findings' order
 */
export declare const similarPairs: SimilarPairsFn;

/**
 * One finder's finding in the result's shape (embedded): known severity (else medium), forward slashes, a positive
 * line or null, texts trimmed and cut to a size the recorder can copy. It never loses a finding that says something:
 * no file is "(none)" (a promise no code keeps), no evidence or no scenario is "(none given)", no title is the
 * scenario's start; so whatever it returns passes `validateResult`. Only a finding with neither a title nor a scenario
 * comes back with an empty title (the workflow drops it with a note).
 */
export declare const normalizeFinding: NormalizeFindingFn;

/**
 * Ids for new findings (embedded): `R<round>-<nn>`, most severe first, numbered after the highest id in `existing`.
 */
export declare const assignIds: AssignIdsFn;

/**
 * The result's counts (embedded).
 */
export declare const countFindings: CountFindingsFn;

/**
 * Split items into at most `slots` batches of near-equal size, in order (embedded): how a round fits its skeptics into
 * the agent cap without leaving any finding unchecked (10 items in 4 slots: 3, 3, 2, 2).
 */
export declare const planBatches: PlanBatchesFn;

/**
 * One skeptic agent's time box in minutes (embedded): `perFinding` for each of its `count` findings, never more than the
 * whole review's box, at least 1. The only box that agent is given, so a batch never sees two that disagree.
 */
export declare const skepticBox: SkepticBoxFn;

/**
 * A short fingerprint of a JSON value (embedded): two 32-bit FNV-style hashes and the length of its canonical text
 * (keys sorted, null and undefined keys left out). The plugin workflow compares the packet reader's copy of the input
 * with the digest the CLI wrote, so a copy that changed anything never runs. Not a security check.
 */
export declare const digestOf: DigestOfFn;

/**
 * The plugin workflow's args (embedded): `{ packet, round, recheck, game }` as given (`root` is read as `game`), the
 * same object as JSON text (a common way agents pass args, once or twice encoded), or a plain string (a round folder
 * path, a round such as "3" or "r3", and "recheck"). Missing parts are null or false.
 */
export declare const readArgs: ReadArgsFn;

/**
 * A path with forward slashes and no trailing slash (embedded); a drive root keeps its slash, a POSIX root is "/",
 * nothing is "".
 */
export declare const slashPath: SlashPathFn;

/**
 * Whether a path is absolute (embedded): a drive letter and a slash, or a leading slash or backslash (POSIX, UNC).
 */
export declare const isAbsolutePath: IsAbsolutePathFn;

/**
 * Whether two absolute paths name the same folder (embedded): slashes and a trailing slash aside, case-insensitive
 * (Windows and macOS ignore case; elsewhere a false match only lets a run go on with the folder it was given).
 */
export declare const samePath: SamePathFn;

/**
 * The game's folder of an absolute round path (embedded): `<root>/.pixelriver/review/r<N>`, or a JSON file in it, gives
 * `<root>`; any other path gives null.
 */
export declare const reviewRootOf: ReviewRootOfFn;

/**
 * The line every agent of a review run gets (embedded): the game's absolute folder, and no other game. Workflow agents
 * start in the session's folder, which need not be the game's, and a relative .pixelriver/... there is another game's.
 */
export declare const gameLine: GameLineFn;

/**
 * A path as one shell word in a command a prompt gives (embedded): double quotes, or single quotes when it holds $, a
 * backtick, a double quote or a backslash (no shell expands inside those) and no single quote of its own.
 */
export declare const quoted: QuotedFn;

/**
 * Check the packet reader's copy of a round's input (embedded): its digest, its schema, and that it is the input that
 * was asked for (review or recheck, the round). Returns what is wrong, or null.
 */
export declare const checkInput: CheckInputFn;

/**
 * Hold a review config to the caps (embedded; both scripts pass their CAPS literal). The wrong number of lenses or
 * skeptic angles is a problem and nothing runs; maxAgents outside minAgents..maxAgents and maxPerLens outside
 * 1..maxPerLens are clamped, and each clamp is said. The digest cannot guard this: anyone can recompute it.
 */
export declare const boundCaps: BoundCapsFn;

/**
 * What is wrong with an orchestration record `{ mode, agents, fallbackReason }` (embedded): mode workflow, subagents or
 * single; agents a positive integer (1 for a single agent); a fallback reason for anything but a workflow.
 */
export declare const orchestrationProblems: OrchestrationProblemsFn;

/**
 * Check a review result against its fixed shape (embedded, so the workflows check it before any reviewer starts and
 * again before the recorder writes it, with the very rules `pixelriver review log` applies): `{ round, range: { from, to },
 * findings: [{ id, severity, file, line, title, scenario, evidence, status, skeptics: [{ verdict, reason }] }], counts }`,
 * plus the optional `lens` per finding, `lenses`, `notes` (a list of strings, never one string) and `orchestration`.
 * Every status must follow from its skeptics (decideFinding), so a dead skeptic can never be counted as a refutation,
 * and the counts must add up.
 */
export declare const resultErrors: ResultErrorsFn;

/**
 * The result a run would start from (embedded): the round's range and, for a recheck, the earlier result's findings,
 * lenses and notes. `resultErrors` on it before any agent starts catches a shape the run could not record (a recheck
 * of a result whose notes are one string, a range that is no commit) in seconds, not after the whole review.
 * @param config the round's config
 * @param agents agents started so far
 */
export declare const startingResult: StartingResultFn;
